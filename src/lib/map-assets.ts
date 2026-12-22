import {
  TACTICAL_MAP_BY_SLUG,
  withMapAssetVersion,
  type TacticalMapSlug,
} from '../../shared/tactical-maps';

/** Verified 1×1 black AVIF frame used once to detect browser AVIF decoding support */
const AVIF_PROBE_DATA_URI =
  'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAFAAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAAQAAAAEAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAHG1kYXQSAAoEOAAGCTIKEAAARmetHJBP0A==';

let avifSupportCache: boolean | null = null;
let avifSupportPromise: Promise<boolean> | null = null;

const previewLoadedSet = new Set<TacticalMapSlug>();
const hdLoadedSet = new Set<TacticalMapSlug>();
const prefetchedUrls = new Set<string>();

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

function shouldSkipIdlePreheat(): boolean {
  if (typeof navigator === 'undefined') return true;
  const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return true;
  return false;
}

export function detectAvifSupport(): Promise<boolean> {
  if (avifSupportCache !== null) return Promise.resolve(avifSupportCache);
  if (avifSupportPromise) return avifSupportPromise;
  if (typeof Image === 'undefined') {
    avifSupportCache = false;
    return Promise.resolve(false);
  }

  avifSupportPromise = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => {
      avifSupportCache = img.naturalWidth > 0;
      resolve(avifSupportCache);
    };
    img.onerror = () => {
      avifSupportCache = false;
      resolve(false);
    };
    img.src = AVIF_PROBE_DATA_URI;
  });

  return avifSupportPromise;
}

export function getMapAssetUrls(slug: TacticalMapSlug) {
  const meta = TACTICAL_MAP_BY_SLUG[slug];
  return {
    previewAvif: withMapAssetVersion(meta.previewAvifUrl),
    previewWebp: withMapAssetVersion(meta.previewImageUrl),
    hdAvif: withMapAssetVersion(meta.avifUrl),
    hdWebp: withMapAssetVersion(meta.imageUrl),
  };
}

export function markMapPreviewLoaded(slug: TacticalMapSlug): void {
  previewLoadedSet.add(slug);
}

export function markMapHdLoaded(slug: TacticalMapSlug): void {
  hdLoadedSet.add(slug);
  previewLoadedSet.add(slug);
}

export function isMapPreviewLoaded(slug: TacticalMapSlug): boolean {
  return previewLoadedSet.has(slug) || hdLoadedSet.has(slug);
}

export function isMapHdLoaded(slug: TacticalMapSlug): boolean {
  return hdLoadedSet.has(slug);
}

function prefetchImageUrl(url: string, onLoaded?: () => void): void {
  if (typeof Image === 'undefined' || prefetchedUrls.has(url)) return;
  prefetchedUrls.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    onLoaded?.();
  };
  img.onerror = () => {
    prefetchedUrls.delete(url);
  };
  img.src = url;
}

export function prefetchMapPreview(slug: TacticalMapSlug): void {
  if (isMapPreviewLoaded(slug)) return;
  const urls = getMapAssetUrls(slug);
  void detectAvifSupport().then((ok) => {
    prefetchImageUrl(ok ? urls.previewAvif : urls.previewWebp, () => {
      markMapPreviewLoaded(slug);
    });
  });
}

export function prefetchMapHd(slug: TacticalMapSlug): void {
  if (isMapHdLoaded(slug)) return;
  const urls = getMapAssetUrls(slug);
  void detectAvifSupport().then((ok) => {
    prefetchImageUrl(ok ? urls.hdAvif : urls.hdWebp, () => {
      markMapHdLoaded(slug);
    });
  });
}

/**
 * Quietly warms tiny preview maps (~30-50 KB each) when the main thread is idle,
 * skipping automatically on Save-Data / 2G connections.
 */
export function scheduleIdleMapPreheat(slugs: TacticalMapSlug[]): () => void {
  if (typeof window === 'undefined' || shouldSkipIdlePreheat()) {
    return () => {};
  }
  const targets = slugs.filter((s) => !isMapPreviewLoaded(s));
  if (targets.length === 0) return () => {};

  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  let cancelled = false;
  const run = () => {
    if (cancelled) return;
    for (const slug of targets) {
      prefetchMapPreview(slug);
    }
  };

  if (typeof win.requestIdleCallback === 'function') {
    const idleId = win.requestIdleCallback(run, { timeout: 2500 });
    return () => {
      cancelled = true;
      win.cancelIdleCallback?.(idleId);
    };
  }

  const timerId = window.setTimeout(run, 900);
  return () => {
    cancelled = true;
    window.clearTimeout(timerId);
  };
}
