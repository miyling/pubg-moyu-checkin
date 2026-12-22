export type ActivityStatus = 'active' | 'warning' | 'inactive' | 'critical' | 'unknown';

export type MemberRole = 'leader' | 'officer' | 'member';

export type ClanMembershipStatus = 'in_clan' | 'left' | 'unknown';

export type BanType = 'Innocent' | 'TemporaryBan' | 'PermanentBan' | string;

export type ClanEventType =
  | 'chicken_dinner'
  | 'left_clan'
  | 'joined_clan'
  | 'member_count_change'
  | 'clan_level_up'
  | 'renamed'
  | 'banned'
  | 'unbanned'
  | 'comeback';

export type EventSeverity = 'celebration' | 'info' | 'warning' | 'critical';

export interface ClanListItemDTO {
  id: number;
  slug: string;
  clanId: string;
  clanName: string;
  clanTag: string;
  clanLevel: number;
  clanMemberCount: number;
  shard: string;
  trackedMemberCount: number;
  isDefault: boolean;
  sortOrder: number;
}

export interface ClanConfigDTO {
  id: number;
  slug: string;
  isDefault: boolean;
  clanId: string;
  clanName: string;
  clanTag: string;
  clanLevel: number;
  clanMemberCount: number;
  clanSyncedAt: string | null;
  shard: string;
  activeDaysThreshold: number;
  warningDaysThreshold: number;
  criticalDaysThreshold: number;
  scoreMatchWeight: number;
  scoreHourWeight: number;
  scoreSquadBonus: number;
  showFunBoard: boolean;
  rateLimitLimit: number;
  rateLimitRemaining: number | null;
  rateLimitReset: number | null;
  pendingMatchesCount: number;
  lastSyncAt: string | null;
  apiConfigured: boolean;
}

export interface ScoreBreakdown {
  total: number;
  matchPts: number;
  hourPts: number;
  squadPts: number;
}

export interface DailyHeatCell {
  date: string; // YYYY-MM-DD (UTC+8)
  matches: number;
  squad: number;
  wins: number;
}

export interface MemberSummaryDTO {
  accountId: string;
  currentName: string;
  previousNames: string[];
  nickname: string;
  role: MemberRole;
  clanId: string;
  clanStatus: ClanMembershipStatus;
  banType: BanType;
  status: ActivityStatus;
  lastMatchAt: string | null;
  firstSeenAt: string;
  lastSyncedAt: string | null;
  inactiveHours: number | null;
  inactiveDays: number | null;
  firstSeenDaysAgo: number;
  matches14d: number;
  squadMatches14d: number;
  wins14d: number;
  hours14d: number;
  matches30d: number;
  score: ScoreBreakdown;
  spark14: DailyHeatCell[];
  hasAnomaly: boolean;
  // Admin-only private fields (NEVER populated for public visitors!)
  isExempt?: boolean;
  exemptReason?: string;
  exemptUntil?: string;
}

export interface MemberMatchItemDTO {
  matchId: string;
  matchCreatedAt: string;
  gameMode: string;
  matchType: string;
  mapName: string;
  mapLabel: string;
  timeSurvived: number;
  kills: number;
  assists: number;
  damageDealt: number;
  winPlace: number;
  won: boolean;
  clanTeammates: string[];
  isClanSquad: boolean;
}

export interface MatchRosterPlayerDTO {
  accountId: string;
  playerName: string;
  nickname: string;
  isSelf: boolean;
  isClanMember: boolean;
  kills: number;
  assists: number;
  dbnos: number;
  headshotKills: number;
  revives: number;
  damageDealt: number;
  timeSurvived: number;
  longestKill: number;
  winPlace: number;
  deathType: string;
}

export interface MatchRosterDTO {
  matchId: string;
  rosterId: string;
  winPlace: number;
  won: boolean;
  source: 'cache' | 'pubg_live' | 'fallback';
  isComplete: boolean;
  note?: string;
  totals: {
    kills: number;
    assists: number;
    dbnos: number;
    headshotKills: number;
    revives: number;
    damageDealt: number;
    maxTimeSurvived: number;
  };
  members: MatchRosterPlayerDTO[];
}

export interface ClanEventDTO {
  id: number;
  eventType: ClanEventType;
  severity: EventSeverity;
  accountId: string | null;
  actorNames: string[];
  title: string;
  detail: string;
  meta: Record<string, unknown>;
  occurredAt: string;
}

export interface MemberDetailDTO extends MemberSummaryDTO {
  heatmap30: DailyHeatCell[];
  topMates: Array<{ name: string; count: number }>;
  recentMatches: MemberMatchItemDTO[];
  events: ClanEventDTO[];
}

export interface DailyTrendPoint {
  date: string; // YYYY-MM-DD
  label: string; // M/D
  activePlayers: number;
  totalMatches: number;
  squadMatches: number;
  wins: number;
}

export interface SquadPairDTO {
  memberA: string;
  memberB: string;
  matches: number;
  wins: number;
}

export interface DashboardSummaryDTO {
  totalMembers: number;
  activeCount: number;
  warningCount: number;
  inactiveCount: number;
  criticalCount: number;
  unknownCount: number;
  overdueCount: number;
  anomalyCount: number;
  activeRate: number;
  squadMatches14d: number;
  squadPersonTimes14d: number;
  wins14d: number;
}

export interface DashboardPayload {
  isAdmin: boolean;
  clans: ClanListItemDTO[];
  config: ClanConfigDTO;
  summary: DashboardSummaryDTO;
  members: MemberSummaryDTO[];
  dailyTrend: DailyTrendPoint[];
  recentWins: ClanEventDTO[];
  recentEvents: ClanEventDTO[];
  squadPairs: SquadPairDTO[];
  // Admin-only private summary count & list
  protectedMembers?: Array<{
    accountId: string;
    currentName: string;
    nickname: string;
    exemptReason: string;
    exemptUntil: string;
  }>;
}

export interface SyncRunDTO {
  id: number;
  managedClanId: number | null;
  clanName?: string;
  touchedClanIds?: number[];
  triggerType: string;
  playersSynced: number;
  matchesQueued: number;
  matchesFetched: number;
  eventsCreated: number;
  rateLimitRemaining: number | null;
  status: string;
  message: string;
  startedAt: string;
  finishedAt: string;
}

export interface SyncStepResult {
  status: 'ok' | 'rate_limited' | 'partial' | 'error';
  playersSynced: number;
  matchesQueued: number;
  matchesFetched: number;
  eventsCreated: number;
  pendingMatchesRemaining: number;
  staleMembersRemaining: number;
  rateLimitRemaining: number | null;
  rateLimitReset: number | null;
  message: string;
}

export interface DiscoveredTeammateDTO {
  accountId: string;
  lastName: string;
  matchesWithClan: number;
  lastPlayedAt: string;
  sampleClanMates: string[];
  detectedClanId: string;
  checkedAt: string | null;
  inBoundClan: boolean;
}

export interface SeasonOptionDTO {
  seasonId: string;
  label: string;
  shortLabel: string;
  seasonNumber: number;
  isCurrent: boolean;
  isLifetime: boolean;
  hasRanked: boolean;
}

export interface NormalModeStatDTO {
  mode: string;
  label: string;
  roundsPlayed: number;
  wins: number;
  top10s: number;
  kills: number;
  assists: number;
  deaths: number;
  headshotKills: number;
  dBNOs: number;
  revives: number;
  damageDealt: number;
  longestKill: number;
  timeSurvived: number;
  kd: number;
  kda: number;
  adr: number;
  winRate: number;
  top10Rate: number;
  headshotRate: number;
  avgSurvivedSec: number;
}

export interface RankedModeStatDTO {
  mode: string;
  label: string;
  currentTier: string;
  currentSubTier: string;
  currentTierLabel: string;
  currentRankPoint: number;
  bestTier: string;
  bestSubTier: string;
  bestTierLabel: string;
  bestRankPoint: number;
  roundsPlayed: number;
  wins: number;
  kills: number;
  assists: number;
  deaths: number;
  headshotKills: number;
  dBNOs: number;
  revives: number;
  damageDealt: number;
  avgRank: number;
  kd: number;
  kda: number;
  adr: number;
  winRate: number;
  top10Rate: number;
  headshotRate: number;
  avgSurvivedSec: number;
}

export interface MemberSeasonStatsDTO {
  accountId: string;
  seasonId: string;
  seasonLabel: string;
  isCurrent: boolean;
  isLifetime: boolean;
  isFinal: boolean;
  fetchedAt: string | null;
  fromCache: boolean;
  rateLimited?: boolean;
  error?: string;
  normalModes: NormalModeStatDTO[];
  rankedModes: RankedModeStatDTO[];
  seasons: SeasonOptionDTO[];
}

export type AdminAuditCategory =
  | 'auth'
  | 'clan'
  | 'config'
  | 'member'
  | 'discovered'
  | 'sync';

export type AdminAuditStatus = 'success' | 'failed' | 'partial';

export type AdminAuditAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.logout'
  | 'clan.create'
  | 'clan.update'
  | 'clan.delete'
  | 'clan.detect'
  | 'clan.bind'
  | 'config.update'
  | 'member.import'
  | 'member.update'
  | 'member.batch_update'
  | 'member.delete'
  | 'member.batch_delete'
  | 'discovered.check'
  | 'discovered.adopt'
  | 'discovered.batch_adopt'
  | 'discovered.dismiss'
  | 'discovered.batch_dismiss'
  | 'sync.trigger'
  | 'markers.sync'
  | 'markers.config';

export interface AdminAuditChangeItem {
  field: string;
  label: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
}

export interface AdminAuditDetail {
  changes?: AdminAuditChangeItem[];
  meta?: Record<string, unknown>;
  error?: string;
}

export interface AdminAuditLogDTO {
  id: number;
  managedClanId: number | null;
  clanName: string;
  category: AdminAuditCategory;
  action: AdminAuditAction | string;
  status: AdminAuditStatus;
  targetType: string;
  targetId: string;
  targetLabel: string;
  summary: string;
  detail: AdminAuditDetail;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
}

export interface AdminAuditLogListResponse {
  items: AdminAuditLogDTO[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  categoryCounts: Record<AdminAuditCategory | 'all', number>;
}

export type AnalyticsRange = '14d' | '30d' | '90d' | 'all';

export interface ScheduleHeatCellDTO {
  dayOfWeek: number; // 0 = Monday ... 6 = Sunday (UTC+8)
  hour: number; // 0..23 (UTC+8)
  matches: number;
  playerMatches: number;
}

export interface PeakScheduleSummaryDTO {
  dayOfWeek: number;
  dayLabel: string;
  startHour: number;
  endHour: number;
  matches: number;
  label: string;
}

export interface MapStatDTO {
  mapId: string;
  mapLabel: string;
  matches: number;
  squadMatches: number;
  wins: number;
  winRate: number;
  sharePct: number;
}

export interface AnalyticsContributorDTO {
  accountId: string;
  currentName: string;
  nickname: string;
  matches: number;
  squadMatches: number;
  wins: number;
  hours: number;
  score: ScoreBreakdown;
}

export type FunAwardKey =
  | 'medic'
  | 'sniper'
  | 'social'
  | 'night_owl'
  | 'wingman'
  | 'lucky_chicken'
  | 'marathon'
  | 'attendance';

export interface FunAwardEntryDTO {
  accountId: string;
  currentName: string;
  nickname: string;
  value: number;
  formattedValue: string;
  detail: string;
}

export interface FunAwardCategoryDTO {
  key: FunAwardKey;
  title: string;
  subtitle: string;
  metricLabel: string;
  entries: FunAwardEntryDTO[];
}

export interface ClanAnalyticsPayload {
  clanId: number;
  clanSlug: string;
  range: AnalyticsRange;
  rangeLabel: string;
  dateFrom: string | null;
  dateTo: string;
  bucketMode: 'day' | 'week';
  totalValidMatches: number;
  totalSquadMatches: number;
  totalWins: number;
  activeMembersInRange: number;
  dailyTrend: DailyTrendPoint[];
  squadPairs: SquadPairDTO[];
  topContributors: AnalyticsContributorDTO[];
  scheduleHeatmap: ScheduleHeatCellDTO[];
  peakSchedule: PeakScheduleSummaryDTO | null;
  mapStats: MapStatDTO[];
  funBoardEnabled: boolean;
  funBoard: FunAwardCategoryDTO[];
}

export type TacticalMarkerSourceMode = 'builtin' | 'upstream' | 'custom_url';

export interface TacticalMapMarkersPayload {
  markers: Record<string, Array<{
    id: string;
    type: string;
    x: number;
    y: number;
    label: string;
    tip?: string;
    chance?: number;
  }>>;
  totalCount: number;
  sourceMode: TacticalMarkerSourceMode;
  sourceSummary: string;
  lastSyncedAt: string | null;
  lastCheckedAt: string | null;
  isCached: boolean;
}

export interface AdminTacticalMapSyncStatusDTO {
  autoSyncEnabled: boolean;
  syncIntervalHours: number;
  customSourceUrl: string;
  sourceMode: TacticalMarkerSourceMode;
  sourceSummary: string;
  contentHash: string;
  markerCount: number;
  isCached: boolean;
  lastCheckedAt: string | null;
  lastSyncedAt: string | null;
  lastStatus: 'builtin' | 'updated' | 'unchanged' | 'error';
  lastMessage: string;
}

export interface AdminTacticalMapSyncResultDTO {
  ok: boolean;
  status: 'updated' | 'unchanged' | 'skipped' | 'error';
  changed: boolean;
  markerCount: number;
  message: string;
  state: AdminTacticalMapSyncStatusDTO;
}
