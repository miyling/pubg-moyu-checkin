import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Square,
  Star,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { isExemptionExpired } from '../../shared/member-exemption';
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

const IMPORT_CHUNK_SIZE = 30;

interface ParsedImportLine {
  raw: string;
  name: string;
}

function parseUniqueImportLines(text: string): ParsedImportLine[] {
  const seen = new Set<string>();
  const out: ParsedImportLine[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const first = trimmed.split(/[,\t，|]/)[0]?.trim() ?? '';
    if (!first) continue;
    const key = first.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ raw: trimmed, name: first });
  }
  return out;
}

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
  const [importProgress, setImportProgress] = useState(0);
  const [importStatusMsg, setImportStatusMsg] = useState('');
  const [importSummary, setImportSummary] = useState('');
  const [lastNotFoundNames, setLastNotFoundNames] = useState<string[]>([]);
  const importAbortRef = useRef(false);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncStatusMsg, setSyncStatusMsg] = useState('');
  const [resumeForceState, setResumeForceState] = useState<{
    forceBefore: string;
    remaining: number;
  } | null>(null);
  const syncAbortRef = useRef(false);
  const [syncRuns, setSyncRuns] = useState<SyncRunDTO[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredTeammateDTO[]>([]);
  const [checkingDiscovered, setCheckingDiscovered] = useState(false);
  const [adoptingId, setAdoptingId] = useState<string | null>(null);
  const [discoveredBatchBusy, setDiscoveredBatchBusy] = useState(false);
  const [confirmDismissOutsiders, setConfirmDismissOutsiders] = useState(false);
  const [exemptBusyId, setExemptBusyId] = useState<string | null>(null);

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

  const parsedImportLines = useMemo(() => parseUniqueImportLines(importText), [importText]);
  const importChunkCount = Math.ceil(parsedImportLines.length / IMPORT_CHUNK_SIZE);

  const discoveredStats = useMemo(() => {
    const inBound = discovered.filter((d) => d.inBoundClan);
    const outsiders = discovered.filter((d) => Boolean(d.checkedAt) && !d.inBoundClan);
    const unchecked = discovered.filter((d) => !d.checkedAt);
    return { inBound, outsiders, unchecked };
  }, [discovered]);

  const expiredProtectedMembers = useMemo(
    () => protectedMembers.filter((pm) => isExemptionExpired(pm.exemptUntil)),
    [protectedMembers]
  );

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
    setLastNotFoundNames([]);
    setConfirmDeleteId(null);
    setConfirmDismissOutsiders(false);
  }, [config]);

  useEffect(() => {
    setResumeForceState(null);
  }, [config.id]);

  useEffect(() => {
    return () => {
      importAbortRef.current = true;
      syncAbortRef.current = true;
    };
  }, []);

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

  function handleImportFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) {
        toast.warning('所选文件内容为空');
        return;
      }
      setImportText((prev) => (prev.trim() ? `${prev.trim()}\n${content.trim()}` : content.trim()));
      const count = parseUniqueImportLines(content).length;
      toast.success(`已载入 ${file.name}（识别 ${count} 个唯一游戏 ID）`);
    };
    reader.onerror = () => toast.danger('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }

  async function handleImportMembers() {
    const initialQueue = parseUniqueImportLines(importText);
    if (initialQueue.length === 0) {
      toast.warning('请先输入至少一个 PUBG Steam 游戏 ID');
      return;
    }

    importAbortRef.current = false;
    setImporting(true);
    setImportSummary('');
    setLastNotFoundNames([]);
    setImportProgress(5);

    const totalCount = initialQueue.length;
    const totalBatches = Math.max(1, Math.ceil(totalCount / IMPORT_CHUNK_SIZE));
    const totalAdded: string[] = [];
    const totalUpdated: string[] = [];
    const totalNotFound: string[] = [];
    let totalMatchesQueued = 0;
    let remaining: ParsedImportLine[] = [...initialQueue];
    let batchNo = 0;
    let stoppedByUser = false;
    let failedMsg = '';

    try {
      while (remaining.length > 0 && !importAbortRef.current) {
        batchNo++;
        const chunk = remaining.slice(0, IMPORT_CHUNK_SIZE);
        const tail = remaining.slice(IMPORT_CHUNK_SIZE);
        const processedBefore = totalCount - remaining.length;
        setImportStatusMsg(
          `正在导入第 ${Math.min(batchNo, totalBatches)}/${Math.max(batchNo, totalBatches)} 批（${processedBefore + 1}–${processedBefore + chunk.length} / ${totalCount}）…`
        );

        const res = await api.importMembers(
          chunk.map((item) => item.raw),
          config.id,
          { batchIndex: batchNo, totalBatches: Math.max(batchNo, totalBatches) }
        );

        totalAdded.push(...res.added);
        totalUpdated.push(...res.updated);
        totalNotFound.push(...res.notFound);
        totalMatchesQueued += res.matchesQueued;

        const skippedLower = new Set((res.skipped ?? []).map((n) => n.toLowerCase()));
        const skippedInChunk = chunk.filter((item) => skippedLower.has(item.name.toLowerCase()));
        remaining = [...skippedInChunk, ...tail];

        const doneCount = totalCount - remaining.length;
        setImportProgress(Math.min(99, Math.max(8, Math.round((doneCount / totalCount) * 100))));

        if (res.rateLimited && remaining.length > 0) {
          const nowSec = Math.floor(Date.now() / 1000);
          const waitSec =
            res.rateLimitReset && res.rateLimitReset > nowSec
              ? Math.min(68, Math.max(5, res.rateLimitReset - nowSec + 2))
              : 62;
          for (let sec = waitSec; sec > 0; sec--) {
            if (importAbortRef.current) {
              stoppedByUser = true;
              break;
            }
            setImportStatusMsg(
              `触发 PUBG 10 RPM 限流，${sec} 秒后自动继续剩余 ${remaining.length} 人（已完成 ${doneCount}/${totalCount}）…`
            );
            await new Promise((resolve) => window.setTimeout(resolve, 1000));
          }
          if (stoppedByUser) break;
        }
      }
      if (importAbortRef.current) stoppedByUser = true;
    } catch (err) {
      failedMsg = err instanceof Error ? err.message : '导入失败';
      toast.danger(failedMsg);
    } finally {
      setImporting(false);
      setImportProgress(remaining.length === 0 ? 100 : Math.round(((totalCount - remaining.length) / totalCount) * 100));
      setImportStatusMsg('');
    }

    const parts = [
      `新增 ${totalAdded.length} 人`,
      totalUpdated.length > 0 ? `更新 ${totalUpdated.length} 人` : '',
      totalMatchesQueued > 0 ? `入队 ${totalMatchesQueued} 场待解析对局` : '',
      totalNotFound.length > 0
        ? `未找到 ${totalNotFound.length} 人：${totalNotFound.slice(0, 8).join(', ')}${totalNotFound.length > 8 ? ' 等' : ''}`
        : '',
      remaining.length > 0 ? `剩余 ${remaining.length} 人已保留在输入框` : '',
      stoppedByUser ? '已手动停止' : '',
      failedMsg ? `中断原因：${failedMsg}` : '',
    ].filter(Boolean);
    const msg = parts.join(' · ');
    setImportSummary(msg);
    setLastNotFoundNames(totalNotFound);

    if (remaining.length > 0) {
      setImportText(remaining.map((item) => item.raw).join('\n'));
    } else if (totalAdded.length > 0 || totalUpdated.length > 0) {
      setImportText('');
    }

    if (totalAdded.length > 0 || totalUpdated.length > 0) {
      bumpAuditRefresh();
      if (!failedMsg) {
        if (remaining.length > 0) toast.warning(msg);
        else toast.success(msg);
      }
      await onDataChanged();
      await loadAdminAux();
    } else if (!failedMsg) {
      toast.warning(msg);
    }
  }

  async function handleRunIncrementalSync(
    forcePlayers = false,
    scope: 'clan' | 'all' = 'clan',
    resumeCursor?: string
  ) {
    if (syncing) return;
    syncAbortRef.current = false;
    setSyncing(true);
    setSyncProgress(10);
    setSyncStatusMsg(
      resumeCursor
        ? `正在继续刷新「${config.clanName}」剩余成员…`
        : scope === 'all'
          ? '正在启动全站多战队同步…'
          : `正在同步「${config.clanName}」…`
    );
    try {
      let totalPlayers = 0;
      let totalFetched = 0;
      let totalEvents = 0;
      let lastStaleRemaining = 0;
      let latestPct = 10;

      // Preserve force cutoff when resuming, or capture one fresh cutoff for a new force pass
      const forceBefore = forcePlayers ? resumeCursor || new Date().toISOString() : undefined;
      const maxSteps = forcePlayers
        ? Math.min(15, Math.max(6, Math.ceil(Math.max(memberCount, 10) / 10) + 1))
        : 6;

      for (let step = 1; step <= maxSteps; step++) {
        if (syncAbortRef.current) {
          setSyncStatusMsg('已手动停止同步');
          break;
        }
        setSyncStatusMsg(`正在同步第 ${step}/${maxSteps} 批数据…`);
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
        lastStaleRemaining = res.staleMembersRemaining;

        const pct =
          res.pendingMatchesRemaining === 0 && res.staleMembersRemaining === 0
            ? 100
            : Math.min(94, Math.round((step / maxSteps) * 85) + 10);
        latestPct = pct;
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

      if (forcePlayers && scope === 'clan' && forceBefore) {
        if (lastStaleRemaining > 0) {
          setResumeForceState({ forceBefore, remaining: lastStaleRemaining });
        } else {
          setResumeForceState(null);
        }
      }

      setSyncProgress(lastStaleRemaining === 0 ? 100 : latestPct);
      toast.success(
        `同步完成：更新成员 ${totalPlayers}，解析对局 ${totalFetched}${
          totalEvents > 0 ? `，合成动态 ${totalEvents} 条` : ''
        }${lastStaleRemaining > 0 && forcePlayers ? `（剩余 ${lastStaleRemaining} 人可继续刷新）` : ''}`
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
    setConfirmDismissOutsiders(false);
    try {
      const res = await api.checkDiscoveredClan(config.id);
      const tail =
        res.uncheckedRemaining > 0
          ? `（还有 ${res.uncheckedRemaining} 位未检测）`
          : '（全部候选均已检测）';
      toast.success(
        `已完成 ${res.checked} 位归属检测${res.inBoundCount > 0 ? `，命中 ${res.inBoundCount} 名本队成员` : ''} ${tail}`
      );
      bumpAuditRefresh();
      await loadAdminAux();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '检测失败');
    } finally {
      setCheckingDiscovered(false);
    }
  }

  async function handleBatchAdoptInBound() {
    if (discoveredBatchBusy || discoveredStats.inBound.length === 0) return;
    setDiscoveredBatchBusy(true);
    try {
      const res = await api.batchDiscovered({ action: 'adopt', mode: 'in_bound' }, config.id);
      toast.success(`已一键采纳 ${res.count} 名本战队成员加入监控名单`);
      await onDataChanged();
      await loadAdminAux();
      bumpAuditRefresh();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '批量采纳失败');
    } finally {
      setDiscoveredBatchBusy(false);
    }
  }

  async function handleBatchDismissOutsiders() {
    if (discoveredBatchBusy || discoveredStats.outsiders.length === 0) return;
    if (!confirmDismissOutsiders) {
      setConfirmDismissOutsiders(true);
      return;
    }
    setDiscoveredBatchBusy(true);
    try {
      const res = await api.batchDiscovered({ action: 'dismiss', mode: 'outsiders' }, config.id);
      toast.success(`已批量忽略 ${res.count} 名已确认非本队路人`);
      setConfirmDismissOutsiders(false);
      await loadAdminAux();
      bumpAuditRefresh();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '批量忽略失败');
    } finally {
      setDiscoveredBatchBusy(false);
    }
  }

  async function handleCancelProtectedMember(accountId: string, name: string) {
    if (exemptBusyId) return;
    setExemptBusyId(accountId);
    try {
      await api.updateMember(
        accountId,
        { isExempt: false, exemptReason: '', exemptUntil: '' },
        config.id
      );
      toast.success(`已取消 ${name} 的免清保护`);
      bumpAuditRefresh();
      await onDataChanged();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '取消保护失败');
    } finally {
      setExemptBusyId(null);
    }
  }

  async function handleClearExpiredExemptions() {
    if (exemptBusyId || expiredProtectedMembers.length === 0) return;
    setExemptBusyId('__expired__');
    try {
      const res = await api.batchMembers(
        {
          action: 'set_exempt',
          accountIds: expiredProtectedMembers.map((m) => m.accountId),
          isExempt: false,
        },
        config.id
      );
      toast.success(`已清理 ${res.count} 条已过期的免清保护记录`);
      bumpAuditRefresh();
      await onDataChanged();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '清理失败');
    } finally {
      setExemptBusyId(null);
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

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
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
            {resumeForceState ? (
              <Button
                size="md"
                variant="primary"
                onPress={() =>
                  handleRunIncrementalSync(true, 'clan', resumeForceState.forceBefore)
                }
                isDisabled={syncing}
              >
                <RotateCw className="h-3.5 w-3.5" />
                继续刷新剩余 {resumeForceState.remaining} 人
              </Button>
            ) : (
              <Button
                size="md"
                variant="secondary"
                onPress={() => handleRunIncrementalSync(true, 'clan')}
                isDisabled={syncing}
              >
                <RotateCw className="h-3.5 w-3.5" />
                强制刷新本队状态
              </Button>
            )}
            {resumeForceState && !syncing && (
              <Button
                size="md"
                variant="secondary"
                onPress={() => handleRunIncrementalSync(true, 'clan')}
              >
                重新全队强制刷新
              </Button>
            )}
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
            {syncing && (
              <Button
                size="md"
                variant="danger-soft"
                onPress={() => {
                  syncAbortRef.current = true;
                }}
              >
                <Square className="h-3 w-3" />
                停止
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <UserPlus className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>批量导入成员至「{config.clanName}」</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={importFileRef}
                type="file"
                accept=".txt,.csv,text/plain,text/csv"
                className="hidden"
                onChange={handleImportFileSelected}
              />
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5 text-xs"
                isDisabled={importing}
                onPress={() => importFileRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                载入 .txt/.csv
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            <TextArea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={4}
              placeholder={'每行一个游戏 ID，可选逗号附带备注（不限人数，超 30 人自动分批并限流续传）：\nPlayerOne, 备注名\nPlayerTwo'}
              className="font-mono-num w-full text-xs"
              fullWidth
            />
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                {parsedImportLines.length > 0
                  ? `已识别 ${parsedImportLines.length} 个唯一 ID${
                      importChunkCount > 1
                        ? ` · 将自动分 ${importChunkCount} 批导入（每批 ${IMPORT_CHUNK_SIZE} 人）`
                        : ''
                    }`
                  : '支持任意人数粘贴或文件载入，导入后改名仍可持续追踪'}
              </span>
              <div className="flex items-center gap-2">
                {importing && (
                  <Button
                    size="md"
                    variant="danger-soft"
                    onPress={() => {
                      importAbortRef.current = true;
                    }}
                  >
                    <Square className="h-3 w-3" />
                    停止导入
                  </Button>
                )}
                <Button
                  size="md"
                  variant="primary"
                  onPress={handleImportMembers}
                  isDisabled={importing || parsedImportLines.length === 0}
                >
                  {importing
                    ? '分批导入中…'
                    : parsedImportLines.length > IMPORT_CHUNK_SIZE
                      ? `分 ${importChunkCount} 批导入 (${parsedImportLines.length} 人)`
                      : '导入并加入本战队'}
                </Button>
              </div>
            </div>
            {(importing || importStatusMsg) && (
              <div className="space-y-1.5 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] p-3 dark:border-white/[0.07] dark:bg-white/[0.025]">
                <div className="text-xs text-slate-700 dark:text-slate-200">{importStatusMsg}</div>
                <ProgressBar aria-label="导入进度" value={importProgress}>
                  <ProgressBar.Track>
                    <ProgressBar.Fill />
                  </ProgressBar.Track>
                </ProgressBar>
              </div>
            )}
            {importSummary && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
                <span className="min-w-0 flex-1">{importSummary}</span>
                {lastNotFoundNames.length > 0 && !importing && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-6 shrink-0 px-2 text-[11px]"
                    onPress={() => {
                      setImportText(lastNotFoundNames.join('\n'));
                      setLastNotFoundNames([]);
                    }}
                  >
                    回填未找到 ({lastNotFoundNames.length})
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Auto-discovered teammates from squad matches (strictly scoped to current clan) */}
          <div className="flex min-h-0 flex-1 flex-col border-t border-slate-900/[0.08] pt-5 dark:border-white/[0.08]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                本战队车队对局发现的未录入队友 ({discovered.length})
              </span>
              {discovered.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onPress={handleCheckDiscovered}
                    isDisabled={checkingDiscovered || discoveredBatchBusy}
                  >
                    <SearchCheck className="h-3.5 w-3.5" />
                    {checkingDiscovered
                      ? '检测中…'
                      : discoveredStats.unchecked.length > 0
                        ? `检测归属 (未检 ${discoveredStats.unchecked.length})`
                        : '复检归属'}
                  </Button>
                  {discoveredStats.inBound.length > 0 && (
                    <Button
                      size="sm"
                      variant="primary"
                      className="h-7 px-2.5 text-xs"
                      onPress={handleBatchAdoptInBound}
                      isDisabled={discoveredBatchBusy || checkingDiscovered}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      一键采纳本队 ({discoveredStats.inBound.length})
                    </Button>
                  )}
                  {discoveredStats.outsiders.length > 0 && (
                    <Button
                      size="sm"
                      variant={confirmDismissOutsiders ? 'danger-soft' : 'ghost'}
                      className="h-7 px-2.5 text-xs"
                      onPress={handleBatchDismissOutsiders}
                      isDisabled={discoveredBatchBusy || checkingDiscovered}
                    >
                      <X className="h-3.5 w-3.5" />
                      {confirmDismissOutsiders
                        ? `确认忽略 ${discoveredStats.outsiders.length} 人？`
                        : `忽略非本队 (${discoveredStats.outsiders.length})`}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {discovered.length === 0 ? (
              <div className="flex flex-1 items-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-3.5 py-4 text-xs leading-relaxed text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.015] dark:text-slate-400">
                暂无待确认的同排车友。完成对局同步后，与本战队成员组排过的未录入玩家会出现在此处。
              </div>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-2">
                {discovered.map((item) => (
                  <div
                    key={item.accountId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <span className="truncate">{item.lastName}</span>
                        {item.inBoundClan ? (
                          <Chip size="sm" variant="soft" color="warning" className="h-4 text-[10px]">
                            同属本战队
                          </Chip>
                        ) : item.checkedAt ? (
                          <Chip size="sm" variant="soft" color="default" className="h-4 text-[10px]">
                            非本队
                          </Chip>
                        ) : (
                          <Chip size="sm" variant="soft" color="accent" className="h-4 text-[10px]">
                            未检测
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
                        isDisabled={adoptingId !== null || discoveredBatchBusy}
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
                        isDisabled={discoveredBatchBusy}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Shield className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>内部免清保护备忘 ({protectedMembers.length})</span>
            </div>
            <div className="flex items-center gap-2">
              {expiredProtectedMembers.length > 0 && (
                <Button
                  size="sm"
                  variant="danger-soft"
                  className="h-7 px-2.5 text-[11px]"
                  isDisabled={exemptBusyId !== null}
                  onPress={handleClearExpiredExemptions}
                >
                  清理已过期 ({expiredProtectedMembers.length})
                </Button>
              )}
              <span className="text-[11px] text-slate-500 dark:text-slate-400">仅管理员可见</span>
            </div>
          </div>
          {protectedMembers.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-5 py-8 text-center dark:border-white/[0.07] dark:bg-white/[0.015]">
              <Shield className="mb-2 h-5 w-5 text-slate-400/70 dark:text-slate-500/70" />
              <p className="max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                本战队暂无内部保护成员。可在总表勾选批量开启，或点击任意成员打开详情抽屉开启（前台完全不可见）。
              </p>
            </div>
          ) : (
            <div className="relative flex-1 lg:min-h-[160px]">
              <div className="max-h-64 space-y-2 overflow-y-auto pr-2 lg:absolute lg:inset-0 lg:max-h-none">
                {protectedMembers.map((pm) => {
                  const expired = isExemptionExpired(pm.exemptUntil);
                  return (
                    <div
                      key={pm.accountId}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectMember(pm.accountId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectMember(pm.accountId);
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                        expired
                          ? 'border-rose-500/30 bg-rose-500/[0.05] hover:border-rose-500/50 dark:border-rose-400/25 dark:bg-rose-500/[0.07]'
                          : 'border-slate-900/[0.08] bg-slate-900/[0.025] hover:border-amber-500/45 dark:border-white/[0.06] dark:bg-white/[0.025] dark:hover:border-amber-400/35'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <span className="truncate">{pm.currentName}</span>
                          {pm.nickname && (
                            <span className="font-normal text-slate-500 dark:text-slate-400">({pm.nickname})</span>
                          )}
                          {expired && (
                            <Chip size="sm" variant="soft" color="danger" className="h-4 px-1 text-[10px]">
                              已过期
                            </Chip>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {pm.exemptReason || '已内部报备'}
                        </div>
                      </div>
                      <div
                        className="flex shrink-0 items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <span
                          className={`font-mono-num text-[11px] ${
                            expired ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {pm.exemptUntil ? `至 ${pm.exemptUntil}` : '长期'}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          isIconOnly
                          className="h-6 w-6 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400"
                          aria-label={`取消 ${pm.currentName} 的免清保护`}
                          isDisabled={exemptBusyId !== null}
                          onPress={() => handleCancelProtectedMember(pm.accountId, pm.currentName)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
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
