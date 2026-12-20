import { useMemo } from 'react';
import {
  Avatar,
  Button,
  Chip,
  ListBox,
  SearchField,
  Select,
} from '@heroui/react';
import { ChevronRight, Settings, Users } from 'lucide-react';
import type { ClanConfigDTO, DailyHeatCell, MemberSummaryDTO } from '../../shared/types';
import { formatDateTime, formatInactiveLabel, getInitials, STATUS_META } from '../lib/format';
import type { QuickFilterKey } from './HeroBentoDeck';
import { MemberAdminQuickActions } from './MemberAdminQuickActions';

export type SortKey = 'inactive_desc' | 'inactive_asc' | 'score_desc' | 'squad_desc' | 'matches_desc';

interface MemberRosterProps {
  clanKey?: string;
  config: ClanConfigDTO;
  members: MemberSummaryDTO[];
  isAdmin: boolean;
  filterStatus: QuickFilterKey;
  search: string;
  sortBy: SortKey;
  onFilterChange: (next: QuickFilterKey) => void;
  onSearchChange: (next: string) => void;
  onSortChange: (next: SortKey) => void;
  onSelectMember: (accountId: string) => void;
  onOpenAdmin: () => void;
  onMutated: () => Promise<void> | void;
}

function Spark14({ cells }: { cells: DailyHeatCell[] }) {
  return (
    <div
      className="inline-flex h-[18px] items-end gap-[3px]"
      title="近14天每日活跃（底部金线 = 战队同排开黑）"
    >
      {cells.map((c) => {
        const h =
          c.matches === 0
            ? 'h-[6px] bg-slate-900/10 dark:bg-slate-400/15'
            : c.matches <= 2
              ? 'h-[10px] bg-emerald-500/45 dark:bg-emerald-400/45'
              : c.matches <= 4
                ? 'h-[14px] bg-emerald-500/75 dark:bg-emerald-400/75'
                : 'h-[18px] bg-emerald-600 dark:bg-emerald-500';
        const sq = c.squad > 0 ? 'shadow-[inset_0_-3px_0_#f5b014]' : '';
        return (
          <span
            key={c.date}
            className={`w-[6px] rounded-[2px] ${h} ${sq}`}
            title={`${c.date}: ${c.matches}局 (开黑${c.squad}局)`}
          />
        );
      })}
    </div>
  );
}

function UrgencyMeter({ member }: { member: MemberSummaryDTO }) {
  const days = member.inactiveDays === null ? 30 : member.inactiveDays;
  const pct = Math.min(100, Math.max(6, Math.round((days / 30) * 100)));
  const meta = STATUS_META[member.status];
  return (
    <div className="mt-1.5 h-1 w-24 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.08]">
      <div
        className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function PublicMemberTags({ member }: { member: MemberSummaryDTO }) {
  // Privacy rule: NEVER show protected/exempt marks publicly!
  return (
    <>
      {member.role === 'leader' && (
        <Chip size="sm" variant="soft" color="warning" className="h-5 px-1.5 text-[10.5px]">
          队长
        </Chip>
      )}
      {member.role === 'officer' && (
        <Chip size="sm" variant="soft" color="warning" className="h-5 px-1.5 text-[10.5px]">
          管理
        </Chip>
      )}
      {member.clanStatus === 'left' && (
        <Chip size="sm" variant="soft" color="danger" className="h-5 px-1.5 text-[10.5px]">
          已离队
        </Chip>
      )}
      {member.banType !== 'Innocent' && (
        <Chip size="sm" variant="primary" color="danger" className="h-5 px-1.5 text-[10.5px]">
          {member.banType === 'TemporaryBan' ? '临时封禁' : '永久封禁'}
        </Chip>
      )}
      {member.previousNames.length > 0 && (
        <Chip size="sm" variant="soft" color="accent" className="h-5 px-1.5 text-[10.5px]">
          改名
        </Chip>
      )}
    </>
  );
}

const SORT_OPTIONS: Array<{ id: SortKey; label: string }> = [
  { id: 'inactive_desc', label: '按未活跃最久排序' },
  { id: 'inactive_asc', label: '按最近活跃排序' },
  { id: 'score_desc', label: '按活跃贡献分排序' },
  { id: 'squad_desc', label: '按战队开黑场次排序' },
  { id: 'matches_desc', label: '按近14天场次排序' },
];

export function MemberRoster({
  clanKey,
  config,
  members,
  isAdmin,
  filterStatus,
  search,
  sortBy,
  onFilterChange,
  onSearchChange,
  onSortChange,
  onSelectMember,
  onOpenAdmin,
  onMutated,
}: MemberRosterProps) {
  const counts = useMemo(() => {
    let active = 0;
    let warning = 0;
    let overdue = 0;
    let anomaly = 0;
    for (const m of members) {
      if (m.status === 'active') active++;
      else if (m.status === 'warning') warning++;
      else overdue++;
      if (m.hasAnomaly) anomaly++;
    }
    return { total: members.length, active, warning, overdue, anomaly };
  }, [members]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = members.filter((m) => {
      if (filterStatus === 'overdue') {
        if (m.status === 'active' || m.status === 'warning') return false;
      } else if (filterStatus === 'anomaly') {
        if (!m.hasAnomaly) return false;
      } else if (filterStatus !== 'all' && m.status !== filterStatus) {
        return false;
      }
      if (q) {
        const hay = [m.currentName, m.nickname, ...m.previousNames].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const inactiveVal = (m: MemberSummaryDTO) => (m.inactiveDays === null ? 9999 : m.inactiveDays);
    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'inactive_desc':
          return inactiveVal(b) - inactiveVal(a);
        case 'inactive_asc':
          return inactiveVal(a) - inactiveVal(b);
        case 'score_desc':
          return b.score.total - a.score.total;
        case 'squad_desc':
          return b.squadMatches14d - a.squadMatches14d;
        case 'matches_desc':
          return b.matches14d - a.matches14d;
      }
    });
  }, [members, filterStatus, search, sortBy]);

  const maxScore = useMemo(
    () => Math.max(100, ...members.map((m) => m.score.total)),
    [members]
  );

  if (members.length === 0) {
    return (
      <div className="bento-surface mt-4 flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
        <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-amber-500/12 text-amber-600 dark:bg-amber-400/12 dark:text-amber-300">
          <Users className="h-7 w-7" />
        </div>
        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">暂未录入任何战队成员</h3>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          请管理员前往「战队配置与同步」绑定战队并批量导入成员游戏 ID，即可自动拉取历史对局并持续监控活跃度。
        </p>
        <Button className="mt-5" variant="primary" size="sm" onPress={onOpenAdmin}>
          <Settings className="h-4 w-4" />
          {isAdmin ? '前往绑定战队与导入成员' : '登录管理中心开始配置'}
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      {/* Toolbar: Filter Pills + HeroUI SearchField + HeroUI Select */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', `全部 (${counts.total})`],
              ['overdue', `超 ${config.warningDaysThreshold} 天未活跃 (${counts.overdue})`],
              ['warning', `预警 (${counts.warning})`],
              ['active', `活跃 (${counts.active})`],
              ['anomaly', `异常 (${counts.anomaly})`],
            ] as Array<[QuickFilterKey, string]>
          ).map(([key, label]) => {
            const active = filterStatus === key;
            return (
              <Button
                key={key}
                size="sm"
                variant={active ? 'primary' : 'secondary'}
                onPress={() => onFilterChange(key)}
                className="rounded-full px-3 text-xs"
              >
                {label}
              </Button>
            );
          })}
          {['inactive', 'critical', 'unknown'].includes(filterStatus) && (
            <Button
              size="sm"
              variant="primary"
              onPress={() => onFilterChange('all')}
              className="rounded-full px-3 text-xs"
            >
              {STATUS_META[filterStatus as keyof typeof STATUS_META]?.label} ×
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchField
            value={search}
            onChange={onSearchChange}
            aria-label="搜索成员"
            className="w-full sm:w-56"
          >
            <SearchField.Group>
              <SearchField.SearchIcon />
              <SearchField.Input placeholder="搜索游戏 ID / 曾用名 / 备注…" />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>

          <Select
            aria-label="排序方式"
            value={sortBy}
            onChange={(val) => val && onSortChange(String(val) as SortKey)}
            className="w-full sm:w-48"
          >
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {SORT_OPTIONS.map((opt) => (
                  <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                    {opt.label}
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>
      </div>

      {/* Desktop Table View (md and up) */}
      <div className="bento-surface hidden overflow-x-auto rounded-2xl md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-900/[0.08] bg-slate-900/[0.03] text-left text-xs font-semibold text-slate-500 dark:border-white/[0.08] dark:bg-[#0c1017]/80 dark:text-slate-400">
              <th className="px-4 py-3">成员 / 备注</th>
              <th className="px-4 py-3">活跃状态</th>
              <th className="px-4 py-3">已连续未活跃</th>
              <th className="px-4 py-3">最后对局</th>
              <th className="px-4 py-3">近 14 天节奏</th>
              <th className="px-4 py-3">贡献分</th>
              <th className="px-4 py-3">14天 场次 / 开黑 / 时长</th>
              {isAdmin && <th className="w-[84px] px-2 py-3 text-right">私密管理</th>}
              <th className="w-10 px-3 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.045]">
            {filtered.map((m) => {
              const meta = STATUS_META[m.status];
              const scorePct = Math.min(100, Math.round((m.score.total / maxScore) * 100));
              const avatarColor =
                m.role !== 'member'
                  ? 'warning'
                  : m.status === 'critical' || m.clanStatus === 'left'
                    ? 'danger'
                    : m.status === 'active'
                      ? 'success'
                      : 'default';

              return (
                <tr
                  key={m.accountId}
                  onClick={() => onSelectMember(m.accountId)}
                  className="group cursor-pointer transition-colors hover:bg-amber-500/[0.06] dark:hover:bg-amber-400/[0.045]"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar size="sm" color={avatarColor} className="font-mono-num shrink-0">
                        <Avatar.Fallback>{getInitials(m.currentName)}</Avatar.Fallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                          <span>{m.currentName}</span>
                          <PublicMemberTags member={m} />
                        </div>
                        <div className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                          {m.nickname || '—'}
                          {m.previousNames.length > 0 && (
                            <span className="ml-1.5 text-amber-700/90 dark:text-amber-300/80">
                              · 曾用名: {m.previousNames.join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Chip size="sm" variant="soft" color={meta.chipColor}>
                      {meta.label}
                    </Chip>
                  </td>
                  <td className="px-4 py-3">
                    <div className={`font-mono-num text-[13.5px] font-bold ${meta.textClass}`}>
                      {formatInactiveLabel(m)}
                    </div>
                    <UrgencyMeter member={m} />
                  </td>
                  <td className="font-mono-num px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                    {formatDateTime(m.lastMatchAt)}
                  </td>
                  <td className="px-4 py-3">
                    <Spark14 cells={m.spark14} />
                  </td>
                  <td className="px-4 py-3">
                    <div
                      className={`font-mono-num font-bold ${
                        m.score.total > 0 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {m.score.total}
                    </div>
                    <div className="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.07]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-yellow-400 dark:to-yellow-300"
                        style={{ width: `${scorePct}%` }}
                      />
                    </div>
                  </td>
                  <td className="font-mono-num whitespace-nowrap px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {m.matches14d} 局 ·{' '}
                    <span className="text-amber-600 dark:text-amber-300">{m.squadMatches14d} 开黑</span> ·{' '}
                    {m.hours14d.toFixed(1)}h
                  </td>
                  {isAdmin && (
                    <td className="px-2 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <MemberAdminQuickActions
                        clanKey={clanKey}
                        member={m}
                        onMutated={onMutated}
                        variant="table"
                      />
                    </td>
                  )}
                  <td className="px-3 py-3 text-slate-400 dark:text-slate-600">
                    <ChevronRight className="h-4 w-4 transition group-hover:translate-x-0.5 group-hover:text-amber-600 dark:group-hover:text-amber-400" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile Responsive Card List (below md) */}
      <div className="space-y-2.5 md:hidden">
        {filtered.map((m) => {
          const meta = STATUS_META[m.status];
          return (
            <div
              key={m.accountId}
              role="button"
              tabIndex={0}
              onClick={() => onSelectMember(m.accountId)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectMember(m.accountId);
                }
              }}
              className="bento-surface flex w-full flex-col gap-3 rounded-2xl p-4 text-left transition active:scale-[0.99] cursor-pointer"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    size="sm"
                    color={
                      m.role !== 'member'
                        ? 'warning'
                        : m.status === 'critical'
                          ? 'danger'
                          : m.status === 'active'
                            ? 'success'
                            : 'default'
                    }
                    className="font-mono-num shrink-0"
                  >
                    <Avatar.Fallback>{getInitials(m.currentName)}</Avatar.Fallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-900 dark:text-slate-100">
                      <span className="truncate">{m.currentName}</span>
                      <PublicMemberTags member={m} />
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{m.nickname || '—'}</div>
                  </div>
                </div>
                <Chip size="sm" variant="soft" color={meta.chipColor} className="shrink-0">
                  {meta.label}
                </Chip>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-slate-900/[0.07] pt-2.5 dark:border-white/[0.06]">
                <div>
                  <div className={`font-mono-num text-sm font-bold ${meta.textClass}`}>
                    {formatInactiveLabel(m)}
                  </div>
                  <UrgencyMeter member={m} />
                </div>
                <div className="text-right">
                  <div className="font-mono-num text-sm font-bold text-amber-600 dark:text-amber-300">
                    {m.score.total} 分
                  </div>
                  <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                    {m.matches14d}局 / {m.squadMatches14d}开黑 · {m.hours14d}h
                  </div>
                </div>
              </div>

              {isAdmin && (
                <div
                  className="border-t border-slate-900/[0.07] pt-2.5 dark:border-white/[0.06]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <MemberAdminQuickActions
                    clanKey={clanKey}
                    member={m}
                    onMutated={onMutated}
                    variant="card"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>
          当前显示 <strong className="font-mono-num text-slate-800 dark:text-slate-200">{filtered.length}</strong> /{' '}
          {members.length} 名成员 · 点击任意成员查看 30 天热力日历与对局明细
        </span>
      </div>
    </div>
  );
}
