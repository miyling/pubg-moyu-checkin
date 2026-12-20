import type { MatchRosterDTO, MatchRosterPlayerDTO } from '../../shared/types';
import { fetchMatchDetail, type ParsedMatch, type ParsedParticipant } from './pubg';

interface RosterMemberDbRow {
  match_id: string;
  roster_id: string;
  account_id: string;
  player_name: string;
  kills: number;
  assists: number;
  dbnos: number;
  headshot_kills: number;
  revives: number;
  damage_dealt: number;
  time_survived: number;
  longest_kill: number;
  win_place: number;
  death_type: string;
}

interface MemberMatchRow {
  match_id: string;
  account_id: string;
  roster_id: string;
  time_survived: number;
  kills: number;
  assists: number;
  damage_dealt: number;
  win_place: number;
  won: number;
}

interface ClanMemberLiteRow {
  account_id: string;
  current_name: string;
  nickname: string;
}

export function buildRosterUpsertStatements(
  db: D1Database,
  matchId: string,
  participants: ParsedParticipant[]
): D1PreparedStatement[] {
  const seen = new Set<string>();
  const stmts: D1PreparedStatement[] = [];

  for (const p of participants) {
    if (!p.accountId || seen.has(p.accountId)) continue;
    seen.add(p.accountId);
    stmts.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO match_roster_members
            (match_id, roster_id, account_id, player_name, kills, assists, dbnos, headshot_kills,
             revives, damage_dealt, time_survived, longest_kill, win_place, death_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          matchId,
          p.rosterId || p.accountId,
          p.accountId,
          p.name || '',
          Math.max(0, Math.round(p.kills ?? 0)),
          Math.max(0, Math.round(p.assists ?? 0)),
          Math.max(0, Math.round(p.dbnos ?? 0)),
          Math.max(0, Math.round(p.headshotKills ?? 0)),
          Math.max(0, Math.round(p.revives ?? 0)),
          Math.max(0, Math.round(p.damageDealt ?? 0)),
          Math.max(0, Math.round(p.timeSurvived ?? 0)),
          Math.max(0, Math.round(p.longestKill ?? 0)),
          Math.max(0, Math.round(p.winPlace ?? 0)),
          p.deathType ?? ''
        )
    );
  }

  return stmts;
}

async function loadClanMembersByIds(
  db: D1Database,
  managedClanId: number,
  accountIds: string[]
): Promise<Map<string, ClanMemberLiteRow>> {
  const cleaned = Array.from(new Set(accountIds.filter(Boolean)));
  if (cleaned.length === 0) return new Map();

  const placeholders = cleaned.map(() => '?').join(',');
  const res = await db
    .prepare(
      `SELECT account_id, current_name, nickname
       FROM members
       WHERE managed_clan_id = ? AND account_id IN (${placeholders})`
    )
    .bind(managedClanId, ...cleaned)
    .all<ClanMemberLiteRow>();

  return new Map((res.results ?? []).map((row) => [row.account_id, row]));
}

function buildRosterDTO(params: {
  matchId: string;
  rosterId: string;
  winPlace: number;
  won: boolean;
  source: MatchRosterDTO['source'];
  isComplete: boolean;
  note?: string;
  members: MatchRosterPlayerDTO[];
}): MatchRosterDTO {
  const sorted = [...params.members].sort(
    (a, b) =>
      b.damageDealt - a.damageDealt ||
      b.kills - a.kills ||
      b.assists - a.assists ||
      b.timeSurvived - a.timeSurvived ||
      Number(b.isSelf) - Number(a.isSelf)
  );

  let kills = 0;
  let assists = 0;
  let dbnos = 0;
  let headshotKills = 0;
  let revives = 0;
  let damageDealt = 0;
  let maxTimeSurvived = 0;

  for (const m of sorted) {
    kills += m.kills;
    assists += m.assists;
    dbnos += m.dbnos;
    headshotKills += m.headshotKills;
    revives += m.revives;
    damageDealt += m.damageDealt;
    if (m.timeSurvived > maxTimeSurvived) maxTimeSurvived = m.timeSurvived;
  }

  return {
    matchId: params.matchId,
    rosterId: params.rosterId,
    winPlace: params.winPlace,
    won: params.won,
    source: params.source,
    isComplete: params.isComplete,
    ...(params.note ? { note: params.note } : {}),
    totals: {
      kills,
      assists,
      dbnos,
      headshotKills,
      revives,
      damageDealt: Math.round(damageDealt),
      maxTimeSurvived,
    },
    members: sorted,
  };
}

function mapCachedRowToPlayer(
  row: RosterMemberDbRow,
  selfAccountId: string,
  clanMemberMap: Map<string, ClanMemberLiteRow>
): MatchRosterPlayerDTO {
  const clanMember = clanMemberMap.get(row.account_id);
  return {
    accountId: row.account_id,
    playerName: clanMember?.current_name || row.player_name || row.account_id,
    nickname: clanMember?.nickname || '',
    isSelf: row.account_id === selfAccountId,
    isClanMember: Boolean(clanMember),
    kills: row.kills,
    assists: row.assists,
    dbnos: row.dbnos,
    headshotKills: row.headshot_kills,
    revives: row.revives,
    damageDealt: Math.round(row.damage_dealt),
    timeSurvived: Math.round(row.time_survived),
    longestKill: Math.round(row.longest_kill),
    winPlace: row.win_place,
    deathType: row.death_type || '',
  };
}

export async function getMemberMatchRoster(
  db: D1Database,
  options: {
    managedClanId: number;
    accountId: string;
    matchId: string;
    defaultShard: string;
    fetchMatch?: (shard: string, matchId: string) => Promise<ParsedMatch | null>;
  }
): Promise<MatchRosterDTO | null> {
  const { managedClanId, accountId, matchId, defaultShard } = options;

  const [selfMember, mmRow, matchRow] = await Promise.all([
    db
      .prepare(
        'SELECT account_id, current_name, nickname FROM members WHERE managed_clan_id = ? AND account_id = ?'
      )
      .bind(managedClanId, accountId)
      .first<ClanMemberLiteRow>(),
    db
      .prepare(
        `SELECT match_id, account_id, roster_id, time_survived, kills, assists, damage_dealt, win_place, won
         FROM member_matches
         WHERE match_id = ? AND account_id = ?`
      )
      .bind(matchId, accountId)
      .first<MemberMatchRow>(),
    db
      .prepare('SELECT shard FROM matches WHERE match_id = ?')
      .bind(matchId)
      .first<{ shard: string }>(),
  ]);

  if (!selfMember || !mmRow) {
    return null;
  }

  // 1. Check cached roster in `match_roster_members`
  let effectiveRosterId = mmRow.roster_id || '';
  if (!effectiveRosterId) {
    const cachedSelf = await db
      .prepare('SELECT roster_id FROM match_roster_members WHERE match_id = ? AND account_id = ?')
      .bind(matchId, accountId)
      .first<{ roster_id: string }>();
    if (cachedSelf?.roster_id) {
      effectiveRosterId = cachedSelf.roster_id;
    }
  }

  if (effectiveRosterId) {
    const cachedRes = await db
      .prepare(
        `SELECT match_id, roster_id, account_id, player_name, kills, assists, dbnos,
                headshot_kills, revives, damage_dealt, time_survived, longest_kill,
                win_place, death_type
         FROM match_roster_members
         WHERE match_id = ? AND roster_id = ?`
      )
      .bind(matchId, effectiveRosterId)
      .all<RosterMemberDbRow>();

    const cachedRows = cachedRes.results ?? [];
    if (cachedRows.length > 0) {
      const clanMap = await loadClanMembersByIds(
        db,
        managedClanId,
        cachedRows.map((r) => r.account_id)
      );
      return buildRosterDTO({
        matchId,
        rosterId: effectiveRosterId,
        winPlace: mmRow.win_place,
        won: Boolean(mmRow.won),
        source: 'cache',
        isComplete: true,
        members: cachedRows.map((r) => mapCachedRowToPlayer(r, accountId, clanMap)),
      });
    }
  }

  // 2. Cache miss (e.g., match synced prior to roster caching): lazy backfill from PUBG /matches (not rate-limited)
  const shard = matchRow?.shard || defaultShard || 'steam';
  let parsed: ParsedMatch | null = null;
  let fetchFailed = false;

  try {
    parsed = await (options.fetchMatch ?? fetchMatchDetail)(shard, matchId);
  } catch {
    fetchFailed = true;
  }

  if (parsed) {
    const byRoster = new Map<string, ParsedParticipant[]>();
    for (const p of parsed.participants) {
      const rKey = p.rosterId || p.accountId;
      const list = byRoster.get(rKey) ?? [];
      list.push(p);
      byRoster.set(rKey, list);
    }

    const targetParticipant = parsed.participants.find((p) => p.accountId === accountId);
    if (targetParticipant) {
      const targetRosterKey = targetParticipant.rosterId || targetParticipant.accountId;
      const targetRoster = byRoster.get(targetRosterKey) ?? [targetParticipant];

      // Cache rosters for ALL tracked players in this match so teammates hit cache immediately too
      const matchTrackedRes = await db
        .prepare('SELECT DISTINCT account_id FROM member_matches WHERE match_id = ?')
        .bind(matchId)
        .all<{ account_id: string }>();
      const trackedSet = new Set((matchTrackedRes.results ?? []).map((r) => r.account_id));
      trackedSet.add(accountId);

      const rosterKeysToCache = new Set<string>([targetRosterKey]);
      for (const p of parsed.participants) {
        if (trackedSet.has(p.accountId)) {
          rosterKeysToCache.add(p.rosterId || p.accountId);
        }
      }

      const toPersist: ParsedParticipant[] = [];
      for (const rKey of rosterKeysToCache) {
        const list = byRoster.get(rKey) ?? [];
        for (const peer of list) toPersist.push(peer);
      }

      const stmts = buildRosterUpsertStatements(db, matchId, toPersist);
      if (!mmRow.roster_id && targetParticipant.rosterId) {
        stmts.push(
          db
            .prepare(
              'UPDATE member_matches SET roster_id = ? WHERE match_id = ? AND account_id = ?'
            )
            .bind(targetParticipant.rosterId, matchId, accountId)
        );
      }
      if (stmts.length > 0) {
        await db.batch(stmts);
      }

      const clanMap = await loadClanMembersByIds(
        db,
        managedClanId,
        targetRoster.map((p) => p.accountId)
      );

      return buildRosterDTO({
        matchId,
        rosterId: targetRosterKey,
        winPlace: mmRow.win_place || targetParticipant.winPlace,
        won: Boolean(mmRow.won) || targetParticipant.rosterWon,
        source: 'pubg_live',
        isComplete: true,
        members: targetRoster.map((p) => {
          const clanMember = clanMap.get(p.accountId);
          return {
            accountId: p.accountId,
            playerName: clanMember?.current_name || p.name || p.accountId,
            nickname: clanMember?.nickname || '',
            isSelf: p.accountId === accountId,
            isClanMember: Boolean(clanMember),
            kills: Math.max(0, Math.round(p.kills ?? 0)),
            assists: Math.max(0, Math.round(p.assists ?? 0)),
            dbnos: Math.max(0, Math.round(p.dbnos ?? 0)),
            headshotKills: Math.max(0, Math.round(p.headshotKills ?? 0)),
            revives: Math.max(0, Math.round(p.revives ?? 0)),
            damageDealt: Math.max(0, Math.round(p.damageDealt ?? 0)),
            timeSurvived: Math.max(0, Math.round(p.timeSurvived ?? 0)),
            longestKill: Math.max(0, Math.round(p.longestKill ?? 0)),
            winPlace: Math.max(0, Math.round(p.winPlace ?? 0)),
            deathType: p.deathType ?? '',
          };
        }),
      });
    }
  }

  // 3. Fallback (match >14d expired on PUBG API or temporary upstream error): show tracked same-clan members from member_matches
  const fallbackRows = effectiveRosterId
    ? (
        await db
          .prepare(
            `SELECT mm.account_id, mm.kills, mm.assists, mm.damage_dealt, mm.time_survived, mm.win_place,
                    m.current_name, m.nickname
             FROM member_matches mm
             INNER JOIN members m
               ON m.account_id = mm.account_id AND m.managed_clan_id = ?
             WHERE mm.match_id = ? AND mm.roster_id = ?`
          )
          .bind(managedClanId, matchId, effectiveRosterId)
          .all<{
            account_id: string;
            kills: number;
            assists: number;
            damage_dealt: number;
            time_survived: number;
            win_place: number;
            current_name: string;
            nickname: string;
          }>()
      ).results ?? []
    : [
        {
          account_id: mmRow.account_id,
          kills: mmRow.kills,
          assists: mmRow.assists,
          damage_dealt: mmRow.damage_dealt,
          time_survived: mmRow.time_survived,
          win_place: mmRow.win_place,
          current_name: selfMember.current_name,
          nickname: selfMember.nickname,
        },
      ];

  const fallbackMembers: MatchRosterPlayerDTO[] = fallbackRows.map((r) => ({
    accountId: r.account_id,
    playerName: r.current_name || r.account_id,
    nickname: r.nickname || '',
    isSelf: r.account_id === accountId,
    isClanMember: true,
    kills: r.kills,
    assists: r.assists,
    dbnos: 0,
    headshotKills: 0,
    revives: 0,
    damageDealt: Math.round(r.damage_dealt),
    timeSurvived: Math.round(r.time_survived),
    longestKill: 0,
    winPlace: r.win_place,
    deathType: '',
  }));

  return buildRosterDTO({
    matchId,
    rosterId: effectiveRosterId || accountId,
    winPlace: mmRow.win_place,
    won: Boolean(mmRow.won),
    source: 'fallback',
    isComplete: false,
    note: fetchFailed
      ? '暂时无法拉取 PUBG 官方完整明细，先展示本地已记录的战队成员数据'
      : '该对局已超出 PUBG 官方 14 天明细保留期，仅展示本地已记录的战队成员数据',
    members: fallbackMembers,
  });
}
