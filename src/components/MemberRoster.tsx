import { useEffect, useMemo, useState } from 'react';
import {
  Avatar,
  Button,
  Checkbox,
  Chip,
  ListBox,
  Modal,
  SearchField,
  Select,
  toast,
} from '@heroui/react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronRight,
  Settings,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { isExemptionActive } from '../../shared/member-exemption';
import { sortMembers, type MemberSortKey } from '../../shared/member-sort';
import type { ClanConfigDTO, DailyHeatCell, MemberSummaryDTO } from '../../shared/types';
import { api } from '../api/client';
import { formatDateTime, formatInactiveLabel, getInitials, STATUS_META } from '../lib/format';
import type { QuickFilterKey } from './HeroBentoDeck';
import { MemberAdminQuickActions } from './MemberAdminQuickActions';

export type SortKey = MemberSortKey;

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
    <div className="mt-1.5 h-1 w-24 2xl:w-28 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.08]">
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
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  // Clear selection when switching clans or logging out of admin mode
  useEffect(() => {
    setSelectedIds(new Set());
    setConfirmRemoveOpen(false);
  }, [clanKey, isAdmin]);

  // Prune stale selections whenever member roster mutates
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(members.map((m) => m.accountId));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existing.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [members]);

  const counts = useMemo(() => {
    let active = 0;
    let warning = 0;
    let overdue = 0;
    let left = 0;
    let anomaly = 0;
    for (const m of members) {
      if (m.status === 'active') active++;
      else if (m.status === 'warning') warning++;
      else overdue++;
      if (m.clanStatus === 'left') left++;
      if (m.hasAnomaly) anomaly++;
    }
    return { total: members.length, active, warning, overdue, left, anomaly };
  }, [members]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = members.filter((m) => {
      if (filterStatus === 'overdue') {
        if (m.status === 'active' || m.status === 'warning') return false;
      } else if (filterStatus === 'left') {
        if (m.clanStatus !== 'left') return false;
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

    return sortMembers(list, sortBy);
  }, [members, filterStatus, search, sortBy]);

  const maxScore = useMemo(
    () => Math.max(100, ...members.map((m) => m.score.total)),
    [members]
  );

  const selectedMembers = useMemo(
    () => members.filter((m) => selectedIds.has(m.accountId)),
    [members, selectedIds]
  );
  const selectedLeft = useMemo(
    () => selectedMembers.filter((m) => m.clanStatus === 'left'),
    [selectedMembers]
  );
  const selectedInClan = useMemo(
    () => selectedMembers.filter((m) => m.clanStatus !== 'left'),
    [selectedMembers]
  );
  const selectedActiveExempt = useMemo(
    () => selectedMembers.filter((m) => isExemptionActive(m)),
    [selectedMembers]
  );
  const selectedAnyExemptCount = useMemo(
    () => selectedMembers.filter((m) => Boolean(m.isExempt)).length,
    [selectedMembers]
  );

  const leftMemberIds = useMemo(
    () => members.filter((m) => m.clanStatus === 'left').map((m) => m.accountId),
    [members]
  );
  const allLeftSelected =
    leftMemberIds.length > 0 && leftMemberIds.every((id) => selectedIds.has(id));

  const filteredSelectedCount = useMemo(
    () => filtered.reduce((acc, m) => acc + (selectedIds.has(m.accountId) ? 1 : 0), 0),
    [filtered, selectedIds]
  );
  const allFilteredSelected = filtered.length > 0 && filteredSelectedCount === filtered.length;
  const someFilteredSelected = filteredSelectedCount > 0 && filteredSelectedCount < filtered.length;

  function toggleOne(accountId: string, checked?: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const shouldSelect = checked !== undefined ? checked : !next.has(accountId);
      if (shouldSelect) next.add(accountId);
      else next.delete(accountId);
      return next;
    });
  }

  function toggleAllFiltered(checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const m of filtered) {
        if (checked) next.add(m.accountId);
        else next.delete(m.accountId);
      }
      return next;
    });
  }

  function handleSelectAllLeft() {
    if (leftMemberIds.length === 0) return;
    setSelectedIds(new Set(leftMemberIds));
    onFilterChange('left');
  }

  async function handleBatchSetExempt(nextExempt: boolean) {
    if (batchBusy || selectedIds.size === 0) return;
    setBatchBusy(true);
    try {
      const ids = Array.from(selectedIds);
      const res = await api.batchMembers(
        { action: 'set_exempt', accountIds: ids, isExempt: nextExempt },
        clanKey
      );
      toast.success(
        nextExempt
          ? `已为 ${res.count} 名成员开启内部免清保护`
          : `已取消 ${res.count} 名成员的内部免清保护`
      );
      setSelectedIds(new Set());
      await onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '批量更新失败');
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleBatchDeleteConfirmed() {
    if (batchBusy || selectedIds.size === 0) return;
    setBatchBusy(true);
    try {
      const ids = Array.from(selectedIds);
      const res = await api.batchMembers({ action: 'delete', accountIds: ids }, clanKey);
      toast.success(`已将 ${res.count} 名成员移出监控名单`);
      setConfirmRemoveOpen(false);
      setSelectedIds(new Set());
      await onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '批量移出失败');
    } finally {
      setBatchBusy(false);
    }
  }

  if (members.length === 0) {
    return (
      <div className="bento-surface mt-5 flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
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

  const filterPills: Array<[QuickFilterKey, string]> = [
    ['all', `全部 (${counts.total})`],
    ['overdue', `超 ${config.warningDaysThreshold} 天未活跃 (${counts.overdue})`],
    ['warning', `预警 (${counts.warning})`],
    ['active', `活跃 (${counts.active})`],
    ...(counts.left > 0 || filterStatus === 'left'
      ? ([['left', `已离队 (${counts.left})`]] as Array<[QuickFilterKey, string]>)
      : []),
    ['anomaly', `异常 (${counts.anomaly})`],
  ];

  return (
    <div className="mt-5 space-y-4">
      {/* Toolbar: Filter Pills + HeroUI SearchField + HeroUI Select */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {filterPills.map(([key, label]) => {
            const active = filterStatus === key;
            const isLeftPill = key === 'left';
            return (
              <Button
                key={key}
                size="sm"
                variant={active ? 'primary' : 'secondary'}
                onPress={() => onFilterChange(key)}
                className={`rounded-full px-3 text-xs ${
                  !active && isLeftPill
                    ? '!border-rose-500/35 !bg-rose-500/10 !text-rose-700 hover:!bg-rose-500/15 dark:!border-rose-400/35 dark:!bg-rose-500/12 dark:!text-rose-300'
                    : ''
                }`}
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

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <SearchField
            value={search}
            onChange={onSearchChange}
            aria-label="搜索成员"
            className="w-full sm:w-64"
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

      {/* Admin-only Quick Left-Member Prompt OR Active Batch Action Bar */}
      {isAdmin && selectedIds.size === 0 && counts.left > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] px-4 py-2.5 text-xs dark:border-rose-400/25 dark:bg-rose-500/[0.08]">
          <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200">
            <UserMinus className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              当前有 <strong className="font-mono-num">{counts.left}</strong> 名已离队成员仍在监控名单中，可一键勾选批量移出
            </span>
          </div>
          <Button
            size="sm"
            variant="danger-soft"
            className="h-7 px-3 text-xs"
            onPress={handleSelectAllLeft}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            一键勾选全部已离队 ({counts.left})
          </Button>
        </div>
      )}

      {isAdmin && selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/[0.09] px-4 py-3 text-xs shadow-xs dark:border-amber-400/35 dark:bg-amber-400/[0.08]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              已勾选 <strong className="font-mono-num text-amber-700 dark:text-amber-300">{selectedIds.size}</strong> 名成员
            </span>
            {selectedLeft.length > 0 && (
              <Chip size="sm" variant="soft" color="danger" className="h-5 px-1.5 text-[10.5px]">
                含 {selectedLeft.length} 名已离队
              </Chip>
            )}
            {counts.left > 0 && !allLeftSelected && (
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5 text-xs"
                onPress={handleSelectAllLeft}
                isDisabled={batchBusy}
              >
                仅勾选全部已离队 ({counts.left})
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-slate-600 dark:text-slate-300"
              onPress={() => setSelectedIds(new Set())}
              isDisabled={batchBusy}
            >
              <X className="h-3.5 w-3.5" />
              取消选择
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              className="h-8 px-3 text-xs"
              onPress={() => handleBatchSetExempt(true)}
              isDisabled={batchBusy}
            >
              <Shield className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              批量开启保护
            </Button>
            {selectedAnyExemptCount > 0 && (
              <Button
                size="sm"
                variant="secondary"
                className="h-8 px-3 text-xs"
                onPress={() => handleBatchSetExempt(false)}
                isDisabled={batchBusy}
              >
                <ShieldOff className="h-3.5 w-3.5" />
                取消保护 ({selectedAnyExemptCount})
              </Button>
            )}
            <Button
              size="sm"
              variant="danger"
              className="h-8 px-3 text-xs"
              onPress={() => setConfirmRemoveOpen(true)}
              isDisabled={batchBusy}
            >
              <Trash2 className="h-3.5 w-3.5" />
              批量移出监控 ({selectedIds.size})
            </Button>
          </div>
        </div>
      )}

      {/* Desktop Table View (md and up) */}
      <div className="bento-surface hidden overflow-x-auto overflow-y-hidden rounded-2xl md:block">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-900/[0.08] bg-slate-900/[0.03] text-left text-xs font-semibold text-slate-500 dark:border-white/[0.08] dark:bg-[#0c1017]/80 dark:text-slate-400">
              {isAdmin && (
                <th className="w-10 py-3 pl-4 pr-1" onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    aria-label="全选当前筛选成员"
                    isSelected={allFilteredSelected}
                    isIndeterminate={someFilteredSelected}
                    onChange={(checked) => toggleAllFiltered(Boolean(checked))}
                  >
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                  </Checkbox>
                </th>
              )}
              <th className="whitespace-nowrap px-4 py-3">成员 / 备注</th>
              <th className="whitespace-nowrap px-4 py-3">活跃状态</th>
              <th className="whitespace-nowrap px-4 py-3">已连续未活跃</th>
              <th className="whitespace-nowrap px-4 py-3">最后对局</th>
              <th className="whitespace-nowrap px-4 py-3">近 14 天节奏</th>
              <th className="whitespace-nowrap px-4 py-3">贡献分</th>
              <th className="whitespace-nowrap px-4 py-3">14天 场次 / 开黑 / 时长</th>
              {isAdmin && <th className="w-[84px] whitespace-nowrap px-2 py-3 text-right">私密管理</th>}
              <th className="w-10 px-3 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.045]">
            {filtered.map((m) => {
              const meta = STATUS_META[m.status];
              const scorePct = Math.min(100, Math.round((m.score.total / maxScore) * 100));
              const isSelected = isAdmin && selectedIds.has(m.accountId);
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
                  className={`group cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-amber-500/[0.09] hover:bg-amber-500/[0.13] dark:bg-amber-400/[0.08] dark:hover:bg-amber-400/[0.11]'
                      : 'hover:bg-amber-500/[0.06] dark:hover:bg-amber-400/[0.045]'
                  }`}
                >
                  {isAdmin && (
                    <td
                      className="w-10 py-3 pl-4 pr-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        aria-label={`选择成员 ${m.currentName}`}
                        isSelected={isSelected}
                        onChange={(checked) => toggleOne(m.accountId, Boolean(checked))}
                      >
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                      </Checkbox>
                    </td>
                  )}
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
                    <div className="mt-1 h-1.5 w-20 2xl:w-24 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/[0.07]">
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
      <div className="space-y-3 md:hidden">
        {isAdmin && filtered.length > 0 && (
          <div className="flex items-center justify-between rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] px-3.5 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]">
            <Checkbox
              isSelected={allFilteredSelected}
              isIndeterminate={someFilteredSelected}
              onChange={(checked) => toggleAllFiltered(Boolean(checked))}
            >
              <Checkbox.Content className="gap-2 text-xs text-slate-700 dark:text-slate-200">
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span>全选当前列表 ({filtered.length})</span>
              </Checkbox.Content>
            </Checkbox>
            {selectedIds.size > 0 && (
              <span className="font-mono-num text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                已选 {selectedIds.size} 人
              </span>
            )}
          </div>
        )}

        {filtered.map((m) => {
          const meta = STATUS_META[m.status];
          const isSelected = isAdmin && selectedIds.has(m.accountId);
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
              className={`bento-surface flex w-full flex-col gap-3 rounded-2xl p-4 text-left transition active:scale-[0.99] cursor-pointer ${
                isSelected ? 'ring-1 ring-amber-500/55 dark:ring-amber-400/50' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {isAdmin && (
                    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                      <Checkbox
                        aria-label={`选择成员 ${m.currentName}`}
                        isSelected={isSelected}
                        onChange={(checked) => toggleOne(m.accountId, Boolean(checked))}
                      >
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                      </Checkbox>
                    </div>
                  )}
                  <Avatar
                    size="sm"
                    color={
                      m.role !== 'member'
                        ? 'warning'
                        : m.status === 'critical' || m.clanStatus === 'left'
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

      {/* Batch Delete Confirmation Modal (Admin-only) */}
      {isAdmin && (
        <Modal.Backdrop
          isOpen={confirmRemoveOpen}
          onOpenChange={(open) => !open && !batchBusy && setConfirmRemoveOpen(false)}
          variant="blur"
        >
          <Modal.Container size="md">
            <Modal.Dialog className="sm:max-w-[540px] border border-slate-900/10 bg-overlay shadow-2xl dark:border-white/12">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-slate-900/[0.08] pb-4 dark:border-white/[0.08]">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-rose-500/30 bg-rose-500/12 text-rose-600 dark:border-rose-400/30 dark:bg-rose-500/15 dark:text-rose-300">
                    <Trash2 className="h-4 w-4" />
                  </span>
                  <div className="space-y-1">
                    <Modal.Heading className="text-base font-bold text-slate-900 dark:text-slate-50">
                      确认批量移出 {selectedMembers.length} 名监控成员？
                    </Modal.Heading>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      仅将所选成员从「{config.clanName}」监控名单移除；若未被其他战队追踪，将同步清理其对局与赛季缓存。
                    </p>
                  </div>
                </div>
              </Modal.Header>

              <Modal.Body className="space-y-4">
                {(selectedInClan.length > 0 || selectedActiveExempt.length > 0) && (
                  <div className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/[0.1] p-3.5 text-xs text-amber-900 dark:border-amber-400/35 dark:bg-amber-400/[0.1] dark:text-amber-200">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div className="space-y-1">
                        <div className="font-bold">防误删提醒</div>
                        <p className="leading-relaxed">
                          已勾选名单中包含
                          {selectedInClan.length > 0 ? ` ${selectedInClan.length} 名仍在队成员` : ''}
                          {selectedInClan.length > 0 && selectedActiveExempt.length > 0 ? '、' : ''}
                          {selectedActiveExempt.length > 0
                            ? ` ${selectedActiveExempt.length} 名免清保护中成员`
                            : ''}
                          ，请核对后再确认移出。
                        </p>
                      </div>
                    </div>
                    {selectedLeft.length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2.5 text-xs"
                        onPress={() => setSelectedIds(new Set(selectedLeft.map((m) => m.accountId)))}
                      >
                        仅保留已离队成员 ({selectedLeft.length})
                      </Button>
                    )}
                  </div>
                )}

                <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] p-3 dark:border-white/[0.08] dark:bg-black/20">
                  <div className="flex flex-wrap gap-1.5">
                    {selectedMembers.map((m) => {
                      const activeExempt = isExemptionActive(m);
                      return (
                        <span
                          key={m.accountId}
                          className={`font-mono-num inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11.5px] font-medium ${
                            m.clanStatus === 'left'
                              ? 'border-rose-500/25 bg-rose-500/10 text-rose-800 dark:border-rose-400/25 dark:bg-rose-500/12 dark:text-rose-200'
                              : 'border-amber-500/35 bg-amber-500/10 text-amber-900 dark:border-amber-400/35 dark:bg-amber-400/10 dark:text-amber-200'
                          }`}
                        >
                          <span>{m.currentName}</span>
                          {m.clanStatus === 'left' ? (
                            <span className="text-[10px] opacity-80">离队</span>
                          ) : (
                            <span className="text-[10px] font-bold">在队</span>
                          )}
                          {activeExempt && (
                            <span className="rounded bg-amber-500/25 px-1 text-[9.5px] font-bold">保护</span>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </Modal.Body>

              <Modal.Footer className="flex items-center justify-end gap-2.5 border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
                <Button
                  variant="secondary"
                  size="sm"
                  onPress={() => setConfirmRemoveOpen(false)}
                  isDisabled={batchBusy}
                >
                  取消
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onPress={handleBatchDeleteConfirmed}
                  isDisabled={batchBusy || selectedMembers.length === 0}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {batchBusy ? '正在移出…' : `确认移出 ${selectedMembers.length} 人`}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      )}
    </div>
  );
}
