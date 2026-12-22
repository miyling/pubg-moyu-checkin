#!/usr/bin/env node
/**
 * Sync built-in PUBG tactical map markers and/or official 2048px WebP base maps.
 *
 * Usage:
 *   node scripts/sync-tactical-maps.mjs --markers
 *   node scripts/sync-tactical-maps.mjs --markers --images
 *   node scripts/sync-tactical-maps.mjs --markers --dry-run
 *   node scripts/sync-tactical-maps.mjs --markers --images --summary-file=/tmp/summary.md
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TACTICAL_MAP_MARKERS } from '../shared/tactical-map-markers.ts';
import {
  computeMarkersContentHash,
  countMarkers,
  fetchAndBuildMarkersDataset,
  packMarkersToCompact,
  TACTICAL_MAP_SLUGS,
} from '../shared/tactical-map-sync.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const MARKERS_TS_PATH = path.join(ROOT_DIR, 'shared', 'tactical-map-markers.ts');
const MAPS_DIR = path.join(ROOT_DIR, 'public', 'maps');
const MANIFEST_PATH = path.join(MAPS_DIR, 'manifest.json');

const OFFICIAL_MAPS_API = 'https://api.github.com/repos/pubg/api-assets/contents/Assets/Maps';
const OFFICIAL_MAPS_MEDIA_BASE =
  'https://media.githubusercontent.com/media/pubg/api-assets/master/Assets/Maps/';

const OFFICIAL_MAP_FILES = [
  { slug: 'erangel', upstreamFile: 'Erangel_Main_High_Res.png' },
  { slug: 'miramar', upstreamFile: 'Miramar_Main_High_Res.png' },
  { slug: 'taego', upstreamFile: 'Taego_Main_High_Res.png' },
  { slug: 'vikendi', upstreamFile: 'Vikendi_Main_High_Res.png' },
  { slug: 'deston', upstreamFile: 'Deston_Main_High_Res.png' },
  { slug: 'rondo', upstreamFile: 'Rondo_Main_High_Res.png' },
  { slug: 'sanhok', upstreamFile: 'Sanhok_Main_High_Res.png' },
  { slug: 'paramo', upstreamFile: 'Paramo_Main_High_Res.png' },
  { slug: 'karakin', upstreamFile: 'Karakin_Main_High_Res.png' },
];

const args = process.argv.slice(2);
const hasExplicitTarget =
  args.includes('--markers') || args.includes('--images') || args.includes('--build-variants');
const syncMarkers = hasExplicitTarget ? args.includes('--markers') : true;
const syncImages = args.includes('--images');
const buildVariantsOnly = args.includes('--build-variants');
const forceImages = args.includes('--force-images');
const dryRun = args.includes('--dry-run');
const summaryArg = args.find((a) => a.startsWith('--summary-file='));
const summaryFile = summaryArg ? summaryArg.slice('--summary-file='.length) : '';

const HD_SIZE = 2048;
const PREVIEW_SIZE = 640;

function hasCliTool(bin) {
  try {
    execFileSync(bin, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function encodeMapVariantsFromPng(rawPngPath, slug, tmpDir) {
  const hdWebpPath = path.join(MAPS_DIR, `${slug}.webp`);
  const hdAvifPath = path.join(MAPS_DIR, `${slug}.avif`);
  const previewWebpPath = path.join(MAPS_DIR, `${slug}.preview.webp`);
  const previewAvifPath = path.join(MAPS_DIR, `${slug}.preview.avif`);

  const hdPngPath = path.join(tmpDir, `${slug}.${HD_SIZE}.png`);
  const previewPngPath = path.join(tmpDir, `${slug}.${PREVIEW_SIZE}.png`);

  // 1. 2048px HD WebP (canonical fallback)
  execFileSync(
    'cwebp',
    ['-quiet', '-q', '82', '-m', '5', '-resize', String(HD_SIZE), String(HD_SIZE), rawPngPath, '-o', hdWebpPath],
    { stdio: 'inherit' }
  );

  // 2. 640px fast preview WebP (~30-75 KB for instant first paint)
  execFileSync(
    'cwebp',
    ['-quiet', '-q', '70', '-m', '5', '-resize', String(PREVIEW_SIZE), String(PREVIEW_SIZE), rawPngPath, '-o', previewWebpPath],
    { stdio: 'inherit' }
  );

  // 3. AVIF variants (2048px HD & 640px preview; ~45-50% smaller than WebP)
  let avifBytes = 0;
  let previewAvifBytes = 0;
  if (hasCliTool('avifenc') && hasCliTool('dwebp')) {
    execFileSync('dwebp', [hdWebpPath, '-o', hdPngPath, '-quiet'], { stdio: 'inherit' });
    execFileSync('avifenc', ['--jobs', 'all', '-s', '6', '-q', '48', hdPngPath, hdAvifPath], {
      stdio: 'ignore',
    });
    fs.rmSync(hdPngPath, { force: true });

    execFileSync('dwebp', [previewWebpPath, '-o', previewPngPath, '-quiet'], { stdio: 'inherit' });
    execFileSync('avifenc', ['--jobs', 'all', '-s', '6', '-q', '45', previewPngPath, previewAvifPath], {
      stdio: 'ignore',
    });
    fs.rmSync(previewPngPath, { force: true });

    avifBytes = fs.statSync(hdAvifPath).size;
    previewAvifBytes = fs.statSync(previewAvifPath).size;
  } else {
    console.warn(`[map-sync] avifenc/dwebp not installed; skipping AVIF generation for ${slug}`);
  }

  return {
    bytes: fs.statSync(hdWebpPath).size,
    avifBytes,
    previewBytes: fs.statSync(previewWebpPath).size,
    previewAvifBytes,
  };
}

function encodeDerivedVariantsFromExistingWebp(slug, tmpDir) {
  const hdWebpPath = path.join(MAPS_DIR, `${slug}.webp`);
  const hdAvifPath = path.join(MAPS_DIR, `${slug}.avif`);
  const previewWebpPath = path.join(MAPS_DIR, `${slug}.preview.webp`);
  const previewAvifPath = path.join(MAPS_DIR, `${slug}.preview.avif`);

  const decodedPng = path.join(tmpDir, `${slug}.src.png`);
  const previewPng = path.join(tmpDir, `${slug}.preview.png`);

  execFileSync('dwebp', [hdWebpPath, '-o', decodedPng, '-quiet'], { stdio: 'inherit' });

  // Preview 640px WebP
  execFileSync(
    'cwebp',
    ['-quiet', '-q', '70', '-m', '5', '-resize', String(PREVIEW_SIZE), String(PREVIEW_SIZE), decodedPng, '-o', previewWebpPath],
    { stdio: 'inherit' }
  );

  // HD 2048px AVIF + Preview 640px AVIF
  let avifBytes = 0;
  let previewAvifBytes = 0;
  if (hasCliTool('avifenc')) {
    execFileSync('avifenc', ['--jobs', 'all', '-s', '6', '-q', '48', decodedPng, hdAvifPath], {
      stdio: 'ignore',
    });
    execFileSync('dwebp', [previewWebpPath, '-o', previewPng, '-quiet'], { stdio: 'inherit' });
    execFileSync('avifenc', ['--jobs', 'all', '-s', '6', '-q', '45', previewPng, previewAvifPath], {
      stdio: 'ignore',
    });
    fs.rmSync(previewPng, { force: true });
    avifBytes = fs.statSync(hdAvifPath).size;
    previewAvifBytes = fs.statSync(previewAvifPath).size;
  } else {
    throw new Error('avifenc is required to generate AVIF map assets');
  }

  fs.rmSync(decodedPng, { force: true });

  return {
    bytes: fs.statSync(hdWebpPath).size,
    avifBytes,
    previewBytes: fs.statSync(previewWebpPath).size,
    previewAvifBytes,
  };
}

function formatMarkersTsFile(markers) {
  const compact = packMarkersToCompact(markers);
  const mapEntries = TACTICAL_MAP_SLUGS.map((slug) => {
    const entry = compact.maps[slug] ?? { groups: [], spots: [] };
    const groupsLines = entry.groups.map((g) => `        ${JSON.stringify(g)}`).join(',\n');
    const spotsJson = JSON.stringify(entry.spots);
    return [
      `    ${slug}: {`,
      `      groups: [`,
      groupsLines,
      `      ],`,
      `      spots: ${spotsJson},`,
      `    }`,
    ].join('\n');
  }).join(',\n');

  return [
    "import type { CompactMarkersPayloadV2, TacticalMapSlug, TacticalMarker, TacticalMarkerType } from './tactical-maps';",
    '',
    '/**',
    ' * Curated PUBG tactical map markers aligned to official 8192x8192 pubg/api-assets maps (normalized 0..1).',
    ' * - Secret rooms, security rooms, bear caves & tunnels: MIT-licensed molnard-labs/LootLizard & adzpm/pubg-map',
    ' * - Fixed/random vehicles, boats & gliders with game-file spawn odds: MIT-licensed adzpm/pubg-map',
    ' * - Vikendi polar labs: MIT-licensed SUONSUN9527/pubg-buddy',
    ' * Generated by `pnpm maps:sync`.',
    ' */',
    'const COMPACT_MARKERS: CompactMarkersPayloadV2 = {',
    '  schemaVersion: 2,',
    '  maps: {',
    mapEntries,
    '  },',
    '};',
    '',
    'function expandCompactMarkers(payload: CompactMarkersPayloadV2): Record<TacticalMapSlug, TacticalMarker[]> {',
    '  const result = {} as Record<TacticalMapSlug, TacticalMarker[]>;',
    '  for (const slug of Object.keys(payload.maps) as TacticalMapSlug[]) {',
    '    const entry = payload.maps[slug];',
    '    const list: TacticalMarker[] = [];',
    '    const counters: Partial<Record<TacticalMarkerType, number>> = {};',
    '    for (const [x, y, gIdx] of entry.spots) {',
    '      const grp = entry.groups[gIdx];',
    '      if (!grp) continue;',
    '      const idx = (counters[grp.type] ?? 0) + 1;',
    '      counters[grp.type] = idx;',
    '      list.push({',
    '        id: `${slug}-${grp.type}-${String(idx).padStart(2, \'0\')}`,',
    '        type: grp.type,',
    '        x,',
    '        y,',
    '        label: `${grp.labelPrefix} #${String(idx).padStart(2, \'0\')}`,',
    '        ...(grp.tip ? { tip: grp.tip } : {}),',
    '        ...(grp.chance !== undefined ? { chance: grp.chance } : {}),',
    '      });',
    '    }',
    '    result[slug] = list;',
    '  }',
    '  return result;',
    '}',
    '',
    'export const TACTICAL_MAP_MARKERS: Record<TacticalMapSlug, TacticalMarker[]> =',
    '  expandCompactMarkers(COMPACT_MARKERS);',
    '',
  ].join('\n');
}

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    return { updatedAt: null, maps: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    return {
      updatedAt: parsed.updatedAt ?? null,
      maps: parsed.maps && typeof parsed.maps === 'object' ? parsed.maps : {},
    };
  } catch {
    return { updatedAt: null, maps: {} };
  }
}

async function runMarkerSync() {
  const prevHash = computeMarkersContentHash(TACTICAL_MAP_MARKERS);
  const prevTotal = countMarkers(TACTICAL_MAP_MARKERS);

  console.log(`[map-sync] Fetching latest MIT community markers (current: ${prevTotal}, hash=${prevHash})...`);
  const fetched = await fetchAndBuildMarkersDataset({ timeoutMs: 20_000 });
  const changed = fetched.contentHash !== prevHash;

  const lines = [];
  for (const slug of TACTICAL_MAP_SLUGS) {
    const before = (TACTICAL_MAP_MARKERS[slug] ?? []).length;
    const after = (fetched.markers[slug] ?? []).length;
    const diff = after - before;
    const diffStr = diff === 0 ? '±0' : diff > 0 ? `+${diff}` : `${diff}`;
    lines.push(`- \`${slug}\`: ${before} → ${after} (${diffStr})`);
  }

  console.log(
    `[map-sync] Upstream markers fetched: ${fetched.totalCount} total, hash=${fetched.contentHash}, changed=${changed}`
  );
  if (changed && !dryRun) {
    fs.writeFileSync(MARKERS_TS_PATH, formatMarkersTsFile(fetched.markers), 'utf8');
    console.log(`[map-sync] Updated ${path.relative(ROOT_DIR, MARKERS_TS_PATH)}`);
  } else if (changed && dryRun) {
    console.log('[map-sync] Dry-run enabled; skipped writing shared/tactical-map-markers.ts');
  } else {
    console.log('[map-sync] Built-in markers are already up to date.');
  }

  return {
    changed,
    prevTotal,
    nextTotal: fetched.totalCount,
    prevHash,
    nextHash: fetched.contentHash,
    perMapLines: lines,
  };
}

async function runImageSync() {
  console.log('[map-sync] Checking official pubg/api-assets High_Res map blob SHAs...');
  const headers = {
    'User-Agent': 'pubg-moyu-checkin-map-sync/1.2',
    Accept: 'application/vnd.github+json',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const listRes = await fetch(OFFICIAL_MAPS_API, { headers });
  if (!listRes.ok) {
    throw new Error(`Failed to query pubg/api-assets Maps directory (HTTP ${listRes.status})`);
  }
  const entries = await listRes.json();
  if (!Array.isArray(entries)) {
    throw new Error('Unexpected GitHub API payload for pubg/api-assets');
  }

  const shaByName = new Map(entries.map((item) => [item.name, item.sha]));
  const manifest = readManifest();
  const updatedMaps = [];
  let manifestChanged = false;

  fs.mkdirSync(MAPS_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pubg-map-sync-'));

  try {
    for (const { slug, upstreamFile } of OFFICIAL_MAP_FILES) {
      const upstreamSha = shaByName.get(upstreamFile);
      if (!upstreamSha) {
        console.warn(`[map-sync] Upstream file missing in pubg/api-assets: ${upstreamFile}`);
        continue;
      }

      const outPath = path.join(MAPS_DIR, `${slug}.webp`);
      const hdAvifPath = path.join(MAPS_DIR, `${slug}.avif`);
      const previewWebpPath = path.join(MAPS_DIR, `${slug}.preview.webp`);
      const previewAvifPath = path.join(MAPS_DIR, `${slug}.preview.avif`);
      const prevEntry = manifest.maps[slug];
      const existsOnDisk = fs.existsSync(outPath) && fs.statSync(outPath).size > 50_000;
      const hasAllVariants =
        existsOnDisk &&
        fs.existsSync(hdAvifPath) &&
        fs.existsSync(previewWebpPath) &&
        fs.existsSync(previewAvifPath);

      // First-time manifest seed when WebP already exists on disk and not forcing re-download
      if (!prevEntry && hasAllVariants && !forceImages) {
        manifest.maps[slug] = {
          file: `${slug}.webp`,
          avifFile: `${slug}.avif`,
          previewFile: `${slug}.preview.webp`,
          previewAvifFile: `${slug}.preview.avif`,
          upstreamFile,
          upstreamSha,
          bytes: fs.statSync(outPath).size,
          avifBytes: fs.statSync(hdAvifPath).size,
          previewBytes: fs.statSync(previewWebpPath).size,
          previewAvifBytes: fs.statSync(previewAvifPath).size,
          width: HD_SIZE,
          height: HD_SIZE,
          previewWidth: PREVIEW_SIZE,
          previewHeight: PREVIEW_SIZE,
          syncedAt: new Date().toISOString(),
        };
        manifestChanged = true;
        console.log(`[map-sync] Recorded baseline SHA for existing ${slug} assets (${upstreamSha.slice(0, 8)})`);
        continue;
      }

      if (!forceImages && hasAllVariants && prevEntry?.upstreamSha === upstreamSha) {
        console.log(`[map-sync] ${slug} assets unchanged (${upstreamSha.slice(0, 8)})`);
        continue;
      }

      if (dryRun) {
        console.log(`[map-sync] [dry-run] Would refresh ${slug} assets (${upstreamFile} -> ${upstreamSha.slice(0, 8)})`);
        updatedMaps.push(slug);
        continue;
      }

      const downloadUrl = `${OFFICIAL_MAPS_MEDIA_BASE}${upstreamFile}`;
      console.log(`[map-sync] Downloading ${upstreamFile} for ${slug}...`);
      const imgRes = await fetch(downloadUrl, {
        headers: { 'User-Agent': 'pubg-moyu-checkin-map-sync/1.2' },
      });
      if (!imgRes.ok) {
        throw new Error(`Failed to download ${upstreamFile} (HTTP ${imgRes.status})`);
      }

      const rawPath = path.join(tmpDir, `${slug}.png`);
      const buf = Buffer.from(await imgRes.arrayBuffer());
      fs.writeFileSync(rawPath, buf);

      const sizes = encodeMapVariantsFromPng(rawPath, slug, tmpDir);
      fs.rmSync(rawPath, { force: true });

      manifest.maps[slug] = {
        file: `${slug}.webp`,
        avifFile: `${slug}.avif`,
        previewFile: `${slug}.preview.webp`,
        previewAvifFile: `${slug}.preview.avif`,
        upstreamFile,
        upstreamSha,
        bytes: sizes.bytes,
        avifBytes: sizes.avifBytes,
        previewBytes: sizes.previewBytes,
        previewAvifBytes: sizes.previewAvifBytes,
        width: HD_SIZE,
        height: HD_SIZE,
        previewWidth: PREVIEW_SIZE,
        previewHeight: PREVIEW_SIZE,
        syncedAt: new Date().toISOString(),
      };
      manifestChanged = true;
      updatedMaps.push(slug);
      console.log(
        `[map-sync] Rebuilt ${slug}: webp=${(sizes.bytes / 1024).toFixed(0)}KB, avif=${(sizes.avifBytes / 1024).toFixed(0)}KB, preview=${(sizes.previewBytes / 1024).toFixed(0)}KB/${(sizes.previewAvifBytes / 1024).toFixed(0)}KB`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (manifestChanged && !dryRun) {
    manifest.updatedAt = new Date().toISOString();
    fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`[map-sync] Updated ${path.relative(ROOT_DIR, MANIFEST_PATH)}`);
  }

  return { updatedMaps, manifestChanged };
}

function runLocalVariantsBuild() {
  const manifest = readManifest();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pubg-map-variants-'));
  const rebuilt = [];
  try {
    for (const { slug, upstreamFile } of OFFICIAL_MAP_FILES) {
      const hdWebpPath = path.join(MAPS_DIR, `${slug}.webp`);
      if (!fs.existsSync(hdWebpPath)) {
        throw new Error(`Missing base WebP map: ${hdWebpPath}`);
      }
      const sizes = encodeDerivedVariantsFromExistingWebp(slug, tmpDir);
      const prev = manifest.maps[slug] ?? {};
      manifest.maps[slug] = {
        ...prev,
        file: `${slug}.webp`,
        avifFile: `${slug}.avif`,
        previewFile: `${slug}.preview.webp`,
        previewAvifFile: `${slug}.preview.avif`,
        upstreamFile: prev.upstreamFile ?? upstreamFile,
        bytes: sizes.bytes,
        avifBytes: sizes.avifBytes,
        previewBytes: sizes.previewBytes,
        previewAvifBytes: sizes.previewAvifBytes,
        width: HD_SIZE,
        height: HD_SIZE,
        previewWidth: PREVIEW_SIZE,
        previewHeight: PREVIEW_SIZE,
        syncedAt: new Date().toISOString(),
      };
      rebuilt.push(slug);
      console.log(
        `[map-sync] Built variants for ${slug}: webp=${(sizes.bytes / 1024).toFixed(0)}KB → avif=${(sizes.avifBytes / 1024).toFixed(0)}KB | preview webp=${(sizes.previewBytes / 1024).toFixed(0)}KB / avif=${(sizes.previewAvifBytes / 1024).toFixed(0)}KB`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  manifest.updatedAt = new Date().toISOString();
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`[map-sync] Updated ${path.relative(ROOT_DIR, MANIFEST_PATH)}`);
  return rebuilt;
}

async function main() {
  const summarySections = [
    '## 战术地图数据自动同步报告',
    '',
    `- 执行时间：\`${new Date().toISOString()}\``,
    `- 模式：${[syncMarkers ? '点位数据' : '', syncImages ? '官方 2048px WebP 底图' : ''].filter(Boolean).join(' + ')}`,
  ];

  if (syncMarkers) {
    const mRes = await runMarkerSync();
    summarySections.push(
      '',
      '### 点位数据对比',
      `- 总数：${mRes.prevTotal} → **${mRes.nextTotal}**（${mRes.changed ? '有更新' : '无变动'}）`,
      `- 指纹：\`${mRes.prevHash}\` → \`${mRes.nextHash}\``,
      '',
      ...mRes.perMapLines
    );
  }

  if (buildVariantsOnly) {
    runLocalVariantsBuild();
    return;
  }

  if (syncImages) {
    const iRes = await runImageSync();
    summarySections.push(
      '',
      '### 官方底图检查（`pubg/api-assets`）',
      iRes.updatedMaps.length > 0
        ? `- 已重新压制 WebP / AVIF 与 640px 预览底图：${iRes.updatedMaps.map((s) => `\`${s}\``).join('、')}`
        : '- 全部 9 张官方底图与上游 SHA 一致，无需重新下载压制。'
    );
  }

  if (summaryFile) {
    fs.mkdirSync(path.dirname(path.resolve(summaryFile)), { recursive: true });
    fs.writeFileSync(summaryFile, `${summarySections.join('\n')}\n`, 'utf8');
  }
}

main().catch((err) => {
  console.error('[map-sync] ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
