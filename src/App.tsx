import { useCallback, useEffect, useRef, useState } from 'react';
import { Chip, Tabs, toast } from '@heroui/react';
import { BarChart3, BellRing, Compass, Lock, Settings, Users } from 'lucide-react';
import type { TacticalMapSlug } from '../shared/tactical-maps';
import type { ClanListItemDTO, DashboardPayload } from '../shared/types';
import { api, ApiError } from './api/client';
import { AdminCenter } from './components/AdminCenter';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { AppHeader } from './components/AppHeader';
import { ClanFeedPanel } from './components/ClanFeedPanel';
import { CreateClanModal } from './components/CreateClanModal';
import { HeroBentoDeck, type QuickFilterKey } from './components/HeroBentoDeck';
import { LoginModal } from './components/LoginModal';
import { MemberDetailDrawer } from './components/MemberDetailDrawer';
import { MemberRoster, type SortKey } from './components/MemberRoster';
import { PurgeExportModal } from './components/PurgeExportModal';
import { TacticalLoader } from './components/TacticalLoader';
import { TacticalMapPanel } from './components/TacticalMapPanel';
import { prefetchMapPreview } from './lib/map-assets';

type MainTab = 'roster' | 'feed' | 'analytics' | 'maps' | 'admin';

function readClanKeyFromLocation(): string {
  const url = new URL(window.location.href);
  const fromQuery = url.searchParams.get('clan')?.trim();
  if (fromQuery) return fromQuery;
  const pathMatch = /^\/clan\/([^/]+)\/?$/.exec(url.pathname);
  if (pathMatch?.[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      return pathMatch[1].trim();
    }
  }
  return '';
}

function writeClanKeyToLocation(slug: string, mode: 'push' | 'replace' = 'push'): void {
  const url = new URL(window.location.href);
  url.pathname = '/';
  if (slug) {
    url.searchParams.set('clan', slug);
  } else {
    url.searchParams.delete('clan');
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (mode === 'replace') {
    window.history.replaceState(null, '', next);
  } else if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== next) {
    window.history.pushState(null, '', next);
  }
}

export default function App() {
  const [clanKey, setClanKey] = useState<string>(() => readClanKeyFromLocation());
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [minSplashDone, setMinSplashDone] = useState(false);
  const [splashMounted, setSplashMounted] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [activeTab, setActiveTab] = useState<MainTab>('roster');
  const [selectedTacticalMap, setSelectedTacticalMap] = useState<TacticalMapSlug>('erangel');
  const [filterStatus, setFilterStatus] = useState<QuickFilterKey>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('inactive_desc');

  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [showPurge, setShowPurge] = useState(false);
  const [showCreateClan, setShowCreateClan] = useState(false);
  const [auditSignal, setAuditSignal] = useState(0);

  const reqSeqRef = useRef(0);

  const loadDashboard = useCallback(
    async (silent = false, targetClanKey?: string) => {
      const seq = ++reqSeqRef.current;
      const effectiveKey = targetClanKey !== undefined ? targetClanKey : clanKey;

      if (silent) setRefreshing(true);
      else setLoading(true);
      setLoadError('');

      try {
        const res = await api.getDashboard(effectiveKey || undefined);
        if (seq !== reqSeqRef.current) return;
        setData(res);
        setAuditSignal((n) => n + 1);
        // Normalize URL slug when multiple clans exist or when loaded via numeric id / legacy path
        if (effectiveKey && res.config.slug && effectiveKey !== res.config.slug) {
          setClanKey(res.config.slug);
          writeClanKeyToLocation(res.config.slug, 'replace');
        }
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        // If a specific ?clan= link points to a deleted/unknown clan, gracefully fall back to default
        if (err instanceof ApiError && err.status === 404 && effectiveKey) {
          toast.warning('未找到指定战队，已切换到默认战队');
          setClanKey('');
          writeClanKeyToLocation('', 'replace');
          try {
            const fallback = await api.getDashboard();
            if (seq !== reqSeqRef.current) return;
            setData(fallback);
            return;
          } catch (fbErr) {
            const msg = fbErr instanceof Error ? fbErr.message : '加载战队面板失败';
            setLoadError(msg);
            if (silent) toast.danger(msg);
            return;
          }
        }
        const msg = err instanceof Error ? err.message : '加载战队面板失败';
        setLoadError(msg);
        if (silent) toast.danger(msg);
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [clanKey]
  );

  useEffect(() => {
    loadDashboard(Boolean(data), clanKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clanKey]);

  useEffect(() => {
    const minTimer = window.setTimeout(() => setMinSplashDone(true), 850);
    return () => window.clearTimeout(minTimer);
  }, []);

  // Support browser back/forward navigation between clans
  useEffect(() => {
    const onPopState = () => {
      const nextKey = readClanKeyFromLocation();
      setSelectedMemberId(null);
      setFilterStatus('all');
      setSearch('');
      setClanKey(nextKey);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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

  const handleSelectClan = useCallback((nextSlug: string, historyMode: 'push' | 'replace' = 'push') => {
    setSelectedMemberId(null);
    setFilterStatus('all');
    setSearch('');
    writeClanKeyToLocation(nextSlug, historyMode);
    setClanKey(nextSlug);
  }, []);

  const handleClanCreated = useCallback(
    async (created: ClanListItemDTO) => {
      setSelectedMemberId(null);
      setFilterStatus('all');
      setSearch('');
      setActiveTab('admin');
      writeClanKeyToLocation(created.slug, 'push');
      if (clanKey === created.slug) {
        await loadDashboard(true, created.slug);
      } else {
        setClanKey(created.slug);
      }
    },
    [clanKey, loadDashboard]
  );

  async function handleLogout() {
    try {
      await api.logout();
      setShowPurge(false);
      setShowCreateClan(false);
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
        <p className="text-sm font-semibold text-rose-600 dark:text-rose-400">{loadError}</p>
        <button
          type="button"
          onClick={() => loadDashboard(false)}
          className="cursor-pointer rounded-lg bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-500"
        >
          重新加载
        </button>
      </div>
    );
  }

  const activeClanSlug = data?.config.slug || clanKey || undefined;

  return (
    <>
      {splashMounted && <TacticalLoader exiting={splashExiting} />}
      {data && (
        <div className="app-canvas dashboard-reveal">
          <div className="w-full space-y-5 px-4 py-4 sm:space-y-6 sm:px-6 sm:py-6 lg:px-8 2xl:px-10">
            <AppHeader
              clans={data.clans}
              config={data.config}
              summary={data.summary}
              isAdmin={data.isAdmin}
              isRefreshing={refreshing}
              onSelectClan={(slug) => handleSelectClan(slug, 'push')}
              onOpenCreateClan={() => setShowCreateClan(true)}
              onRefresh={() => loadDashboard(true)}
              onOpenPurge={() => data.isAdmin && setShowPurge(true)}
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
              <Tabs.ListContainer className="w-fit max-w-full border border-slate-900/[0.08] bg-slate-900/[0.05] dark:border-white/[0.08] dark:bg-[#11161f]/90">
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

                  <Tabs.Tab
                    id="maps"
                    onMouseEnter={() => prefetchMapPreview(selectedTacticalMap)}
                    onFocus={() => prefetchMapPreview(selectedTacticalMap)}
                    className="gap-1.5 whitespace-nowrap px-4 py-2 text-xs sm:text-sm"
                  >
                    <Compass className="h-4 w-4 shrink-0" />
                    <span>战术地图</span>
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
                  clanKey={activeClanSlug}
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
                  clanKey={activeClanSlug}
                  config={data.config}
                  isAdmin={data.isAdmin}
                  members={data.members}
                  dailyTrend={data.dailyTrend}
                  squadPairs={data.squadPairs}
                  refreshSignal={auditSignal}
                  onSelectMember={setSelectedMemberId}
                  onOpenTacticalMap={(slug) => {
                    prefetchMapPreview(slug);
                    setSelectedTacticalMap(slug);
                    setActiveTab('maps');
                  }}
                  onOpenAdmin={() => setActiveTab('admin')}
                />
              </Tabs.Panel>

              <Tabs.Panel id="maps" className="p-0">
                <TacticalMapPanel
                  clanKey={activeClanSlug}
                  clanId={data.config.id}
                  clanName={data.config.clanName}
                  selectedMap={selectedTacticalMap}
                  onSelectMap={setSelectedTacticalMap}
                />
              </Tabs.Panel>

              <Tabs.Panel id="admin" className="p-0">
                <AdminCenter
                  isAdmin={data.isAdmin}
                  clans={data.clans}
                  config={data.config}
                  memberCount={data.summary.totalMembers}
                  memberAccountIds={data.members.map((m) => m.accountId)}
                  protectedMembers={data.protectedMembers ?? []}
                  auditSignal={auditSignal}
                  onSelectClan={(slug) => handleSelectClan(slug, 'push')}
                  onClanSlugChanged={(newSlug) => handleSelectClan(newSlug, 'replace')}
                  onClanDeleted={(fallbackSlug) => handleSelectClan(fallbackSlug, 'replace')}
                  onOpenCreateClan={() => setShowCreateClan(true)}
                  onOpenLogin={() => setShowLogin(true)}
                  onSelectMember={setSelectedMemberId}
                  onDataChanged={() => loadDashboard(true)}
                />
              </Tabs.Panel>
            </Tabs>

            <footer className="border-t border-slate-900/[0.08] pt-4 text-center text-xs text-slate-500 dark:border-white/[0.06]">
              由 <span className="font-semibold text-amber-600 dark:text-amber-400/90">Cloudflare 大善人</span> 强力驱动
            </footer>
          </div>

          {/* Member Detail Slide-Over Drawer */}
          <MemberDetailDrawer
            accountId={selectedMemberId}
            clanKey={activeClanSlug}
            isAdmin={data.isAdmin}
            onClose={() => setSelectedMemberId(null)}
            onSelectMember={setSelectedMemberId}
            onMutated={() => loadDashboard(true)}
          />

          {/* Admin Login Modal */}
          <LoginModal
            isOpen={showLogin}
            onClose={() => setShowLogin(false)}
            onSuccess={() => loadDashboard(true)}
          />

          {/* Create New Clan Modal (Admin only) */}
          {data.isAdmin && (
            <CreateClanModal
              isOpen={showCreateClan}
              defaultShard={data.config.shard}
              onClose={() => setShowCreateClan(false)}
              onCreated={handleClanCreated}
            />
          )}

          {/* Purge List Export Modal (Admin only) */}
          {data.isAdmin && (
            <PurgeExportModal
              isOpen={showPurge}
              onClose={() => setShowPurge(false)}
              clanName={data.config.clanName}
              clanSlug={data.config.slug}
              defaultDays={data.config.warningDaysThreshold}
              members={data.members}
              isAdmin={data.isAdmin}
            />
          )}
        </div>
      )}
    </>
  );
}
