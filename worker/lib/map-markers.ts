import { TACTICAL_MAP_MARKERS } from '../../shared/tactical-map-markers';
import type { TacticalMapSlug, TacticalMarker } from '../../shared/tactical-maps';
import {
  computeMarkersContentHash,
  countMarkers,
  fetchAndBuildMarkersDataset,
  packMarkersToCompact,
  validateCustomMarkersUrl,
  validateMarkersDataset,
} from '../../shared/tactical-map-sync';
import type {
  AdminTacticalMapSyncResultDTO,
  AdminTacticalMapSyncStatusDTO,
  TacticalMapMarkersPayload,
  TacticalMarkerSourceMode,
} from '../../shared/types';

interface MarkersStateDbRow {
  id: number;
  auto_sync_enabled: number;
  sync_interval_hours: number;
  custom_source_url: string;
  source_mode: string;
  source_summary: string;
  content_hash: string;
  marker_count: number;
  markers_json: string;
  last_checked_at: string | null;
  last_synced_at: string | null;
  last_status: string;
  last_message: string;
  updated_at: string;
}

const BUILTIN_COUNT = countMarkers(TACTICAL_MAP_MARKERS);
const BUILTIN_HASH = computeMarkersContentHash(TACTICAL_MAP_MARKERS);
const ERROR_RETRY_BACKOFF_MS = 60 * 60 * 1000; // 1 hour backoff after a failed auto-check

const VALID_SOURCE_MODES = new Set<TacticalMarkerSourceMode>(['builtin', 'upstream', 'custom_url']);
const VALID_STATUSES = new Set<AdminTacticalMapSyncStatusDTO['lastStatus']>([
  'builtin',
  'updated',
  'unchanged',
  'error',
]);

async function readStateRow(db: D1Database): Promise<MarkersStateDbRow | null> {
  try {
    return await db
      .prepare('SELECT * FROM tactical_map_markers_state WHERE id = 1')
      .first<MarkersStateDbRow>();
  } catch {
    return null;
  }
}

function normalizeSourceMode(raw: string | undefined): TacticalMarkerSourceMode {
  return raw && VALID_SOURCE_MODES.has(raw as TacticalMarkerSourceMode)
    ? (raw as TacticalMarkerSourceMode)
    : 'builtin';
}

function normalizeLastStatus(raw: string | undefined): AdminTacticalMapSyncStatusDTO['lastStatus'] {
  return raw && VALID_STATUSES.has(raw as AdminTacticalMapSyncStatusDTO['lastStatus'])
    ? (raw as AdminTacticalMapSyncStatusDTO['lastStatus'])
    : 'builtin';
}

function parseCachedMarkers(
  rawJson: string | undefined,
  sourceMode?: string
): Record<TacticalMapSlug, TacticalMarker[]> | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    // Automatically supersede legacy pre-v2 upstream cache so upgraded deployments immediately get fixed/random/boat layers
    if (
      sourceMode === 'upstream' &&
      (!parsed || typeof parsed !== 'object' || (parsed as Record<string, unknown>).schemaVersion !== 2)
    ) {
      return null;
    }
    const validated = validateMarkersDataset(parsed, { minTotal: 1 });
    return validated.ok ? validated.markers : null;
  } catch {
    return null;
  }
}

function mapRowToAdminStatus(row: MarkersStateDbRow | null): AdminTacticalMapSyncStatusDTO {
  if (!row) {
    return {
      autoSyncEnabled: true,
      syncIntervalHours: 24,
      customSourceUrl: '',
      sourceMode: 'builtin',
      sourceSummary: '内置静态点位包',
      contentHash: BUILTIN_HASH,
      markerCount: BUILTIN_COUNT,
      isCached: false,
      lastCheckedAt: null,
      lastSyncedAt: null,
      lastStatus: 'builtin',
      lastMessage: '当前使用内置静态点位数据',
    };
  }
  const hasCache = Boolean(row.markers_json && row.marker_count > 0);
  return {
    autoSyncEnabled: Boolean(row.auto_sync_enabled),
    syncIntervalHours: Math.max(1, Math.min(720, Number(row.sync_interval_hours) || 24)),
    customSourceUrl: row.custom_source_url || '',
    sourceMode: hasCache ? normalizeSourceMode(row.source_mode) : 'builtin',
    sourceSummary: hasCache ? row.source_summary || '远程同步点位' : '内置静态点位包',
    contentHash: row.content_hash || BUILTIN_HASH,
    markerCount: hasCache ? Number(row.marker_count) : BUILTIN_COUNT,
    isCached: hasCache,
    lastCheckedAt: row.last_checked_at ?? null,
    lastSyncedAt: row.last_synced_at ?? null,
    lastStatus: normalizeLastStatus(row.last_status),
    lastMessage: row.last_message || '当前使用内置静态点位数据',
  };
}

export async function getPublicTacticalMarkersPayload(
  db: D1Database
): Promise<TacticalMapMarkersPayload> {
  const row = await readStateRow(db);
  const cached = parseCachedMarkers(row?.markers_json, row?.source_mode);
  if (cached && row) {
    return {
      markers: cached,
      totalCount: countMarkers(cached),
      sourceMode: normalizeSourceMode(row.source_mode),
      sourceSummary: row.source_summary || 'MIT 社区源（adzpm/pubg-map + LootLizard + pubg-buddy）',
      lastSyncedAt: row.last_synced_at ?? null,
      lastCheckedAt: row.last_checked_at ?? null,
      isCached: true,
    };
  }

  return {
    markers: TACTICAL_MAP_MARKERS,
    totalCount: BUILTIN_COUNT,
    sourceMode: 'builtin',
    sourceSummary: '内置静态点位包（adzpm/pubg-map + LootLizard + pubg-buddy）',
    lastSyncedAt: null,
    lastCheckedAt: row?.last_checked_at ?? null,
    isCached: false,
  };
}

export async function getAdminTacticalMapSyncStatus(
  db: D1Database
): Promise<AdminTacticalMapSyncStatusDTO> {
  const row = await readStateRow(db);
  return mapRowToAdminStatus(row);
}

export async function updateTacticalMapSyncConfig(
  db: D1Database,
  input: {
    autoSyncEnabled?: boolean;
    syncIntervalHours?: number;
    customSourceUrl?: string;
  }
): Promise<{
  before: AdminTacticalMapSyncStatusDTO;
  after: AdminTacticalMapSyncStatusDTO;
}> {
  const beforeRow = await readStateRow(db);
  const before = mapRowToAdminStatus(beforeRow);

  const nextAuto =
    typeof input.autoSyncEnabled === 'boolean' ? input.autoSyncEnabled : before.autoSyncEnabled;
  const rawHours =
    input.syncIntervalHours !== undefined
      ? Math.round(Number(input.syncIntervalHours))
      : before.syncIntervalHours;
  const nextInterval = Number.isFinite(rawHours) ? Math.max(1, Math.min(720, rawHours)) : 24;

  let nextUrl = before.customSourceUrl;
  if (input.customSourceUrl !== undefined) {
    const check = validateCustomMarkersUrl(input.customSourceUrl);
    if (!check.ok) {
      throw new Error(check.error);
    }
    nextUrl = check.url;
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO tactical_map_markers_state
        (id, auto_sync_enabled, sync_interval_hours, custom_source_url, updated_at)
       VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         auto_sync_enabled = excluded.auto_sync_enabled,
         sync_interval_hours = excluded.sync_interval_hours,
         custom_source_url = excluded.custom_source_url,
         updated_at = excluded.updated_at`
    )
    .bind(nextAuto ? 1 : 0, nextInterval, nextUrl, now)
    .run();

  const after = await getAdminTacticalMapSyncStatus(db);
  return { before, after };
}

export async function resetTacticalMapMarkersCache(
  db: D1Database
): Promise<AdminTacticalMapSyncStatusDTO> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE tactical_map_markers_state
       SET source_mode = 'builtin',
           source_summary = '内置静态点位包',
           content_hash = '',
           marker_count = 0,
           markers_json = '',
           last_synced_at = NULL,
           last_status = 'builtin',
           last_message = '已恢复为内置静态点位包',
           updated_at = ?
       WHERE id = 1`
    )
    .bind(now)
    .run();
  return getAdminTacticalMapSyncStatus(db);
}

export async function syncTacticalMapMarkers(
  db: D1Database,
  options: {
    trigger: 'cron' | 'manual';
    force?: boolean;
    fetchImpl?: typeof fetch;
    nowMs?: number;
  }
): Promise<AdminTacticalMapSyncResultDTO> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const row = await readStateRow(db);
  const currentState = mapRowToAdminStatus(row);

  if (options.trigger === 'cron' && !options.force) {
    if (!currentState.autoSyncEnabled) {
      return {
        ok: true,
        status: 'skipped',
        changed: false,
        markerCount: currentState.markerCount,
        message: '已关闭地图点位后台自动同步',
        state: currentState,
      };
    }

    const lastCheckedMs = currentState.lastCheckedAt ? Date.parse(currentState.lastCheckedAt) : 0;
    const intervalMs =
      currentState.lastStatus === 'error'
        ? Math.min(ERROR_RETRY_BACKOFF_MS, currentState.syncIntervalHours * 3600 * 1000)
        : currentState.syncIntervalHours * 3600 * 1000;

    if (lastCheckedMs > 0 && nowMs - lastCheckedMs < intervalMs) {
      return {
        ok: true,
        status: 'skipped',
        changed: false,
        markerCount: currentState.markerCount,
        message: '未到下次点位检查时间',
        state: currentState,
      };
    }
  }

  try {
    const fetched = await fetchAndBuildMarkersDataset({
      customUrl: currentState.customSourceUrl || undefined,
      fetchImpl: options.fetchImpl,
    });

    const prevHash = row?.content_hash || BUILTIN_HASH;
    const prevHasCache = Boolean(row?.markers_json);
    const changed = !prevHasCache || fetched.contentHash !== prevHash;
    const status = changed ? 'updated' : 'unchanged';
    const message = changed
      ? `已同步最新点位（共 ${fetched.totalCount} 个 · ${fetched.sourceSummary}）`
      : `上游点位无变动（共 ${fetched.totalCount} 个 · 已是最新）`;

    if (changed) {
      const compactPayload = packMarkersToCompact(fetched.markers);
      await db
        .prepare(
          `INSERT INTO tactical_map_markers_state
            (id, source_mode, source_summary, content_hash, marker_count, markers_json,
             last_checked_at, last_synced_at, last_status, last_message, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             source_mode = excluded.source_mode,
             source_summary = excluded.source_summary,
             content_hash = excluded.content_hash,
             marker_count = excluded.marker_count,
             markers_json = excluded.markers_json,
             last_checked_at = excluded.last_checked_at,
             last_synced_at = excluded.last_synced_at,
             last_status = excluded.last_status,
             last_message = excluded.last_message,
             updated_at = excluded.updated_at`
        )
        .bind(
          fetched.sourceMode,
          fetched.sourceSummary,
          fetched.contentHash,
          fetched.totalCount,
          JSON.stringify(compactPayload),
          nowIso,
          nowIso,
          status,
          message,
          nowIso
        )
        .run();
    } else {
      await db
        .prepare(
          `UPDATE tactical_map_markers_state
           SET last_checked_at = ?, last_status = ?, last_message = ?, updated_at = ?
           WHERE id = 1`
        )
        .bind(nowIso, status, message, nowIso)
        .run();
    }

    const nextState = await getAdminTacticalMapSyncStatus(db);
    return {
      ok: true,
      status,
      changed,
      markerCount: fetched.totalCount,
      message,
      state: nextState,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : '拉取上游点位失败';
    const fullMsg = `点位同步失败（已保持现有数据不受影响）：${errMsg}`;
    try {
      await db
        .prepare(
          `UPDATE tactical_map_markers_state
           SET last_checked_at = ?, last_status = 'error', last_message = ?, updated_at = ?
           WHERE id = 1`
        )
        .bind(nowIso, fullMsg.slice(0, 400), nowIso)
        .run();
    } catch {
      // ignore secondary db error
    }
    const nextState = await getAdminTacticalMapSyncStatus(db);
    return {
      ok: false,
      status: 'error',
      changed: false,
      markerCount: nextState.markerCount,
      message: fullMsg,
      state: nextState,
    };
  }
}
