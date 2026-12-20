import { Hono } from 'hono';
import type { DiscoveredTeammateDTO, SyncRunDTO } from '../../shared/types';
import type { WorkerEnv } from '../env';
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

async function getShard(db: D1Database, env: WorkerEnv): Promise<string> {
  const row = await db.prepare('SELECT shard FROM clan_config WHERE id = 1').first<{ shard: string }>();
  return row?.shard || env.DEFAULT_SHARD || 'steam';
}

async function recalculateMemberClanStatus(db: D1Database, boundClanId: string): Promise<void> {
  if (!boundClanId) return;
  await db
    .prepare(
      `UPDATE members
       SET clan_status = CASE
         WHEN clan_id = ? THEN 'in_clan'
         WHEN last_synced_at IS NOT NULL THEN 'left'
         ELSE 'unknown'
       END`
    )
    .bind(boundClanId)
    .run();
}

// Method 1: Auto-detect Clan ID from any in-clan member's PUBG IGN
adminRoutes.post('/clan/detect', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req.json<{ playerName?: string }>().catch(() => ({ playerName: '' }));
  const playerName = String(body.playerName ?? '').trim();
  if (!playerName) return c.json({ error: '请输入任意在队成员的 Steam 游戏 ID' }, 400);

  const shard = await getShard(c.env.DB, c.env);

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

    const { clan, rateLimit: clanRl } = await fetchClanInfo(apiKey, shard, player.clanId);
    await saveRateLimit(c.env.DB, clanRl);

    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE clan_config
       SET clan_id = ?, clan_name = ?, clan_tag = ?, clan_level = ?, clan_member_count = ?,
           clan_synced_at = ?, updated_at = ?
       WHERE id = 1`
    )
      .bind(clan.clanId, clan.clanName, clan.clanTag, clan.clanLevel, clan.clanMemberCount, now, now)
      .run();

    await recalculateMemberClanStatus(c.env.DB, clan.clanId);

    return c.json({ ok: true, clan, matchedPlayer: player.name });
  } catch (err) {
    if (err instanceof PubgApiError) {
      await saveRateLimit(c.env.DB, err.rateLimit);
      return c.json({ error: err.message }, err.status === 429 ? 429 : 400);
    }
    return c.json({ error: err instanceof Error ? err.message : '识别失败' }, 500);
  }
});

// Method 2: Bind Clan ID directly
adminRoutes.post('/clan/bind', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req.json<{ clanId?: string }>().catch(() => ({ clanId: '' }));
  const clanId = String(body.clanId ?? '').trim();
  if (!clanId) return c.json({ error: '请填写有效的 PUBG Clan ID（如 clan.xxxx）' }, 400);

  const shard = await getShard(c.env.DB, c.env);
  try {
    const { clan, rateLimit } = await fetchClanInfo(apiKey, shard, clanId);
    await saveRateLimit(c.env.DB, rateLimit);

    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE clan_config
       SET clan_id = ?, clan_name = ?, clan_tag = ?, clan_level = ?, clan_member_count = ?,
           clan_synced_at = ?, updated_at = ?
       WHERE id = 1`
    )
      .bind(clan.clanId, clan.clanName, clan.clanTag, clan.clanLevel, clan.clanMemberCount, now, now)
      .run();

    await recalculateMemberClanStatus(c.env.DB, clan.clanId);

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
    activeDaysThreshold?: number;
    warningDaysThreshold?: number;
    criticalDaysThreshold?: number;
    scoreMatchWeight?: number;
    scoreHourWeight?: number;
    scoreSquadBonus?: number;
  }>();

  const active = Math.max(1, Math.min(30, Math.round(Number(body.activeDaysThreshold ?? 3))));
  const warning = Math.max(active + 1, Math.min(60, Math.round(Number(body.warningDaysThreshold ?? 10))));
  const critical = Math.max(warning + 1, Math.min(180, Math.round(Number(body.criticalDaysThreshold ?? 30))));
  const matchW = Math.max(0, Math.min(50, Number(body.scoreMatchWeight ?? 4)));
  const hourW = Math.max(0, Math.min(50, Number(body.scoreHourWeight ?? 6)));
  const squadW = Math.max(0, Math.min(50, Number(body.scoreSquadBonus ?? 3)));

  await c.env.DB.prepare(
    `UPDATE clan_config
     SET active_days_threshold = ?, warning_days_threshold = ?, critical_days_threshold = ?,
         score_match_weight = ?, score_hour_weight = ?, score_squad_bonus = ?, updated_at = ?
     WHERE id = 1`
  )
    .bind(active, warning, critical, matchW, hourW, squadW, new Date().toISOString())
    .run();

  return c.json({ ok: true });
});

// Batch import members by PUBG Steam IGN (up to 30 per request = 3 API calls to stay well within 10 RPM)
adminRoutes.post('/members/import', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const body = await c.req.json<{ names?: string[]; entries?: Array<{ name: string; nickname?: string }> }>();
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

  const cfg = await c.env.DB.prepare('SELECT clan_id, shard FROM clan_config WHERE id = 1').first<{
    clan_id: string;
    shard: string;
  }>();
  const shard = cfg?.shard || c.env.DEFAULT_SHARD || 'steam';
  const boundClan = cfg?.clan_id || '';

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

        const existing = await c.env.DB.prepare('SELECT account_id FROM members WHERE account_id = ?')
          .bind(p.accountId)
          .first<{ account_id: string }>();

        if (existing) {
          await c.env.DB.prepare(
            `UPDATE members
             SET current_name = ?, nickname = CASE WHEN ? != '' THEN ? ELSE nickname END,
                 clan_id = ?, clan_status = ?, ban_type = ?, last_synced_at = ?, updated_at = ?
             WHERE account_id = ?`
          )
            .bind(p.name, item.nickname, item.nickname, p.clanId, clanStatus, p.banType, nowIso, nowIso, p.accountId)
            .run();
          updated.push(p.name);
        } else {
          await c.env.DB.prepare(
            `INSERT INTO members
              (account_id, current_name, previous_names, nickname, role, clan_id, clan_status, ban_type,
               last_match_id, first_seen_at, last_synced_at, created_at, updated_at)
             VALUES (?, ?, '[]', ?, 'member', ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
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
          added.push(p.name);
        }

        const isNewMember = !existing;
        const toQueue = p.matchIds.slice(0, 30);
        if (toQueue.length > 0) {
          const stmts = toQueue.map((mid, idx) =>
            isNewMember
              ? c.env.DB.prepare(
                  `INSERT INTO matches (match_id, shard, status, priority, discovered_at)
                   VALUES (?, ?, 'pending', ?, ?)
                   ON CONFLICT(match_id) DO UPDATE SET
                     status = 'pending',
                     priority = MAX(matches.priority, excluded.priority)`
                ).bind(mid, shard, idx === 0 ? 100 : idx < 5 ? 60 : 20, nowIso)
              : c.env.DB.prepare(
                  `INSERT INTO matches (match_id, shard, status, priority, discovered_at)
                   VALUES (?, ?, 'pending', ?, ?)
                   ON CONFLICT(match_id) DO UPDATE SET priority = MAX(matches.priority, excluded.priority)`
                ).bind(mid, shard, idx === 0 ? 100 : idx < 5 ? 60 : 20, nowIso)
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
    nickname?: string;
    role?: string;
    isExempt?: boolean;
    exemptReason?: string;
    exemptUntil?: string;
  }>();

  const existing = await c.env.DB.prepare('SELECT * FROM members WHERE account_id = ?')
    .bind(accountId)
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
     WHERE account_id = ?`
  )
    .bind(nickname, role, isExempt, exemptReason, exemptUntil, new Date().toISOString(), accountId)
    .run();

  return c.json({ ok: true });
});

adminRoutes.delete('/members/:accountId', async (c) => {
  const accountId = c.req.param('accountId');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM member_matches WHERE account_id = ?').bind(accountId),
    c.env.DB.prepare('DELETE FROM member_season_stats WHERE account_id = ?').bind(accountId),
    c.env.DB.prepare('DELETE FROM members WHERE account_id = ?').bind(accountId),
  ]);
  return c.json({ ok: true });
});

// Trigger one incremental sync step (visual progress loop on frontend)
adminRoutes.post('/sync/step', async (c) => {
  const body = await c.req
    .json<{ forcePlayers?: boolean }>()
    .catch(() => ({ forcePlayers: false }));
  const result = await runSyncStep(c.env.DB, c.env, 'manual', {
    forcePlayers: Boolean(body.forcePlayers),
  });
  return c.json(result);
});

adminRoutes.get('/sync/runs', async (c) => {
  const res = await c.env.DB.prepare('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 20').all<{
    id: number;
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
  const cfg = await c.env.DB.prepare('SELECT clan_id FROM clan_config WHERE id = 1').first<{
    clan_id: string;
  }>();
  const boundClan = cfg?.clan_id || '';

  const res = await c.env.DB.prepare(
    `SELECT d.*
     FROM discovered_teammates d
     LEFT JOIN members m ON m.account_id = d.account_id
     WHERE d.dismissed = 0 AND m.account_id IS NULL
     ORDER BY (CASE WHEN ? != '' AND d.detected_clan_id = ? THEN 1 ELSE 0 END) DESC,
              d.matches_with_clan DESC, d.last_played_at DESC
     LIMIT 20`
  )
    .bind(boundClan, boundClan)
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

// Check up to 10 discovered teammates' live clanId with 1 API call
adminRoutes.post('/discovered/check', async (c) => {
  const apiKey = c.env.PUBG_API_KEY?.trim();
  if (!apiKey) return c.json({ error: '未配置 PUBG_API_KEY Secret' }, 503);

  const shard = await getShard(c.env.DB, c.env);
  const rows = (
    await c.env.DB.prepare(
      `SELECT d.account_id
       FROM discovered_teammates d
       LEFT JOIN members m ON m.account_id = d.account_id
       WHERE d.dismissed = 0 AND m.account_id IS NULL
       ORDER BY d.matches_with_clan DESC
       LIMIT 10`
    ).all<{ account_id: string }>()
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
            `UPDATE discovered_teammates SET last_name = ?, detected_clan_id = ? WHERE account_id = ?`
          ).bind(p.name, p.clanId, p.accountId)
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
  const row = await c.env.DB.prepare('SELECT * FROM discovered_teammates WHERE account_id = ?')
    .bind(accountId)
    .first<{ account_id: string; last_name: string; detected_clan_id: string }>();

  if (!row) return c.json({ error: '未找到该发现记录' }, 404);

  const cfg = await c.env.DB.prepare('SELECT clan_id FROM clan_config WHERE id = 1').first<{
    clan_id: string;
  }>();
  const boundClan = cfg?.clan_id || '';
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
      (account_id, current_name, previous_names, nickname, role, clan_id, clan_status, ban_type,
       first_seen_at, created_at, updated_at)
     VALUES (?, ?, '[]', '', 'member', ?, ?, 'Innocent', ?, ?, ?)`
  )
    .bind(row.account_id, row.last_name, row.detected_clan_id, clanStatus, now, now, now)
    .run();

  // Immediately run one targeted sync for this newly adopted member (1 /players call + up to 12 un-rate-limited /matches)
  let sync = undefined;
  try {
    sync = await runSyncStep(c.env.DB, c.env, 'manual', {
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
  await c.env.DB.prepare('UPDATE discovered_teammates SET dismissed = 1 WHERE account_id = ?')
    .bind(accountId)
    .run();
  return c.json({ ok: true });
});
