import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, Chip, Spinner } from '@heroui/react';
import {
  Anchor,
  Car,
  CircleDot,
  Compass,
  Crosshair,
  DoorOpen,
  Expand,
  FlaskConical,
  Grid3X3,
  KeyRound,
  Minimize2,
  PawPrint,
  Plane,
  RotateCcw,
  Ruler,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  computeMapDistanceMeters,
  estimateTravelSeconds,
  evaluateMortarRange,
  formatGridCoord,
  formatMeters,
  formatTravelTime,
  MARKER_TYPE_META,
  MARKER_TYPE_ORDER,
  TACTICAL_MAP_BY_SLUG,
  TACTICAL_MAPS,
  type NormalizedPoint,
  type TacticalMapSlug,
  type TacticalMarker,
  type TacticalMarkerType,
} from '../../shared/tactical-maps';
import type { MapStatDTO, TacticalMapMarkersPayload } from '../../shared/types';
import { api } from '../api/client';
import { TACTICAL_MAP_MARKERS } from '../../shared/tactical-map-markers';
import { formatDateTime } from '../lib/format';
import {
  getMapAssetUrls,
  isMapHdLoaded,
  isMapPreviewLoaded,
  markMapHdLoaded,
  markMapPreviewLoaded,
  prefetchMapHd,
  prefetchMapPreview,
  scheduleIdleMapPreheat,
} from '../lib/map-assets';

interface TacticalMapPanelProps {
  clanKey?: string;
  clanId: number;
  clanName: string;
  selectedMap: TacticalMapSlug;
  onSelectMap: (slug: TacticalMapSlug) => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 8;

function MarkerTypeIcon({ type, className = 'h-3.5 w-3.5' }: { type: TacticalMarkerType; className?: string }) {
  switch (type) {
    case 'secret_room':
      return <KeyRound className={className} />;
    case 'bear_cave':
      return <PawPrint className={className} />;
    case 'lab':
      return <FlaskConical className={className} />;
    case 'tunnel':
      return <DoorOpen className={className} />;
    case 'vehicle_fixed':
      return <Car className={className} />;
    case 'vehicle_random':
      return <CircleDot className={className} />;
    case 'boat':
      return <Anchor className={className} />;
    case 'glider':
      return <Plane className={className} />;
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function TacticalMapPanel({
  clanKey,
  clanId,
  clanName,
  selectedMap,
  onSelectMap,
}: TacticalMapPanelProps) {
  const mapMeta = TACTICAL_MAP_BY_SLUG[selectedMap] ?? TACTICAL_MAPS[0];
  const [liveMarkersMeta, setLiveMarkersMeta] = useState<TacticalMapMarkersPayload | null>(null);
  const allMarkers = useMemo<TacticalMarker[]>(() => {
    const dynamicList = liveMarkersMeta?.markers?.[mapMeta.slug];
    if (Array.isArray(dynamicList)) {
      return dynamicList as TacticalMarker[];
    }
    return TACTICAL_MAP_MARKERS[mapMeta.slug] ?? [];
  }, [liveMarkersMeta, mapMeta.slug]);

  // Layer visibility state (fixed/random vehicles & boats default ON per user preference)
  const [enabledTypes, setEnabledTypes] = useState<Record<TacticalMarkerType, boolean>>(() => ({
    secret_room: MARKER_TYPE_META.secret_room.defaultEnabled,
    bear_cave: MARKER_TYPE_META.bear_cave.defaultEnabled,
    lab: MARKER_TYPE_META.lab.defaultEnabled,
    tunnel: MARKER_TYPE_META.tunnel.defaultEnabled,
    vehicle_fixed: MARKER_TYPE_META.vehicle_fixed.defaultEnabled,
    vehicle_random: MARKER_TYPE_META.vehicle_random.defaultEnabled,
    boat: MARKER_TYPE_META.boat.defaultEnabled,
    glider: MARKER_TYPE_META.glider.defaultEnabled,
  }));

  const [showGrid, setShowGrid] = useState(true);
  const [rulerMode, setRulerMode] = useState(false);
  const [rulerStart, setRulerStart] = useState<NormalizedPoint | null>(null);
  const [rulerEnd, setRulerEnd] = useState<NormalizedPoint | null>(null);
  const [hoverPoint, setHoverPoint] = useState<NormalizedPoint | null>(null);
  const [selectedMarker, setSelectedMarker] = useState<TacticalMarker | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [previewReadySlug, setPreviewReadySlug] = useState<TacticalMapSlug | ''>(() =>
    isMapPreviewLoaded(mapMeta.slug) ? mapMeta.slug : ''
  );
  const [hdReadySlug, setHdReadySlug] = useState<TacticalMapSlug | ''>(() =>
    isMapHdLoaded(mapMeta.slug) ? mapMeta.slug : ''
  );
  const [skipPreviewSlug, setSkipPreviewSlug] = useState<TacticalMapSlug | ''>(() =>
    isMapHdLoaded(mapMeta.slug) ? mapMeta.slug : ''
  );
  const [previewError, setPreviewError] = useState(false);
  const [hdError, setHdError] = useState(false);

  const mapUrls = useMemo(() => getMapAssetUrls(mapMeta.slug), [mapMeta.slug]);

  // Clan 30d map stats for subtle contextual badge
  const [clanMapStats, setClanMapStats] = useState<MapStatDTO[]>([]);

  // Viewport transform: scale & pan offset (normalized to viewport dimensions, 0 = centered)
  const [view, setView] = useState({ scale: 1, tx: 0, ty: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  const hdImgRef = useRef<HTMLImageElement | null>(null);
  const hoverPrefetchTimerRef = useRef<number | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origTx: number;
    origTy: number;
    pinchStartDist: number;
    pinchStartScale: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    origTx: 0,
    origTy: 0,
    pinchStartDist: 0,
    pinchStartScale: 1,
  });

  // Load runtime-synced markers payload (falls back seamlessly to built-in markers)
  useEffect(() => {
    let active = true;
    api
      .getTacticalMapMarkers()
      .then((res) => {
        if (active && res && res.markers) {
          setLiveMarkersMeta(res);
        }
      })
      .catch(() => {
        // seamlessly keep built-in static markers
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch clan 30d map stats once per clan so each map shows the clan's recent record
  useEffect(() => {
    let active = true;
    api
      .getAnalytics('30d', clanKey ?? clanId)
      .then((res) => {
        if (active) setClanMapStats(res.mapStats ?? []);
      })
      .catch(() => {
        // non-critical contextual badge
      });
    return () => {
      active = false;
    };
  }, [clanKey, clanId]);

  // Reset view, ruler, and selection when switching maps (reusing cached decode status immediately)
  useEffect(() => {
    setView({ scale: 1, tx: 0, ty: 0 });
    setRulerStart(null);
    setRulerEnd(null);
    setSelectedMarker(null);
    setPreviewError(false);
    setHdError(false);

    const previewAlready =
      isMapPreviewLoaded(mapMeta.slug) ||
      Boolean(
        previewImgRef.current &&
          previewImgRef.current.complete &&
          previewImgRef.current.naturalWidth > 0
      );
    const hdAlready =
      isMapHdLoaded(mapMeta.slug) ||
      Boolean(
        hdImgRef.current && hdImgRef.current.complete && hdImgRef.current.naturalWidth > 0
      );

    if (hdAlready) {
      markMapHdLoaded(mapMeta.slug);
      setHdReadySlug(mapMeta.slug);
      setPreviewReadySlug(mapMeta.slug);
      setSkipPreviewSlug(mapMeta.slug);
    } else if (previewAlready) {
      markMapPreviewLoaded(mapMeta.slug);
      setPreviewReadySlug(mapMeta.slug);
      setHdReadySlug('');
      setSkipPreviewSlug('');
    } else {
      setPreviewReadySlug('');
      setHdReadySlug('');
      setSkipPreviewSlug('');
    }
  }, [mapMeta.slug]);

  // Clear pending hover-intent HD prefetch timer on unmount
  useEffect(() => {
    return () => {
      if (hoverPrefetchTimerRef.current !== null) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
      }
    };
  }, []);

  // Once current HD map is ready, quietly preheat lightweight previews (~30-50 KB) of the clan's top 3 maps
  useEffect(() => {
    if (hdReadySlug !== mapMeta.slug) return;
    const popularSlugs: TacticalMapSlug[] = [];
    for (const stat of clanMapStats) {
      const matched = TACTICAL_MAPS.find(
        (m) => m.mapId === (stat.mapId === 'Erangel_Main' ? 'Baltic_Main' : stat.mapId)
      );
      if (matched && matched.slug !== mapMeta.slug && !popularSlugs.includes(matched.slug)) {
        popularSlugs.push(matched.slug);
      }
      if (popularSlugs.length >= 3) break;
    }
    for (const fallbackSlug of ['erangel', 'miramar', 'taego'] as const) {
      if (popularSlugs.length >= 3) break;
      if (fallbackSlug !== mapMeta.slug && !popularSlugs.includes(fallbackSlug)) {
        popularSlugs.push(fallbackSlug);
      }
    }
    return scheduleIdleMapPreheat(popularSlugs);
  }, [hdReadySlug, mapMeta.slug, clanMapStats]);

  const handleMapButtonHoverStart = useCallback(
    (slug: TacticalMapSlug) => {
      if (slug === mapMeta.slug) return;
      prefetchMapPreview(slug);
      if (hoverPrefetchTimerRef.current !== null) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
      }
      hoverPrefetchTimerRef.current = window.setTimeout(() => {
        prefetchMapHd(slug);
      }, 140);
    },
    [mapMeta.slug]
  );

  const handleMapButtonHoverEnd = useCallback(() => {
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  // Keyboard shortcuts: Esc clears/exits ruler or fullscreen, M toggles ruler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        if (rulerStart || rulerEnd) {
          setRulerStart(null);
          setRulerEnd(null);
        } else if (rulerMode) {
          setRulerMode(false);
        } else if (selectedMarker) {
          setSelectedMarker(null);
        } else if (expanded) {
          setExpanded(false);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        setRulerMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rulerMode, rulerStart, rulerEnd, selectedMarker, expanded]);

  const clampTransform = useCallback((scale: number, tx: number, ty: number) => {
    const vp = viewportRef.current;
    const stage = stageRef.current;
    const s = clamp(scale, MIN_SCALE, MAX_SCALE);
    if (!vp || !stage || s <= 1) {
      return { scale: 1, tx: 0, ty: 0 };
    }
    const baseW = stage.offsetWidth || vp.clientWidth;
    const baseH = stage.offsetHeight || vp.clientHeight;
    const maxPanX = Math.max(0, (baseW * s - vp.clientWidth) / 2 + 48);
    const maxPanY = Math.max(0, (baseH * s - vp.clientHeight) / 2 + 48);
    return {
      scale: s,
      tx: clamp(tx, -maxPanX, maxPanX),
      ty: clamp(ty, -maxPanY, maxPanY),
    };
  }, []);

  const zoomAroundViewportPoint = useCallback(
    (nextScaleRaw: number, clientX?: number, clientY?: number) => {
      const vp = viewportRef.current;
      const cur = viewRef.current;
      const nextScale = clamp(nextScaleRaw, MIN_SCALE, MAX_SCALE);
      if (!vp || clientX === undefined || clientY === undefined) {
        setView(clampTransform(nextScale, (cur.tx / cur.scale) * nextScale, (cur.ty / cur.scale) * nextScale));
        return;
      }
      const rect = vp.getBoundingClientRect();
      const px = clientX - rect.left - rect.width / 2;
      const py = clientY - rect.top - rect.height / 2;
      const ratio = nextScale / cur.scale;
      const nextTx = px - (px - cur.tx) * ratio;
      const nextTy = py - (py - cur.ty) * ratio;
      setView(clampTransform(nextScale, nextTx, nextTy));
    },
    [clampTransform]
  );

  // Non-passive wheel zoom listener so mouse wheel zooms map smoothly without page scroll
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomAroundViewportPoint(viewRef.current.scale * factor, e.clientX, e.clientY);
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [zoomAroundViewportPoint]);

  const clientToNormalizedPoint = useCallback((clientX: number, clientY: number): NormalizedPoint | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore button clicks inside floating controls
    if ((e.target as HTMLElement).closest('[data-map-control="true"]')) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        origTx: viewRef.current.tx,
        origTy: viewRef.current.ty,
        pinchStartDist: 0,
        pinchStartScale: viewRef.current.scale,
      };
      setIsDragging(false);
    } else if (pointersRef.current.size === 2) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events
      }
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      dragRef.current.pinchStartDist = Math.max(10, dist);
      dragRef.current.pinchStartScale = viewRef.current.scale;
      dragRef.current.moved = true;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const norm = clientToNormalizedPoint(e.clientX, e.clientY);
    setHoverPoint(norm);

    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && dragRef.current.pinchStartDist > 0) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const nextScale = dragRef.current.pinchStartScale * (dist / dragRef.current.pinchStartDist);
      zoomAroundViewportPoint(nextScale, midX, midY);
      return;
    }

    if (dragRef.current.active && pointersRef.current.size === 1) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (!dragRef.current.moved && Math.hypot(dx, dy) > 5) {
        dragRef.current.moved = true;
        setIsDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      if (dragRef.current.moved && viewRef.current.scale > 1) {
        setView(clampTransform(viewRef.current.scale, dragRef.current.origTx + dx, dragRef.current.origTy + dy));
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasMoved = dragRef.current.moved;
    const wasSingle = pointersRef.current.size <= 1;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 0) {
      dragRef.current.active = false;
      setIsDragging(false);
    }

    if (!wasMoved && wasSingle && e.button === 0) {
      if ((e.target as HTMLElement).closest('[data-map-pin="true"]')) {
        return;
      }
      const pt = clientToNormalizedPoint(e.clientX, e.clientY);
      if (rulerMode && pt) {
        if (!rulerStart || (rulerStart && rulerEnd)) {
          setRulerStart(pt);
          setRulerEnd(null);
        } else {
          setRulerEnd(pt);
        }
      } else {
        setSelectedMarker(null);
      }
    }
  };

  const handlePointerLeave = () => {
    setHoverPoint(null);
  };

  const countsByType = useMemo(() => {
    const counts: Partial<Record<TacticalMarkerType, number>> = {};
    for (const m of allMarkers) {
      counts[m.type] = (counts[m.type] ?? 0) + 1;
    }
    return counts;
  }, [allMarkers]);

  const availableTypes = useMemo(
    () => MARKER_TYPE_ORDER.filter((t) => (countsByType[t] ?? 0) > 0),
    [countsByType]
  );

  const visibleMarkers = useMemo(
    () => allMarkers.filter((m) => enabledTypes[m.type]),
    [allMarkers, enabledTypes]
  );

  const activeMapClanStat = useMemo(
    () => clanMapStats.find((s) => s.mapId === mapMeta.mapId) ?? null,
    [clanMapStats, mapMeta.mapId]
  );

  // Active ruler measurement (locked B, or live preview while hovering after placing A)
  const effectiveRulerEnd = rulerEnd ?? (rulerMode && rulerStart ? hoverPoint : null);
  const measurement = useMemo(() => {
    if (!rulerStart || !effectiveRulerEnd) return null;
    const meters = computeMapDistanceMeters(rulerStart, effectiveRulerEnd, mapMeta.sizeMeters);
    const mortar = evaluateMortarRange(meters);
    const travel = estimateTravelSeconds(meters);
    return {
      meters,
      mortar,
      travel,
      fromGrid: formatGridCoord(rulerStart.x, rulerStart.y, mapMeta.gridCount),
      toGrid: formatGridCoord(effectiveRulerEnd.x, effectiveRulerEnd.y, mapMeta.gridCount),
      isLocked: Boolean(rulerEnd),
    };
  }, [rulerStart, effectiveRulerEnd, rulerEnd, mapMeta.sizeMeters, mapMeta.gridCount]);

  const isPreviewReady = previewReadySlug === mapMeta.slug;
  const isHdReady = hdReadySlug === mapMeta.slug;
  const isAnyImgReady = isPreviewReady || isHdReady;
  const isTotalImgError = previewError && hdError;

  const toggleLayer = (type: TacticalMarkerType) => {
    setEnabledTypes((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  const startMeasureFromMarker = (marker: TacticalMarker) => {
    setRulerMode(true);
    setRulerStart({ x: marker.x, y: marker.y });
    setRulerEnd(null);
  };

  return (
    <div className={`mt-5 space-y-4 ${expanded ? 'fixed inset-0 z-50 m-0 flex flex-col bg-[#f4f7fb] p-3 dark:bg-[#090d14] sm:p-5' : ''}`}>
      {/* Map Selector Bar */}
      <Card className="bento-surface rounded-2xl p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="-my-1 flex items-center gap-1.5 overflow-x-auto overflow-y-hidden py-1">
            {TACTICAL_MAPS.map((m) => {
              const active = m.slug === mapMeta.slug;
              return (
                <Button
                  key={m.slug}
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  onPress={() => onSelectMap(m.slug)}
                  onMouseEnter={() => handleMapButtonHoverStart(m.slug)}
                  onMouseLeave={handleMapButtonHoverEnd}
                  onFocus={() => handleMapButtonHoverStart(m.slug)}
                  onBlur={handleMapButtonHoverEnd}
                  className="shrink-0 gap-1.5 rounded-full px-3 text-xs"
                >
                  <span>{m.name}</span>
                  <span
                    className={`font-mono-num text-[10px] ${
                      active ? 'opacity-80' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {m.gridCount}km
                  </span>
                </Button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {activeMapClanStat ? (
              <Chip size="sm" variant="soft" color="warning" className="font-mono-num h-6 px-2.5 text-[11px]">
                {clanName}近30天：{activeMapClanStat.matches} 局 · {activeMapClanStat.wins} 吃鸡 ({activeMapClanStat.winRate}%)
              </Chip>
            ) : (
              <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                {mapMeta.tagline}
              </span>
            )}
          </div>
        </div>

        {/* Layer Toggles & Tactical Tools Toolbar */}
        <div className="mt-3 flex flex-col gap-2.5 border-t border-slate-900/[0.07] pt-3 dark:border-white/[0.07] lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {availableTypes.length === 0 ? (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {mapMeta.name} 暂无密室/刷车点位数据，可使用网格坐标与两点测距工具
              </span>
            ) : (
              availableTypes.map((type) => {
                const meta = MARKER_TYPE_META[type];
                const isOn = enabledTypes[type];
                const count = countsByType[type] ?? 0;
                const displayLabel =
                  type === 'secret_room' && mapMeta.secretLabel ? mapMeta.secretLabel : meta.shortLabel;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleLayer(type)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      isOn
                        ? 'border-slate-900/15 bg-white text-slate-900 shadow-xs dark:border-white/18 dark:bg-white/[0.09] dark:text-slate-100'
                        : 'border-slate-900/[0.07] bg-slate-900/[0.025] text-slate-400 hover:text-slate-700 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-slate-500 dark:hover:text-slate-300'
                    }`}
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full transition-opacity"
                      style={{
                        backgroundColor: meta.colorHex,
                        opacity: isOn ? 1 : 0.3,
                      }}
                    />
                    <MarkerTypeIcon type={type} className="h-3.5 w-3.5" />
                    <span>{displayLabel}</span>
                    <span className="font-mono-num text-[10.5px] opacity-70">{count}</span>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant={rulerMode ? 'primary' : 'secondary'}
              onPress={() => setRulerMode((v) => !v)}
              className="h-8 gap-1.5 px-3 text-xs"
            >
              <Ruler className="h-3.5 w-3.5" />
              <span>{rulerMode ? '测距模式中' : '两点测距'}</span>
            </Button>

            {(rulerStart || rulerEnd) && (
              <Button
                size="sm"
                variant="secondary"
                onPress={() => {
                  setRulerStart(null);
                  setRulerEnd(null);
                }}
                className="h-8 gap-1 px-2.5 text-xs"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>清空标尺</span>
              </Button>
            )}

            <Button
              size="sm"
              variant={showGrid ? 'primary' : 'secondary'}
              onPress={() => setShowGrid((v) => !v)}
              className="h-8 gap-1 px-2.5 text-xs"
              aria-label="切换网格坐标"
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              <span>网格</span>
            </Button>

            <div className="ml-0.5 flex items-center rounded-lg border border-slate-900/10 bg-white/80 p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
              <button
                type="button"
                aria-label="缩小地图"
                onClick={() => zoomAroundViewportPoint(view.scale / 1.35)}
                className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-slate-600 transition hover:bg-slate-900/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.08]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="font-mono-num min-w-[44px] text-center text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                {Math.round(view.scale * 100)}%
              </span>
              <button
                type="button"
                aria-label="放大地图"
                onClick={() => zoomAroundViewportPoint(view.scale * 1.35)}
                className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-slate-600 transition hover:bg-slate-900/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.08]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="重置视图"
                title="重置缩放与位置"
                onClick={() => setView({ scale: 1, tx: 0, ty: 0 })}
                className="grid h-7 w-7 cursor-pointer place-items-center rounded-md text-slate-600 transition hover:bg-slate-900/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.08]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            <Button
              size="sm"
              variant="secondary"
              isIconOnly
              aria-label={expanded ? '退出全屏视图' : '全屏视图'}
              onPress={() => setExpanded((v) => !v)}
              className="h-8 w-8"
            >
              {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Expand className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </Card>

      {/* Interactive Map Canvas */}
      <Card
        className={`bento-surface relative overflow-hidden rounded-2xl p-0 ${
          expanded ? 'flex-1 min-h-0' : ''
        }`}
      >
        <div
          ref={viewportRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          className={`relative flex w-full select-none items-center justify-center overflow-hidden bg-[#0a0f17] touch-none ${
            expanded ? 'h-full min-h-[420px]' : 'h-[540px] sm:h-[640px] lg:h-[720px] 2xl:h-[min(78vh,860px)]'
          } ${
            rulerMode
              ? 'cursor-crosshair'
              : isDragging
                ? 'cursor-grabbing'
                : view.scale > 1
                  ? 'cursor-grab'
                  : 'cursor-default'
          }`}
        >
          {/* Initial Blocking Loading Overlay (dismisses as soon as ~35KB preview arrives) */}
          {!isAnyImgReady && !isTotalImgError && (
            <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-[#0a0f17]/85 backdrop-blur-xs">
              <Spinner size="lg" />
              <span className="text-xs text-slate-300">正在加载 {mapMeta.name} 战术底图…</span>
            </div>
          )}

          {/* Non-blocking subtle badge while HD 2048px upgrades silently over the preview */}
          {isPreviewReady && !isHdReady && !hdError && (
            <div className="pointer-events-none absolute right-3 top-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0c111a]/80 px-2.5 py-1 text-[11px] text-slate-200 shadow-lg backdrop-blur-md">
              <Spinner size="sm" className="h-3 w-3" />
              <span>高清底图升级中…</span>
            </div>
          )}

          {isTotalImgError && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#0a0f17] px-6 text-center text-xs text-rose-300">
              <span>底图加载失败（{mapMeta.imageUrl}），请刷新重试</span>
            </div>
          )}

          {/* Square Map Stage */}
          <div
            ref={stageRef}
            style={{
              transform: `translate3d(${view.tx}px, ${view.ty}px, 0) scale(${view.scale})`,
              transformOrigin: 'center center',
            }}
            className="relative aspect-square h-full max-h-full max-w-full will-change-transform"
          >
            {/* Fast 640px Preview Layer (kept underneath during HD fade for zero flicker; skipped if HD is already cached) */}
            {skipPreviewSlug !== mapMeta.slug && (
              <picture
                key={`preview-${mapMeta.slug}`}
                className="pointer-events-none absolute inset-0 block h-full w-full"
              >
                <source srcSet={mapUrls.previewAvif} type="image/avif" />
                <img
                  ref={previewImgRef}
                  src={mapUrls.previewWebp}
                  alt={`${mapMeta.name} (${mapMeta.englishName}) 战术底图预览`}
                  draggable={false}
                  decoding="async"
                  fetchPriority="high"
                  onLoad={() => {
                    markMapPreviewLoaded(mapMeta.slug);
                    setPreviewReadySlug(mapMeta.slug);
                  }}
                  onError={() => setPreviewError(true)}
                  className="pointer-events-none block h-full w-full object-contain"
                />
              </picture>
            )}

            {/* Full 2048px HD Layer (AVIF preferred, WebP fallback) — fades cleanly over preview */}
            <picture
              key={`hd-${mapMeta.slug}`}
              className="pointer-events-none relative block h-full w-full"
            >
              <source srcSet={mapUrls.hdAvif} type="image/avif" />
              <img
                ref={hdImgRef}
                src={mapUrls.hdWebp}
                alt={`${mapMeta.name} (${mapMeta.englishName}) 战术底图`}
                draggable={false}
                decoding="async"
                fetchPriority={isPreviewReady ? 'high' : 'auto'}
                onLoad={() => {
                  markMapHdLoaded(mapMeta.slug);
                  setHdReadySlug(mapMeta.slug);
                  setPreviewReadySlug(mapMeta.slug);
                }}
                onError={() => setHdError(true)}
                className={`pointer-events-none block h-full w-full object-contain ${
                  skipPreviewSlug === mapMeta.slug ? '' : 'transition-opacity duration-200'
                } ${isHdReady ? 'opacity-100' : 'opacity-0'}`}
              />
            </picture>

            {/* Official 1km Grid + Subgrid + Ruler SVG Layer */}
            <svg
              viewBox="0 0 1000 1000"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              {showGrid && (
                <g>
                  {/* 100m subtle sub-grid when zoomed in >= 2.6x */}
                  {view.scale >= 2.6 &&
                    Array.from({ length: mapMeta.gridCount * 10 - 1 }, (_, idx) => {
                      const i = idx + 1;
                      if (i % 10 === 0) return null;
                      const pos = (i / (mapMeta.gridCount * 10)) * 1000;
                      return (
                        <g key={`sub-${i}`}>
                          <line
                            x1={pos}
                            y1={0}
                            x2={pos}
                            y2={1000}
                            stroke="rgba(255,255,255,0.12)"
                            strokeWidth={0.6 / view.scale}
                          />
                          <line
                            x1={0}
                            y1={pos}
                            x2={1000}
                            y2={pos}
                            stroke="rgba(255,255,255,0.12)"
                            strokeWidth={0.6 / view.scale}
                          />
                        </g>
                      );
                    })}

                  {/* Main 1km grid lines */}
                  {Array.from({ length: mapMeta.gridCount - 1 }, (_, idx) => {
                    const pos = ((idx + 1) / mapMeta.gridCount) * 1000;
                    return (
                      <g key={`grid-${idx}`}>
                        <line
                          x1={pos}
                          y1={0}
                          x2={pos}
                          y2={1000}
                          stroke="rgba(255,255,255,0.34)"
                          strokeWidth={1.15 / view.scale}
                        />
                        <line
                          x1={0}
                          y1={pos}
                          x2={1000}
                          y2={pos}
                          stroke="rgba(255,255,255,0.34)"
                          strokeWidth={1.15 / view.scale}
                        />
                      </g>
                    );
                  })}

                  {/* Grid Axis Labels (A..H / 1..8) */}
                  {Array.from({ length: mapMeta.gridCount }, (_, idx) => {
                    const center = ((idx + 0.5) / mapMeta.gridCount) * 1000;
                    const colChar = String.fromCharCode(65 + idx);
                    const fontSize = Math.max(9, 18 / Math.sqrt(view.scale));
                    return (
                      <g key={`lbl-${idx}`}>
                        <text
                          x={center}
                          y={fontSize * 1.15}
                          textAnchor="middle"
                          fill="rgba(255,255,255,0.88)"
                          stroke="rgba(0,0,0,0.75)"
                          strokeWidth={2.5 / view.scale}
                          paintOrder="stroke"
                          fontSize={fontSize}
                          fontWeight="700"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {colChar}
                        </text>
                        <text
                          x={fontSize * 0.72}
                          y={center + fontSize * 0.35}
                          textAnchor="middle"
                          fill="rgba(255,255,255,0.88)"
                          stroke="rgba(0,0,0,0.75)"
                          strokeWidth={2.5 / view.scale}
                          paintOrder="stroke"
                          fontSize={fontSize}
                          fontWeight="700"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {idx + 1}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {/* Ruler Line & Mortar Range Reference Ring (700m radius around Point A) */}
              {rulerStart && (
                <g>
                  {/* 121m min & 700m max mortar range dashed reference circles around Point A */}
                  <circle
                    cx={rulerStart.x * 1000}
                    cy={rulerStart.y * 1000}
                    r={(700 / mapMeta.sizeMeters) * 1000}
                    fill="rgba(245, 176, 20, 0.05)"
                    stroke="rgba(245, 176, 20, 0.55)"
                    strokeWidth={1.3 / view.scale}
                    strokeDasharray={`${5 / view.scale} ${4 / view.scale}`}
                  />
                  <circle
                    cx={rulerStart.x * 1000}
                    cy={rulerStart.y * 1000}
                    r={(121 / mapMeta.sizeMeters) * 1000}
                    fill="none"
                    stroke="rgba(248, 113, 113, 0.55)"
                    strokeWidth={1.1 / view.scale}
                    strokeDasharray={`${3 / view.scale} ${3 / view.scale}`}
                  />

                  {effectiveRulerEnd && (
                    <>
                      <line
                        x1={rulerStart.x * 1000}
                        y1={rulerStart.y * 1000}
                        x2={effectiveRulerEnd.x * 1000}
                        y2={effectiveRulerEnd.y * 1000}
                        stroke="rgba(0,0,0,0.75)"
                        strokeWidth={4.5 / view.scale}
                        strokeLinecap="round"
                      />
                      <line
                        x1={rulerStart.x * 1000}
                        y1={rulerStart.y * 1000}
                        x2={effectiveRulerEnd.x * 1000}
                        y2={effectiveRulerEnd.y * 1000}
                        stroke={measurement?.mortar.inRange ? '#34d399' : '#f5b014'}
                        strokeWidth={2.4 / view.scale}
                        strokeDasharray={rulerEnd ? undefined : `${6 / view.scale} ${4 / view.scale}`}
                        strokeLinecap="round"
                      />
                      <circle
                        cx={effectiveRulerEnd.x * 1000}
                        cy={effectiveRulerEnd.y * 1000}
                        r={6 / view.scale}
                        fill="#34d399"
                        stroke="#090d14"
                        strokeWidth={2 / view.scale}
                      />
                    </>
                  )}

                  <circle
                    cx={rulerStart.x * 1000}
                    cy={rulerStart.y * 1000}
                    r={6 / view.scale}
                    fill="#f5b014"
                    stroke="#090d14"
                    strokeWidth={2 / view.scale}
                  />
                </g>
              )}
            </svg>

            {/* Inverse-Scaled Crisp Marker Pins (lightweight dots for dense random spawns, icon pins for fixed & landmarks) */}
            {visibleMarkers.map((marker) => {
              const meta = MARKER_TYPE_META[marker.type];
              if (!meta) return null;
              const isSelected = selectedMarker?.id === marker.id;
              const isLandmark =
                marker.type === 'secret_room' ||
                marker.type === 'bear_cave' ||
                marker.type === 'lab' ||
                marker.type === 'tunnel';
              const isFixedVehicle = marker.type === 'vehicle_fixed';
              const isFixedBoat = marker.type === 'boat' && marker.chance === 100;
              const isGlider = marker.type === 'glider';
              const isCompactDot =
                !isSelected &&
                (marker.type === 'vehicle_random' || (marker.type === 'boat' && !isFixedBoat));

              const pinSize = isSelected
                ? 26
                : isLandmark
                  ? 20
                  : isFixedVehicle
                    ? 18
                    : isGlider
                      ? 17
                      : isFixedBoat
                        ? 16
                        : marker.type === 'boat'
                          ? 10
                          : view.scale >= 2.4
                            ? 10
                            : 8;

              const zClass = isSelected
                ? 'z-30'
                : isLandmark
                  ? 'z-20'
                  : isFixedVehicle
                    ? 'z-[15]'
                    : isGlider || isFixedBoat
                      ? 'z-[12]'
                      : marker.type === 'boat'
                        ? 'z-[8]'
                        : 'z-[4]';

              const boxShadow = isSelected
                ? `0 0 0 3px #ffffff, 0 0 16px ${meta.colorHex}`
                : isFixedVehicle || (isGlider && marker.chance === 100) || isFixedBoat
                  ? '0 0 0 1.5px rgba(255,255,255,0.88), 0 1px 4px rgba(0,0,0,0.9)'
                  : isCompactDot
                    ? '0 0 0 1px rgba(9,13,20,0.85)'
                    : '0 1px 4px rgba(0,0,0,0.8), 0 0 0 1.5px rgba(9,13,20,0.9)';

              const chanceTag =
                marker.chance === 100
                  ? ' · 100% 必刷'
                  : marker.chance
                    ? ` · 约 ${marker.chance}%`
                    : '';

              return (
                <button
                  key={marker.id}
                  type="button"
                  data-map-pin="true"
                  title={`${marker.label}${chanceTag} (${formatGridCoord(marker.x, marker.y, mapMeta.gridCount)})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (rulerMode) {
                      const pt = { x: marker.x, y: marker.y };
                      if (!rulerStart || (rulerStart && rulerEnd)) {
                        setRulerStart(pt);
                        setRulerEnd(null);
                      } else {
                        setRulerEnd(pt);
                      }
                      setSelectedMarker(marker);
                    } else {
                      setSelectedMarker((cur) => (cur?.id === marker.id ? null : marker));
                    }
                  }}
                  style={{
                    left: `${marker.x * 100}%`,
                    top: `${marker.y * 100}%`,
                    width: `${pinSize}px`,
                    height: `${pinSize}px`,
                    transform: `translate(-50%, -50%) scale(${1 / view.scale})`,
                    backgroundColor: meta.colorHex,
                    opacity: isCompactDot ? 0.88 : 1,
                    boxShadow,
                  }}
                  className={`absolute grid cursor-pointer place-items-center rounded-full text-slate-950 transition-shadow ${zClass}`}
                >
                  {!isCompactDot && (
                    <MarkerTypeIcon
                      type={marker.type}
                      className={
                        isSelected
                          ? 'h-3.5 w-3.5'
                          : isLandmark
                            ? 'h-2.5 w-2.5'
                            : 'h-2.5 w-2.5'
                      }
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Top-Left Floating Ruler HUD */}
          {(rulerMode || measurement) && (
            <div
              data-map-control="true"
              className="absolute top-3 left-3 z-30 max-w-[320px] rounded-xl border border-white/15 bg-[#0c111a]/90 px-3.5 py-2.5 text-xs text-slate-100 shadow-2xl backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 font-bold text-amber-300">
                  <Ruler className="h-3.5 w-3.5" />
                  <span>两点战术测距</span>
                </div>
                <button
                  type="button"
                  aria-label="关闭测距提示"
                  onClick={() => {
                    setRulerMode(false);
                    setRulerStart(null);
                    setRulerEnd(null);
                  }}
                  className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {!rulerStart ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                  点击地图任意位置或点位放置<strong className="text-amber-300">起点 A</strong>，自动绘制迫击炮 121–700m 射程参考圈。
                </p>
              ) : !measurement ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                  起点 <span className="font-mono-num font-bold text-amber-300">{formatGridCoord(rulerStart.x, rulerStart.y, mapMeta.gridCount)}</span> 已锁定，移动并点击设置<strong className="text-emerald-300">终点 B</strong>。
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-mono-num text-lg font-extrabold text-white">
                      {formatMeters(measurement.meters)}
                    </span>
                    <span className="font-mono-num text-[11px] text-slate-400">
                      {measurement.fromGrid} → {measurement.toGrid}
                    </span>
                  </div>

                  <div
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      measurement.mortar.inRange
                        ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/15 bg-white/[0.06] text-slate-300'
                    }`}
                  >
                    <Crosshair className="h-3 w-3" />
                    <span>{measurement.mortar.label}</span>
                  </div>

                  <div className="font-mono-num flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[11px] text-slate-300">
                    <span>徒步约 {formatTravelTime(measurement.travel.sprintSec)}</span>
                    <span>开车约 {formatTravelTime(measurement.travel.vehicleSec)}</span>
                  </div>

                  <div className="text-[10.5px] text-slate-400">
                    {measurement.isLocked
                      ? '再次点击地图可重新选起点 · 按 Esc 清空'
                      : '点击地图锁定终点 B'}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bottom-Left Floating Coordinate & Zoom Readout */}
          <div
            data-map-control="true"
            className="font-mono-num pointer-events-none absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-lg border border-white/12 bg-[#0c111a]/85 px-2.5 py-1 text-[11px] text-slate-200 backdrop-blur-md"
          >
            <Compass className="h-3.5 w-3.5 text-amber-400" />
            <span>
              {hoverPoint
                ? `网格 ${formatGridCoord(hoverPoint.x, hoverPoint.y, mapMeta.gridCount)}`
                : `${mapMeta.name} ${mapMeta.gridCount}×${mapMeta.gridCount}km`}
            </span>
            <span className="text-slate-500">|</span>
            <span>{view.scale.toFixed(1)}×</span>
            {view.scale >= 2.6 && showGrid && (
              <>
                <span className="text-slate-500">|</span>
                <span className="text-amber-300">100m 细格</span>
              </>
            )}
          </div>

          {/* Bottom-Right Selected Marker Inspector */}
          {selectedMarker && (
            <div
              data-map-control="true"
              className="absolute right-3 bottom-3 z-30 w-[260px] max-w-[calc(100%-24px)] rounded-xl border border-white/15 bg-[#0c111a]/92 p-3 text-xs text-slate-100 shadow-2xl backdrop-blur-md"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-slate-950"
                    style={{ backgroundColor: MARKER_TYPE_META[selectedMarker.type].colorHex }}
                  >
                    <MarkerTypeIcon type={selectedMarker.type} className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-white">{selectedMarker.label}</span>
                      {selectedMarker.chance !== undefined && (
                        <span
                          className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            selectedMarker.chance >= 100
                              ? 'bg-emerald-500/25 text-emerald-200'
                              : 'bg-lime-500/20 text-lime-200'
                          }`}
                        >
                          {selectedMarker.chance >= 100 ? '100% 必刷' : `约 ${selectedMarker.chance}%`}
                        </span>
                      )}
                    </div>
                    <div className="font-mono-num text-[10.5px] text-slate-400">
                      {mapMeta.name} · 网格 {formatGridCoord(selectedMarker.x, selectedMarker.y, mapMeta.gridCount)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="关闭点位详情"
                  onClick={() => setSelectedMarker(null)}
                  className="cursor-pointer rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {selectedMarker.tip && (
                <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
                  {selectedMarker.tip}
                </p>
              )}
              <div className="mt-2.5 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => startMeasureFromMarker(selectedMarker)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-400/25"
                >
                  <Ruler className="h-3 w-3" />
                  <span>以此为测距起点</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Subtle Tips & Open-Source Attribution Footer */}
      {!expanded && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            操作提示：滚轮/双指缩放（放大 ≥2.6× 自动显示 100m 细格）· 拖拽平移 · 快捷键 <kbd className="rounded border border-slate-900/15 px-1 py-0.5 font-mono text-[10px] dark:border-white/15">M</kbd> 切换测距
          </span>
          <span>
            {liveMarkersMeta?.isCached && liveMarkersMeta.lastSyncedAt
              ? `点位：${liveMarkersMeta.sourceSummary}（共 ${liveMarkersMeta.totalCount} 个 · 同步于 ${formatDateTime(
                  liveMarkersMeta.lastSyncedAt
                )}）`
              : `底图源自官方 pubg/api-assets · 点位源自 MIT 社区源（adzpm/pubg-map + LootLizard + pubg-buddy），支持后台定时热更新`}
          </span>
        </div>
      )}
    </div>
  );
}
