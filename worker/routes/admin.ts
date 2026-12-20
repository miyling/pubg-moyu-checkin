import { Hono } from 'hono';
import type { DiscoveredTeammateDTO, SyncRunDTO } from '../../shared/types';
import type { WorkerEnv } from '../env';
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
import { runSyncStep, saveRateLimit } from '../lib/sync';
import type { AppVars } from './auth';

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
       END
       WHERE managed_clan_id = ?`
    )
    .bind(boundClanId, managedClanId)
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
             clan_id, clan_status, ban_type, last_match_id, first_seen_at, last_synced_at, created_at, updated_at)
           VALUES (?, ?, ?, '[]', '', 'member', ?, 'in_clan', ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            newId,
            player.accountId,
            player.name,
            player.clanId,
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

  await c.env.DB.prepare(
    `UPDATE clans
     SET active_days_threshold = ?, warning_days_threshold = ?, critical_days_threshold = ?,
         score_match_weight = ?, score_hour_weight = ?, score_squad_bonus = ?, updated_at = ?
     WHERE id = ?`
  )
    .bind(active, warning, critical, matchW, hourW, squadW, new Date().toISOString(), targetClan.id)
    .run();

  return c.json({ ok: true });
});

// Batch import members by PUBG Steam IGN (up to 30 per request = 3 API calls to stay well within 10 RPM)
adminRoutes.post('/members/import', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req.json<{
    managedClanId?: number;
    names?: string[];
    entries?: Array<{ name: string; nickname?: string }>;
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
  const entries = Array.from(uniqueMap.values()).slice(0, 30);
  if (entries.length === 0) {
    return c.json({ error: '请输入至少一个 PUBG 游戏 ID' }, 400);
  }

  const shard = targetClan.shard || c.env.DEFAULT_SHARD || 'steam';
  const boundClan = targetClan.clan_id || '';

  const added: string[] = [];
  const updated: string[] = [];
  const notFound: string[] = [];
  let matchesQueued = 0;
  let rateLimited = false;

  for (let i = 0; i < entries.length; i += 10) {
    const batch = entries.slice(i, i + 10);
    try {
      const { players, rateLimit } = await fetchPlayersByNames(
        apiKey,
        shard,
        batch.map((b) => b.name)
      );
      await saveRateLimit(c.env.DB, rateLimit);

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
            : 'left'
          : p.clanId
            ? 'in_clan'
            : 'unknown';

        const existing = await c.env.DB.prepare(
          'SELECT account_id FROM members WHERE managed_clan_id = ? AND account_id = ?'
        )
          .bind(targetClan.id, p.accountId)
          .first<{ account_id: string }>();

        if (existing) {
          await c.env.DB.prepare(
            `UPDATE members
             SET current_name = ?, nickname = CASE WHEN ? != '' THEN ? ELSE nickname END,
                 clan_id = ?, clan_status = ?, ban_type = ?, last_synced_at = ?, updated_at = ?
             WHERE managed_clan_id = ? AND account_id = ?`
          )
            .bind(
              p.name,
              item.nickname,
              item.nickname,
              p.clanId,
              clanStatus,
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
              (managed_clan_id, account_id, current_name, previous_names, nickname, role, clan_id, clan_status, ban_type,
               last_match_id, first_seen_at, last_synced_at, created_at, updated_at)
             VALUES (?, ?, ?, '[]', ?, 'member', ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              targetClan.id,
              p.accountId,
              p.name,
              item.nickname,
              p.clanId,
              clanStatus,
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
                     priority = MAX(matches.priority, excluded.priority),
                     source_clan_id = excluded.source_clan_id`
                ).bind(mid, shard, idx === 0 ? 100 : idx < 5 ? 60 : 20, nowIso, targetClan.id)
              : c.env.DB.prepare(
                  `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
                   VALUES (?, ?, 'pending', ?, ?, ?)
                   ON CONFLICT(match_id) DO UPDATE SET
                     priority = MAX(matches.priority, excluded.priority),
                     source_clan_id = COALESCE(matches.source_clan_id, excluded.source_clan_id)`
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
        break;
      }
      return c.json({ error: err instanceof Error ? err.message : '导入失败' }, 500);
    }
  }

  return c.json({ ok: true, added, updated, notFound, matchesQueued, rateLimited });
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

  return c.json({ ok: true });
});

adminRoutes.delete('/members/:accountId', async (c) => {
  const accountId = c.req.param('accountId');
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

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

  return c.json({ ok: true });
});

// Trigger one incremental sync step (supports per-clan or all-clans global mode)
adminRoutes.post('/sync/step', async (c) => {
  const body = await c.req
    .json<{ forcePlayers?: boolean; scope?: 'clan' | 'all'; managedClanId?: number }>()
    .catch(() => ({ forcePlayers: false, scope: undefined, managedClanId: undefined }));

  let managedClanId: number | undefined;
  if (body.scope !== 'all') {
    const clanKey = c.req.query('clan') ?? body.managedClanId;
    if (clanKey !== undefined && clanKey !== null && String(clanKey).trim() !== '') {
      const targetClan = await resolveClan(c.env.DB, clanKey);
      if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);
      managedClanId = targetClan.id;
    } else if (body.scope === 'clan') {
      const defaultClan = await resolveClan(c.env.DB, null);
      managedClanId = defaultClan?.id;
    }
  }

  const result = await runSyncStep(c.env.DB, c.env, 'manual', {
    managedClanId,
    forcePlayers: Boolean(body.forcePlayers),
  });
  return c.json(result);
});

adminRoutes.get('/sync/runs', async (c) => {
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  const res = await c.env.DB.prepare(
    `SELECT sr.*, c.clan_name
     FROM sync_runs sr
     LEFT JOIN clans c ON c.id = sr.managed_clan_id
     WHERE sr.managed_clan_id = ? OR sr.managed_clan_id IS NULL
     ORDER BY sr.id DESC
     LIMIT 20`
  )
    .bind(targetClan.id)
    .all<{
      id: number;
      managed_clan_id: number | null;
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

  const runs: SyncRunDTO[] = (res.results ?? []).map((r) => ({
    id: r.id,
    managedClanId: r.managed_clan_id,
    clanName: r.clan_name || undefined,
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
  }));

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
     ORDER BY (CASE WHEN ? != '' AND d.detected_clan_id = ? THEN 1 ELSE 0 END) DESC,
              d.matches_with_clan DESC, d.last_played_at DESC
     LIMIT 20`
  )
    .bind(targetClan.id, boundClan, boundClan)
    .all<{
      account_id: string;
      last_name: string;
      matches_with_clan: number;
      last_played_at: string;
      sample_clan_mates: string;
      detected_clan_id: string;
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
      inBoundClan: Boolean(boundClan && r.detected_clan_id === boundClan),
    };
  });

  return c.json({ items });
});

// Check up to 10 discovered teammates' live clanId with 1 API call (scoped to active clan)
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
         ORDER BY d.matches_with_clan DESC
         LIMIT 10`
      )
        .bind(targetClan.id)
        .all<{ account_id: string }>()
    ).results ?? [];

  if (rows.length === 0) return c.json({ ok: true, checked: 0 });

  try {
    const { players, rateLimit } = await fetchPlayersByIds(
      apiKey,
      shard,
      rows.map((r) => r.account_id)
    );
    await saveRateLimit(c.env.DB, rateLimit);

    if (players.length > 0) {
      await c.env.DB.batch(
        players.map((p) =>
          c.env.DB.prepare(
            `UPDATE discovered_teammates
             SET last_name = ?, detected_clan_id = ?
             WHERE managed_clan_id = ? AND account_id = ?`
          ).bind(p.name, p.clanId, targetClan.id, p.accountId)
        )
      );
    }
    return c.json({ ok: true, checked: players.length });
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
      : row.detected_clan_id
        ? 'left'
        : 'unknown'
    : 'unknown';

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO members
      (managed_clan_id, account_id, current_name, previous_names, nickname, role, clan_id, clan_status, ban_type,
       first_seen_at, created_at, updated_at)
     VALUES (?, ?, ?, '[]', '', 'member', ?, ?, 'Innocent', ?, ?, ?)`
  )
    .bind(targetClan.id, row.account_id, row.last_name, row.detected_clan_id, clanStatus, now, now, now)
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

  return c.json({ ok: true, sync });
});

adminRoutes.post('/discovered/:accountId/dismiss', async (c) => {
  const accountId = c.req.param('accountId');
  const targetClan = await resolveClan(c.env.DB, c.req.query('clan'));
  if (!targetClan) return c.json({ error: '未找到指定战队' }, 404);

  await c.env.DB.prepare(
    'UPDATE discovered_teammates SET dismissed = 1 WHERE managed_clan_id = ? AND account_id = ?'
  )
    .bind(targetClan.id, accountId)
    .run();
  return c.json({ ok: true });
});
