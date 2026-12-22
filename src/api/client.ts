import type {
  AdminAuditCategory,
  AdminAuditLogListResponse,
  AdminAuditStatus,
  AdminTacticalMapSyncResultDTO,
  AdminTacticalMapSyncStatusDTO,
  AnalyticsRange,
  ClanAnalyticsPayload,
  ClanEventDTO,
  ClanListItemDTO,
  DashboardPayload,
  DiscoveredTeammateDTO,
  MatchRosterDTO,
  MemberDetailDTO,
  MemberSeasonStatsDTO,
  SyncRunDTO,
  SyncStepResult,
  TacticalMapMarkersPayload,
} from '../../shared/types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type ClanKey = string | number | null | undefined;

function withClanQuery(path: string, clan?: ClanKey, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  if (clan !== undefined && clan !== null && String(clan).trim() !== '') {
    params.set('clan', String(clan).trim());
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== '') params.set(k, v);
    }
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new ApiError(data.error || `请求失败 (${res.status})`, res.status);
  }
  return data;
}

export const api = {
  getClans: () => request<{ clans: ClanListItemDTO[] }>('/api/clans'),

  getDashboard: (clan?: ClanKey) =>
    request<DashboardPayload>(withClanQuery('/api/dashboard', clan)),

  getAnalytics: (range: AnalyticsRange = '14d', clan?: ClanKey) =>
    request<ClanAnalyticsPayload>(withClanQuery('/api/analytics', clan, { range })),

  getTacticalMapMarkers: () =>
    request<TacticalMapMarkersPayload>('/api/tactical-maps/markers'),

  getMemberDetail: (accountId: string, clan?: ClanKey) =>
    request<MemberDetailDTO>(withClanQuery(`/api/members/${encodeURIComponent(accountId)}`, clan)),

  getMatchRoster: (accountId: string, matchId: string, clan?: ClanKey) =>
    request<MatchRosterDTO>(
      withClanQuery(
        `/api/members/${encodeURIComponent(accountId)}/matches/${encodeURIComponent(matchId)}/roster`,
        clan
      )
    ),

  getMemberSeasonStats: (
    accountId: string,
    seasonId = 'current',
    forceRefresh = false,
    clan?: ClanKey
  ) =>
    request<MemberSeasonStatsDTO>(
      withClanQuery(`/api/members/${encodeURIComponent(accountId)}/season-stats`, clan, {
        ...(seasonId ? { seasonId } : {}),
        ...(forceRefresh ? { refresh: '1' } : {}),
      })
    ),

  getEvents: (type = 'all', limit = 60, clan?: ClanKey) =>
    request<{ events: ClanEventDTO[] }>(
      withClanQuery('/api/events', clan, { type, limit: String(limit) })
    ),

  login: (password: string) =>
    request<{ ok: boolean; isAdmin: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () =>
    request<{ ok: boolean; isAdmin: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  // Multi-clan lifecycle management
  createClan: (payload: {
    mode: 'detect' | 'bind' | 'manual';
    playerName?: string;
    clanId?: string;
    clanName?: string;
    clanTag?: string;
    shard?: string;
    slug?: string;
    addPlayerToRoster?: boolean;
  }) =>
    request<{
      ok: boolean;
      clan: ClanListItemDTO;
      matchedPlayer?: string;
      playerAdded?: boolean;
    }>('/api/admin/clans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateClan: (
    idOrSlug: string | number,
    payload: {
      clanName?: string;
      clanTag?: string;
      slug?: string;
      shard?: string;
      isDefault?: boolean;
      sortOrder?: number;
    }
  ) =>
    request<{ ok: boolean; clan: ClanListItemDTO }>(
      `/api/admin/clans/${encodeURIComponent(String(idOrSlug))}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteClan: (idOrSlug: string | number) =>
    request<{ ok: boolean; fallbackClanSlug: string }>(
      `/api/admin/clans/${encodeURIComponent(String(idOrSlug))}`,
      {
        method: 'DELETE',
      }
    ),

  // Per-clan configuration & member operations
  detectClanByPlayer: (playerName: string, clan?: ClanKey) =>
    request<{
      ok: boolean;
      matchedPlayer: string;
      clan: {
        clanId: string;
        clanName: string;
        clanTag: string;
        clanLevel: number;
        clanMemberCount: number;
      };
    }>(withClanQuery('/api/admin/clan/detect', clan), {
      method: 'POST',
      body: JSON.stringify({ playerName }),
    }),

  bindClanId: (clanId: string, clan?: ClanKey) =>
    request<{
      ok: boolean;
      clan: {
        clanId: string;
        clanName: string;
        clanTag: string;
        clanLevel: number;
        clanMemberCount: number;
      };
    }>(withClanQuery('/api/admin/clan/bind', clan), {
      method: 'POST',
      body: JSON.stringify({ clanId }),
    }),

  updateConfig: (
    payload: {
      activeDaysThreshold: number;
      warningDaysThreshold: number;
      criticalDaysThreshold: number;
      scoreMatchWeight: number;
      scoreHourWeight: number;
      scoreSquadBonus: number;
      showFunBoard?: boolean;
    },
    clan?: ClanKey
  ) =>
    request<{ ok: boolean }>(withClanQuery('/api/admin/config', clan), {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  importMembers: (
    names: string[],
    clan?: ClanKey,
    meta?: { batchIndex?: number; totalBatches?: number }
  ) =>
    request<{
      ok: boolean;
      added: string[];
      updated: string[];
      notFound: string[];
      skipped: string[];
      matchesQueued: number;
      rateLimited: boolean;
      rateLimitRemaining: number | null;
      rateLimitReset: number | null;
    }>(withClanQuery('/api/admin/members/import', clan), {
      method: 'POST',
      body: JSON.stringify({
        names,
        ...(meta?.batchIndex ? { batchIndex: meta.batchIndex } : {}),
        ...(meta?.totalBatches ? { totalBatches: meta.totalBatches } : {}),
      }),
    }),

  updateMember: (
    accountId: string,
    payload: {
      nickname?: string;
      role?: string;
      isExempt?: boolean;
      exemptReason?: string;
      exemptUntil?: string;
    },
    clan?: ClanKey
  ) =>
    request<{ ok: boolean }>(
      withClanQuery(`/api/admin/members/${encodeURIComponent(accountId)}`, clan),
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteMember: (accountId: string, clan?: ClanKey) =>
    request<{ ok: boolean }>(
      withClanQuery(`/api/admin/members/${encodeURIComponent(accountId)}`, clan),
      {
        method: 'DELETE',
      }
    ),

  batchMembers: (
    payload: {
      action: 'delete' | 'set_exempt';
      accountIds: string[];
      isExempt?: boolean;
      exemptReason?: string;
      exemptUntil?: string;
    },
    clan?: ClanKey
  ) =>
    request<{ ok: boolean; count: number; names: string[] }>(
      withClanQuery('/api/admin/members/batch', clan),
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  runSyncStep: (options?: {
    forcePlayers?: boolean;
    forceBefore?: string;
    clan?: ClanKey;
    scope?: 'clan' | 'all';
    auditLog?: boolean;
  }) =>
    request<SyncStepResult>(
      withClanQuery('/api/admin/sync/step', options?.scope === 'all' ? undefined : options?.clan),
      {
        method: 'POST',
        body: JSON.stringify({
          forcePlayers: Boolean(options?.forcePlayers),
          ...(options?.forceBefore ? { forceBefore: options.forceBefore } : {}),
          scope: options?.scope ?? 'clan',
          auditLog: options?.auditLog ?? true,
        }),
      }
    ),

  getSyncRuns: (clan?: ClanKey) =>
    request<{ runs: SyncRunDTO[] }>(withClanQuery('/api/admin/sync/runs', clan)),

  getDiscoveredTeammates: (clan?: ClanKey) =>
    request<{ items: DiscoveredTeammateDTO[] }>(withClanQuery('/api/admin/discovered', clan)),

  checkDiscoveredClan: (clan?: ClanKey) =>
    request<{
      ok: boolean;
      checked: number;
      inBoundCount: number;
      uncheckedRemaining: number;
    }>(withClanQuery('/api/admin/discovered/check', clan), {
      method: 'POST',
    }),

  adoptDiscovered: (accountId: string, clan?: ClanKey) =>
    request<{ ok: boolean; sync?: SyncStepResult }>(
      withClanQuery(`/api/admin/discovered/${encodeURIComponent(accountId)}/adopt`, clan),
      {
        method: 'POST',
      }
    ),

  dismissDiscovered: (accountId: string, clan?: ClanKey) =>
    request<{ ok: boolean }>(
      withClanQuery(`/api/admin/discovered/${encodeURIComponent(accountId)}/dismiss`, clan),
      {
        method: 'POST',
      }
    ),

  batchDiscovered: (
    payload: {
      action: 'adopt' | 'dismiss';
      mode?: 'selected' | 'in_bound' | 'outsiders';
      accountIds?: string[];
    },
    clan?: ClanKey
  ) =>
    request<{ ok: boolean; count: number; names: string[]; sync?: SyncStepResult }>(
      withClanQuery('/api/admin/discovered/batch', clan),
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  getAuditLogs: (params?: {
    scope?: 'all' | 'clan';
    clan?: ClanKey;
    category?: AdminAuditCategory | 'all';
    status?: AdminAuditStatus | 'all';
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const scope = params?.scope ?? 'all';
    return request<AdminAuditLogListResponse>(
      withClanQuery(
        '/api/admin/audit-logs',
        scope === 'clan' ? params?.clan : undefined,
        {
          scope,
          ...(params?.category && params.category !== 'all' ? { category: params.category } : {}),
          ...(params?.status && params.status !== 'all' ? { status: params.status } : {}),
          ...(params?.q?.trim() ? { q: params.q.trim() } : {}),
          ...(params?.limit !== undefined ? { limit: String(params.limit) } : {}),
          ...(params?.offset !== undefined ? { offset: String(params.offset) } : {}),
        }
      )
    );
  },

  buildAuditLogExportUrl: (params: {
    format: 'csv' | 'json';
    scope?: 'all' | 'clan';
    clan?: ClanKey;
    category?: AdminAuditCategory | 'all';
    status?: AdminAuditStatus | 'all';
    q?: string;
  }) => {
    const scope = params.scope ?? 'all';
    return withClanQuery(
      '/api/admin/audit-logs/export',
      scope === 'clan' ? params.clan : undefined,
      {
        format: params.format,
        scope,
        ...(params.category && params.category !== 'all' ? { category: params.category } : {}),
        ...(params.status && params.status !== 'all' ? { status: params.status } : {}),
        ...(params.q?.trim() ? { q: params.q.trim() } : {}),
      }
    );
  },

  getTacticalMapSyncStatus: () =>
    request<AdminTacticalMapSyncStatusDTO>('/api/admin/tactical-maps/markers/status'),

  updateTacticalMapSyncConfig: (payload: {
    autoSyncEnabled?: boolean;
    syncIntervalHours?: number;
    customSourceUrl?: string;
  }) =>
    request<{ ok: boolean; state: AdminTacticalMapSyncStatusDTO }>(
      '/api/admin/tactical-maps/markers/config',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),

  triggerTacticalMapSync: () =>
    request<AdminTacticalMapSyncResultDTO>('/api/admin/tactical-maps/markers/sync', {
      method: 'POST',
    }),

  resetTacticalMapMarkers: () =>
    request<{ ok: boolean; state: AdminTacticalMapSyncStatusDTO }>(
      '/api/admin/tactical-maps/markers/reset',
      {
        method: 'POST',
      }
    ),
};
