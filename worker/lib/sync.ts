import type { ClanEventType, EventSeverity, SyncStepResult } from '../../shared/types';
import type { WorkerEnv } from '../env';
import { getMapLabel, getModeLabel, toShanghaiDateString } from './maps';
import {
  fetchClanInfo,
  fetchMatchDetail,
  fetchPlayersByIds,
  PubgApiError,
  type RateLimitInfo,
} from './pubg';
import { evaluateComebackGap, isBattleRoyaleWinEligible, isValidActivityMatch } from './scoring';
import { trickleRefreshMemberSeasonStats } from './seasons';

interface ConfigRow {
  clan_id: string;
  clan_name: string;
  clan_tag: string;
  clan_level: number;
  clan_member_count: number;
  clan_synced_at: string | null;
  shard: string;
  warning_days_threshold: number;
  rate_limit_limit: number;
  rate_limit_remaining: number | null;
  rate_limit_reset: number | null;
}

interface MemberRow {
  account_id: string;
  current_name: string;
  previous_names: string;
  clan_id: string;
  clan_status: string;
  ban_type: string;
  last_match_at: string | null;
  last_synced_at: string | null;
}

const MAX_PLAYER_BATCHES_PER_STEP = 2; // 20 players = 2 rate-limited calls (safe for 10 RPM)
const MAX_MATCHES_PER_STEP = 12; // /matches is NOT rate-limited; 12 keeps CF Free CPU & subrequest cap safe
const MATCH_CONCURRENCY = 4;
const PLAYER_REFRESH_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const CLAN_REFRESH_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes

function safeJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveRateLimit(db: D1Database, rl: RateLimitInfo): Promise<void> {
  if (rl.limit === null && rl.remaining === null && rl.reset === null) return;
  await db
    .prepare(
      `UPDATE clan_config
       SET rate_limit_limit = COALESCE(?, rate_limit_limit),
           rate_limit_remaining = COALESCE(?, rate_limit_remaining),
           rate_limit_reset = COALESCE(?, rate_limit_reset),
           updated_at = ?
       WHERE id = 1`
    )
    .bind(rl.limit, rl.remaining, rl.reset, new Date().toISOString())
    .run();
}

export async function insertClanEvent(
  db: D1Database,
  ev: {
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
  const sql = ev.upsert
    ? `INSERT INTO clan_events
        (dedupe_key, event_type, severity, account_id, actor_names, title, detail, meta_json, occurred_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(dedupe_key) DO UPDATE SET
         actor_names = excluded.actor_names,
         title = excluded.title,
         detail = excluded.detail,
         meta_json = excluded.meta_json`
    : `INSERT OR IGNORE INTO clan_events
        (dedupe_key, event_type, severity, account_id, actor_names, title, detail, meta_json, occurred_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const res = await db
    .prepare(sql)
    .bind(
      ev.dedupeKey ?? null,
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
  config: ConfigRow,
  force = false
): Promise<{ eventsCreated: number; rateLimit: RateLimitInfo | null }> {
  if (!config.clan_id) return { eventsCreated: 0, rateLimit: null };
  const lastSyncMs = config.clan_synced_at ? new Date(config.clan_synced_at).getTime() : 0;
  if (!force && Date.now() - lastSyncMs < CLAN_REFRESH_COOLDOWN_MS) {
    return { eventsCreated: 0, rateLimit: null };
  }

  const { clan, rateLimit } = await fetchClanInfo(apiKey, config.shard || 'steam', config.clan_id);
  await saveRateLimit(db, rateLimit);

  const now = new Date().toISOString();
  let eventsCreated = 0;

  if (config.clan_synced_at) {
    if (config.clan_member_count > 0 && clan.clanMemberCount !== config.clan_member_count) {
      const diff = clan.clanMemberCount - config.clan_member_count;
      const added = await insertClanEvent(db, {
        dedupeKey: `clan-count-${clan.clanId}-${clan.clanMemberCount}-${now.slice(0, 13)}`,
        eventType: 'member_count_change',
        severity: diff > 0 ? 'info' : 'warning',
        actorNames: [clan.clanName || config.clan_name],
        title:
          diff > 0
            ? `战队新增 ${diff} 名成员（待补录监控）`
            : `战队总人数减少 ${Math.abs(diff)} 人`,
        detail: `官方战队人数：${config.clan_member_count} → ${clan.clanMemberCount} 人`,
        meta: { oldCount: config.clan_member_count, newCount: clan.clanMemberCount, diff },
        occurredAt: now,
      });
      if (added) eventsCreated++;
    }
    if (config.clan_level > 0 && clan.clanLevel > config.clan_level) {
      const added = await insertClanEvent(db, {
        dedupeKey: `clan-level-${clan.clanId}-${clan.clanLevel}`,
        eventType: 'clan_level_up',
        severity: 'celebration',
        actorNames: [clan.clanName || config.clan_name],
        title: `战队升级至 Lv.${clan.clanLevel}`,
        detail: `[${clan.clanTag}] ${clan.clanName} 战队等级提升：Lv.${config.clan_level} → Lv.${clan.clanLevel}`,
        meta: { oldLevel: config.clan_level, newLevel: clan.clanLevel },
        occurredAt: now,
      });
      if (added) eventsCreated++;
    }
  }

  await db
    .prepare(
      `UPDATE clan_config
       SET clan_name = ?, clan_tag = ?, clan_level = ?, clan_member_count = ?, clan_synced_at = ?, updated_at = ?
       WHERE id = 1`
    )
    .bind(clan.clanName, clan.clanTag, clan.clanLevel, clan.clanMemberCount, now, now)
    .run();

  return { eventsCreated, rateLimit };
}

export async function runSyncStep(
  db: D1Database,
  env: WorkerEnv,
  triggerType: 'cron' | 'manual',
  options?: { forcePlayers?: boolean; targetAccountIds?: string[]; skipClanRefresh?: boolean }
): Promise<SyncStepResult> {
  const startedAt = new Date().toISOString();
  const apiKey = env.PUBG_API_KEY?.trim();

  const config = await db
    .prepare('SELECT * FROM clan_config WHERE id = 1')
    .first<ConfigRow>();

  if (!config) {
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
      message: '未初始化 clan_config 表',
    };
  }

  const shard = config.shard || env.DEFAULT_SHARD || 'steam';
  let playersSynced = 0;
  let matchesQueued = 0;
  let matchesFetched = 0;
  let eventsCreated = 0;
  let lastRl: RateLimitInfo = {
    limit: config.rate_limit_limit,
    remaining: config.rate_limit_remaining,
    reset: config.rate_limit_reset,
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

  try {
    // 1. Refresh bound clan metadata if due and we have API key + quota
    if (apiKey && !isRateLimitedNow && !options?.skipClanRefresh) {
      try {
        const clanRes = await refreshBoundClanIfNeeded(db, apiKey, config, false);
        eventsCreated += clanRes.eventsCreated;
        if (clanRes.rateLimit) lastRl = clanRes.rateLimit;
      } catch (err) {
        if (err instanceof PubgApiError && err.status === 429) {
          await saveRateLimit(db, err.rateLimit);
          lastRl = err.rateLimit;
          status = 'rate_limited';
          message = '触发 PUBG 10 RPM 限流，已暂停玩家轮询并优先解析已有对局队列';
        }
      }
    }

    // 2. Sync targeted members (on adopt) or up to 20 oldest-synced members (2 API calls max)
    const cooldownCutoff = new Date(Date.now() - PLAYER_REFRESH_COOLDOWN_MS).toISOString();
    const targetIds = options?.targetAccountIds?.filter(Boolean).slice(0, 10) ?? [];
    if (apiKey && status !== 'rate_limited' && !isRateLimitedNow) {
      const staleQuery =
        targetIds.length > 0
          ? db
              .prepare(
                `SELECT account_id, current_name, previous_names, clan_id, clan_status, ban_type, last_match_at, last_synced_at
                 FROM members
                 WHERE account_id IN (${targetIds.map(() => '?').join(',')})`
              )
              .bind(...targetIds)
          : options?.forcePlayers
            ? db
                .prepare(
                  `SELECT account_id, current_name, previous_names, clan_id, clan_status, ban_type, last_match_at, last_synced_at
                   FROM members
                   ORDER BY COALESCE(last_synced_at, '') ASC
                   LIMIT ?`
                )
                .bind(MAX_PLAYER_BATCHES_PER_STEP * 10)
            : db
                .prepare(
                  `SELECT account_id, current_name, previous_names, clan_id, clan_status, ban_type, last_match_at, last_synced_at
                   FROM members
                   WHERE last_synced_at IS NULL OR last_synced_at < ?
                   ORDER BY COALESCE(last_synced_at, '') ASC
                   LIMIT ?`
                )
                .bind(cooldownCutoff, MAX_PLAYER_BATCHES_PER_STEP * 10);

      const staleRows = (await staleQuery.all<MemberRow>()).results ?? [];

      for (let i = 0; i < staleRows.length; i += 10) {
        if (
          targetIds.length === 0 &&
          lastRl.remaining !== null &&
          lastRl.remaining <= 1 &&
          lastRl.reset &&
          nowSec < lastRl.reset
        ) {
          status = 'partial';
          message = 'API 配额接近上限，已保留余量，下个周期自动继续';
          break;
        }
        const batch = staleRows.slice(i, i + 10);
        const byId = new Map(batch.map((m) => [m.account_id, m]));
        try {
          const { players, rateLimit } = await fetchPlayersByIds(
            apiKey,
            shard,
            batch.map((m) => m.account_id)
          );
          await saveRateLimit(db, rateLimit);
          lastRl = rateLimit;

          const nowIso = new Date().toISOString();
          const returnedIds = new Set<string>();

          for (const p of players) {
            returnedIds.add(p.accountId);
            const prev = byId.get(p.accountId);
            if (!prev) continue;
            playersSynced++;

            const prevNames = safeJsonArray<string>(prev.previous_names);
            let nextPrevNames = prevNames;
            if (prev.current_name && p.name && prev.current_name !== p.name) {
              nextPrevNames = Array.from(new Set([...prevNames, prev.current_name]));
              const added = await insertClanEvent(db, {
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

            const boundClan = config.clan_id;
            const nextClanStatus = boundClan
              ? p.clanId === boundClan
                ? 'in_clan'
                : 'left'
              : p.clanId
                ? 'in_clan'
                : 'unknown';

            if (boundClan && prev.last_synced_at) {
              if (prev.clan_status === 'in_clan' && nextClanStatus === 'left') {
                const added = await insertClanEvent(db, {
                  dedupeKey: `left-${p.accountId}-${p.clanId || 'none'}-${nowIso.slice(0, 10)}`,
                  eventType: 'left_clan',
                  severity: 'critical',
                  accountId: p.accountId,
                  actorNames: [p.name],
                  title: `检测到成员已退出${config.clan_tag ? ` ${config.clan_tag} ` : '本'}战队`,
                  detail: p.clanId
                    ? `原战队 ${boundClan} → 当前已加入其他战队 (${p.clanId})`
                    : `成员当前 clanId 已为空`,
                  meta: { oldClanId: prev.clan_id, newClanId: p.clanId },
                  occurredAt: nowIso,
                });
                if (added) eventsCreated++;
              } else if (prev.clan_status === 'left' && nextClanStatus === 'in_clan') {
                const added = await insertClanEvent(db, {
                  dedupeKey: `joined-${p.accountId}-${boundClan}-${nowIso.slice(0, 10)}`,
                  eventType: 'joined_clan',
                  severity: 'info',
                  accountId: p.accountId,
                  actorNames: [p.name],
                  title: `成员重新加入${config.clan_tag ? ` ${config.clan_tag} ` : '本'}战队`,
                  detail: `${p.name} 当前已归属本战队 (${boundClan})`,
                  meta: { clanId: p.clanId },
                  occurredAt: nowIso,
                });
                if (added) eventsCreated++;
              }
            }

            if (prev.last_synced_at && prev.ban_type !== p.banType) {
              const isBanned = p.banType !== 'Innocent';
              const added = await insertClanEvent(db, {
                dedupeKey: `ban-${p.accountId}-${p.banType}-${nowIso.slice(0, 10)}`,
                eventType: isBanned ? 'banned' : 'unbanned',
                severity: isBanned ? 'critical' : 'info',
                accountId: p.accountId,
                actorNames: [p.name],
                title: isBanned ? `账号触发封禁状态 (${p.banType})` : `账号封禁状态已解除`,
                detail: `banType: ${prev.ban_type} → ${p.banType}`,
                meta: { oldBanType: prev.ban_type, newBanType: p.banType },
                occurredAt: nowIso,
              });
              if (added) eventsCreated++;
            }

            await db
              .prepare(
                `UPDATE members
                 SET current_name = ?, previous_names = ?, clan_id = ?, clan_status = ?, ban_type = ?,
                     last_match_id = COALESCE(?, last_match_id),
                     last_synced_at = ?, last_sync_error = NULL, updated_at = ?
                 WHERE account_id = ?`
              )
              .bind(
                p.name || prev.current_name,
                JSON.stringify(nextPrevNames),
                p.clanId,
                nextClanStatus,
                p.banType,
                p.matchIds[0] ?? null,
                nowIso,
                nowIso,
                p.accountId
              )
              .run();

            // Queue recent matches with newest-first priority (index 0 => 100!)
            // On a member's first-ever sync, re-queue already-fetched overlapping matches so clan squad links backfill automatically.
            const isFirstSync = !prev.last_synced_at;
            const toQueue = p.matchIds.slice(0, 30);
            if (targetIds.length > 0) {
              for (const mid of toQueue.slice(0, MAX_MATCHES_PER_STEP)) {
                if (!priorityMatchIds.includes(mid)) priorityMatchIds.push(mid);
              }
            }
            if (toQueue.length > 0) {
              const stmts = toQueue.map((mid, idx) => {
                const prio = idx === 0 ? 100 : idx < 5 ? 60 : 20;
                return isFirstSync
                  ? db
                      .prepare(
                        `INSERT INTO matches (match_id, shard, status, priority, discovered_at)
                         VALUES (?, ?, 'pending', ?, ?)
                         ON CONFLICT(match_id) DO UPDATE SET
                           status = 'pending',
                           priority = MAX(matches.priority, excluded.priority),
                           discovered_at = excluded.discovered_at`
                      )
                      .bind(mid, shard, prio, nowIso)
                  : db
                      .prepare(
                        `INSERT INTO matches (match_id, shard, status, priority, discovered_at)
                         VALUES (?, ?, 'pending', ?, ?)
                         ON CONFLICT(match_id) DO UPDATE SET priority = MAX(matches.priority, excluded.priority)`
                      )
                      .bind(mid, shard, prio, nowIso);
              });
              const results = await db.batch(stmts);
              for (const r of results) {
                if ((r.meta?.changes ?? 0) > 0) matchesQueued++;
              }
            }
          }

          // Mark missing IDs as synced with note so they don't starve queue
          for (const m of batch) {
            if (!returnedIds.has(m.account_id)) {
              await db
                .prepare('UPDATE members SET last_synced_at = ?, last_sync_error = ?, updated_at = ? WHERE account_id = ?')
                .bind(nowIso, 'PUBG 未返回该账号', nowIso, m.account_id)
                .run();
            }
          }
        } catch (err) {
          if (err instanceof PubgApiError && err.status === 429) {
            await saveRateLimit(db, err.rateLimit);
            lastRl = err.rateLimit;
            status = 'rate_limited';
            message = '已达到 10 RPM 限流，等待下分钟自动恢复';
            break;
          }
          throw err;
        }
      }
    } else if (!apiKey) {
      status = 'error';
      message = '未配置 PUBG_API_KEY Secret';
    } else if (isRateLimitedNow) {
      status = 'rate_limited';
      message = '限流冷却中，优先消化不限流的对局队列';
    }

    // 3. Pop up to 12 pending matches & fetch /matches/{id} (NOT rate-limited!)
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
          await db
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
      // Load tracked members map once for O(1) lookup during match parsing
      const allMembers = (
        await db
          .prepare('SELECT account_id, current_name, last_match_at, first_seen_at FROM members')
          .all<{
            account_id: string;
            current_name: string;
            last_match_at: string | null;
            first_seen_at: string;
          }>()
      ).results ?? [];
      const memberMap = new Map(allMembers.map((m) => [m.account_id, m]));

      for (let i = 0; i < pendingMatches.length; i += MATCH_CONCURRENCY) {
        const chunk = pendingMatches.slice(i, i + MATCH_CONCURRENCY);
        const fetchedResults = await Promise.all(
          chunk.map(async (item) => {
            try {
              const parsed = await fetchMatchDetail(item.shard || shard, item.match_id);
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
              .prepare(`UPDATE matches SET status = 'failed', error_message = '404 Not Found', fetched_at = ? WHERE match_id = ?`)
              .bind(nowIso, item.match_id)
              .run();
            continue;
          }

          matchesFetched++;
          const validActivity = isValidActivityMatch(parsed.matchType, parsed.mapName);
          const brWinEligible = validActivity && isBattleRoyaleWinEligible(parsed.matchType, parsed.gameMode);
          const matchDate = toShanghaiDateString(parsed.createdAt);

          // Group participants by rosterId
          const byRoster = new Map<string, typeof parsed.participants>();
          for (const p of parsed.participants) {
            const key = p.rosterId || p.accountId;
            const list = byRoster.get(key) ?? [];
            list.push(p);
            byRoster.set(key, list);
          }

          const clanParticipants = parsed.participants.filter((p) => memberMap.has(p.accountId));
          let hasClanSquad = false;

          // Track winning clan rosters for combined chicken dinner events
          const winningClanRosters = new Map<string, typeof parsed.participants>();

          const batchStmts: D1PreparedStatement[] = [];
          const comebackCandidates: Array<{
            accountId: string;
            name: string;
            firstSeenAt: string;
            matchCreatedAt: string;
          }> = [];

          for (const p of clanParticipants) {
            const rosterPeers = byRoster.get(p.rosterId || p.accountId) ?? [p];
            const clanMates = rosterPeers
              .filter((peer) => peer.accountId !== p.accountId && memberMap.has(peer.accountId))
              .map((peer) => memberMap.get(peer.accountId)?.current_name || peer.name);

            const isClanSquad = clanMates.length > 0;
            if (isClanSquad) hasClanSquad = true;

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
                  JSON.stringify(clanMates),
                  isClanSquad ? 1 : 0,
                  Math.round(p.timeSurvived),
                  p.kills,
                  p.assists,
                  Math.round(p.damageDealt),
                  p.winPlace,
                  brWinEligible && p.rosterWon ? 1 : 0
                )
            );

            // Update member last_match_at & detect comeback if valid activity match
            if (validActivity) {
              const existingMember = memberMap.get(p.accountId);
              const prevLastMs = existingMember?.last_match_at
                ? new Date(existingMember.last_match_at).getTime()
                : 0;
              const matchMs = new Date(parsed.createdAt).getTime();

              if (matchMs > prevLastMs) {
                // Only consider comeback after initial onboarding/backfill has settled
                if (existingMember) {
                  const candidateGap = evaluateComebackGap({
                    prevLastMatchAt: existingMember.last_match_at,
                    newMatchAt: parsed.createdAt,
                    firstSeenAt: existingMember.first_seen_at,
                    warningDaysThreshold: config.warning_days_threshold,
                  });
                  if (candidateGap !== null) {
                    comebackCandidates.push({
                      accountId: p.accountId,
                      name: existingMember.current_name || p.name,
                      firstSeenAt: existingMember.first_seen_at,
                      matchCreatedAt: parsed.createdAt,
                    });
                  }
                  existingMember.last_match_at = parsed.createdAt;
                }
                batchStmts.push(
                  db
                    .prepare(
                      `UPDATE members
                       SET last_match_at = CASE WHEN last_match_at IS NULL OR last_match_at < ? THEN ? ELSE last_match_at END,
                           updated_at = ?
                       WHERE account_id = ?`
                    )
                    .bind(parsed.createdAt, parsed.createdAt, nowIso, p.accountId)
                );
              }

              // Track Chicken Dinner (Battle Royale modes only, excluding 8v8 TDM/Arcade)
              if (brWinEligible && p.rosterWon && !parsed.isCustomMatch) {
                const rKey = p.rosterId || p.accountId;
                const winners = winningClanRosters.get(rKey) ?? [];
                winners.push(p);
                winningClanRosters.set(rKey, winners);
              }
            }

            // Record non-tracked squadmates into discovered_teammates!
            if (validActivity && p.rosterId) {
              const nonTrackedPeers = rosterPeers.filter(
                (peer) => !memberMap.has(peer.accountId) && peer.accountId.startsWith('account.')
              );
              const clanMemberName = memberMap.get(p.accountId)?.current_name || p.name;
              for (const peer of nonTrackedPeers) {
                batchStmts.push(
                  db
                    .prepare(
                      `INSERT INTO discovered_teammates (account_id, last_name, matches_with_clan, last_played_at, sample_clan_mates)
                       VALUES (?, ?, 1, ?, ?)
                       ON CONFLICT(account_id) DO UPDATE SET
                         last_name = excluded.last_name,
                         matches_with_clan = discovered_teammates.matches_with_clan + 1,
                         last_played_at = MAX(discovered_teammates.last_played_at, excluded.last_played_at)`
                    )
                    .bind(peer.accountId, peer.name, parsed.createdAt, JSON.stringify([clanMemberName]))
                );
              }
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
                clanParticipants.length,
                hasClanSquad ? 1 : 0,
                nowIso,
                parsed.matchId
              )
          );

          if (batchStmts.length > 0) {
            await db.batch(batchStmts);
          }

          // Emit synthesized Chicken Dinner events (deduplicated per winning clan roster!)
          for (const [rKey, winners] of winningClanRosters) {
            const names = winners.map((w) => memberMap.get(w.accountId)?.current_name || w.name);
            const totalKills = winners.reduce((acc, w) => acc + w.kills, 0);
            const totalDmg = Math.round(winners.reduce((acc, w) => acc + w.damageDealt, 0));
            const mapLabel = getMapLabel(parsed.mapName);
            const isSquadWin = winners.length >= 2;
            const modeLabel = getModeLabel(parsed.gameMode);
            const added = await insertClanEvent(db, {
              dedupeKey: `win-${parsed.matchId}-${rKey}`,
              eventType: 'chicken_dinner',
              severity: 'celebration',
              accountId: winners[0]?.accountId ?? null,
              actorNames: names,
              title: isSquadWin
                ? `${names.join(' / ')} 战队车队吃鸡！`
                : `${names[0]} 成功吃鸡！`,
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

          // Emit Comeback events after verifying against true preceding match in member_matches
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
              warningDaysThreshold: config.warning_days_threshold,
            });
            if (verifiedGap === null) continue;

            const added = await insertClanEvent(db, {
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
        }
      }
    }
  } catch (err) {
    status = 'error';
    message = err instanceof Error ? err.message : String(err);
  }

  const finishedAt = new Date().toISOString();

  const [pendingCountRow, staleCountRow] = await Promise.all([
    db.prepare(`SELECT COUNT(*) as cnt FROM matches WHERE status = 'pending' AND retry_count < 3`).first<{ cnt: number }>(),
    db
      .prepare(`SELECT COUNT(*) as cnt FROM members WHERE last_synced_at IS NULL OR last_synced_at < ?`)
      .bind(new Date(Date.now() - PLAYER_REFRESH_COOLDOWN_MS).toISOString())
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

  await db
    .prepare(
      `INSERT INTO sync_runs
        (trigger_type, players_synced, matches_queued, matches_fetched, events_created, rate_limit_remaining, status, message, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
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
    .run();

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
