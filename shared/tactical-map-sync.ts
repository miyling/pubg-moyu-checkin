import type {
  CompactMapMarkers,
  CompactMarkerGroup,
  CompactMarkersPayloadV2,
  TacticalMapSlug,
  TacticalMarker,
  TacticalMarkerType,
} from './tactical-maps';

export const TACTICAL_MAP_SLUGS: readonly TacticalMapSlug[] = [
  'erangel',
  'miramar',
  'taego',
  'vikendi',
  'deston',
  'rondo',
  'sanhok',
  'paramo',
  'karakin',
] as const;

const VALID_MARKER_TYPES = new Set<TacticalMarkerType>([
  'secret_room',
  'bear_cave',
  'lab',
  'tunnel',
  'vehicle_fixed',
  'vehicle_random',
  'boat',
  'glider',
]);

export const UPSTREAM_LOOTLIZARD_BASE =
  'https://raw.githubusercontent.com/molnard-labs/LootLizard/main/data';
export const UPSTREAM_ADZPM_VEHICLES_URL =
  'https://raw.githubusercontent.com/adzpm/pubg-map/main/web/src/data/vehicles.js';
export const UPSTREAM_PUBG_BUDDY_URL =
  'https://raw.githubusercontent.com/SUONSUN9527/pubg-buddy/main/src/shared/builtinMarkers.ts';

const LOOTLIZARD_SLUGS: readonly TacticalMapSlug[] = [
  'erangel',
  'miramar',
  'taego',
  'vikendi',
  'deston',
  'rondo',
  'paramo',
  'karakin',
];

const ADZPM_SOURCE_IMAGE_SIZE = 8192;

const PUBGBUDDY_MAP_TO_SLUG: Record<string, TacticalMapSlug> = {
  Baltic_Main: 'erangel',
  Desert_Main: 'miramar',
  Tiger_Main: 'taego',
  DihorOtok_Main: 'vikendi',
  Kiki_Main: 'deston',
  Neon_Main: 'rondo',
  Chimera_Main: 'paramo',
  Summerland_Main: 'karakin',
};

const SECRET_META_BY_SLUG: Partial<Record<TacticalMapSlug, [string, string]>> = {
  erangel: ['地下密室', '需拾取密室钥匙开启地下室木门'],
  miramar: ['沙漠密室', '需拾取密室钥匙开启，含高级装备与药品'],
  taego: ['泰戈密室', '需泰戈密室钥匙开启，含自救器/紧急呼救器等物资'],
  vikendi: ['安全密室', '需雪地安全密钥开启'],
  deston: ['安全密钥门', '需帝斯顿安全密钥卡开启'],
  rondo: ['荣都密室', '需荣都密室钥匙开启'],
  paramo: ['帕拉莫密室', '需帕拉莫密室钥匙开启'],
};

const TUNNEL_TIP_BY_SLUG: Partial<Record<TacticalMapSlug, string>> = {
  erangel: '防空洞 / 地下掩体出入口',
  miramar: '地下通道出入口',
  karakin: '地下掩体入口（需粘性炸弹或铁拳炸开障碍）',
};

const VEHICLE_NAME_ZH: Record<string, string> = {
  Uaz: 'UAZ 吉普',
  Dacia: '达契亚轿车',
  'Coupe RB': '双人跑车',
  Buggy: '蹦蹦',
  Motorbike: '摩托车',
  'Dirt Bike': '越野摩托',
  Pickup: '皮卡',
  Mirado: '肌肉跑车 Mirado',
  MiniBus: '大巴',
  ATV: '全地形车 ATV',
  Zima: '雪地吉普 Zima',
  Snowmobile: '雪地摩托',
  Porter: '泰戈小货车',
  'Pony Coupe': '泰戈跑车',
  'Pillar Car': '安保警车',
  'Food Truck': '餐车',
  Blanc: '荣都 SUV Blanc',
  'Pico Bus': '电动巴士',
  Rony: '雨林皮卡 Rony',
  Scooter: '小绵羊',
  Tukshai: '三轮蹦蹦',
  'Boat PG117': '快艇 PG117',
  Aquarail: '水上摩托',
  Airboat: '气垫船',
  Motorglider: '动力滑翔机',
};

const GROUP_LABEL_ZH: Record<string, string> = {
  Road: '公路随机刷车',
  'Road Plus': '主干道高概率刷车',
  Offroad: '野外随机刷车',
  Start: '起步点随机刷车',
  'Hacienda Gold Mirado': '豪宅黄金跑车',
  Farm: '农场必刷跑车',
  'Police Stations': '警局刷车点',
  'Food Truck': '餐车刷点',
  'Rich Houses': '富人区刷车',
  'Poor Houses': '民房区刷车',
  Sports: '固定越野摩托点',
  'D Garage': '车库刷车点',
  Picobus: '电动巴士刷点',
  'Only Bike For Cave Only': '洞穴必刷摩托',
  'Esports 1': '固定刷车点',
  'Esports 2': '固定刷车点',
  'Esports A': '固定刷车点',
  'Esports B': '固定刷车点',
  Esports: '固定刷车点',
  'Esports Water': '固定刷船点',
  'Esports Boat': '固定刷船点',
  Water: '海域随机刷船',
  'Water Sea': '海域随机刷船',
  Ocean: '海域随机刷船',
  'Water A': '海域随机刷船',
  'Water B': '海域随机刷船',
  'Water C': '海域随机刷船',
  'Water Cave': '洞穴水道刷船',
  River: '河道气垫船刷点',
  Dam: '大坝气垫船刷点',
  'W Garage': '水上车库气垫船',
  'Esports Motorglider': '固定滑翔机点',
  Motorglider: '滑翔机刷新点',
};

function createEmptyMapRecord(): Record<TacticalMapSlug, TacticalMarker[]> {
  return {
    erangel: [],
    miramar: [],
    taego: [],
    vikendi: [],
    deston: [],
    rondo: [],
    sanhok: [],
    paramo: [],
    karakin: [],
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normalizeMarkerType(raw: string): TacticalMarkerType | null {
  const cleaned = String(raw || '').trim();
  // Backward compatibility for legacy v1 marker type
  if (cleaned === 'vehicle') return 'vehicle_fixed';
  return VALID_MARKER_TYPES.has(cleaned as TacticalMarkerType)
    ? (cleaned as TacticalMarkerType)
    : null;
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1'
  ) {
    return true;
  }
  if (host.includes(':')) return true;
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validate optional custom markers JSON URL (strict HTTPS, blocks SSRF targets & embedded credentials).
 */
export function validateCustomMarkersUrl(
  raw: string | null | undefined
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { ok: true, url: '' };
  if (trimmed.length > 500) {
    return { ok: false, error: '自定义数据源地址过长（最多 500 字符）' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: '自定义数据源 URL 格式无效' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: '自定义数据源仅支持 HTTPS 链接' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: '自定义数据源链接不允许包含账号密码' };
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    return { ok: false, error: '自定义数据源不允许指向内网或本机地址' };
  }
  return { ok: true, url: parsed.toString() };
}

export function parseLootLizardMapJson(slug: TacticalMapSlug, raw: unknown): TacticalMarker[] {
  if (!raw || typeof raw !== 'object') return [];
  const points = (raw as { points?: unknown }).points;
  if (!Array.isArray(points)) return [];

  const result: TacticalMarker[] = [];
  const counters: Partial<Record<TacticalMarkerType, number>> = {};

  for (const item of points) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const x = Number(p.x);
    const y = Number(p.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      continue;
    }
    const rawKind = String(p.kind ?? 'secret_room').trim();
    let type: TacticalMarkerType | null = null;
    let labelPrefix = '';
    let tip = '';

    if (rawKind === 'secret_room' || rawKind === 'security_room') {
      type = 'secret_room';
      [labelPrefix, tip] = SECRET_META_BY_SLUG[slug] ?? ['密室', '需密室钥匙开启'];
    } else if (rawKind === 'bear_cave') {
      type = 'bear_cave';
      labelPrefix = '极地熊洞';
      tip = '内含空投箱物资，进洞前注意清理熊群或用载具冲撞木障';
    } else if (rawKind === 'tunnel_entrance') {
      type = 'tunnel';
      labelPrefix = '地下掩体入口';
      tip = TUNNEL_TIP_BY_SLUG[slug] ?? '地下通道出入口';
    }
    if (!type) continue;

    const nextIdx = (counters[type] ?? 0) + 1;
    counters[type] = nextIdx;
    result.push({
      id: `${slug}-${type}-${pad2(nextIdx)}`,
      type,
      x: round4(x),
      y: round4(y),
      label: `${labelPrefix} #${pad2(nextIdx)}`,
      tip,
    });
  }

  return result;
}

/**
 * Parse Vikendi Lab markers from MIT-licensed SUONSUN9527/pubg-buddy builtinMarkers.ts.
 * (Vehicles, boats, and gliders are sourced from adzpm/pubg-map's game-file spawn tables.)
 */
export function parsePubgBuddyLabMarkersTs(
  sourceText: string
): Record<TacticalMapSlug, TacticalMarker[]> {
  const bySlug = createEmptyMapRecord();
  const re = /\.\.\.pts\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*,\s*(\[\[[\s\S]*?\]\])/g;

  for (const match of sourceText.matchAll(re)) {
    const mapId = match[1];
    const mtype = match[2];
    const coordsRaw = match[3];
    const slug = PUBGBUDDY_MAP_TO_SLUG[mapId];
    if (!slug || mtype !== 'lab') continue;

    let coords: unknown;
    try {
      coords = JSON.parse(coordsRaw);
    } catch {
      continue;
    }
    if (!Array.isArray(coords)) continue;

    let idx = bySlug[slug].length;
    for (const pair of coords) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const x = Number(pair[0]);
      const y = Number(pair[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        continue;
      }
      idx++;
      bySlug[slug].push({
        id: `${slug}-lab-${pad2(idx)}`,
        type: 'lab',
        x: round4(x),
        y: round4(y),
        label: `极地实验室 #${pad2(idx)}`,
        tip: '极地实验室高价值补给舱区域（部分门需撬棍或破门）',
      });
    }
  }

  return bySlug;
}

interface RawAdzpmVehicleGroup {
  name?: string;
  kind?: string;
  fixed?: boolean;
  chance?: number;
  count?: number | number[];
  spots?: number;
  vehicles?: string[];
}

interface RawAdzpmMapVehicles {
  groups?: RawAdzpmVehicleGroup[];
  spots?: Array<[number, number, number]>;
}

/**
 * Zero-eval parser for MIT-licensed adzpm/pubg-map web/src/data/vehicles.js.
 * Works safely in Cloudflare Workers (where eval / new Function is prohibited) and Node.js.
 */
export function parseAdzpmVehiclesJs(sourceText: string): Record<TacticalMapSlug, TacticalMarker[]> {
  const bySlug = createEmptyMapRecord();

  // Strip block and line comments, then isolate the exported VEHICLES object literal
  const noComments = sourceText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');

  const match = /export\s+const\s+VEHICLES\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(noComments);
  if (!match) {
    throw new Error('adzpm/pubg-map vehicles.js 格式变更：未找到 VEHICLES 导出对象');
  }

  // Convert deterministic JS object literal syntax to strict JSON
  const jsonText = match[1]
    .replace(/'((?:\\.|[^'\\])*)'/g, (_full, inner: string) =>
      JSON.stringify(inner.replace(/\\'/g, "'"))
    )
    .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":')
    .replace(/,(\s*[}\]])/g, '$1');

  let parsed: Record<string, RawAdzpmMapVehicles>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, RawAdzpmMapVehicles>;
  } catch (err) {
    throw new Error(
      `解析 adzpm/pubg-map vehicles.js 失败: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  for (const slug of TACTICAL_MAP_SLUGS) {
    const mapEntry = parsed[slug];
    if (!mapEntry || !Array.isArray(mapEntry.groups) || !Array.isArray(mapEntry.spots)) continue;

    const counters: Partial<Record<TacticalMarkerType, number>> = {};

    const resolvedGroups = mapEntry.groups.map((grp) => {
      const kind = String(grp.kind ?? 'land').toLowerCase();
      const rawChance = Number(grp.chance ?? 0);
      const isGuaranteed = Boolean(grp.fixed) || rawChance >= 100;
      const chancePct = isGuaranteed
        ? 100
        : Math.max(1, Math.min(99, Math.round(Number.isFinite(rawChance) ? rawChance : 1)));

      let type: TacticalMarkerType;
      if (kind === 'water') {
        type = 'boat';
      } else if (kind === 'air') {
        type = 'glider';
      } else {
        type = isGuaranteed ? 'vehicle_fixed' : 'vehicle_random';
      }

      const rawName = String(grp.name ?? '').trim();
      const labelPrefix =
        GROUP_LABEL_ZH[rawName] ??
        (type === 'vehicle_fixed'
          ? '固定刷车点'
          : type === 'vehicle_random'
            ? '随机刷车点'
            : type === 'boat'
              ? isGuaranteed
                ? '固定刷船点'
                : '随机刷船点'
              : isGuaranteed
                ? '固定滑翔机点'
                : '滑翔机刷新点');

      const zhVehicles = Array.isArray(grp.vehicles)
        ? grp.vehicles.map((v) => VEHICLE_NAME_ZH[v] ?? v).filter(Boolean)
        : [];
      const vehSummary = zhVehicles.length > 0 ? ` · 可刷：${zhVehicles.join(' / ')}` : '';
      const probSummary = isGuaranteed
        ? '100% 固定必刷'
        : `约 ${chancePct}% 概率刷新`;

      return {
        type,
        labelPrefix,
        chance: chancePct,
        tip: `${probSummary}${vehSummary}`,
      };
    });

    for (const spot of mapEntry.spots) {
      if (!Array.isArray(spot) || spot.length < 3) continue;
      const rawX = Number(spot[0]);
      const rawY = Number(spot[1]);
      const groupIdx = Number(spot[2]);
      const grp = resolvedGroups[groupIdx];
      if (!grp || !Number.isFinite(rawX) || !Number.isFinite(rawY)) continue;

      const x = round4(rawX / ADZPM_SOURCE_IMAGE_SIZE);
      const y = round4(rawY / ADZPM_SOURCE_IMAGE_SIZE);
      if (x < 0 || x > 1 || y < 0 || y > 1) continue;

      const idx = (counters[grp.type] ?? 0) + 1;
      counters[grp.type] = idx;
      bySlug[slug].push({
        id: `${slug}-${grp.type}-${pad2(idx)}`,
        type: grp.type,
        x,
        y,
        label: `${grp.labelPrefix} #${pad2(idx)}`,
        tip: grp.tip,
        chance: grp.chance,
      });
    }
  }

  return bySlug;
}

export function mergeUpstreamMarkers(
  ...sources: Array<Partial<Record<TacticalMapSlug, TacticalMarker[]>>>
): Record<TacticalMapSlug, TacticalMarker[]> {
  const merged = createEmptyMapRecord();
  for (const slug of TACTICAL_MAP_SLUGS) {
    const combined: TacticalMarker[] = [];
    const seenIds = new Set<string>();
    for (const src of sources) {
      for (const item of src[slug] ?? []) {
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        combined.push(item);
      }
    }
    merged[slug] = combined;
  }
  return merged;
}

function stripNumberSuffix(label: string): string {
  return label.replace(/\s*#\d+$/, '').trim() || label;
}

/**
 * Pack expanded marker lists into a compact grouped format (~68 KB for 3,200+ markers),
 * staying well within Cloudflare D1's 1 MB column limit and keeping JS bundles tiny.
 */
export function packMarkersToCompact(
  markers: Record<TacticalMapSlug, TacticalMarker[]>
): CompactMarkersPayloadV2 {
  const maps = {} as Record<TacticalMapSlug, CompactMapMarkers>;

  for (const slug of TACTICAL_MAP_SLUGS) {
    const groups: CompactMarkerGroup[] = [];
    const groupKeyToIdx = new Map<string, number>();
    const spots: Array<[number, number, number]> = [];

    for (const m of markers[slug] ?? []) {
      const labelPrefix = stripNumberSuffix(m.label);
      const key = `${m.type}|${labelPrefix}|${m.tip ?? ''}|${m.chance ?? ''}`;
      let idx = groupKeyToIdx.get(key);
      if (idx === undefined) {
        idx = groups.length;
        groupKeyToIdx.set(key, idx);
        groups.push({
          type: m.type,
          labelPrefix,
          ...(m.tip ? { tip: m.tip } : {}),
          ...(m.chance !== undefined ? { chance: m.chance } : {}),
        });
      }
      spots.push([round4(m.x), round4(m.y), idx]);
    }

    maps[slug] = { groups, spots };
  }

  return { schemaVersion: 2, maps };
}

/**
 * Expand a CompactMarkersPayloadV2 back into full TacticalMarker lists per map.
 */
export function unpackCompactMarkers(
  payload: CompactMarkersPayloadV2
): Record<TacticalMapSlug, TacticalMarker[]> {
  const out = createEmptyMapRecord();
  for (const slug of TACTICAL_MAP_SLUGS) {
    const entry = payload.maps?.[slug];
    if (!entry || !Array.isArray(entry.groups) || !Array.isArray(entry.spots)) continue;
    const counters: Partial<Record<TacticalMarkerType, number>> = {};

    for (const spot of entry.spots) {
      if (!Array.isArray(spot) || spot.length < 3) continue;
      const [x, y, gIdx] = spot;
      const grp = entry.groups[gIdx];
      if (!grp) continue;
      const normType = normalizeMarkerType(grp.type);
      if (!normType) continue;
      const nx = Number(x);
      const ny = Number(y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || nx < 0 || nx > 1 || ny < 0 || ny > 1) {
        continue;
      }
      const nextIdx = (counters[normType] ?? 0) + 1;
      counters[normType] = nextIdx;
      out[slug].push({
        id: `${slug}-${normType}-${pad2(nextIdx)}`,
        type: normType,
        x: round4(nx),
        y: round4(ny),
        label: `${grp.labelPrefix} #${pad2(nextIdx)}`,
        ...(grp.tip ? { tip: grp.tip } : {}),
        ...(grp.chance !== undefined ? { chance: grp.chance } : {}),
      });
    }
  }
  return out;
}

export function validateMarkersDataset(
  raw: unknown,
  options?: { minTotal?: number }
):
  | {
      ok: true;
      markers: Record<TacticalMapSlug, TacticalMarker[]>;
      totalCount: number;
      mapCounts: Record<TacticalMapSlug, number>;
    }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '点位数据格式无效：根节点必须是对象' };
  }

  // Support compact v2 format directly
  if (
    (raw as Record<string, unknown>).schemaVersion === 2 &&
    typeof (raw as Record<string, unknown>).maps === 'object' &&
    (raw as Record<string, unknown>).maps !== null
  ) {
    const unpacked = unpackCompactMarkers(raw as CompactMarkersPayloadV2);
    return validateMarkersDataset(unpacked, options);
  }

  const candidate =
    'markers' in (raw as Record<string, unknown>) &&
    typeof (raw as Record<string, unknown>).markers === 'object' &&
    (raw as Record<string, unknown>).markers !== null &&
    !Array.isArray((raw as Record<string, unknown>).markers)
      ? ((raw as Record<string, unknown>).markers as Record<string, unknown>)
      : (raw as Record<string, unknown>);

  const normalized = createEmptyMapRecord();
  const mapCounts = Object.fromEntries(TACTICAL_MAP_SLUGS.map((s) => [s, 0])) as Record<
    TacticalMapSlug,
    number
  >;
  let totalCount = 0;

  for (const slug of TACTICAL_MAP_SLUGS) {
    const rawList = candidate[slug];
    if (rawList === undefined) continue;
    if (!Array.isArray(rawList)) {
      return { ok: false, error: `地图 ${slug} 的点位列表必须是数组` };
    }
    const seen = new Set<string>();
    const cleanList: TacticalMarker[] = [];

    for (let i = 0; i < rawList.length; i++) {
      const entry = rawList[i];
      if (!entry || typeof entry !== 'object') {
        return { ok: false, error: `地图 ${slug} 第 ${i + 1} 个点位格式无效` };
      }
      const m = entry as Record<string, unknown>;
      const type = normalizeMarkerType(String(m.type ?? ''));
      if (!type) {
        return { ok: false, error: `地图 ${slug} 包含不支持的点位类型「${String(m.type ?? '')}」` };
      }
      const x = Number(m.x);
      const y = Number(m.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
        return { ok: false, error: `地图 ${slug} 点位坐标越界（须在 0..1 之间）` };
      }
      const label = String(m.label ?? '').trim().slice(0, 80);
      if (!label) {
        return { ok: false, error: `地图 ${slug} 第 ${i + 1} 个点位缺少名称 label` };
      }
      const id = String(m.id ?? `${slug}-${type}-${pad2(i + 1)}`).trim().slice(0, 80);
      if (!id || seen.has(id)) {
        return { ok: false, error: `地图 ${slug} 存在重复或空的点位 ID「${id}」` };
      }
      seen.add(id);
      const tip = typeof m.tip === 'string' && m.tip.trim() ? m.tip.trim().slice(0, 200) : undefined;
      const rawChance = m.chance !== undefined ? Number(m.chance) : undefined;
      const chance =
        rawChance !== undefined && Number.isFinite(rawChance) && rawChance > 0 && rawChance <= 100
          ? Math.round(rawChance)
          : undefined;

      cleanList.push({
        id,
        type,
        x: round4(x),
        y: round4(y),
        label,
        ...(tip ? { tip } : {}),
        ...(chance !== undefined ? { chance } : {}),
      });
    }

    normalized[slug] = cleanList;
    mapCounts[slug] = cleanList.length;
    totalCount += cleanList.length;
  }

  const minTotal = options?.minTotal ?? 1;
  if (totalCount < minTotal) {
    return {
      ok: false,
      error: `有效点位总数过少（仅 ${totalCount} 个，最低要求 ${minTotal} 个），已中止覆盖以防破坏现有数据`,
    };
  }

  return { ok: true, markers: normalized, totalCount, mapCounts };
}

/**
 * Deterministic 64-bit FNV-1a content fingerprint over canonical compact markers JSON.
 */
export function computeMarkersContentHash(markers: Record<TacticalMapSlug, TacticalMarker[]>): string {
  const compact = packMarkersToCompact(markers);
  const str = JSON.stringify(compact);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function countMarkers(markers: Record<TacticalMapSlug, TacticalMarker[]>): number {
  let total = 0;
  for (const slug of TACTICAL_MAP_SLUGS) {
    total += (markers[slug] ?? []).length;
  }
  return total;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      headers: {
        'User-Agent': 'pubg-moyu-checkin-marker-sync/1.3',
        Accept: 'application/json, text/plain, */*',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export interface FetchedMarkersDataset {
  markers: Record<TacticalMapSlug, TacticalMarker[]>;
  totalCount: number;
  mapCounts: Record<TacticalMapSlug, number>;
  sourceMode: 'upstream' | 'custom_url';
  sourceSummary: string;
  contentHash: string;
}

export async function fetchAndBuildMarkersDataset(options?: {
  customUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<FetchedMarkersDataset> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const customUrl = String(options?.customUrl ?? '').trim();

  if (customUrl) {
    const check = validateCustomMarkersUrl(customUrl);
    if (!check.ok) {
      throw new Error(check.error);
    }
    const res = await fetchWithTimeout(fetchImpl, check.url, timeoutMs);
    if (!res.ok) {
      throw new Error(`自定义点位源请求失败 (HTTP ${res.status})`);
    }
    const json = (await res.json()) as unknown;
    const validated = validateMarkersDataset(json, { minTotal: 1 });
    if (!validated.ok) {
      throw new Error(validated.error);
    }
    const host = new URL(check.url).hostname;
    return {
      markers: validated.markers,
      totalCount: validated.totalCount,
      mapCounts: validated.mapCounts,
      sourceMode: 'custom_url',
      sourceSummary: `自定义源 (${host})`,
      contentHash: computeMarkersContentHash(validated.markers),
    };
  }

  // Fetch MIT community upstream sources concurrently:
  // 1) LootLizard: curated secret rooms, security rooms, bear caves & bunker entrances
  // 2) adzpm/pubg-map: game-file fixed/random vehicle, boat & glider spawns with probabilities
  // 3) pubg-buddy: Vikendi polar labs
  const [llResults, adzpmVehicles, buddyLabs] = await Promise.all([
    Promise.all(
      LOOTLIZARD_SLUGS.map(async (slug) => {
        const res = await fetchWithTimeout(
          fetchImpl,
          `${UPSTREAM_LOOTLIZARD_BASE}/${slug}.json`,
          timeoutMs
        );
        if (!res.ok) {
          throw new Error(`拉取 LootLizard ${slug}.json 失败 (HTTP ${res.status})`);
        }
        const json = (await res.json()) as unknown;
        return [slug, parseLootLizardMapJson(slug, json)] as const;
      })
    ),
    fetchWithTimeout(fetchImpl, UPSTREAM_ADZPM_VEHICLES_URL, timeoutMs).then(async (res) => {
      if (!res.ok) {
        throw new Error(`拉取 adzpm/pubg-map vehicles.js 失败 (HTTP ${res.status})`);
      }
      return parseAdzpmVehiclesJs(await res.text());
    }),
    fetchWithTimeout(fetchImpl, UPSTREAM_PUBG_BUDDY_URL, timeoutMs)
      .then(async (res) => (res.ok ? parsePubgBuddyLabMarkersTs(await res.text()) : createEmptyMapRecord()))
      .catch(() => createEmptyMapRecord()),
  ]);

  const lootLizardBySlug: Partial<Record<TacticalMapSlug, TacticalMarker[]>> = {};
  for (const [slug, pts] of llResults) {
    lootLizardBySlug[slug] = pts;
  }

  const merged = mergeUpstreamMarkers(lootLizardBySlug, buddyLabs, adzpmVehicles);
  const validated = validateMarkersDataset(merged, { minTotal: 500 });
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  return {
    markers: validated.markers,
    totalCount: validated.totalCount,
    mapCounts: validated.mapCounts,
    sourceMode: 'upstream',
    sourceSummary: 'MIT 社区源（adzpm/pubg-map + LootLizard + pubg-buddy）',
    contentHash: computeMarkersContentHash(validated.markers),
  };
}
