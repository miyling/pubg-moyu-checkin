import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, ListBox, Select, Spinner, toast } from '@heroui/react';
import { Award, Crown, RefreshCw } from 'lucide-react';
import type {
  MemberSeasonStatsDTO,
  NormalModeStatDTO,
  RankedModeStatDTO,
} from '../../shared/types';
import { api } from '../api/client';
import { formatDateTime, formatDurationMMSS } from '../lib/format';

interface SeasonStatsSectionProps {
  accountId: string;
  clanKey?: string;
}

type ModeTabItem =
  | { key: string; kind: 'ranked'; label: string; rounds: number; data: RankedModeStatDTO }
  | { key: string; kind: 'normal'; label: string; rounds: number; data: NormalModeStatDTO };

function getTierBadgeStyle(tier: string): string {
  switch (tier) {
    case 'Master':
    case 'Survivor':
      return 'border-amber-500/45 bg-gradient-to-r from-amber-500/18 to-yellow-400/18 text-amber-800 dark:border-amber-400/45 dark:from-amber-500/20 dark:to-yellow-400/15 dark:text-amber-200';
    case 'Diamond':
      return 'border-sky-500/35 bg-sky-500/12 text-sky-700 dark:border-sky-400/40 dark:bg-sky-500/15 dark:text-sky-200';
    case 'Crystal':
      return 'border-violet-500/35 bg-violet-500/12 text-violet-700 dark:border-violet-400/40 dark:bg-violet-500/15 dark:text-violet-200';
    case 'Platinum':
      return 'border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:border-cyan-400/40 dark:bg-cyan-500/15 dark:text-cyan-200';
    case 'Gold':
      return 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:border-amber-400/35 dark:bg-amber-500/12 dark:text-amber-300';
    case 'Silver':
      return 'border-slate-400/35 bg-slate-500/10 text-slate-700 dark:border-slate-300/30 dark:bg-slate-400/12 dark:text-slate-200';
    case 'Bronze':
      return 'border-orange-500/35 bg-orange-500/12 text-orange-700 dark:border-orange-400/35 dark:bg-orange-500/12 dark:text-orange-200';
    default:
      return 'border-slate-900/12 bg-slate-900/[0.04] text-slate-600 dark:border-white/12 dark:bg-white/[0.04] dark:text-slate-300';
  }
}

function kdColor(kd: number): string {
  if (kd >= 3.0) return 'text-amber-600 dark:text-amber-300';
  if (kd >= 2.0) return 'text-emerald-600 dark:text-emerald-400';
  return 'text-slate-900 dark:text-slate-100';
}

function adrColor(adr: number): string {
  if (adr >= 350) return 'text-amber-600 dark:text-amber-300';
  if (adr >= 220) return 'text-sky-600 dark:text-sky-300';
  return 'text-slate-900 dark:text-slate-100';
}

export function SeasonStatsSection({ accountId, clanKey }: SeasonStatsSectionProps) {
  const [selectedSeasonId, setSelectedSeasonId] = useState<string>('current');
  const [data, setData] = useState<MemberSeasonStatsDTO | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [selectedModeKey, setSelectedModeKey] = useState<string>('');
  const reqSeqRef = useRef(0);

  const loadSeasonStats = useCallback(
    async (seasonId: string, forceRefresh = false) => {
      const seq = ++reqSeqRef.current;
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const res = await api.getMemberSeasonStats(accountId, seasonId, forceRefresh, clanKey);
        if (seq !== reqSeqRef.current) return;
        setData(res);
        setSelectedSeasonId(res.seasonId);
        if (forceRefresh) {
          if (res.rateLimited) {
            toast.warning('接口限流冷却中，暂显示已有缓存');
          } else if (res.fromCache) {
            toast.info('当前已是最新缓存数据');
          } else {
            toast.success(`已刷新 ${res.seasonLabel} 战绩`);
          }
        }
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        const msg = err instanceof Error ? err.message : '加载赛季战绩失败';
        if (forceRefresh) toast.danger(msg);
        else {
          setData((prev) =>
            prev
              ? { ...prev, error: msg }
              : {
                  accountId,
                  seasonId,
                  seasonLabel: '当前赛季',
                  isCurrent: true,
                  isLifetime: false,
                  isFinal: false,
                  fetchedAt: null,
                  fromCache: false,
                  error: msg,
                  normalModes: [],
                  rankedModes: [],
                  seasons: [],
                }
          );
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [accountId, clanKey]
  );

  // Reset to current season whenever member changes
  useEffect(() => {
    setData(null);
    setSelectedSeasonId('current');
    setSelectedModeKey('');
    loadSeasonStats('current', false);
  }, [accountId, loadSeasonStats]);

  const modeTabs = useMemo<ModeTabItem[]>(() => {
    if (!data) return [];
    const ranked: ModeTabItem[] = data.rankedModes.map((r) => ({
      key: `ranked:${r.mode}`,
      kind: 'ranked',
      label: r.label,
      rounds: r.roundsPlayed,
      data: r,
    }));
    const normal: ModeTabItem[] = data.normalModes.map((n) => ({
      key: `normal:${n.mode}`,
      kind: 'normal',
      label: n.label,
      rounds: n.roundsPlayed,
      data: n,
    }));
    return [...ranked, ...normal];
  }, [data]);

  // Keep selected mode valid; default to highest-played mode (preferring ranked if it is top or only mode)
  useEffect(() => {
    if (modeTabs.length === 0) {
      setSelectedModeKey('');
      return;
    }
    if (modeTabs.some((t) => t.key === selectedModeKey)) return;
    const mostPlayed = [...modeTabs].sort((a, b) => b.rounds - a.rounds)[0];
    setSelectedModeKey(mostPlayed.key);
  }, [modeTabs, selectedModeKey]);

  const activeTab = useMemo(
    () => modeTabs.find((t) => t.key === selectedModeKey) ?? modeTabs[0] ?? null,
    [modeTabs, selectedModeKey]
  );

  const handleSeasonChange = (nextSeasonId: string) => {
    if (!nextSeasonId || nextSeasonId === selectedSeasonId) return;
    setSelectedSeasonId(nextSeasonId);
    loadSeasonStats(nextSeasonId, false);
  };

  return (
    <div className="bento-surface space-y-3.5 rounded-2xl p-4">
      {/* Header + Season Selector + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
          <Award className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
          <span>赛季战绩</span>
          {data?.isFinal && (
            <span className="rounded-full border border-slate-900/10 bg-slate-900/[0.04] px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400">
              已归档
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {data && data.seasons.length > 0 && (
            <Select
              aria-label="选择赛季"
              value={selectedSeasonId}
              onChange={(v) => v && handleSeasonChange(String(v))}
              className="w-40"
            >
              <Select.Trigger className="h-8 text-xs">
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover className="max-h-72 overflow-y-auto">
                <ListBox>
                  {data.seasons.map((s) => (
                    <ListBox.Item key={s.seasonId} id={s.seasonId} textValue={s.label}>
                      {s.label}
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          )}

          {data && !data.isFinal && (
            <Button
              size="sm"
              variant="ghost"
              isIconOnly
              aria-label="刷新本赛季战绩"
              isDisabled={loading || refreshing}
              onPress={() => loadSeasonStats(selectedSeasonId, true)}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </Button>
          )}
        </div>
      </div>

      {/* Body */}
      {loading ? (
        <div className="flex items-center justify-center gap-2.5 py-8 text-xs text-slate-500 dark:text-slate-400">
          <Spinner size="sm" />
          <span>正在加载赛季战绩…</span>
        </div>
      ) : !activeTab ? (
        <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-4 py-6 text-center text-xs text-slate-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-400">
          {data?.error || '该赛季暂无有效对局战绩。'}
        </div>
      ) : (
        <>
          {/* Mode Switcher Pills */}
          <div className="flex flex-wrap gap-1.5">
            {modeTabs.map((tab) => {
              const isSelected = tab.key === activeTab.key;
              return (
                <Button
                  key={tab.key}
                  size="sm"
                  variant={isSelected ? 'primary' : 'secondary'}
                  onPress={() => setSelectedModeKey(tab.key)}
                  className="h-7 rounded-full px-2.5 text-[11.5px]"
                >
                  {tab.kind === 'ranked' && (
                    <Crown
                      className={`h-3 w-3 ${isSelected ? 'text-amber-950' : 'text-amber-600 dark:text-amber-400'}`}
                    />
                  )}
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono-num text-[10.5px] ${
                      isSelected ? 'opacity-80' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {tab.rounds}
                  </span>
                </Button>
              );
            })}
          </div>

          {/* Ranked Tier Banner */}
          {activeTab.kind === 'ranked' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-gradient-to-r from-amber-500/[0.1] via-amber-500/[0.03] to-transparent px-3 py-2.5 dark:border-amber-400/20 dark:from-amber-500/[0.08] dark:via-white/[0.02] dark:to-transparent">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${getTierBadgeStyle(
                    activeTab.data.currentTier
                  )}`}
                >
                  <Crown className="h-3.5 w-3.5" />
                  {activeTab.data.currentTierLabel}
                </span>
                <div>
                  <div className="font-mono-num text-sm font-extrabold text-slate-900 dark:text-slate-100">
                    {activeTab.data.currentRankPoint.toLocaleString()}{' '}
                    <span className="text-[11px] font-medium text-amber-600 dark:text-amber-300">RP</span>
                  </div>
                  <div className="font-mono-num text-[10.5px] text-slate-500 dark:text-slate-400">
                    最高 {activeTab.data.bestTierLabel} ·{' '}
                    {activeTab.data.bestRankPoint.toLocaleString()} RP
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">场均排名</div>
                <div className="font-mono-num text-sm font-bold text-slate-900 dark:text-slate-100">
                  #{activeTab.data.avgRank.toFixed(1)}
                </div>
              </div>
            </div>
          )}

          {/* Hero 3-Metric Combat Strip: KD / ADR / Win Rate */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] px-3 py-2.5 dark:border-white/[0.07] dark:bg-black/25">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">K/D</div>
              <div className={`font-mono-num mt-0.5 text-lg font-extrabold ${kdColor(activeTab.data.kd)}`}>
                {activeTab.data.kd.toFixed(2)}
              </div>
              <div className="font-mono-num mt-0.5 text-[10.5px] text-slate-500">
                KDA {activeTab.data.kda.toFixed(2)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] px-3 py-2.5 dark:border-white/[0.07] dark:bg-black/25">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">场均伤害</div>
              <div className={`font-mono-num mt-0.5 text-lg font-extrabold ${adrColor(activeTab.data.adr)}`}>
                {activeTab.data.adr}
              </div>
              <div className="font-mono-num mt-0.5 text-[10.5px] text-slate-500">
                场均 {(activeTab.data.kills / Math.max(activeTab.data.roundsPlayed, 1)).toFixed(1)} 杀
              </div>
            </div>

            <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] px-3 py-2.5 dark:border-white/[0.07] dark:bg-black/25">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">吃鸡率</div>
              <div className="font-mono-num mt-0.5 text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                {activeTab.data.winRate.toFixed(1)}%
              </div>
              <div className="font-mono-num mt-0.5 text-[10.5px] text-slate-500">
                {activeTab.data.wins} 鸡 / {activeTab.data.roundsPlayed} 局
              </div>
            </div>
          </div>

          {/* Secondary 4-Metric Telemetry Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-2.5 py-2 dark:border-white/[0.05] dark:bg-white/[0.02]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">前十率</div>
              <div className="font-mono-num mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                {activeTab.data.top10Rate.toFixed(1)}%
              </div>
              <div className="font-mono-num text-[10px] text-slate-500">
                {activeTab.kind === 'normal'
                  ? `${activeTab.data.top10s} 场`
                  : `${activeTab.data.roundsPlayed} 局`}
              </div>
            </div>

            <div className="rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-2.5 py-2 dark:border-white/[0.05] dark:bg-white/[0.02]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">爆头率</div>
              <div className="font-mono-num mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                {activeTab.data.headshotRate.toFixed(1)}%
              </div>
              <div className="font-mono-num text-[10px] text-slate-500">
                {activeTab.data.headshotKills} 爆头
              </div>
            </div>

            <div className="rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-2.5 py-2 dark:border-white/[0.05] dark:bg-white/[0.02]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                {activeTab.kind === 'normal' ? '最远击杀' : '平均存活'}
              </div>
              <div className="font-mono-num mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                {activeTab.kind === 'normal'
                  ? `${activeTab.data.longestKill} m`
                  : formatDurationMMSS(activeTab.data.avgSurvivedSec)}
              </div>
              <div className="font-mono-num text-[10px] text-slate-500">
                {activeTab.kind === 'normal'
                  ? `均存 ${formatDurationMMSS(activeTab.data.avgSurvivedSec)}`
                  : `阵亡 ${activeTab.data.deaths} 次`}
              </div>
            </div>

            <div className="rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-2.5 py-2 dark:border-white/[0.05] dark:bg-white/[0.02]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                {activeTab.data.dBNOs > 0 || activeTab.data.revives > 0 ? '击倒 / 救援' : '总击杀'}
              </div>
              <div className="font-mono-num mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                {activeTab.data.dBNOs > 0 || activeTab.data.revives > 0
                  ? `${activeTab.data.dBNOs} / ${activeTab.data.revives}`
                  : `${activeTab.data.kills} 杀`}
              </div>
              <div className="font-mono-num text-[10px] text-slate-500">
                {activeTab.data.dBNOs > 0 || activeTab.data.revives > 0
                  ? `${activeTab.data.kills} 杀 · ${activeTab.data.assists} 助`
                  : `阵亡 ${activeTab.data.deaths} 次`}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Subtle Footer Timestamp / Rate-Limit Notice */}
      {data && (data.fetchedAt || data.rateLimited) && !loading && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500">
          <span>
            {data.isFinal
              ? '历史赛季数据已归档'
              : data.fetchedAt
                ? `战绩更新于 ${formatDateTime(data.fetchedAt)}`
                : ''}
          </span>
          {data.rateLimited && (
            <span className="text-amber-600 dark:text-amber-300/85">请求较频繁，暂显示已有缓存</span>
          )}
        </div>
      )}
    </div>
  );
}
