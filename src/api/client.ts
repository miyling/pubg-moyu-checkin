import type {
  ClanEventDTO,
  DashboardPayload,
  DiscoveredTeammateDTO,
  MemberDetailDTO,
  MemberSeasonStatsDTO,
  SyncRunDTO,
  SyncStepResult,
} from '../../shared/types';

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
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  getDashboard: () => request<DashboardPayload>('/api/dashboard'),

  getMemberDetail: (accountId: string) =>
    request<MemberDetailDTO>(`/api/members/${encodeURIComponent(accountId)}`),

  getMemberSeasonStats: (accountId: string, seasonId = 'current', forceRefresh = false) => {
    const params = new URLSearchParams();
    if (seasonId) params.set('seasonId', seasonId);
    if (forceRefresh) params.set('refresh', '1');
    return request<MemberSeasonStatsDTO>(
      `/api/members/${encodeURIComponent(accountId)}/season-stats?${params.toString()}`
    );
  },

  getEvents: (type = 'all', limit = 60) =>
    request<{ events: ClanEventDTO[] }>(
      `/api/events?type=${encodeURIComponent(type)}&limit=${limit}`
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

  detectClanByPlayer: (playerName: string) =>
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
    }>('/api/admin/clan/detect', {
      method: 'POST',
      body: JSON.stringify({ playerName }),
    }),

  bindClanId: (clanId: string) =>
    request<{
      ok: boolean;
      clan: {
        clanId: string;
        clanName: string;
        clanTag: string;
        clanLevel: number;
        clanMemberCount: number;
      };
    }>('/api/admin/clan/bind', {
      method: 'POST',
      body: JSON.stringify({ clanId }),
    }),

  updateConfig: (payload: {
    activeDaysThreshold: number;
    warningDaysThreshold: number;
    criticalDaysThreshold: number;
    scoreMatchWeight: number;
    scoreHourWeight: number;
    scoreSquadBonus: number;
  }) =>
    request<{ ok: boolean }>('/api/admin/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  importMembers: (names: string[]) =>
    request<{
      ok: boolean;
      added: string[];
      updated: string[];
      notFound: string[];
      matchesQueued: number;
      rateLimited: boolean;
    }>('/api/admin/members/import', {
      method: 'POST',
      body: JSON.stringify({ names }),
    }),

  updateMember: (
    accountId: string,
    payload: {
      nickname?: string;
      role?: string;
      isExempt?: boolean;
      exemptReason?: string;
      exemptUntil?: string;
    }
  ) =>
    request<{ ok: boolean }>(`/api/admin/members/${encodeURIComponent(accountId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteMember: (accountId: string) =>
    request<{ ok: boolean }>(`/api/admin/members/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    }),

  runSyncStep: (forcePlayers = false) =>
    request<SyncStepResult>('/api/admin/sync/step', {
      method: 'POST',
      body: JSON.stringify({ forcePlayers }),
    }),

  getSyncRuns: () => request<{ runs: SyncRunDTO[] }>('/api/admin/sync/runs'),

  getDiscoveredTeammates: () =>
    request<{ items: DiscoveredTeammateDTO[] }>('/api/admin/discovered'),

  checkDiscoveredClan: () =>
    request<{ ok: boolean; checked: number }>('/api/admin/discovered/check', {
      method: 'POST',
    }),

  adoptDiscovered: (accountId: string) =>
    request<{ ok: boolean; sync?: SyncStepResult }>(
      `/api/admin/discovered/${encodeURIComponent(accountId)}/adopt`,
      {
        method: 'POST',
      }
    ),

  dismissDiscovered: (accountId: string) =>
    request<{ ok: boolean }>(`/api/admin/discovered/${encodeURIComponent(accountId)}/dismiss`, {
      method: 'POST',
    }),
};
