import { useEffect, useMemo, useState } from 'react';
import { Button, Card, Chip, Spinner } from '@heroui/react';
import {
  CalendarCheck2,
  Clock,
  Compass,
  Crosshair,
  Flame,
  Handshake,
  HeartPulse,
  Map as MapIcon,
  Moon,
  Settings,
  Sparkles,
  Timer,
  Trophy,
  Users,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { findTacticalMapByMapId, type TacticalMapSlug } from '../../shared/tactical-maps';
import type {
  AnalyticsContributorDTO,
  AnalyticsRange,
  ClanAnalyticsPayload,
  ClanConfigDTO,
  DailyTrendPoint,
  FunAwardKey,
  MemberSummaryDTO,
  ScheduleHeatCellDTO,
  SquadPairDTO,
} from '../../shared/types';
import { api } from '../api/client';
import { getMapBadgeClass } from '../lib/format';
import { useTheme } from '../lib/theme';

interface AnalyticsPanelProps {
  clanKey?: string;
  config: ClanConfigDTO;
  isAdmin: boolean;
  members: MemberSummaryDTO[];
  dailyTrend: DailyTrendPoint[];
  squadPairs: SquadPairDTO[];
  refreshSignal?: number;
  onSelectMember: (accountId: string) => void;
  onOpenTacticalMap?: (slug: TacticalMapSlug) => void;
  onOpenAdmin?: () => void;
}

const RANGE_OPTIONS: Array<{ id: AnalyticsRange; label: string }> = [
  { id: '14d', label: '近 14 天' },
  { id: '30d', label: '近 30 天' },
  { id: '90d', label: '近 90 天' },
  { id: 'all', label: '全部历史' },
];

const DAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const;
const HOUR_TICKS = [0, 3, 6, 9, 12, 15, 18, 21, 23] as const;

const MEDAL_STYLES = [
  'bg-gradient-to-br from-yellow-300 to-amber-600 text-amber-950',
  'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-950',
  'bg-gradient-to-br from-orange-300 to-amber-700 text-amber-950',
];

const FUN_AWARD_STYLE: Record<
  FunAwardKey,
  {
    icon: typeof HeartPulse;
    badgeClass: string;
    accentText: string;
  }
> = {
  medic: {
    icon: HeartPulse,
    badgeClass:
      'border-rose-500/25 bg-rose-500/10 text-rose-600 dark:border-rose-400/25 dark:bg-rose-400/12 dark:text-rose-300',
    accentText: 'text-rose-600 dark:text-rose-300',
  },
  sniper: {
    icon: Crosshair,
    badgeClass:
      'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:border-sky-400/25 dark:bg-sky-400/12 dark:text-sky-300',
    accentText: 'text-sky-600 dark:text-sky-300',
  },
  social: {
    icon: Users,
    badgeClass:
      'border-amber-500/30 bg-amber-500/12 text-amber-700 dark:border-amber-400/25 dark:bg-amber-400/12 dark:text-amber-300',
    accentText: 'text-amber-700 dark:text-amber-300',
  },
  night_owl: {
    icon: Moon,
    badgeClass:
      'border-indigo-500/25 bg-indigo-500/10 text-indigo-600 dark:border-indigo-400/25 dark:bg-indigo-400/12 dark:text-indigo-300',
    accentText: 'text-indigo-600 dark:text-indigo-300',
  },
  wingman: {
    icon: Handshake,
    badgeClass:
      'border-teal-500/25 bg-teal-500/10 text-teal-700 dark:border-teal-400/25 dark:bg-teal-400/12 dark:text-teal-300',
    accentText: 'text-teal-700 dark:text-teal-300',
  },
  lucky_chicken: {
    icon: Trophy,
    badgeClass:
      'border-yellow-500/35 bg-yellow-500/12 text-amber-700 dark:border-yellow-400/30 dark:bg-yellow-400/12 dark:text-yellow-300',
    accentText: 'text-amber-600 dark:text-yellow-300',
  },
  marathon: {
    icon: Timer,
    badgeClass:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/12 dark:text-emerald-300',
    accentText: 'text-emerald-700 dark:text-emerald-300',
  },
  attendance: {
    icon: CalendarCheck2,
    badgeClass:
      'border-orange-500/25 bg-orange-500/10 text-orange-700 dark:border-orange-400/25 dark:bg-orange-400/12 dark:text-orange-300',
    accentText: 'text-orange-700 dark:text-orange-300',
  },
};

function getHeatCellClass(matches: number, maxMatches: number): string {
  if (matches <= 0 || maxMatches <= 0) {
    return 'bg-slate-900/[0.045] dark:bg-white/[0.04]';
  }
  const ratio = matches / maxMatches;
  if (ratio <= 0.25) {
    return 'bg-emerald-500/25 dark:bg-emerald-400/25';
  }
  if (ratio <= 0.5) {
    return 'bg-emerald-500/55 dark:bg-emerald-400/50';
  }
  if (ratio <= 0.78) {
    return 'bg-amber-500/75 dark:bg-amber-400/75';
  }
  return 'bg-amber-500 dark:bg-[#f5b014] shadow-[0_0_8px_rgba(245,176,20,0.35)]';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function AnalyticsPanel({
  clanKey,
  config,
  isAdmin,
  members,
  dailyTrend: fallbackDailyTrend,
  squadPairs: fallbackSquadPairs,
  refreshSignal = 0,
  onSelectMember,
  onOpenTacticalMap,
  onOpenAdmin,
}: AnalyticsPanelProps) {
  const { isDark } = useTheme();
  const [range, setRange] = useState<AnalyticsRange>('14d');
  const [analytics, setAnalytics] = useState<ClanAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hoveredSlot, setHoveredSlot] = useState<ScheduleHeatCellDTO | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api
      .getAnalytics(range, clanKey ?? config.id)
      .then((res) => {
        if (!active) return;
        setAnalytics(res);
        setHoveredSlot(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '加载趋势分析失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, clanKey, config.id, config.showFunBoard, refreshSignal]);

  const fallbackContributors = useMemo<AnalyticsContributorDTO[]>(
    () =>
      [...members]
        .filter((m) => m.matches14d > 0)
        .sort((a, b) => b.score.total - a.score.total)
        .slice(0, 8)
        .map((m) => ({
          accountId: m.accountId,
          currentName: m.currentName,
          nickname: m.nickname,
          matches: m.matches14d,
          squadMatches: m.squadMatches14d,
          wins: m.wins14d,
          hours: m.hours14d,
          score: m.score,
        })),
    [members]
  );

  const effectiveTrend = analytics?.dailyTrend ?? fallbackDailyTrend;
  const effectivePairs = analytics?.squadPairs ?? fallbackSquadPairs;
  const effectiveContributors = analytics?.topContributors ?? fallbackContributors;
  const rangeLabel =
    analytics?.rangeLabel ?? RANGE_OPTIONS.find((r) => r.id === range)?.label ?? '近 14 天';
  const bucketLabel = analytics?.bucketMode === 'week' ? '按周汇总' : '按日统计';

  const { scheduleRows, maxSlotMatches, periodBreakdown } = useMemo(() => {
    const cells = analytics?.scheduleHeatmap ?? [];
    const byDay: ScheduleHeatCellDTO[][] = Array.from({ length: 7 }, (_, day) =>
      Array.from({ length: 24 }, (_, hour) => ({
        dayOfWeek: day,
        hour,
        matches: 0,
        playerMatches: 0,
      }))
    );
    let maxVal = 0;
    let daytime = 0; // 06:00 - 17:59
    let evening = 0; // 18:00 - 23:59
    let lateNight = 0; // 00:00 - 05:59
    let weekend = 0; // Sat(5) & Sun(6)
    let totalSlots = 0;

    for (const c of cells) {
      if (c.dayOfWeek >= 0 && c.dayOfWeek < 7 && c.hour >= 0 && c.hour < 24) {
        byDay[c.dayOfWeek][c.hour] = c;
        if (c.matches > maxVal) maxVal = c.matches;
        totalSlots += c.matches;
        if (c.hour < 6) lateNight += c.matches;
        else if (c.hour < 18) daytime += c.matches;
        else evening += c.matches;
        if (c.dayOfWeek >= 5) weekend += c.matches;
      }
    }
    const pct = (n: number) => (totalSlots > 0 ? Math.round((n / totalSlots) * 100) : 0);
    return {
      scheduleRows: byDay,
      maxSlotMatches: maxVal,
      periodBreakdown: {
        total: totalSlots,
        daytime,
        daytimePct: pct(daytime),
        evening,
        eveningPct: pct(evening),
        lateNight,
        lateNightPct: pct(lateNight),
        weekendPct: pct(weekend),
      },
    };
  }, [analytics?.scheduleHeatmap]);

  const funBoardEnabled = analytics ? analytics.funBoardEnabled : config.showFunBoard;
  const funBoard = useMemo(() => {
    const raw = analytics?.funBoard ?? [];
    return [...raw].sort((a, b) => Number(b.entries.length > 0) - Number(a.entries.length > 0));
  }, [analytics?.funBoard]);
  const mapStats = analytics?.mapStats ?? [];

  return (
    <div className="mt-5 space-y-5">
      {/* Range Selector + Period KPI Summary */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-900/[0.08] bg-white/75 px-4 py-3 backdrop-blur-sm dark:border-white/[0.08] dark:bg-[#11161f]/80 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGE_OPTIONS.map((opt) => (
            <Button
              key={opt.id}
              size="sm"
              variant={range === opt.id ? 'primary' : 'secondary'}
              onPress={() => setRange(opt.id)}
              className="rounded-full px-3 text-xs"
            >
              {opt.label}
            </Button>
          ))}
          {loading && <Spinner size="sm" className="ml-1.5" />}
        </div>

        <div className="font-mono-num flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          {analytics ? (
            <>
              <Chip size="sm" variant="soft" className="h-6 px-2 text-[11px]">
                有效对局 {analytics.totalValidMatches} 场
              </Chip>
              <Chip size="sm" variant="soft" color="warning" className="h-6 px-2 text-[11px]">
                车队开黑 {analytics.totalSquadMatches} 场
              </Chip>
              <Chip size="sm" variant="soft" color="success" className="h-6 px-2 text-[11px]">
                吃鸡 {analytics.totalWins} 场
              </Chip>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                活跃 {analytics.activeMembersInRange} 人
              </span>
            </>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              正在汇总战队历史对局…
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-400/25 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Row 1: Trend Chart + Golden Squad Pairs */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="bento-surface flex flex-col gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-7 2xl:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {rangeLabel}活跃与战队开黑趋势
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {bucketLabel} · 对比总有效对局、同队开黑局与活跃人数变化
              </p>
            </div>
            {analytics?.dateFrom && (
              <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                {analytics.dateFrom} ~ {analytics.dateTo}
              </span>
            )}
          </div>
          <div className="relative h-[260px] w-full lg:h-auto lg:min-h-[260px] lg:flex-1">
            <div className="h-full w-full lg:absolute lg:inset-0">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={effectiveTrend}
                  margin={{ top: 10, right: 8, left: -20, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)'}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    interval={effectiveTrend.length > 18 ? 2 : 0}
                    tick={{ fill: isDark ? '#8a9bb0' : '#64748b', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: isDark ? '#8a9bb0' : '#64748b', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <RechartsTooltip
                    contentStyle={
                      isDark
                        ? {
                            backgroundColor: '#0e131c',
                            border: '1px solid rgba(255,255,255,0.12)',
                            borderRadius: '12px',
                            fontSize: '12px',
                            color: '#edf2f7',
                          }
                        : {
                            backgroundColor: '#ffffff',
                            border: '1px solid rgba(15,23,42,0.12)',
                            borderRadius: '12px',
                            fontSize: '12px',
                            color: '#0f172a',
                            boxShadow: '0 10px 28px rgba(15,23,42,0.1)',
                          }
                    }
                    labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                  />
                  <Legend
                    wrapperStyle={{
                      fontSize: '12px',
                      paddingTop: '8px',
                    }}
                    formatter={(value) => (
                      <span className="text-slate-600 dark:text-slate-300">{value}</span>
                    )}
                  />
                  <Bar
                    dataKey="totalMatches"
                    name="总有效对局"
                    fill={isDark ? '#334155' : '#94a3b8'}
                    fillOpacity={isDark ? 1 : 0.72}
                    radius={[5, 5, 0, 0]}
                    maxBarSize={20}
                  />
                  <Bar
                    dataKey="squadMatches"
                    name="战队同排开黑"
                    fill={isDark ? '#F5B014' : '#D97706'}
                    radius={[5, 5, 0, 0]}
                    maxBarSize={20}
                  />
                  <Line
                    type="monotone"
                    dataKey="activePlayers"
                    name="活跃成员数"
                    stroke={isDark ? '#34D399' : '#059669'}
                    strokeWidth={2.2}
                    dot={effectiveTrend.length <= 20 ? { r: 3, fill: isDark ? '#34D399' : '#059669' } : false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </Card>

        {/* Golden Squad Pairs */}
        <Card className="bento-surface flex flex-col gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-5 2xl:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Flame className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>黄金开黑搭档榜（{rangeLabel}）</span>
            </div>
          </div>

          {effectivePairs.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-4 py-12 text-center text-xs text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.015] dark:text-slate-400">
              该周期暂未发现同队组排记录，完成对局同步后自动统计。
            </div>
          ) : (
            <div className="space-y-2.5">
              {effectivePairs.slice(0, 7).map((p, idx) => (
                <div
                  key={`${p.memberA}-${p.memberB}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.02] px-3 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.025]"
                >
                  <div className="flex min-w-0 items-center gap-2.5 text-xs">
                    <span
                      className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-bold ${
                        idx < 3
                          ? MEDAL_STYLES[idx]
                          : 'bg-slate-900/[0.07] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                      {p.memberA}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500">×</span>
                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                      {p.memberB}
                    </span>
                  </div>
                  <div className="font-mono-num shrink-0 text-xs">
                    <strong className="text-amber-600 dark:text-amber-300">{p.matches} 局</strong>
                    {p.wins > 0 && (
                      <span className="ml-2 inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-300">
                        <Trophy className="h-3 w-3" /> {p.wins}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Row 2: 7x24 Schedule Heatmap + Map Preference Stats */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="bento-surface flex flex-col gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-7 2xl:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                <Clock className="h-4 w-4 text-amber-500 dark:text-amber-400" />
                <span>7×24 战队作息热力图</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                按开局时刻统计全队发车热度，快速找到最容易组满四排的黄金时段
              </p>
            </div>
            {analytics?.peakSchedule && (
              <Chip size="sm" variant="soft" color="warning" className="font-mono-num h-6 px-2.5 text-[11px]">
                高峰：{analytics.peakSchedule.label}
              </Chip>
            )}
          </div>

          <div className="-mx-1.5 -my-1.5 overflow-x-auto overflow-y-hidden">
            <div className="min-w-[480px] space-y-1.5 px-1.5 py-1.5">
              {/* Hour header row */}
              <div className="grid grid-cols-[36px_repeat(24,minmax(0,1fr))] items-center gap-1 text-[10px] text-slate-400 dark:text-slate-500">
                <span />
                {Array.from({ length: 24 }, (_, h) => (
                  <span key={h} className="font-mono-num text-center">
                    {(HOUR_TICKS as readonly number[]).includes(h) ? pad2(h) : ''}
                  </span>
                ))}
              </div>

              {/* 7 day rows */}
              {scheduleRows.map((rowCells, dayIdx) => (
                <div
                  key={DAY_LABELS[dayIdx]}
                  className="grid grid-cols-[36px_repeat(24,minmax(0,1fr))] items-center gap-1"
                >
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {DAY_LABELS[dayIdx]}
                  </span>
                  {rowCells.map((cell) => {
                    const isActive =
                      hoveredSlot?.dayOfWeek === cell.dayOfWeek &&
                      hoveredSlot?.hour === cell.hour;
                    const tip = `${DAY_LABELS[cell.dayOfWeek]} ${pad2(cell.hour)}:00–${pad2(cell.hour + 1)}:00 · ${cell.matches} 场对局（${cell.playerMatches} 人次）`;
                    return (
                      <button
                        key={cell.hour}
                        type="button"
                        aria-label={tip}
                        title={tip}
                        onMouseEnter={() => setHoveredSlot(cell)}
                        onFocus={() => setHoveredSlot(cell)}
                        onClick={() => setHoveredSlot(cell)}
                        className={`aspect-square max-h-7 w-full rounded-[4px] transition-transform cursor-pointer ${getHeatCellClass(
                          cell.matches,
                          maxSlotMatches
                        )} ${isActive ? 'relative z-10 scale-[1.08] ring-1 ring-amber-500 dark:ring-amber-300' : ''}`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Time-of-Day Rhythm Summary */}
          <div className="grid grid-cols-3 gap-2.5 pt-1">
            <div className="space-y-1.5 rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.025]">
              <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span>白天摸鱼</span>
                <span className="font-mono-num text-[10px] opacity-75">06–18点</span>
              </div>
              <div className="font-mono-num flex items-baseline gap-1.5">
                <strong className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {periodBreakdown.daytimePct}%
                </strong>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {periodBreakdown.daytime} 场
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.07]">
                <div
                  className="h-full rounded-full bg-emerald-500/75 dark:bg-emerald-400/75"
                  style={{ width: `${Math.max(periodBreakdown.daytime > 0 ? 4 : 0, periodBreakdown.daytimePct)}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 dark:border-amber-400/20 dark:bg-amber-400/[0.05]">
              <div className="flex items-center justify-between gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                <span>黄金晚间</span>
                <span className="font-mono-num text-[10px] opacity-80">18–24点</span>
              </div>
              <div className="font-mono-num flex items-baseline gap-1.5">
                <strong className="text-sm font-bold text-amber-700 dark:text-amber-200">
                  {periodBreakdown.eveningPct}%
                </strong>
                <span className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
                  {periodBreakdown.evening} 场
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-500/15 dark:bg-amber-400/15">
                <div
                  className="h-full rounded-full bg-amber-500 dark:bg-[#f5b014]"
                  style={{ width: `${Math.max(periodBreakdown.evening > 0 ? 4 : 0, periodBreakdown.eveningPct)}%` }}
                />
              </div>
            </div>

            <div className="space-y-1.5 rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-3.5 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.025]">
              <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <span>深夜夜战</span>
                <span className="font-mono-num text-[10px] opacity-75">00–06点</span>
              </div>
              <div className="font-mono-num flex items-baseline gap-1.5">
                <strong className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {periodBreakdown.lateNightPct}%
                </strong>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {periodBreakdown.lateNight} 场
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.07]">
                <div
                  className="h-full rounded-full bg-indigo-500/80 dark:bg-indigo-400/80"
                  style={{ width: `${Math.max(periodBreakdown.lateNight > 0 ? 4 : 0, periodBreakdown.lateNightPct)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.07] pt-3 text-xs dark:border-white/[0.06]">
            <div className="font-mono-num text-slate-600 dark:text-slate-300">
              {hoveredSlot ? (
                <span>
                  <strong className="text-slate-900 dark:text-slate-100">
                    {DAY_LABELS[hoveredSlot.dayOfWeek]} {pad2(hoveredSlot.hour)}:00–
                    {pad2(hoveredSlot.hour + 1)}:00
                  </strong>{' '}
                  · {hoveredSlot.matches} 场对局 · {hoveredSlot.playerMatches} 人次参战
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  周末开局占比 <strong className="text-slate-700 dark:text-slate-200">{periodBreakdown.weekendPct}%</strong> · 悬停格子查看详情
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span>少</span>
              <span className="h-3 w-3 rounded-[3px] bg-slate-900/[0.06] dark:bg-white/[0.05]" />
              <span className="h-3 w-3 rounded-[3px] bg-emerald-500/25 dark:bg-emerald-400/25" />
              <span className="h-3 w-3 rounded-[3px] bg-emerald-500/55 dark:bg-emerald-400/50" />
              <span className="h-3 w-3 rounded-[3px] bg-amber-500/75 dark:bg-amber-400/75" />
              <span className="h-3 w-3 rounded-[3px] bg-amber-500 dark:bg-[#f5b014]" />
              <span>多</span>
            </div>
          </div>
        </Card>

        {/* Map Preferences & Win Rates */}
        <Card className="bento-surface flex flex-col gap-3.5 rounded-2xl p-5 sm:p-6 lg:col-span-5 2xl:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <MapIcon className="h-4 w-4 text-amber-500 dark:text-amber-400" />
              <span>地图偏好与吃鸡统计（{rangeLabel}）</span>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">大逃杀模式</span>
          </div>

          {mapStats.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-4 py-12 text-center text-xs text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.015] dark:text-slate-400">
              该周期暂无大逃杀地图统计数据。
            </div>
          ) : (
            <div className="relative flex-1 lg:min-h-[260px]">
              <div className="max-h-96 space-y-2 overflow-y-auto pr-1 lg:absolute lg:inset-0 lg:max-h-none">
                {mapStats.map((ms) => {
                  const tacticalMap = findTacticalMapByMapId(ms.mapId);
                  return (
                    <div
                      key={ms.mapId}
                      className="space-y-1 rounded-xl border border-slate-900/[0.07] bg-slate-900/[0.02] px-3 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${getMapBadgeClass(
                              ms.mapLabel
                            )}`}
                          >
                            {ms.mapLabel}
                          </span>
                          <span className="font-mono-num text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {ms.matches} 局
                          </span>
                          <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                            ({ms.sharePct}%)
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-mono-num text-[11.5px] text-slate-600 dark:text-slate-300">
                            {ms.wins > 0 ? (
                              <span className="font-semibold text-emerald-600 dark:text-emerald-300">
                                {ms.wins}鸡 · {ms.winRate}%
                              </span>
                            ) : (
                              <span className="text-slate-400 dark:text-slate-500">0鸡</span>
                            )}
                          </span>
                          {tacticalMap && onOpenTacticalMap && (
                            <button
                              type="button"
                              onClick={() => onOpenTacticalMap(tacticalMap.slug)}
                              title={`前往战术地图查看${ms.mapLabel}密室与刷车点`}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-900/10 bg-white/80 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600 transition hover:border-amber-500/45 hover:text-amber-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:border-amber-400/40 dark:hover:text-amber-300"
                            >
                              <Compass className="h-3 w-3" />
                              <span>点位</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.07]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
                            style={{ width: `${Math.max(4, Math.min(100, ms.sharePct))}%` }}
                          />
                        </div>
                        <span className="font-mono-num shrink-0 text-[10.5px] text-slate-500 dark:text-slate-400">
                          开黑 {ms.squadMatches}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Row 3: Configurable Fun Leaderboard */}
      {funBoardEnabled ? (
        <Card className="bento-surface gap-4 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-amber-500 dark:text-amber-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  摸鱼趣味榜（{rangeLabel}）
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                基于本战队已同步对局自动评选，点击任意成员可查看个人活跃档案
              </p>
            </div>
            {isAdmin && onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-900/10 bg-slate-900/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-amber-500/40 hover:text-amber-700 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400 dark:hover:border-amber-400/35 dark:hover:text-amber-300"
              >
                <Settings className="h-3 w-3" />
                <span>管理开关</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {funBoard.map((cat) => {
              const st = FUN_AWARD_STYLE[cat.key];
              const Icon = st.icon;
              return (
                <div
                  key={cat.key}
                  className="flex flex-col gap-3 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.02] p-4 dark:border-white/[0.065] dark:bg-white/[0.025]"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${st.badgeClass}`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {cat.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {cat.subtitle}
                      </div>
                    </div>
                  </div>

                  {cat.entries.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-900/[0.08] px-3 py-5 text-center text-[11px] leading-relaxed text-slate-400 dark:border-white/[0.07] dark:text-slate-500">
                      {cat.key === 'medic' || cat.key === 'sniper'
                        ? '本周期暂无明细记录（新同步对局后自动统计）'
                        : '本周期暂无上榜记录'}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {cat.entries.map((entry, idx) => (
                        <button
                          key={entry.accountId}
                          type="button"
                          onClick={() => onSelectMember(entry.accountId)}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent bg-white/75 px-2.5 py-2 text-left transition hover:border-amber-500/40 hover:bg-amber-500/[0.06] dark:bg-white/[0.03] dark:hover:border-amber-400/35 dark:hover:bg-amber-400/[0.05]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`font-mono-num grid h-5 w-5 shrink-0 place-items-center rounded text-[10.5px] font-bold ${
                                MEDAL_STYLES[idx] ??
                                'bg-slate-900/[0.08] text-slate-500 dark:bg-white/[0.08] dark:text-slate-400'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                {entry.currentName}
                              </div>
                              <div className="truncate text-[10.5px] text-slate-500 dark:text-slate-400">
                                {entry.detail}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`font-mono-num shrink-0 text-xs font-extrabold ${st.accentText}`}
                          >
                            {entry.formattedValue}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      ) : (
        isAdmin &&
        onOpenAdmin && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-dashed border-slate-900/12 bg-slate-900/[0.02] px-4 py-3 text-xs text-slate-500 dark:border-white/10 dark:bg-white/[0.02] dark:text-slate-400">
            <span>当前战队已在后台关闭「摸鱼趣味榜」公开展示（仅管理员可见此提示）</span>
            <Button size="sm" variant="secondary" onPress={onOpenAdmin} className="h-7 px-2.5 text-xs">
              前往开启
            </Button>
          </div>
        )
      )}

      {/* Row 4: Top Contributors Grid (follows selected range) */}
      <Card className="bento-surface gap-4 rounded-2xl p-5 sm:p-6">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            活跃贡献榜 Top 8（{rangeLabel}）
          </h3>
        </div>

        {effectiveContributors.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-900/[0.08] px-4 py-10 text-center text-xs text-slate-500 dark:border-white/[0.07] dark:text-slate-400">
            该周期暂无成员活跃记录。
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {effectiveContributors.map((m, idx) => (
              <button
                key={m.accountId}
                type="button"
                onClick={() => onSelectMember(m.accountId)}
                className="flex cursor-pointer flex-col gap-2 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.02] p-3.5 text-left transition hover:border-amber-500/45 hover:bg-amber-500/[0.07] dark:border-white/[0.065] dark:bg-white/[0.025] dark:hover:border-amber-400/35 dark:hover:bg-amber-400/[0.05]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-bold ${
                        idx < 3
                          ? MEDAL_STYLES[idx]
                          : 'bg-slate-900/[0.07] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                      {m.currentName}
                    </span>
                  </div>
                  <span className="font-mono-num text-base font-extrabold text-amber-600 dark:text-amber-300">
                    {m.score.total}
                  </span>
                </div>
                <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                  {m.matches} 局 · 开黑{' '}
                  <span className="text-amber-600 dark:text-amber-300">{m.squadMatches}</span> ·{' '}
                  {m.hours.toFixed(1)}h
                  {m.wins > 0 && (
                    <span className="ml-1.5 text-emerald-600 dark:text-emerald-300">
                      · {m.wins}吃鸡
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
