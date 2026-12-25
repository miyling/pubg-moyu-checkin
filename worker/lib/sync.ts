import type { ClanEventType, EventSeverity, SyncStepResult } from '../../shared/types';
import type { WorkerEnv } from '../env';
import {
  getApiState,
  makeClanEventDedupeKey,
  saveApiRateLimit,
  type ClanDbRow,
} from './clans';
import { getMapLabel, getModeLabel, toShanghaiDateString } from './maps';
import {
  fetchClanInfo,
  fetchMatchDetail,
  fetchPlayersByIds,
  PubgApiError,
  type ParsedMatch,
  type ParsedParticipant,
  type RateLimitInfo,
} from './pubg';
import { evaluateComebackGap, isBattleRoyaleWinEligible, isValidActivityMatch } from './scoring';
import { buildRosterUpsertStatements } from './rosters';
import { trickleRefreshMemberSeasonStats } from './seasons';

interface MemberSyncRow {
  managed_clan_id: number;
  account_id: string;
  current_name: string;
  previous_names: string;
  clan_id: string;
  clan_status: string;
  clan_joined_at: string | null;
  clan_rejoin_streak: number;
  clan_rejoin_since: string | null;
  ban_type: string;
  first_seen_at: string;
  last_match_at: string | null;
  last_synced_at: string | null;
}

export interface ClanMembershipTransitionInput {
  boundClanId: string;
  prevStatus: string;
  prevClanId: string;
  prevRejoinStreak: number;
  prevRejoinSince: string | null;
  hasPrevSync: boolean;
  prevLastSyncedAt?: string | null;
  firstSeenAt?: string | null;
  clanJoinedAt?: string | null;
  observedClanId: string;
  nowIso: string;
}

export interface ClanMembershipTransitionResult {
  nextClanId: string;
  nextStatus: 'in_clan' | 'left' | 'unknown';
  nextClanJoinedAt: string | null;
  nextRejoinStreak: number;
  nextRejoinSince: string | null;
  event: 'left_clan' | 'joined_clan' | null;
}

export interface TrackedMemberMatchRef {
  managed_clan_id: number;
  account_id: string;
  current_name: string;
  last_match_at: string | null;
  first_seen_at: string;
}

const MAX_PLAYER_BATCHES_PER_STEP = 1; // 10 players = 1 rate-limited call (safe for 10 RPM & CF Free 50-query cap)
const MAX_MATCHES_PER_STEP = 6; // /matches is NOT rate-limited; 6 keeps CF Free 10ms CPU & D1 subrequest cap safe
const MATCH_CONCURRENCY = 3;
const PLAYER_REFRESH_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const CLAN_REFRESH_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
export const CLAN_REJOIN_MIN_STREAK = 10; // Require 10 distinct consecutive in-clan observations
export const CLAN_REJOIN_MIN_DURATION_MS = 24 * 60 * 60 * 1000; // Require >= 24h unbroken streak before confirming rejoin
export const CLAN_JOIN_GRACE_MS = 36 * 60 * 60 * 1000; // Shield newly joined/imported members for 36h while PUBG replicas converge

function isWithinWindow(
  anchorIso: string | null | undefined,
  nowIso: string,
  windowMs: number
): boolean {
  if (!anchorIso) return false;
  const anchorMs = Date.parse(anchorIso);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(anchorMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - anchorMs < windowMs;
}

/**
 * Evaluate per-member clan membership transitions with convergence-aware asymmetric debounce:
 * - Established in-clan members (>= 36h since join confirmation): in_clan -> left triggers immediately.
 * - Newly joined / imported / adopted members (< 36h join-convergence grace window):
 *   PUBG /players multi-replica caches also serve stale empty/previous clanId for 12-24h after joining,
 *   so stale non-bound readings do not prematurely flip in_clan -> left or unknown -> left.
 * - unknown -> in_clan promotes immediately on the first boundClanId hit and starts the 36h grace window.
 * - left -> in_clan requires an unbroken streak of >= 10 distinct rounds (spaced >= 10m apart)
 *   spanning >= 24 hours, shielding against stale read-replica clanId flapping after kicks or leaves.
 */
export function evaluateClanMembershipTransition(
  input: ClanMembershipTransitionInput
): ClanMembershipTransitionResult {
  const {
    boundClanId,
    prevStatus,
    prevClanId,
    prevRejoinStreak,
    prevRejoinSince,
    hasPrevSync,
    prevLastSyncedAt,
    firstSeenAt,
    clanJoinedAt,
    observedClanId,
    nowIso,
  } = input;

  if (!boundClanId) {
    return {
      nextClanId: observedClanId,
      nextStatus: observedClanId ? 'in_clan' : 'unknown',
      nextClanJoinedAt: observedClanId ? clanJoinedAt || firstSeenAt || nowIso : null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    };
  }

  if (!hasPrevSync) {
    if (observedClanId === boundClanId) {
      return {
        nextClanId: boundClanId,
        nextStatus: 'in_clan',
        nextClanJoinedAt: clanJoinedAt || nowIso,
        nextRejoinStreak: 0,
        nextRejoinSince: null,
        event: null,
      };
    }
    const joinAnchor = clanJoinedAt || firstSeenAt;
    if (prevStatus === 'in_clan' && isWithinWindow(joinAnchor, nowIso, CLAN_JOIN_GRACE_MS)) {
      return {
        nextClanId: boundClanId,
        nextStatus: 'in_clan',
        nextClanJoinedAt: joinAnchor || nowIso,
        nextRejoinStreak: 0,
        nextRejoinSince: null,
        event: null,
      };
    }
    if (isWithinWindow(firstSeenAt, nowIso, CLAN_JOIN_GRACE_MS)) {
      return {
        nextClanId: observedClanId,
        nextStatus: 'unknown',
        nextClanJoinedAt: null,
        nextRejoinStreak: 0,
        nextRejoinSince: null,
        event: null,
      };
    }
    return {
      nextClanId: observedClanId,
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    };
  }

  if (observedClanId !== boundClanId) {
    if (prevStatus === 'in_clan') {
      const joinAnchor = clanJoinedAt || firstSeenAt;
      if (isWithinWindow(joinAnchor, nowIso, CLAN_JOIN_GRACE_MS)) {
        return {
          nextClanId: boundClanId,
          nextStatus: 'in_clan',
          nextClanJoinedAt: joinAnchor || nowIso,
          nextRejoinStreak: 0,
          nextRejoinSince: null,
          event: null,
        };
      }
      return {
        nextClanId: observedClanId,
        nextStatus: 'left',
        nextClanJoinedAt: null,
        nextRejoinStreak: 0,
        nextRejoinSince: null,
        event: 'left_clan',
      };
    }
    if (prevStatus === 'unknown' && isWithinWindow(firstSeenAt, nowIso, CLAN_JOIN_GRACE_MS)) {
      return {
        nextClanId: observedClanId,
        nextStatus: 'unknown',
        nextClanJoinedAt: null,
        nextRejoinStreak: 0,
        nextRejoinSince: null,
        event: null,
      };
    }
    return {
      nextClanId: observedClanId,
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    };
  }

  if (prevStatus === 'left') {
    const cleanPrevStreak = Math.max(0, Math.floor(prevRejoinStreak || 0));
    const nowMs = Date.parse(nowIso);
    const prevSyncMs = prevLastSyncedAt ? Date.parse(prevLastSyncedAt) : NaN;
    const withinCooldown =
      cleanPrevStreak > 0 &&
      Number.isFinite(nowMs) &&
      Number.isFinite(prevSyncMs) &&
      nowMs - prevSyncMs < PLAYER_REFRESH_COOLDOWN_MS;

    const nextStreak = withinCooldown ? cleanPrevStreak : cleanPrevStreak + 1;
    const nextSince = cleanPrevStreak > 0 && prevRejoinSince ? prevRejoinSince : nowIso;
    const sinceMs = Date.parse(nextSince);
    const elapsedMs =
      Number.isFinite(sinceMs) && Number.isFinite(nowMs) ? Math.max(0, nowMs - sinceMs) : 0;

    if (
      nextStreak >= CLAN_REJOIN_MIN_STREAK &&
      elapsedMs >= CLAN_REJOIN_MIN_DURATION_MS
    ) {
      return {
        nextClanId: boundClanId,
        nextStatus: 'in_clan',
        nextClanJoinedAt: nowIso,
        nextRejoinStreak: 0,
        nextRejoinSince: null,
        event: 'joined_clan',
      };
    }

    return {
      nextClanId: prevClanId === boundClanId ? '' : prevClanId,
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: nextStreak,
      nextRejoinSince: nextSince,
      event: null,
    };
  }

  if (prevStatus === 'unknown') {
    return {
      nextClanId: boundClanId,
      nextStatus: 'in_clan',
      nextClanJoinedAt: nowIso,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    };
  }

  return {
    nextClanId: boundClanId,
    nextStatus: 'in_clan',
    nextClanJoinedAt: clanJoinedAt || firstSeenAt || null,
    nextRejoinStreak: 0,
    nextRejoinSince: null,
    event: null,
  };
}

function safeJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export { saveApiRateLimit as saveRateLimit };

export async function insertClanEvent(
  db: D1Database,
  ev: {
    managedClanId: number;
    dedupeKey?: string;
    eventType: ClanEventType;
    severity: EventSeverity;
    accountId?: string | null;
    actorNames: string[];
    title: string;
    detail: string;
    meta?: Record<string, unknown>;
    occurredAt: string;
    upsert?: boolean;
  }
): Promise<boolean> {
  const now = new Date().toISOString();
  const scopedDedupeKey = ev.dedupeKey
    ? makeClanEventDedupeKey(ev.managedClanId, ev.dedupeKey)
    : null;
  const sql = ev.upsert
    ? `INSERT INTO clan_events
        (managed_clan_id, dedupe_key, event_type, severity, account_id, actor_names, title, detail, meta_json, occurred_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(dedupe_key) DO UPDATE SET
         actor_names = excluded.actor_names,
         title = excluded.title,
         detail = excluded.detail,
         meta_json = excluded.meta_json`
    : `INSERT OR IGNORE INTO clan_events
        (managed_clan_id, dedupe_key, event_type, severity, account_id, actor_names, title, detail, meta_json, occurred_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const res = await db
    .prepare(sql)
    .bind(
      ev.managedClanId,
      scopedDedupeKey,
      ev.eventType,
      ev.severity,
      ev.accountId ?? null,
      JSON.stringify(ev.actorNames),
      ev.title,
      ev.detail,
      JSON.stringify(ev.meta ?? {}),
      ev.occurredAt,
      now
    )
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function refreshBoundClanIfNeeded(
  db: D1Database,
  apiKey: string,
  clanRow: ClanDbRow,
  force = false
): Promise<{ eventsCreated: number; rateLimit: RateLimitInfo | null; refreshed: boolean }> {
  if (!clanRow.clan_id) return { eventsCreated: 0, rateLimit: null, refreshed: false };
  const lastSyncMs = clanRow.clan_synced_at ? new Date(clanRow.clan_synced_at).getTime() : 0;
  if (!force && Date.now() - lastSyncMs < CLAN_REFRESH_COOLDOWN_MS) {
    return { eventsCreated: 0, rateLimit: null, refreshed: false };
  }

  const { clan, rateLimit } = await fetchClanInfo(apiKey, clanRow.shard || 'steam', clanRow.clan_id);
  await saveApiRateLimit(db, rateLimit);

  const now = new Date().toISOString();
  let eventsCreated = 0;

  if (clanRow.clan_synced_at) {
    if (clanRow.clan_member_count > 0 && clan.clanMemberCount !== clanRow.clan_member_count) {
      const diff = clan.clanMemberCount - clanRow.clan_member_count;
      const added = await insertClanEvent(db, {
        managedClanId: clanRow.id,
        dedupeKey: `clan-count-${clan.clanId}-${clan.clanMemberCount}-${now.slice(0, 13)}`,
        eventType: 'member_count_change',
        severity: diff > 0 ? 'info' : 'warning',
        actorNames: [clan.clanName || clanRow.clan_name],
        title:
          diff > 0
            ? `战队新增 ${diff} 名成员（待补录监控）`
            : `战队总人数减少 ${Math.abs(diff)} 人`,
        detail: `官方战队人数：${clanRow.clan_member_count} → ${clan.clanMemberCount} 人`,
        meta: { oldCount: clanRow.clan_member_count, newCount: clan.clanMemberCount, diff },
        occurredAt: now,
      });
      if (added) eventsCreated++;
    }
    if (clanRow.clan_level > 0 && clan.clanLevel > clanRow.clan_level) {
      const added = await insertClanEvent(db, {
        managedClanId: clanRow.id,
        dedupeKey: `clan-level-${clan.clanId}-${clan.clanLevel}`,
        eventType: 'clan_level_up',
        severity: 'celebration',
        actorNames: [clan.clanName || clanRow.clan_name],
        title: `战队升级至 Lv.${clan.clanLevel}`,
        detail: `[${clan.clanTag}] ${clan.clanName} 战队等级提升：Lv.${clanRow.clan_level} → Lv.${clan.clanLevel}`,
        meta: { oldLevel: clanRow.clan_level, newLevel: clan.clanLevel },
        occurredAt: now,
      });
      if (added) eventsCreated++;
    }
  }

  await db
    .prepare(
      `UPDATE clans
       SET clan_name = ?, clan_tag = ?, clan_level = ?, clan_member_count = ?, clan_synced_at = ?, updated_at = ?
       WHERE id = ?`
    )
    .bind(clan.clanName, clan.clanTag, clan.clanLevel, clan.clanMemberCount, now, now, clanRow.id)
    .run();

  return { eventsCreated, rateLimit, refreshed: true };
}

/**
 * Ingest a single parsed PUBG match into `member_matches`, update `members.last_match_at`,
 * and synthesize strictly per-clan Chicken Dinner events, Comeback events, and Discovered Teammates.
 */
export async function ingestParsedMatch(
  db: D1Database,
  parsed: ParsedMatch,
  allMembers: TrackedMemberMatchRef[],
  clanById: Map<number, ClanDbRow>
): Promise<{ eventsCreated: number; touchedClanIds: number[] }> {
  const nowIso = new Date().toISOString();
  let eventsCreated = 0;

  const validActivity = isValidActivityMatch(parsed.matchType, parsed.mapName);
  const brWinEligible = validActivity && isBattleRoyaleWinEligible(parsed.matchType, parsed.gameMode);
  const matchDate = toShanghaiDateString(parsed.createdAt);

  // Index tracked members both globally by account_id and per managed_clan_id
  const membersByAccount = new Map<string, TrackedMemberMatchRef[]>();
  const membersByClan = new Map<number, Map<string, TrackedMemberMatchRef>>();
  for (const m of allMembers) {
    const accList = membersByAccount.get(m.account_id) ?? [];
    accList.push(m);
    membersByAccount.set(m.account_id, accList);

    let cMap = membersByClan.get(m.managed_clan_id);
    if (!cMap) {
      cMap = new Map();
      membersByClan.set(m.managed_clan_id, cMap);
    }
    cMap.set(m.account_id, m);
  }

  // Group match participants by rosterId
  const byRoster = new Map<string, ParsedParticipant[]>();
  for (const p of parsed.participants) {
    const key = p.rosterId || p.accountId;
    const list = byRoster.get(key) ?? [];
    list.push(p);
    byRoster.set(key, list);
  }

  const trackedParticipants = parsed.participants.filter((p) => membersByAccount.has(p.accountId));
  let hasAnyClanSquad = false;

  const batchStmts: D1PreparedStatement[] = [];
  const comebackCandidates: Array<{
    managedClanId: number;
    accountId: string;
    name: string;
    firstSeenAt: string;
    matchCreatedAt: string;
    warningDaysThreshold: number;
  }> = [];

  // 1. Persist deduplicated player-match records & update per-clan member last_match_at
  for (const p of trackedParticipants) {
    const memberships = membersByAccount.get(p.accountId) ?? [];
    const primaryMembership = memberships[0];
    const primaryClanMembers = primaryMembership
      ? membersByClan.get(primaryMembership.managed_clan_id)
      : undefined;

    const rosterPeers = byRoster.get(p.rosterId || p.accountId) ?? [p];
    const primaryClanMates = primaryClanMembers
      ? rosterPeers
          .filter((peer) => peer.accountId !== p.accountId && primaryClanMembers.has(peer.accountId))
          .map((peer) => primaryClanMembers.get(peer.accountId)?.current_name || peer.name)
      : [];

    const isPrimarySquad = primaryClanMates.length > 0;
    if (isPrimarySquad) hasAnyClanSquad = true;

    batchStmts.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO member_matches
            (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name,
             is_valid_activity, roster_id, clan_teammates, is_clan_squad, time_survived, kills, assists,
             damage_dealt, win_place, won)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          parsed.matchId,
          p.accountId,
          parsed.createdAt,
          matchDate,
          parsed.gameMode,
          parsed.matchType,
          parsed.mapName,
          validActivity ? 1 : 0,
          p.rosterId,
          JSON.stringify(primaryClanMates),
          isPrimarySquad ? 1 : 0,
          Math.round(p.timeSurvived),
          p.kills,
          p.assists,
          Math.round(p.damageDealt),
          p.winPlace,
          brWinEligible && p.rosterWon ? 1 : 0
        )
    );

    if (validActivity) {
      const matchMs = new Date(parsed.createdAt).getTime();
      for (const mRef of memberships) {
        const prevLastMs = mRef.last_match_at ? new Date(mRef.last_match_at).getTime() : 0;
        if (matchMs > prevLastMs) {
          const clanRow = clanById.get(mRef.managed_clan_id);
          const warningDays = clanRow?.warning_days_threshold ?? 10;
          const candidateGap = evaluateComebackGap({
            prevLastMatchAt: mRef.last_match_at,
            newMatchAt: parsed.createdAt,
            firstSeenAt: mRef.first_seen_at,
            warningDaysThreshold: warningDays,
          });
          if (candidateGap !== null) {
            comebackCandidates.push({
              managedClanId: mRef.managed_clan_id,
              accountId: p.accountId,
              name: mRef.current_name || p.name,
              firstSeenAt: mRef.first_seen_at,
              matchCreatedAt: parsed.createdAt,
              warningDaysThreshold: warningDays,
            });
          }
          mRef.last_match_at = parsed.createdAt;
          batchStmts.push(
            db
              .prepare(
                `UPDATE members
                 SET last_match_at = CASE WHEN last_match_at IS NULL OR last_match_at < ? THEN ? ELSE last_match_at END,
                     updated_at = ?
                 WHERE managed_clan_id = ? AND account_id = ?`
              )
              .bind(parsed.createdAt, parsed.createdAt, nowIso, mRef.managed_clan_id, p.accountId)
          );
        }
      }
    }
  }

  // 1b. Persist full squad/roster participants for every roster containing tracked members
  const trackedRosterKeys = new Set<string>();
  for (const p of trackedParticipants) {
    trackedRosterKeys.add(p.rosterId || p.accountId);
  }
  const rosterParticipantsToCache: ParsedParticipant[] = [];
  for (const rKey of trackedRosterKeys) {
    const peers = byRoster.get(rKey) ?? [];
    for (const peer of peers) {
      rosterParticipantsToCache.push(peer);
    }
  }
  batchStmts.push(...buildRosterUpsertStatements(db, parsed.matchId, rosterParticipantsToCache));

  // 2. Strictly per-clan Chicken Dinner grouping & Discovered Teammates recording
  const winningRostersByClan = new Map<number, Map<string, ParsedParticipant[]>>();
  const touchedClanIds: number[] = [];

  for (const [managedClanId, clanMemberMap] of membersByClan) {
    const clanParticipants = parsed.participants.filter((p) => clanMemberMap.has(p.accountId));
    if (clanParticipants.length === 0) continue;
    touchedClanIds.push(managedClanId);

    // Deduplicate discovered peers per (managedClanId, peer.accountId) for this single match
    const discoveredInMatch = new Map<string, { name: string; sampleMates: Set<string> }>();

    for (const p of clanParticipants) {
      const rosterPeers = byRoster.get(p.rosterId || p.accountId) ?? [p];
      if (
        rosterPeers.some(
          (peer) => peer.accountId !== p.accountId && clanMemberMap.has(peer.accountId)
        )
      ) {
        hasAnyClanSquad = true;
      }

      if (validActivity && brWinEligible && p.rosterWon && !parsed.isCustomMatch) {
        let clanWins = winningRostersByClan.get(managedClanId);
        if (!clanWins) {
          clanWins = new Map();
          winningRostersByClan.set(managedClanId, clanWins);
        }
        const rKey = p.rosterId || p.accountId;
        const winners = clanWins.get(rKey) ?? [];
        winners.push(p);
        clanWins.set(rKey, winners);
      }

      // Record peers NOT in THIS managed clan into discovered_teammates scoped to THIS clan
      if (validActivity && p.rosterId) {
        const myName = clanMemberMap.get(p.accountId)?.current_name || p.name;
        for (const peer of rosterPeers) {
          if (clanMemberMap.has(peer.accountId) || !peer.accountId.startsWith('account.')) continue;
          const entry = discoveredInMatch.get(peer.accountId) ?? {
            name: peer.name,
            sampleMates: new Set<string>(),
          };
          entry.name = peer.name || entry.name;
          entry.sampleMates.add(myName);
          discoveredInMatch.set(peer.accountId, entry);
        }
      }
    }

    for (const [peerAccountId, info] of discoveredInMatch) {
      batchStmts.push(
        db
          .prepare(
            `INSERT INTO discovered_teammates
              (managed_clan_id, account_id, last_name, matches_with_clan, last_played_at, sample_clan_mates)
             VALUES (?, ?, ?, 1, ?, ?)
             ON CONFLICT(managed_clan_id, account_id) DO UPDATE SET
               last_name = excluded.last_name,
               matches_with_clan = discovered_teammates.matches_with_clan + 1,
               last_played_at = MAX(discovered_teammates.last_played_at, excluded.last_played_at)`
          )
          .bind(
            managedClanId,
            peerAccountId,
            info.name,
            parsed.createdAt,
            JSON.stringify(Array.from(info.sampleMates).slice(0, 3))
          )
      );
    }
  }

  batchStmts.push(
    db
      .prepare(
        `UPDATE matches
         SET status = 'fetched', created_at = ?, duration = ?, game_mode = ?, match_type = ?, map_name = ?,
             is_custom = ?, is_valid_activity = ?, clan_member_count = ?, clan_squad_match = ?,
             fetched_at = ?, error_message = NULL
         WHERE match_id = ?`
      )
      .bind(
        parsed.createdAt,
        parsed.duration,
        parsed.gameMode,
        parsed.matchType,
        parsed.mapName,
        parsed.isCustomMatch ? 1 : 0,
        validActivity ? 1 : 0,
        trackedParticipants.length,
        hasAnyClanSquad ? 1 : 0,
        nowIso,
        parsed.matchId
      )
  );

  if (batchStmts.length > 0) {
    await db.batch(batchStmts);
  }

  // 3. Emit strictly per-clan Chicken Dinner events
  for (const [managedClanId, clanWins] of winningRostersByClan) {
    const clanMemberMap = membersByClan.get(managedClanId);
    for (const [rKey, winners] of clanWins) {
      const names = winners.map((w) => clanMemberMap?.get(w.accountId)?.current_name || w.name);
      const totalKills = winners.reduce((acc, w) => acc + w.kills, 0);
      const totalDmg = Math.round(winners.reduce((acc, w) => acc + w.damageDealt, 0));
      const mapLabel = getMapLabel(parsed.mapName);
      const isSquadWin = winners.length >= 2;
      const modeLabel = getModeLabel(parsed.gameMode);
      const added = await insertClanEvent(db, {
        managedClanId,
        dedupeKey: `win-${parsed.matchId}-${rKey}`,
        eventType: 'chicken_dinner',
        severity: 'celebration',
        accountId: winners[0]?.accountId ?? null,
        actorNames: names,
        title: isSquadWin ? `${names.join(' / ')} 战队车队吃鸡！` : `${names[0]} 成功吃鸡！`,
        detail: `${mapLabel} · ${modeLabel}${parsed.matchType === 'competitive' ? ' 竞技' : ''} · 合计 ${totalKills} 杀 / ${totalDmg} 伤害`,
        meta: {
          matchId: parsed.matchId,
          mapName: parsed.mapName,
          mapLabel,
          gameMode: parsed.gameMode,
          matchType: parsed.matchType,
          kills: totalKills,
          damage: totalDmg,
          isSquadWin,
        },
        occurredAt: parsed.createdAt,
        upsert: true,
      });
      if (added) eventsCreated++;
    }
  }

  // 4. Emit strictly per-clan Comeback events verified against preceding member_matches
  for (const cb of comebackCandidates) {
    const truePrev = await db
      .prepare(
        `SELECT MAX(match_created_at) as prev_at
         FROM member_matches
         WHERE account_id = ? AND is_valid_activity = 1 AND match_created_at < ?`
      )
      .bind(cb.accountId, cb.matchCreatedAt)
      .first<{ prev_at: string | null }>();
    const verifiedGap = evaluateComebackGap({
      prevLastMatchAt: truePrev?.prev_at ?? null,
      newMatchAt: cb.matchCreatedAt,
      firstSeenAt: cb.firstSeenAt,
      warningDaysThreshold: cb.warningDaysThreshold,
    });
    if (verifiedGap === null) continue;

    const added = await insertClanEvent(db, {
      managedClanId: cb.managedClanId,
      dedupeKey: `comeback-${cb.accountId}-${matchDate}`,
      eventType: 'comeback',
      severity: 'info',
      accountId: cb.accountId,
      actorNames: [cb.name],
      title: `${cb.name} 时隔 ${verifiedGap} 天回归开局`,
      detail: `在 ${getMapLabel(parsed.mapName)} (${getModeLabel(parsed.gameMode)}) 恢复活跃`,
      meta: { gapDays: verifiedGap, matchId: parsed.matchId },
      occurredAt: cb.matchCreatedAt,
    });
    if (added) eventsCreated++;
  }

  return { eventsCreated, touchedClanIds };
}

export async function runSyncStep(
  db: D1Database,
  env: WorkerEnv,
  triggerType: 'cron' | 'manual',
  options?: {
    managedClanId?: number;
    forcePlayers?: boolean;
    forceBefore?: string;
    targetAccountIds?: string[];
    skipClanRefresh?: boolean;
  }
): Promise<SyncStepResult> {
  const startedAt = new Date().toISOString();
  const apiKey = env.PUBG_API_KEY?.trim();

  const [apiState, allClansRes] = await Promise.all([
    getApiState(db),
    db.prepare('SELECT * FROM clans ORDER BY is_default DESC, sort_order ASC, id ASC').all<ClanDbRow>(),
  ]);

  const allClans = allClansRes.results ?? [];
  const clanById = new Map(allClans.map((c) => [c.id, c]));

  if (allClans.length === 0) {
    return {
      status: 'error',
      playersSynced: 0,
      matchesQueued: 0,
      matchesFetched: 0,
      eventsCreated: 0,
      pendingMatchesRemaining: 0,
      staleMembersRemaining: 0,
      rateLimitRemaining: null,
      rateLimitReset: null,
      message: '尚未初始化任何战队',
    };
  }

  const scopedClanId = options?.managedClanId;
  const scopedClan = scopedClanId !== undefined ? clanById.get(scopedClanId) : undefined;
  if (scopedClanId !== undefined && !scopedClan) {
    return {
      status: 'error',
      playersSynced: 0,
      matchesQueued: 0,
      matchesFetched: 0,
      eventsCreated: 0,
      pendingMatchesRemaining: 0,
      staleMembersRemaining: 0,
      rateLimitRemaining: apiState.rate_limit_remaining,
      rateLimitReset: apiState.rate_limit_reset,
      message: '指定的战队不存在',
    };
  }

  const defaultShard = scopedClan?.shard || allClans[0]?.shard || env.DEFAULT_SHARD || 'steam';
  let playersSynced = 0;
  let matchesQueued = 0;
  let matchesFetched = 0;
  let eventsCreated = 0;
  let lastRl: RateLimitInfo = {
    limit: apiState.rate_limit_limit,
    remaining: apiState.rate_limit_remaining,
    reset: apiState.rate_limit_reset,
  };
  let status: SyncStepResult['status'] = 'ok';
  let message = '增量同步完成';

  const nowSec = Math.floor(Date.now() / 1000);
  const isRateLimitedNow =
    lastRl.remaining !== null &&
    lastRl.remaining <= 0 &&
    lastRl.reset !== null &&
    nowSec < lastRl.reset;

  const priorityMatchIds: string[] = [];
  const touchedClanIds = new Set<number>();
  const forceBeforeIso =
    options?.forceBefore && !Number.isNaN(Date.parse(options.forceBefore))
      ? new Date(options.forceBefore).toISOString()
      : null;

  try {
    // 1. Refresh bound clan metadata if due (in global mode, refresh at most 1 stalest bound clan per step)
    if (apiKey && !isRateLimitedNow && !options?.skipClanRefresh) {
      const clanCooldownCutoff = new Date(Date.now() - CLAN_REFRESH_COOLDOWN_MS).toISOString();
      const clanToRefresh = scopedClan
        ? scopedClan
        : allClans
            .filter(
              (c) =>
                Boolean(c.clan_id) &&
                (!c.clan_synced_at || c.clan_synced_at < clanCooldownCutoff)
            )
            .sort((a, b) => (a.clan_synced_at || '').localeCompare(b.clan_synced_at || ''))[0];

      if (clanToRefresh) {
        try {
          const clanRes = await refreshBoundClanIfNeeded(db, apiKey, clanToRefresh, false);
          eventsCreated += clanRes.eventsCreated;
          if (clanRes.rateLimit) lastRl = clanRes.rateLimit;
          if (clanRes.refreshed) touchedClanIds.add(clanToRefresh.id);
        } catch (err) {
          if (err instanceof PubgApiError && err.status === 429) {
            await saveApiRateLimit(db, err.rateLimit);
            lastRl = err.rateLimit;
            status = 'rate_limited';
            message = '触发 PUBG 10 RPM 限流，已暂停玩家轮询并优先解析已有对局队列';
          }
        }
      }
    }

    // 2. Sync targeted members (on adopt) or up to 10 oldest-synced distinct players on one shard
    const cooldownCutoff = new Date(Date.now() - PLAYER_REFRESH_COOLDOWN_MS).toISOString();
    const effectivePlayerCutoff = forceBeforeIso
      ? forceBeforeIso
      : options?.forcePlayers
        ? null
        : cooldownCutoff;
    const targetIds = options?.targetAccountIds?.filter(Boolean).slice(0, 10) ?? [];

    if (apiKey && status !== 'rate_limited' && !isRateLimitedNow) {
      let batchShard = defaultShard;
      let batchAccountIds: string[] = [];

      if (targetIds.length > 0) {
        batchAccountIds = targetIds;
      } else if (scopedClan) {
        batchShard = scopedClan.shard || env.DEFAULT_SHARD || 'steam';
        const rows = (
          effectivePlayerCutoff === null
            ? await db
                .prepare(
                  `SELECT account_id
                   FROM members
                   WHERE managed_clan_id = ?
                   ORDER BY COALESCE(last_synced_at, '') ASC
                   LIMIT ?`
                )
                .bind(scopedClan.id, MAX_PLAYER_BATCHES_PER_STEP * 10)
                .all<{ account_id: string }>()
            : await db
                .prepare(
                  `SELECT account_id
                   FROM members
                   WHERE managed_clan_id = ?
                     AND (last_synced_at IS NULL OR last_synced_at < ?)
                   ORDER BY COALESCE(last_synced_at, '') ASC
                   LIMIT ?`
                )
                .bind(scopedClan.id, effectivePlayerCutoff, MAX_PLAYER_BATCHES_PER_STEP * 10)
                .all<{ account_id: string }>()
        ).results ?? [];
        batchAccountIds = rows.map((r) => r.account_id);
      } else {
        // Global sync: pick shard of stalest member first, then up to 10 distinct accounts on that shard
        const stalestRow =
          effectivePlayerCutoff === null
            ? await db
                .prepare(
                  `SELECT c.shard
                   FROM members m
                   INNER JOIN clans c ON c.id = m.managed_clan_id
                   ORDER BY COALESCE(m.last_synced_at, '') ASC
                   LIMIT 1`
                )
                .first<{ shard: string }>()
            : await db
                .prepare(
                  `SELECT c.shard
                   FROM members m
                   INNER JOIN clans c ON c.id = m.managed_clan_id
                   WHERE m.last_synced_at IS NULL OR m.last_synced_at < ?
                   ORDER BY COALESCE(m.last_synced_at, '') ASC
                   LIMIT 1`
                )
                .bind(effectivePlayerCutoff)
                .first<{ shard: string }>();

        if (stalestRow) {
          batchShard = stalestRow.shard || env.DEFAULT_SHARD || 'steam';
          const rows = (
            effectivePlayerCutoff === null
              ? await db
                  .prepare(
                    `SELECT m.account_id
                     FROM members m
                     INNER JOIN clans c ON c.id = m.managed_clan_id
                     WHERE c.shard = ?
                     GROUP BY m.account_id
                     ORDER BY MIN(COALESCE(m.last_synced_at, '')) ASC
                     LIMIT ?`
                  )
                  .bind(batchShard, MAX_PLAYER_BATCHES_PER_STEP * 10)
                  .all<{ account_id: string }>()
              : await db
                  .prepare(
                    `SELECT m.account_id
                     FROM members m
                     INNER JOIN clans c ON c.id = m.managed_clan_id
                     WHERE c.shard = ?
                       AND (m.last_synced_at IS NULL OR m.last_synced_at < ?)
                     GROUP BY m.account_id
                     ORDER BY MIN(COALESCE(m.last_synced_at, '')) ASC
                     LIMIT ?`
                  )
                  .bind(batchShard, effectivePlayerCutoff, MAX_PLAYER_BATCHES_PER_STEP * 10)
                  .all<{ account_id: string }>()
          ).results ?? [];
          batchAccountIds = rows.map((r) => r.account_id);
        }
      }

      if (batchAccountIds.length > 0) {
        // Load all membership rows on this shard for the selected account_ids (so 1 API call updates all clans!)
        const placeholders = batchAccountIds.map(() => '?').join(',');
        const memberRows = (
          await db
            .prepare(
              `SELECT m.managed_clan_id, m.account_id, m.current_name, m.previous_names,
                      m.clan_id, m.clan_status, m.clan_joined_at, m.clan_rejoin_streak, m.clan_rejoin_since,
                      m.ban_type, m.first_seen_at, m.last_match_at, m.last_synced_at
               FROM members m
               INNER JOIN clans c ON c.id = m.managed_clan_id
               WHERE c.shard = ? AND m.account_id IN (${placeholders})`
            )
            .bind(batchShard, ...batchAccountIds)
            .all<MemberSyncRow>()
        ).results ?? [];

        const rowsByAccount = new Map<string, MemberSyncRow[]>();
        for (const r of memberRows) {
          const list = rowsByAccount.get(r.account_id) ?? [];
          list.push(r);
          rowsByAccount.set(r.account_id, list);
        }

        if (
          targetIds.length === 0 &&
          lastRl.remaining !== null &&
          lastRl.remaining <= 1 &&
          lastRl.reset &&
          nowSec < lastRl.reset
        ) {
          status = 'partial';
          message = 'API 配额接近上限，已保留余量，下个周期自动继续';
        } else {
          try {
            const { players, rateLimit } = await fetchPlayersByIds(
              apiKey,
              batchShard,
              batchAccountIds
            );
            await saveApiRateLimit(db, rateLimit);
            lastRl = rateLimit;

            const nowIso = new Date().toISOString();
            const returnedIds = new Set<string>();

            for (const p of players) {
              returnedIds.add(p.accountId);
              const memberships = rowsByAccount.get(p.accountId);
              if (!memberships || memberships.length === 0) continue;
              playersSynced++;

              let anyFirstSync = false;

              for (const prev of memberships) {
                touchedClanIds.add(prev.managed_clan_id);
                if (!prev.last_synced_at) anyFirstSync = true;
                const clanRow = clanById.get(prev.managed_clan_id);
                const boundClan = clanRow?.clan_id ?? '';
                const clanTag = clanRow?.clan_tag ?? '';

                const prevNames = safeJsonArray<string>(prev.previous_names);
                let nextPrevNames = prevNames;
                if (prev.current_name && p.name && prev.current_name !== p.name) {
                  nextPrevNames = Array.from(new Set([...prevNames, prev.current_name]));
                  const added = await insertClanEvent(db, {
                    managedClanId: prev.managed_clan_id,
                    dedupeKey: `rename-${p.accountId}-${prev.current_name}-${p.name}`,
                    eventType: 'renamed',
                    severity: 'warning',
                    accountId: p.accountId,
                    actorNames: [p.name],
                    title: `成员修改了游戏 ID`,
                    detail: `${prev.current_name} → ${p.name}`,
                    meta: { oldName: prev.current_name, newName: p.name },
                    occurredAt: nowIso,
                  });
                  if (added) eventsCreated++;
                }

                const memberName = p.name || prev.current_name || p.accountId;
                const transition = evaluateClanMembershipTransition({
                  boundClanId: boundClan,
                  prevStatus: prev.clan_status,
                  prevClanId: prev.clan_id,
                  prevRejoinStreak: prev.clan_rejoin_streak,
                  prevRejoinSince: prev.clan_rejoin_since,
                  hasPrevSync: Boolean(prev.last_synced_at),
                  prevLastSyncedAt: prev.last_synced_at,
                  firstSeenAt: prev.first_seen_at,
                  clanJoinedAt: prev.clan_joined_at,
                  observedClanId: p.clanId,
                  nowIso,
                });

                if (transition.event === 'left_clan') {
                  const added = await insertClanEvent(db, {
                    managedClanId: prev.managed_clan_id,
                    dedupeKey: `left-${p.accountId}-${p.clanId || 'none'}-${nowIso.slice(0, 10)}`,
                    eventType: 'left_clan',
                    severity: 'critical',
                    accountId: p.accountId,
                    actorNames: [memberName],
                    title: `${memberName} 已退出${clanTag ? ` ${clanTag} ` : '本'}战队`,
                    detail: p.clanId
                      ? `${memberName} 已离开原战队 (${boundClan})，当前已加入其他战队 (${p.clanId})`
                      : `${memberName} 当前 clanId 已为空，已不在本战队`,
                    meta: { oldClanId: prev.clan_id, newClanId: p.clanId },
                    occurredAt: nowIso,
                  });
                  if (added) eventsCreated++;
                } else if (transition.event === 'joined_clan') {
                  const added = await insertClanEvent(db, {
                    managedClanId: prev.managed_clan_id,
                    dedupeKey: `joined-${p.accountId}-${boundClan}-${nowIso.slice(0, 10)}`,
                    eventType: 'joined_clan',
                    severity: 'info',
                    accountId: p.accountId,
                    actorNames: [memberName],
                    title: `${memberName} 重新加入${clanTag ? ` ${clanTag} ` : '本'}战队`,
                    detail: `${memberName} 已连续确认归属本战队 (${boundClan})`,
                    meta: { clanId: p.clanId },
                    occurredAt: nowIso,
                  });
                  if (added) eventsCreated++;
                }

                if (prev.last_synced_at && prev.ban_type !== p.banType) {
                  const isBanned = p.banType !== 'Innocent';
                  const added = await insertClanEvent(db, {
                    managedClanId: prev.managed_clan_id,
                    dedupeKey: `ban-${p.accountId}-${p.banType}-${nowIso.slice(0, 10)}`,
                    eventType: isBanned ? 'banned' : 'unbanned',
                    severity: isBanned ? 'critical' : 'info',
                    accountId: p.accountId,
                    actorNames: [memberName],
                    title: isBanned
                      ? `${memberName} 触发封禁状态 (${p.banType})`
                      : `${memberName} 封禁状态已解除`,
                    detail: `${memberName} · banType: ${prev.ban_type} → ${p.banType}`,
                    meta: { oldBanType: prev.ban_type, newBanType: p.banType },
                    occurredAt: nowIso,
                  });
                  if (added) eventsCreated++;
                }

                await db
                  .prepare(
                    `UPDATE members
                     SET current_name = ?, previous_names = ?, clan_id = ?, clan_status = ?,
                         clan_joined_at = ?, clan_rejoin_streak = ?, clan_rejoin_since = ?, ban_type = ?,
                         last_match_id = COALESCE(?, last_match_id),
                         last_synced_at = ?, last_sync_error = NULL, updated_at = ?
                     WHERE managed_clan_id = ? AND account_id = ?`
                  )
                  .bind(
                    p.name || prev.current_name,
                    JSON.stringify(nextPrevNames),
                    transition.nextClanId,
                    transition.nextStatus,
                    transition.nextClanJoinedAt,
                    transition.nextRejoinStreak,
                    transition.nextRejoinSince,
                    p.banType,
                    p.matchIds[0] ?? null,
                    nowIso,
                    nowIso,
                    prev.managed_clan_id,
                    p.accountId
                  )
                  .run();
              }

              // Queue recent matches with newest-first priority (index 0 => 100)
              const queueSourceClanId = scopedClan?.id ?? memberships[0].managed_clan_id;
              const toQueue = p.matchIds.slice(0, 30);
              if (targetIds.length > 0) {
                for (const mid of toQueue.slice(0, MAX_MATCHES_PER_STEP)) {
                  if (!priorityMatchIds.includes(mid)) priorityMatchIds.push(mid);
                }
              }
              if (toQueue.length > 0) {
                const stmts = toQueue.map((mid, idx) => {
                  const prio = idx === 0 ? 100 : idx < 5 ? 60 : 20;
                  return anyFirstSync
                    ? db
                        .prepare(
                          `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
                           VALUES (?, ?, 'pending', ?, ?, ?)
                           ON CONFLICT(match_id) DO UPDATE SET
                             status = 'pending',
                             retry_count = 0,
                             error_message = NULL,
                             priority = MAX(matches.priority, excluded.priority),
                             discovered_at = excluded.discovered_at,
                             source_clan_id = excluded.source_clan_id`
                        )
                        .bind(mid, batchShard, prio, nowIso, queueSourceClanId)
                    : db
                        .prepare(
                          `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
                           VALUES (?, ?, 'pending', ?, ?, ?)
                           ON CONFLICT(match_id) DO UPDATE SET
                             priority = MAX(matches.priority, excluded.priority),
                             source_clan_id = COALESCE(matches.source_clan_id, excluded.source_clan_id)
                           WHERE matches.status = 'pending'
                             AND (excluded.priority > matches.priority OR matches.source_clan_id IS NULL)`
                        )
                        .bind(mid, batchShard, prio, nowIso, queueSourceClanId);
                });
                const results = await db.batch(stmts);
                for (const r of results) {
                  if ((r.meta?.changes ?? 0) > 0) matchesQueued++;
                }
              }
            }

            // Mark missing IDs as synced with note so they don't starve queue
            for (const accId of batchAccountIds) {
              if (!returnedIds.has(accId)) {
                const memberships = rowsByAccount.get(accId) ?? [];
                for (const prev of memberships) {
                  touchedClanIds.add(prev.managed_clan_id);
                  await db
                    .prepare(
                      'UPDATE members SET last_synced_at = ?, last_sync_error = ?, updated_at = ? WHERE managed_clan_id = ? AND account_id = ?'
                    )
                    .bind(nowIso, 'PUBG 未返回该账号', nowIso, prev.managed_clan_id, accId)
                    .run();
                }
              }
            }
          } catch (err) {
            if (err instanceof PubgApiError && err.status === 429) {
              await saveApiRateLimit(db, err.rateLimit);
              lastRl = err.rateLimit;
              status = 'rate_limited';
              message = '已达到 10 RPM 限流，等待下分钟自动恢复';
            } else {
              throw err;
            }
          }
        }
      }
    } else if (!apiKey) {
      status = 'error';
      message = '未配置 PUBG_API_KEY Secret';
    } else if (isRateLimitedNow) {
      status = 'rate_limited';
      message = '限流冷却中，优先消化不限流的对局队列';
    }

    // 3. Pop pending matches & fetch /matches/{id} (NOT rate-limited!)
    let pendingMatches: Array<{ match_id: string; shard: string }> = [];
    if (priorityMatchIds.length > 0) {
      const targetIdsSlice = priorityMatchIds.slice(0, MAX_MATCHES_PER_STEP);
      const found =
        (
          await db
            .prepare(
              `SELECT match_id, shard FROM matches
               WHERE status = 'pending' AND retry_count < 3
                 AND match_id IN (${targetIdsSlice.map(() => '?').join(',')})`
            )
            .bind(...targetIdsSlice)
            .all<{ match_id: string; shard: string }>()
        ).results ?? [];
      const byMatchId = new Map(found.map((r) => [r.match_id, r]));
      pendingMatches = targetIdsSlice
        .map((id) => byMatchId.get(id))
        .filter((r): r is { match_id: string; shard: string } => Boolean(r));
    } else if (targetIds.length === 0) {
      pendingMatches =
        (
          scopedClan
            ? await db
                .prepare(
                  `SELECT match_id, shard FROM matches
                   WHERE status = 'pending' AND retry_count < 3
                     AND source_clan_id = ?
                   ORDER BY priority DESC, discovered_at DESC
                   LIMIT ?`
                )
                .bind(scopedClan.id, MAX_MATCHES_PER_STEP)
                .all<{ match_id: string; shard: string }>()
            : await db
                .prepare(
                  `SELECT match_id, shard FROM matches
                   WHERE status = 'pending' AND retry_count < 3
                   ORDER BY priority DESC, discovered_at DESC
                   LIMIT ?`
                )
                .bind(MAX_MATCHES_PER_STEP)
                .all<{ match_id: string; shard: string }>()
        ).results ?? [];
    }

    if (pendingMatches.length > 0) {
      // Load all tracked members once across all clans so each fetched match benefits every clan strictly isolated
      const allMembers =
        (
          await db
            .prepare(
              'SELECT managed_clan_id, account_id, current_name, last_match_at, first_seen_at FROM members'
            )
            .all<TrackedMemberMatchRef>()
        ).results ?? [];

      for (let i = 0; i < pendingMatches.length; i += MATCH_CONCURRENCY) {
        const chunk = pendingMatches.slice(i, i + MATCH_CONCURRENCY);
        const fetchedResults = await Promise.all(
          chunk.map(async (item) => {
            try {
              const parsed = await fetchMatchDetail(item.shard || defaultShard, item.match_id);
              return { item, parsed, error: null as string | null };
            } catch (err) {
              return { item, parsed: null, error: err instanceof Error ? err.message : String(err) };
            }
          })
        );

        for (const { item, parsed, error } of fetchedResults) {
          const nowIso = new Date().toISOString();
          if (error) {
            await db
              .prepare(
                `UPDATE matches SET retry_count = retry_count + 1, status = CASE WHEN retry_count >= 2 THEN 'failed' ELSE 'pending' END, error_message = ? WHERE match_id = ?`
              )
              .bind(error, item.match_id)
              .run();
            continue;
          }
          if (!parsed) {
            await db
              .prepare(
                `UPDATE matches SET status = 'failed', error_message = '404 Not Found', fetched_at = ? WHERE match_id = ?`
              )
              .bind(nowIso, item.match_id)
              .run();
            continue;
          }

          matchesFetched++;
          const ingestRes = await ingestParsedMatch(db, parsed, allMembers, clanById);
          eventsCreated += ingestRes.eventsCreated;
          for (const cid of ingestRes.touchedClanIds) {
            touchedClanIds.add(cid);
          }
        }
      }
    }
  } catch (err) {
    status = 'error';
    message = err instanceof Error ? err.message : String(err);
  }

  const finishedAt = new Date().toISOString();
  const staleCutoff = forceBeforeIso ?? new Date(Date.now() - PLAYER_REFRESH_COOLDOWN_MS).toISOString();

  const [pendingCountRow, staleCountRow] = await Promise.all([
    scopedClan
      ? db
          .prepare(
            `SELECT COUNT(*) as cnt FROM matches WHERE status = 'pending' AND retry_count < 3 AND source_clan_id = ?`
          )
          .bind(scopedClan.id)
          .first<{ cnt: number }>()
      : db
          .prepare(`SELECT COUNT(*) as cnt FROM matches WHERE status = 'pending' AND retry_count < 3`)
          .first<{ cnt: number }>(),
    scopedClan
      ? db
          .prepare(
            `SELECT COUNT(*) as cnt FROM members WHERE managed_clan_id = ? AND (last_synced_at IS NULL OR last_synced_at < ?)`
          )
          .bind(scopedClan.id, staleCutoff)
          .first<{ cnt: number }>()
      : db
          .prepare(
            `SELECT COUNT(DISTINCT account_id) as cnt FROM members WHERE last_synced_at IS NULL OR last_synced_at < ?`
          )
          .bind(staleCutoff)
          .first<{ cnt: number }>(),
  ]);

  const pendingMatchesRemaining = pendingCountRow?.cnt ?? 0;
  const staleMembersRemaining = staleCountRow?.cnt ?? 0;

  if (status === 'ok' && (pendingMatchesRemaining > 0 || staleMembersRemaining > 0)) {
    status = 'partial';
    message = `已完成本批次（成员 ${playersSynced} / 对局 ${matchesFetched}），剩余待同步队列 ${pendingMatchesRemaining} 场`;
  } else if (status === 'ok') {
    message =
      playersSynced === 0 && matchesFetched === 0
        ? '已是最新数据，无新增变动'
        : `同步完成：成员 ${playersSynced}，新解析对局 ${matchesFetched}${eventsCreated > 0 ? `，新增动态 ${eventsCreated} 条` : ''}`;
  }

  // Stamp per-clan last_synced_at ONLY for clans actually touched (or explicitly checked with status === 'ok')
  const clansToStamp = new Set<number>(touchedClanIds);
  if (scopedClan && status === 'ok') {
    clansToStamp.add(scopedClan.id);
    touchedClanIds.add(scopedClan.id);
  }
  const touchedList = Array.from(touchedClanIds).sort((a, b) => a - b);

  const finalizeStmts: D1PreparedStatement[] = Array.from(clansToStamp).map((cid) =>
    db.prepare('UPDATE clans SET last_synced_at = ? WHERE id = ?').bind(finishedAt, cid)
  );
  finalizeStmts.push(
    db
      .prepare(
        `INSERT INTO sync_runs
          (managed_clan_id, touched_clan_ids, trigger_type, players_synced, matches_queued, matches_fetched, events_created, rate_limit_remaining, status, message, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        scopedClan?.id ?? null,
        JSON.stringify(touchedList),
        triggerType,
        playersSynced,
        matchesQueued,
        matchesFetched,
        eventsCreated,
        lastRl.remaining,
        status,
        message,
        startedAt,
        finishedAt
      )
  );
  await db.batch(finalizeStmts);

  if (triggerType === 'cron' && status === 'ok') {
    try {
      await trickleRefreshMemberSeasonStats(db, env);
    } catch {
      // Best-effort background cache warming; never fail main sync
    }
  }

  return {
    status,
    playersSynced,
    matchesQueued,
    matchesFetched,
    eventsCreated,
    pendingMatchesRemaining,
    staleMembersRemaining,
    rateLimitRemaining: lastRl.remaining,
    rateLimitReset: lastRl.reset,
    message,
  };
}
