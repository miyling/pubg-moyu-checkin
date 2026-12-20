import { Button, Chip } from '@heroui/react';
import { Download, Lock, LogOut, RefreshCw, Settings } from 'lucide-react';
import type { ClanConfigDTO, DashboardSummaryDTO } from '../../shared/types';
import { formatDateTime } from '../lib/format';
import { ClanShield } from './ClanShield';

interface AppHeaderProps {
  config: ClanConfigDTO;
  summary: DashboardSummaryDTO;
  isAdmin: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenPurge: () => void;
  onOpenLogin: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
}

export function AppHeader({
  config,
  summary,
  isAdmin,
  isRefreshing,
  onRefresh,
  onOpenPurge,
  onOpenLogin,
  onOpenAdmin,
  onLogout,
}: AppHeaderProps) {
  return (
    <header className="glass-topbar rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3.5 min-w-0">
          <ClanShield tag={config.clanTag} size={44} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-50 sm:text-xl">
                {config.clanName}{' '}
                <span className="font-normal text-slate-500">·</span>{' '}
                摸鱼考勤
              </h1>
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
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
              <span>
                监控 <strong className="font-mono-num text-slate-100">{summary.totalMembers}</strong>
                {config.clanMemberCount > 0 ? (
                  <>
                    {' / 官方 '}
                    <strong className="font-mono-num text-slate-300">{config.clanMemberCount}</strong> 人
                  </>
                ) : (
                  ' 人'
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="live-dot" />
                上次同步{' '}
                <strong className="font-mono-num text-slate-200">
                  {config.lastSyncAt ? formatDateTime(config.lastSyncAt) : '尚未同步'}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
          <Button size="sm" variant="danger-soft" onPress={onOpenPurge}>
            <Download className="h-3.5 w-3.5" />
            导出清人名单
          </Button>
          {isAdmin ? (
            <>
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
