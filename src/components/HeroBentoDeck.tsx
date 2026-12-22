import { useState } from 'react';
import { Card, Chip, Tabs } from '@heroui/react';
import { Flame, ShieldAlert, Trophy, Users } from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ClanConfigDTO,
  ClanEventDTO,
  DailyTrendPoint,
  DashboardSummaryDTO,
  MemberSummaryDTO,
} from '../../shared/types';
import { formatDateTime } from '../lib/format';
import { useTheme } from '../lib/theme';

export type QuickFilterKey =
  | 'all'
  | 'overdue'
  | 'active'
  | 'warning'
  | 'inactive'
  | 'critical'
  | 'unknown'
  | 'left'
  | 'anomaly';

interface HeroBentoDeckProps {
  config: ClanConfigDTO;
  summary: DashboardSummaryDTO;
  members: MemberSummaryDTO[];
  dailyTrend: DailyTrendPoint[];
  recentWins: ClanEventDTO[];
  onQuickFilter: (filter: QuickFilterKey) => void;
  onSelectMember: (accountId: string) => void;
}

function ReadinessRing({
  rate,
  activeCount,
  total,
  isDark,
}: {
  rate: number;
  activeCount: number;
  total: number;
  isDark: boolean;
}) {
  const r = 40;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - rate / 100);

  return (
    <svg width="100" height="100" viewBox="0 0 100 100" className="shrink-0">
      <defs>
        <linearGradient id="readinessArc" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={isDark ? '#34D399' : '#059669'} />
          <stop offset="100%" stopColor={isDark ? '#F5B014' : '#D97706'} />
        </linearGradient>
      </defs>
      <circle
        cx="50"
        cy="50"
        r={r}
        fill="none"
        className="stroke-slate-900/10 dark:stroke-white/[0.08]"
        strokeWidth="7.5"
      />
      <circle
        cx="50"
        cy="50"
        r={r}
        fill="none"
        stroke="url(#readinessArc)"
        strokeWidth="7.5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform="rotate(-90 50 50)"
      />
      <text
        x="50"
        y="48"
        textAnchor="middle"
        className="font-mono-num fill-slate-900 dark:fill-slate-50"
        fontWeight="700"
        fontSize="20"
      >
        {rate}%
      </text>
      <text
        x="50"
        y="64"
        textAnchor="middle"
        className="fill-slate-500 dark:fill-[#8A9BB0]"
        fontSize="10.5"
      >
        {activeCount}/{total} 活跃
      </text>
    </svg>
  );
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: DailyTrendPoint }>;
}

function PulseTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-900/10 bg-white/95 px-3 py-2.5 text-xs shadow-xl backdrop-blur-md dark:border-white/12 dark:bg-[#0d121a]/95 dark:shadow-2xl">
      <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">{d.date}</div>
      <div className="mt-1.5 space-y-1 text-slate-600 dark:text-slate-300">
        <div className="flex items-center justify-between gap-5">
          <span className="text-slate-500 dark:text-slate-400">活跃成员</span>
          <strong className="font-mono-num text-sky-600 dark:text-sky-300">{d.activePlayers} 人</strong>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className="text-slate-500 dark:text-slate-400">总有效对局</span>
          <strong className="font-mono-num text-amber-600 dark:text-amber-300">{d.totalMatches} 局</strong>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className="text-slate-500 dark:text-slate-400">战队同排开黑</span>
          <strong className="font-mono-num text-emerald-600 dark:text-emerald-300">{d.squadMatches} 局</strong>
        </div>
        {d.wins > 0 && (
          <div className="flex items-center justify-between gap-5 border-t border-slate-900/10 pt-1 dark:border-white/10">
            <span className="text-amber-700 dark:text-amber-300">当日吃鸡</span>
            <strong className="font-mono-num text-amber-700 dark:text-amber-300">{d.wins} 场</strong>
          </div>
        )}
      </div>
    </div>
  );
}

export function HeroBentoDeck({
  config,
  summary,
  members,
  dailyTrend,
  recentWins,
  onQuickFilter,
  onSelectMember,
}: HeroBentoDeckProps) {
  const { isDark } = useTheme();
  const [chartMode, setChartMode] = useState<'matches' | 'players'>('matches');
  const [rightMode, setRightMode] = useState<'podium' | 'wins'>('podium');

  const total = Math.max(summary.totalMembers, 1);
  const pct = (n: number) => `${((n / total) * 100).toFixed(1)}%`;

  const top3 = [...members].sort((a, b) => b.score.total - a.score.total).slice(0, 3);

  const medalStyles = [
    'bg-gradient-to-br from-yellow-300 to-amber-600 text-amber-950 shadow-[0_2px_10px_rgba(245,158,11,0.35)]',
    'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-950',
    'bg-gradient-to-br from-orange-300 to-amber-700 text-amber-950',
  ];

  return (
    <section className="grid grid-cols-1 gap-4 xl:grid-cols-12 2xl:gap-5">
      {/* Bento 1: Clan Readiness Ring + Interactive Health Spectrum */}
      <Card className="bento-surface bento-gold-top flex flex-col justify-between rounded-2xl p-5 xl:col-span-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex justify-center sm:justify-start">
            <ReadinessRing
              rate={summary.activeRate}
              activeCount={summary.activeCount}
              total={summary.totalMembers}
              isDark={isDark}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">全队活跃健康度</h2>
              <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                活跃 ≤{config.activeDaysThreshold}天
              </span>
            </div>

            {/* Segmented Health Bar */}
            <div className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-slate-900/10 dark:bg-black/45">
              <div
                style={{ width: pct(summary.activeCount) }}
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                title={`活跃 ${summary.activeCount} 人`}
              />
              <div
                style={{ width: pct(summary.warningCount) }}
                className="h-full rounded-full bg-amber-400 transition-all duration-300"
                title={`预警 ${summary.warningCount} 人`}
              />
              <div
                style={{ width: pct(summary.inactiveCount) }}
                className="h-full rounded-full bg-orange-500 transition-all duration-300"
                title={`失活 ${summary.inactiveCount} 人`}
              />
              <div
                style={{ width: pct(summary.criticalCount) }}
                className="h-full rounded-full bg-rose-500 transition-all duration-300"
                title={`严重失活 ${summary.criticalCount} 人`}
              />
              <div
                style={{ width: pct(summary.unknownCount) }}
                className="h-full rounded-full bg-slate-400 dark:bg-slate-500 transition-all duration-300"
                title={`无近14天记录 ${summary.unknownCount} 人`}
              />
            </div>

            {/* Interactive Clickable Breakdown Pills */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {(
                [
                  ['active', '活跃', summary.activeCount, 'bg-emerald-500 dark:bg-emerald-400'],
                  ['warning', '预警', summary.warningCount, 'bg-amber-500 dark:bg-amber-400'],
                  ['inactive', '失活', summary.inactiveCount, 'bg-orange-500 dark:bg-orange-400'],
                  ['critical', '严重', summary.criticalCount, 'bg-rose-500 dark:bg-rose-400'],
                  ['unknown', '无记录', summary.unknownCount, 'bg-slate-400'],
                ] as const
              ).map(([key, label, count, dotCls]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onQuickFilter(key)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-900/10 bg-slate-900/[0.03] px-2.5 py-1 text-[11.5px] text-slate-600 transition hover:border-amber-500/45 hover:bg-amber-500/[0.07] hover:text-slate-950 dark:border-white/8 dark:bg-white/[0.03] dark:text-slate-300 dark:hover:border-amber-400/40 dark:hover:bg-white/[0.07] dark:hover:text-white cursor-pointer"
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${dotCls}`} />
                  <span>{label}</span>
                  <strong className="font-mono-num text-slate-900 dark:text-slate-100">{count}</strong>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom inline quick-alert stats */}
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-900/[0.08] pt-3.5 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => onQuickFilter('overdue')}
            className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 text-left transition hover:border-rose-500/40 hover:bg-rose-500/[0.06] dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:border-rose-400/35 dark:hover:bg-rose-500/[0.06] cursor-pointer"
          >
            <div className="text-[11px] text-slate-500 dark:text-slate-400">超 {config.warningDaysThreshold} 天失活</div>
            <div className="font-mono-num mt-0.5 text-lg font-bold text-rose-600 dark:text-rose-400">
              {summary.overdueCount}
              <span className="ml-1 text-[11px] font-normal text-slate-500">人</span>
            </div>
          </button>
          <div className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 dark:border-white/[0.06] dark:bg-white/[0.02]">
            <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <Flame className="h-3 w-3 text-amber-500 dark:text-amber-400" />
              14天开黑
            </div>
            <div className="font-mono-num mt-0.5 text-lg font-bold text-amber-600 dark:text-amber-400">
              {summary.squadMatches14d}
              <span className="ml-1 text-[11px] font-normal text-slate-500">局</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onQuickFilter('anomaly')}
            className="rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 text-left transition hover:border-amber-500/45 hover:bg-amber-500/[0.06] dark:border-white/[0.06] dark:bg-white/[0.02] dark:hover:border-amber-400/35 dark:hover:bg-amber-500/[0.06] cursor-pointer"
          >
            <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <ShieldAlert className="h-3 w-3 text-amber-500 dark:text-amber-400" />
              异常提醒
            </div>
            <div className="font-mono-num mt-0.5 text-lg font-bold text-amber-600 dark:text-amber-300">
              {summary.anomalyCount}
              <span className="ml-1 text-[11px] font-normal text-slate-500">人</span>
            </div>
          </button>
        </div>
      </Card>

      {/* Bento 2: Upgraded Interactive 14-Day Recharts Activity Pulse Chart */}
      <Card className="bento-surface rounded-2xl p-5 xl:col-span-5 flex flex-col justify-between">
        <div>
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">
                近 14 天战队活跃脉冲
              </h2>
              {summary.wins14d > 0 && (
                <Chip size="sm" variant="soft" color="warning" className="font-mono-num shrink-0">
                  <Trophy className="h-3 w-3 shrink-0" />
                  <span>{summary.wins14d} 吃鸡</span>
                </Chip>
              )}
            </div>

            <Tabs
              selectedKey={chartMode}
              onSelectionChange={(k) => setChartMode(String(k) as 'matches' | 'players')}
              className="w-fit shrink-0"
            >
              <Tabs.ListContainer className="w-fit border border-slate-900/[0.08] bg-slate-900/[0.04] dark:border-white/[0.07] dark:bg-white/[0.03]">
                <Tabs.List className="w-fit bg-transparent p-0.5">
                  <Tabs.Tab id="matches" className="whitespace-nowrap px-2.5 py-1 text-[11.5px]">
                    对局/开黑
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="players" className="whitespace-nowrap px-2.5 py-1 text-[11.5px]">
                    活跃人数
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            {chartMode === 'matches' ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3 rounded-full bg-amber-600 dark:bg-amber-400" />
                  全队每日总对局
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-emerald-600 dark:bg-emerald-500" />
                  战队同排开黑局
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3 rounded-full bg-sky-600 dark:bg-sky-400" />
                每日至少参与 1 场有效对局的战队活跃人数变化
              </span>
            )}
          </div>
        </div>

        <div className="mt-3 h-[168px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={dailyTrend} margin={{ top: 8, right: 6, left: -24, bottom: 0 }}>
              <defs>
                <linearGradient id="pulseGoldFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={isDark ? '#F5B014' : '#D97706'} stopOpacity={isDark ? 0.34 : 0.24} />
                  <stop offset="100%" stopColor={isDark ? '#F5B014' : '#D97706'} stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="pulseSkyFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={isDark ? '#38BDF8' : '#0284C7'} stopOpacity={isDark ? 0.34 : 0.24} />
                  <stop offset="100%" stopColor={isDark ? '#38BDF8' : '#0284C7'} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke={isDark ? 'rgba(255,255,255,0.055)' : 'rgba(15,23,42,0.08)'}
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fill: isDark ? '#7c8ea3' : '#64748b', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: isDark ? '#7c8ea3' : '#64748b', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <RechartsTooltip
                content={<PulseTooltip />}
                cursor={{
                  fill: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.04)',
                  stroke: isDark ? 'rgba(245,176,20,0.35)' : 'rgba(217,119,6,0.45)',
                }}
              />
              {chartMode === 'matches' ? (
                <>
                  <Bar
                    dataKey="squadMatches"
                    name="战队同排开黑"
                    fill={isDark ? '#10B981' : '#059669'}
                    fillOpacity={isDark ? 0.78 : 0.8}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={18}
                  />
                  <Area
                    type="monotone"
                    dataKey="totalMatches"
                    name="总有效对局"
                    stroke={isDark ? '#F5B014' : '#D97706'}
                    strokeWidth={2.2}
                    fill="url(#pulseGoldFill)"
                    activeDot={{
                      r: 4.5,
                      fill: isDark ? '#F8C846' : '#F59E0B',
                      stroke: isDark ? '#07090d' : '#ffffff',
                      strokeWidth: 2,
                    }}
                  />
                </>
              ) : (
                <Area
                  type="monotone"
                  dataKey="activePlayers"
                  name="活跃人数"
                  stroke={isDark ? '#38BDF8' : '#0284C7'}
                  strokeWidth={2.2}
                  fill="url(#pulseSkyFill)"
                  activeDot={{
                    r: 4.5,
                    fill: isDark ? '#7DD3FC' : '#0EA5E9',
                    stroke: isDark ? '#07090d' : '#ffffff',
                    strokeWidth: 2,
                  }}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Bento 3: Top Contributors Podium / Latest Chicken Dinners */}
      <Card className="bento-surface rounded-2xl p-5 xl:col-span-3 flex flex-col justify-between">
        <div className="flex h-8 items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 whitespace-nowrap text-sm font-bold text-amber-700 dark:text-amber-300">
            <Trophy className="h-4 w-4 shrink-0" />
            <span>{rightMode === 'podium' ? '14 天贡献前三' : '最新吃鸡战报'}</span>
          </div>
          <Tabs
            selectedKey={rightMode}
            onSelectionChange={(k) => setRightMode(String(k) as 'podium' | 'wins')}
            className="w-fit shrink-0"
          >
            <Tabs.ListContainer className="w-fit border border-slate-900/[0.08] bg-slate-900/[0.04] dark:border-white/[0.07] dark:bg-white/[0.03]">
              <Tabs.List className="w-fit bg-transparent p-0.5">
                <Tabs.Tab id="podium" className="whitespace-nowrap px-2.5 py-1 text-[11.5px]">
                  贡献榜
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="wins" className="whitespace-nowrap px-2.5 py-1 text-[11.5px]">
                  吃鸡 ({recentWins.length})
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        <div className="mt-3 flex h-[196px] flex-col justify-start gap-2">
          {rightMode === 'podium' ? (
            top3.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                <Users className="mb-2 h-6 w-6 opacity-40" />
                导入成员并同步后展示贡献排行
              </div>
            ) : (
              top3.map((m, idx) => (
                <button
                  key={m.accountId}
                  type="button"
                  onClick={() => onSelectMember(m.accountId)}
                  className="flex h-[60px] w-full shrink-0 items-center justify-between gap-2.5 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.02] px-3 text-left transition hover:border-amber-500/45 hover:bg-amber-500/[0.07] dark:border-white/[0.06] dark:bg-white/[0.025] dark:hover:border-amber-400/35 dark:hover:bg-amber-400/[0.06] cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-extrabold ${medalStyles[idx]}`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                        {m.currentName}
                      </div>
                      <div className="font-mono-num truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {m.matches14d}局 · {m.squadMatches14d}开黑 · {m.hours14d}h
                      </div>
                    </div>
                  </div>
                  <span className="font-mono-num shrink-0 text-base font-extrabold text-amber-600 dark:text-amber-300">
                    {m.score.total}
                  </span>
                </button>
              ))
            )
          ) : recentWins.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
              <Trophy className="mb-2 h-6 w-6 opacity-40" />
              暂无同步到的吃鸡战报
            </div>
          ) : (
            recentWins.slice(0, 3).map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => ev.accountId && onSelectMember(ev.accountId)}
                className="flex h-[60px] w-full shrink-0 flex-col justify-center gap-1 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] px-3 text-left transition hover:border-amber-500/55 hover:bg-amber-500/[0.12] dark:border-amber-400/20 dark:bg-amber-400/[0.05] dark:hover:border-amber-400/45 dark:hover:bg-amber-400/[0.1] cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-bold text-amber-800 dark:text-amber-200">{ev.title}</span>
                  <span className="font-mono-num shrink-0 text-[10.5px] text-slate-500 dark:text-slate-400">
                    {formatDateTime(ev.occurredAt)}
                  </span>
                </div>
                <div className="truncate text-[11px] text-slate-600 dark:text-slate-300">{ev.detail}</div>
              </button>
            ))
          )}
        </div>
      </Card>
    </section>
  );
}
