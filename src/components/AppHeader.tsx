import { Button, Chip, ListBox, Select, toast } from '@heroui/react';
import {
  Check,
  ChevronsUpDown,
  Download,
  Link2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ClanConfigDTO,
  ClanListItemDTO,
  DashboardSummaryDTO,
} from '../../shared/types';
import { formatDateTime } from '../lib/format';
import { ClanShield } from './ClanShield';
import { ThemeToggle } from './ThemeToggle';

interface AppHeaderProps {
  clans: ClanListItemDTO[];
  config: ClanConfigDTO;
  summary: DashboardSummaryDTO;
  isAdmin: boolean;
  isRefreshing: boolean;
  onSelectClan: (slug: string) => void;
  onOpenCreateClan: () => void;
  onRefresh: () => void;
  onOpenPurge: () => void;
  onOpenLogin: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
}

export function AppHeader({
  clans,
  config,
  summary,
  isAdmin,
  isRefreshing,
  onSelectClan,
  onOpenCreateClan,
  onRefresh,
  onOpenPurge,
  onOpenLogin,
  onOpenAdmin,
  onLogout,
}: AppHeaderProps) {
  const [copiedLink, setCopiedLink] = useState(false);

  async function handleCopyShareLink() {
    const shareUrl = `${window.location.origin}/?clan=${encodeURIComponent(config.slug)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      toast.success(`已复制「${config.clanName}」直达链接`);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      toast.info(`直达链接：${shareUrl}`);
    }
  }

  const identityContent = (
    <span className="flex min-w-0 flex-1 items-center gap-3.5 text-left">
      <ClanShield tag={config.clanTag} size={42} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          {config.clanTag && (
            <span className="font-mono-num shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-bold leading-none text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
              {config.clanTag}
            </span>
          )}
          <span className="truncate text-[15px] font-bold leading-tight tracking-tight text-slate-900 dark:text-slate-50 sm:text-base">
            {config.clanName}
          </span>
          <Chip size="sm" variant="soft" color="warning" className="font-mono-num">
            {config.clanLevel > 0 ? `Lv.${config.clanLevel} · ` : ''}
            {config.shard.toUpperCase()}
          </Chip>
          {config.pendingMatchesCount > 0 && (
            <Chip size="sm" variant="soft" color="accent" className="font-mono-num">
              待解析 {config.pendingMatchesCount} 局
            </Chip>
          )}
        </span>

        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs leading-tight text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-600 dark:text-slate-300">摸鱼考勤</span>
          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
            ·
          </span>
          <span>
            监控{' '}
            <strong className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
              {summary.totalMembers}
            </strong>
            {config.clanMemberCount > 0 ? (
              <>
                {' / 官方 '}
                <strong className="font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                  {config.clanMemberCount}
                </strong>{' '}
                人
              </>
            ) : (
              ' 人'
            )}
          </span>
          <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5">
            {config.lastSyncAt ? (
              <span className="live-dot" />
            ) : (
              <span className="inline-block h-[7px] w-[7px] rounded-full bg-slate-300 dark:bg-slate-600" />
            )}
            <span>上次同步</span>
            <strong className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
              {config.lastSyncAt ? formatDateTime(config.lastSyncAt) : '尚未同步'}
            </strong>
          </span>
        </span>
      </span>
    </span>
  );

  return (
    <header className="glass-topbar rounded-2xl px-3.5 py-2.5 sm:px-4 sm:py-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          {clans.length > 1 ? (
            <Select
              aria-label="切换战队"
              value={config.slug}
              onChange={(val) => val && onSelectClan(String(val))}
              className="w-full sm:w-auto"
            >
              <Select.Trigger className="group flex h-auto w-full items-center justify-between gap-3 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2 !shadow-none transition hover:border-amber-500/45 hover:bg-amber-500/[0.05] data-[open=true]:border-amber-500/55 data-[open=true]:bg-amber-500/[0.06] dark:border-white/[0.08] dark:bg-white/[0.025] dark:hover:border-amber-400/40 dark:hover:bg-white/[0.05] dark:data-[open=true]:border-amber-400/50 dark:data-[open=true]:bg-white/[0.06] sm:w-auto">
                <Select.Value className="flex min-w-0 flex-1">
                  {() => identityContent}
                </Select.Value>
                <span className="flex shrink-0 items-center gap-2 pl-1">
                  <span
                    className="hidden h-7 w-px bg-slate-900/[0.08] dark:bg-white/[0.08] sm:inline-block"
                    aria-hidden="true"
                  />
                  <ChevronsUpDown className="h-4 w-4 text-slate-400 transition group-hover:text-amber-600 dark:text-slate-500 dark:group-hover:text-amber-300" />
                </span>
              </Select.Trigger>
              <Select.Popover
                placement="bottom start"
                offset={8}
                className="w-(--trigger-width) min-w-[300px]"
              >
                <ListBox>
                  {clans.map((c) => {
                    const display = c.clanTag ? `[${c.clanTag}] ${c.clanName}` : c.clanName;
                    return (
                      <ListBox.Item
                        key={c.slug}
                        id={c.slug}
                        textValue={display}
                        className="data-[selected=true]:bg-amber-500/[0.07] dark:data-[selected=true]:bg-amber-400/[0.08]"
                      >
                        <div className="flex w-full items-center gap-2.5 py-0.5">
                          <ClanShield tag={c.clanTag} size={28} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {c.clanTag && (
                                <span className="font-mono-num rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                                  {c.clanTag}
                                </span>
                              )}
                              <span className="truncate">{c.clanName}</span>
                              {c.isDefault && (
                                <span className="rounded bg-slate-900/[0.06] px-1.5 py-0.5 text-[9.5px] font-normal text-slate-500 dark:bg-white/[0.08] dark:text-slate-400">
                                  默认
                                </span>
                              )}
                            </div>
                            <div className="font-mono-num mt-0.5 text-[10.5px] text-slate-500 dark:text-slate-400">
                              {c.clanLevel > 0 ? `Lv.${c.clanLevel} · ` : ''}
                              {c.shard.toUpperCase()} · 监控 {c.trackedMemberCount} 人
                            </div>
                          </div>
                        </div>
                        <ListBox.ItemIndicator className="text-amber-600 dark:text-amber-400" />
                      </ListBox.Item>
                    );
                  })}
                </ListBox>
              </Select.Popover>
            </Select>
          ) : (
            <div className="px-1 py-1">{identityContent}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ThemeToggle />
          <span title={`复制「${config.clanName}」直达链接 (/?clan=${config.slug})`}>
            <Button
              size="sm"
              variant="ghost"
              isIconOnly
              aria-label="复制当前战队直达链接"
              onPress={handleCopyShareLink}
            >
              {copiedLink ? (
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Link2 className="h-4 w-4" />
              )}
            </Button>
          </span>
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            aria-label="刷新数据"
            onPress={onRefresh}
            isDisabled={isRefreshing}
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
          </Button>
          <span
            className="mx-0.5 hidden h-4 w-px bg-slate-900/10 dark:bg-white/10 sm:inline-block"
            aria-hidden="true"
          />
          {isAdmin ? (
            <>
              <Button size="sm" variant="danger-soft" onPress={onOpenPurge}>
                <Download className="h-3.5 w-3.5" />
                导出清人名单
              </Button>
              <Button size="sm" variant="secondary" onPress={onOpenCreateClan}>
                <Plus className="h-3.5 w-3.5" />
                新增战队
              </Button>
              <Button size="sm" variant="primary" onPress={onOpenAdmin}>
                <Settings className="h-3.5 w-3.5" />
                战队配置与同步
              </Button>
              <Button size="sm" variant="secondary" onPress={onLogout}>
                <LogOut className="h-3.5 w-3.5" />
                退出
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onPress={onOpenLogin}>
              <Lock className="h-3.5 w-3.5" />
              管理员登录
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
