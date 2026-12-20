export interface RateLimitInfo {
  limit: number | null;
  remaining: number | null;
  reset: number | null;
}

export interface PubgPlayer {
  accountId: string;
  name: string;
  clanId: string;
  banType: string;
  matchIds: string[]; // newest first per PUBG API
}

export interface PubgClan {
  clanId: string;
  clanName: string;
  clanTag: string;
  clanLevel: number;
  clanMemberCount: number;
}

export interface PubgSeason {
  seasonId: string;
  seasonNumber: number;
  label: string;
  isCurrent: boolean;
  isOffseason: boolean;
  hasRanked: boolean;
}

export interface ParsedParticipant {
  participantId: string;
  accountId: string;
  name: string;
  rosterId: string;
  rosterWon: boolean;
  kills: number;
  assists: number;
  damageDealt: number;
  timeSurvived: number;
  winPlace: number;
  dbnos?: number;
  headshotKills?: number;
  revives?: number;
  longestKill?: number;
  deathType?: string;
}

export interface ParsedMatch {
  matchId: string;
  createdAt: string;
  duration: number;
  gameMode: string;
  matchType: string;
  mapName: string;
  isCustomMatch: boolean;
  participants: ParsedParticipant[];
}

export class PubgApiError extends Error {
  status: number;
  rateLimit: RateLimitInfo;

  constructor(message: string, status: number, rateLimit: RateLimitInfo) {
    super(message);
    this.name = 'PubgApiError';
    this.status = status;
    this.rateLimit = rateLimit;
  }
}

const PUBG_API_BASE = 'https://api.pubg.com/shards';

export function parseRateLimitHeaders(headers: Headers): RateLimitInfo {
  const toNum = (v: string | null) => {
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    limit: toNum(headers.get('x-ratelimit-limit')),
    remaining: toNum(headers.get('x-ratelimit-remaining')),
    reset: toNum(headers.get('x-ratelimit-reset')),
  };
}

function normalizePlayerRecord(raw: Record<string, unknown>): PubgPlayer {
  const attrs = (raw.attributes ?? {}) as Record<string, unknown>;
  const rels = (raw.relationships ?? {}) as Record<string, unknown>;
  const matchesObj = (rels.matches ?? {}) as Record<string, unknown>;
  const matchData = Array.isArray(matchesObj.data) ? matchesObj.data : [];
  const matchIds = matchData
    .map((m) => (typeof m === 'object' && m !== null ? String((m as Record<string, unknown>).id ?? '') : ''))
    .filter(Boolean);

  return {
    accountId: String(raw.id ?? ''),
    name: String(attrs.name ?? ''),
    clanId: String(attrs.clanId ?? ''),
    banType: String(attrs.banType ?? 'Innocent'),
    matchIds,
  };
}

export async function fetchPlayersByNames(
  apiKey: string,
  shard: string,
  names: string[]
): Promise<{ players: PubgPlayer[]; rateLimit: RateLimitInfo }> {
  const cleaned = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean))).slice(0, 10);
  if (cleaned.length === 0) {
    return { players: [], rateLimit: { limit: null, remaining: null, reset: null } };
  }
  const url = `${PUBG_API_BASE}/${encodeURIComponent(shard)}/players?filter%5BplayerNames%5D=${encodeURIComponent(cleaned.join(','))}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.api+json',
    },
  });
  const rateLimit = parseRateLimitHeaders(res.headers);

  if (res.status === 404) {
    return { players: [], rateLimit };
  }
  if (!res.ok) {
    throw new PubgApiError(`PUBG /players 查询失败 (${res.status})`, res.status, rateLimit);
  }
  const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
  const players = (json.data ?? []).map(normalizePlayerRecord);
  return { players, rateLimit };
}

export async function fetchPlayersByIds(
  apiKey: string,
  shard: string,
  accountIds: string[]
): Promise<{ players: PubgPlayer[]; rateLimit: RateLimitInfo }> {
  const cleaned = Array.from(new Set(accountIds.map((id) => id.trim()).filter(Boolean))).slice(0, 10);
  if (cleaned.length === 0) {
    return { players: [], rateLimit: { limit: null, remaining: null, reset: null } };
  }
  const url = `${PUBG_API_BASE}/${encodeURIComponent(shard)}/players?filter%5BplayerIds%5D=${encodeURIComponent(cleaned.join(','))}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.api+json',
    },
  });
  const rateLimit = parseRateLimitHeaders(res.headers);

  if (res.status === 404) {
    return { players: [], rateLimit };
  }
  if (!res.ok) {
    throw new PubgApiError(`PUBG /players 批量同步失败 (${res.status})`, res.status, rateLimit);
  }
  const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
  const players = (json.data ?? []).map(normalizePlayerRecord);
  return { players, rateLimit };
}

export async function fetchClanInfo(
  apiKey: string,
  shard: string,
  clanId: string
): Promise<{ clan: PubgClan; rateLimit: RateLimitInfo }> {
  const url = `${PUBG_API_BASE}/${encodeURIComponent(shard)}/clans/${encodeURIComponent(clanId.trim())}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.api+json',
    },
  });
  const rateLimit = parseRateLimitHeaders(res.headers);
  if (!res.ok) {
    throw new PubgApiError(
      res.status === 404 ? `未找到 Clan ID: ${clanId}` : `PUBG /clans 查询失败 (${res.status})`,
      res.status,
      rateLimit
    );
  }
  const json = (await res.json()) as { data: { id: string; attributes?: Record<string, unknown> } };
  const attrs = json.data?.attributes ?? {};
  return {
    clan: {
      clanId: String(json.data?.id ?? clanId),
      clanName: String(attrs.clanName ?? ''),
      clanTag: String(attrs.clanTag ?? ''),
      clanLevel: Number(attrs.clanLevel ?? 0),
      clanMemberCount: Number(attrs.clanMemberCount ?? 0),
    },
    rateLimit,
  };
}

/**
 * Fetch a single match payload. Per PUBG API docs, /matches is NOT rate-limited and requires no API key.
 */
export async function fetchMatchDetail(shard: string, matchId: string): Promise<ParsedMatch | null> {
  const url = `${PUBG_API_BASE}/${encodeURIComponent(shard)}/matches/${encodeURIComponent(matchId)}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'application/vnd.api+json',
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new PubgApiError(`PUBG /matches 查询失败 (${res.status})`, res.status, {
      limit: null,
      remaining: null,
      reset: null,
    });
  }
  const json = (await res.json()) as Record<string, unknown>;
  return parseMatchPayload(json);
}

export function parseMatchPayload(raw: Record<string, unknown>): ParsedMatch {
  const data = (raw.data ?? {}) as Record<string, unknown>;
  const attrs = (data.attributes ?? {}) as Record<string, unknown>;
  const included = Array.isArray(raw.included) ? (raw.included as Array<Record<string, unknown>>) : [];

  // Map participantId -> { rosterId, won }
  const participantRoster = new Map<string, { rosterId: string; won: boolean }>();
  for (const item of included) {
    if (item.type !== 'roster') continue;
    const rosterId = String(item.id ?? '');
    const rAttrs = (item.attributes ?? {}) as Record<string, unknown>;
    const won = String(rAttrs.won ?? '').toLowerCase() === 'true';
    const rels = (item.relationships ?? {}) as Record<string, unknown>;
    const pObj = (rels.participants ?? {}) as Record<string, unknown>;
    const pData = Array.isArray(pObj.data) ? pObj.data : [];
    for (const ref of pData) {
      if (typeof ref === 'object' && ref !== null && 'id' in ref) {
        participantRoster.set(String((ref as Record<string, unknown>).id), { rosterId, won });
      }
    }
  }

  const participants: ParsedParticipant[] = [];
  for (const item of included) {
    if (item.type !== 'participant') continue;
    const pid = String(item.id ?? '');
    const pAttrs = (item.attributes ?? {}) as Record<string, unknown>;
    const stats = (pAttrs.stats ?? {}) as Record<string, unknown>;
    const accountId = String(stats.playerId ?? '');
    if (!accountId.startsWith('account.')) continue; // skip bots (ai.xxx)
    const roster = participantRoster.get(pid);
    participants.push({
      participantId: pid,
      accountId,
      name: String(stats.name ?? ''),
      rosterId: roster?.rosterId ?? '',
      rosterWon: Boolean(roster?.won) || Number(stats.winPlace ?? 0) === 1,
      kills: Number(stats.kills ?? 0),
      assists: Number(stats.assists ?? 0),
      damageDealt: Number(stats.damageDealt ?? 0),
      timeSurvived: Number(stats.timeSurvived ?? 0),
      winPlace: Number(stats.winPlace ?? 0),
      dbnos: Number(stats.DBNOs ?? stats.dBNOs ?? 0),
      headshotKills: Number(stats.headshotKills ?? 0),
      revives: Number(stats.revives ?? 0),
      longestKill: Number(stats.longestKill ?? 0),
      deathType: String(stats.deathType ?? ''),
    });
  }

  return {
    matchId: String(data.id ?? ''),
    createdAt: String(attrs.createdAt ?? new Date().toISOString()),
    duration: Number(attrs.duration ?? 0),
    gameMode: String(attrs.gameMode ?? ''),
    matchType: String(attrs.matchType ?? ''),
    mapName: String(attrs.mapName ?? ''),
    isCustomMatch: Boolean(attrs.isCustomMatch),
    participants,
  };
}

/**
 * Fetch available seasons for a shard. Modern PC seasons follow division.bro.official.pc-2018-NN.
 */
export async function fetchSeasons(
  apiKey: string,
  shard: string
): Promise<{ seasons: PubgSeason[]; rateLimit: RateLimitInfo }> {
  const url = `${PUBG_API_BASE}/${encodeURIComponent(shard)}/seasons`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.api+json',
    },
  });
  const rateLimit = parseRateLimitHeaders(res.headers);
  if (!res.ok) {
    throw new PubgApiError(`PUBG /seasons 查询失败 (${res.status})`, res.status, rateLimit);
  }
  const json = (await res.json()) as {
    data?: Array<{ id?: string; attributes?: { isCurrentSeason?: boolean; isOffseason?: boolean } }>;
  };

  const isConsole = shard === 'xbox' || shard === 'psn';
  const pattern = isConsole
    ? /^division\.bro\.official\.console-(\d+)$/
    : /^division\.bro\.official\.pc-2018-(\d+)$/;

  const parsed: PubgSeason[] = [];
  for (const item of json.data ?? []) {
    const id = String(item.id ?? '');
    const m = pattern.exec(id);
    if (!m) continue;
    const num = Number(m[1]);
    if (!Number.isFinite(num) || num <= 0) continue;
    parsed.push({
      seasonId: id,
      seasonNumber: num,
      label: `第 ${num} 赛季`,
      isCurrent: Boolean(item.attributes?.isCurrentSeason),
      isOffseason: Boolean(item.attributes?.isOffseason),
      hasRanked: num >= 7,
    });
  }

  parsed.sort((a, b) => b.seasonNumber - a.seasonNumber);
  if (parsed.length > 0 && !parsed.some((s) => s.isCurrent)) {
    parsed[0].isCurrent = true;
  }

  return { seasons: parsed, rateLimit };
}

/**
 * Fetch normal season stats (or lifetime stats when seasonId === 'lifetime') for a single player.
 */
export async function fetchPlayerSeasonStats(
  apiKey: string,
  shard: string,
  accountId: string,
  seasonId: string
): Promise<{ stats: Record<string, Record<string, unknown>>; rateLimit: RateLimitInfo }> {
  const isLifetime = seasonId === 'lifetime';
  const url = isLifetime
    ? `${PUBG_API_BASE}/${encodeURIComponent(shard)}/players/${encodeURIComponent(accountId)}/seasons/lifetime`
    : `${PUBG_API_BASE}/${encodeURIComponent(shard)}/players/${encodeURIComponent(accountId)}/seasons/${encodeURIComponent(seasonId)}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.api+json',
    },
  });
  const rateLimit = parseRateLimitHeaders(res.headers);
  if (res.status === 404) {
    return { stats: {}, rateLimit };
  }
  if (!res.ok) {
    throw new PubgApiError(`PUBG 赛季战绩查询失败 (${res.status})`, res.status, rateLimit);
  }
  const json = (await res.json()) as {
    data?: { attributes?: { gameModeStats?: Record<string, Record<string, unknown>> } };
  };
  return { stats: json.data?.attributes?.gameModeStats ?? {}, rateLimit };
}

/**
 * Fetch ranked season stats for a single player (seasons >= 7).
 */
export async function fetchPlayerRankedStats(
  apiKey: string,
  shard: string,
  accountId: string,
  seasonId: string
): Promise<{ stats: Record<string, Record<string, unknown>>; rateLimit: RateLimitInfo }> {
  const url = `${PUBG_API_BASE}/${encodeURIComponent(shard)}/players/${encodeURIComponent(accountId)}/seasons/${encodeURIComponent(seasonId)}/ranked`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/vnd.api+json',
    },
  });
  const rateLimit = parseRateLimitHeaders(res.headers);
  if (res.status === 404) {
    return { stats: {}, rateLimit };
  }
  if (!res.ok) {
    throw new PubgApiError(`PUBG 竞技战绩查询失败 (${res.status})`, res.status, rateLimit);
  }
  const json = (await res.json()) as {
    data?: { attributes?: { rankedGameModeStats?: Record<string, Record<string, unknown>> } };
  };
  return { stats: json.data?.attributes?.rankedGameModeStats ?? {}, rateLimit };
}
