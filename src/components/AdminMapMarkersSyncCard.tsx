import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Chip, Input, Label, ListBox, Select, Switch, toast } from '@heroui/react';
import { Compass, RefreshCw, RotateCcw } from 'lucide-react';
import type { AdminTacticalMapSyncStatusDTO } from '../../shared/types';
import { api } from '../api/client';
import { formatDateTime } from '../lib/format';

interface AdminMapMarkersSyncCardProps {
  onMutated: () => void;
}

const INTERVAL_OPTIONS = [
  { id: '6', label: '每 6 小时' },
  { id: '12', label: '每 12 小时' },
  { id: '24', label: '每 24 小时（推荐）' },
  { id: '72', label: '每 3 天' },
  { id: '168', label: '每 7 天' },
];

export function AdminMapMarkersSyncCard({ onMutated }: AdminMapMarkersSyncCardProps) {
  const [state, setState] = useState<AdminTacticalMapSyncStatusDTO | null>(null);
  const [autoSync, setAutoSync] = useState(true);
  const [intervalHours, setIntervalHours] = useState('24');
  const [customUrl, setCustomUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [resetting, setResetting] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.getTacticalMapSyncStatus();
      setState(res);
      setAutoSync(res.autoSyncEnabled);
      setIntervalHours(String(res.syncIntervalHours));
      setCustomUrl(res.customSourceUrl || '');
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await api.updateTacticalMapSyncConfig({
        autoSyncEnabled: autoSync,
        syncIntervalHours: Number(intervalHours) || 24,
        customSourceUrl: customUrl.trim(),
      });
      setState(res.state);
      setAutoSync(res.state.autoSyncEnabled);
      setIntervalHours(String(res.state.syncIntervalHours));
      setCustomUrl(res.state.customSourceUrl || '');
      toast.success('已保存战术地图点位同步设置');
      onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '保存设置失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleSyncNow() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await api.triggerTacticalMapSync();
      setState(res.state);
      if (res.changed) {
        toast.success(res.message);
      } else {
        toast.info(res.message);
      }
      onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '点位同步失败');
      await loadStatus();
      onMutated();
    } finally {
      setSyncing(false);
    }
  }

  async function handleResetBuiltin() {
    if (resetting) return;
    setResetting(true);
    try {
      const res = await api.resetTacticalMapMarkers();
      setState(res.state);
      toast.success('已恢复为内置静态点位包');
      onMutated();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '重置失败');
    } finally {
      setResetting(false);
    }
  }

  const statusChip = (() => {
    if (!state) return { color: 'default' as const, label: '加载中…' };
    if (state.lastStatus === 'error') return { color: 'danger' as const, label: '上次同步失败（已兜底）' };
    if (state.isCached) return { color: 'success' as const, label: '已热更新至数据库' };
    return { color: 'default' as const, label: '内置静态点位包' };
  })();

  return (
    <Card className="bento-surface gap-4 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Compass className="h-4 w-4 text-amber-500 dark:text-amber-400" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            战术地图点位定时热更新（全站生效）
          </h3>
          <Chip size="sm" variant="soft" color={statusChip.color} className="h-5 px-2 text-[10.5px]">
            {statusChip.label}
          </Chip>
        </div>

        <div className="font-mono-num flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          {state && (
            <>
              <span>点位 {state.markerCount} 个</span>
              <span>·</span>
              <span>上次检查：{state.lastCheckedAt ? formatDateTime(state.lastCheckedAt) : '尚未执行'}</span>
              {state.lastSyncedAt && (
                <>
                  <span>·</span>
                  <span>上次更新：{formatDateTime(state.lastSyncedAt)}</span>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {state?.lastMessage && (
        <div
          className={`rounded-xl border px-3.5 py-2 text-xs ${
            state.lastStatus === 'error'
              ? 'border-rose-500/30 bg-rose-500/[0.08] text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/10 dark:text-rose-300'
              : 'border-slate-900/[0.07] bg-slate-900/[0.025] text-slate-600 dark:border-white/[0.07] dark:bg-white/[0.025] dark:text-slate-300'
          }`}
        >
          {state.lastMessage}
        </div>
      )}

      <form onSubmit={handleSaveConfig} className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <div
            className={`rounded-xl border px-4 py-3 transition-colors ${
              autoSync
                ? 'border-amber-500/35 bg-amber-500/[0.06] dark:border-amber-400/30 dark:bg-amber-400/[0.06]'
                : 'border-slate-900/10 bg-slate-900/[0.025] dark:border-white/[0.09] dark:bg-black/20'
            }`}
          >
            <Switch size="md" isSelected={autoSync} onChange={setAutoSync} className="w-full">
              <Switch.Content className="flex w-full items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <Label className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    后台定时自动检查更新
                  </Label>
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    由 Cron / 后台定时器按间隔拉取最新坐标并校验，异常时自动回退内置包
                  </p>
                </div>
                <Switch.Control
                  className={`shrink-0 ${
                    autoSync
                      ? 'shadow-[0_0_10px_rgba(245,176,20,0.28)]'
                      : 'ring-1 ring-slate-900/15 dark:ring-white/14'
                  }`}
                >
                  <Switch.Thumb />
                </Switch.Control>
              </Switch.Content>
            </Switch>
          </div>
        </div>

        <div className="space-y-1.5 lg:col-span-2">
          <Label className="text-xs text-slate-500 dark:text-slate-400">检查周期</Label>
          <Select
            aria-label="点位同步周期"
            value={intervalHours}
            onChange={(val) => val && setIntervalHours(String(val))}
            fullWidth
          >
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {INTERVAL_OPTIONS.map((opt) => (
                  <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                    {opt.label}
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>
        </div>

        <div className="space-y-1.5 lg:col-span-5">
          <Label className="text-xs text-slate-500 dark:text-slate-400">
            自定义 HTTPS JSON 源（可选，留空默认同步 MIT 开源社区源）
          </Label>
          <Input
            type="url"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="https://example.com/pubg-markers.json"
            className="font-mono-num text-xs"
            fullWidth
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 lg:col-span-12">
          <Button type="submit" size="sm" variant="primary" isDisabled={saving}>
            {saving ? '保存中…' : '保存点位同步设置'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onPress={handleSyncNow}
            isDisabled={syncing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? '正在拉取校验…' : '立即同步点位'}
          </Button>
          {state?.isCached && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onPress={handleResetBuiltin}
              isDisabled={resetting}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {resetting ? '恢复中…' : '恢复内置点位'}
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
