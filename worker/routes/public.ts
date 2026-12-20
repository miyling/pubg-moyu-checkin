import { Hono } from 'hono';
import type {
  ClanConfigDTO,
  ClanEventDTO,
  ClanEventType,
  ClanMembershipStatus,
  DailyHeatCell,
  DailyTrendPoint,
  DashboardPayload,
  EventSeverity,
  MemberDetailDTO,
  MemberMatchItemDTO,
  MemberRole,
  MemberSummaryDTO,
  SquadPairDTO,
} from '../../shared/types';
import type { WorkerEnv } from '../env';
import { getMapLabel, getRecentShanghaiDates } from '../lib/maps';
import { getMemberSeasonStats } from '../lib/seasons';
import {
  classifyActivityStatus,
  computeContributionScore,
  computeInactiveTiming,
} from '../lib/scoring';
import type { AppVars } from './auth';

interface ConfigRow {
  clan_id: string;
  clan_name: string;
  clan_tag: string;
  clan_level: number;
  clan_member_count: number;
  clan_synced_at: string | null;
  shard: string;
  active_days_threshold: number;
  warning_days_threshold: number;
  critical_days_threshold: number;
  score_match_weight: number;
  score_hour_weight: number;
  score_squad_bonus: number;
  rate_limit_limit: number;
  rate_limit_remaining: number | null;
  rate_limit_reset: number | null;
}

interface MemberDbRow {
  account_id: string;
  current_name: string;
  previous_names: string;
  nickname: string;
  role: string;
  is_exempt: number;
  exempt_reason: string;
  exempt_until: string;
  clan_id: string;
  clan_status: string;
  ban_type: string;
  last_match_at: string | null;
  first_seen_at: string;
  last_synced_at: string | null;
}

interface EventDbRow {
  id: number;
  event_type: string;
  severity: string;
  account_id: string | null;
  actor_names: string;
  title: string;
  detail: string;
  meta_json: string;
  occurred_at: string;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapEventRow(row: EventDbRow): ClanEventDTO {
  return {
    id: row.id,
    eventType: row.event_type as ClanEventType,
    severity: row.severity as EventSeverity,
    accountId: row.account_id,
    actorNames: safeParseJson<string[]>(row.actor_names, []),
    title: row.title,
    detail: row.detail,
    meta: safeParseJson<Record<string, unknown>>(row.meta_json, {}),
    occurredAt: row.occurred_at,
  };
}

export const publicRoutes = new Hono<{ Bindings: WorkerEnv; Variables: AppVars }>();

publicRoutes.get('/dashboard', async (c) => {
  const db = c.env.DB;
  const isAdmin = c.get('isAdmin');
  const nowMs = Date.now();
  const cutoff14Iso = new Date(nowMs - 14 * 24 * 3600 * 1000).toISOString();
  const cutoff30Iso = new Date(nowMs - 30 * 24 * 3600 * 1000).toISOString();
  const dates14 = getRecentShanghaiDates(14, nowMs);

  const [
    configRow,
    pendingRow,
    lastRunRow,
    memberRowsRes,
    mm14Res,
    mm30CountRes,
    recentWinsRes,
    recentEventsRes,
  ] = await Promise.all([
    db.prepare('SELECT * FROM clan_config WHERE id = 1').first<ConfigRow>(),
    db.prepare(`SELECT COUNT(*) as cnt FROM matches WHERE status = 'pending' AND retry_count < 3`).first<{ cnt: number }>(),
    db.prepare('SELECT finished_at FROM sync_runs ORDER BY id DESC LIMIT 1').first<{ finished_at: string }>(),
    db.prepare('SELECT * FROM members ORDER BY current_name ASC').all<MemberDbRow>(),
    db
      .prepare(
        `SELECT match_id, account_id, match_date, is_clan_squad, time_survived, won, roster_id
         FROM member_matches
         WHERE is_valid_activity = 1 AND match_created_at >= ?`
      )
      .bind(cutoff14Iso)
      .all<{
        match_id: string;
        account_id: string;
        match_date: string;
        is_clan_squad: number;
        time_survived: number;
        won: number;
        roster_id: string;
      }>(),
    db
      .prepare(
        `SELECT account_id, COUNT(*) as cnt
         FROM member_matches
         WHERE is_valid_activity = 1 AND match_created_at >= ?
         GROUP BY account_id`
      )
      .bind(cutoff30Iso)
      .all<{ account_id: string; cnt: number }>(),
    db
      .prepare(
        `SELECT * FROM clan_events
         WHERE event_type = 'chicken_dinner'
         ORDER BY occurred_at DESC, id DESC
         LIMIT 8`
      )
      .all<EventDbRow>(),
    db
      .prepare(
        `SELECT * FROM clan_events
         ORDER BY occurred_at DESC, id DESC
         LIMIT 50`
      )
      .all<EventDbRow>(),
  ]);

  const cfg: ClanConfigDTO = {
    clanId: configRow?.clan_id ?? '',
    clanName: configRow?.clan_name || '我的战队',
    clanTag: configRow?.clan_tag || '',
    clanLevel: configRow?.clan_level ?? 0,
    clanMemberCount: configRow?.clan_member_count ?? 0,
    clanSyncedAt: configRow?.clan_synced_at ?? null,
    shard: configRow?.shard || c.env.DEFAULT_SHARD || 'steam',
    activeDaysThreshold: configRow?.active_days_threshold ?? 3,
    warningDaysThreshold: configRow?.warning_days_threshold ?? 10,
    criticalDaysThreshold: configRow?.critical_days_threshold ?? 30,
    scoreMatchWeight: configRow?.score_match_weight ?? 4,
    scoreHourWeight: configRow?.score_hour_weight ?? 6,
    scoreSquadBonus: configRow?.score_squad_bonus ?? 3,
    rateLimitLimit: configRow?.rate_limit_limit ?? 10,
    rateLimitRemaining: configRow?.rate_limit_remaining ?? null,
    rateLimitReset: configRow?.rate_limit_reset ?? null,
    pendingMatchesCount: pendingRow?.cnt ?? 0,
    lastSyncAt: lastRunRow?.finished_at ?? null,
    apiConfigured: Boolean(c.env.PUBG_API_KEY),
  };

  const memberRows = memberRowsRes.results ?? [];
  const nameById = new Map(memberRows.map((m) => [m.account_id, m.current_name]));
  const mm14 = mm14Res.results ?? [];
  const count30ById = new Map((mm30CountRes.results ?? []).map((r) => [r.account_id, r.cnt]));

  // Aggregate per-member 14d stats, daily trend, and clan squad pairs
  const stats14 = new Map<
    string,
    {
      matches: number;
      squad: number;
      wins: number;
      sec: number;
      byDate: Map<string, { matches: number; squad: number; wins: number }>;
    }
  >();

  // Daily trend aggregation (unique matches & unique players per day)
  const dayPlayers = new Map<string, Set<string>>();
  const dayMatches = new Map<string, Set<string>>();
  const daySquadMatches = new Map<string, Set<string>>();
  const dayWinRosters = new Map<string, Set<string>>();
  const uniqueSquadMatches14d = new Set<string>();
  const uniqueWinRosters14d = new Set<string>();

  // Group clan participants by (match_id + roster_id) for squad pair leaderboard
  const rosterGroup = new Map<string, { accounts: Set<string>; won: boolean }>();

  for (const row of mm14) {
    let st = stats14.get(row.account_id);
    if (!st) {
      st = { matches: 0, squad: 0, wins: 0, sec: 0, byDate: new Map() };
      stats14.set(row.account_id, st);
    }
    st.matches++;
    if (row.is_clan_squad) {
      st.squad++;
      uniqueSquadMatches14d.add(row.match_id);
    }
    if (row.won) st.wins++;
    st.sec += row.time_survived;

    const dEntry = st.byDate.get(row.match_date) ?? { matches: 0, squad: 0, wins: 0 };
    dEntry.matches++;
    if (row.is_clan_squad) dEntry.squad++;
    if (row.won) dEntry.wins++;
    st.byDate.set(row.match_date, dEntry);

    if (!dayPlayers.has(row.match_date)) dayPlayers.set(row.match_date, new Set());
    dayPlayers.get(row.match_date)!.add(row.account_id);

    if (!dayMatches.has(row.match_date)) dayMatches.set(row.match_date, new Set());
    dayMatches.get(row.match_date)!.add(row.match_id);

    if (row.is_clan_squad) {
      if (!daySquadMatches.has(row.match_date)) daySquadMatches.set(row.match_date, new Set());
      daySquadMatches.get(row.match_date)!.add(row.match_id);
    }

    const rKey = `${row.match_id}:${row.roster_id || row.account_id}`;
    if (row.won) {
      if (!dayWinRosters.has(row.match_date)) dayWinRosters.set(row.match_date, new Set());
      dayWinRosters.get(row.match_date)!.add(rKey);
      uniqueWinRosters14d.add(rKey);
    }

    if (row.roster_id) {
      const grp = rosterGroup.get(rKey) ?? { accounts: new Set(), won: false };
      grp.accounts.add(row.account_id);
      if (row.won) grp.won = true;
      rosterGroup.set(rKey, grp);
    }
  }

  const pairMap = new Map<string, { a: string; b: string; matches: number; wins: number }>();
  for (const grp of rosterGroup.values()) {
    const ids = Array.from(grp.accounts).sort();
    if (ids.length < 2) continue;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}|${ids[j]}`;
        const cur = pairMap.get(key) ?? {
          a: nameById.get(ids[i]) || ids[i],
          b: nameById.get(ids[j]) || ids[j],
          matches: 0,
          wins: 0,
        };
        cur.matches++;
        if (grp.won) cur.wins++;
        pairMap.set(key, cur);
      }
    }
  }
  const squadPairs: SquadPairDTO[] = Array.from(pairMap.values())
    .sort((x, y) => y.matches - x.matches || y.wins - x.wins)
    .slice(0, 10)
    .map((p) => ({ memberA: p.a, memberB: p.b, matches: p.matches, wins: p.wins }));

  const members: MemberSummaryDTO[] = [];
  const summary = {
    totalMembers: memberRows.length,
    activeCount: 0,
    warningCount: 0,
    inactiveCount: 0,
    criticalCount: 0,
    unknownCount: 0,
    overdueCount: 0,
    anomalyCount: 0,
    activeRate: 0,
    squadMatches14d: uniqueSquadMatches14d.size,
    squadPersonTimes14d: 0,
    wins14d: uniqueWinRosters14d.size,
  };

  const protectedMembers: NonNullable<DashboardPayload['protectedMembers']> = [];

  for (const row of memberRows) {
    const prevNames = safeParseJson<string[]>(row.previous_names, []);
    const timing = computeInactiveTiming(row.last_match_at, row.first_seen_at, nowMs);
    const status = classifyActivityStatus(timing.inactiveDays, cfg);
    const st = stats14.get(row.account_id);
    const matches14d = st?.matches ?? 0;
    const squadMatches14d = st?.squad ?? 0;
    const wins14d = st?.wins ?? 0;
    const hours14d = Number(((st?.sec ?? 0) / 3600).toFixed(1));
    const score = computeContributionScore(matches14d, hours14d, squadMatches14d, cfg);

    const spark14: DailyHeatCell[] = dates14.map((d) => {
      const hit = st?.byDate.get(d);
      return {
        date: d,
        matches: hit?.matches ?? 0,
        squad: hit?.squad ?? 0,
        wins: hit?.wins ?? 0,
      };
    });

    const hasAnomaly =
      row.clan_status === 'left' || row.ban_type !== 'Innocent' || prevNames.length > 0;

    if (status === 'active') summary.activeCount++;
    else if (status === 'warning') summary.warningCount++;
    else if (status === 'inactive') summary.inactiveCount++;
    else if (status === 'critical') summary.criticalCount++;
    else summary.unknownCount++;

    if (hasAnomaly) summary.anomalyCount++;
    summary.squadPersonTimes14d += squadMatches14d;

    const dto: MemberSummaryDTO = {
      accountId: row.account_id,
      currentName: row.current_name,
      previousNames: prevNames,
      nickname: row.nickname,
      role: (row.role as MemberRole) || 'member',
      clanId: row.clan_id,
      clanStatus: (row.clan_status as ClanMembershipStatus) || 'unknown',
      banType: row.ban_type || 'Innocent',
      status,
      lastMatchAt: row.last_match_at,
      firstSeenAt: row.first_seen_at,
      lastSyncedAt: row.last_synced_at,
      inactiveHours: timing.inactiveHours,
      inactiveDays: timing.inactiveDays,
      firstSeenDaysAgo: timing.firstSeenDaysAgo,
      matches14d,
      squadMatches14d,
      wins14d,
      hours14d,
      matches30d: count30ById.get(row.account_id) ?? 0,
      score,
      spark14,
      hasAnomaly,
    };

    // Privacy boundary: ONLY expose protected/exempt metadata to authenticated admins!
    if (isAdmin) {
      dto.isExempt = Boolean(row.is_exempt);
      dto.exemptReason = row.exempt_reason;
      dto.exemptUntil = row.exempt_until;
      if (row.is_exempt) {
        protectedMembers.push({
          accountId: row.account_id,
          currentName: row.current_name,
          nickname: row.nickname,
          exemptReason: row.exempt_reason,
          exemptUntil: row.exempt_until,
        });
      }
    }

    members.push(dto);
  }

  summary.overdueCount = summary.inactiveCount + summary.criticalCount + summary.unknownCount;
  summary.activeRate =
    summary.totalMembers > 0 ? Math.round((summary.activeCount / summary.totalMembers) * 100) : 0;

  const dailyTrend: DailyTrendPoint[] = dates14.map((d) => {
    const [, m, day] = d.split('-');
    return {
      date: d,
      label: `${Number(m)}/${Number(day)}`,
      activePlayers: dayPlayers.get(d)?.size ?? 0,
      totalMatches: dayMatches.get(d)?.size ?? 0,
      squadMatches: daySquadMatches.get(d)?.size ?? 0,
      wins: dayWinRosters.get(d)?.size ?? 0,
    };
  });

  const payload: DashboardPayload = {
    isAdmin,
    config: cfg,
    summary,
    members,
    dailyTrend,
    recentWins: (recentWinsRes.results ?? []).map(mapEventRow),
    recentEvents: (recentEventsRes.results ?? []).map(mapEventRow),
    squadPairs,
    ...(isAdmin ? { protectedMembers } : {}),
  };

  return c.json(payload);
});

publicRoutes.get('/members/:accountId', async (c) => {
  const db = c.env.DB;
  const isAdmin = c.get('isAdmin');
  const accountId = c.req.param('accountId');
  const nowMs = Date.now();
  const cutoff14Iso = new Date(nowMs - 14 * 24 * 3600 * 1000).toISOString();
  const cutoff30Iso = new Date(nowMs - 30 * 24 * 3600 * 1000).toISOString();
  const dates30 = getRecentShanghaiDates(30, nowMs);

  const [configRow, memberRow, mm30Res, recentMatchesRes, eventsRes] = await Promise.all([
    db.prepare('SELECT * FROM clan_config WHERE id = 1').first<ConfigRow>(),
    db.prepare('SELECT * FROM members WHERE account_id = ?').bind(accountId).first<MemberDbRow>(),
    db
      .prepare(
        `SELECT match_created_at, match_date, is_clan_squad, time_survived, won, clan_teammates
         FROM member_matches
         WHERE account_id = ? AND is_valid_activity = 1 AND match_created_at >= ?`
      )
      .bind(accountId, cutoff30Iso)
      .all<{
        match_created_at: string;
        match_date: string;
        is_clan_squad: number;
        time_survived: number;
        won: number;
        clan_teammates: string;
      }>(),
    db
      .prepare(
        `SELECT match_id, match_created_at, game_mode, match_type, map_name, time_survived,
                kills, assists, damage_dealt, win_place, won, clan_teammates, is_clan_squad
         FROM member_matches
         WHERE account_id = ? AND is_valid_activity = 1
         ORDER BY match_created_at DESC
         LIMIT 20`
      )
      .bind(accountId)
      .all<{
        match_id: string;
        match_created_at: string;
        game_mode: string;
        match_type: string;
        map_name: string;
        time_survived: number;
        kills: number;
        assists: number;
        damage_dealt: number;
        win_place: number;
        won: number;
        clan_teammates: string;
        is_clan_squad: number;
      }>(),
    db
      .prepare(
        `SELECT * FROM clan_events
         WHERE account_id = ? OR actor_names LIKE ?
         ORDER BY occurred_at DESC, id DESC
         LIMIT 20`
      )
      .bind(accountId, `%${accountId}%`)
      .all<EventDbRow>(),
  ]);

  if (!memberRow) {
    return c.json({ error: '未找到该成员' }, 404);
  }

  const thresholds = {
    activeDaysThreshold: configRow?.active_days_threshold ?? 3,
    warningDaysThreshold: configRow?.warning_days_threshold ?? 10,
    criticalDaysThreshold: configRow?.critical_days_threshold ?? 30,
  };
  const weights = {
    scoreMatchWeight: configRow?.score_match_weight ?? 4,
    scoreHourWeight: configRow?.score_hour_weight ?? 6,
    scoreSquadBonus: configRow?.score_squad_bonus ?? 3,
  };

  const mm30 = mm30Res.results ?? [];
  const byDate = new Map<string, { matches: number; squad: number; wins: number }>();
  const mateCount = new Map<string, number>();

  let matches14d = 0;
  let squadMatches14d = 0;
  let wins14d = 0;
  let sec14d = 0;

  for (const row of mm30) {
    const cell = byDate.get(row.match_date) ?? { matches: 0, squad: 0, wins: 0 };
    cell.matches++;
    if (row.is_clan_squad) cell.squad++;
    if (row.won) cell.wins++;
    byDate.set(row.match_date, cell);

    for (const mate of safeParseJson<string[]>(row.clan_teammates, [])) {
      mateCount.set(mate, (mateCount.get(mate) ?? 0) + 1);
    }

    if (row.match_created_at >= cutoff14Iso) {
      matches14d++;
      if (row.is_clan_squad) squadMatches14d++;
      if (row.won) wins14d++;
      sec14d += row.time_survived;
    }
  }

  const heatmap30: DailyHeatCell[] = dates30.map((d) => {
    const hit = byDate.get(d);
    return {
      date: d,
      matches: hit?.matches ?? 0,
      squad: hit?.squad ?? 0,
      wins: hit?.wins ?? 0,
    };
  });

  const hours14d = Number((sec14d / 3600).toFixed(1));
  const timing = computeInactiveTiming(memberRow.last_match_at, memberRow.first_seen_at, nowMs);
  const status = classifyActivityStatus(timing.inactiveDays, thresholds);
  const score = computeContributionScore(matches14d, hours14d, squadMatches14d, weights);
  const prevNames = safeParseJson<string[]>(memberRow.previous_names, []);

  const topMates = Array.from(mateCount.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, count]) => ({ name, count }));

  const recentMatches: MemberMatchItemDTO[] = (recentMatchesRes.results ?? []).map((r) => ({
    matchId: r.match_id,
    matchCreatedAt: r.match_created_at,
    gameMode: r.game_mode,
    matchType: r.match_type,
    mapName: r.map_name,
    mapLabel: getMapLabel(r.map_name),
    timeSurvived: r.time_survived,
    kills: r.kills,
    assists: r.assists,
    damageDealt: r.damage_dealt,
    winPlace: r.win_place,
    won: Boolean(r.won),
    clanTeammates: safeParseJson<string[]>(r.clan_teammates, []),
    isClanSquad: Boolean(r.is_clan_squad),
  }));

  // Also grab squad chicken dinners that mention current_name in actor_names
  const nameEventsRes = await db
    .prepare(
      `SELECT * FROM clan_events
       WHERE account_id = ? OR actor_names LIKE ?
       ORDER BY occurred_at DESC, id DESC
       LIMIT 20`
    )
    .bind(accountId, `%"${memberRow.current_name}"%`)
    .all<EventDbRow>();

  const mergedEventsMap = new Map<number, ClanEventDTO>();
  for (const row of [...(eventsRes.results ?? []), ...(nameEventsRes.results ?? [])]) {
    mergedEventsMap.set(row.id, mapEventRow(row));
  }
  const events = Array.from(mergedEventsMap.values())
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 15);

  const detail: MemberDetailDTO = {
    accountId: memberRow.account_id,
    currentName: memberRow.current_name,
    previousNames: prevNames,
    nickname: memberRow.nickname,
    role: (memberRow.role as MemberRole) || 'member',
    clanId: memberRow.clan_id,
    clanStatus: (memberRow.clan_status as ClanMembershipStatus) || 'unknown',
    banType: memberRow.ban_type || 'Innocent',
    status,
    lastMatchAt: memberRow.last_match_at,
    firstSeenAt: memberRow.first_seen_at,
    lastSyncedAt: memberRow.last_synced_at,
    inactiveHours: timing.inactiveHours,
    inactiveDays: timing.inactiveDays,
    firstSeenDaysAgo: timing.firstSeenDaysAgo,
    matches14d,
    squadMatches14d,
    wins14d,
    hours14d,
    matches30d: mm30.length,
    score,
    spark14: heatmap30.slice(-14),
    hasAnomaly:
      memberRow.clan_status === 'left' || memberRow.ban_type !== 'Innocent' || prevNames.length > 0,
    heatmap30,
    topMates,
    recentMatches,
    events,
  };

  if (isAdmin) {
    detail.isExempt = Boolean(memberRow.is_exempt);
    detail.exemptReason = memberRow.exempt_reason;
    detail.exemptUntil = memberRow.exempt_until;
  }

  return c.json(detail);
});

publicRoutes.get('/members/:accountId/season-stats', async (c) => {
  const accountId = c.req.param('accountId');
  const exists = await c.env.DB.prepare('SELECT account_id FROM members WHERE account_id = ?')
    .bind(accountId)
    .first<{ account_id: string }>();

  if (!exists) {
    return c.json({ error: '未找到该成员' }, 404);
  }

  const seasonId = c.req.query('seasonId') || 'current';
  const forceRefresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true';
  const stats = await getMemberSeasonStats(c.env.DB, c.env, accountId, {
    seasonId,
    forceRefresh,
    isAdmin: c.get('isAdmin'),
  });
  return c.json(stats);
});

publicRoutes.get('/events', async (c) => {
  const db = c.env.DB;
  const type = c.req.query('type') || 'all';
  const limit = Math.min(100, Math.max(10, Number(c.req.query('limit') || 60)));

  let sql = 'SELECT * FROM clan_events';
  const binds: unknown[] = [];

  if (type === 'chicken_dinner') {
    sql += ` WHERE event_type = 'chicken_dinner'`;
  } else if (type === 'clan') {
    sql += ` WHERE event_type IN ('left_clan', 'joined_clan', 'member_count_change', 'clan_level_up')`;
  } else if (type === 'anomaly') {
    sql += ` WHERE event_type IN ('left_clan', 'renamed', 'banned', 'unbanned')`;
  } else if (type === 'comeback') {
    sql += ` WHERE event_type = 'comeback'`;
  }

  sql += ' ORDER BY occurred_at DESC, id DESC LIMIT ?';
  binds.push(limit);

  const res = await db.prepare(sql).bind(...binds).all<EventDbRow>();
  return c.json({
    events: (res.results ?? []).map(mapEventRow),
  });
});
