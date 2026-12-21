import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Card,
  Chip,
  Input,
  Label,
  ListBox,
  ProgressBar,
  Select,
  Switch,
  TextArea,
  toast,
} from '@heroui/react';
import {
  Check,
  Globe,
  Layers,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  RotateCw,
  SearchCheck,
  Settings,
  Shield,
  Star,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  ClanConfigDTO,
  ClanListItemDTO,
  DashboardPayload,
  DiscoveredTeammateDTO,
  SyncRunDTO,
} from '../../shared/types';
import { api } from '../api/client';
import { formatDateTime } from '../lib/format';
import { AdminAuditLogPanel } from './AdminAuditLogPanel';
import { AdminMapMarkersSyncCard } from './AdminMapMarkersSyncCard';
import { ClanShield } from './ClanShield';

interface AdminCenterProps {
  isAdmin: boolean;
  clans: ClanListItemDTO[];
  config: ClanConfigDTO;
  memberCount: number;
  memberAccountIds: string[];
  protectedMembers: NonNullable<DashboardPayload['protectedMembers']>;
  auditSignal?: number;
  onSelectClan: (slug: string) => void;
  onClanSlugChanged: (newSlug: string) => void;
  onClanDeleted: (fallbackSlug: string) => void;
  onOpenCreateClan: () => void;
  onOpenLogin: () => void;
  onSelectMember: (accountId: string) => void;
  onDataChanged: () => Promise<void>;
}

const SHARD_OPTIONS = [
  { id: 'steam', label: 'Steam (PC)' },
  { id: 'kakao', label: 'Kakao (PC)' },
  { id: 'psn', label: 'PlayStation' },
  { id: 'xbox', label: 'Xbox' },
];

export function AdminCenter({
  isAdmin,
  clans,
  config,
  memberCount,
  memberAccountIds,
  protectedMembers,
  auditSignal = 0,
  onSelectClan,
  onClanSlugChanged,
  onClanDeleted,
  onOpenCreateClan,
  onOpenLogin,
  onSelectMember,
  onDataChanged,
}: AdminCenterProps) {
  const [detectIgn, setDetectIgn] = useState('');
  const [manualClanId, setManualClanId] = useState(config.clanId);
  const [bindingBusy, setBindingBusy] = useState(false);

  // Clan profile (display name, slug, shard)
  const [editClanName, setEditClanName] = useState(config.clanName);
  const [editSlug, setEditSlug] = useState(config.slug);
  const [editShard, setEditShard] = useState(config.shard);
  const [savingMeta, setSavingMeta] = useState(false);

  // Multi-clan deck quick actions
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [clanActionBusyId, setClanActionBusyId] = useState<number | null>(null);

  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState('');

  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncStatusMsg, setSyncStatusMsg] = useState('');
  const [syncRuns, setSyncRuns] = useState<SyncRunDTO[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredTeammateDTO[]>([]);
  const [checkingDiscovered, setCheckingDiscovered] = useState(false);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);

  // Threshold & score weight form
  const [activeDays, setActiveDays] = useState(String(config.activeDaysThreshold));
  const [warningDays, setWarningDays] = useState(String(config.warningDaysThreshold));
  const [criticalDays, setCriticalDays] = useState(String(config.criticalDaysThreshold));
  const [matchW, setMatchW] = useState(String(config.scoreMatchWeight));
  const [hourW, setHourW] = useState(String(config.scoreHourWeight));
  const [squadW, setSquadW] = useState(String(config.scoreSquadBonus));
  const [showFunBoard, setShowFunBoard] = useState<boolean>(config.showFunBoard);
  const [savingCfg, setSavingCfg] = useState(false);
  const [auditRefreshTick, setAuditRefreshTick] = useState(0);

  const activeClanMemberIds = useMemo(() => new Set(memberAccountIds), [memberAccountIds]);
  const bumpAuditRefresh = useCallback(() => setAuditRefreshTick((n) => n + 1), []);

  useEffect(() => {
    setManualClanId(config.clanId);
    setEditClanName(config.clanName);
    setEditSlug(config.slug);
    setEditShard(config.shard);
    setActiveDays(String(config.activeDaysThreshold));
    setWarningDays(String(config.warningDaysThreshold));
    setCriticalDays(String(config.criticalDaysThreshold));
    setMatchW(String(config.scoreMatchWeight));
    setHourW(String(config.scoreHourWeight));
    setSquadW(String(config.scoreSquadBonus));
    setShowFunBoard(config.showFunBoard);
    setImportSummary('');
    setConfirmDeleteId(null);
  }, [config]);

  const loadAdminAux = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const [runsRes, discRes] = await Promise.all([
        api.getSyncRuns(config.id),
        api.getDiscoveredTeammates(config.id),
      ]);
      setSyncRuns(runsRes.runs);
      setDiscovered(discRes.items);
    } catch {
      // ignore transient error
    }
  }, [isAdmin, config.id]);

  useEffect(() => {
    loadAdminAux();
  }, [loadAdminAux]);

  if (!isAdmin) {
    return (
      <Card className="bento-surface mt-5 flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
        <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-amber-500/12 text-amber-600 dark:bg-amber-400/12 dark:text-amber-300">
          <Settings className="h-7 w-7" />
        </div>
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">战队配置与同步中心（仅管理员可用）</h3>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          登录后可新增或切换管理多个战队、批量导入成员、手动同步数据、确认同排队友、维护内部保护名单及查看管理员操作日志。
        </p>
        <Button className="mt-5" variant="primary" size="sm" onPress={onOpenLogin}>
          <Lock className="h-3.5 w-3.5" />
          管理员登录
        </Button>
      </Card>
    );
  }

  async function handleCopyClanLink(slug: string, name: string) {
    const shareUrl = `${window.location.origin}/?clan=${encodeURIComponent(slug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedSlug(slug);
      toast.success(`已复制「${name}」直达链接`);
      window.setTimeout(() => setCopiedSlug((cur) => (cur === slug ? null : cur)), 1800);
    } catch {
      toast.info(`直达链接：${shareUrl}`);
    }
  }

  async function handleSetDefaultClan(clan: ClanListItemDTO) {
    if (clanActionBusyId !== null) return;
    setClanActionBusyId(clan.id);
    try {
      await api.updateClan(clan.id, { isDefault: true });
      toast.success(`已将「${clan.clanName}」设为默认首页战队`);
      bumpAuditRefresh();
      await onDataChanged();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '设置默认战队失败');
    } finally {
      setClanActionBusyId(null);
    }
  }

  async function handleDeleteClan(clan: ClanListItemDTO) {
    if (confirmDeleteId !== clan.id) {
      setConfirmDeleteId(clan.id);
      return;
    }
    if (clanActionBusyId !== null) return;
    setClanActionBusyId(clan.id);
    try {
      const res = await api.deleteClan(clan.id);
      toast.success(`已删除战队「${clan.clanName}」及其专属数据`);
      setConfirmDeleteId(null);
      bumpAuditRefresh();
      if (clan.id === config.id) {
        onClanDeleted(res.fallbackClanSlug);
      } else {
        await onDataChanged();
      }
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '删除战队失败');
    } finally {
      setClanActionBusyId(null);
    }
  }

  async function handleSaveClanMeta(e: React.FormEvent) {
    e.preventDefault();
    if (savingMeta) return;
    setSavingMeta(true);
    try {
      const res = await api.updateClan(config.id, {
        clanName: editClanName.trim(),
        slug: editSlug.trim(),
        shard: editShard,
      });
      toast.success('战队基础信息与直达链接已更新');
      bumpAuditRefresh();
      if (res.clan && res.clan.slug !== config.slug) {
        onClanSlugChanged(res.clan.slug);
      } else {
        await onDataChanged();
      }
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '保存基础信息失败');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleDetectClan(e: React.FormEvent) {
    e.preventDefault();
    if (!detectIgn.trim()) return;
    setBindingBusy(true);
    try {
      const res = await api.detectClanByPlayer(detectIgn.trim(), config.id);
      toast.success(
        `已从 ${res.matchedPlayer} 识别并绑定 [${res.clan.clanTag}] ${res.clan.clanName}`
      );
      setDetectIgn('');
      bumpAuditRefresh();
      await onDataChanged();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '自动识别失败');
    } finally {
      setBindingBusy(false);
    }
  }

  async function handleBindClanId(e: React.FormEvent) {
    e.preventDefault();
    if (!manualClanId.trim()) return;
    setBindingBusy(true);
    try {
      const res = await api.bindClanId(manualClanId.trim(), config.id);
      toast.success(`已校验并绑定战队 [${res.clan.clanTag}] ${res.clan.clanName}`);
      bumpAuditRefresh();
      await onDataChanged();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '绑定失败');
    } finally {
      setBindingBusy(false);
    }
  }

  async function handleImportMembers() {
    const lines = importText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      toast.warning('请先输入至少一个 PUBG Steam 游戏 ID');
      return;
    }
    setImporting(true);
    setImportSummary('');
    try {
      const res = await api.importMembers(lines, config.id);
      const parts = [
        `新增 ${res.added.length} 人`,
        res.updated.length > 0 ? `更新 ${res.updated.length} 人` : '',
        res.matchesQueued > 0 ? `入队 ${res.matchesQueued} 场待解析对局` : '',
        res.notFound.length > 0 ? `未找到：${res.notFound.join(', ')}` : '',
        res.rateLimited ? '触发限流，剩余请稍后继续' : '',
      ].filter(Boolean);
      const msg = parts.join(' · ');
      setImportSummary(msg);
      bumpAuditRefresh();
      if (res.added.length > 0 || res.updated.length > 0) {
        setImportText('');
        toast.success(msg);
        await onDataChanged();
        await loadAdminAux();
      } else {
        toast.warning(msg);
      }
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
    }
  }

  async function handleRunIncrementalSync(forcePlayers = false, scope: 'clan' | 'all' = 'clan') {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress(12);
    setSyncStatusMsg(scope === 'all' ? '正在启动全站多战队同步…' : `正在同步「${config.clanName}」…`);
    try {
      let totalPlayers = 0;
      let totalFetched = 0;
      let totalEvents = 0;

      // Capture a single force cutoff so multi-step force refresh advances across the clan without re-syncing fresh rows
      const forceBefore = forcePlayers ? new Date().toISOString() : undefined;

      // Loop up to 6 steps per click so queue drains rapidly while staying within CF limits
      for (let step = 1; step <= 6; step++) {
        setSyncStatusMsg(`正在同步第 ${step} 批数据…`);
        const res = await api.runSyncStep({
          forcePlayers,
          forceBefore,
          clan: scope === 'clan' ? config.id : undefined,
          scope,
          auditLog: step === 1,
        });
        totalPlayers += res.playersSynced;
        totalFetched += res.matchesFetched;
        totalEvents += res.eventsCreated;
        const pct =
          res.pendingMatchesRemaining === 0 && res.staleMembersRemaining === 0
            ? 100
            : Math.min(92, step * 16 + 10);
        setSyncProgress(pct);
        setSyncStatusMsg(res.message);

        if (res.status === 'rate_limited' || res.status === 'error') {
          if (res.status === 'rate_limited') toast.warning(res.message);
          else toast.danger(res.message);
          break;
        }
        if (res.pendingMatchesRemaining === 0 && res.staleMembersRemaining === 0) {
          break;
        }
        if (res.playersSynced === 0 && res.matchesFetched === 0) {
          break;
        }
      }

      setSyncProgress(100);
      toast.success(
        `同步完成：更新成员 ${totalPlayers}，解析对局 ${totalFetched}${
          totalEvents > 0 ? `，合成动态 ${totalEvents} 条` : ''
        }`
      );
      await onDataChanged();
      await loadAdminAux();
      bumpAuditRefresh();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '同步执行失败');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingCfg(true);
    try {
      await api.updateConfig(
        {
          activeDaysThreshold: Number(activeDays) || 3,
          warningDaysThreshold: Number(warningDays) || 10,
          criticalDaysThreshold: Number(criticalDays) || 30,
          scoreMatchWeight: Number(matchW) || 4,
          scoreHourWeight: Number(hourW) || 6,
          scoreSquadBonus: Number(squadW) || 3,
          showFunBoard,
        },
        config.id
      );
      toast.success(`已保存「${config.clanName}」的考勤阈值与展示配置`);
      bumpAuditRefresh();
      await onDataChanged();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingCfg(false);
    }
  }

  async function handleCheckDiscovered() {
    setCheckingDiscovered(true);
    try {
      const res = await api.checkDiscoveredClan(config.id);
      toast.success(`已检测 ${res.checked} 位疑似队友的战队归属`);
      bumpAuditRefresh();
      await loadAdminAux();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '检测失败');
    } finally {
      setCheckingDiscovered(false);
    }
  }

  async function handleAdoptDiscovered(item: DiscoveredTeammateDTO) {
    if (adoptingId) return;
    setAdoptingId(item.accountId);
    try {
      const res = await api.adoptDiscovered(item.accountId, config.id);
      if (res.sync?.status === 'rate_limited') {
        toast.warning(`已将 ${item.lastName} 加入「${config.clanName}」（触发限流，稍后自动同步）`);
      } else if (res.sync && res.sync.matchesFetched > 0) {
        toast.success(`已加入 ${item.lastName}，自动同步 ${res.sync.matchesFetched} 场近期对局`);
      } else if (res.sync && res.sync.playersSynced > 0) {
        toast.success(`已加入 ${item.lastName} 并读取最新状态`);
      } else {
        toast.success(`已将 ${item.lastName} 加入「${config.clanName}」监控名单`);
      }
      await onDataChanged();
      await loadAdminAux();
      bumpAuditRefresh();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '添加失败');
    } finally {
      setAdoptingId(null);
    }
  }

  async function handleDismissDiscovered(accountId: string) {
    try {
      await api.dismissDiscovered(accountId, config.id);
      bumpAuditRefresh();
      await loadAdminAux();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '操作失败');
    }
  }

  return (
    <div className="mt-5 space-y-5">
      {/* 0. MULTI-CLAN PORTFOLIO DECK */}
      <Card className="bento-surface bento-gold-top rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Layers className="h-4 w-4 text-amber-500 dark:text-amber-400" />
            <span>多战队管理（共 {clans.length} 个战队）</span>
          </div>
          <div className="font-mono-num flex flex-wrap items-center gap-2.5 text-xs">
            <Chip
              size="sm"
              variant="soft"
              color={config.apiConfigured ? 'success' : 'danger'}
            >
              {config.apiConfigured ? 'PUBG API Key 已配置' : '未配置 PUBG_API_KEY'}
            </Chip>
            <Chip size="sm" variant="soft" color="default">
              配额 {config.rateLimitRemaining ?? config.rateLimitLimit}/{config.rateLimitLimit} RPM
            </Chip>
            <Button size="sm" variant="primary" onPress={onOpenCreateClan}>
              <Plus className="h-3.5 w-3.5" />
              新增战队
            </Button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {clans.map((c) => {
            const isCurrent = c.id === config.id;
            const isConfirmingDel = confirmDeleteId === c.id;
            const isBusy = clanActionBusyId === c.id;

            return (
              <div
                key={c.id}
                role="button"
                tabIndex={0}
                onClick={() => !isCurrent && onSelectClan(c.slug)}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isCurrent) {
                    e.preventDefault();
                    onSelectClan(c.slug);
                  }
                }}
                className={`flex flex-col justify-between gap-3.5 rounded-xl border p-4 text-left transition ${
                  isCurrent
                    ? 'border-amber-500/50 bg-amber-500/[0.08] shadow-[0_0_0_1px_rgba(217,119,6,0.2)] dark:border-amber-400/50 dark:bg-amber-400/[0.07] dark:shadow-[0_0_0_1px_rgba(245,176,20,0.2)]'
                    : 'border-slate-900/[0.09] bg-slate-900/[0.025] hover:border-amber-500/45 hover:bg-amber-500/[0.04] dark:border-white/[0.08] dark:bg-[#0a0e15] dark:hover:border-amber-400/35 dark:hover:bg-white/[0.03] cursor-pointer'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ClanShield tag={c.clanTag} size={34} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {c.clanTag && (
                          <span className="font-mono-num rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                            {c.clanTag}
                          </span>
                        )}
                        <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                          {c.clanName}
                        </span>
                      </div>
                      <div className="font-mono-num mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {c.clanLevel > 0 ? `Lv.${c.clanLevel} · ` : ''}
                        {c.shard.toUpperCase()} · 监控 {c.trackedMemberCount}
                        {c.clanMemberCount > 0 ? ` / ${c.clanMemberCount}` : ''} 人
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isCurrent && (
                      <Chip size="sm" variant="soft" color="warning" className="h-5 px-1.5 text-[10px]">
                        当前管理
                      </Chip>
                    )}
                    {c.isDefault && (
                      <Chip size="sm" variant="soft" color="default" className="h-5 px-1.5 text-[10px]">
                        默认首页
                      </Chip>
                    )}
                  </div>
                </div>

                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.08] pt-2.5 dark:border-white/[0.06]"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => handleCopyClanLink(c.slug, c.clanName)}
                    className="font-mono-num inline-flex items-center gap-1 rounded-md bg-slate-900/[0.05] px-2 py-1 text-[11px] text-slate-700 transition hover:bg-slate-900/[0.09] hover:text-amber-700 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-amber-200 cursor-pointer"
                    title="点击复制直达链接"
                  >
                    {copiedSlug === c.slug ? (
                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Link2 className="h-3 w-3 text-amber-600 dark:text-amber-400/80" />
                    )}
                    <span>?clan={c.slug}</span>
                  </button>

                  <div className="flex items-center gap-1">
                    {!c.isDefault && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px] text-slate-600 dark:text-slate-300"
                        isDisabled={isBusy}
                        onPress={() => handleSetDefaultClan(c)}
                      >
                        <Star className="h-3 w-3" />
                        设为默认
                      </Button>
                    )}
                    {clans.length > 1 && (
                      <Button
                        size="sm"
                        variant={isConfirmingDel ? 'danger-soft' : 'ghost'}
                        className={`h-7 px-2 text-[11px] ${
                          isConfirmingDel ? '' : 'text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400'
                        }`}
                        isDisabled={isBusy}
                        onPress={() => handleDeleteClan(c)}
                      >
                        <Trash2 className="h-3 w-3" />
                        {isConfirmingDel ? '确认删除？' : '删除'}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* 1. ACTIVE CLAN BINDING & BASIC SETTINGS */}
      <Card className="bento-surface rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Link2 className="h-4 w-4 text-amber-500 dark:text-amber-400" />
            <span>
              当前战队绑定与基础设置 ·{' '}
              <span className="text-amber-700 dark:text-amber-300">
                {config.clanTag ? `[${config.clanTag}] ` : ''}
                {config.clanName}
              </span>
            </span>
          </div>
          <Chip size="sm" variant="soft" color={config.clanId ? 'success' : 'warning'}>
            {config.clanId ? '已绑定官方 Clan ID' : '尚未绑定 Clan ID'}
          </Chip>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <form onSubmit={handleDetectClan} className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                方式一：输入任意一位在队成员的游戏 ID 自动识别（推荐）
              </Label>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <Input
                  value={detectIgn}
                  onChange={(e) => setDetectIgn(e.target.value)}
                  placeholder="输入任意在队成员的游戏 ID（区分大小写）"
                  fullWidth
                />
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={bindingBusy || !detectIgn.trim()}
                  className="shrink-0"
                >
                  自动识别战队
                </Button>
              </div>
            </form>

            <form onSubmit={handleBindClanId} className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                方式二：直接填写 PUBG Clan ID
              </Label>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <Input
                  value={manualClanId}
                  onChange={(e) => setManualClanId(e.target.value)}
                  placeholder="clan.xxxxxxxxxxxxxxxxxxxxxxxx"
                  className="font-mono-num"
                  fullWidth
                />
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={bindingBusy || !manualClanId.trim()}
                  className="shrink-0"
                >
                  校验并绑定
                </Button>
              </div>
            </form>

            {/* Editable display name, URL slug & platform shard */}
            <form
              onSubmit={handleSaveClanMeta}
              className="grid grid-cols-1 gap-4 border-t border-slate-900/[0.08] pt-5 dark:border-white/[0.08] sm:grid-cols-12"
            >
              <div className="space-y-1.5 sm:col-span-4">
                <Label className="text-xs text-slate-500 dark:text-slate-400">战队显示名称</Label>
                <Input
                  value={editClanName}
                  onChange={(e) => setEditClanName(e.target.value)}
                  placeholder="战队名称"
                  fullWidth
                />
              </div>
              <div className="space-y-1.5 sm:col-span-4">
                <Label className="text-xs text-slate-500 dark:text-slate-400">直达链接标识 (?clan=)</Label>
                <Input
                  value={editSlug}
                  onChange={(e) =>
                    setEditSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                  }
                  placeholder="如 main-team"
                  className="font-mono-num"
                  fullWidth
                />
              </div>
              <div className="space-y-1.5 sm:col-span-4">
                <Label className="text-xs text-slate-500 dark:text-slate-400">游戏平台</Label>
                <Select
                  aria-label="游戏平台"
                  value={editShard}
                  onChange={(v) => v && setEditShard(String(v))}
                  fullWidth
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {SHARD_OPTIONS.map((opt) => (
                        <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                          {opt.label}
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
              <div className="pt-1 sm:col-span-12">
                <Button
                  type="submit"
                  size="md"
                  variant="primary"
                  isDisabled={savingMeta || !editClanName.trim() || editSlug.trim().length < 2}
                >
                  {savingMeta ? '保存中…' : '保存名称 / 链接标识 / 平台'}
                </Button>
              </div>
            </form>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-amber-500/30 bg-slate-900/[0.025] p-5 dark:border-amber-400/25 dark:bg-[#0a0e15] lg:col-span-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <ClanShield tag={config.clanTag} size={40} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{config.clanName}</div>
                  <div className="font-mono-num truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {config.clanId || '尚未绑定 Clan ID'}
                  </div>
                </div>
              </div>
              <Chip size="sm" variant="soft" color={config.clanId ? 'success' : 'warning'}>
                {config.clanId ? '已绑定' : '未绑定'}
              </Chip>
            </div>

            <div className="rounded-lg border border-slate-900/[0.08] bg-white px-3 py-2 text-[11.5px] text-slate-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-400">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono-num text-slate-700 dark:text-slate-300">
                  /?clan={config.slug}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyClanLink(config.slug, config.clanName)}
                  className="shrink-0 font-medium text-amber-700 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200 cursor-pointer"
                >
                  复制分享链接
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 border-t border-slate-900/[0.08] pt-3 dark:border-white/[0.07]">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">战队等级</div>
                <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                  Lv.{config.clanLevel}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">官方总人数</div>
                <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                  {config.clanMemberCount} 人
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">已录入监控</div>
                <div className="font-mono-num text-sm font-bold text-amber-600 dark:text-amber-300">
                  {memberCount} 人
                </div>
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* 2. INCREMENTAL SYNC ENGINE & BATCH IMPORT */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="bento-surface flex flex-col gap-5 rounded-2xl p-5 sm:p-6 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <RefreshCw className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>数据同步（{config.clanName}）</span>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">每 5 分钟自动轮询全站战队</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              size="md"
              variant="primary"
              onPress={() => handleRunIncrementalSync(false, 'clan')}
              isDisabled={syncing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? '正在推进同步…' : '立即增量同步'}
            </Button>
            <Button
              size="md"
              variant="secondary"
              onPress={() => handleRunIncrementalSync(true, 'clan')}
              isDisabled={syncing}
            >
              <RotateCw className="h-3.5 w-3.5" />
              强制刷新本队状态
            </Button>
            {clans.length > 1 && (
              <Button
                size="md"
                variant="secondary"
                onPress={() => handleRunIncrementalSync(false, 'all')}
                isDisabled={syncing}
              >
                <Globe className="h-3.5 w-3.5" />
                同步全部战队
              </Button>
            )}
          </div>

          {(syncing || syncStatusMsg) && (
            <div className="space-y-1.5 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] p-3 dark:border-white/[0.07] dark:bg-white/[0.025]">
              <div className="text-xs text-slate-700 dark:text-slate-200">{syncStatusMsg}</div>
              <ProgressBar aria-label="同步进度" value={syncProgress}>
                <ProgressBar.Track>
                  <ProgressBar.Fill />
                </ProgressBar.Track>
              </ProgressBar>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>近期同步日志</span>
              {syncRuns.length > 0 && (
                <span className="font-mono-num text-[11px] font-normal text-slate-500 dark:text-slate-400">
                  最近 {syncRuns.length} 次
                </span>
              )}
            </div>
            {syncRuns.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-4 py-8 text-center text-xs text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.015] dark:text-slate-400">
                暂无同步记录。
              </div>
            ) : (
              <div className="relative flex-1 lg:min-h-[200px]">
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-2 lg:absolute lg:inset-0 lg:max-h-none">
                  {syncRuns.map((r) => {
                    const summaryText = `[${r.managedClanId === null ? '全站' : '本队'}/${r.triggerType}] 成员 ${r.playersSynced} · 对局 ${r.matchesFetched}/${r.matchesQueued} · ${r.message}`;
                    return (
                      <div
                        key={r.id}
                        className="font-mono-num flex items-center justify-between gap-2 rounded-lg bg-slate-900/[0.035] px-3 py-2 text-[11.5px] text-slate-700 dark:bg-white/[0.025] dark:text-slate-300"
                      >
                        <span className="min-w-0 flex-1 truncate" title={summaryText}>
                          {summaryText}
                        </span>
                        <span className="shrink-0 text-slate-500">{formatDateTime(r.finishedAt)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </Card>

        <Card className="bento-surface flex flex-col gap-5 rounded-2xl p-5 sm:p-6 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <UserPlus className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>批量导入成员至「{config.clanName}」</span>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">单次最多 30 人</span>
          </div>

          <div className="space-y-3">
            <TextArea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={4}
              placeholder={'每行一个游戏 ID，可选逗号附带备注，例如：\nPlayerOne, 备注名\nPlayerTwo'}
              className="font-mono-num w-full text-xs"
              fullWidth
            />
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                导入后成员即使改名也会持续追踪历史活跃
              </span>
              <Button
                size="md"
                variant="primary"
                onPress={handleImportMembers}
                isDisabled={importing || !importText.trim()}
              >
                {importing ? '导入查询中…' : '导入并加入本战队'}
              </Button>
            </div>
            {importSummary && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
                {importSummary}
              </div>
            )}
          </div>

          {/* Auto-discovered teammates from squad matches (strictly scoped to current clan) */}
          <div className="flex min-h-0 flex-1 flex-col border-t border-slate-900/[0.08] pt-5 dark:border-white/[0.08]">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                本战队车队对局发现的未录入队友 ({discovered.length})
              </span>
              {discovered.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2.5 text-xs"
                  onPress={handleCheckDiscovered}
                  isDisabled={checkingDiscovered}
                >
                  <SearchCheck className="h-3.5 w-3.5" />
                  {checkingDiscovered ? '检测中…' : '检测战队归属'}
                </Button>
              )}
            </div>

            {discovered.length === 0 ? (
              <div className="flex flex-1 items-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-3.5 py-4 text-xs leading-relaxed text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.015] dark:text-slate-400">
                暂无待确认的同排车友。完成对局同步后，与本战队成员组排过的未录入玩家会出现在此处。
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-2">
                {discovered.slice(0, 8).map((item) => (
                  <div
                    key={item.accountId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <span className="truncate">{item.lastName}</span>
                        {item.inBoundClan && (
                          <Chip size="sm" variant="soft" color="warning" className="h-4 text-[10px]">
                            同属本战队
                          </Chip>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        共开黑 {item.matchesWithClan} 局 · 搭档 {item.sampleClanMates.join(', ')}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2.5 text-xs"
                        isDisabled={adoptingId !== null}
                        onPress={() => handleAdoptDiscovered(item)}
                      >
                        {adoptingId === item.accountId ? '同步中…' : '+ 加入'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        isIconOnly
                        className="h-7 w-7"
                        aria-label="忽略"
                        onPress={() => handleDismissDiscovered(item.accountId)}
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* 3. PER-CLAN THRESHOLDS + PRIVATE ADMIN-ONLY PROTECTED MEMO */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="bento-surface gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              活跃分级阈值与贡献分权重（仅对「{config.clanName}」生效）
            </h3>
          </div>
          <form onSubmit={handleSaveConfig} className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 dark:text-slate-400">活跃上限（天）</Label>
              <Input
                type="text"
                inputMode="numeric"
                value={activeDays}
                onChange={(e) => setActiveDays(e.target.value.replace(/[^\d]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 dark:text-slate-400">预警上限（天）</Label>
              <Input
                type="text"
                inputMode="numeric"
                value={warningDays}
                onChange={(e) => setWarningDays(e.target.value.replace(/[^\d]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 dark:text-slate-400">严重失活阈值（天）</Label>
              <Input
                type="text"
                inputMode="numeric"
                value={criticalDays}
                onChange={(e) => setCriticalDays(e.target.value.replace(/[^\d]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 dark:text-slate-400">单局基础分</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={matchW}
                onChange={(e) => setMatchW(e.target.value.replace(/[^\d.]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 dark:text-slate-400">每小时生存分</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={hourW}
                onChange={(e) => setHourW(e.target.value.replace(/[^\d.]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-slate-500 dark:text-slate-400">同排开黑加成</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={squadW}
                onChange={(e) => setSquadW(e.target.value.replace(/[^\d.]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="col-span-2 sm:col-span-3">
              <div
                className={`rounded-xl border px-4 py-3 transition-colors ${
                  showFunBoard
                    ? 'border-amber-500/35 bg-amber-500/[0.06] dark:border-amber-400/30 dark:bg-amber-400/[0.06]'
                    : 'border-slate-900/10 bg-slate-900/[0.025] dark:border-white/[0.09] dark:bg-black/20'
                }`}
              >
                <Switch
                  size="md"
                  isSelected={showFunBoard}
                  onChange={setShowFunBoard}
                  className="w-full"
                >
                  <Switch.Content className="flex w-full items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Label className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          公开展示「摸鱼趣味榜」
                        </Label>
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                            showFunBoard
                              ? 'border-amber-500/35 bg-amber-500/15 text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200'
                              : 'border-slate-900/10 bg-slate-900/[0.05] text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300'
                          }`}
                        >
                          {showFunBoard ? '已对成员开放' : '已隐藏'}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        在「开黑与趋势」展示战地华佗、百步穿杨、深夜战神等轻松趣味称号（不展示 K/D 等战力内卷榜）
                      </p>
                    </div>
                    <Switch.Control
                      className={`shrink-0 ${
                        showFunBoard
                          ? 'shadow-[0_0_10px_rgba(245,176,20,0.28)]'
                          : 'ring-1 ring-slate-900/15 dark:ring-white/14'
                      }`}
                    >
                      <Switch.Thumb />
                    </Switch.Control>
                  </Switch.Content>
                </Switch>
              </div>
            </div>
            <div className="col-span-2 pt-1 sm:col-span-3">
              <Button type="submit" size="md" variant="primary" isDisabled={savingCfg}>
                {savingCfg ? '保存中…' : '保存本战队配置'}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="bento-surface flex flex-col gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Shield className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>内部免清保护备忘</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">仅管理员可见</span>
          </div>
          {protectedMembers.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-5 py-8 text-center dark:border-white/[0.07] dark:bg-white/[0.015]">
              <Shield className="mb-2 h-5 w-5 text-slate-400/70 dark:text-slate-500/70" />
              <p className="max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                本战队暂无内部保护成员。点击任意成员打开详情抽屉，在底部私密区开启即可（前台不会展示任何标记）。
              </p>
            </div>
          ) : (
            <div className="relative flex-1 lg:min-h-[160px]">
              <div className="max-h-64 space-y-2 overflow-y-auto pr-2 lg:absolute lg:inset-0 lg:max-h-none">
                {protectedMembers.map((pm) => (
                  <button
                    key={pm.accountId}
                    type="button"
                    onClick={() => onSelectMember(pm.accountId)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 text-left transition hover:border-amber-500/45 dark:border-white/[0.06] dark:bg-white/[0.025] dark:hover:border-amber-400/35 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {pm.currentName}{' '}
                        {pm.nickname && (
                          <span className="font-normal text-slate-500 dark:text-slate-400">({pm.nickname})</span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {pm.exemptReason || '已内部报备'}
                      </div>
                    </div>
                    <span className="font-mono-num shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                      {pm.exemptUntil ? `至 ${pm.exemptUntil}` : '长期'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>
      {/* 4. GLOBAL TACTICAL MAP MARKERS AUTO-SYNC */}
      <AdminMapMarkersSyncCard onMutated={bumpAuditRefresh} />

      {/* 5. ADMIN OPERATION AUDIT LOGS (READ-ONLY) */}
      <AdminAuditLogPanel
        config={config}
        clanCount={clans.length}
        refreshKey={auditSignal + auditRefreshTick}
        activeClanMemberIds={activeClanMemberIds}
        onSelectMember={onSelectMember}
      />
    </div>
  );
}
