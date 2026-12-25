import { Hono } from 'hono';
import type {
  AdminAuditCategory,
  AdminAuditStatus,
  DiscoveredTeammateDTO,
  SyncRunDTO,
} from '../../shared/types';
import type { WorkerEnv } from '../env';
import {
  ADMIN_AUDIT_CATEGORIES,
  ADMIN_AUDIT_STATUSES,
  diffAuditFields,
  exportAdminAuditLogs,
  formatAuditLogsCsv,
  queryAdminAuditLogs,
  recordAdminAuditLog,
} from '../lib/audit';
import {
  findDuplicatePubgClan,
  generateUniqueSlug,
  listClansWithCounts,
  normalizeShard,
  normalizeSlug,
  resolveClan,
} from '../lib/clans';
import {
  fetchClanInfo,
  fetchPlayersByIds,
  fetchPlayersByNames,
  PubgApiError,
} from '../lib/pubg';
import { evaluateClanMembershipTransition, runSyncStep, saveRateLimit } from '../lib/sync';
import {
  getAdminTacticalMapSyncStatus,
  resetTacticalMapMarkersCache,
  syncTacticalMapMarkers,
  updateTacticalMapSyncConfig,
} from '../lib/map-markers';
import type { AppVars } from './auth';

const ROLE_LABELS: Record<string, string> = {
  leader: '战队队长',
  officer: '战队管理',
  member: '普通队员',
};

function formatClanDisplay(name: string, tag?: string): string {
  return tag ? `[${tag}] ${name}` : name;
}

function parseAuditCategory(raw: string | undefined): AdminAuditCategory | 'all' {
  if (!raw || raw === 'all') return 'all';
  return (ADMIN_AUDIT_CATEGORIES as readonly string[]).includes(raw)
    ? (raw as AdminAuditCategory)
    : 'all';
}

function parseAuditStatus(raw: string | undefined): AdminAuditStatus | 'all' {
  if (!raw || raw === 'all') return 'all';
  return (ADMIN_AUDIT_STATUSES as readonly string[]).includes(raw)
    ? (raw as AdminAuditStatus)
    : 'all';
}

export const adminRoutes = new Hono<{ Bindings: WorkerEnv; Variables: AppVars }>();

// Require authenticated admin session for every /api/admin/* endpoint
adminRoutes.use('*', async (c, next) => {
  if (!c.get('isAdmin')) {
    return c.json({ error: '需要管理员登录' }, 401);
  }
  await next();
});

async function recalculateMemberClanStatus(
  db: D1Database,
  managedClanId: number,
  boundClanId: string
): Promise<void> {
  if (!boundClanId) return;
  await db
    .prepare(
      `UPDATE members
       SET clan_status = CASE
         WHEN clan_id = ? THEN 'in_clan'
         WHEN last_synced_at IS NOT NULL THEN 'left'
         ELSE 'unknown'
       END,
           clan_joined_at = CASE
         WHEN clan_id = ? THEN COALESCE(clan_joined_at, first_seen_at)
         ELSE NULL
       END,
           clan_rejoin_streak = 0,
           clan_rejoin_since = NULL
       WHERE managed_clan_id = ?`
    )
    .bind(boundClanId, boundClanId, managedClanId)
    .run();
}

async function backfillLastMatchAt(
  db: D1Database,
  managedClanId: number,
  accountId: string
): Promise<void> {
  const latest = await db
    .prepare(
      `SELECT MAX(match_created_at) AS last_at
       FROM member_matches
       WHERE account_id = ? AND is_valid_activity = 1`
    )
    .bind(accountId)
    .first<{ last_at: string | null }>();
  if (latest?.last_at) {
    await db
      .prepare(
        `UPDATE members
         SET last_match_at = CASE WHEN last_match_at IS NULL OR last_match_at < ? THEN ? ELSE last_match_at END
         WHERE managed_clan_id = ? AND account_id = ?`
      )
      .bind(latest.last_at, latest.last_at, managedClanId, accountId)
      .run();
  }
}

// ============================================================
// Multi-Clan Lifecycle Management (List / Create / Edit / Delete)
// ============================================================

adminRoutes.get('/clans', async (c) => {
  const clans = await listClansWithCounts(c.env.DB);
  return c.json({ clans });
});

adminRoutes.post('/clans', async (c) => {
  const body = await c.req
    .json<{
      mode?: 'detect' | 'bind' | 'manual';
      playerName?: string;
      clanId?: string;
      clanName?: string;
      clanTag?: string;
      shard?: string;
      slug?: string;
      addPlayerToRoster?: boolean;
    }>()
    .catch(() => ({} as Record<string, undefined>));

  const mode = body.mode || (body.playerName ? 'detect' : body.clanId ? 'bind' : 'manual');
  const shard = normalizeShard(body.shard, c.env.DEFAULT_SHARD || 'steam');
  const customSlugRaw = String(body.slug ?? '').trim();

  if (customSlugRaw) {
    const clean = normalizeSlug(customSlugRaw);
    if (clean.length < 2) {
      return c.json({ error: '链接标识（slug）至少需要 2 位英文或数字' }, 400);
    }
    const taken = await c.env.DB.prepare('SELECT id FROM clans WHERE LOWER(slug) = LOWER(?)')
      .bind(clean)
      .first<{ id: number }>();
    if (taken) {
      return c.json({ error: `链接标识「${clean}」已被其他战队占用` }, 409);
    }
  }

  const now = new Date().toISOString();
  const maxOrderRow = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM clans'
  ).first<{ max_order: number }>();
  const nextSortOrder = (maxOrderRow?.max_order ?? 0) + 1;

  if (mode === 'detect') {
    const apiKey = c.env.PUBG_API_KEY?.trim();
    if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

    const playerName = String(body.playerName ?? '').trim();
    if (!playerName) return c.json({ error: '请输入任意在队成员的 Steam 游戏 ID' }, 400);

    try {
      const { players, rateLimit } = await fetchPlayersByNames(apiKey, shard, [playerName]);
      await saveRateLimit(c.env.DB, rateLimit);

      const player = players[0];
      if (!player) {
        return c.json({ error: `在 ${shard} 平台未找到玩家「${playerName}」，请检查大小写` }, 404);
      }
      if (!player.clanId) {
        return c.json({ error: `玩家「${player.name}」目前未加入任何战队（clanId 为空）` }, 400);
      }

      const dup = await findDuplicatePubgClan(c.env.DB, player.clanId, shard);
      if (dup) {
        return c.json(
          {
            error: `战队 ${dup.clan_tag ? `[${dup.clan_tag}] ` : ''}${dup.clan_name} 已在管理列表中，请直接切换查看`,
          },
          409
        );
      }

      const { clan, rateLimit: clanRl } = await fetchClanInfo(apiKey, shard, player.clanId);
      await saveRateLimit(c.env.DB, clanRl);

      const slug = customSlugRaw
        ? normalizeSlug(customSlugRaw)
        : await generateUniqueSlug(c.env.DB, [clan.clanTag, clan.clanName]);

      const ins = await c.env.DB.prepare(
        `INSERT INTO clans
          (slug, clan_id, clan_name, clan_tag, clan_level, clan_member_count, clan_synced_at,
           shard, sort_order, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
        .bind(
          slug,
          clan.clanId,
          clan.clanName || '新建战队',
          clan.clanTag,
          clan.clanLevel,
          clan.clanMemberCount,
          now,
          shard,
          nextSortOrder,
          now,
          now
        )
        .run();

      const newId = Number(ins.meta?.last_row_id ?? 0);
      let playerAdded = false;

      if (body.addPlayerToRoster !== false && newId > 0) {
        await c.env.DB.prepare(
          `INSERT OR IGNORE INTO members
            (managed_clan_id, account_id, current_name, previous_names, nickname, role,
             clan_id, clan_status, clan_joined_at, ban_type, last_match_id, first_seen_at, last_synced_at, created_at, updated_at)
           VALUES (?, ?, ?, '[]', '', 'member', ?, 'in_clan', ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            newId,
            player.accountId,
            player.name,
            player.clanId,
            now,
            player.banType,
            player.matchIds[0] ?? null,
            now,
            now,
            now,
            now
          )
          .run();
        await backfillLastMatchAt(c.env.DB, newId, player.accountId);

        const toQueue = player.matchIds.slice(0, 30);
        if (toQueue.length > 0) {
          await c.env.DB.batch(
            toQueue.map((mid, idx) =>
              c.env.DB.prepare(
                `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
                 VALUES (?, ?, 'pending', ?, ?, ?)
                 ON CONFLICT(match_id) DO UPDATE SET
                   status = 'pending',
                   retry_count = 0,
                   error_message = NULL,
                   priority = MAX(matches.priority, excluded.priority),
                   source_clan_id = excluded.source_clan_id`
              ).bind(mid, shard, idx === 0 ? 100 : idx < 5 ? 60 : 20, now, newId)
            )
          );
        }
        playerAdded = true;
      }

      const clans = await listClansWithCounts(c.env.DB);
      const created = clans.find((item) => item.id === newId) ?? clans[clans.length - 1];
      const displayName = formatClanDisplay(
        created?.clanName || clan.clanName || '新建战队',
        created?.clanTag ?? clan.clanTag
      );
      await recordAdminAuditLog(c.env.DB, {
        managedClanId: created?.id ?? newId,
        clanName: created?.clanName || clan.clanName || '新建战队',
        category: 'clan',
        action: 'clan.create',
        targetType: 'clan',
        targetId: String(created?.id ?? newId),
        targetLabel: displayName,
        summary: `通过成员 ${player.name} 自动识别并新增战队 ${displayName}`,
        detail: {
          meta: {
            mode: 'detect',
            slug,
            shard,
            pubgClanId: clan.clanId,
            clanTag: clan.clanTag,
            matchedPlayer: player.name,
            playerAdded,
          },
        },
        requestHeaders: c.req.raw.headers,
      });
      return c.json({ ok: true, clan: created, matchedPlayer: player.name, playerAdded });
    } catch (err) {
      if (err instanceof PubgApiError) {
        await saveRateLimit(c.env.DB, err.rateLimit);
        return c.json({ error: err.message }, err.status === 429 ? 429 : 400);
      }
      return c.json({ error: err instanceof Error ? err.message : '识别并创建战队失败' }, 500);
    }
  }

  if (mode === 'bind') {
    const apiKey = c.env.PUBG_API_KEY?.trim();
    if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

    const pubgClanId = String(body.clanId ?? '').trim();
    if (!pubgClanId) return c.json({ error: '请填写有效的 PUBG Clan ID（如 clan.xxxx）' }, 400);

    const dup = await findDuplicatePubgClan(c.env.DB, pubgClanId, shard);
    if (dup) {
      return c.json(
        {
          error: `战队 ${dup.clan_tag ? `[${dup.clan_tag}] ` : ''}${dup.clan_name} 已在管理列表中，请直接切换查看`,
        },
        409
      );
    }

    try {
      const { clan, rateLimit } = await fetchClanInfo(apiKey, shard, pubgClanId);
      await saveRateLimit(c.env.DB, rateLimit);

      const slug = customSlugRaw
        ? normalizeSlug(customSlugRaw)
        : await generateUniqueSlug(c.env.DB, [clan.clanTag, clan.clanName]);

      const ins = await c.env.DB.prepare(
        `INSERT INTO clans
          (slug, clan_id, clan_name, clan_tag, clan_level, clan_member_count, clan_synced_at,
           shard, sort_order, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
        .bind(
          slug,
          clan.clanId,
          clan.clanName || '新建战队',
          clan.clanTag,
          clan.clanLevel,
          clan.clanMemberCount,
          now,
          shard,
          nextSortOrder,
          now,
          now
        )
        .run();

      const newId = Number(ins.meta?.last_row_id ?? 0);
      const clans = await listClansWithCounts(c.env.DB);
      const created = clans.find((item) => item.id === newId) ?? clans[clans.length - 1];
      const displayName = formatClanDisplay(
        created?.clanName || clan.clanName || '新建战队',
        created?.clanTag ?? clan.clanTag
      );
      await recordAdminAuditLog(c.env.DB, {
        managedClanId: created?.id ?? newId,
        clanName: created?.clanName || clan.clanName || '新建战队',
        category: 'clan',
        action: 'clan.create',
        targetType: 'clan',
        targetId: String(created?.id ?? newId),
        targetLabel: displayName,
        summary: `通过 Clan ID 新增战队 ${displayName}`,
        detail: {
          meta: {
            mode: 'bind',
            slug,
            shard,
            pubgClanId: clan.clanId,
            clanTag: clan.clanTag,
          },
        },
        requestHeaders: c.req.raw.headers,
      });
      return c.json({ ok: true, clan: created });
    } catch (err) {
      if (err instanceof PubgApiError) {
        await saveRateLimit(c.env.DB, err.rateLimit);
        return c.json({ error: err.message }, err.status === 429 ? 429 : 400);
      }
      return c.json({ error: err instanceof Error ? err.message : '创建战队失败' }, 500);
    }
  }

  // Manual creation (unbound placeholder)
  const clanName = String(body.clanName ?? '').trim();
  if (!clanName) return c.json({ error: '请填写战队名称' }, 400);
  const clanTag = String(body.clanTag ?? '').trim().slice(0, 12);

  const slug = customSlugRaw
    ? normalizeSlug(customSlugRaw)
    : await generateUniqueSlug(c.env.DB, [clanTag, clanName]);

  const ins = await c.env.DB.prepare(
    `INSERT INTO clans
      (slug, clan_id, clan_name, clan_tag, clan_level, clan_member_count, clan_synced_at,
       shard, sort_order, is_default, created_at, updated_at)
     VALUES (?, '', ?, ?, 0, 0, NULL, ?, ?, 0, ?, ?)`
  )
    .bind(slug, clanName, clanTag, shard, nextSortOrder, now, now)
    .run();

  const newId = Number(ins.meta?.last_row_id ?? 0);
  const clans = await listClansWithCounts(c.env.DB);
  const created = clans.find((item) => item.id === newId) ?? clans[clans.length - 1];
  const displayName = formatClanDisplay(clanName, clanTag);
  await recordAdminAuditLog(c.env.DB, {
    managedClanId: created?.id ?? newId,
    clanName,
    category: 'clan',
    action: 'clan.create',
    targetType: 'clan',
    targetId: String(created?.id ?? newId),
    targetLabel: displayName,
    summary: `手动新增战队 ${displayName}`,
    detail: {
      meta: {
        mode: 'manual',
        slug,
        shard,
        clanTag,
      },
    },
    requestHeaders: c.req.raw.headers,
  });
  return c.json({ ok: true, clan: created });
});

adminRoutes.patch('/clans/:id', async (c) => {
  const clan = await resolveClan(c.env.DB, c.req.param('id'));
  if (!clan) return c.json({ error: '战队不存在' }, 404);

  const body = await c.req
    .json<{
      clanName?: string;
      clanTag?: string;
      slug?: string;
      shard?: string;
      isDefault?: boolean;
      sortOrder?: number;
    }>()
    .catch(() => ({} as Record<string, undefined>));

  let nextSlug = clan.slug;
  if (body.slug !== undefined) {
    const clean = normalizeSlug(body.slug);
    if (clean.length < 2) {
      return c.json({ error: '链接标识（slug）至少需要 2 位英文或数字' }, 400);
    }
    const taken = await c.env.DB.prepare(
      'SELECT id FROM clans WHERE LOWER(slug) = LOWER(?) AND id != ?'
    )
      .bind(clean, clan.id)
      .first<{ id: number }>();
    if (taken) {
      return c.json({ error: `链接标识「${clean}」已被其他战队占用` }, 409);
    }
    nextSlug = clean;
  }

  const nextName =
    body.clanName !== undefined && body.clanName.trim() ? body.clanName.trim() : clan.clan_name;
  const nextTag = body.clanTag !== undefined ? body.clanTag.trim().slice(0, 12) : clan.clan_tag;
  const nextShard =
    body.shard !== undefined ? normalizeShard(body.shard, clan.shard) : clan.shard;
  const nextOrder =
    body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
      ? Math.round(Number(body.sortOrder))
      : clan.sort_order;
  const now = new Date().toISOString();

  if (nextShard !== clan.shard && clan.clan_id) {
    const dup = await findDuplicatePubgClan(c.env.DB, clan.clan_id, nextShard, clan.id);
    if (dup) {
      return c.json({ error: `目标平台已有相同的 Clan ID（${dup.clan_name}）` }, 409);
    }
  }

  const stmts: D1PreparedStatement[] = [];
  if (body.isDefault === true) {
    stmts.push(c.env.DB.prepare('UPDATE clans SET is_default = 0 WHERE id != ?').bind(clan.id));
  }
  stmts.push(
    c.env.DB.prepare(
      `UPDATE clans
       SET slug = ?, clan_name = ?, clan_tag = ?, shard = ?, sort_order = ?,
           is_default = CASE WHEN ? = 1 THEN 1 ELSE is_default END,
           updated_at = ?
       WHERE id = ?`
    ).bind(
      nextSlug,
      nextName,
      nextTag,
      nextShard,
      nextOrder,
      body.isDefault === true ? 1 : 0,
      now,
      clan.id
    )
  );
  await c.env.DB.batch(stmts);

  const clans = await listClansWithCounts(c.env.DB);
  const updated = clans.find((item) => item.id === clan.id);

  const nextIsDefault = body.isDefault === true ? true : Boolean(clan.is_default);
  const changes = diffAuditFields([
    { field: 'clanName', label: '战队名称', before: clan.clan_name, after: nextName },
    { field: 'clanTag', label: '战队标签', before: clan.clan_tag, after: nextTag },
    { field: 'slug', label: '直达链接标识', before: clan.slug, after: nextSlug },
    { field: 'shard', label: '游戏平台', before: clan.shard, after: nextShard },
    { field: 'sortOrder', label: '排序权重', before: clan.sort_order, after: nextOrder },
    { field: 'isDefault', label: '默认首页战队', before: Boolean(clan.is_default), after: nextIsDefault },
  ]);

  const displayName = formatClanDisplay(nextName, nextTag);
  const summary =
    changes.length === 1 && changes[0].field === 'isDefault'
      ? `将战队「${displayName}」设为默认首页战队`
      : changes.length > 0
        ? `更新战队「${displayName}」资料（${changes.map((ch) => ch.label).join('、')}）`
        : `保存战队「${displayName}」资料（无字段变化）`;

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: clan.id,
    clanName: nextName,
    category: 'clan',
    action: 'clan.update',
    targetType: 'clan',
    targetId: String(clan.id),
    targetLabel: displayName,
    summary,
    detail: { changes },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true, clan: updated });
});

adminRoutes.delete('/clans/:id', async (c) => {
  const clan = await resolveClan(c.env.DB, c.req.param('id'));
  if (!clan) return c.json({ error: '战队不存在' }, 404);

  const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM clans').first<{
    cnt: number;
  }>();
  if ((countRow?.cnt ?? 0) <= 1) {
    return c.json({ error: '至少需要保留 1 个战队，无法删除最后一个战队' }, 400);
  }

  const memberCountRow = await c.env.DB.prepare(
    'SELECT COUNT(*) AS cnt FROM members WHERE managed_clan_id = ?'
  )
    .bind(clan.id)
    .first<{ cnt: number }>();
  const trackedMemberCount = Number(memberCountRow?.cnt ?? 0);

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM clan_events WHERE managed_clan_id = ?').bind(clan.id),
    c.env.DB.prepare('DELETE FROM discovered_teammates WHERE managed_clan_id = ?').bind(clan.id),
    c.env.DB.prepare('DELETE FROM sync_runs WHERE managed_clan_id = ?').bind(clan.id),
    c.env.DB.prepare(`DELETE FROM matches WHERE status = 'pending' AND source_clan_id = ?`).bind(
      clan.id
    ),
    c.env.DB.prepare('UPDATE matches SET source_clan_id = NULL WHERE source_clan_id = ?').bind(
      clan.id
    ),
    c.env.DB.prepare('DELETE FROM members WHERE managed_clan_id = ?').bind(clan.id),
    c.env.DB.prepare('DELETE FROM clans WHERE id = ?').bind(clan.id),
  ]);

  // Clean up orphaned player match & season cache rows no longer referenced by any remaining clan
  await c.env.DB.batch([
    c.env.DB.prepare(
      'DELETE FROM member_matches WHERE account_id NOT IN (SELECT DISTINCT account_id FROM members)'
    ),
    c.env.DB.prepare(
      'DELETE FROM match_roster_members WHERE match_id NOT IN (SELECT DISTINCT match_id FROM member_matches)'
    ),
    c.env.DB.prepare(
      'DELETE FROM member_season_stats WHERE account_id NOT IN (SELECT DISTINCT account_id FROM members)'
    ),
  ]);

  if (clan.is_default) {
    const nextDefault = await c.env.DB.prepare(
      'SELECT id FROM clans ORDER BY sort_order ASC, id ASC LIMIT 1'
    ).first<{ id: number }>();
    if (nextDefault) {
      await c.env.DB.prepare('UPDATE clans SET is_default = 1 WHERE id = ?')
        .bind(nextDefault.id)
        .run();
    }
  }

  const fallback = await resolveClan(c.env.DB, null);
  const displayName = formatClanDisplay(clan.clan_name, clan.clan_tag);
  await recordAdminAuditLog(c.env.DB, {
    managedClanId: clan.id,
    clanName: clan.clan_name,
    category: 'clan',
    action: 'clan.delete',
    targetType: 'clan',
    targetId: String(clan.id),
    targetLabel: displayName,
    summary: `删除战队「${displayName}」（含 ${trackedMemberCount} 名监控成员数据）`,
    detail: {
      meta: {
        slug: clan.slug,
        pubgClanId: clan.clan_id,
        shard: clan.shard,
        trackedMemberCount,
        wasDefault: Boolean(clan.is_default),
        fallbackClanSlug: fallback?.slug ?? '',
      },
    },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true, fallbackClanSlug: fallback?.slug ?? '' });
});

// ============================================================
// Per-Clan Operations (scoped by ?clan= or body.managedClanId)
// ============================================================

// Method 1: Auto-detect Clan ID from any in-clan member's PUBG IGN (updates active managed clan)
adminRoutes.post('/clan/detect', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req
    .json<{ playerName?: string; managedClanId?: number }>()
    .catch(() => ({ playerName: '', managedClanId: undefined }));
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan') ?? body.managedClanId);
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const playerName = String(body.playerName ?? '').trim();
  if (!playerName) return c.json({ error: '请输入任意在队成员的 Steam 游戏 ID' }, 400);

  const shard = targetClan.shard || c.env.DEFAULT_SHARD || 'steam';

  try {
    const { players, rateLimit } = await fetchPlayersByNames(apiKey, shard, [playerName]);
    await saveRateLimit(c.env.DB, rateLimit);

    const player = players[0];
    if (!player) {
      return c.json({ error: `在 ${shard} 平台未找到玩家「${playerName}」，请检查大小写` }, 404);
    }
    if (!player.clanId) {
      return c.json({ error: `玩家「${player.name}」目前未加入任何战队（clanId 为空）` }, 400);
    }

    const dup = await findDuplicatePubgClan(c.env.DB, player.clanId, shard, targetClan.id);
    if (dup) {
      return c.json(
        { error: `该 PUBG 战队已被「${dup.clan_name}」绑定，请勿重复绑定同一战队` },
        409
      );
    }

    const { clan, rateLimit: clanRl } = await fetchClanInfo(apiKey, shard, player.clanId);
    await saveRateLimit(c.env.DB, clanRl);

    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE clans
       SET clan_id = ?, clan_name = ?, clan_tag = ?, clan_level = ?, clan_member_count = ?,
           clan_synced_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        clan.clanId,
        clan.clanName,
        clan.clanTag,
        clan.clanLevel,
        clan.clanMemberCount,
        now,
        now,
        targetClan.id
      )
      .run();

    await recalculateMemberClanStatus(c.env.DB, targetClan.id, clan.clanId);

    const changes = diffAuditFields([
      { field: 'clanId', label: 'PUBG Clan ID', before: targetClan.clan_id, after: clan.clanId },
      { field: 'clanName', label: '战队名称', before: targetClan.clan_name, after: clan.clanName },
      { field: 'clanTag', label: '战队标签', before: targetClan.clan_tag, after: clan.clanTag },
    ]);
    const displayName = formatClanDisplay(clan.clanName, clan.clanTag);
    await recordAdminAuditLog(c.env.DB, {
      managedClanId: targetClan.id,
      clanName: clan.clanName,
      category: 'clan',
      action: 'clan.detect',
      targetType: 'clan',
      targetId: String(targetClan.id),
      targetLabel: displayName,
      summary: `通过成员 ${player.name} 自动识别并绑定战队 ${displayName}`,
      detail: {
        changes,
        meta: {
          matchedPlayer: player.name,
          shard,
          clanLevel: clan.clanLevel,
          clanMemberCount: clan.clanMemberCount,
        },
      },
      requestHeaders: c.req.raw.headers,
    });

    return c.json({ ok: true, clan, matchedPlayer: player.name });
  } catch (err) {
    if (err instanceof PubgApiError) {
      await saveRateLimit(c.env.DB, err.rateLimit);
      return c.json({ error: err.message }, err.status === 429 ? 429 : 400);
    }
    return c.json({ error: err instanceof Error ? err.message : '识别失败' }, 500);
  }
});

// Method 2: Bind Clan ID directly (updates active managed clan)
adminRoutes.post('/clan/bind', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req
    .json<{ clanId?: string; managedClanId?: number }>()
    .catch(() => ({ clanId: '', managedClanId: undefined }));
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan') ?? body.managedClanId);
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const clanId = String(body.clanId ?? '').trim();
  if (!clanId) return c.json({ error: '请填写有效的 PUBG Clan ID（如 clan.xxxx）' }, 400);

  const shard = targetClan.shard || c.env.DEFAULT_SHARD || 'steam';

  const dup = await findDuplicatePubgClan(c.env.DB, clanId, shard, targetClan.id);
  if (dup) {
    return c.json(
      { error: `该 PUBG 战队已被「${dup.clan_name}」绑定，请勿重复绑定同一战队` },
      409
    );
  }

  try {
    const { clan, rateLimit } = await fetchClanInfo(apiKey, shard, clanId);
    await saveRateLimit(c.env.DB, rateLimit);

    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE clans
       SET clan_id = ?, clan_name = ?, clan_tag = ?, clan_level = ?, clan_member_count = ?,
           clan_synced_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        clan.clanId,
        clan.clanName,
        clan.clanTag,
        clan.clanLevel,
        clan.clanMemberCount,
        now,
        now,
        targetClan.id
      )
      .run();

    await recalculateMemberClanStatus(c.env.DB, targetClan.id, clan.clanId);

    const changes = diffAuditFields([
      { field: 'clanId', label: 'PUBG Clan ID', before: targetClan.clan_id, after: clan.clanId },
      { field: 'clanName', label: '战队名称', before: targetClan.clan_name, after: clan.clanName },
      { field: 'clanTag', label: '战队标签', before: targetClan.clan_tag, after: clan.clanTag },
    ]);
    const displayName = formatClanDisplay(clan.clanName, clan.clanTag);
    await recordAdminAuditLog(c.env.DB, {
      managedClanId: targetClan.id,
      clanName: clan.clanName,
      category: 'clan',
      action: 'clan.bind',
      targetType: 'clan',
      targetId: String(targetClan.id),
      targetLabel: displayName,
      summary: `手动校验并绑定战队 ${displayName}`,
      detail: {
        changes,
        meta: {
          shard,
          clanLevel: clan.clanLevel,
          clanMemberCount: clan.clanMemberCount,
        },
      },
      requestHeaders: c.req.raw.headers,
    });

    return c.json({ ok: true, clan });
  } catch (err) {
    if (err instanceof PubgApiError) {
      await saveRateLimit(c.env.DB, err.rateLimit);
      return c.json({ error: err.message }, err.status === 429 ? 429 : 400);
    }
    return c.json({ error: err instanceof Error ? err.message : '绑定失败' }, 500);
  }
});

adminRoutes.put('/config', async (c) => {
  const body = await c.req.json<{
    managedClanId?: number;
    activeDaysThreshold?: number;
    warningDaysThreshold?: number;
    criticalDaysThreshold?: number;
    scoreMatchWeight?: number;
    scoreHourWeight?: number;
    scoreSquadBonus?: number;
    showFunBoard?: boolean;
  }>();

  const targetClan = await resolveClan(c.env.DB, c.req.query('clan') ?? body.managedClanId);
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const active = Math.max(1, Math.min(30, Math.round(Number(body.activeDaysThreshold ?? 3))));
  const warning = Math.max(
    active + 1,
    Math.min(60, Math.round(Number(body.warningDaysThreshold ?? 10)))
  );
  const critical = Math.max(
    warning + 1,
    Math.min(180, Math.round(Number(body.criticalDaysThreshold ?? 30)))
  );
  const matchW = Math.max(0, Math.min(50, Number(body.scoreMatchWeight ?? 4)));
  const hourW = Math.max(0, Math.min(50, Number(body.scoreHourWeight ?? 6)));
  const squadW = Math.max(0, Math.min(50, Number(body.scoreSquadBonus ?? 3)));
  const prevShowFunBoard = Boolean(targetClan.show_fun_board ?? 1);
  const showFunBoard =
    typeof body.showFunBoard === 'boolean' ? body.showFunBoard : prevShowFunBoard;

  await c.env.DB.prepare(
    `UPDATE clans
     SET active_days_threshold = ?, warning_days_threshold = ?, critical_days_threshold = ?,
         score_match_weight = ?, score_hour_weight = ?, score_squad_bonus = ?,
         show_fun_board = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(
      active,
      warning,
      critical,
      matchW,
      hourW,
      squadW,
      showFunBoard ? 1 : 0,
      new Date().toISOString(),
      targetClan.id
    )
    .run();

  const changes = diffAuditFields([
    {
      field: 'activeDaysThreshold',
      label: '活跃上限（天）',
      before: targetClan.active_days_threshold,
      after: active,
    },
    {
      field: 'warningDaysThreshold',
      label: '预警上限（天）',
      before: targetClan.warning_days_threshold,
      after: warning,
    },
    {
      field: 'criticalDaysThreshold',
      label: '严重失活阈值（天）',
      before: targetClan.critical_days_threshold,
      after: critical,
    },
    {
      field: 'scoreMatchWeight',
      label: '单局基础分',
      before: targetClan.score_match_weight,
      after: matchW,
    },
    {
      field: 'scoreHourWeight',
      label: '每小时生存分',
      before: targetClan.score_hour_weight,
      after: hourW,
    },
    {
      field: 'scoreSquadBonus',
      label: '同排开黑加成',
      before: targetClan.score_squad_bonus,
      after: squadW,
    },
    {
      field: 'showFunBoard',
      label: '公开摸鱼趣味榜',
      before: prevShowFunBoard,
      after: showFunBoard,
    },
  ]);

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'config',
    action: 'config.update',
    targetType: 'config',
    targetId: String(targetClan.id),
    targetLabel: targetClan.clan_name,
    summary:
      changes.length > 0
        ? `调整「${targetClan.clan_name}」考勤与展示配置（${changes.map((ch) => ch.label).join('、')}）`
        : `保存「${targetClan.clan_name}」考勤与展示配置（无数值变化）`,
    detail: { changes },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true });
});

// Batch import members by PUBG Steam IGN (up to 30 per request = 3 API calls to stay well within 10 RPM;
// frontend chunks larger pastes/files sequentially and resumes cleanly on rate limits)
adminRoutes.post('/members/import', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req.json<{
    managedClanId?: number;
    names?: string[];
    entries?: Array<{ name: string; nickname?: string }>;
    batchIndex?: number;
    totalBatches?: number;
  }>();

  const targetClan = await resolveClan(c.env.DB, c.req.query('clan') ?? body.managedClanId);
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const rawEntries =
    body.entries ??
    (body.names ?? []).map((line) => {
      const parts = line.split(/[,\t，|]/).map((s) => s.trim());
      return { name: parts[0] || '', nickname: parts[1] || '' };
    });

  const uniqueMap = new Map<string, { name: string; nickname: string }>();
  for (const e of rawEntries) {
    const name = e.name.trim();
    if (!name) continue;
    uniqueMap.set(name.toLowerCase(), { name, nickname: (e.nickname || '').trim() });
  }
  const allUnique = Array.from(uniqueMap.values());
  const entries = allUnique.slice(0, 30);
  const overflowSkipped = allUnique.slice(30).map((e) => e.name);
  if (entries.length === 0) {
    return c.json({ error: '请输入至少一个 PUBG 游戏 ID' }, 400);
  }

  const shard = targetClan.shard || c.env.DEFAULT_SHARD || 'steam';
  const boundClan = targetClan.clan_id || '';

  const added: string[] = [];
  const updated: string[] = [];
  const notFound: string[] = [];
  const skipped: string[] = [...overflowSkipped];
  let matchesQueued = 0;
  let rateLimited = false;
  let rateLimitRemaining: number | null = null;
  let rateLimitReset: number | null = null;

  for (let i = 0; i < entries.length; i += 10) {
    const batch = entries.slice(i, i + 10);
    try {
      const { players, rateLimit } = await fetchPlayersByNames(
        apiKey,
        shard,
        batch.map((b) => b.name)
      );
      await saveRateLimit(c.env.DB, rateLimit);
      if (rateLimit.remaining !== null) rateLimitRemaining = rateLimit.remaining;
      if (rateLimit.reset !== null) rateLimitReset = rateLimit.reset;

      const byLowerName = new Map(players.map((p) => [p.name.toLowerCase(), p]));
      const nowIso = new Date().toISOString();

      for (const item of batch) {
        const p = byLowerName.get(item.name.toLowerCase());
        if (!p) {
          notFound.push(item.name);
          continue;
        }
        const clanStatus = boundClan
          ? p.clanId === boundClan
            ? 'in_clan'
            : 'unknown'
          : p.clanId
            ? 'in_clan'
            : 'unknown';
        const clanJoinedAt = clanStatus === 'in_clan' ? nowIso : null;

        const existing = await c.env.DB.prepare(
          `SELECT account_id, clan_id, clan_status, clan_joined_at, clan_rejoin_streak, clan_rejoin_since, first_seen_at, last_synced_at
           FROM members
           WHERE managed_clan_id = ? AND account_id = ?`
        )
          .bind(targetClan.id, p.accountId)
          .first<{
            account_id: string;
            clan_id: string;
            clan_status: string;
            clan_joined_at: string | null;
            clan_rejoin_streak: number;
            clan_rejoin_since: string | null;
            first_seen_at: string;
            last_synced_at: string | null;
          }>();

        if (existing) {
          const transition = evaluateClanMembershipTransition({
            boundClanId: boundClan,
            prevStatus: existing.clan_status,
            prevClanId: existing.clan_id,
            prevRejoinStreak: existing.clan_rejoin_streak,
            prevRejoinSince: existing.clan_rejoin_since,
            hasPrevSync: Boolean(existing.last_synced_at),
            prevLastSyncedAt: existing.last_synced_at,
            firstSeenAt: existing.first_seen_at,
            clanJoinedAt: existing.clan_joined_at,
            observedClanId: p.clanId,
            nowIso,
          });
          await c.env.DB.prepare(
            `UPDATE members
             SET current_name = ?, nickname = CASE WHEN ? != '' THEN ? ELSE nickname END,
                 clan_id = ?, clan_status = ?, clan_joined_at = ?, clan_rejoin_streak = ?, clan_rejoin_since = ?,
                 ban_type = ?, last_synced_at = ?, updated_at = ?
             WHERE managed_clan_id = ? AND account_id = ?`
          )
            .bind(
              p.name,
              item.nickname,
              item.nickname,
              transition.nextClanId,
              transition.nextStatus,
              transition.nextClanJoinedAt,
              transition.nextRejoinStreak,
              transition.nextRejoinSince,
              p.banType,
              nowIso,
              nowIso,
              targetClan.id,
              p.accountId
            )
            .run();
          updated.push(p.name);
        } else {
          await c.env.DB.prepare(
            `INSERT INTO members
              (managed_clan_id, account_id, current_name, previous_names, nickname, role, clan_id, clan_status, clan_joined_at, ban_type,
               last_match_id, first_seen_at, last_synced_at, created_at, updated_at)
             VALUES (?, ?, ?, '[]', ?, 'member', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              targetClan.id,
              p.accountId,
              p.name,
              item.nickname,
              p.clanId,
              clanStatus,
              clanJoinedAt,
              p.banType,
              p.matchIds[0] ?? null,
              nowIso,
              nowIso,
              nowIso,
              nowIso
            )
            .run();
          await backfillLastMatchAt(c.env.DB, targetClan.id, p.accountId);
          added.push(p.name);
        }

        const isNewMember = !existing;
        const toQueue = p.matchIds.slice(0, 30);
        if (toQueue.length > 0) {
          const stmts = toQueue.map((mid, idx) =>
            isNewMember
              ? c.env.DB.prepare(
                  `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
                   VALUES (?, ?, 'pending', ?, ?, ?)
                   ON CONFLICT(match_id) DO UPDATE SET
                     status = 'pending',
                     retry_count = 0,
                     error_message = NULL,
                     priority = MAX(matches.priority, excluded.priority),
                     source_clan_id = excluded.source_clan_id`
                ).bind(mid, shard, idx === 0 ? 100 : idx < 5 ? 60 : 20, nowIso, targetClan.id)
              : c.env.DB.prepare(
                  `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
                   VALUES (?, ?, 'pending', ?, ?, ?)
                   ON CONFLICT(match_id) DO UPDATE SET
                     priority = MAX(matches.priority, excluded.priority),
                     source_clan_id = COALESCE(matches.source_clan_id, excluded.source_clan_id)
                   WHERE matches.status = 'pending'
                     AND (excluded.priority > matches.priority OR matches.source_clan_id IS NULL)`
                ).bind(mid, shard, idx === 0 ? 100 : idx < 5 ? 60 : 20, nowIso, targetClan.id)
          );
          const res = await c.env.DB.batch(stmts);
          for (const r of res) {
            if ((r.meta?.changes ?? 0) > 0) matchesQueued++;
          }
        }
      }
    } catch (err) {
      if (err instanceof PubgApiError && err.status === 429) {
        await saveRateLimit(c.env.DB, err.rateLimit);
        rateLimited = true;
        if (err.rateLimit.remaining !== null) rateLimitRemaining = err.rateLimit.remaining;
        if (err.rateLimit.reset !== null) rateLimitReset = err.rateLimit.reset;
        skipped.unshift(...entries.slice(i).map((rem) => rem.name));
        break;
      }
      return c.json({ error: err instanceof Error ? err.message : '导入失败' }, 500);
    }
  }

  const batchLabel =
    body.batchIndex && body.totalBatches && body.totalBatches > 1
      ? `（第 ${body.batchIndex}/${body.totalBatches} 批）`
      : '';
  const summaryParts = [
    `新增 ${added.length} 人`,
    updated.length > 0 ? `更新 ${updated.length} 人` : '',
    notFound.length > 0 ? `未找到 ${notFound.length} 人` : '',
    matchesQueued > 0 ? `入队 ${matchesQueued} 局` : '',
    rateLimited ? '触发限流' : '',
  ].filter(Boolean);

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'member',
    action: 'member.import',
    status: rateLimited ? 'partial' : 'success',
    targetType: 'member',
    targetId: String(targetClan.id),
    targetLabel: `${entries.length} 名成员`,
    summary: `批量导入成员至「${targetClan.clan_name}」${batchLabel}：${summaryParts.join('、')}`,
    detail: {
      meta: {
        requestedCount: entries.length,
        addedCount: added.length,
        updatedCount: updated.length,
        notFoundCount: notFound.length,
        skippedCount: skipped.length,
        matchesQueued,
        rateLimited,
        added,
        updated,
        notFound,
      },
    },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({
    ok: true,
    added,
    updated,
    notFound,
    skipped,
    matchesQueued,
    rateLimited,
    rateLimitRemaining,
    rateLimitReset,
  });
});

// Update member nickname, role, and private admin-only protection settings
adminRoutes.patch('/members/:accountId', async (c) => {
  const accountId = c.req.param('accountId');
  const body = await c.req.json<{
    managedClanId?: number;
    nickname?: string;
    role?: string;
    isExempt?: boolean;
    exemptReason?: string;
    exemptUntil?: string;
  }>();

  const targetClan = await resolveClan(c.env.DB, c.req.query('clan') ?? body.managedClanId);
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const existing = await c.env.DB.prepare(
    'SELECT * FROM members WHERE managed_clan_id = ? AND account_id = ?'
  )
    .bind(targetClan.id, accountId)
    .first<{
      current_name: string;
      nickname: string;
      role: string;
      is_exempt: number;
      exempt_reason: string;
      exempt_until: string;
    }>();

  if (!existing) return c.json({ error: '成员不存在' }, 404);

  const role =
    body.role && ['leader', 'officer', 'member'].includes(body.role) ? body.role : existing.role;
  const nickname = body.nickname !== undefined ? body.nickname.trim() : existing.nickname;
  const isExempt = body.isExempt !== undefined ? (body.isExempt ? 1 : 0) : existing.is_exempt;
  const exemptReason =
    body.exemptReason !== undefined ? body.exemptReason.trim() : existing.exempt_reason;
  const exemptUntil =
    body.exemptUntil !== undefined ? body.exemptUntil.trim() : existing.exempt_until;

  await c.env.DB.prepare(
    `UPDATE members
     SET nickname = ?, role = ?, is_exempt = ?, exempt_reason = ?, exempt_until = ?, updated_at = ?
     WHERE managed_clan_id = ? AND account_id = ?`
  )
    .bind(
      nickname,
      role,
      isExempt,
      exemptReason,
      exemptUntil,
      new Date().toISOString(),
      targetClan.id,
      accountId
    )
    .run();

  const prevExempt = Boolean(existing.is_exempt);
  const nextExempt = Boolean(isExempt);
  const changes = diffAuditFields([
    { field: 'nickname', label: '群昵称 / 备注', before: existing.nickname, after: nickname },
    {
      field: 'role',
      label: '队内角色',
      before: ROLE_LABELS[existing.role] ?? existing.role,
      after: ROLE_LABELS[role] ?? role,
    },
    { field: 'isExempt', label: '内部免清保护', before: prevExempt, after: nextExempt },
    { field: 'exemptReason', label: '免清保护原因', before: existing.exempt_reason, after: exemptReason },
    { field: 'exemptUntil', label: '保护截止日期', before: existing.exempt_until, after: exemptUntil },
  ]);

  const onlyExemptChanged =
    changes.length > 0 &&
    changes.every((ch) => ['isExempt', 'exemptReason', 'exemptUntil'].includes(ch.field)) &&
    prevExempt !== nextExempt;

  const summary = onlyExemptChanged
    ? nextExempt
      ? `为成员 ${existing.current_name} 开启内部免清保护`
      : `取消成员 ${existing.current_name} 的内部免清保护`
    : changes.length > 0
      ? `更新成员 ${existing.current_name} 配置（${changes.map((ch) => ch.label).join('、')}）`
      : `保存成员 ${existing.current_name} 配置（无字段变化）`;

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'member',
    action: 'member.update',
    targetType: 'member',
    targetId: accountId,
    targetLabel: existing.current_name,
    summary,
    detail: { changes },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true });
});

adminRoutes.delete('/members/:accountId', async (c) => {
  const accountId = c.req.param('accountId');
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const existing = await c.env.DB.prepare(
    'SELECT current_name, nickname, role, is_exempt, clan_status FROM members WHERE managed_clan_id = ? AND account_id = ?'
  )
    .bind(targetClan.id, accountId)
    .first<{
      current_name: string;
      nickname: string;
      role: string;
      is_exempt: number;
      clan_status: string;
    }>();

  await c.env.DB.prepare('DELETE FROM members WHERE managed_clan_id = ? AND account_id = ?')
    .bind(targetClan.id, accountId)
    .run();

  // Only remove shared match/season records if no other managed clan still tracks this player
  const remainingRef = await c.env.DB.prepare(
    'SELECT 1 AS found FROM members WHERE account_id = ? LIMIT 1'
  )
    .bind(accountId)
    .first<{ found: number }>();

  if (!remainingRef) {
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM member_matches WHERE account_id = ?').bind(accountId),
      c.env.DB.prepare('DELETE FROM member_season_stats WHERE account_id = ?').bind(accountId),
    ]);
  }

  if (existing) {
    await recordAdminAuditLog(c.env.DB, {
      managedClanId: targetClan.id,
      clanName: targetClan.clan_name,
      category: 'member',
      action: 'member.delete',
      targetType: 'member',
      targetId: accountId,
      targetLabel: existing.current_name,
      summary: `将成员 ${existing.current_name} 移出「${targetClan.clan_name}」监控名单`,
      detail: {
        meta: {
          nickname: existing.nickname || '',
          role: ROLE_LABELS[existing.role] ?? existing.role,
          wasExempt: Boolean(existing.is_exempt),
          clanStatus: existing.clan_status,
          cleanedSharedRecords: !remainingRef,
        },
      },
      requestHeaders: c.req.raw.headers,
    });
  }

  return c.json({ ok: true });
});

// Batch member operations: remove multiple members or toggle private exemption in one atomic call
adminRoutes.post('/members/batch', async (c) => {
  const body = await c.req
    .json<{
      managedClanId?: number;
      action?: 'delete' | 'set_exempt';
      accountIds?: string[];
      isExempt?: boolean;
      exemptReason?: string;
      exemptUntil?: string;
    }>()
    .catch(() => ({} as Record<string, undefined>));

  const targetClan = await resolveClan(c.env.DB, c.req.query('clan') ?? body.managedClanId);
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const action = body.action;
  if (action !== 'delete' && action !== 'set_exempt') {
    return c.json({ error: '不支持的批量操作类型' }, 400);
  }

  const accountIds = Array.from(
    new Set((body.accountIds ?? []).map((id) => String(id).trim()).filter(Boolean))
  ).slice(0, 200);
  if (accountIds.length === 0) {
    return c.json({ error: '请先选择至少一名成员' }, 400);
  }

  // Query matched rows in 50-item chunks to respect D1 bind-parameter limits
  const matched: Array<{
    account_id: string;
    current_name: string;
    clan_status: string;
    is_exempt: number;
  }> = [];
  for (let i = 0; i < accountIds.length; i += 50) {
    const chunk = accountIds.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await c.env.DB.prepare(
      `SELECT account_id, current_name, clan_status, is_exempt
       FROM members
       WHERE managed_clan_id = ? AND account_id IN (${placeholders})`
    )
      .bind(targetClan.id, ...chunk)
      .all<{
        account_id: string;
        current_name: string;
        clan_status: string;
        is_exempt: number;
      }>();
    matched.push(...(res.results ?? []));
  }

  if (matched.length === 0) {
    return c.json({ ok: true, count: 0, names: [] });
  }

  const matchedIds = matched.map((m) => m.account_id);
  const matchedNames = matched.map((m) => m.current_name);

  if (action === 'delete') {
    const deleteStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < matchedIds.length; i += 50) {
      const chunk = matchedIds.slice(i, i + 50);
      const placeholders = chunk.map(() => '?').join(',');
      deleteStmts.push(
        c.env.DB.prepare(
          `DELETE FROM members WHERE managed_clan_id = ? AND account_id IN (${placeholders})`
        ).bind(targetClan.id, ...chunk)
      );
    }
    await c.env.DB.batch(deleteStmts);

    // Preserve shared match/season records for any player still tracked in another managed clan
    const stillReferenced = new Set<string>();
    for (let i = 0; i < matchedIds.length; i += 50) {
      const chunk = matchedIds.slice(i, i + 50);
      const placeholders = chunk.map(() => '?').join(',');
      const refs = await c.env.DB.prepare(
        `SELECT DISTINCT account_id FROM members WHERE account_id IN (${placeholders})`
      )
        .bind(...chunk)
        .all<{ account_id: string }>();
      for (const r of refs.results ?? []) stillReferenced.add(r.account_id);
    }

    const orphanIds = matchedIds.filter((id) => !stillReferenced.has(id));
    if (orphanIds.length > 0) {
      const cleanupStmts: D1PreparedStatement[] = [];
      for (let i = 0; i < orphanIds.length; i += 50) {
        const chunk = orphanIds.slice(i, i + 50);
        const placeholders = chunk.map(() => '?').join(',');
        cleanupStmts.push(
          c.env.DB.prepare(`DELETE FROM member_matches WHERE account_id IN (${placeholders})`).bind(
            ...chunk
          ),
          c.env.DB.prepare(
            `DELETE FROM member_season_stats WHERE account_id IN (${placeholders})`
          ).bind(...chunk)
        );
      }
      await c.env.DB.batch(cleanupStmts);
    }

    const leftCount = matched.filter((m) => m.clan_status === 'left').length;
    const inClanCount = matched.filter((m) => m.clan_status === 'in_clan').length;
    const exemptCount = matched.filter((m) => Boolean(m.is_exempt)).length;

    await recordAdminAuditLog(c.env.DB, {
      managedClanId: targetClan.id,
      clanName: targetClan.clan_name,
      category: 'member',
      action: 'member.batch_delete',
      targetType: 'member',
      targetId: String(targetClan.id),
      targetLabel: `${matched.length} 名成员`,
      summary: `批量将 ${matched.length} 名成员移出「${targetClan.clan_name}」监控名单${
        leftCount === matched.length ? '（全部为已离队成员）' : ''
      }`,
      detail: {
        meta: {
          deletedCount: matched.length,
          leftCount,
          inClanCount,
          exemptCount,
          cleanedSharedCount: orphanIds.length,
          deletedNames: matchedNames,
        },
      },
      requestHeaders: c.req.raw.headers,
    });

    return c.json({ ok: true, count: matched.length, names: matchedNames });
  }

  // action === 'set_exempt'
  const nextExempt = Boolean(body.isExempt);
  const exemptReason =
    body.exemptReason !== undefined ? String(body.exemptReason).trim() : undefined;
  const exemptUntil =
    body.exemptUntil !== undefined ? String(body.exemptUntil).trim() : undefined;
  const nowIso = new Date().toISOString();

  const updateStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < matchedIds.length; i += 50) {
    const chunk = matchedIds.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    if (nextExempt) {
      updateStmts.push(
        c.env.DB.prepare(
          `UPDATE members
           SET is_exempt = 1,
               exempt_reason = CASE WHEN ? IS NOT NULL THEN ? ELSE exempt_reason END,
               exempt_until = CASE WHEN ? IS NOT NULL THEN ? ELSE exempt_until END,
               updated_at = ?
           WHERE managed_clan_id = ? AND account_id IN (${placeholders})`
        ).bind(
          exemptReason ?? null,
          exemptReason ?? '',
          exemptUntil ?? null,
          exemptUntil ?? '',
          nowIso,
          targetClan.id,
          ...chunk
        )
      );
    } else {
      updateStmts.push(
        c.env.DB.prepare(
          `UPDATE members
           SET is_exempt = 0, exempt_reason = '', exempt_until = '', updated_at = ?
           WHERE managed_clan_id = ? AND account_id IN (${placeholders})`
        ).bind(nowIso, targetClan.id, ...chunk)
      );
    }
  }
  await c.env.DB.batch(updateStmts);

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'member',
    action: 'member.batch_update',
    targetType: 'member',
    targetId: String(targetClan.id),
    targetLabel: `${matched.length} 名成员`,
    summary: nextExempt
      ? `批量为「${targetClan.clan_name}」${matched.length} 名成员开启内部免清保护`
      : `批量取消「${targetClan.clan_name}」${matched.length} 名成员的内部免清保护`,
    detail: {
      meta: {
        updatedCount: matched.length,
        isExempt: nextExempt,
        ...(exemptReason ? { exemptReason } : {}),
        ...(exemptUntil ? { exemptUntil } : {}),
        updatedNames: matchedNames,
      },
    },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true, count: matched.length, names: matchedNames });
});

// Trigger one incremental sync step (supports per-clan or all-clans global mode)
adminRoutes.post('/sync/step', async (c) => {
  const body = await c.req
    .json<{
      forcePlayers?: boolean;
      forceBefore?: string;
      scope?: 'clan' | 'all';
      managedClanId?: number;
      auditLog?: boolean;
    }>()
    .catch(() => ({
      forcePlayers: false,
      forceBefore: undefined,
      scope: undefined,
      managedClanId: undefined,
      auditLog: true,
    }));

  let managedClanId: number | undefined;
  let targetClanName = '';
  if (body.scope !== 'all') {
    const clanKey = c.req.query('clan') ?? body.managedClanId;
    if (clanKey !== undefined && clanKey !== null && String(clanKey).trim() !== '') {
      const targetClan = await resolveClan(c.env.DB, clanKey);
      if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);
      managedClanId = targetClan.id;
      targetClanName = targetClan.clan_name;
    } else if (body.scope === 'clan') {
      const defaultClan = await resolveClan(c.env.DB, null);
      managedClanId = defaultClan?.id;
      targetClanName = defaultClan?.clan_name ?? '';
    }
  }

  const result = await runSyncStep(c.env.DB, c.env, 'manual', {
    managedClanId,
    forcePlayers: Boolean(body.forcePlayers),
    forceBefore: typeof body.forceBefore === 'string' ? body.forceBefore : undefined,
  });

  if (body.auditLog !== false) {
    const scopeLabel = targetClanName || '全站战队';
    const actionLabel = body.forcePlayers ? '强制刷新状态' : '增量同步';
    await recordAdminAuditLog(c.env.DB, {
      managedClanId: managedClanId ?? null,
      clanName: targetClanName,
      category: 'sync',
      action: 'sync.trigger',
      status:
        result.status === 'ok'
          ? 'success'
          : result.status === 'error'
            ? 'failed'
            : 'partial',
      targetType: 'sync',
      targetId: managedClanId !== undefined ? String(managedClanId) : 'all',
      targetLabel: scopeLabel,
      summary: `手动触发${actionLabel}（${scopeLabel}）`,
      detail: {
        meta: {
          scope: managedClanId !== undefined ? 'clan' : 'all',
          forcePlayers: Boolean(body.forcePlayers),
          resultStatus: result.status,
          playersSynced: result.playersSynced,
          matchesQueued: result.matchesQueued,
          matchesFetched: result.matchesFetched,
          eventsCreated: result.eventsCreated,
          pendingMatchesRemaining: result.pendingMatchesRemaining,
          message: result.message,
        },
        ...(result.status === 'error' ? { error: result.message } : {}),
      },
      requestHeaders: c.req.raw.headers,
    });
  }

  return c.json(result);
});

adminRoutes.get('/sync/runs', async (c) => {
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const res = await c.env.DB.prepare(
    `SELECT sr.*, c.clan_name
     FROM sync_runs sr
     LEFT JOIN clans c ON c.id = sr.managed_clan_id
     WHERE sr.managed_clan_id = ?
        OR (
          sr.managed_clan_id IS NULL
          AND EXISTS (
            SELECT 1 FROM json_each(sr.touched_clan_ids) WHERE value = ?
          )
        )
     ORDER BY sr.id DESC
     LIMIT 20`
  )
    .bind(targetClan.id, targetClan.id)
    .all<{
      id: number;
      managed_clan_id: number | null;
      touched_clan_ids: string | null;
      clan_name: string | null;
      trigger_type: string;
      players_synced: number;
      matches_queued: number;
      matches_fetched: number;
      events_created: number;
      rate_limit_remaining: number | null;
      status: string;
      message: string;
      started_at: string;
      finished_at: string;
    }>();

  const runs: SyncRunDTO[] = (res.results ?? []).map((r) => {
    let touchedClanIds: number[] = [];
    if (r.touched_clan_ids) {
      try {
        const parsed = JSON.parse(r.touched_clan_ids);
        if (Array.isArray(parsed)) {
          touchedClanIds = parsed.map((v) => Number(v)).filter((n) => Number.isFinite(n));
        }
      } catch {
        touchedClanIds = [];
      }
    }
    return {
      id: r.id,
      managedClanId: r.managed_clan_id,
      clanName: r.clan_name || undefined,
      touchedClanIds,
      triggerType: r.trigger_type,
      playersSynced: r.players_synced,
      matchesQueued: r.matches_queued,
      matchesFetched: r.matches_fetched,
      eventsCreated: r.events_created,
      rateLimitRemaining: r.rate_limit_remaining,
      status: r.status,
      message: r.message,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    };
  });

  return c.json({ runs });
});

adminRoutes.get('/discovered', async (c) => {
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);
  const boundClan = targetClan.clan_id || '';

  const res = await c.env.DB.prepare(
    `SELECT d.*
     FROM discovered_teammates d
     LEFT JOIN members m
       ON m.account_id = d.account_id AND m.managed_clan_id = d.managed_clan_id
     WHERE d.managed_clan_id = ? AND d.dismissed = 0 AND m.account_id IS NULL
     ORDER BY (CASE WHEN ? != '' AND d.detected_clan_id = ? THEN 0 WHEN d.checked_at IS NULL THEN 1 ELSE 2 END) ASC,
              d.matches_with_clan DESC, d.last_played_at DESC
     LIMIT 50`
  )
    .bind(targetClan.id, boundClan, boundClan)
    .all<{
      account_id: string;
      last_name: string;
      matches_with_clan: number;
      last_played_at: string;
      sample_clan_mates: string;
      detected_clan_id: string;
      checked_at: string | null;
    }>();

  const items: DiscoveredTeammateDTO[] = (res.results ?? []).map((r) => {
    let mates: string[] = [];
    try {
      mates = JSON.parse(r.sample_clan_mates);
    } catch {
      mates = [];
    }
    return {
      accountId: r.account_id,
      lastName: r.last_name,
      matchesWithClan: r.matches_with_clan,
      lastPlayedAt: r.last_played_at,
      sampleClanMates: mates,
      detectedClanId: r.detected_clan_id,
      checkedAt: r.checked_at ?? null,
      inBoundClan: Boolean(boundClan && r.detected_clan_id === boundClan),
    };
  });

  return c.json({ items });
});

// Check up to 10 discovered teammates' live clanId with 1 API call (prioritizing unchecked records first)
adminRoutes.post('/discovered/check', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const shard = targetClan.shard || c.env.DEFAULT_SHARD || 'steam';
  const rows =
    (
      await c.env.DB.prepare(
        `SELECT d.account_id
         FROM discovered_teammates d
         LEFT JOIN members m
           ON m.account_id = d.account_id AND m.managed_clan_id = d.managed_clan_id
         WHERE d.managed_clan_id = ? AND d.dismissed = 0 AND m.account_id IS NULL
         ORDER BY COALESCE(d.checked_at, '') ASC, d.matches_with_clan DESC, d.last_played_at DESC
         LIMIT 10`
      )
        .bind(targetClan.id)
        .all<{ account_id: string }>()
    ).results ?? [];

  if (rows.length === 0) return c.json({ ok: true, checked: 0, inBoundCount: 0, uncheckedRemaining: 0 });

  try {
    const { players, rateLimit } = await fetchPlayersByIds(
      apiKey,
      shard,
      rows.map((r) => r.account_id)
    );
    await saveRateLimit(c.env.DB, rateLimit);

    const nowIso = new Date().toISOString();
    const returnedIds = new Set(players.map((p) => p.accountId));
    const updateStmts: D1PreparedStatement[] = players.map((p) =>
      c.env.DB.prepare(
        `UPDATE discovered_teammates
         SET last_name = ?, detected_clan_id = ?, checked_at = ?
         WHERE managed_clan_id = ? AND account_id = ?`
      ).bind(p.name, p.clanId, nowIso, targetClan.id, p.accountId)
    );
    for (const r of rows) {
      if (!returnedIds.has(r.account_id)) {
        updateStmts.push(
          c.env.DB.prepare(
            `UPDATE discovered_teammates
             SET checked_at = ?
             WHERE managed_clan_id = ? AND account_id = ?`
          ).bind(nowIso, targetClan.id, r.account_id)
        );
      }
    }
    if (updateStmts.length > 0) {
      await c.env.DB.batch(updateStmts);
    }

    const remainingRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM discovered_teammates d
       LEFT JOIN members m
         ON m.account_id = d.account_id AND m.managed_clan_id = d.managed_clan_id
       WHERE d.managed_clan_id = ? AND d.dismissed = 0 AND m.account_id IS NULL AND d.checked_at IS NULL`
    )
      .bind(targetClan.id)
      .first<{ cnt: number }>();
    const uncheckedRemaining = Number(remainingRow?.cnt ?? 0);

    const inBoundCount = targetClan.clan_id
      ? players.filter((p) => p.clanId === targetClan.clan_id).length
      : 0;
    await recordAdminAuditLog(c.env.DB, {
      managedClanId: targetClan.id,
      clanName: targetClan.clan_name,
      category: 'discovered',
      action: 'discovered.check',
      targetType: 'discovered',
      targetId: String(targetClan.id),
      targetLabel: targetClan.clan_name,
      summary: `检测「${targetClan.clan_name}」疑似队友归属（完成 ${players.length} 人${
        inBoundCount > 0 ? `，其中 ${inBoundCount} 人同属本战队` : ''
      }）`,
      detail: {
        meta: {
          requestedCount: rows.length,
          checkedCount: players.length,
          inBoundCount,
          uncheckedRemaining,
        },
      },
      requestHeaders: c.req.raw.headers,
    });
    return c.json({ ok: true, checked: players.length, inBoundCount, uncheckedRemaining });
  } catch (err) {
    if (err instanceof PubgApiError) {
      await saveRateLimit(c.env.DB, err.rateLimit);
      return c.json({ error: err.message }, err.status === 429 ? 429 : 400);
    }
    return c.json({ error: err instanceof Error ? err.message : '检测失败' }, 500);
  }
});

adminRoutes.post('/discovered/:accountId/adopt', async (c) => {
  const accountId = c.req.param('accountId');
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const row = await c.env.DB.prepare(
    'SELECT * FROM discovered_teammates WHERE managed_clan_id = ? AND account_id = ?'
  )
    .bind(targetClan.id, accountId)
    .first<{ account_id: string; last_name: string; detected_clan_id: string }>();

  if (!row) return c.json({ error: '未找到该发现记录' }, 404);

  const boundClan = targetClan.clan_id || '';
  const clanStatus = boundClan
    ? row.detected_clan_id === boundClan
      ? 'in_clan'
      : 'unknown'
    : 'unknown';

  const now = new Date().toISOString();
  const clanJoinedAt = clanStatus === 'in_clan' ? now : null;
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO members
      (managed_clan_id, account_id, current_name, previous_names, nickname, role, clan_id, clan_status, clan_joined_at, ban_type,
       first_seen_at, created_at, updated_at)
     VALUES (?, ?, ?, '[]', '', 'member', ?, ?, ?, 'Innocent', ?, ?, ?)`
  )
    .bind(
      targetClan.id,
      row.account_id,
      row.last_name,
      row.detected_clan_id,
      clanStatus,
      clanJoinedAt,
      now,
      now,
      now
    )
    .run();
  await backfillLastMatchAt(c.env.DB, targetClan.id, row.account_id);

  let sync = undefined;
  try {
    sync = await runSyncStep(c.env.DB, c.env, 'manual', {
      managedClanId: targetClan.id,
      targetAccountIds: [accountId],
      skipClanRefresh: true,
    });
  } catch {
    // Member is already added; any transient API error will be retried automatically on next sync
  }

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'discovered',
    action: 'discovered.adopt',
    targetType: 'member',
    targetId: row.account_id,
    targetLabel: row.last_name,
    summary: `采纳发现队友 ${row.last_name} 加入「${targetClan.clan_name}」监控名单`,
    detail: {
      meta: {
        detectedClanId: row.detected_clan_id || '',
        clanStatus,
        syncStatus: sync?.status ?? null,
        playersSynced: sync?.playersSynced ?? 0,
        matchesFetched: sync?.matchesFetched ?? 0,
      },
    },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true, sync });
});

adminRoutes.post('/discovered/:accountId/dismiss', async (c) => {
  const accountId = c.req.param('accountId');
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const existing = await c.env.DB.prepare(
    'SELECT last_name FROM discovered_teammates WHERE managed_clan_id = ? AND account_id = ?'
  )
    .bind(targetClan.id, accountId)
    .first<{ last_name: string }>();

  await c.env.DB.prepare(
    'UPDATE discovered_teammates SET dismissed = 1 WHERE managed_clan_id = ? AND account_id = ?'
  )
    .bind(targetClan.id, accountId)
    .run();

  const label = existing?.last_name || accountId;
  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'discovered',
    action: 'discovered.dismiss',
    targetType: 'discovered',
    targetId: accountId,
    targetLabel: label,
    summary: `忽略疑似队友 ${label}`,
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true });
});

// Batch adopt in-bound discovered teammates or dismiss confirmed non-clan outsiders
adminRoutes.post('/discovered/batch', async (c) => {
  const body = await c.req
    .json<{
      action?: 'adopt' | 'dismiss';
      mode?: 'selected' | 'in_bound' | 'outsiders';
      accountIds?: string[];
    }>()
    .catch(() => ({} as Record<string, undefined>));

  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const action = body.action;
  if (action !== 'adopt' && action !== 'dismiss') {
    return c.json({ error: '不支持的批量发现操作' }, 400);
  }

  const boundClan = targetClan.clan_id || '';
  let targets: Array<{ account_id: string; last_name: string; detected_clan_id: string }> = [];

  if (body.mode === 'in_bound' && action === 'adopt') {
    if (!boundClan) {
      return c.json({ error: '请先绑定官方 Clan ID 后再一键采纳本队成员' }, 400);
    }
    const res = await c.env.DB.prepare(
      `SELECT d.account_id, d.last_name, d.detected_clan_id
       FROM discovered_teammates d
       LEFT JOIN members m
         ON m.account_id = d.account_id AND m.managed_clan_id = d.managed_clan_id
       WHERE d.managed_clan_id = ? AND d.dismissed = 0 AND m.account_id IS NULL
         AND d.detected_clan_id = ?
       ORDER BY d.matches_with_clan DESC
       LIMIT 30`
    )
      .bind(targetClan.id, boundClan)
      .all<{ account_id: string; last_name: string; detected_clan_id: string }>();
    targets = res.results ?? [];
  } else if (body.mode === 'outsiders' && action === 'dismiss') {
    const res = await c.env.DB.prepare(
      `SELECT d.account_id, d.last_name, d.detected_clan_id
       FROM discovered_teammates d
       LEFT JOIN members m
         ON m.account_id = d.account_id AND m.managed_clan_id = d.managed_clan_id
       WHERE d.managed_clan_id = ? AND d.dismissed = 0 AND m.account_id IS NULL
         AND d.checked_at IS NOT NULL
         AND (? = '' OR d.detected_clan_id != ?)
       ORDER BY d.matches_with_clan DESC
       LIMIT 100`
    )
      .bind(targetClan.id, boundClan, boundClan)
      .all<{ account_id: string; last_name: string; detected_clan_id: string }>();
    targets = res.results ?? [];
  } else {
    const ids = Array.from(
      new Set((body.accountIds ?? []).map((id) => String(id).trim()).filter(Boolean))
    ).slice(0, 100);
    if (ids.length === 0) return c.json({ error: '请选择至少一名发现队友' }, 400);
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const placeholders = chunk.map(() => '?').join(',');
      const res = await c.env.DB.prepare(
        `SELECT d.account_id, d.last_name, d.detected_clan_id
         FROM discovered_teammates d
         LEFT JOIN members m
           ON m.account_id = d.account_id AND m.managed_clan_id = d.managed_clan_id
         WHERE d.managed_clan_id = ? AND d.dismissed = 0 AND m.account_id IS NULL
           AND d.account_id IN (${placeholders})`
      )
        .bind(targetClan.id, ...chunk)
        .all<{ account_id: string; last_name: string; detected_clan_id: string }>();
      targets.push(...(res.results ?? []));
    }
  }

  if (targets.length === 0) {
    return c.json({ ok: true, count: 0, names: [] });
  }

  const names = targets.map((t) => t.last_name);

  if (action === 'dismiss') {
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < targets.length; i += 50) {
      const chunk = targets.slice(i, i + 50).map((t) => t.account_id);
      const placeholders = chunk.map(() => '?').join(',');
      stmts.push(
        c.env.DB.prepare(
          `UPDATE discovered_teammates SET dismissed = 1
           WHERE managed_clan_id = ? AND account_id IN (${placeholders})`
        ).bind(targetClan.id, ...chunk)
      );
    }
    await c.env.DB.batch(stmts);

    await recordAdminAuditLog(c.env.DB, {
      managedClanId: targetClan.id,
      clanName: targetClan.clan_name,
      category: 'discovered',
      action: 'discovered.batch_dismiss',
      targetType: 'discovered',
      targetId: String(targetClan.id),
      targetLabel: `${targets.length} 名疑似队友`,
      summary: `批量忽略「${targetClan.clan_name}」${targets.length} 名非本队路人`,
      detail: {
        meta: {
          dismissedCount: targets.length,
          dismissedNames: names,
        },
      },
      requestHeaders: c.req.raw.headers,
    });

    return c.json({ ok: true, count: targets.length, names });
  }

  // action === 'adopt'
  const nowIso = new Date().toISOString();
  await c.env.DB.batch(
    targets.map((row) => {
      const clanStatus = boundClan
        ? row.detected_clan_id === boundClan
          ? 'in_clan'
          : 'unknown'
        : 'unknown';
      const clanJoinedAt = clanStatus === 'in_clan' ? nowIso : null;
      return c.env.DB.prepare(
        `INSERT OR IGNORE INTO members
          (managed_clan_id, account_id, current_name, previous_names, nickname, role, clan_id, clan_status, clan_joined_at, ban_type,
           first_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, '[]', '', 'member', ?, ?, ?, 'Innocent', ?, ?, ?)`
      ).bind(
        targetClan.id,
        row.account_id,
        row.last_name,
        row.detected_clan_id,
        clanStatus,
        clanJoinedAt,
        nowIso,
        nowIso,
        nowIso
      );
    })
  );

  for (const row of targets) {
    await backfillLastMatchAt(c.env.DB, targetClan.id, row.account_id);
  }

  let sync = undefined;
  try {
    sync = await runSyncStep(c.env.DB, c.env, 'manual', {
      managedClanId: targetClan.id,
      targetAccountIds: targets.slice(0, 10).map((t) => t.account_id),
      skipClanRefresh: true,
    });
  } catch {
    // Members are already added; cron will hydrate remaining records
  }

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: targetClan.id,
    clanName: targetClan.clan_name,
    category: 'discovered',
    action: 'discovered.batch_adopt',
    targetType: 'discovered',
    targetId: String(targetClan.id),
    targetLabel: `${targets.length} 名成员`,
    summary: `批量采纳 ${targets.length} 名发现队友加入「${targetClan.clan_name}」监控名单`,
    detail: {
      meta: {
        adoptedCount: targets.length,
        adoptedNames: names,
        syncStatus: sync?.status ?? null,
        playersSynced: sync?.playersSynced ?? 0,
        matchesFetched: sync?.matchesFetched ?? 0,
      },
    },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true, count: targets.length, names, sync });
});

// ============================================================
// Admin Audit Logs (Read-only Query & CSV/JSON Export)
// ============================================================

adminRoutes.get('/audit-logs', async (c) => {
  const scope = c.req.query('scope') === 'clan' ? 'clan' : 'all';
  let managedClanId: number | undefined;
  if (scope === 'clan') {
    const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
    if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);
    managedClanId = targetClan.id;
  }

  const category = parseAuditCategory(c.req.query('category'));
  const status = parseAuditStatus(c.req.query('status'));
  const q = c.req.query('q') ?? '';
  const limit = Number(c.req.query('limit') ?? 20);
  const offset = Number(c.req.query('offset') ?? 0);

  const payload = await queryAdminAuditLogs(c.env.DB, {
    managedClanId,
    category,
    status,
    q,
    limit,
    offset,
  });
  return c.json(payload);
});

adminRoutes.get('/audit-logs/export', async (c) => {
  const scope = c.req.query('scope') === 'clan' ? 'clan' : 'all';
  let managedClanId: number | undefined;
  let scopeSlug = 'all';
  if (scope === 'clan') {
    const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
    if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);
    managedClanId = targetClan.id;
    scopeSlug = targetClan.slug || `clan-${targetClan.id}`;
  }

  const category = parseAuditCategory(c.req.query('category'));
  const status = parseAuditStatus(c.req.query('status'));
  const q = c.req.query('q') ?? '';
  const format = c.req.query('format') === 'json' ? 'json' : 'csv';

  const { items, total } = await exportAdminAuditLogs(c.env.DB, {
    managedClanId,
    category,
    status,
    q,
    maxRows: 2000,
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const safeSlug = scopeSlug.replace(/[^a-z0-9-_]/gi, '') || 'all';
  const filename = `admin-audit-logs-${safeSlug}-${dateTag}.${format}`;

  if (format === 'json') {
    const jsonBody = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        filters: { scope, managedClanId: managedClanId ?? null, category, status, q: q.trim() },
        total,
        exportedCount: items.length,
        items,
      },
      null,
      2
    );
    return new Response(jsonBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const csvBody = formatAuditLogsCsv(items);
  return new Response(csvBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
});

// ============================================================
// Global Tactical Map Markers Sync & Configuration
// ============================================================

adminRoutes.get('/tactical-maps/markers/status', async (c) => {
  const state = await getAdminTacticalMapSyncStatus(c.env.DB);
  return c.json(state);
});

adminRoutes.put('/tactical-maps/markers/config', async (c) => {
  const body = await c.req
    .json<{
      autoSyncEnabled?: boolean;
      syncIntervalHours?: number;
      customSourceUrl?: string;
    }>()
    .catch(() => ({} as Record<string, undefined>));

  try {
    const { before, after } = await updateTacticalMapSyncConfig(c.env.DB, body);
    const changes = diffAuditFields([
      {
        field: 'autoSyncEnabled',
        label: '定时自动同步',
        before: before.autoSyncEnabled,
        after: after.autoSyncEnabled,
      },
      {
        field: 'syncIntervalHours',
        label: '同步间隔（小时）',
        before: before.syncIntervalHours,
        after: after.syncIntervalHours,
      },
      {
        field: 'customSourceUrl',
        label: '自定义数据源地址',
        before: before.customSourceUrl || '默认 MIT 社区源',
        after: after.customSourceUrl || '默认 MIT 社区源',
      },
    ]);

    await recordAdminAuditLog(c.env.DB, {
      managedClanId: null,
      clanName: '全站',
      category: 'config',
      action: 'markers.config',
      targetType: 'tactical_maps',
      targetId: 'global',
      targetLabel: '战术地图点位',
      summary:
        changes.length > 0
          ? `更新战术地图点位同步设置（${changes.map((ch) => ch.label).join('、')}）`
          : '保存战术地图点位同步设置（无变化）',
      detail: { changes },
      requestHeaders: c.req.raw.headers,
    });

    return c.json({ ok: true, state: after });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '保存点位同步设置失败' }, 400);
  }
});

adminRoutes.post('/tactical-maps/markers/sync', async (c) => {
  const result = await syncTacticalMapMarkers(c.env.DB, {
    trigger: 'manual',
    force: true,
  });

  await recordAdminAuditLog(c.env.DB, {
    managedClanId: null,
    clanName: '全站',
    category: 'sync',
    action: 'markers.sync',
    status: result.ok ? 'success' : 'failed',
    targetType: 'tactical_maps',
    targetId: 'global',
    targetLabel: '战术地图点位',
    summary: result.message,
    detail: {
      meta: {
        status: result.status,
        changed: result.changed,
        markerCount: result.markerCount,
        sourceMode: result.state.sourceMode,
        sourceSummary: result.state.sourceSummary,
      },
      ...(result.ok ? {} : { error: result.message }),
    },
    requestHeaders: c.req.raw.headers,
  });

  return c.json(result, result.ok ? 200 : 502);
});

adminRoutes.post('/tactical-maps/markers/reset', async (c) => {
  const state = await resetTacticalMapMarkersCache(c.env.DB);
  await recordAdminAuditLog(c.env.DB, {
    managedClanId: null,
    clanName: '全站',
    category: 'sync',
    action: 'markers.sync',
    status: 'success',
    targetType: 'tactical_maps',
    targetId: 'global',
    targetLabel: '战术地图点位',
    summary: `已重置战术地图点位缓存，恢复为内置静态点位包（${state.markerCount} 个）`,
    detail: { meta: { resetToBuiltin: true, markerCount: state.markerCount } },
    requestHeaders: c.req.raw.headers,
  });
  return c.json({ ok: true, state });
});
