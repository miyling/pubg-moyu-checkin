import type { ClanListItemDTO } from '../../shared/types';
import type { RateLimitInfo } from './pubg';

export interface ClanDbRow {
  id: number;
  slug: string;
  clan_id: string;
  clan_name: string;
  clan_tag: string;
  clan_level: number;
  clan_member_count: number;
  clan_synced_at: string | null;
  last_synced_at: string | null;
  shard: string;
  active_days_threshold: number;
  warning_days_threshold: number;
  critical_days_threshold: number;
  score_match_weight: number;
  score_hour_weight: number;
  score_squad_bonus: number;
  show_fun_board?: number;
  sort_order: number;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface ApiStateRow {
  rate_limit_limit: number;
  rate_limit_remaining: number | null;
  rate_limit_reset: number | null;
  updated_at: string;
}

export const VALID_SHARDS = ['steam', 'kakao', 'psn', 'xbox'] as const;
export type ValidShard = (typeof VALID_SHARDS)[number];

export function normalizeShard(raw: string | null | undefined, fallback = 'steam'): ValidShard {
  const cleaned = String(raw || '').trim().toLowerCase();
  if ((VALID_SHARDS as readonly string[]).includes(cleaned)) {
    return cleaned as ValidShard;
  }
  const fb = String(fallback || 'steam').trim().toLowerCase();
  return (VALID_SHARDS as readonly string[]).includes(fb) ? (fb as ValidShard) : 'steam';
}

/**
 * Convert an arbitrary string into a URL-safe lowercase slug ([a-z0-9-], max 32 chars).
 */
export function normalizeSlug(raw: string | null | undefined): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/**
 * Generate a unique slug for a new/updated clan from preferred candidates (custom slug, tag, name, etc.).
 */
export async function generateUniqueSlug(
  db: D1Database,
  candidates: Array<string | null | undefined>,
  excludeClanId?: number
): Promise<string> {
  const existingRows = (
    await db.prepare('SELECT id, slug FROM clans').all<{ id: number; slug: string }>()
  ).results ?? [];

  const taken = new Set(
    existingRows
      .filter((r) => excludeClanId === undefined || r.id !== excludeClanId)
      .map((r) => r.slug.toLowerCase())
  );

  let base = '';
  for (const cand of candidates) {
    const slug = normalizeSlug(cand);
    if (slug.length >= 2) {
      base = slug;
      break;
    }
  }
  if (!base) {
    let idx = existingRows.length + 1;
    while (taken.has(`clan-${idx}`)) idx++;
    return `clan-${idx}`;
  }

  if (!taken.has(base)) return base;

  let suffix = 2;
  while (taken.has(`${base.slice(0, 28)}-${suffix}`)) {
    suffix++;
  }
  return `${base.slice(0, 28)}-${suffix}`;
}

export function makeClanEventDedupeKey(managedClanId: number, rawKey: string): string {
  return `c${managedClanId}:${rawKey}`;
}

export async function getApiState(db: D1Database): Promise<ApiStateRow> {
  const row = await db
    .prepare(
      'SELECT rate_limit_limit, rate_limit_remaining, rate_limit_reset, updated_at FROM api_state WHERE id = 1'
    )
    .first<ApiStateRow>();
  return (
    row ?? {
      rate_limit_limit: 10,
      rate_limit_remaining: null,
      rate_limit_reset: null,
      updated_at: new Date().toISOString(),
    }
  );
}

export async function saveApiRateLimit(db: D1Database, rl: RateLimitInfo): Promise<void> {
  if (rl.limit === null && rl.remaining === null && rl.reset === null) return;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO api_state (id, rate_limit_limit, rate_limit_remaining, rate_limit_reset, updated_at)
       VALUES (1, COALESCE(?, 10), ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         rate_limit_limit = COALESCE(excluded.rate_limit_limit, api_state.rate_limit_limit),
         rate_limit_remaining = COALESCE(excluded.rate_limit_remaining, api_state.rate_limit_remaining),
         rate_limit_reset = COALESCE(excluded.rate_limit_reset, api_state.rate_limit_reset),
         updated_at = excluded.updated_at`
    )
    .bind(rl.limit, rl.remaining, rl.reset, now)
    .run();
}

export async function listClansWithCounts(db: D1Database): Promise<ClanListItemDTO[]> {
  const res = await db
    .prepare(
      `SELECT c.id, c.slug, c.clan_id, c.clan_name, c.clan_tag, c.clan_level, c.clan_member_count,
              c.shard, c.is_default, c.sort_order,
              COALESCE(mc.cnt, 0) AS tracked_member_count
       FROM clans c
       LEFT JOIN (
         SELECT managed_clan_id, COUNT(*) AS cnt
         FROM members
         GROUP BY managed_clan_id
       ) mc ON mc.managed_clan_id = c.id
       ORDER BY c.is_default DESC, c.sort_order ASC, c.id ASC`
    )
    .all<{
      id: number;
      slug: string;
      clan_id: string;
      clan_name: string;
      clan_tag: string;
      clan_level: number;
      clan_member_count: number;
      shard: string;
      is_default: number;
      sort_order: number;
      tracked_member_count: number;
    }>();

  return (res.results ?? []).map((r) => ({
    id: r.id,
    slug: r.slug,
    clanId: r.clan_id,
    clanName: r.clan_name || '我的战队',
    clanTag: r.clan_tag || '',
    clanLevel: r.clan_level ?? 0,
    clanMemberCount: r.clan_member_count ?? 0,
    shard: r.shard || 'steam',
    trackedMemberCount: r.tracked_member_count ?? 0,
    isDefault: Boolean(r.is_default),
    sortOrder: r.sort_order ?? 0,
  }));
}

/**
 * Resolve a managed clan by slug, numeric id, or PUBG clan_id.
 * When `clanKey` is omitted/empty, returns the default clan.
 * When `clanKey` IS explicitly provided and does not match any clan, returns null.
 */
export async function resolveClan(
  db: D1Database,
  clanKey?: string | number | null
): Promise<ClanDbRow | null> {
  const raw = clanKey === undefined || clanKey === null ? '' : String(clanKey).trim();
  if (!raw) {
    return db
      .prepare('SELECT * FROM clans ORDER BY is_default DESC, sort_order ASC, id ASC LIMIT 1')
      .first<ClanDbRow>();
  }

  if (/^\d+$/.test(raw)) {
    const byId = await db
      .prepare('SELECT * FROM clans WHERE id = ?')
      .bind(Number(raw))
      .first<ClanDbRow>();
    if (byId) return byId;
  }

  const bySlugOrPubgId = await db
    .prepare('SELECT * FROM clans WHERE LOWER(slug) = LOWER(?) OR (clan_id != \'\' AND clan_id = ?) LIMIT 1')
    .bind(raw, raw)
    .first<ClanDbRow>();
  return bySlugOrPubgId ?? null;
}

export async function findDuplicatePubgClan(
  db: D1Database,
  pubgClanId: string,
  shard: string,
  excludeManagedClanId?: number
): Promise<ClanDbRow | null> {
  if (!pubgClanId) return null;
  if (excludeManagedClanId !== undefined) {
    return db
      .prepare('SELECT * FROM clans WHERE clan_id = ? AND shard = ? AND id != ? LIMIT 1')
      .bind(pubgClanId, shard, excludeManagedClanId)
      .first<ClanDbRow>();
  }
  return db
    .prepare('SELECT * FROM clans WHERE clan_id = ? AND shard = ? LIMIT 1')
    .bind(pubgClanId, shard)
    .first<ClanDbRow>();
}
