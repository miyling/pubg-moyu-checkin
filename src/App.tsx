import { useCallback, useEffect, useState } from 'react';
import { Chip, Tabs, toast } from '@heroui/react';
import { BarChart3, BellRing, Lock, Settings, Users } from 'lucide-react';
import type { DashboardPayload } from '../shared/types';
import { api } from './api/client';
import { AdminCenter } from './components/AdminCenter';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { AppHeader } from './components/AppHeader';
import { ClanFeedPanel } from './components/ClanFeedPanel';
import { HeroBentoDeck, type QuickFilterKey } from './components/HeroBentoDeck';
import { LoginModal } from './components/LoginModal';
import { MemberDetailDrawer } from './components/MemberDetailDrawer';
import { MemberRoster, type SortKey } from './components/MemberRoster';
import { PurgeExportModal } from './components/PurgeExportModal';
import { TacticalLoader } from './components/TacticalLoader';

type MainTab = 'roster' | 'feed' | 'analytics' | 'admin';

export default function App() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [minSplashDone, setMinSplashDone] = useState(false);
  const [splashMounted, setSplashMounted] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [activeTab, setActiveTab] = useState<MainTab>('roster');
  const [filterStatus, setFilterStatus] = useState<QuickFilterKey>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('inactive_desc');

  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [showPurge, setShowPurge] = useState(false);

  const loadDashboard = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setLoadError('');
    try {
      const res = await api.getDashboard();
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加载战队面板失败';
      setLoadError(msg);
      if (silent) toast.danger(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(false);
    const minTimer = window.setTimeout(() => setMinSplashDone(true), 850);
    return () => window.clearTimeout(minTimer);
  }, [loadDashboard]);

  const splashExiting = !loading && (minSplashDone || Boolean(loadError));

  useEffect(() => {
    if (!splashExiting || !splashMounted) return;
    const hideTimer = window.setTimeout(() => setSplashMounted(false), 300);
    return () => window.clearTimeout(hideTimer);
  }, [splashExiting, splashMounted]);

  useEffect(() => {
    if (data?.config.clanName) {
      document.title = `${data.config.clanName} · 摸鱼考勤`;
    }
  }, [data?.config.clanName]);

  async function handleLogout() {
    try {
      await api.logout();
      toast.info('已切换回公开只读模式');
      await loadDashboard(true);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '退出失败');
    }
  }

  function handleQuickFilter(next: QuickFilterKey) {
    setFilterStatus(next);
    setActiveTab('roster');
  }

  if (loadError && !data) {
    return (
      <div className="app-canvas flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm font-semibold text-rose-400">{loadError}</p>
        <button
          type="button"
          onClick={() => loadDashboard(false)}
          className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950"
        >
          重新加载
        </button>
      </div>
    );
  }

  return (
    <>
      {splashMounted && <TacticalLoader exiting={splashExiting} />}
      {data && (
        <div className="app-canvas dashboard-reveal">
      <div className="mx-auto max-w-[1440px] space-y-5 px-3.5 py-4 sm:px-6 sm:py-6">
        <AppHeader
          config={data.config}
          summary={data.summary}
          isAdmin={data.isAdmin}
          isRefreshing={refreshing}
          onRefresh={() => loadDashboard(true)}
          onOpenPurge={() => setShowPurge(true)}
          onOpenLogin={() => setShowLogin(true)}
          onOpenAdmin={() => setActiveTab('admin')}
          onLogout={handleLogout}
        />

        <HeroBentoDeck
          config={data.config}
          summary={data.summary}
          members={data.members}
          dailyTrend={data.dailyTrend}
          recentWins={data.recentWins}
          onQuickFilter={handleQuickFilter}
          onSelectMember={setSelectedMemberId}
        />

        {/* Main Navigation Tabs (Fits tightly on desktop, scrolls cleanly on mobile) */}
        <Tabs
          selectedKey={activeTab}
          onSelectionChange={(k) => setActiveTab(String(k) as MainTab)}
        >
          <Tabs.ListContainer className="w-fit max-w-full border border-white/[0.08] bg-[#11161f]/90">
            <Tabs.List className="w-fit min-w-max bg-transparent p-1">
              <Tabs.Tab id="roster" className="gap-1.5 whitespace-nowrap px-4 py-2 text-xs sm:text-sm">
                <Users className="h-4 w-4 shrink-0" />
                <span>成员活跃总表</span>
                <Chip size="sm" variant="soft" className="font-mono-num h-5 px-1.5 text-[10.5px]">
                  {data.summary.totalMembers}
                </Chip>
                <Tabs.Indicator />
              </Tabs.Tab>

              <Tabs.Tab id="feed" className="gap-1.5 whitespace-nowrap px-4 py-2 text-xs sm:text-sm">
                <BellRing className="h-4 w-4 shrink-0" />
                <span>战队动态流</span>
                {data.recentEvents.length > 0 && (
                  <Chip
                    size="sm"
                    variant="soft"
                    color="warning"
                    className="font-mono-num h-5 px-1.5 text-[10.5px]"
                  >
                    {data.recentEvents.length}
                  </Chip>
                )}
                <Tabs.Indicator />
              </Tabs.Tab>

              <Tabs.Tab id="analytics" className="gap-1.5 whitespace-nowrap px-4 py-2 text-xs sm:text-sm">
                <BarChart3 className="h-4 w-4 shrink-0" />
                <span>开黑与趋势</span>
                <Tabs.Indicator />
              </Tabs.Tab>

              <Tabs.Tab id="admin" className="gap-1.5 whitespace-nowrap px-4 py-2 text-xs sm:text-sm">
                <Settings className="h-4 w-4 shrink-0" />
                <span>战队配置与同步</span>
                {!data.isAdmin && <Lock className="h-3.5 w-3.5 shrink-0 opacity-60" />}
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>

          <Tabs.Panel id="roster" className="p-0">
            <MemberRoster
              config={data.config}
              members={data.members}
              isAdmin={data.isAdmin}
              filterStatus={filterStatus}
              search={search}
              sortBy={sortBy}
              onFilterChange={setFilterStatus}
              onSearchChange={setSearch}
              onSortChange={setSortBy}
              onSelectMember={setSelectedMemberId}
              onMutated={() => loadDashboard(true)}
              onOpenAdmin={() => {
                if (!data.isAdmin) setShowLogin(true);
                setActiveTab('admin');
              }}
            />
          </Tabs.Panel>

          <Tabs.Panel id="feed" className="p-0">
            <ClanFeedPanel
              events={data.recentEvents}
              onSelectMember={setSelectedMemberId}
            />
          </Tabs.Panel>

          <Tabs.Panel id="analytics" className="p-0">
            <AnalyticsPanel
              members={data.members}
              dailyTrend={data.dailyTrend}
              squadPairs={data.squadPairs}
              onSelectMember={setSelectedMemberId}
            />
          </Tabs.Panel>

          <Tabs.Panel id="admin" className="p-0">
            <AdminCenter
              isAdmin={data.isAdmin}
              config={data.config}
              memberCount={data.summary.totalMembers}
              protectedMembers={data.protectedMembers ?? []}
              onOpenLogin={() => setShowLogin(true)}
              onSelectMember={setSelectedMemberId}
              onDataChanged={() => loadDashboard(true)}
            />
          </Tabs.Panel>
        </Tabs>

        <footer className="border-t border-white/[0.06] pt-4 text-center text-xs text-slate-500">
          由 <span className="font-semibold text-amber-400/90">Cloudflare 大善人</span> 强力驱动
        </footer>
      </div>

      {/* Member Detail Slide-Over Drawer */}
      <MemberDetailDrawer
        accountId={selectedMemberId}
        isAdmin={data.isAdmin}
        onClose={() => setSelectedMemberId(null)}
        onMutated={() => loadDashboard(true)}
      />

      {/* Admin Login Modal */}
      <LoginModal
        isOpen={showLogin}
        onClose={() => setShowLogin(false)}
        onSuccess={() => loadDashboard(true)}
      />

      {/* Purge List Export Modal */}
      <PurgeExportModal
        isOpen={showPurge}
        onClose={() => setShowPurge(false)}
        clanName={data.config.clanName}
        defaultDays={data.config.warningDaysThreshold}
        members={data.members}
        isAdmin={data.isAdmin}
      />
        </div>
      )}
    </>
  );
}
