import { useState } from 'react';
import {
  Button,
  Input,
  Label,
  ListBox,
  Popover,
  Select,
  Switch,
  toast,
} from '@heroui/react';
import { Shield, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { MemberSummaryDTO } from '../../shared/types';
import { isExemptionActive, isExemptionExpired } from '../../shared/member-exemption';
import { api } from '../api/client';
import { TacticalDatePicker } from './TacticalDatePicker';

interface MemberAdminQuickActionsProps {
  clanKey?: string;
  member: MemberSummaryDTO;
  onMutated: () => Promise<void> | void;
  variant?: 'table' | 'card';
}

export function MemberAdminQuickActions({
  clanKey,
  member,
  onMutated,
  variant = 'table',
}: MemberAdminQuickActionsProps) {
  const [open, setOpen] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [nickname, setNickname] = useState(member.nickname || '');
  const [role, setRole] = useState<string>(member.role || 'member');
  const [isExempt, setIsExempt] = useState(Boolean(member.isExempt));
  const [exemptReason, setExemptReason] = useState(member.exemptReason || '');
  const [exemptUntil, setExemptUntil] = useState(member.exemptUntil || '');

  function handleOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      setNickname(member.nickname || '');
      setRole(member.role || 'member');
      setIsExempt(Boolean(member.isExempt));
      setExemptReason(member.exemptReason || '');
      setExemptUntil(member.exemptUntil || '');
      setConfirmDelete(false);
    }
    setOpen(nextOpen);
  }

  async function handleQuickToggleExempt() {
    if (toggling) return;
    setToggling(true);
    const next = !member.isExempt;
    try {
      await api.updateMember(
        member.accountId,
        next
          ? { isExempt: true }
          : { isExempt: false, exemptReason: '', exemptUntil: '' },
        clanKey
      );
      toast.success(
        next
          ? `已为 ${member.currentName} 开启内部免清保护`
          : `已取消 ${member.currentName} 的免清保护`
      );
      await onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '操作失败');
    } finally {
      setToggling(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      await api.updateMember(
        member.accountId,
        {
          nickname,
          role,
          isExempt,
          exemptReason,
          exemptUntil,
        },
        clanKey
      );
      toast.success(`已保存 ${member.currentName} 的私密配置`);
      setOpen(false);
      await onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await api.deleteMember(member.accountId, clanKey);
      toast.success(`已将 ${member.currentName} 移出监控名单`);
      setOpen(false);
      await onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '移出失败');
    } finally {
      setSaving(false);
    }
  }

  const exemptActive = isExemptionActive(member);
  const exemptExpired = Boolean(member.isExempt) && isExemptionExpired(member.exemptUntil);

  const protectedTooltip = exemptExpired
    ? `免清保护已于 ${member.exemptUntil} 过期（导出清人名单时不再跳过）· 点击取消`
    : exemptActive
      ? `已开启免清保护${member.exemptReason ? `：${member.exemptReason}` : ''}${
          member.exemptUntil ? `（至 ${member.exemptUntil}）` : ''
        } · 点击取消`
      : '一键开启内部免清保护（前台不可见）';

  return (
    <div
      className={`inline-flex items-center gap-1 ${variant === 'card' ? 'w-full justify-end' : ''}`}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {/* 1-click Silent Protection Toggle (Admin-only) */}
      {variant === 'card' ? (
        <Button
          size="sm"
          variant={member.isExempt ? 'secondary' : 'ghost'}
          className={`h-7 px-2.5 text-xs ${
            exemptExpired
              ? '!bg-rose-500/12 !text-rose-700 shadow-[inset_0_0_0_1px_rgba(225,29,72,0.3)] dark:!bg-rose-500/14 dark:!text-rose-300 dark:shadow-[inset_0_0_0_1px_rgba(251,113,133,0.3)]'
              : exemptActive
                ? '!bg-amber-500/14 !text-amber-800 shadow-[inset_0_0_0_1px_rgba(217,119,6,0.38)] dark:!bg-amber-400/14 dark:!text-amber-300 dark:shadow-[inset_0_0_0_1px_rgba(245,176,20,0.35)]'
                : 'text-slate-500 dark:text-slate-400'
          }`}
          isDisabled={toggling}
          onPress={handleQuickToggleExempt}
        >
          {exemptActive ? (
            <ShieldCheck className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          ) : (
            <Shield className={`h-3.5 w-3.5 ${exemptExpired ? 'text-rose-500 dark:text-rose-400' : ''}`} />
          )}
          {exemptExpired ? '保护已过期' : exemptActive ? '免清保护中' : '开启保护'}
        </Button>
      ) : (
        <span title={protectedTooltip}>
          <Button
            size="sm"
            variant={member.isExempt ? 'secondary' : 'ghost'}
            isIconOnly
            aria-label={protectedTooltip}
            className={`h-7 w-7 ${
              exemptExpired
                ? '!bg-rose-500/12 !text-rose-700 shadow-[inset_0_0_0_1px_rgba(225,29,72,0.3)] dark:!bg-rose-500/14 dark:!text-rose-300 dark:shadow-[inset_0_0_0_1px_rgba(251,113,133,0.3)]'
                : exemptActive
                  ? '!bg-amber-500/14 !text-amber-800 shadow-[inset_0_0_0_1px_rgba(217,119,6,0.38)] dark:!bg-amber-400/14 dark:!text-amber-300 dark:shadow-[inset_0_0_0_1px_rgba(245,176,20,0.35)]'
                  : 'text-slate-400 hover:text-slate-800 dark:text-slate-500 dark:hover:text-slate-200'
            }`}
            isDisabled={toggling}
            onPress={handleQuickToggleExempt}
          >
            {exemptActive ? (
              <ShieldCheck className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            ) : (
              <Shield className={`h-3.5 w-3.5 ${exemptExpired ? 'text-rose-500 dark:text-rose-400' : ''}`} />
            )}
          </Button>
        </span>
      )}

      {/* Inline Quick Private Config Popover (Admin-only) */}
      <Popover isOpen={open} onOpenChange={handleOpenChange}>
        {variant === 'card' ? (
          <Button
            size="sm"
            variant="secondary"
            className="h-7 px-2.5 text-xs"
            aria-label={`编辑 ${member.currentName} 的私密配置`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            私密配置
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="h-7 w-7 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            aria-label={`快速编辑 ${member.currentName} 的私密配置`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </Button>
        )}

        <Popover.Content
          placement="bottom end"
          offset={8}
          className="w-84 rounded-2xl border border-slate-900/10 bg-overlay p-0 shadow-2xl dark:border-white/12"
        >
          <Popover.Dialog className="space-y-4 p-5 outline-none">
            <div className="flex items-center justify-between gap-2 border-b border-slate-900/[0.08] pb-3 dark:border-white/[0.08]">
              <Popover.Heading className="flex min-w-0 items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                <Shield className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                <span className="truncate">{member.currentName}</span>
              </Popover.Heading>
              <span className="shrink-0 text-[10.5px] text-slate-500 dark:text-slate-400">仅管理员可见</span>
            </div>

            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <Label className="text-xs text-slate-500 dark:text-slate-400">群昵称 / 备注</Label>
                <Input
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="如：小白 / 突击手"
                  fullWidth
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs text-slate-500 dark:text-slate-400">队内角色</Label>
                <Select
                  aria-label="队内角色"
                  value={role}
                  onChange={(v) => v && setRole(String(v))}
                  fullWidth
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id="member" textValue="普通队员">
                        普通队员
                      </ListBox.Item>
                      <ListBox.Item id="officer" textValue="战队管理">
                        战队管理
                      </ListBox.Item>
                      <ListBox.Item id="leader" textValue="战队队长">
                        战队队长
                      </ListBox.Item>
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              <div
                className={`space-y-3 rounded-xl border p-3.5 transition-colors ${
                  isExempt
                    ? 'border-amber-500/40 bg-amber-500/[0.08] dark:border-amber-400/35 dark:bg-amber-400/[0.07]'
                    : 'border-dashed border-slate-400/50 bg-slate-900/[0.02] hover:border-slate-500/60 dark:border-slate-500/35 dark:bg-white/[0.02] dark:hover:border-white/16'
                }`}
              >
                <Switch
                  size="lg"
                  isSelected={isExempt}
                  onChange={setIsExempt}
                  className="w-full"
                >
                  <Switch.Content className="flex w-full items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Label className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          纳入内部免清保护
                        </Label>
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                            isExempt
                              ? 'border-amber-500/35 bg-amber-500/15 text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200'
                              : 'border-slate-900/10 bg-slate-900/[0.05] text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300'
                          }`}
                        >
                          前台不可见
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                        导出清人名单时默认静默跳过
                      </p>
                    </div>
                    <Switch.Control
                      className={`shrink-0 ${
                        isExempt
                          ? 'shadow-[0_0_12px_rgba(245,176,20,0.3)]'
                          : 'ring-1 ring-slate-900/15 dark:ring-white/14'
                      }`}
                    >
                      <Switch.Thumb />
                    </Switch.Control>
                  </Switch.Content>
                </Switch>

                {isExempt && (
                  <div className="space-y-2.5 border-t border-slate-900/[0.08] pt-3 dark:border-white/[0.08]">
                    <Input
                      value={exemptReason}
                      onChange={(e) => setExemptReason(e.target.value)}
                      placeholder="内部备忘原因（仅管理可见）"
                      fullWidth
                    />
                    <TacticalDatePicker
                      ariaLabel="保护截止日期"
                      value={exemptUntil}
                      onChange={setExemptUntil}
                      placement="bottom end"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2.5 border-t border-slate-900/[0.08] pt-3.5 dark:border-white/[0.08]">
              <Button size="sm" variant="primary" onPress={handleSave} isDisabled={saving}>
                {saving ? '保存中…' : '保存配置'}
              </Button>
              <Button
                size="sm"
                variant="danger-soft"
                onPress={handleDelete}
                isDisabled={saving}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {confirmDelete ? '确认移出？' : '移出监控'}
              </Button>
            </div>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </div>
  );
}
