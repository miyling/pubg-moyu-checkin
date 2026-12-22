import { useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  Chip,
  Drawer,
  Input,
  Label,
  ListBox,
  Select,
  Spinner,
  Switch,
  toast,
} from '@heroui/react';
import { Shield, Trash2 } from 'lucide-react';
import type { MemberDetailDTO, ScoreBreakdown } from '../../shared/types';
import { api } from '../api/client';
import {
  formatDateTime,
  formatInactiveLabel,
  getInitials,
  STATUS_META,
} from '../lib/format';
import { RecentMatchesSection } from './RecentMatchesSection';
import { SeasonStatsSection } from './SeasonStatsSection';
import { TacticalDatePicker } from './TacticalDatePicker';

interface MemberDetailDrawerProps {
  accountId: string | null;
  clanKey?: string;
  isAdmin: boolean;
  onClose: () => void;
  onSelectMember?: (accountId: string) => void;
  onMutated: () => void;
}

function ScoreDonut({ score }: { score: ScoreBreakdown }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const total = Math.max(score.total, 1);
  const l1 = (score.matchPts / total) * c;
  const l2 = (score.hourPts / total) * c;
  const l3 = (score.squadPts / total) * c;

  return (
    <svg width="78" height="78" viewBox="0 0 78 78" className="shrink-0">
      <circle
        cx="39"
        cy="39"
        r={r}
        fill="none"
        className="stroke-slate-900/10 dark:stroke-white/[0.08]"
        strokeWidth="6.5"
      />
      {score.total > 0 && (
        <>
          <circle
            cx="39"
            cy="39"
            r={r}
            fill="none"
            stroke="#38BDF8"
            strokeWidth="6.5"
            strokeDasharray={`${l1} ${c}`}
            strokeDashoffset={0}
            transform="rotate(-90 39 39)"
          />
          <circle
            cx="39"
            cy="39"
            r={r}
            fill="none"
            stroke="#10B981"
            strokeWidth="6.5"
            strokeDasharray={`${l2} ${c}`}
            strokeDashoffset={-l1}
            transform="rotate(-90 39 39)"
          />
          <circle
            cx="39"
            cy="39"
            r={r}
            fill="none"
            stroke="#F5B014"
            strokeWidth="6.5"
            strokeDasharray={`${l3} ${c}`}
            strokeDashoffset={-(l1 + l2)}
            transform="rotate(-90 39 39)"
          />
        </>
      )}
      <text
        x="39"
        y="44"
        textAnchor="middle"
        className="font-mono-num fill-slate-900 dark:fill-slate-50"
        fontWeight="700"
        fontSize="15"
      >
        {score.total}
      </text>
    </svg>
  );
}

export function MemberDetailDrawer({
  accountId,
  clanKey,
  isAdmin,
  onClose,
  onSelectMember,
  onMutated,
}: MemberDetailDrawerProps) {
  const [detail, setDetail] = useState<MemberDetailDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Admin form state
  const [nickname, setNickname] = useState('');
  const [role, setRole] = useState('member');
  const [isExempt, setIsExempt] = useState(false);
  const [exemptReason, setExemptReason] = useState('');
  const [exemptUntil, setExemptUntil] = useState('');

  useEffect(() => {
    if (!accountId) {
      setDetail(null);
      return;
    }
    let active = true;
    setLoading(true);
    api
      .getMemberDetail(accountId, clanKey)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        setNickname(res.nickname || '');
        setRole(res.role || 'member');
        setIsExempt(Boolean(res.isExempt));
        setExemptReason(res.exemptReason || '');
        setExemptUntil(res.exemptUntil || '');
      })
      .catch((err) => {
        if (active) toast.danger(err instanceof Error ? err.message : '加载成员档案失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountId, clanKey, isAdmin]);

  async function handleSave() {
    if (!detail) return;
    setSaving(true);
    try {
      await api.updateMember(
        detail.accountId,
        {
          nickname,
          role,
          isExempt,
          exemptReason,
          exemptUntil,
        },
        clanKey
      );
      toast.success(`已保存 ${detail.currentName} 的成员配置`);
      onMutated();
      const refreshed = await api.getMemberDetail(detail.accountId, clanKey);
      setDetail(refreshed);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!detail) return;
    setSaving(true);
    try {
      await api.deleteMember(detail.accountId, clanKey);
      toast.success(`已将 ${detail.currentName} 移出监控名单`);
      onMutated();
      onClose();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '移出失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer.Backdrop
      isOpen={Boolean(accountId)}
      onOpenChange={(open) => !open && onClose()}
      variant="blur"
    >
      <Drawer.Content placement="right">
        <Drawer.Dialog className="h-full w-full max-w-[560px] border-l border-slate-900/10 bg-[#f7f9fc] dark:border-white/10 dark:bg-[#0f141d]">
          <Drawer.CloseTrigger />
          <Drawer.Header className="border-b border-slate-900/[0.08] dark:border-white/[0.08]">
            <Drawer.Heading className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              成员活跃档案
            </Drawer.Heading>
          </Drawer.Header>

          <Drawer.Body className="space-y-6 pt-5 pb-8">
              {loading || !detail ? (
                <div className="flex flex-col items-center justify-center py-20">
                  <Spinner size="lg" />
                  <span className="mt-3 text-xs text-slate-500 dark:text-slate-400">正在加载成员档案…</span>
                </div>
              ) : (
                <>
                  {/* Member Hero Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        size="md"
                        color={
                          detail.role !== 'member'
                            ? 'warning'
                            : detail.status === 'critical'
                              ? 'danger'
                              : detail.status === 'active'
                                ? 'success'
                                : 'default'
                        }
                        className="font-mono-num shrink-0"
                      >
                        <Avatar.Fallback>{getInitials(detail.currentName)}</Avatar.Fallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-lg font-bold text-slate-900 dark:text-slate-50">
                            {detail.currentName}
                          </h3>
                          <Chip size="sm" variant="soft" color={STATUS_META[detail.status].chipColor}>
                            {STATUS_META[detail.status].label}
                          </Chip>
                          {detail.clanStatus === 'left' && (
                            <Chip size="sm" variant="soft" color="danger">
                              已离队
                            </Chip>
                          )}
                          {detail.banType !== 'Innocent' && (
                            <Chip size="sm" variant="primary" color="danger">
                              {detail.banType === 'TemporaryBan' ? '临时封禁' : '永久封禁'}
                            </Chip>
                          )}
                        </div>
                        {detail.nickname && (
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{detail.nickname}</div>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono-num text-sm font-bold ${STATUS_META[detail.status].textClass}`}
                      >
                        {formatInactiveLabel(detail)}
                      </div>
                      <div className="font-mono-num mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        末局 {formatDateTime(detail.lastMatchAt)}
                      </div>
                    </div>
                  </div>

                  {/* Rename / Clan / Ban notice pills */}
                  {detail.previousNames.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
                      曾用游戏 ID：
                      <span className="font-mono-num ml-1">
                        {detail.previousNames.join(' → ')} → {detail.currentName}
                      </span>
                    </div>
                  )}

                  {/* Contribution Donut Breakdown */}
                  <div className="bento-surface flex items-center gap-4 rounded-2xl p-4">
                    <ScoreDonut score={detail.score} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          近 14 天活跃贡献构成
                        </span>
                        <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                          近30天共 {detail.matches30d} 局
                        </span>
                      </div>
                      <div className="mt-2.5 grid grid-cols-3 gap-2">
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">对局基础分</div>
                          <div className="font-mono-num text-sm font-bold text-sky-600 dark:text-sky-400">
                            {detail.score.matchPts}
                          </div>
                          <div className="font-mono-num text-[10.5px] text-slate-500">
                            {detail.matches14d} 局
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">生存时长分</div>
                          <div className="font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                            {detail.score.hourPts}
                          </div>
                          <div className="font-mono-num text-[10.5px] text-slate-500">
                            {detail.hours14d.toFixed(1)}h
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">战队开黑加成</div>
                          <div className="font-mono-num text-sm font-bold text-amber-600 dark:text-amber-300">
                            +{detail.score.squadPts}
                          </div>
                          <div className="font-mono-num text-[10.5px] text-slate-500">
                            {detail.squadMatches14d} 局同排
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Season / Historical / Lifetime Combat Stats */}
                  <SeasonStatsSection accountId={detail.accountId} clanKey={clanKey} />

                  {/* 30-Day Activity Heatmap */}
                  <div>
                    <div className="mb-3 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200">
                      <span>近 30 天活跃热力日历</span>
                      <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                        绿格=对局强度 · 金点=与队友同排
                      </span>
                    </div>
                    <div className="grid grid-cols-15 gap-1">
                      {detail.heatmap30.map((c) => {
                        const lv =
                          c.matches === 0
                            ? 'bg-slate-900/[0.08] dark:bg-slate-400/12'
                            : c.matches <= 2
                              ? 'bg-emerald-500/40'
                              : c.matches <= 4
                                ? 'bg-emerald-500/70'
                                : 'bg-emerald-600 shadow-[0_0_8px_rgba(16,185,129,0.28)] dark:bg-emerald-500 dark:shadow-[0_0_8px_rgba(16,185,129,0.35)]';
                        return (
                          <div
                            key={c.date}
                            title={`${c.date}：${c.matches} 局（战队开黑 ${c.squad} 局${c.wins > 0 ? ` · ${c.wins} 吃鸡` : ''}）`}
                            className={`relative aspect-square rounded-[4px] transition-transform hover:z-10 hover:scale-115 ${lv}`}
                          >
                            {c.squad > 0 && (
                              <span className="absolute right-[2px] bottom-[2px] h-1 w-1 rounded-full bg-amber-400" />
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-2 flex justify-between text-[10.5px] text-slate-500">
                      <span>30 天前</span>
                      <span>今日</span>
                    </div>
                  </div>

                  {/* Frequent Clan Squadmates */}
                  {detail.topMates.length > 0 && (
                    <div>
                      <div className="mb-3 text-xs font-semibold text-slate-800 dark:text-slate-200">
                        近 30 天常驻开黑搭档
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {detail.topMates.map((tm) => (
                          <Chip key={tm.name} size="sm" variant="soft" color="warning">
                            {tm.name}{' '}
                            <span className="font-mono-num opacity-80">×{tm.count}</span>
                          </Chip>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Recent Match History (Upgraded Telemetry Cards with Expandable Squad Stats) */}
                  <RecentMatchesSection
                    key={`${detail.accountId}:${clanKey ?? ''}`}
                    accountId={detail.accountId}
                    clanKey={clanKey}
                    matches={detail.recentMatches}
                    onSelectMember={onSelectMember}
                  />

                  {/* Member Event Timeline */}
                  {detail.events.length > 0 && (
                    <div>
                      <div className="mb-3 text-xs font-semibold text-slate-800 dark:text-slate-200">相关战队动态</div>
                      <div className="space-y-2">
                        {detail.events.slice(0, 6).map((ev) => (
                          <div
                            key={ev.id}
                            className="rounded-xl border border-slate-900/[0.08] bg-white px-3.5 py-2.5 text-xs dark:border-white/[0.06] dark:bg-white/[0.02]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">{ev.title}</span>
                              <span className="font-mono-num text-[10.5px] text-slate-500">
                                {formatDateTime(ev.occurredAt)}
                              </span>
                            </div>
                            <div className="mt-1 text-[11.5px] text-slate-600 dark:text-slate-400">{ev.detail}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Admin-Only Private Protection & Remark Editor (NEVER rendered for public visitors) */}
                  {isAdmin && (
                    <div className="space-y-4 rounded-2xl border border-dashed border-slate-400/55 bg-white p-5 dark:border-slate-500/35 dark:bg-white/[0.025]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                          <Shield className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                          <span>管理员私密配置</span>
                        </div>
                        <span className="rounded-full border border-slate-900/10 bg-slate-900/[0.04] px-2.5 py-0.5 text-[10.5px] font-medium text-slate-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-400">
                          受保护状态前台完全不可见
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                                <ListBox.Item id="member" textValue="普通队员">普通队员</ListBox.Item>
                                <ListBox.Item id="officer" textValue="战队管理">战队管理</ListBox.Item>
                                <ListBox.Item id="leader" textValue="战队队长">战队队长</ListBox.Item>
                              </ListBox>
                            </Select.Popover>
                          </Select>
                        </div>
                      </div>

                      <div
                        className={`space-y-3.5 rounded-xl border p-4 transition-colors ${
                          isExempt
                            ? 'border-amber-500/40 bg-amber-500/[0.08] dark:border-amber-400/35 dark:bg-amber-400/[0.07]'
                            : 'border-slate-900/10 bg-slate-900/[0.025] hover:border-slate-900/20 dark:border-white/[0.09] dark:bg-black/20 dark:hover:border-white/16'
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
                                <Label className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                                  纳入内部免清保护
                                </Label>
                                <span
                                  className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                                    isExempt
                                      ? 'border-amber-500/35 bg-amber-500/15 text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200'
                                      : 'border-slate-900/10 bg-slate-900/[0.05] text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300'
                                  }`}
                                >
                                  前台无任何标记
                                </span>
                              </div>
                              <p className="text-[11.5px] leading-relaxed text-slate-500 dark:text-slate-400">
                                仅管理员导出清人名单时默认静默跳过，不会对成员公开展示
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
                          <div className="grid grid-cols-1 gap-3 border-t border-slate-900/[0.08] pt-3.5 dark:border-white/[0.08] sm:grid-cols-5">
                            <Input
                              value={exemptReason}
                              onChange={(e) => setExemptReason(e.target.value)}
                              placeholder="内部备忘原因（仅管理可见）"
                              className="sm:col-span-3"
                              fullWidth
                            />
                            <TacticalDatePicker
                              ariaLabel="保护截止日期"
                              value={exemptUntil}
                              onChange={setExemptUntil}
                              className="sm:col-span-2"
                              placement="top end"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2.5 border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
                        <Button
                          size="sm"
                          variant="primary"
                          onPress={handleSave}
                          isDisabled={saving}
                        >
                          {saving ? '保存中…' : '保存成员设置'}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger-soft"
                          onPress={handleDelete}
                          isDisabled={saving}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          移出监控
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
