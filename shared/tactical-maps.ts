export type TacticalMapSlug =
  | 'erangel'
  | 'miramar'
  | 'taego'
  | 'vikendi'
  | 'deston'
  | 'rondo'
  | 'sanhok'
  | 'paramo'
  | 'karakin';

export type TacticalMarkerType =
  | 'secret_room'
  | 'bear_cave'
  | 'lab'
  | 'tunnel'
  | 'vehicle_fixed'
  | 'vehicle_random'
  | 'boat'
  | 'glider';

export interface TacticalMarker {
  id: string;
  type: TacticalMarkerType;
  /** Normalized 0..1 from left to right */
  x: number;
  /** Normalized 0..1 from top to bottom */
  y: number;
  label: string;
  tip?: string;
  /** Estimated spawn probability (1..100) for vehicle / boat / glider spawns */
  chance?: number;
}

export interface CompactMarkerGroup {
  type: TacticalMarkerType;
  labelPrefix: string;
  tip?: string;
  chance?: number;
}

export interface CompactMapMarkers {
  groups: CompactMarkerGroup[];
  /** [x, y, groupIndex] where x and y are normalized 0..1 */
  spots: Array<[number, number, number]>;
}

export interface CompactMarkersPayloadV2 {
  schemaVersion: 2;
  maps: Record<TacticalMapSlug, CompactMapMarkers>;
}

export interface TacticalMapMeta {
  slug: TacticalMapSlug;
  /** Canonical PUBG API mapName (used to match Clan Analytics mapStats) */
  mapId: string;
  name: string;
  englishName: string;
  sizeMeters: number;
  /** Number of 1km x 1km official grid cells along each axis */
  gridCount: number;
  /** Canonical 2048px WebP base map path (universal fallback) */
  imageUrl: string;
  /** 2048px AVIF base map path (~45% smaller than WebP) */
  avifUrl: string;
  /** 640px fast-loading WebP preview map path */
  previewImageUrl: string;
  /** 640px fast-loading AVIF preview map path */
  previewAvifUrl: string;
  tagline: string;
  secretLabel?: string;
  secretTip?: string;
}

/** Bump when base map images are regenerated to cleanly bust long-term browser caches */
export const TACTICAL_MAP_ASSET_VERSION = '20261223';

export function withMapAssetVersion(assetPath: string): string {
  const sep = assetPath.includes('?') ? '&' : '?';
  return `${assetPath}${sep}v=${TACTICAL_MAP_ASSET_VERSION}`;
}

export interface MarkerTypeMeta {
  type: TacticalMarkerType;
  label: string;
  shortLabel: string;
  description: string;
  defaultEnabled: boolean;
  colorHex: string;
  ringHex: string;
}

export const MARKER_TYPE_META: Record<TacticalMarkerType, MarkerTypeMeta> = {
  secret_room: {
    type: 'secret_room',
    label: '密室 / 安全门',
    shortLabel: '密室',
    description: '需对应钥匙或安全密钥卡开启的高级物资点',
    defaultEnabled: true,
    colorHex: '#f59e0b',
    ringHex: '#fef3c7',
  },
  bear_cave: {
    type: 'bear_cave',
    label: '极地熊洞',
    shortLabel: '熊洞',
    description: '维寒迪专属空投物资洞穴（洞口有熊守卫，注意清怪）',
    defaultEnabled: true,
    colorHex: '#f97316',
    ringHex: '#ffedd5',
  },
  lab: {
    type: 'lab',
    label: '极地实验室',
    shortLabel: '实验室',
    description: '维寒迪撬棍/破门补给舱与高价值装备区',
    defaultEnabled: true,
    colorHex: '#a855f7',
    ringHex: '#f3e8ff',
  },
  tunnel: {
    type: 'tunnel',
    label: '地下通道 / 掩体',
    shortLabel: '地道',
    description: '地下防空洞、炸药破口或掩体出入口',
    defaultEnabled: true,
    colorHex: '#ec4899',
    ringHex: '#fce7f3',
  },
  vehicle_fixed: {
    type: 'vehicle_fixed',
    label: '固定刷车点 (100%)',
    shortLabel: '固定刷车',
    description: '100% 必刷载具点位（竞技/车库/特殊必刷点），抢车转点首选',
    defaultEnabled: true,
    colorHex: '#10b981',
    ringHex: '#d1fae5',
  },
  vehicle_random: {
    type: 'vehicle_random',
    label: '随机刷车点',
    shortLabel: '随机刷车',
    description: '公路与野外概率刷新点，点击具体点位可查看刷新概率与车型',
    defaultEnabled: true,
    colorHex: '#84cc16',
    ringHex: '#ecfccb',
  },
  boat: {
    type: 'boat',
    label: '刷船点',
    shortLabel: '刷船',
    description: '快艇、水上摩托与气垫船刷新点（含固定与随机点）',
    defaultEnabled: true,
    colorHex: '#06b6d4',
    ringHex: '#cffafe',
  },
  glider: {
    type: 'glider',
    label: '滑翔机刷新点',
    shortLabel: '滑翔机',
    description: '动力滑翔机刷点（含 100% 竞技必刷点与 20% 常规刷点）',
    defaultEnabled: false,
    colorHex: '#38bdf8',
    ringHex: '#e0f2fe',
  },
};

export const MARKER_TYPE_ORDER: readonly TacticalMarkerType[] = [
  'secret_room',
  'bear_cave',
  'lab',
  'tunnel',
  'vehicle_fixed',
  'vehicle_random',
  'boat',
  'glider',
];

export const TACTICAL_MAPS: readonly TacticalMapMeta[] = [
  {
    slug: 'erangel',
    mapId: 'Baltic_Main',
    name: '艾伦格',
    englishName: 'Erangel',
    sizeMeters: 8000,
    gridCount: 8,
    imageUrl: '/maps/erangel.webp',
    avifUrl: '/maps/erangel.avif',
    previewImageUrl: '/maps/erangel.preview.webp',
    previewAvifUrl: '/maps/erangel.preview.avif',
    tagline: '8×8 km 经典海岛 · 地下密室 / 固定与随机刷车 / 刷船 / 滑翔机',
    secretLabel: '地下密室',
    secretTip: '需拾取艾伦格密室钥匙开启木门进入地下室',
  },
  {
    slug: 'miramar',
    mapId: 'Desert_Main',
    name: '米拉玛',
    englishName: 'Miramar',
    sizeMeters: 8000,
    gridCount: 8,
    imageUrl: '/maps/miramar.webp',
    avifUrl: '/maps/miramar.avif',
    previewImageUrl: '/maps/miramar.preview.webp',
    previewAvifUrl: '/maps/miramar.preview.avif',
    tagline: '8×8 km 沙漠 · 密室 / 固定与随机刷车 / 黄金跑车 / 刷船 / 滑翔机',
    secretLabel: '沙漠密室',
    secretTip: '需拾取密室钥匙开启，适合中前期补充三级套与药品',
  },
  {
    slug: 'taego',
    mapId: 'Tiger_Main',
    name: '泰戈',
    englishName: 'Taego',
    sizeMeters: 8000,
    gridCount: 8,
    imageUrl: '/maps/taego.webp',
    avifUrl: '/maps/taego.avif',
    previewImageUrl: '/maps/taego.preview.webp',
    previewAvifUrl: '/maps/taego.preview.avif',
    tagline: '8×8 km 泰戈 · 钥匙密室 / 固定与随机刷车 / 刷船 / 滑翔机',
    secretLabel: '泰戈密室',
    secretTip: '需泰戈密室钥匙开门，内含自救器、紧急呼救器与高级枪械',
  },
  {
    slug: 'vikendi',
    mapId: 'DihorOtok_Main',
    name: '维寒迪',
    englishName: 'Vikendi',
    sizeMeters: 8000,
    gridCount: 8,
    imageUrl: '/maps/vikendi.webp',
    avifUrl: '/maps/vikendi.avif',
    previewImageUrl: '/maps/vikendi.preview.webp',
    previewAvifUrl: '/maps/vikendi.preview.avif',
    tagline: '8×8 km 雪地 · 安全密室 / 熊洞 / 实验室 / 固定与随机刷车 / 刷船',
    secretLabel: '安全密室',
    secretTip: '需雪地安全密钥开启；熊洞可用手雷或载具冲破木障进入',
  },
  {
    slug: 'deston',
    mapId: 'Kiki_Main',
    name: '帝斯顿',
    englishName: 'Deston',
    sizeMeters: 8000,
    gridCount: 8,
    imageUrl: '/maps/deston.webp',
    avifUrl: '/maps/deston.avif',
    previewImageUrl: '/maps/deston.preview.webp',
    previewAvifUrl: '/maps/deston.preview.avif',
    tagline: '8×8 km 帝斯顿 · 安全密钥门 / 固定与随机刷车 / 气垫船 / 滑翔机',
    secretLabel: '安全密钥门',
    secretTip: '需帝斯顿安全密钥卡开启，高楼区域可配合升降器快速撤离',
  },
  {
    slug: 'rondo',
    mapId: 'Neon_Main',
    name: '荣都',
    englishName: 'Rondo',
    sizeMeters: 8000,
    gridCount: 8,
    imageUrl: '/maps/rondo.webp',
    avifUrl: '/maps/rondo.avif',
    previewImageUrl: '/maps/rondo.preview.webp',
    previewAvifUrl: '/maps/rondo.preview.avif',
    tagline: '8×8 km 荣都 · 密室 / 固定与随机刷车 / 电动巴士 / 刷船 / 滑翔机',
    secretLabel: '荣都密室',
    secretTip: '需密室钥匙开启，注意部分高价值点位可能存在守卫',
  },
  {
    slug: 'sanhok',
    mapId: 'Savage_Main',
    name: '萨诺',
    englishName: 'Sanhok',
    sizeMeters: 4000,
    gridCount: 4,
    imageUrl: '/maps/sanhok.webp',
    avifUrl: '/maps/sanhok.avif',
    previewImageUrl: '/maps/sanhok.preview.webp',
    previewAvifUrl: '/maps/sanhok.preview.avif',
    tagline: '4×4 km 雨林 · 洞穴固定摩托 / 随机刷车 / 刷船 / 战术测距',
  },
  {
    slug: 'paramo',
    mapId: 'Chimera_Main',
    name: '帕拉莫',
    englishName: 'Paramo',
    sizeMeters: 3000,
    gridCount: 3,
    imageUrl: '/maps/paramo.webp',
    avifUrl: '/maps/paramo.avif',
    previewImageUrl: '/maps/paramo.preview.webp',
    previewAvifUrl: '/maps/paramo.preview.avif',
    tagline: '3×3 km 火山高地 · 钥匙密室 / 山地摩托随机刷点',
    secretLabel: '密室',
    secretTip: '需帕拉莫密室钥匙开启，必出高级补给与应急救援套件',
  },
  {
    slug: 'karakin',
    mapId: 'Summerland_Main',
    name: '卡拉金',
    englishName: 'Karakin',
    sizeMeters: 2000,
    gridCount: 2,
    imageUrl: '/maps/karakin.webp',
    avifUrl: '/maps/karakin.avif',
    previewImageUrl: '/maps/karakin.preview.webp',
    previewAvifUrl: '/maps/karakin.preview.avif',
    tagline: '2×2 km 荒漠小岛 · 地下掩体入口与战术测距',
  },
];

export const TACTICAL_MAP_BY_SLUG: Record<TacticalMapSlug, TacticalMapMeta> = Object.fromEntries(
  TACTICAL_MAPS.map((m) => [m.slug, m])
) as Record<TacticalMapSlug, TacticalMapMeta>;

export function findTacticalMapByMapId(mapId: string): TacticalMapMeta | undefined {
  const normalized = mapId === 'Erangel_Main' ? 'Baltic_Main' : mapId;
  return TACTICAL_MAPS.find((m) => m.mapId === normalized);
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

/**
 * Compute straight-line in-game distance in meters between two normalized [0..1] map coordinates.
 */
export function computeMapDistanceMeters(
  a: NormalizedPoint,
  b: NormalizedPoint,
  sizeMeters: number
): number {
  const dx = (b.x - a.x) * sizeMeters;
  const dy = (b.y - a.y) * sizeMeters;
  return Math.round(Math.hypot(dx, dy));
}

export const MORTAR_MIN_METERS = 121;
export const MORTAR_MAX_METERS = 700;

export function evaluateMortarRange(meters: number): {
  inRange: boolean;
  status: 'too_close' | 'in_range' | 'out_of_range';
  label: string;
} {
  if (meters < MORTAR_MIN_METERS) {
    return {
      inRange: false,
      status: 'too_close',
      label: `低于迫击炮最小射程 (${MORTAR_MIN_METERS}m)`,
    };
  }
  if (meters <= MORTAR_MAX_METERS) {
    return {
      inRange: true,
      status: 'in_range',
      label: `迫击炮可直击 (${MORTAR_MIN_METERS}–${MORTAR_MAX_METERS}m)`,
    };
  }
  return {
    inRange: false,
    status: 'out_of_range',
    label: `超出迫击炮最大射程 (${MORTAR_MAX_METERS}m)`,
  };
}

/**
 * Estimate travel durations in seconds for unarmed sprint (~6.3 m/s) and road vehicle (~25 m/s ≈ 90 km/h).
 */
export function estimateTravelSeconds(meters: number): {
  sprintSec: number;
  vehicleSec: number;
} {
  const clean = Math.max(0, meters);
  return {
    sprintSec: Math.round(clean / 6.3),
    vehicleSec: Math.round(clean / 25),
  };
}

/**
 * Format a normalized [0..1] coordinate into PUBG's 1km grid coordinate (e.g. "E4").
 */
export function formatGridCoord(x: number, y: number, gridCount: number): string {
  const clampedX = Math.max(0, Math.min(0.999999, x));
  const clampedY = Math.max(0, Math.min(0.999999, y));
  const colIdx = Math.floor(clampedX * gridCount);
  const rowIdx = Math.floor(clampedY * gridCount);
  const colChar = String.fromCharCode(65 + colIdx);
  return `${colChar}${rowIdx + 1}`;
}

export function formatMeters(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km (${meters}m)`;
  }
  return `${meters} m`;
}

export function formatTravelTime(seconds: number): string {
  if (seconds < 60) return `${seconds}秒`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0 ? `${m}分` : `${m}分${s}秒`;
}
