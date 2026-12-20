import { useEffect, useState } from 'react';
import {
  Button,
  Card,
  Chip,
  Input,
  Label,
  ProgressBar,
  TextArea,
  toast,
} from '@heroui/react';
import {
  Link2,
  Lock,
  RefreshCw,
  RotateCw,
  SearchCheck,
  Settings,
  Shield,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  ClanConfigDTO,
  DashboardPayload,
  DiscoveredTeammateDTO,
  SyncRunDTO,
} from '../../shared/types';
import { api } from '../api/client';
import { formatDateTime } from '../lib/format';
import { ClanShield } from './ClanShield';

interface AdminCenterProps {
  isAdmin: boolean;
  config: ClanConfigDTO;
  memberCount: number;
  protectedMembers: NonNullable<DashboardPayload['protectedMembers']>;
  onOpenLogin: () => void;
  onSelectMember: (accountId: string) => void;
  onDataChanged: () => Promise<void>;
}

export function AdminCenter({
  isAdmin,
  config,
  memberCount,
  protectedMembers,
  onOpenLogin,
  onSelectMember,
  onDataChanged,
}: AdminCenterProps) {
  const [detectIgn, setDetectIgn] = useState('');
  const [manualClanId, setManualClanId] = useState(config.clanId);
  const [bindingBusy, setBindingBusy] = useState(false);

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
  const [savingCfg, setSavingCfg] = useState(false);

  useEffect(() => {
    setManualClanId(config.clanId);
    setActiveDays(String(config.activeDaysThreshold));
    setWarningDays(String(config.warningDaysThreshold));
    setCriticalDays(String(config.criticalDaysThreshold));
    setMatchW(String(config.scoreMatchWeight));
    setHourW(String(config.scoreHourWeight));
    setSquadW(String(config.scoreSquadBonus));
  }, [config]);

  async function loadAdminAux() {
    if (!isAdmin) return;
    try {
      const [runsRes, discRes] = await Promise.all([
        api.getSyncRuns(),
        api.getDiscoveredTeammates(),
      ]);
      setSyncRuns(runsRes.runs);
      setDiscovered(discRes.items);
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    loadAdminAux();
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <Card className="bento-surface mt-4 flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
        <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-amber-400/12 text-amber-300">
          <Settings className="h-7 w-7" />
        </div>
        <h3 className="text-base font-bold text-slate-100">战队配置与同步中心（仅管理员可用）</h3>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
          登录后可配置战队、批量导入成员、手动同步数据、确认同排队友以及维护内部保护名单。
        </p>
        <Button className="mt-5" variant="primary" size="sm" onPress={onOpenLogin}>
          <Lock className="h-3.5 w-3.5" />
          管理员登录
        </Button>
      </Card>
    );
  }

  async function handleDetectClan(e: React.FormEvent) {
    e.preventDefault();
    if (!detectIgn.trim()) return;
    setBindingBusy(true);
    try {
      const res = await api.detectClanByPlayer(detectIgn.trim());
      toast.success(
        `已从 ${res.matchedPlayer} 识别并绑定 [${res.clan.clanTag}] ${res.clan.clanName}`
      );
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
      const res = await api.bindClanId(manualClanId.trim());
      toast.success(`已校验并绑定战队 [${res.clan.clanTag}] ${res.clan.clanName}`);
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
      const res = await api.importMembers(lines);
      const parts = [
        `新增 ${res.added.length} 人`,
        res.updated.length > 0 ? `更新 ${res.updated.length} 人` : '',
        res.matchesQueued > 0 ? `入队 ${res.matchesQueued} 场待解析对局` : '',
        res.notFound.length > 0 ? `未找到：${res.notFound.join(', ')}` : '',
        res.rateLimited ? '触发限流，剩余请稍后继续' : '',
      ].filter(Boolean);
      const msg = parts.join(' · ');
      setImportSummary(msg);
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

  async function handleRunIncrementalSync(forcePlayers = false) {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress(12);
    setSyncStatusMsg('正在启动同步…');
    try {
      let totalPlayers = 0;
      let totalFetched = 0;
      let totalEvents = 0;

      // Loop up to 6 steps per click so queue drains rapidly while staying within CF limits
      for (let step = 1; step <= 6; step++) {
        setSyncStatusMsg(`正在同步第 ${step} 批数据…`);
        const res = await api.runSyncStep(step === 1 && forcePlayers);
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
      await api.updateConfig({
        activeDaysThreshold: Number(activeDays) || 3,
        warningDaysThreshold: Number(warningDays) || 10,
        criticalDaysThreshold: Number(criticalDays) || 30,
        scoreMatchWeight: Number(matchW) || 4,
        scoreHourWeight: Number(hourW) || 6,
        scoreSquadBonus: Number(squadW) || 3,
      });
      toast.success('活跃阈值与贡献分权重已保存并生效');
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
      const res = await api.checkDiscoveredClan();
      toast.success(`已检测 ${res.checked} 位疑似队友的战队归属`);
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
      const res = await api.adoptDiscovered(item.accountId);
      if (res.sync?.status === 'rate_limited') {
        toast.warning(`已将 ${item.lastName} 加入监控（触发限流，稍后自动同步对局）`);
      } else if (res.sync && res.sync.matchesFetched > 0) {
        toast.success(`已加入 ${item.lastName}，自动同步 ${res.sync.matchesFetched} 场近期对局`);
      } else if (res.sync && res.sync.playersSynced > 0) {
        toast.success(`已加入 ${item.lastName} 并读取最新状态`);
      } else {
        toast.success(`已将 ${item.lastName} 加入监控名单`);
      }
      await onDataChanged();
      await loadAdminAux();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '添加失败');
    } finally {
      setAdoptingId(null);
    }
  }

  async function handleDismissDiscovered(accountId: string) {
    try {
      await api.dismissDiscovered(accountId);
      await loadAdminAux();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '操作失败');
    }
  }

  return (
    <div className="mt-4 space-y-4">
      {/* 1. CLAN ID BINDING & STATUS */}
      <Card className="bento-surface bento-gold-top rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
            <Link2 className="h-4 w-4 text-amber-400" />
            <span>战队绑定与配置（Clan ID）</span>
          </div>
          <div className="font-mono-num flex flex-wrap items-center gap-2 text-xs">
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
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <form onSubmit={handleDetectClan} className="space-y-1.5">
              <Label className="text-xs font-semibold text-slate-200">
                方式一：输入任意一位在队成员的 Steam 游戏 ID 自动识别（推荐）
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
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
              <Label className="text-xs font-semibold text-slate-200">
                方式二：直接填写 PUBG Clan ID
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  value={manualClanId}
                  onChange={(e) => setManualClanId(e.target.value)}
                  placeholder="clan.xxxxxxxxxxxxxxxxxxxxxxxx"
                  className="font-mono-num"
                  fullWidth
                />
                <Button
                  type="submit"
                  variant="secondary"
                  isDisabled={bindingBusy || !manualClanId.trim()}
                  className="shrink-0"
                >
                  校验并绑定
                </Button>
              </div>
            </form>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-400/25 bg-[#0a0e15] p-4 lg:col-span-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <ClanShield tag={config.clanTag} size={40} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-slate-100">{config.clanName}</div>
                  <div className="font-mono-num truncate text-[11px] text-slate-400">
                    {config.clanId || '尚未绑定 Clan ID'}
                  </div>
                </div>
              </div>
              <Chip size="sm" variant="soft" color={config.clanId ? 'success' : 'warning'}>
                {config.clanId ? '已绑定' : '未绑定'}
              </Chip>
            </div>

            <div className="grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-3">
              <div>
                <div className="text-[11px] text-slate-400">战队等级</div>
                <div className="font-mono-num text-sm font-bold text-slate-100">
                  Lv.{config.clanLevel}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">官方总人数</div>
                <div className="font-mono-num text-sm font-bold text-slate-100">
                  {config.clanMemberCount} 人
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">已录入监控</div>
                <div className="font-mono-num text-sm font-bold text-amber-300">
                  {memberCount} 人
                </div>
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* 2. INCREMENTAL SYNC ENGINE & BATCH IMPORT */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="bento-surface rounded-2xl p-5 lg:col-span-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <RefreshCw className="h-4 w-4 text-amber-400" />
              <span>数据同步</span>
            </div>
            <span className="text-xs text-slate-400">每 5 分钟自动运行</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              size="md"
              variant="primary"
              onPress={() => handleRunIncrementalSync(false)}
              isDisabled={syncing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? '正在推进同步…' : '立即增量同步'}
            </Button>
            <Button
              size="md"
              variant="secondary"
              onPress={() => handleRunIncrementalSync(true)}
              isDisabled={syncing}
            >
              <RotateCw className="h-3.5 w-3.5" />
              强制刷新全员状态
            </Button>
          </div>

          {(syncing || syncStatusMsg) && (
            <div className="space-y-1.5 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
              <div className="text-xs text-slate-200">{syncStatusMsg}</div>
              <ProgressBar aria-label="同步进度" value={syncProgress}>
                <ProgressBar.Track>
                  <ProgressBar.Fill />
                </ProgressBar.Track>
              </ProgressBar>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold text-slate-300">近期同步日志</div>
            {syncRuns.length === 0 ? (
              <div className="text-xs text-slate-500">暂无同步记录。</div>
            ) : (
              <div className="space-y-1.5">
                {syncRuns.slice(0, 6).map((r) => (
                  <div
                    key={r.id}
                    className="font-mono-num flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/[0.025] px-3 py-2 text-[11.5px] text-slate-300"
                  >
                    <span className="truncate">
                      [{r.triggerType}] 成员 {r.playersSynced} · 对局 {r.matchesFetched}/
                      {r.matchesQueued} · {r.message}
                    </span>
                    <span className="shrink-0 text-slate-500">{formatDateTime(r.finishedAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        <Card className="bento-surface rounded-2xl p-5 lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <UserPlus className="h-4 w-4 text-amber-400" />
              <span>批量导入成员游戏 ID</span>
            </div>
            <span className="text-xs text-slate-400">单次最多 30 人</span>
          </div>

          <div className="space-y-2">
            <TextArea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={4}
              placeholder={'每行一个 Steam 游戏 ID，可选逗号附带备注，例如：\nPlayerOne, 备注名\nPlayerTwo'}
              className="font-mono-num w-full text-xs"
              fullWidth
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] text-slate-400">
                导入后成员即使改名也会持续追踪历史活跃
              </span>
              <Button
                size="md"
                variant="primary"
                onPress={handleImportMembers}
                isDisabled={importing || !importText.trim()}
              >
                {importing ? '导入查询中…' : '导入并加入监控'}
              </Button>
            </div>
            {importSummary && (
              <div className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
                {importSummary}
              </div>
            )}
          </div>

          {/* Auto-discovered teammates from squad matches */}
          <div className="border-t border-white/[0.07] pt-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-200">
                车队对局自动发现的未录入队友 ({discovered.length})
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
              <div className="text-xs text-slate-500">
                暂无待确认的同排车友。完成对局同步后，与战队成员组排过的未录入玩家会出现在此处。
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {discovered.slice(0, 8).map((item) => (
                  <div
                    key={item.accountId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                        <span className="truncate">{item.lastName}</span>
                        {item.inBoundClan && (
                          <Chip size="sm" variant="soft" color="warning" className="h-4 text-[10px]">
                            同属本战队
                          </Chip>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400">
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

      {/* 3. THRESHOLDS + PRIVATE ADMIN-ONLY PROTECTED MEMO */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="bento-surface rounded-2xl p-5 lg:col-span-7">
          <h3 className="mb-3 text-sm font-bold text-slate-100">活跃分级阈值与贡献分权重</h3>
          <form onSubmit={handleSaveConfig} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-xs text-slate-400">活跃上限（天）</Label>
              <Input
                type="text"
                inputMode="numeric"
                value={activeDays}
                onChange={(e) => setActiveDays(e.target.value.replace(/[^\d]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-slate-400">预警上限（天）</Label>
              <Input
                type="text"
                inputMode="numeric"
                value={warningDays}
                onChange={(e) => setWarningDays(e.target.value.replace(/[^\d]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-slate-400">严重失活阈值（天）</Label>
              <Input
                type="text"
                inputMode="numeric"
                value={criticalDays}
                onChange={(e) => setCriticalDays(e.target.value.replace(/[^\d]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-slate-400">单局基础分</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={matchW}
                onChange={(e) => setMatchW(e.target.value.replace(/[^\d.]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-slate-400">每小时生存分</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={hourW}
                onChange={(e) => setHourW(e.target.value.replace(/[^\d.]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-slate-400">同排开黑加成</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={squadW}
                onChange={(e) => setSquadW(e.target.value.replace(/[^\d.]/g, ''))}
                className="font-mono-num"
                fullWidth
              />
            </div>
            <div className="col-span-2 pt-1 sm:col-span-3">
              <Button type="submit" size="md" variant="primary" isDisabled={savingCfg}>
                {savingCfg ? '保存中…' : '保存阈值与权重'}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="bento-surface rounded-2xl p-5 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-bold text-slate-100">
              <Shield className="h-4 w-4 text-amber-400" />
              <span>内部免清保护备忘</span>
            </div>
            <span className="text-[11px] text-slate-400">仅管理员可见</span>
          </div>
          {protectedMembers.length === 0 ? (
            <p className="text-xs leading-relaxed text-slate-400">
              暂无内部保护成员。点击任意成员打开详情抽屉，在底部私密区开启即可（前台不会展示任何标记）。
            </p>
          ) : (
            <div className="space-y-2">
              {protectedMembers.map((pm) => (
                <button
                  key={pm.accountId}
                  type="button"
                  onClick={() => onSelectMember(pm.accountId)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2 text-left transition hover:border-amber-400/35 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">
                      {pm.currentName}{' '}
                      {pm.nickname && (
                        <span className="font-normal text-slate-400">({pm.nickname})</span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      {pm.exemptReason || '已内部报备'}
                    </div>
                  </div>
                  <span className="font-mono-num shrink-0 text-[11px] text-slate-400">
                    {pm.exemptUntil ? `至 ${pm.exemptUntil}` : '长期'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
