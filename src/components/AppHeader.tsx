import { Button, Chip, ListBox, Select, toast } from '@heroui/react';
import {
  Check,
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

  return (
    <header className="glass-topbar rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3.5 min-w-0">
          <ClanShield tag={config.clanTag} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {clans.length > 1 ? (
                <div className="flex items-center gap-1.5 min-w-0">
                  <Select
                    aria-label="切换战队"
                    value={config.slug}
                    onChange={(val) => val && onSelectClan(String(val))}
                    className="w-auto min-w-[168px] max-w-[260px]"
                  >
                    <Select.Trigger className="h-9 rounded-xl border border-amber-500/35 bg-slate-900/[0.03] px-3 text-sm font-bold text-slate-900 transition hover:border-amber-500/60 dark:border-amber-400/25 dark:bg-white/[0.04] dark:text-slate-50 dark:hover:border-amber-400/50">
                      <Select.Value className="flex min-w-0 items-center gap-1.5 truncate">
                        {() => (
                          <span className="flex min-w-0 items-center gap-1.5 truncate">
                            {config.clanTag && (
                              <span className="font-mono-num shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                                {config.clanTag}
                              </span>
                            )}
                            <span className="truncate">{config.clanName}</span>
                          </span>
                        )}
                      </Select.Value>
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover className="min-w-[260px] max-w-[320px]">
                      <ListBox>
                        {clans.map((c) => {
                          const display = c.clanTag ? `[${c.clanTag}] ${c.clanName}` : c.clanName;
                          return (
                            <ListBox.Item key={c.slug} id={c.slug} textValue={display}>
                              <div className="flex w-full items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                    {c.clanTag && (
                                      <span className="font-mono-num rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                                        {c.clanTag}
                                      </span>
                                    )}
                                    <span className="truncate">{c.clanName}</span>
                                    {c.isDefault && (
                                      <span className="rounded bg-slate-900/[0.06] px-1 py-0.5 text-[9.5px] font-normal text-slate-500 dark:bg-white/[0.08] dark:text-slate-400">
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
                            </ListBox.Item>
                          );
                        })}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  <span className="hidden text-sm font-semibold text-slate-500 dark:text-slate-400 sm:inline">
                    · 摸鱼考勤
                  </span>
                </div>
              ) : (
                <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-xl">
                  {config.clanName}{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">·</span>{' '}
                  摸鱼考勤
                </h1>
              )}

              <Chip size="sm" variant="soft" color="warning" className="font-mono-num">
                {config.clanLevel > 0 ? `Lv.${config.clanLevel} · ` : ''}
                {config.shard.toUpperCase()}
              </Chip>
              {config.pendingMatchesCount > 0 && (
                <Chip size="sm" variant="soft" color="accent" className="font-mono-num">
                  待解析 {config.pendingMatchesCount} 局
                </Chip>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>
                监控 <strong className="font-mono-num text-slate-900 dark:text-slate-100">{summary.totalMembers}</strong>
                {config.clanMemberCount > 0 ? (
                  <>
                    {' / 官方 '}
                    <strong className="font-mono-num text-slate-700 dark:text-slate-300">{config.clanMemberCount}</strong> 人
                  </>
                ) : (
                  ' 人'
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="live-dot" />
                上次同步{' '}
                <strong className="font-mono-num text-slate-800 dark:text-slate-200">
                  {config.lastSyncAt ? formatDateTime(config.lastSyncAt) : '尚未同步'}
                </strong>
              </span>
            </div>
          </div>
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
