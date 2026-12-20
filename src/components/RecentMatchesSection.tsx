import { useMemo, useState } from 'react';
import { Button, Chip } from '@heroui/react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  Flame,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import type { MemberMatchItemDTO } from '../../shared/types';
import {
  formatDateTime,
  formatDurationMMSS,
  formatGameMode,
  formatMatchType,
  getMapBadgeClass,
} from '../lib/format';

interface RecentMatchesSectionProps {
  matches: MemberMatchItemDTO[];
}

type MatchFilter = 'all' | 'squad' | 'top10';

export function RecentMatchesSection({ matches }: RecentMatchesSectionProps) {
  const [filter, setFilter] = useState<MatchFilter>('all');
  const [expanded, setExpanded] = useState(false);

  const counts = useMemo(() => {
    let squad = 0;
    let top10 = 0;
    let wins = 0;
    let kills = 0;
    let assists = 0;
    let damage = 0;
    let survivedSec = 0;

    for (const m of matches) {
      if (m.isClanSquad) squad++;
      if (m.won) wins++;
      if (m.winPlace > 0 && m.winPlace <= 10) top10++;
      kills += m.kills;
      assists += m.assists;
      damage += m.damageDealt;
      survivedSec += m.timeSurvived;
    }

    const n = Math.max(matches.length, 1);
    return {
      total: matches.length,
      squad,
      top10,
      wins,
      avgDamage: Math.round(damage / n),
      avgKills: (kills / n).toFixed(1),
      avgAssists: (assists / n).toFixed(1),
      top10Rate: matches.length > 0 ? Math.round((top10 / matches.length) * 100) : 0,
      avgSurvivedSec: Math.round(survivedSec / n),
    };
  }, [matches]);

  const filtered = useMemo(() => {
    return matches.filter((m) => {
      if (filter === 'squad') return m.isClanSquad;
      if (filter === 'top10') return m.won || (m.winPlace > 0 && m.winPlace <= 10);
      return true;
    });
  }, [matches, filter]);

  const visible = expanded ? filtered : filtered.slice(0, 6);

  return (
    <div className="space-y-3">
      {/* Header + Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
          <Swords className="h-3.5 w-3.5 text-amber-400" />
          <span>近期有效对局明细</span>
          <span className="font-mono-num text-[11px] font-normal text-slate-400">
            (近 {counts.total} 场)
          </span>
        </div>

        {counts.total > 0 && (
          <div className="flex items-center gap-1">
            {(
              [
                ['all', `全部 ${counts.total}`],
                ['squad', `战队同排 ${counts.squad}`],
                ['top10', `前十 ${counts.top10}`],
              ] as Array<[MatchFilter, string]>
            ).map(([k, label]) => (
              <Button
                key={k}
                size="sm"
                variant={filter === k ? 'primary' : 'secondary'}
                onPress={() => {
                  setFilter(k);
                  setExpanded(false);
                }}
                className="h-6 rounded-full px-2.5 text-[11px]"
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>

      {counts.total === 0 ? (
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-xs text-slate-400">
          近 14 天暂无对局记录。
        </div>
      ) : (
        <>
          {/* Recent Combat Form 4-Stat Strip */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-2.5 py-2">
              <div className="text-[10.5px] text-slate-400">场均伤害</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-amber-300">
                {counts.avgDamage}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-2.5 py-2">
              <div className="text-[10.5px] text-slate-400">场均击杀 / 助</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-slate-100">
                {counts.avgKills}
                <span className="ml-1 text-[11px] font-normal text-slate-400">
                  / {counts.avgAssists}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-2.5 py-2">
              <div className="text-[10.5px] text-slate-400">前十率</div>
              <div className="font-mono-num mt-0.5 flex items-baseline gap-1 text-sm font-bold text-emerald-400">
                <span>{counts.top10Rate}%</span>
                {counts.wins > 0 && (
                  <span className="text-[10.5px] font-semibold text-amber-300">
                    ({counts.wins}鸡)
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-2.5 py-2">
              <div className="text-[10.5px] text-slate-400">平均存活</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-sky-300">
                {formatDurationMMSS(counts.avgSurvivedSec)}
              </div>
            </div>
          </div>

          {/* Match Telemetry Strips */}
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-6 text-center text-xs text-slate-400">
              当前筛选条件下无匹配对局。
            </div>
          ) : (
            <div className="space-y-2.5">
              {visible.map((r) => {
                const isWin = r.won;
                const isTop10 = !isWin && r.winPlace > 0 && r.winPlace <= 10;
                const mt = formatMatchType(r.matchType);
                const dmg = Math.round(r.damageDealt);
                const dmgPct = Math.min(100, Math.round((dmg / 800) * 100));

                const cardAccent = isWin
                  ? 'border-amber-400/35 border-l-amber-400 bg-gradient-to-r from-amber-500/[0.11] via-amber-500/[0.03] to-white/[0.02]'
                  : isTop10
                    ? 'border-emerald-400/20 border-l-emerald-400/90 bg-gradient-to-r from-emerald-500/[0.07] to-white/[0.02]'
                    : 'border-white/[0.07] border-l-slate-600/70 bg-white/[0.025]';

                const rankBadgeCls = isWin
                  ? 'bg-gradient-to-br from-yellow-300 to-amber-500 text-amber-950 shadow-[0_2px_10px_rgba(245,176,20,0.35)]'
                  : isTop10
                    ? 'bg-emerald-500/18 text-emerald-300 border border-emerald-400/30'
                    : 'bg-white/[0.06] text-slate-300 border border-white/[0.08]';

                return (
                  <div
                    key={r.matchId}
                    className={`rounded-xl border border-l-[3px] p-3 transition hover:border-white/20 ${cardAccent}`}
                  >
                    {/* Top row: Rank + Map + Mode + Type + Time */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`font-mono-num inline-flex h-6 min-w-[42px] items-center justify-center gap-1 rounded-md px-1.5 text-xs font-extrabold ${rankBadgeCls}`}
                        >
                          {isWin && <Trophy className="h-3 w-3" />}
                          #{r.winPlace || '—'}
                        </span>

                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${getMapBadgeClass(r.mapLabel)}`}
                        >
                          {r.mapLabel}
                        </span>

                        <span className="text-xs font-medium text-slate-200">
                          {formatGameMode(r.gameMode)}
                        </span>

                        {mt.isRanked ? (
                          <Chip size="sm" variant="soft" color="warning" className="h-5 px-1.5 text-[10px]">
                            {mt.label}
                          </Chip>
                        ) : mt.label !== '常规' ? (
                          <Chip size="sm" variant="soft" color="default" className="h-5 px-1.5 text-[10px]">
                            {mt.label}
                          </Chip>
                        ) : null}
                      </div>

                      <span className="font-mono-num text-[11px] text-slate-400">
                        {formatDateTime(r.matchCreatedAt)}
                      </span>
                    </div>

                    {/* Middle row: 3-column Combat Telemetry */}
                    <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-black/25 px-2.5 py-2">
                      <div>
                        <div className="flex items-center gap-1 text-[10.5px] text-slate-400">
                          <Crosshair className="h-3 w-3 text-slate-400" />
                          <span>击杀 / 助攻</span>
                        </div>
                        <div className="font-mono-num mt-0.5 text-xs font-bold">
                          <span className={r.kills >= 4 ? 'text-amber-300' : 'text-slate-100'}>
                            {r.kills} 杀
                          </span>
                          <span className="ml-1 font-normal text-slate-400">
                            · {r.assists} 助
                          </span>
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Flame className="h-3 w-3 text-amber-400/80" />
                            伤害
                          </span>
                          <span
                            className={`font-mono-num font-bold ${
                              dmg >= 400 ? 'text-amber-300' : 'text-slate-200'
                            }`}
                          >
                            {dmg}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className={`h-full rounded-full ${
                              dmg >= 400
                                ? 'bg-gradient-to-r from-amber-500 to-yellow-300'
                                : 'bg-gradient-to-r from-sky-500 to-emerald-400'
                            }`}
                            style={{ width: `${Math.max(dmg > 0 ? 6 : 0, dmgPct)}%` }}
                          />
                        </div>
                      </div>

                      <div className="text-right">
                        <div className="inline-flex items-center justify-end gap-1 text-[10.5px] text-slate-400">
                          <Clock className="h-3 w-3" />
                          <span>存活</span>
                        </div>
                        <div className="font-mono-num mt-0.5 text-xs font-semibold text-slate-200">
                          {formatDurationMMSS(r.timeSurvived)}
                        </div>
                      </div>
                    </div>

                    {/* Footer row: Clan Squadmates Ribbon */}
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                      {r.clanTeammates.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                            <Users className="h-3 w-3" />
                            战队同排
                          </span>
                          {r.clanTeammates.map((mate) => (
                            <span
                              key={mate}
                              className="rounded border border-amber-400/25 bg-amber-400/10 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-200"
                            >
                              {mate}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-500">单排 / 路人队伍</span>
                      )}
                      {isWin && (
                        <span className="font-semibold text-amber-300">大吉大利 · 今晚吃鸡</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Expand / Collapse */}
          {filtered.length > 6 && (
            <Button
              size="sm"
              variant="secondary"
              fullWidth
              onPress={() => setExpanded((prev) => !prev)}
              className="text-xs"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  收起部分对局
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  展开剩余 {filtered.length - 6} 场对局（共 {filtered.length} 场）
                </>
              )}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
