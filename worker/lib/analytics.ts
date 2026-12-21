import type {
  AnalyticsContributorDTO,
  AnalyticsRange,
  ClanAnalyticsPayload,
  DailyTrendPoint,
  FunAwardCategoryDTO,
  FunAwardEntryDTO,
  MapStatDTO,
  PeakScheduleSummaryDTO,
  ScheduleHeatCellDTO,
  SquadPairDTO,
} from '../../shared/types';
import type { ClanDbRow } from './clans';
import {
  getMapLabel,
  getRecentShanghaiDates,
  getShanghaiDateParts,
  normalizeCanonicalMapId,
  toShanghaiDateString,
} from './maps';
import { computeContributionScore, isBattleRoyaleWinEligible } from './scoring';

export interface AnalyticsMemberRef {
  account_id: string;
  current_name: string;
  nickname: string;
}

export interface AnalyticsMatchRow {
  match_id: string;
  account_id: string;
  match_created_at: string;
  match_date: string;
  game_mode: string;
  match_type: string;
  map_name: string;
  roster_id: string;
  time_survived: number;
  kills: number;
  assists: number;
  damage_dealt: number;
  win_place: number;
  won: number;
  revives: number;
  longest_kill: number;
}

const VALID_RANGES: readonly AnalyticsRange[] = ['14d', '30d', '90d', 'all'];

const RANGE_LABELS: Record<AnalyticsRange, string> = {
  '14d': '近 14 天',
  '30d': '近 30 天',
  '90d': '近 90 天',
  all: '全部历史',
};

const DAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;

const NON_BR_MAPS = new Set([
  'Range_Main',
  'Boardwalk_Main',
  'Hacienda_M_Main',
  'Paradise_M_Main',
  'Italy_TDM_Main',
]);

export function parseAnalyticsRange(raw: string | null | undefined): AnalyticsRange {
  const cleaned = String(raw || '').trim().toLowerCase();
  return (VALID_RANGES as readonly string[]).includes(cleaned)
    ? (cleaned as AnalyticsRange)
    : '14d';
}

export function getAnalyticsCutoffIso(range: AnalyticsRange, nowMs = Date.now()): string | null {
  const DAY = 24 * 3600 * 1000;
  if (range === '14d') return new Date(nowMs - 14 * DAY).toISOString();
  if (range === '30d') return new Date(nowMs - 30 * DAY).toISOString();
  if (range === '90d') return new Date(nowMs - 90 * DAY).toISOString();
  return null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Given a YYYY-MM-DD Shanghai calendar date, return the Monday (YYYY-MM-DD) of its ISO week.
 */
function getWeekStartDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utcMs = Date.UTC(y, (m || 1) - 1, d || 1);
  const dt = new Date(utcMs);
  const offsetToMon = (dt.getUTCDay() + 6) % 7;
  const monMs = utcMs - offsetToMon * 24 * 3600 * 1000;
  return new Date(monMs).toISOString().slice(0, 10);
}

function addDaysDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const nextMs = Date.UTC(y, (m || 1) - 1, d || 1) + deltaDays * 24 * 3600 * 1000;
  return new Date(nextMs).toISOString().slice(0, 10);
}

function dateDiffDays(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  const t1 = Date.UTC(y1, (m1 || 1) - 1, d1 || 1);
  const t2 = Date.UTC(y2, (m2 || 1) - 1, d2 || 1);
  return Math.round((t2 - t1) / (24 * 3600 * 1000));
}

function formatShortDate(dateStr: string): string {
  return `${Number(dateStr.slice(5, 7))}/${Number(dateStr.slice(8, 10))}`;
}

export function buildClanAnalytics(params: {
  clan: Pick<
    ClanDbRow,
    'id' | 'slug' | 'score_match_weight' | 'score_hour_weight' | 'score_squad_bonus' | 'show_fun_board'
  >;
  members: AnalyticsMemberRef[];
  rows: AnalyticsMatchRow[];
  range: AnalyticsRange;
  nowMs?: number;
}): ClanAnalyticsPayload {
  const { clan, members, rows, range } = params;
  const nowMs = params.nowMs ?? Date.now();
  const todayDate = toShanghaiDateString(nowMs);
  const funBoardEnabled = Boolean(clan.show_fun_board ?? 1);

  const memberById = new Map(members.map((m) => [m.account_id, m]));
  const scoreWeights = {
    scoreMatchWeight: clan.score_match_weight ?? 4,
    scoreHourWeight: clan.score_hour_weight ?? 6,
    scoreSquadBonus: clan.score_squad_bonus ?? 3,
  };

  // Pass 1: Build strict same-clan roster groups by (match_id + roster_id)
  const rosterGroup = new Map<string, { accounts: Set<string>; won: boolean }>();
  for (const row of rows) {
    if (!row.roster_id) continue;
    const rKey = `${row.match_id}:${row.roster_id}`;
    const grp = rosterGroup.get(rKey) ?? { accounts: new Set(), won: false };
    grp.accounts.add(row.account_id);
    if (row.won && isBattleRoyaleWinEligible(row.match_type, row.game_mode)) {
      grp.won = true;
    }
    rosterGroup.set(rKey, grp);
  }

  // Determine bucketing mode ('day' for 14d/30d or short 'all', 'week' for 90d or long 'all')
  let earliestDate: string | null = null;
  for (const row of rows) {
    const { date } = getShanghaiDateParts(row.match_created_at);
    if (!earliestDate || date < earliestDate) earliestDate = date;
  }

  let bucketMode: 'day' | 'week' = 'day';
  let bucketKeys: string[] = [];
  let dateFrom: string | null = null;

  if (range === '14d') {
    bucketMode = 'day';
    bucketKeys = getRecentShanghaiDates(14, nowMs);
    dateFrom = bucketKeys[0] ?? todayDate;
  } else if (range === '30d') {
    bucketMode = 'day';
    bucketKeys = getRecentShanghaiDates(30, nowMs);
    dateFrom = bucketKeys[0] ?? todayDate;
  } else if (range === '90d') {
    bucketMode = 'week';
    dateFrom = addDaysDateStr(todayDate, -89);
    const startMon = getWeekStartDate(dateFrom);
    const endMon = getWeekStartDate(todayDate);
    let cur = startMon;
    while (cur <= endMon) {
      bucketKeys.push(cur);
      cur = addDaysDateStr(cur, 7);
    }
  } else {
    dateFrom = earliestDate;
    const spanDays = earliestDate ? Math.max(0, dateDiffDays(earliestDate, todayDate)) : 13;
    if (spanDays <= 30) {
      bucketMode = 'day';
      const count = Math.max(14, spanDays + 1);
      bucketKeys = getRecentShanghaiDates(count, nowMs);
    } else {
      bucketMode = 'week';
      const startMon = getWeekStartDate(earliestDate ?? addDaysDateStr(todayDate, -83));
      const endMon = getWeekStartDate(todayDate);
      const weeks: string[] = [];
      let cur = startMon;
      while (cur <= endMon) {
        weeks.push(cur);
        cur = addDaysDateStr(cur, 7);
      }
      // Cap very long histories to the most recent 26 weeks on the chart for legibility
      bucketKeys = weeks.length > 26 ? weeks.slice(-26) : weeks;
    }
  }

  const bucketPlayers = new Map<string, Set<string>>();
  const bucketMatches = new Map<string, Set<string>>();
  const bucketSquadMatches = new Map<string, Set<string>>();
  const bucketWinRosters = new Map<string, Set<string>>();

  // 7x24 schedule matrix (key = `${dayOfWeek}:${hour}`)
  const slotUniqueMatches = new Map<string, Set<string>>();
  const slotPlayerMatches = new Map<string, number>();

  // Map preference stats (key = canonical mapId)
  const mapAgg = new Map<
    string,
    {
      matches: Set<string>;
      squadMatches: Set<string>;
      winRosters: Set<string>;
    }
  >();

  // Per-member stats for contributors & fun board
  const memberAgg = new Map<
    string,
    {
      matches: number;
      brMatches: number;
      squadMatches: number;
      wins: number;
      totalSec: number;
      revives: number;
      assists: number;
      nightMatches: number;
      longestKill: number;
      longestKillMap: string;
      longestKillDate: string;
      uniqueClanMates: Set<string>;
      activeDates: Set<string>;
    }
  >();

  const uniqueValidMatches = new Set<string>();
  const uniqueSquadMatches = new Set<string>();
  const uniqueWinRosters = new Set<string>();
  const activeMembersSet = new Set<string>();

  for (const row of rows) {
    const member = memberById.get(row.account_id);
    if (!member) continue;

    const { date, dayOfWeek, hour } = getShanghaiDateParts(row.match_created_at);
    const bucketKey = bucketMode === 'week' ? getWeekStartDate(date) : date;
    const rKey = `${row.match_id}:${row.roster_id || row.account_id}`;
    const rosterPeers = row.roster_id ? rosterGroup.get(rKey)?.accounts : undefined;
    const isClanSquad = Boolean(rosterPeers && rosterPeers.size >= 2);
    const isBr = isBattleRoyaleWinEligible(row.match_type, row.game_mode);
    const isBrWin = Boolean(row.won) && isBr;

    uniqueValidMatches.add(row.match_id);
    activeMembersSet.add(row.account_id);
    if (isClanSquad) uniqueSquadMatches.add(row.match_id);
    if (isBrWin) uniqueWinRosters.add(rKey);

    // Trend buckets
    let bp = bucketPlayers.get(bucketKey);
    if (!bp) {
      bp = new Set();
      bucketPlayers.set(bucketKey, bp);
    }
    bp.add(row.account_id);

    let bm = bucketMatches.get(bucketKey);
    if (!bm) {
      bm = new Set();
      bucketMatches.set(bucketKey, bm);
    }
    bm.add(row.match_id);

    if (isClanSquad) {
      let bsq = bucketSquadMatches.get(bucketKey);
      if (!bsq) {
        bsq = new Set();
        bucketSquadMatches.set(bucketKey, bsq);
      }
      bsq.add(row.match_id);
    }

    if (isBrWin) {
      let bw = bucketWinRosters.get(bucketKey);
      if (!bw) {
        bw = new Set();
        bucketWinRosters.set(bucketKey, bw);
      }
      bw.add(rKey);
    }

    // 7x24 schedule heatmap
    const slotKey = `${dayOfWeek}:${hour}`;
    let slotM = slotUniqueMatches.get(slotKey);
    if (!slotM) {
      slotM = new Set();
      slotUniqueMatches.set(slotKey, slotM);
    }
    slotM.add(row.match_id);
    slotPlayerMatches.set(slotKey, (slotPlayerMatches.get(slotKey) ?? 0) + 1);

    // Map preference (Battle Royale maps only)
    const canonicalMapId = normalizeCanonicalMapId(row.map_name);
    if (isBr && canonicalMapId !== 'Unknown' && !NON_BR_MAPS.has(canonicalMapId)) {
      let mStat = mapAgg.get(canonicalMapId);
      if (!mStat) {
        mStat = { matches: new Set(), squadMatches: new Set(), winRosters: new Set() };
        mapAgg.set(canonicalMapId, mStat);
      }
      mStat.matches.add(row.match_id);
      if (isClanSquad) mStat.squadMatches.add(row.match_id);
      if (isBrWin) mStat.winRosters.add(rKey);
    }

    // Per-member aggregation
    let mAgg = memberAgg.get(row.account_id);
    if (!mAgg) {
      mAgg = {
        matches: 0,
        brMatches: 0,
        squadMatches: 0,
        wins: 0,
        totalSec: 0,
        revives: 0,
        assists: 0,
        nightMatches: 0,
        longestKill: 0,
        longestKillMap: '',
        longestKillDate: '',
        uniqueClanMates: new Set(),
        activeDates: new Set(),
      };
      memberAgg.set(row.account_id, mAgg);
    }
    mAgg.matches++;
    mAgg.activeDates.add(date);
    if (isBr) mAgg.brMatches++;
    if (isClanSquad) mAgg.squadMatches++;
    if (isBrWin) mAgg.wins++;
    mAgg.totalSec += Math.max(0, Number(row.time_survived ?? 0));
    mAgg.revives += Math.max(0, Number(row.revives ?? 0));
    mAgg.assists += Math.max(0, Number(row.assists ?? 0));
    if (hour >= 0 && hour < 6) {
      mAgg.nightMatches++;
    }
    const lk = Math.max(0, Number(row.longest_kill ?? 0));
    if (lk > mAgg.longestKill) {
      mAgg.longestKill = lk;
      mAgg.longestKillMap = getMapLabel(canonicalMapId);
      mAgg.longestKillDate = date;
    }
    if (rosterPeers && rosterPeers.size >= 2) {
      for (const peerId of rosterPeers) {
        if (peerId !== row.account_id) {
          mAgg.uniqueClanMates.add(peerId);
        }
      }
    }
  }

  // Build trend points
  const dailyTrend: DailyTrendPoint[] = bucketKeys.map((key) => ({
    date: key,
    label: bucketMode === 'week' ? `${formatShortDate(key)}周` : formatShortDate(key),
    activePlayers: bucketPlayers.get(key)?.size ?? 0,
    totalMatches: bucketMatches.get(key)?.size ?? 0,
    squadMatches: bucketSquadMatches.get(key)?.size ?? 0,
    wins: bucketWinRosters.get(key)?.size ?? 0,
  }));

  // Build Golden Squad Pairs (strict same-clan isolation)
  const pairStats = new Map<string, { a: string; b: string; matches: number; wins: number }>();
  for (const grp of rosterGroup.values()) {
    const ids = Array.from(grp.accounts).sort();
    if (ids.length < 2) continue;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}|${ids[j]}`;
        const cur = pairStats.get(key) ?? {
          a: memberById.get(ids[i])?.current_name ?? ids[i],
          b: memberById.get(ids[j])?.current_name ?? ids[j],
          matches: 0,
          wins: 0,
        };
        cur.matches++;
        if (grp.won) cur.wins++;
        pairStats.set(key, cur);
      }
    }
  }
  const squadPairs: SquadPairDTO[] = Array.from(pairStats.values())
    .sort((x, y) => y.matches - x.matches || y.wins - x.wins || x.a.localeCompare(y.a))
    .slice(0, 10)
    .map((p) => ({
      memberA: p.a,
      memberB: p.b,
      matches: p.matches,
      wins: p.wins,
    }));

  // Build Top Contributors in range
  const topContributors: AnalyticsContributorDTO[] = members
    .map((m) => {
      const st = memberAgg.get(m.account_id);
      const matches = st?.matches ?? 0;
      const squadMatches = st?.squadMatches ?? 0;
      const wins = st?.wins ?? 0;
      const hours = round1((st?.totalSec ?? 0) / 3600);
      const score = computeContributionScore(matches, hours, squadMatches, scoreWeights);
      return {
        accountId: m.account_id,
        currentName: m.current_name,
        nickname: m.nickname || '',
        matches,
        squadMatches,
        wins,
        hours,
        score,
      };
    })
    .filter((item) => item.matches > 0)
    .sort(
      (a, b) =>
        b.score.total - a.score.total ||
        b.squadMatches - a.squadMatches ||
        b.matches - a.matches ||
        a.currentName.localeCompare(b.currentName)
    )
    .slice(0, 8);

  // Build 7x24 schedule heatmap & peak summary
  const scheduleHeatmap: ScheduleHeatCellDTO[] = [];
  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek++) {
    for (let hour = 0; hour < 24; hour++) {
      const slotKey = `${dayOfWeek}:${hour}`;
      scheduleHeatmap.push({
        dayOfWeek,
        hour,
        matches: slotUniqueMatches.get(slotKey)?.size ?? 0,
        playerMatches: slotPlayerMatches.get(slotKey) ?? 0,
      });
    }
  }

  let peakSchedule: PeakScheduleSummaryDTO | null = null;
  if (uniqueValidMatches.size > 0) {
    let bestScore = 0;
    let bestDay = 0;
    let bestStart = 0;
    let bestEnd = 2;
    for (let day = 0; day < 7; day++) {
      for (let h = 0; h < 24; h++) {
        const curMatches = slotUniqueMatches.get(`${day}:${h}`)?.size ?? 0;
        const nextMatches = h < 23 ? (slotUniqueMatches.get(`${day}:${h + 1}`)?.size ?? 0) : 0;
        const combined = curMatches + nextMatches;
        if (combined > bestScore) {
          bestScore = combined;
          bestDay = day;
          bestStart = h;
          bestEnd = nextMatches > 0 ? h + 2 : h + 1;
        }
      }
    }
    if (bestScore > 0) {
      const dayLabel = DAY_LABELS[bestDay] ?? '周末';
      peakSchedule = {
        dayOfWeek: bestDay,
        dayLabel,
        startHour: bestStart,
        endHour: bestEnd,
        matches: bestScore,
        label: `${dayLabel} ${pad2(bestStart)}:00–${pad2(bestEnd)}:00`,
      };
    }
  }

  // Build Map Stats
  const totalBrMapMatches = Array.from(mapAgg.values()).reduce(
    (sum, item) => sum + item.matches.size,
    0
  );
  const mapStats: MapStatDTO[] = Array.from(mapAgg.entries())
    .map(([mapId, agg]) => {
      const matches = agg.matches.size;
      const squadMatches = agg.squadMatches.size;
      const wins = agg.winRosters.size;
      return {
        mapId,
        mapLabel: getMapLabel(mapId),
        matches,
        squadMatches,
        wins,
        winRate: matches > 0 ? round1((wins / matches) * 100) : 0,
        sharePct: totalBrMapMatches > 0 ? round1((matches / totalBrMapMatches) * 100) : 0,
      };
    })
    .sort((a, b) => b.matches - a.matches || b.wins - a.wins || a.mapLabel.localeCompare(b.mapLabel));

  // Build Fun Leaderboard (only when enabled for this clan)
  const funBoard: FunAwardCategoryDTO[] = funBoardEnabled
    ? buildFunBoardCategories(memberById, memberAgg)
    : [];

  return {
    clanId: clan.id,
    clanSlug: clan.slug,
    range,
    rangeLabel: RANGE_LABELS[range],
    dateFrom,
    dateTo: todayDate,
    bucketMode,
    totalValidMatches: uniqueValidMatches.size,
    totalSquadMatches: uniqueSquadMatches.size,
    totalWins: uniqueWinRosters.size,
    activeMembersInRange: activeMembersSet.size,
    dailyTrend,
    squadPairs,
    topContributors,
    scheduleHeatmap,
    peakSchedule,
    mapStats,
    funBoardEnabled,
    funBoard,
  };
}

function buildFunBoardCategories(
  memberById: Map<string, AnalyticsMemberRef>,
  memberAgg: Map<
    string,
    {
      matches: number;
      brMatches: number;
      squadMatches: number;
      wins: number;
      totalSec: number;
      revives: number;
      assists: number;
      nightMatches: number;
      longestKill: number;
      longestKillMap: string;
      longestKillDate: string;
      uniqueClanMates: Set<string>;
      activeDates: Set<string>;
    }
  >
): FunAwardCategoryDTO[] {
  const computeMaxStreak = (dates: Set<string>): number => {
    if (dates.size === 0) return 0;
    const sorted = Array.from(dates).sort();
    let best = 1;
    let cur = 1;
    for (let i = 1; i < sorted.length; i++) {
      if (dateDiffDays(sorted[i - 1], sorted[i]) === 1) {
        cur++;
        if (cur > best) best = cur;
      } else {
        cur = 1;
      }
    }
    return best;
  };
  const entriesWithMember = Array.from(memberAgg.entries())
    .map(([accountId, agg]) => ({
      member: memberById.get(accountId),
      agg,
    }))
    .filter((x): x is { member: AnalyticsMemberRef; agg: typeof x.agg } => Boolean(x.member));

  const toEntry = (
    member: AnalyticsMemberRef,
    value: number,
    formattedValue: string,
    detail: string
  ): FunAwardEntryDTO => ({
    accountId: member.account_id,
    currentName: member.current_name,
    nickname: member.nickname || '',
    value,
    formattedValue,
    detail,
  });

  // 1. 战地华佗 (Revives)
  const medicEntries = entriesWithMember
    .filter((x) => x.agg.revives > 0)
    .sort(
      (a, b) =>
        b.agg.revives - a.agg.revives ||
        b.agg.squadMatches - a.agg.squadMatches ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) =>
      toEntry(
        member,
        agg.revives,
        `${agg.revives} 次`,
        `${agg.matches} 局 · 场均 ${round1(agg.revives / Math.max(1, agg.matches))} 扶`
      )
    );

  // 2. 百步穿杨 (Longest Kill)
  const sniperEntries = entriesWithMember
    .filter((x) => Math.round(x.agg.longestKill) > 0)
    .sort(
      (a, b) =>
        b.agg.longestKill - a.agg.longestKill ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) => {
      const meters = Math.round(agg.longestKill);
      const detail = agg.longestKillMap
        ? `${agg.longestKillMap}${agg.longestKillDate ? ` · ${agg.longestKillDate.slice(5)}` : ''}`
        : `${agg.matches} 局记录`;
      return toEntry(member, meters, `${meters}m`, detail);
    });

  // 3. 战队社牛 (Unique Clan Teammates)
  const socialEntries = entriesWithMember
    .filter((x) => x.agg.uniqueClanMates.size > 0)
    .sort(
      (a, b) =>
        b.agg.uniqueClanMates.size - a.agg.uniqueClanMates.size ||
        b.agg.squadMatches - a.agg.squadMatches ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) =>
      toEntry(
        member,
        agg.uniqueClanMates.size,
        `${agg.uniqueClanMates.size} 位队友`,
        `车队同排 ${agg.squadMatches} 局`
      )
    );

  // 4. 深夜战神 (00:00–05:59 UTC+8)
  const nightEntries = entriesWithMember
    .filter((x) => x.agg.nightMatches > 0)
    .sort(
      (a, b) =>
        b.agg.nightMatches - a.agg.nightMatches ||
        b.agg.nightMatches / Math.max(1, b.agg.matches) -
          a.agg.nightMatches / Math.max(1, a.agg.matches) ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) => {
      const pct = Math.round((agg.nightMatches / Math.max(1, agg.matches)) * 100);
      return toEntry(member, agg.nightMatches, `${agg.nightMatches} 局`, `占个人对局 ${pct}%`);
    });

  // 5. 最佳僚机 (Assists)
  const wingmanEntries = entriesWithMember
    .filter((x) => x.agg.assists > 0)
    .sort(
      (a, b) =>
        b.agg.assists - a.agg.assists ||
        b.agg.matches - a.agg.matches ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) =>
      toEntry(
        member,
        agg.assists,
        `${agg.assists} 次`,
        `${agg.matches} 局 · 场均 ${round1(agg.assists / Math.max(1, agg.matches))} 助攻`
      )
    );

  // 6. 吃鸡锦鲤 (BR Wins)
  const chickenEntries = entriesWithMember
    .filter((x) => x.agg.wins > 0)
    .sort(
      (a, b) =>
        b.agg.wins - a.agg.wins ||
        b.agg.wins / Math.max(1, b.agg.brMatches) - a.agg.wins / Math.max(1, a.agg.brMatches) ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) => {
      const rate = round1((agg.wins / Math.max(1, agg.brMatches)) * 100);
      return toEntry(member, agg.wins, `${agg.wins} 鸡`, `${agg.brMatches} 局 · 胜率 ${rate}%`);
    });

  // 7. 马拉松老铁 (Total Survived Time)
  const marathonEntries = entriesWithMember
    .filter((x) => x.agg.totalSec >= 60)
    .sort(
      (a, b) =>
        b.agg.totalSec - a.agg.totalSec ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, agg }) => {
      const hours = round1(agg.totalSec / 3600);
      const avgMin = round1(agg.totalSec / Math.max(1, agg.matches) / 60);
      return toEntry(member, agg.totalSec, `${hours.toFixed(1)}h`, `${agg.matches} 局 · 均存 ${avgMin}分`);
    });

  // 8. 全勤打卡王 (Longest Consecutive Active Days Streak)
  const attendanceEntries = entriesWithMember
    .map(({ member, agg }) => ({
      member,
      agg,
      streak: computeMaxStreak(agg.activeDates),
      daysCount: agg.activeDates.size,
    }))
    .filter((x) => x.streak > 0)
    .sort(
      (a, b) =>
        b.streak - a.streak ||
        b.daysCount - a.daysCount ||
        b.agg.matches - a.agg.matches ||
        a.member.current_name.localeCompare(b.member.current_name)
    )
    .slice(0, 3)
    .map(({ member, streak, daysCount }) =>
      toEntry(member, streak, `连打 ${streak} 天`, `周期内共活跃 ${daysCount} 天`)
    );

  return [
    {
      key: 'medic',
      title: '战地华佗',
      subtitle: '拉起倒地队友次数最多',
      metricLabel: '救援',
      entries: medicEntries,
    },
    {
      key: 'sniper',
      title: '百步穿杨',
      subtitle: '单局最远有效击杀距离',
      metricLabel: '最远击杀',
      entries: sniperEntries,
    },
    {
      key: 'social',
      title: '战队社牛',
      subtitle: '同排开黑覆盖不同队友最多',
      metricLabel: '开黑搭子',
      entries: socialEntries,
    },
    {
      key: 'night_owl',
      title: '深夜战神',
      subtitle: '凌晨 00:00–05:59 开局最多',
      metricLabel: '深夜局',
      entries: nightEntries,
    },
    {
      key: 'wingman',
      title: '最佳僚机',
      subtitle: '累计助攻补枪次数最多',
      metricLabel: '助攻',
      entries: wingmanEntries,
    },
    {
      key: 'lucky_chicken',
      title: '吃鸡锦鲤',
      subtitle: '大逃杀对局吃鸡次数最多',
      metricLabel: '吃鸡',
      entries: chickenEntries,
    },
    {
      key: 'marathon',
      title: '马拉松老铁',
      subtitle: '累计对局存活时长最长',
      metricLabel: '存活时长',
      entries: marathonEntries,
    },
    {
      key: 'attendance',
      title: '全勤摸鱼王',
      subtitle: '连续上线打卡天数最长',
      metricLabel: '连续打卡',
      entries: attendanceEntries,
    },
  ];
}
