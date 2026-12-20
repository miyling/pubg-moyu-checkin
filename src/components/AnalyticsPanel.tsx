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
  const topContributors = [...members]
    .sort((a, b) => b.score.total - a.score.total)
    .slice(0, 8);

  const medalStyles = [
    'bg-gradient-to-br from-yellow-300 to-amber-600 text-amber-950',
    'bg-gradient-to-br from-slate-200 to-slate-400 text-slate-950',
    'bg-gradient-to-br from-orange-300 to-amber-700 text-amber-950',
  ];

  return (
    <div className="mt-4 space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 14-day Detailed Dual-Axis Chart */}
        <Card className="bento-surface rounded-2xl p-5 lg:col-span-7">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-slate-100">近 14 天活跃与战队开黑明细</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              对比每日总对局、同队开黑局与活跃人数变化
            </p>
          </div>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailyTrend} margin={{ top: 10, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#8a9bb0', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#8a9bb0', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: '#0e131c',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: '12px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar
                  dataKey="totalMatches"
                  name="总有效对局"
                  fill="#334155"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={20}
                />
                <Bar
                  dataKey="squadMatches"
                  name="战队同排开黑"
                  fill="#F5B014"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={20}
                />
                <Line
                  type="monotone"
                  dataKey="activePlayers"
                  name="活跃成员数"
                  stroke="#34D399"
                  strokeWidth={2.2}
                  dot={{ r: 3, fill: '#34D399' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Golden Squad Pairs */}
        <Card className="bento-surface rounded-2xl p-5 lg:col-span-5">
          <div className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-100">
            <Flame className="h-4 w-4 text-amber-400" />
            <span>黄金开黑搭档榜（近 14 天）</span>
          </div>

          {squadPairs.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">
              暂未发现同队组排记录，完成对局同步后自动统计。
            </div>
          ) : (
            <div className="space-y-2">
              {squadPairs.slice(0, 7).map((p, idx) => (
                <div
                  key={`${p.memberA}-${p.memberB}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5 text-xs">
                    <span
                      className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-bold ${
                        idx < 3 ? medalStyles[idx] : 'bg-white/[0.06] text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="truncate font-semibold text-slate-100">{p.memberA}</span>
                    <span className="text-slate-500">×</span>
                    <span className="truncate font-semibold text-slate-100">{p.memberB}</span>
                  </div>
                  <div className="font-mono-num shrink-0 text-xs">
                    <strong className="text-amber-300">{p.matches} 局</strong>
                    {p.wins > 0 && (
                      <span className="ml-2 inline-flex items-center gap-0.5 text-emerald-300">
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
      <Card className="bento-surface rounded-2xl p-5">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-slate-100">活跃贡献榜 Top 8（近 14 天）</h3>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {topContributors.map((m, idx) => (
            <button
              key={m.accountId}
              type="button"
              onClick={() => onSelectMember(m.accountId)}
              className="flex flex-col gap-2 rounded-xl border border-white/[0.065] bg-white/[0.025] p-3.5 text-left transition hover:border-amber-400/35 hover:bg-amber-400/[0.05] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`font-mono-num grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-bold ${
                      idx < 3 ? medalStyles[idx] : 'bg-white/[0.06] text-slate-400'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <span className="truncate text-sm font-bold text-slate-100">{m.currentName}</span>
                </div>
                <span className="font-mono-num text-base font-extrabold text-amber-300">
                  {m.score.total}
                </span>
              </div>
              <div className="font-mono-num text-xs text-slate-400">
                {m.matches14d} 局 · 开黑 <span className="text-amber-300">{m.squadMatches14d}</span> ·{' '}
                {m.hours14d.toFixed(1)}h
                {m.wins14d > 0 && <span className="ml-1.5 text-emerald-300">· {m.wins14d}吃鸡</span>}
              </div>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
