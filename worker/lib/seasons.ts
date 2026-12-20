import type {
  MemberSeasonStatsDTO,
  NormalModeStatDTO,
  RankedModeStatDTO,
  SeasonOptionDTO,
} from '../../shared/types';
import type { WorkerEnv } from '../env';
import {
  fetchPlayerRankedStats,
  fetchPlayerSeasonStats,
  fetchSeasons,
  PubgApiError,
  type RateLimitInfo,
} from './pubg';

const SEASON_CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const CURRENT_STATS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const TRICKLE_STATS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MANUAL_REFRESH_COOLDOWN_ADMIN_MS = 60 * 1000; // 1 minute
const MANUAL_REFRESH_COOLDOWN_PUBLIC_MS = 5 * 60 * 1000; // 5 minutes

const NORMAL_MODE_LABELS: Record<string, string> = {
  squad: '四排 TPP',
  duo: '双排 TPP',
  solo: '单排 TPP',
  'squad-fpp': '四排 FPP',
  'duo-fpp': '双排 FPP',
  'solo-fpp': '单排 FPP',
};

const RANKED_MODE_LABELS: Record<string, string> = {
  squad: '竞技 · 四排 TPP',
  'squad-fpp': '竞技 · 四排 FPP',
  duo: '竞技 · 双排 TPP',
  'duo-fpp': '竞技 · 双排 FPP',
  solo: '竞技 · 单排 TPP',
  'solo-fpp': '竞技 · 单排 FPP',
};

const TIER_LABELS: Record<string, string> = {
  Bronze: '青铜',
  Silver: '白银',
  Gold: '黄金',
  Platinum: '铂金',
  Crystal: '水晶',
  Diamond: '钻石',
  Master: '大师',
  Survivor: '生存者',
  Unranked: '未定级',
};

const SUB_TIER_ROMAN: Record<string, string> = {
  '1': 'I',
  '2': 'II',
  '3': 'III',
  '4': 'IV',
  '5': 'V',
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function safeJsonRecord(raw: string | null | undefined): Record<string, Record<string, unknown>> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, Record<string, unknown>>)
      : {};
  } catch {
    return {};
  }
}

export function formatPubgTier(tier: string, subTier?: string): string {
  const cleanTier = String(tier || '').trim();
  if (!cleanTier || cleanTier === 'Unranked') return '未定级';
  const base = TIER_LABELS[cleanTier] ?? cleanTier;
  if (cleanTier === 'Master' || cleanTier === 'Survivor') return base;
  const roman = SUB_TIER_ROMAN[String(subTier || '').trim()];
  return roman ? `${base} ${roman}` : base;
}

export function parseNormalModeStats(
  raw: Record<string, Record<string, unknown>>
): NormalModeStatDTO[] {
  const list: NormalModeStatDTO[] = [];
  for (const [mode, label] of Object.entries(NORMAL_MODE_LABELS)) {
    const s = raw[mode];
    if (!s || typeof s !== 'object') continue;
    const roundsPlayed = Math.max(0, Math.round(Number(s.roundsPlayed ?? 0)));
    if (roundsPlayed <= 0) continue;

    const wins = Math.max(0, Math.round(Number(s.wins ?? 0)));
    const top10s = Math.max(0, Math.round(Number(s.top10s ?? 0)));
    const kills = Math.max(0, Math.round(Number(s.kills ?? 0)));
    const assists = Math.max(0, Math.round(Number(s.assists ?? 0)));
    const headshotKills = Math.max(0, Math.round(Number(s.headshotKills ?? 0)));
    const dBNOs = Math.max(0, Math.round(Number(s.dBNOs ?? 0)));
    const revives = Math.max(0, Math.round(Number(s.revives ?? 0)));
    const damageDealt = Math.max(0, Number(s.damageDealt ?? 0));
    const longestKill = Math.max(0, Math.round(Number(s.longestKill ?? 0)));
    const timeSurvived = Math.max(0, Math.round(Number(s.timeSurvived ?? 0)));

    const deaths = Math.max(0, roundsPlayed - wins);
    const kd = round2(deaths > 0 ? kills / deaths : kills);
    const kda = round2(deaths > 0 ? (kills + assists) / deaths : kills + assists);
    const adr = Math.round(damageDealt / roundsPlayed);
    const winRate = round1((wins / roundsPlayed) * 100);
    const top10Rate = round1((top10s / roundsPlayed) * 100);
    const headshotRate = kills > 0 ? round1((headshotKills / kills) * 100) : 0;
    const avgSurvivedSec = Math.round(timeSurvived / roundsPlayed);

    list.push({
      mode,
      label,
      roundsPlayed,
      wins,
      top10s,
      kills,
      assists,
      deaths,
      headshotKills,
      dBNOs,
      revives,
      damageDealt: Math.round(damageDealt),
      longestKill,
      timeSurvived,
      kd,
      kda,
      adr,
      winRate,
      top10Rate,
      headshotRate,
      avgSurvivedSec,
    });
  }

  return list.sort((a, b) => b.roundsPlayed - a.roundsPlayed);
}

export function parseRankedModeStats(
  raw: Record<string, Record<string, unknown>>
): RankedModeStatDTO[] {
  const list: RankedModeStatDTO[] = [];
  for (const [mode, s] of Object.entries(raw)) {
    if (!s || typeof s !== 'object') continue;
    const roundsPlayed = Math.max(0, Math.round(Number(s.roundsPlayed ?? 0)));
    if (roundsPlayed <= 0) continue;

    const currentTierObj = (s.currentTier ?? {}) as Record<string, unknown>;
    const bestTierObj = (s.bestTier ?? {}) as Record<string, unknown>;
    const currentTier = String(currentTierObj.tier ?? 'Unranked');
    const currentSubTier = String(currentTierObj.subTier ?? '');
    const bestTier = String(bestTierObj.tier ?? currentTier);
    const bestSubTier = String(bestTierObj.subTier ?? currentSubTier);

    const wins = Math.max(0, Math.round(Number(s.wins ?? 0)));
    const kills = Math.max(0, Math.round(Number(s.kills ?? 0)));
    const assists = Math.max(0, Math.round(Number(s.assists ?? 0)));
    const deaths = Math.max(0, Math.round(Number(s.deaths ?? Math.max(0, roundsPlayed - wins))));
    const headshotKills = Math.max(0, Math.round(Number(s.headshotKills ?? 0)));
    const dBNOs = Math.max(0, Math.round(Number(s.dBNOs ?? 0)));
    const revives = Math.max(0, Math.round(Number(s.revives ?? 0)));
    const damageDealt = Math.max(0, Number(s.damageDealt ?? 0));
    const avgRank = round1(Math.max(0, Number(s.avgRank ?? 0)));
    const avgSurvivedSec = Math.max(0, Math.round(Number(s.avgSurvivalTime ?? 0)));

    // Always calculate KD/KDA directly from kills/assists/deaths because PUBG API returns 0 for ranked kda/kdr
    const kd = round2(deaths > 0 ? kills / deaths : kills);
    const kda = round2(deaths > 0 ? (kills + assists) / deaths : kills + assists);
    const adr = Math.round(damageDealt / roundsPlayed);
    const winRate = round1((wins / roundsPlayed) * 100);
    const top10RatioRaw = Number(s.top10Ratio ?? 0);
    const top10Rate = round1(top10RatioRaw > 1 ? top10RatioRaw : top10RatioRaw * 100);
    const headshotRate = kills > 0 ? round1((headshotKills / kills) * 100) : 0;

    list.push({
      mode,
      label: RANKED_MODE_LABELS[mode] ?? `竞技 · ${mode}`,
      currentTier,
      currentSubTier,
      currentTierLabel: formatPubgTier(currentTier, currentSubTier),
      currentRankPoint: Math.max(0, Math.round(Number(s.currentRankPoint ?? 0))),
      bestTier,
      bestSubTier,
      bestTierLabel: formatPubgTier(bestTier, bestSubTier),
      bestRankPoint: Math.max(0, Math.round(Number(s.bestRankPoint ?? 0))),
      roundsPlayed,
      wins,
      kills,
      assists,
      deaths,
      headshotKills,
      dBNOs,
      revives,
      damageDealt: Math.round(damageDealt),
      avgRank,
      kd,
      kda,
      adr,
      winRate,
      top10Rate,
      headshotRate,
      avgSurvivedSec,
    });
  }

  return list.sort((a, b) => b.roundsPlayed - a.roundsPlayed);
}

interface SeasonRow {
  season_id: string;
  season_number: number;
  label: string;
  is_current: number;
  is_offseason: number;
  has_ranked: number;
  synced_at: string;
}

interface CacheRow {
  account_id: string;
  season_id: string;
  is_final: number;
  normal_json: string;
  ranked_json: string;
  fetched_at: string;
}

async function saveRateLimitLocal(db: D1Database, rl: RateLimitInfo): Promise<void> {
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

function buildSeasonOptions(rows: SeasonRow[]): SeasonOptionDTO[] {
  const sorted = [...rows].sort(
    (a, b) => b.is_current - a.is_current || b.season_number - a.season_number
  );
  const current = sorted.find((r) => r.is_current === 1) ?? sorted[0];
  const options: SeasonOptionDTO[] = [];

  if (current) {
    options.push({
      seasonId: current.season_id,
      label: `${current.label}（当前）`,
      shortLabel: `S${current.season_number}`,
      seasonNumber: current.season_number,
      isCurrent: true,
      isLifetime: false,
      hasRanked: Boolean(current.has_ranked),
    });
  }

  options.push({
    seasonId: 'lifetime',
    label: '生涯总计',
    shortLabel: '生涯',
    seasonNumber: 0,
    isCurrent: false,
    isLifetime: true,
    hasRanked: false,
  });

  for (const r of sorted) {
    if (current && r.season_id === current.season_id) continue;
    options.push({
      seasonId: r.season_id,
      label: r.label,
      shortLabel: `S${r.season_number}`,
      seasonNumber: r.season_number,
      isCurrent: false,
      isLifetime: false,
      hasRanked: Boolean(r.has_ranked),
    });
  }

  return options;
}

export async function ensureSeasonCatalog(
  db: D1Database,
  apiKey: string,
  shard: string,
  allowFetch = true
): Promise<{ seasons: SeasonOptionDTO[]; rateLimit: RateLimitInfo | null }> {
  const existing =
    (
      await db
        .prepare(
          `SELECT season_id, season_number, label, is_current, is_offseason, has_ranked, synced_at
           FROM pubg_seasons
           WHERE shard = ?
           ORDER BY is_current DESC, season_number DESC`
        )
        .bind(shard)
        .all<SeasonRow>()
    ).results ?? [];

  const newestSyncMs = existing[0]?.synced_at ? new Date(existing[0].synced_at).getTime() : 0;
  const isStale = existing.length === 0 || Date.now() - newestSyncMs > SEASON_CATALOG_TTL_MS;

  if (!isStale || !allowFetch || !apiKey) {
    return { seasons: buildSeasonOptions(existing), rateLimit: null };
  }

  try {
    const { seasons, rateLimit } = await fetchSeasons(apiKey, shard);
    await saveRateLimitLocal(db, rateLimit);

    if (seasons.length > 0) {
      const nowIso = new Date().toISOString();
      const stmts: D1PreparedStatement[] = [
        db.prepare('UPDATE pubg_seasons SET is_current = 0 WHERE shard = ?').bind(shard),
        ...seasons.map((s) =>
          db
            .prepare(
              `INSERT INTO pubg_seasons
                (season_id, shard, season_number, label, is_current, is_offseason, has_ranked, synced_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(season_id) DO UPDATE SET
                 season_number = excluded.season_number,
                 label = excluded.label,
                 is_current = excluded.is_current,
                 is_offseason = excluded.is_offseason,
                 has_ranked = excluded.has_ranked,
                 synced_at = excluded.synced_at`
            )
            .bind(
              s.seasonId,
              shard,
              s.seasonNumber,
              s.label,
              s.isCurrent ? 1 : 0,
              s.isOffseason ? 1 : 0,
              s.hasRanked ? 1 : 0,
              nowIso
            )
        ),
      ];
      await db.batch(stmts);

      const refreshed: SeasonRow[] = seasons.map((s) => ({
        season_id: s.seasonId,
        season_number: s.seasonNumber,
        label: s.label,
        is_current: s.isCurrent ? 1 : 0,
        is_offseason: s.isOffseason ? 1 : 0,
        has_ranked: s.hasRanked ? 1 : 0,
        synced_at: nowIso,
      }));
      return { seasons: buildSeasonOptions(refreshed), rateLimit };
    }
    return { seasons: buildSeasonOptions(existing), rateLimit };
  } catch (err) {
    if (err instanceof PubgApiError) {
      await saveRateLimitLocal(db, err.rateLimit);
    }
    // Fall back to existing cached catalog if available
    return { seasons: buildSeasonOptions(existing), rateLimit: null };
  }
}

export async function getMemberSeasonStats(
  db: D1Database,
  env: WorkerEnv,
  accountId: string,
  options?: { seasonId?: string; forceRefresh?: boolean; isAdmin?: boolean }
): Promise<MemberSeasonStatsDTO> {
  const apiKey = env.PUBG_API_KEY?.trim() || '';
  const cfg = await db
    .prepare(
      'SELECT shard, rate_limit_remaining, rate_limit_reset FROM clan_config WHERE id = 1'
    )
    .first<{
      shard: string;
      rate_limit_remaining: number | null;
      rate_limit_reset: number | null;
    }>();

  const shard = cfg?.shard || env.DEFAULT_SHARD || 'steam';
  let remaining = cfg?.rate_limit_remaining ?? null;
  let reset = cfg?.rate_limit_reset ?? null;

  const isRateLimitedNow = () => {
    const nowSec = Math.floor(Date.now() / 1000);
    return remaining !== null && remaining <= 0 && reset !== null && nowSec < reset;
  };

  const catalogRes = await ensureSeasonCatalog(db, apiKey, shard, !isRateLimitedNow());
  if (catalogRes.rateLimit) {
    remaining = catalogRes.rateLimit.remaining ?? remaining;
    reset = catalogRes.rateLimit.reset ?? reset;
  }

  const seasons = catalogRes.seasons;
  const currentOption = seasons.find((s) => s.isCurrent) ?? seasons[0];
  const requestedRaw = (options?.seasonId || '').trim();
  const targetOption =
    !requestedRaw || requestedRaw === 'current'
      ? currentOption
      : seasons.find((s) => s.seasonId === requestedRaw) ?? currentOption;

  if (!targetOption) {
    return {
      accountId,
      seasonId: 'lifetime',
      seasonLabel: '生涯总计',
      isCurrent: false,
      isLifetime: true,
      isFinal: false,
      fetchedAt: null,
      fromCache: false,
      error: apiKey ? '暂未拉取到赛季列表，请稍后重试' : '未配置 PUBG_API_KEY',
      normalModes: [],
      rankedModes: [],
      seasons: [],
    };
  }

  const cached = await db
    .prepare(
      `SELECT account_id, season_id, is_final, normal_json, ranked_json, fetched_at
       FROM member_season_stats
       WHERE account_id = ? AND season_id = ?`
    )
    .bind(accountId, targetOption.seasonId)
    .first<CacheRow>();

  const buildFromCache = (
    row: CacheRow,
    extra?: { rateLimited?: boolean; error?: string }
  ): MemberSeasonStatsDTO => ({
    accountId,
    seasonId: targetOption.seasonId,
    seasonLabel: targetOption.label,
    isCurrent: targetOption.isCurrent,
    isLifetime: targetOption.isLifetime,
    isFinal: Boolean(row.is_final),
    fetchedAt: row.fetched_at,
    fromCache: true,
    rateLimited: extra?.rateLimited,
    error: extra?.error,
    normalModes: parseNormalModeStats(safeJsonRecord(row.normal_json)),
    rankedModes: parseRankedModeStats(safeJsonRecord(row.ranked_json)),
    seasons,
  });

  // 1. Ended historical season cached with is_final = 1 -> permanent cache hit forever!
  if (cached && cached.is_final === 1) {
    return buildFromCache(cached);
  }

  // 2. Fresh cache hit (or manual refresh cooldown hit) for current season / lifetime
  const nowMs = Date.now();
  const cacheAgeMs = cached?.fetched_at ? nowMs - new Date(cached.fetched_at).getTime() : Infinity;
  const forceRefresh = Boolean(options?.forceRefresh);
  const manualCooldown = options?.isAdmin
    ? MANUAL_REFRESH_COOLDOWN_ADMIN_MS
    : MANUAL_REFRESH_COOLDOWN_PUBLIC_MS;

  if (cached && ((!forceRefresh && cacheAgeMs < CURRENT_STATS_TTL_MS) || (forceRefresh && cacheAgeMs < manualCooldown))) {
    return buildFromCache(cached);
  }

  // 3. Need live fetch from PUBG API
  if (!apiKey) {
    if (cached) return buildFromCache(cached);
    return {
      accountId,
      seasonId: targetOption.seasonId,
      seasonLabel: targetOption.label,
      isCurrent: targetOption.isCurrent,
      isLifetime: targetOption.isLifetime,
      isFinal: false,
      fetchedAt: null,
      fromCache: false,
      error: '未配置 PUBG_API_KEY',
      normalModes: [],
      rankedModes: [],
      seasons,
    };
  }

  if (isRateLimitedNow()) {
    if (cached) return buildFromCache(cached, { rateLimited: true });
    return {
      accountId,
      seasonId: targetOption.seasonId,
      seasonLabel: targetOption.label,
      isCurrent: targetOption.isCurrent,
      isLifetime: targetOption.isLifetime,
      isFinal: false,
      fetchedAt: null,
      fromCache: false,
      rateLimited: true,
      error: '接口限流冷却中，请稍候片刻重试',
      normalModes: [],
      rankedModes: [],
      seasons,
    };
  }

  let normalRaw: Record<string, Record<string, unknown>> = cached
    ? safeJsonRecord(cached.normal_json)
    : {};
  let rankedRaw: Record<string, Record<string, unknown>> = cached
    ? safeJsonRecord(cached.ranked_json)
    : {};
  let rankedRateLimited = false;

  try {
    const normalRes = await fetchPlayerSeasonStats(apiKey, shard, accountId, targetOption.seasonId);
    await saveRateLimitLocal(db, normalRes.rateLimit);
    remaining = normalRes.rateLimit.remaining ?? remaining;
    reset = normalRes.rateLimit.reset ?? reset;
    normalRaw = normalRes.stats;
  } catch (err) {
    if (err instanceof PubgApiError) {
      await saveRateLimitLocal(db, err.rateLimit);
      if (err.status === 429) {
        if (cached) return buildFromCache(cached, { rateLimited: true });
        return {
          accountId,
          seasonId: targetOption.seasonId,
          seasonLabel: targetOption.label,
          isCurrent: targetOption.isCurrent,
          isLifetime: targetOption.isLifetime,
          isFinal: false,
          fetchedAt: null,
          fromCache: false,
          rateLimited: true,
          error: '接口限流中，请稍候片刻重试',
          normalModes: [],
          rankedModes: [],
          seasons,
        };
      }
    }
    if (cached) {
      return buildFromCache(cached, {
        error: err instanceof Error ? err.message : '拉取战绩失败，已显示缓存',
      });
    }
    return {
      accountId,
      seasonId: targetOption.seasonId,
      seasonLabel: targetOption.label,
      isCurrent: targetOption.isCurrent,
      isLifetime: targetOption.isLifetime,
      isFinal: false,
      fetchedAt: null,
      fromCache: false,
      error: err instanceof Error ? err.message : '拉取战绩失败',
      normalModes: [],
      rankedModes: [],
      seasons,
    };
  }

  if (targetOption.hasRanked && !targetOption.isLifetime) {
    if (isRateLimitedNow()) {
      rankedRateLimited = true;
    } else {
      try {
        const rankedRes = await fetchPlayerRankedStats(
          apiKey,
          shard,
          accountId,
          targetOption.seasonId
        );
        await saveRateLimitLocal(db, rankedRes.rateLimit);
        remaining = rankedRes.rateLimit.remaining ?? remaining;
        reset = rankedRes.rateLimit.reset ?? reset;
        rankedRaw = rankedRes.stats;
      } catch (err) {
        if (err instanceof PubgApiError) {
          await saveRateLimitLocal(db, err.rateLimit);
          if (err.status === 429) rankedRateLimited = true;
        }
      }
    }
  } else {
    rankedRaw = {};
  }

  const nowIso = new Date().toISOString();
  const isFinal = !targetOption.isCurrent && !targetOption.isLifetime && !rankedRateLimited;

  await db
    .prepare(
      `INSERT INTO member_season_stats
        (account_id, season_id, shard, is_final, normal_json, ranked_json, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, season_id) DO UPDATE SET
         is_final = excluded.is_final,
         normal_json = excluded.normal_json,
         ranked_json = excluded.ranked_json,
         fetched_at = excluded.fetched_at`
    )
    .bind(
      accountId,
      targetOption.seasonId,
      shard,
      isFinal ? 1 : 0,
      JSON.stringify(normalRaw),
      JSON.stringify(rankedRaw),
      nowIso
    )
    .run();

  return {
    accountId,
    seasonId: targetOption.seasonId,
    seasonLabel: targetOption.label,
    isCurrent: targetOption.isCurrent,
    isLifetime: targetOption.isLifetime,
    isFinal,
    fetchedAt: nowIso,
    fromCache: false,
    rateLimited: rankedRateLimited || undefined,
    normalModes: parseNormalModeStats(normalRaw),
    rankedModes: parseRankedModeStats(rankedRaw),
    seasons,
  };
}

/**
 * Background trickle refresher: warms 1 member's current-season stats when quota has plenty of headroom.
 */
export async function trickleRefreshMemberSeasonStats(
  db: D1Database,
  env: WorkerEnv
): Promise<boolean> {
  const apiKey = env.PUBG_API_KEY?.trim() || '';
  if (!apiKey) return false;

  const cfg = await db
    .prepare(
      'SELECT shard, rate_limit_remaining, rate_limit_reset FROM clan_config WHERE id = 1'
    )
    .first<{
      shard: string;
      rate_limit_remaining: number | null;
      rate_limit_reset: number | null;
    }>();

  const shard = cfg?.shard || env.DEFAULT_SHARD || 'steam';
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    cfg?.rate_limit_remaining !== null &&
    cfg?.rate_limit_remaining !== undefined &&
    cfg.rate_limit_remaining < 4 &&
    cfg.rate_limit_reset !== null &&
    nowSec < cfg.rate_limit_reset
  ) {
    return false;
  }

  const catalog = await ensureSeasonCatalog(db, apiKey, shard, true);
  const current = catalog.seasons.find((s) => s.isCurrent);
  if (!current) return false;

  const cutoff = new Date(Date.now() - TRICKLE_STATS_TTL_MS).toISOString();
  const candidate = await db
    .prepare(
      `SELECT m.account_id
       FROM members m
       LEFT JOIN member_season_stats s
         ON s.account_id = m.account_id AND s.season_id = ?
       WHERE s.fetched_at IS NULL OR s.fetched_at < ?
       ORDER BY COALESCE(s.fetched_at, '') ASC
       LIMIT 1`
    )
    .bind(current.seasonId, cutoff)
    .first<{ account_id: string }>();

  if (!candidate) return false;

  const res = await getMemberSeasonStats(db, env, candidate.account_id, {
    seasonId: current.seasonId,
    forceRefresh: false,
    isAdmin: true,
  });
  return !res.fromCache && !res.error;
}
