import { Card } from '@heroui/react';
import { Flame, Trophy } from 'lucide-react';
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
import type {
  DailyTrendPoint,
  MemberSummaryDTO,
  SquadPairDTO,
} from '../../shared/types';
import { useTheme } from '../lib/theme';

interface AnalyticsPanelProps {
  members: MemberSummaryDTO[];
  dailyTrend: DailyTrendPoint[];
  squadPairs: SquadPairDTO[];
  onSelectMember: (accountId: string) => void;
}

export function AnalyticsPanel({
  members,
  dailyTrend,
  squadPairs,
  onSelectMember,
}: AnalyticsPanelProps) {
  const { isDark } = useTheme();
  const topContributors = [...members]
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, 8);

  const medalStyles = [
    'bg-gradient-to-br from-yellow-300 to-amber-600 text-amber-950',
    'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-950',
    'bg-gradient-to-br from-orange-300 to-amber-700 text-amber-950',
  ];

  return (
    <div className="mt-5 space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 14-day Detailed Dual-Axis Chart */}
        <Card className="bento-surface flex flex-col gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-7">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">近 14 天活跃与战队开黑明细</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              对比每日总对局、同队开黑局与活跃人数变化
            </p>
          </div>
          <div className="relative h-[260px] w-full lg:h-auto lg:min-h-[260px] lg:flex-1">
            <div className="h-full w-full lg:absolute lg:inset-0">
              <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailyTrend} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)'}
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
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
                  dot={{ r: 3, fill: isDark ? '#34D399' : '#059669' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
            </div>
          </div>
        </Card>

        {/* Golden Squad Pairs */}
        <Card className="bento-surface flex flex-col gap-4 rounded-2xl p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Flame className="h-4 w-4 text-amber-500 dark:text-amber-400" />
            <span>黄金开黑搭档榜（近 14 天）</span>
          </div>

          {squadPairs.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-900/[0.08] bg-slate-900/[0.015] px-4 py-12 text-center text-xs text-slate-500 dark:border-white/[0.07] dark:bg-white/[0.015] dark:text-slate-400">
              暂未发现同队组排记录，完成对局同步后自动统计。
            </div>
          ) : (
            <div className="space-y-2.5">
              {squadPairs.slice(0, 7).map((p, idx) => (
                <div
                  key={`${p.memberA}-${p.memberB}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.02] px-3 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.025]"
                >
                  <div className="flex min-w-0 items-center gap-2.5 text-xs">
                    <span
                      className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-bold ${
                        idx < 3
                          ? medalStyles[idx]
                          : 'bg-slate-900/[0.07] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{p.memberA}</span>
                    <span className="text-slate-400 dark:text-slate-500">×</span>
                    <span className="truncate font-semibold text-slate-900 dark:text-slate-100">{p.memberB}</span>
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

      {/* Top Contributors Grid */}
      <Card className="bento-surface gap-4 rounded-2xl p-5 sm:p-6">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">活跃贡献榜 Top 8（近 14 天）</h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {topContributors.map((m, idx) => (
            <button
              key={m.accountId}
              type="button"
              onClick={() => onSelectMember(m.accountId)}
              className="flex flex-col gap-2 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.02] p-3.5 text-left transition hover:border-amber-500/45 hover:bg-amber-500/[0.07] dark:border-white/[0.065] dark:bg-white/[0.025] dark:hover:border-amber-400/35 dark:hover:bg-amber-400/[0.05] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-bold ${
                      idx < 3
                        ? medalStyles[idx]
                        : 'bg-slate-900/[0.07] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{m.currentName}</span>
                </div>
                <span className="font-mono-num text-base font-extrabold text-amber-600 dark:text-amber-300">
                  {m.score.total}
                </span>
              </div>
              <div className="font-mono-num text-xs text-slate-500 dark:text-slate-400">
                {m.matches14d} 局 · 开黑 <span className="text-amber-600 dark:text-amber-300">{m.squadMatches14d}</span> ·{' '}
                {m.hours14d.toFixed(1)}h
                {m.wins14d > 0 && <span className="ml-1.5 text-emerald-600 dark:text-emerald-300">· {m.wins14d}吃鸡</span>}
              </div>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
