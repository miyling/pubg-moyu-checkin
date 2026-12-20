import { useCallback, useMemo, useRef, useState } from 'react';
import { Button, Chip, Spinner } from '@heroui/react';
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
import type { MatchRosterDTO, MemberMatchItemDTO } from '../../shared/types';
import { api } from '../api/client';
import {
  formatDateTime,
  formatDurationMMSS,
  formatGameMode,
  formatMatchType,
  getMapBadgeClass,
} from '../lib/format';

interface RecentMatchesSectionProps {
  accountId: string;
  clanKey?: string;
  matches: MemberMatchItemDTO[];
  onSelectMember?: (accountId: string) => void;
}

type MatchFilter = 'all' | 'squad' | 'top10';

function formatDeathType(deathType: string, won: boolean): string {
  switch ((deathType || '').toLowerCase()) {
    case 'alive':
      return won ? '吃鸡存活' : '存活';
    case 'byplayer':
      return '被淘汰';
    case 'byzone':
      return '毒圈淘汰';
    case 'suicide':
      return '自损淘汰';
    case 'logout':
      return '断线离场';
    default:
      return '';
  }
}

export function RecentMatchesSection({
  accountId,
  clanKey,
  matches,
  onSelectMember,
}: RecentMatchesSectionProps) {
  const [filter, setFilter] = useState<MatchFilter>('all');
  const [expanded, setExpanded] = useState(false);

  const [openMatches, setOpenMatches] = useState<Record<string, boolean>>({});
  const [rosterMap, setRosterMap] = useState<Record<string, MatchRosterDTO>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [errorMap, setErrorMap] = useState<Record<string, string>>({});
  const inflightRef = useRef<Set<string>>(new Set());

  const loadRoster = useCallback(
    async (matchId: string, force = false) => {
      if (!force && rosterMap[matchId]) return;
      if (inflightRef.current.has(matchId)) return;

      inflightRef.current.add(matchId);
      setLoadingMap((prev) => ({ ...prev, [matchId]: true }));
      setErrorMap((prev) => {
        if (!prev[matchId]) return prev;
        const next = { ...prev };
        delete next[matchId];
        return next;
      });

      try {
        const data = await api.getMatchRoster(accountId, matchId, clanKey);
        setRosterMap((prev) => ({ ...prev, [matchId]: data }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : '加载队伍数据失败';
        setErrorMap((prev) => ({ ...prev, [matchId]: msg }));
      } finally {
        inflightRef.current.delete(matchId);
        setLoadingMap((prev) => ({ ...prev, [matchId]: false }));
      }
    },
    [accountId, clanKey, rosterMap]
  );

  const toggleMatchRoster = useCallback(
    (matchId: string) => {
      const nextOpen = !openMatches[matchId];
      setOpenMatches((prev) => ({ ...prev, [matchId]: nextOpen }));
      if (nextOpen && !rosterMap[matchId]) {
        void loadRoster(matchId);
      }
    },
    [loadRoster, openMatches, rosterMap]
  );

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
    <div className="space-y-3.5">
      {/* Header + Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
          <Swords className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
          <span>近期有效对局明细</span>
          <span className="font-mono-num text-[11px] font-normal text-slate-500 dark:text-slate-400">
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
        <div className="rounded-xl border border-slate-900/[0.08] bg-white p-4 text-xs text-slate-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-400">
          近 14 天暂无对局记录。
        </div>
      ) : (
        <>
          {/* Recent Combat Form 4-Stat Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-900/[0.08] bg-white px-2.5 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">场均伤害</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-amber-600 dark:text-amber-300">
                {counts.avgDamage}
              </div>
            </div>
            <div className="rounded-xl border border-slate-900/[0.08] bg-white px-2.5 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">场均击杀 / 助</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                {counts.avgKills}
                <span className="ml-1 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                  / {counts.avgAssists}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-900/[0.08] bg-white px-2.5 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">前十率</div>
              <div className="font-mono-num mt-0.5 flex items-baseline gap-1 text-sm font-bold text-emerald-600 dark:text-emerald-400">
                <span>{counts.top10Rate}%</span>
                {counts.wins > 0 && (
                  <span className="text-[10.5px] font-semibold text-amber-600 dark:text-amber-300">
                    ({counts.wins}鸡)
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-xl border border-slate-900/[0.08] bg-white px-2.5 py-2 dark:border-white/[0.06] dark:bg-white/[0.025]">
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400">平均存活</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-sky-600 dark:text-sky-300">
                {formatDurationMMSS(counts.avgSurvivedSec)}
              </div>
            </div>
          </div>

          {/* Match Telemetry Strips */}
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-slate-900/[0.08] bg-white px-4 py-6 text-center text-xs text-slate-500 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-400">
              当前筛选条件下无匹配对局。
            </div>
          ) : (
            <div className="space-y-3">
              {visible.map((r) => {
                const isWin = r.won;
                const isTop10 = !isWin && r.winPlace > 0 && r.winPlace <= 10;
                const mt = formatMatchType(r.matchType);
                const dmg = Math.round(r.damageDealt);
                const dmgPct = Math.min(100, Math.round((dmg / 800) * 100));
                const isCardOpen = Boolean(openMatches[r.matchId]);
                const isSoloMode = (r.gameMode || '').toLowerCase().startsWith('solo');
                const roster = rosterMap[r.matchId];
                const isRosterLoading = Boolean(loadingMap[r.matchId]);
                const rosterError = errorMap[r.matchId];

                // Use explicit per-side border colors so :hover never clobbers the left accent bar
                const cardAccent = isWin
                  ? isCardOpen
                    ? 'border-y-amber-500/55 border-r-amber-500/55 border-l-amber-500 bg-gradient-to-r from-amber-500/[0.12] via-amber-500/[0.04] to-white dark:border-y-amber-400/55 dark:border-r-amber-400/55 dark:border-l-amber-300 dark:from-amber-500/[0.13] dark:via-amber-500/[0.04] dark:to-white/[0.025]'
                    : 'border-y-amber-500/35 border-r-amber-500/35 border-l-amber-500 hover:border-y-amber-500/60 hover:border-r-amber-500/60 hover:border-l-amber-600 bg-gradient-to-r from-amber-500/[0.1] via-amber-500/[0.03] to-white dark:border-y-amber-400/35 dark:border-r-amber-400/35 dark:border-l-amber-400 dark:hover:border-y-amber-400/60 dark:hover:border-r-amber-400/60 dark:hover:border-l-amber-300 dark:from-amber-500/[0.11] dark:via-amber-500/[0.03] dark:to-white/[0.02]'
                  : isTop10
                    ? isCardOpen
                      ? 'border-y-emerald-500/45 border-r-emerald-500/45 border-l-emerald-500 bg-gradient-to-r from-emerald-500/[0.09] to-white dark:border-y-emerald-400/45 dark:border-r-emerald-400/45 dark:border-l-emerald-300 dark:from-emerald-500/[0.09] dark:to-white/[0.025]'
                      : 'border-y-emerald-500/25 border-r-emerald-500/25 border-l-emerald-500 hover:border-y-emerald-500/50 hover:border-r-emerald-500/50 hover:border-l-emerald-600 bg-gradient-to-r from-emerald-500/[0.07] to-white dark:border-y-emerald-400/22 dark:border-r-emerald-400/22 dark:border-l-emerald-400/90 dark:hover:border-y-emerald-400/45 dark:hover:border-r-emerald-400/45 dark:hover:border-l-emerald-300 dark:from-emerald-500/[0.07] dark:to-white/[0.02]'
                    : isCardOpen
                      ? 'border-y-slate-900/20 border-r-slate-900/20 border-l-slate-500 bg-white dark:border-y-white/20 dark:border-r-white/20 dark:border-l-slate-400 dark:bg-white/[0.035]'
                      : 'border-y-slate-900/[0.09] border-r-slate-900/[0.09] border-l-slate-400 hover:border-y-slate-900/20 hover:border-r-slate-900/20 hover:border-l-slate-500 bg-white dark:border-y-white/[0.08] dark:border-r-white/[0.08] dark:border-l-slate-500/80 dark:hover:border-y-white/20 dark:hover:border-r-white/20 dark:hover:border-l-slate-400 dark:bg-white/[0.025]';

                const rankBadgeCls = isWin
                  ? 'bg-gradient-to-br from-yellow-300 to-amber-500 text-amber-950 shadow-[0_2px_10px_rgba(245,176,20,0.35)]'
                  : isTop10
                    ? 'bg-emerald-500/14 text-emerald-700 border border-emerald-500/30 dark:bg-emerald-500/18 dark:text-emerald-300 dark:border-emerald-400/30'
                    : 'bg-slate-900/[0.06] text-slate-700 border border-slate-900/10 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/[0.08]';

                const maxMemberDamage = roster
                  ? Math.max(...roster.members.map((m) => m.damageDealt), 0)
                  : 0;

                return (
                  <div
                    key={r.matchId}
                    className={`overflow-hidden rounded-xl border border-l-[3px] shadow-2xs transition-colors dark:shadow-none ${cardAccent}`}
                  >
                    {/* Clickable Match Summary */}
                    <button
                      type="button"
                      aria-expanded={isCardOpen}
                      onClick={() => toggleMatchRoster(r.matchId)}
                      className="group block w-full cursor-pointer p-3.5 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-amber-500/60 dark:focus-visible:ring-amber-400/60"
                    >
                      {/* Top row: Rank + Map + Mode + Type + Time + Expand Cue */}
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

                          <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                            {formatGameMode(r.gameMode)}
                          </span>

                          {mt.isRanked ? (
                            <Chip
                              size="sm"
                              variant="soft"
                              color="warning"
                              className="h-5 px-1.5 text-[10px]"
                            >
                              {mt.label}
                            </Chip>
                          ) : mt.label !== '常规' ? (
                            <Chip
                              size="sm"
                              variant="soft"
                              color="default"
                              className="h-5 px-1.5 text-[10px]"
                            >
                              {mt.label}
                            </Chip>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                            {formatDateTime(r.matchCreatedAt)}
                          </span>
                          <span
                            className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
                              isCardOpen
                                ? 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/12 dark:text-amber-200'
                                : 'border-slate-900/10 bg-slate-900/[0.04] text-slate-600 group-hover:border-slate-900/20 group-hover:text-slate-900 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300 dark:group-hover:border-white/18 dark:group-hover:text-slate-100'
                            }`}
                          >
                            <span>{isCardOpen ? '收起' : isSoloMode ? '详情' : '队伍'}</span>
                            <ChevronDown
                              className={`h-3 w-3 transition-transform duration-200 ${
                                isCardOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </span>
                        </div>
                      </div>

                      {/* Middle row: 3-column Combat Telemetry */}
                      <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-900/[0.04] px-2.5 py-2 dark:bg-black/25">
                        <div>
                          <div className="flex items-center gap-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                            <Crosshair className="h-3 w-3 text-slate-500 dark:text-slate-400" />
                            <span>击杀 / 助攻</span>
                          </div>
                          <div className="font-mono-num mt-0.5 text-xs font-bold">
                            <span className={r.kills >= 4 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-900 dark:text-slate-100'}>
                              {r.kills} 杀
                            </span>
                            <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                              · {r.assists} 助
                            </span>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <Flame className="h-3 w-3 text-amber-500 dark:text-amber-400/80" />
                              伤害
                            </span>
                            <span
                              className={`font-mono-num font-bold ${
                                dmg >= 400 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {dmg}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.08]">
                            <div
                              className={`h-full rounded-full ${
                                dmg >= 400
                                  ? 'bg-gradient-to-r from-amber-500 to-yellow-400 dark:to-yellow-300'
                                  : 'bg-gradient-to-r from-sky-500 to-emerald-500 dark:to-emerald-400'
                              }`}
                              style={{ width: `${Math.max(dmg > 0 ? 6 : 0, dmgPct)}%` }}
                            />
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="inline-flex items-center justify-end gap-1 text-[10.5px] text-slate-500 dark:text-slate-400">
                            <Clock className="h-3 w-3" />
                            <span>存活</span>
                          </div>
                          <div className="font-mono-num mt-0.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {formatDurationMMSS(r.timeSurvived)}
                          </div>
                        </div>
                      </div>

                      {/* Footer row: Clan Squadmates Ribbon */}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                        {r.clanTeammates.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                              <Users className="h-3 w-3" />
                              战队同排
                            </span>
                            {r.clanTeammates.map((mate) => (
                              <span
                                key={mate}
                                className="rounded border border-amber-500/30 bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200"
                              >
                                {mate}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-500">单排 / 路人队伍</span>
                        )}
                        {isWin && (
                          <span className="font-semibold text-amber-700 dark:text-amber-300">大吉大利 · 今晚吃鸡</span>
                        )}
                      </div>
                    </button>

                    {/* Expanded Team / Squad Telemetry Panel */}
                    {isCardOpen && (
                      <div className="border-t border-slate-900/[0.08] bg-slate-900/[0.03] px-3.5 py-3 dark:border-white/[0.07] dark:bg-black/25">
                        {isRosterLoading ? (
                          <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-500 dark:text-slate-400">
                            <Spinner size="sm" />
                            <span>正在加载本局队伍数据…</span>
                          </div>
                        ) : rosterError ? (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-500/[0.08] px-2.5 py-2 text-xs text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/[0.07] dark:text-rose-200">
                            <span>{rosterError}</span>
                            <Button
                              size="sm"
                              variant="secondary"
                              className="h-6 shrink-0 px-2 text-[11px]"
                              onPress={() => void loadRoster(r.matchId, true)}
                            >
                              重试
                            </Button>
                          </div>
                        ) : roster ? (
                          <div className="space-y-2">
                            {/* Squad Aggregate Summary Strip */}
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                                <Users className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                                <span>
                                  {roster.members.length > 1
                                    ? `全队表现（${roster.members.length} 人）`
                                    : '本局详细表现'}
                                </span>
                                {!roster.isComplete && (
                                  <span className="rounded border border-slate-900/12 bg-slate-900/[0.05] px-1.5 py-0.5 text-[10px] font-normal text-slate-600 dark:border-slate-500/30 dark:bg-slate-500/15 dark:text-slate-300">
                                    仅战队成员
                                  </span>
                                )}
                              </div>

                              <div className="font-mono-num flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-600 dark:text-slate-300">
                                <span>
                                  <span className="font-bold text-slate-900 dark:text-slate-100">
                                    {roster.totals.kills}
                                  </span>{' '}
                                  杀
                                </span>
                                <span className="text-slate-400 dark:text-slate-600">·</span>
                                <span>
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {roster.totals.assists}
                                  </span>{' '}
                                  助
                                </span>
                                <span className="text-slate-400 dark:text-slate-600">·</span>
                                <span>
                                  <span className="font-bold text-amber-600 dark:text-amber-300">
                                    {roster.totals.damageDealt}
                                  </span>{' '}
                                  伤
                                </span>
                                {roster.totals.dbnos > 0 && (
                                  <>
                                    <span className="text-slate-400 dark:text-slate-600">·</span>
                                    <span>
                                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                                        {roster.totals.dbnos}
                                      </span>{' '}
                                      倒
                                    </span>
                                  </>
                                )}
                                {roster.totals.revives > 0 && (
                                  <>
                                    <span className="text-slate-400 dark:text-slate-600">·</span>
                                    <span>
                                      <span className="font-semibold text-emerald-600 dark:text-emerald-300">
                                        {roster.totals.revives}
                                      </span>{' '}
                                      扶
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Individual Squad Member Rows */}
                            <div className="space-y-1.5">
                              {roster.members.map((m, idx) => {
                                const dmgSharePct =
                                  roster.totals.damageDealt > 0
                                    ? Math.round((m.damageDealt / roster.totals.damageDealt) * 100)
                                    : 0;
                                const barWidth =
                                  maxMemberDamage > 0
                                    ? Math.max(
                                        m.damageDealt > 0 ? 6 : 0,
                                        Math.round((m.damageDealt / maxMemberDamage) * 100)
                                      )
                                    : 0;
                                const isMvp =
                                  roster.members.length >= 2 &&
                                  idx === 0 &&
                                  (m.damageDealt > 0 || m.kills > 0);
                                const deathLabel = formatDeathType(m.deathType, roster.won);

                                const rowSurface = m.isSelf
                                  ? 'border-amber-500/35 bg-amber-500/[0.08] dark:border-amber-400/30 dark:bg-amber-400/[0.07]'
                                  : m.isClanMember
                                    ? 'border-slate-900/[0.09] bg-white dark:border-white/[0.08] dark:bg-white/[0.03]'
                                    : 'border-slate-900/[0.06] bg-white/70 dark:border-white/[0.05] dark:bg-white/[0.015]';

                                return (
                                  <div
                                    key={m.accountId}
                                    className={`rounded-lg border px-2.5 py-2 ${rowSurface}`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex min-w-0 items-center gap-1.5">
                                        {m.isClanMember && !m.isSelf && onSelectMember ? (
                                          <button
                                            type="button"
                                            onClick={() => onSelectMember(m.accountId)}
                                            title={`查看 ${m.playerName} 的活跃档案`}
                                            className="cursor-pointer truncate text-left text-xs font-semibold text-amber-700 transition-colors hover:text-amber-900 hover:underline dark:text-amber-200 dark:hover:text-amber-100"
                                          >
                                            {m.playerName}
                                          </button>
                                        ) : (
                                          <span
                                            className={`truncate text-xs font-semibold ${
                                              m.isSelf
                                                ? 'text-slate-950 dark:text-slate-50'
                                                : 'text-slate-800 dark:text-slate-200'
                                            }`}
                                          >
                                            {m.playerName}
                                          </span>
                                        )}

                                        {m.isSelf ? (
                                          <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800 dark:bg-amber-400/20 dark:text-amber-200">
                                            本人
                                          </span>
                                        ) : m.isClanMember ? (
                                          <span className="shrink-0 rounded border border-amber-500/30 bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
                                            战队
                                          </span>
                                        ) : (
                                          <span className="shrink-0 rounded bg-slate-900/[0.06] px-1.5 py-0.5 text-[9.5px] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
                                            路人
                                          </span>
                                        )}

                                        {isMvp && (
                                          <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800 dark:bg-yellow-400/20 dark:text-yellow-300">
                                            MVP
                                          </span>
                                        )}

                                        {m.nickname && (
                                          <span className="hidden truncate text-[10.5px] text-slate-500 dark:text-slate-400 sm:inline">
                                            ({m.nickname})
                                          </span>
                                        )}
                                      </div>

                                      <div className="font-mono-num flex shrink-0 items-baseline gap-1.5">
                                        <span
                                          className={`text-xs font-bold ${
                                            m.damageDealt >= 400
                                              ? 'text-amber-600 dark:text-amber-300'
                                              : 'text-slate-900 dark:text-slate-100'
                                          }`}
                                        >
                                          {m.damageDealt}
                                          <span className="ml-0.5 text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                            伤
                                          </span>
                                        </span>
                                        {roster.members.length > 1 &&
                                          roster.totals.damageDealt > 0 && (
                                            <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                              {dmgSharePct}%
                                            </span>
                                          )}
                                      </div>
                                    </div>

                                    {/* Relative Team Damage Share Bar */}
                                    <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.07]">
                                      <div
                                        className={`h-full rounded-full ${
                                          m.isSelf
                                            ? 'bg-gradient-to-r from-amber-500 to-yellow-400 dark:to-yellow-300'
                                            : m.isClanMember
                                              ? 'bg-gradient-to-r from-sky-500 to-emerald-500 dark:from-sky-400 dark:to-emerald-400'
                                              : 'bg-slate-400/75 dark:bg-slate-400/65'
                                        }`}
                                        style={{ width: `${barWidth}%` }}
                                      />
                                    </div>

                                    {/* Combat Detail Row */}
                                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10.5px]">
                                      <div className="font-mono-num flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-slate-600 dark:text-slate-300">
                                        <span>
                                          <span
                                            className={
                                              m.kills >= 4
                                                ? 'font-bold text-amber-600 dark:text-amber-300'
                                                : 'font-semibold text-slate-900 dark:text-slate-100'
                                            }
                                          >
                                            {m.kills}
                                          </span>{' '}
                                          杀
                                        </span>
                                        <span className="text-slate-500 dark:text-slate-400">{m.assists} 助</span>
                                        {m.dbnos > 0 && (
                                          <span className="text-slate-500 dark:text-slate-400">{m.dbnos} 击倒</span>
                                        )}
                                        {m.headshotKills > 0 && (
                                          <span className="text-sky-600 dark:text-sky-300/90">
                                            {m.headshotKills} 爆头
                                          </span>
                                        )}
                                        {m.revives > 0 && (
                                          <span className="text-emerald-600 dark:text-emerald-300/90">
                                            {m.revives} 扶起
                                          </span>
                                        )}
                                        {m.longestKill >= 10 && (
                                          <span className="text-slate-500 dark:text-slate-400">
                                            最远 {m.longestKill}m
                                          </span>
                                        )}
                                      </div>

                                      <div className="font-mono-num flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                                        {deathLabel && (
                                          <span className="text-[10px] text-slate-500">
                                            {deathLabel}
                                          </span>
                                        )}
                                        <span>{formatDurationMMSS(m.timeSurvived)}</span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {roster.note && (
                              <div className="rounded-lg border border-slate-900/[0.07] bg-white px-2.5 py-1.5 text-[10.5px] text-slate-500 dark:border-white/[0.05] dark:bg-white/[0.02] dark:text-slate-400">
                                {roster.note}
                              </div>
                            )}
                          </div>
                        ) : null}
                      </div>
                    )}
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
