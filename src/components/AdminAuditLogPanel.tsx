import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Chip, SearchField, Spinner, toast } from '@heroui/react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  Globe,
  Layers,
  LogIn,
  LogOut,
  Monitor,
  RefreshCw,
  ScrollText,
  SearchCheck,
  ShieldAlert,
  Sliders,
  Trash2,
  UserCog,
  UserPlus,
} from 'lucide-react';
import type {
  AdminAuditCategory,
  AdminAuditLogDTO,
  AdminAuditLogListResponse,
  AdminAuditStatus,
  ClanConfigDTO,
} from '../../shared/types';
import { api } from '../api/client';
import { formatDateTimePrecise } from '../lib/format';

interface AdminAuditLogPanelProps {
  config: ClanConfigDTO;
  clanCount: number;
  refreshKey: number;
  activeClanMemberIds: Set<string>;
  onSelectMember: (accountId: string) => void;
}

const PAGE_SIZE = 20;

const CATEGORY_META: Record<
  AdminAuditCategory,
  {
    label: string;
    chipColor: 'accent' | 'warning' | 'success' | 'danger' | 'default';
  }
> = {
  auth: { label: '登录审计', chipColor: 'default' },
  clan: { label: '战队管理', chipColor: 'warning' },
  config: { label: '配置调整', chipColor: 'accent' },
  member: { label: '成员管理', chipColor: 'success' },
  discovered: { label: '队友发现', chipColor: 'accent' },
  sync: { label: '数据同步', chipColor: 'default' },
};

const ACTION_LABELS: Record<string, string> = {
  'auth.login': '管理员登录',
  'auth.login_failed': '登录失败',
  'auth.logout': '退出登录',
  'clan.create': '新增战队',
  'clan.update': '编辑战队资料',
  'clan.delete': '删除战队',
  'clan.detect': '自动识别绑定',
  'clan.bind': '手动绑定战队',
  'config.update': '修改阈值权重',
  'member.import': '批量导入成员',
  'member.update': '更新成员配置',
  'member.batch_update': '批量更新保护',
  'member.delete': '移出监控名单',
  'member.batch_delete': '批量移出监控',
  'discovered.check': '检测队友归属',
  'discovered.adopt': '采纳发现队友',
  'discovered.batch_adopt': '批量采纳队友',
  'discovered.dismiss': '忽略疑似队友',
  'discovered.batch_dismiss': '批量忽略路人',
  'sync.trigger': '手动触发同步',
  'markers.sync': '同步地图点位',
  'markers.config': '点位同步设置',
};

const META_LABELS: Record<string, string> = {
  mode: '创建方式',
  slug: '直达链接标识',
  shard: '游戏平台',
  pubgClanId: 'PUBG Clan ID',
  clanTag: '战队标签',
  matchedPlayer: '识别来源玩家',
  playerAdded: '同时加入监控',
  trackedMemberCount: '原监控成员数',
  wasDefault: '原默认战队',
  fallbackClanSlug: '回退默认战队',
  clanLevel: '战队等级',
  clanMemberCount: '官方总人数',
  requestedCount: '提交数量',
  addedCount: '新增人数',
  updatedCount: '更新人数',
  notFoundCount: '未找到人数',
  skippedCount: '限流跳过人数',
  matchesQueued: '入队待解析对局',
  rateLimited: '触发限流',
  added: '新增成员',
  updated: '更新成员',
  notFound: '未找到名单',
  deletedCount: '移出人数',
  deletedNames: '移出成员名单',
  updatedNames: '更新成员名单',
  leftCount: '其中已离队',
  inClanCount: '其中仍在队',
  exemptCount: '其中受保护',
  cleanedSharedCount: '清理共享战绩人数',
  isExempt: '免清保护状态',
  exemptReason: '保护原因',
  exemptUntil: '保护截止日期',
  nickname: '原群昵称 / 备注',
  role: '原队内角色',
  wasExempt: '原免清保护',
  clanStatus: '原战队归属',
  cleanedSharedRecords: '已清理共享战绩缓存',
  scope: '同步范围',
  forcePlayers: '强制刷新成员',
  resultStatus: '执行状态',
  playersSynced: '同步成员数',
  matchesFetched: '解析对局数',
  eventsCreated: '生成动态数',
  pendingMatchesRemaining: '剩余待解析对局',
  message: '同步回报',
  checkedCount: '完成检测人数',
  inBoundCount: '命中本战队人数',
  uncheckedRemaining: '剩余未检测人数',
  adoptedCount: '采纳人数',
  adoptedNames: '采纳成员名单',
  dismissedCount: '忽略人数',
  dismissedNames: '忽略路人名单',
  detectedClanId: '检测到的 Clan ID',
  syncStatus: '即时同步结果',
  secureCookie: 'HTTPS 安全 Cookie',
};

const MODE_LABELS: Record<string, string> = {
  detect: '通过成员自动识别',
  bind: '通过 Clan ID 绑定',
  manual: '手动占位创建',
  clan: '仅当前战队',
  all: '全站战队',
};

function summarizeUserAgent(ua: string): string {
  if (!ua) return '';
  let browser = '';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'curl';
  else if (/Postman/i.test(ua)) browser = 'Postman';
  else browser = ua.slice(0, 26);

  let os = '';
  if (/iPhone|iPad/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} · ${os}` : browser;
}

function formatChangeValue(val: string | number | boolean | null, field?: string): string {
  if (val === null || val === '') return '（空）';
  if (typeof val === 'boolean') {
    if (field === 'isExempt') return val ? '已开启' : '未开启';
    return val ? '是' : '否';
  }
  return String(val);
}

function formatMetaScalar(key: string, val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? '是' : '否';
  if ((key === 'mode' || key === 'scope') && typeof val === 'string' && MODE_LABELS[val]) {
    return MODE_LABELS[val];
  }
  if (key === 'shard' && typeof val === 'string') return val.toUpperCase();
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function AuditIcon({ item }: { item: AdminAuditLogDTO }) {
  if (item.action === 'auth.login_failed' || item.status === 'failed') {
    return <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" />;
  }
  switch (item.action) {
    case 'auth.login':
      return <LogIn className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    case 'auth.logout':
      return <LogOut className="h-4 w-4 text-slate-500 dark:text-slate-400" />;
    case 'clan.delete':
    case 'member.delete':
    case 'member.batch_delete':
      return <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" />;
    case 'clan.create':
    case 'clan.update':
    case 'clan.detect':
    case 'clan.bind':
      return <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'config.update':
      return <Sliders className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
    case 'member.import':
      return <UserPlus className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    case 'member.update':
    case 'member.batch_update':
      return <UserCog className="h-4 w-4 text-amber-600 dark:text-amber-300" />;
    case 'discovered.check':
    case 'discovered.adopt':
    case 'discovered.batch_adopt':
    case 'discovered.dismiss':
    case 'discovered.batch_dismiss':
      return <SearchCheck className="h-4 w-4 text-sky-600 dark:text-sky-400" />;
    case 'sync.trigger':
      return <RefreshCw className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />;
    default:
      return <ScrollText className="h-4 w-4 text-slate-500 dark:text-slate-400" />;
  }
}

function hasExpandableDetail(item: AdminAuditLogDTO): boolean {
  const hasChanges = Boolean(item.detail.changes && item.detail.changes.length > 0);
  const hasMeta = Boolean(item.detail.meta && Object.keys(item.detail.meta).length > 0);
  const hasError = Boolean(item.detail.error);
  return hasChanges || hasMeta || hasError || Boolean(item.userAgent);
}

export function AdminAuditLogPanel({
  config,
  clanCount,
  refreshKey,
  activeClanMemberIds,
  onSelectMember,
}: AdminAuditLogPanelProps) {
  const [scope, setScope] = useState<'all' | 'clan'>('all');
  const [category, setCategory] = useState<AdminAuditCategory | 'all'>('all');
  const [status, setStatus] = useState<AdminAuditStatus | 'all'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [offset, setOffset] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [data, setData] = useState<AdminAuditLogListResponse | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const reqSeqRef = useRef(0);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setOffset(0);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset pagination when active clan changes under clan scope
  useEffect(() => {
    if (scope === 'clan') {
      setOffset(0);
    }
  }, [config.id, scope]);

  const fetchLogs = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const res = await api.getAuditLogs({
        scope,
        clan: scope === 'clan' ? config.id : undefined,
        category,
        status,
        q: debouncedQuery,
        limit: PAGE_SIZE,
        offset,
      });
      if (seq !== reqSeqRef.current) return;
      setData(res);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : '加载操作日志失败');
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [scope, config.id, category, status, debouncedQuery, offset]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs, refreshKey]);

  const counts = useMemo(
    () =>
      data?.categoryCounts ?? {
        all: 0,
        auth: 0,
        clan: 0,
        config: 0,
        member: 0,
        discovered: 0,
        sync: 0,
      },
    [data]
  );

  function handleScopeChange(nextScope: 'all' | 'clan') {
    if (nextScope === scope) return;
    setScope(nextScope);
    if (nextScope === 'clan' && category === 'auth') {
      setCategory('all');
    }
    setOffset(0);
  }

  function handleCategoryChange(nextCat: AdminAuditCategory | 'all') {
    if (nextCat === 'auth' && scope === 'clan') {
      setScope('all');
      toast.info('登录审计为全站事件，已切换至「全站全部」视图');
    }
    setCategory(nextCat);
    setOffset(0);
  }

  function handleStatusChange(nextStatus: AdminAuditStatus | 'all') {
    setStatus(nextStatus);
    setOffset(0);
  }

  function toggleExpand(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleCopyRawJson(item: AdminAuditLogDTO) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(item, null, 2));
      setCopiedId(item.id);
      toast.success(`已复制日志 #${item.id} 的完整 JSON`);
      window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1800);
    } catch {
      toast.warning('浏览器阻止自动复制，请检查剪贴板权限');
    }
  }

  async function handleExport(format: 'csv' | 'json') {
    if (exporting) return;
    setExporting(format);
    try {
      const url = api.buildAuditLogExportUrl({
        format,
        scope,
        clan: scope === 'clan' ? config.id : undefined,
        category,
        status,
        q: debouncedQuery,
      });
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || `导出失败 (${res.status})`);
      }

      const blob = await res.blob();
      const disp = res.headers.get('content-disposition') ?? '';
      const matchedName = /filename="?([^";]+)"?/i.exec(disp)?.[1];
      const fallbackName = `admin-audit-logs-${
        scope === 'clan' ? config.slug : 'all'
      }-${new Date().toISOString().slice(0, 10)}.${format}`;

      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = matchedName || fallbackName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      toast.success(`已导出操作日志 (${format.toUpperCase()})`);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '导出操作日志失败');
    } finally {
      setExporting(null);
    }
  }

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + items.length, total);
  const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Card className="bento-surface gap-5 rounded-2xl p-5 sm:p-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <ScrollText className="h-4 w-4 text-amber-500 dark:text-amber-400" />
            <span>管理员操作日志</span>
          </div>
          <span className="rounded-full border border-slate-900/10 bg-slate-900/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-400">
            仅管理员可见 · 只读审计
          </span>
          <Chip size="sm" variant="soft" className="font-mono-num h-5 px-2 text-[10.5px]">
            共 {total} 条
          </Chip>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Scope Switcher */}
          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.04] p-1 dark:border-white/[0.08] dark:bg-black/30">
            <button
              type="button"
              onClick={() => handleScopeChange('all')}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                scope === 'all'
                  ? 'bg-amber-400 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:bg-slate-900/[0.06] hover:text-slate-950 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-slate-100'
              }`}
            >
              {clanCount > 1 ? '全站全部' : '全部记录'}
            </button>
            <button
              type="button"
              onClick={() => handleScopeChange('clan')}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                scope === 'clan'
                  ? 'bg-amber-400 text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:bg-slate-900/[0.06] hover:text-slate-950 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-slate-100'
              }`}
            >
              仅「{config.clanName}」
            </button>
          </div>

          <Button
            size="sm"
            variant="secondary"
            isIconOnly
            aria-label="刷新操作日志"
            isDisabled={loading}
            onPress={fetchLogs}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>

          <Button
            size="sm"
            variant="secondary"
            isDisabled={exporting !== null || total === 0}
            onPress={() => handleExport('csv')}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {exporting === 'csv' ? '导出中…' : '导出 CSV'}
          </Button>

          <Button
            size="sm"
            variant="secondary"
            isDisabled={exporting !== null || total === 0}
            onPress={() => handleExport('json')}
          >
            <FileJson className="h-3.5 w-3.5" />
            {exporting === 'json' ? '导出中…' : '导出 JSON'}
          </Button>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['all', '全部'],
            ['auth', '登录审计'],
            ['clan', '战队管理'],
            ['config', '配置调整'],
            ['member', '成员管理'],
            ['discovered', '队友发现'],
            ['sync', '数据同步'],
          ] as Array<[AdminAuditCategory | 'all', string]>
        ).map(([k, label]) => (
          <Button
            key={k}
            size="sm"
            variant={category === k ? 'primary' : 'secondary'}
            onPress={() => handleCategoryChange(k)}
            className="h-7 rounded-full px-3 text-xs"
          >
            <span>{label}</span>
            <span className="font-mono-num ml-1 opacity-75">({counts[k] ?? 0})</span>
          </Button>
        ))}
      </div>

      {/* Search & Status Toolbar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <SearchField
          value={searchInput}
          onChange={setSearchInput}
          aria-label="搜索操作日志"
          className="w-full sm:max-w-sm lg:max-w-md"
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder="搜索摘要、成员 ID、战队名或来源 IP…" />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部状态'],
              ['success', '成功'],
              ['failed', '失败'],
              ['partial', '部分完成'],
            ] as Array<[AdminAuditStatus | 'all', string]>
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => handleStatusChange(k)}
              className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                status === k
                  ? 'border-amber-500/50 bg-amber-500/14 text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-200'
                  : 'border-slate-900/10 bg-slate-900/[0.025] text-slate-600 hover:border-slate-900/20 hover:text-slate-900 dark:border-white/[0.08] dark:bg-white/[0.025] dark:text-slate-400 dark:hover:border-white/15 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Log Stream */}
      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3 text-xs text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="secondary" onPress={fetchLogs}>
            重试
          </Button>
        </div>
      ) : loading && !data ? (
        <div className="flex flex-col items-center justify-center py-12">
          <Spinner size="md" />
          <span className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">正在加载操作日志…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-900/12 bg-slate-900/[0.015] px-6 py-12 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-white/[0.015] dark:text-slate-400">
          当前筛选条件下暂无管理员操作记录。
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((item) => {
            const catMeta = CATEGORY_META[item.category] ?? CATEGORY_META.clan;
            const actionLabel = ACTION_LABELS[item.action] ?? item.action;
            const expanded = expandedIds.has(item.id);
            const expandable = hasExpandableDetail(item);
            const uaShort = summarizeUserAgent(item.userAgent);
            const canOpenMember =
              item.targetType === 'member' &&
              Boolean(item.targetId) &&
              item.managedClanId === config.id &&
              activeClanMemberIds.has(item.targetId);

            const rowBorderClass =
              item.status === 'failed'
                ? 'border-rose-500/30 bg-rose-500/[0.04] dark:border-rose-500/30 dark:bg-rose-500/[0.05]'
                : item.status === 'partial'
                  ? 'border-amber-500/30 bg-amber-500/[0.04] dark:border-amber-400/25 dark:bg-amber-400/[0.04]'
                  : 'border-slate-900/[0.08] bg-slate-900/[0.018] dark:border-white/[0.07] dark:bg-white/[0.02]';

            const changes = item.detail.changes ?? [];
            const metaEntries = Object.entries(item.detail.meta ?? {}).filter(
              ([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)
            );

            return (
              <div
                key={item.id}
                className={`rounded-xl border transition-colors ${rowBorderClass}`}
              >
                <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-900/[0.08] bg-white/90 dark:border-white/[0.08] dark:bg-black/30">
                      <AuditIcon item={item} />
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Chip size="sm" variant="soft" color={catMeta.chipColor} className="h-5 px-1.5 text-[10.5px]">
                          {catMeta.label}
                        </Chip>
                        <span className="rounded-md border border-slate-900/10 bg-slate-900/[0.04] px-1.5 py-0.5 text-[10.5px] font-medium text-slate-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300">
                          {actionLabel}
                        </span>
                        {item.status === 'failed' && (
                          <Chip size="sm" variant="soft" color="danger" className="h-5 px-1.5 text-[10.5px]">
                            失败
                          </Chip>
                        )}
                        {item.status === 'partial' && (
                          <Chip size="sm" variant="soft" color="warning" className="h-5 px-1.5 text-[10.5px]">
                            部分完成
                          </Chip>
                        )}
                        {scope === 'all' && (
                          <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 dark:bg-amber-400/12 dark:text-amber-300">
                            {item.clanName || (item.managedClanId === null ? '全站' : `战队 #${item.managedClanId}`)}
                          </span>
                        )}
                        {changes.length > 0 && (
                          <span className="font-mono-num text-[10.5px] text-slate-500 dark:text-slate-400">
                            · {changes.length} 项变更
                          </span>
                        )}
                      </div>

                      <div className="text-[13px] font-semibold leading-snug text-slate-900 dark:text-slate-100 break-words">
                        {item.summary}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono-num opacity-75">#{item.id}</span>
                        {item.ipAddress && (
                          <span className="font-mono-num inline-flex items-center gap-1" title="来源 IP">
                            <Globe className="h-3 w-3 opacity-70" />
                            {item.ipAddress}
                          </span>
                        )}
                        {uaShort && (
                          <span
                            className="inline-flex items-center gap-1 max-w-[220px] truncate"
                            title={item.userAgent}
                          >
                            <Monitor className="h-3 w-3 shrink-0 opacity-70" />
                            <span className="truncate">{uaShort}</span>
                          </span>
                        )}
                        {canOpenMember && (
                          <button
                            type="button"
                            onClick={() => onSelectMember(item.targetId)}
                            className="cursor-pointer font-medium text-amber-700 underline-offset-2 hover:underline dark:text-amber-300"
                          >
                            查看成员档案
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 sm:flex-col sm:items-end sm:justify-start shrink-0">
                    <span
                      className="font-mono-num text-[11.5px] text-slate-500 dark:text-slate-400"
                      title={item.createdAt}
                    >
                      {formatDateTimePrecise(item.createdAt)}
                    </span>
                    {expandable && (
                      <button
                        type="button"
                        onClick={() => toggleExpand(item.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-900/10 bg-white/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:border-amber-500/45 hover:text-amber-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:border-amber-400/40 dark:hover:text-amber-200"
                      >
                        <span>{expanded ? '收起详情' : '查看详情'}</span>
                        {expanded ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable Diff & Context Drawer */}
                {expanded && expandable && (
                  <div className="space-y-3 border-t border-slate-900/[0.07] bg-slate-900/[0.02] px-4 py-3 text-xs dark:border-white/[0.06] dark:bg-black/25">
                    {item.detail.error && (
                      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/12 dark:text-rose-200">
                        <span className="font-semibold">失败原因：</span>
                        <span>{item.detail.error}</span>
                      </div>
                    )}

                    {changes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          字段变更明细
                        </div>
                        <div className="overflow-hidden rounded-lg border border-slate-900/[0.08] bg-white/80 dark:border-white/[0.08] dark:bg-[#0c1018]">
                          {changes.map((ch, idx) => (
                            <div
                              key={`${ch.field}-${idx}`}
                              className={`grid grid-cols-1 gap-1.5 px-3 py-2 sm:grid-cols-12 sm:items-center ${
                                idx > 0
                                  ? 'border-t border-slate-900/[0.06] dark:border-white/[0.06]'
                                  : ''
                              }`}
                            >
                              <div className="text-[11.5px] font-medium text-slate-600 dark:text-slate-300 sm:col-span-4">
                                {ch.label}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 font-mono-num text-[11.5px] sm:col-span-8">
                                <span className="rounded bg-slate-900/[0.05] px-1.5 py-0.5 text-slate-500 line-through decoration-slate-400/70 dark:bg-white/[0.05] dark:text-slate-400">
                                  {formatChangeValue(ch.before, ch.field)}
                                </span>
                                <ArrowRight className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-400" />
                                <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  {formatChangeValue(ch.after, ch.field)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {metaEntries.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          操作上下文
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                          {metaEntries.map(([key, val]) => {
                            const label = META_LABELS[key] ?? key;
                            if (Array.isArray(val)) {
                              return (
                                <div
                                  key={key}
                                  className="rounded-lg border border-slate-900/[0.07] bg-white/70 px-2.5 py-2 sm:col-span-2 lg:col-span-3 2xl:col-span-4 dark:border-white/[0.06] dark:bg-white/[0.025]"
                                >
                                  <div className="mb-1 text-[11px] text-slate-500 dark:text-slate-400">
                                    {label} ({val.length})
                                  </div>
                                  <div className="flex flex-wrap gap-1">
                                    {val.map((entry, idx) => (
                                      <span
                                        key={`${key}-${idx}`}
                                        className="font-mono-num rounded bg-slate-900/[0.06] px-1.5 py-0.5 text-[11px] text-slate-800 dark:bg-white/[0.07] dark:text-slate-200"
                                      >
                                        {String(entry)}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <div
                                key={key}
                                className="rounded-lg border border-slate-900/[0.07] bg-white/70 px-2.5 py-1.5 dark:border-white/[0.06] dark:bg-white/[0.025]"
                              >
                                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                                  {label}
                                </div>
                                <div className="font-mono-num mt-0.5 break-all text-[11.5px] font-medium text-slate-800 dark:text-slate-200">
                                  {formatMetaScalar(key, val)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.06] pt-2 text-[11px] text-slate-500 dark:border-white/[0.06] dark:text-slate-400">
                      <div className="min-w-0 truncate font-mono-num">
                        {item.userAgent ? `UA: ${item.userAgent}` : `动作标识: ${item.action}`}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyRawJson(item)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-slate-900/[0.05] px-2 py-1 text-[11px] text-slate-700 transition hover:bg-slate-900/[0.1] dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12]"
                      >
                        {copiedId === item.id ? (
                          <ClipboardCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedId === item.id ? '已复制' : '复制 JSON'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Footer */}
      {total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
          <span className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
            显示第 {pageStart}–{pageEnd} 条，共 {total} 条（第 {currentPage} / {totalPages} 页）
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              isDisabled={loading || offset === 0}
              onPress={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              上一页
            </Button>
            <Button
              size="sm"
              variant="secondary"
              isDisabled={loading || !data?.hasMore}
              onPress={() => setOffset((prev) => prev + PAGE_SIZE)}
            >
              下一页
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {total > 2000 && (
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <Download className="h-3 w-3 shrink-0" />
          <span>单次导出默认包含当前筛选下最新 2,000 条记录，可先缩小筛选范围后再导出。</span>
        </div>
      )}
    </Card>
  );
}
