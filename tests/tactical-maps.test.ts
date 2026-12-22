import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeMapDistanceMeters,
  estimateTravelSeconds,
  evaluateMortarRange,
  findTacticalMapByMapId,
  formatGridCoord,
  formatMeters,
  formatTravelTime,
  MARKER_TYPE_META,
  TACTICAL_MAPS,
} from '../shared/tactical-maps';
import { TACTICAL_MAP_MARKERS } from '../shared/tactical-map-markers';
import {
  computeMarkersContentHash,
  mergeUpstreamMarkers,
  packMarkersToCompact,
  parseAdzpmVehiclesJs,
  parseLootLizardMapJson,
  parsePubgBuddyLabMarkersTs,
  unpackCompactMarkers,
  validateCustomMarkersUrl,
  validateMarkersDataset,
} from '../shared/tactical-map-sync';
import type {
  AdminTacticalMapSyncStatusDTO,
  TacticalMapMarkersPayload,
} from '../shared/types';
import { createSqliteD1 } from '../server/d1-sqlite';
import type { WorkerEnv } from '../worker/env';
import { app } from '../worker/index';
import { createSessionToken, SESSION_COOKIE_NAME } from '../worker/lib/auth';
import { syncTacticalMapMarkers } from '../worker/lib/map-markers';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');

function makeTestEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('not found', { status: 404 })) } as unknown as Fetcher,
    PUBG_API_KEY: 'test-key',
    ADMIN_PASSWORD: 'secret-password',
    SESSION_SECRET: 'super-secret-signing-key-32-chars!!',
    DEFAULT_SHARD: 'steam',
  };
}

describe('tactical map math, coordinates, and mortar range helpers', () => {
  it('computes accurate straight-line distances in meters for 8km and 2km maps', () => {
    // 0.1 across an 8000m map = 800m
    expect(computeMapDistanceMeters({ x: 0.2, y: 0.5 }, { x: 0.3, y: 0.5 }, 8000)).toBe(800);
    // 3-4-5 right triangle: dx=0.03 (240m), dy=0.04 (320m) => 400m
    expect(computeMapDistanceMeters({ x: 0.1, y: 0.1 }, { x: 0.13, y: 0.14 }, 8000)).toBe(400);
    // 2000m Karakin: half-map horizontal = 1000m
    expect(computeMapDistanceMeters({ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }, 2000)).toBe(1000);
  });

  it('evaluates PUBG mortar effective range (121m - 700m)', () => {
    expect(evaluateMortarRange(80)).toMatchObject({ inRange: false, status: 'too_close' });
    expect(evaluateMortarRange(121)).toMatchObject({ inRange: true, status: 'in_range' });
    expect(evaluateMortarRange(450)).toMatchObject({ inRange: true, status: 'in_range' });
    expect(evaluateMortarRange(700)).toMatchObject({ inRange: true, status: 'in_range' });
    expect(evaluateMortarRange(701)).toMatchObject({ inRange: false, status: 'out_of_range' });
  });

  it('formats 1km grid coordinates, distance labels, and travel times cleanly', () => {
    expect(formatGridCoord(0.01, 0.01, 8)).toBe('A1');
    expect(formatGridCoord(0.55, 0.49, 8)).toBe('E4');
    expect(formatGridCoord(0.99, 0.99, 8)).toBe('H8');
    expect(formatGridCoord(0.99, 0.99, 2)).toBe('B2');

    expect(formatMeters(385)).toBe('385 m');
    expect(formatMeters(1450)).toBe('1.45 km (1450m)');

    const t = estimateTravelSeconds(630);
    expect(t.sprintSec).toBe(100);
    expect(t.vehicleSec).toBe(25);
    expect(formatTravelTime(45)).toBe('45秒');
    expect(formatTravelTime(120)).toBe('2分');
    expect(formatTravelTime(125)).toBe('2分5秒');
  });

  it('resolves canonical and legacy PUBG map IDs to tactical map metadata', () => {
    expect(findTacticalMapByMapId('Erangel_Main')?.slug).toBe('erangel');
    expect(findTacticalMapByMapId('Baltic_Main')?.slug).toBe('erangel');
    expect(findTacticalMapByMapId('Tiger_Main')?.slug).toBe('taego');
    expect(findTacticalMapByMapId('Range_Main')).toBeUndefined();
  });
});

describe('tactical map asset & marker dataset integrity', () => {
  it('ensures every tactical map has HD & preview WebP/AVIF assets and cache headers configured', () => {
    for (const map of TACTICAL_MAPS) {
      const hdWebp = path.resolve(process.cwd(), 'public', map.imageUrl.replace(/^\/+/, ''));
      const hdAvif = path.resolve(process.cwd(), 'public', map.avifUrl.replace(/^\/+/, ''));
      const prevWebp = path.resolve(process.cwd(), 'public', map.previewImageUrl.replace(/^\/+/, ''));
      const prevAvif = path.resolve(process.cwd(), 'public', map.previewAvifUrl.replace(/^\/+/, ''));

      for (const filePath of [hdWebp, hdAvif, prevWebp, prevAvif]) {
        expect(fs.existsSync(filePath), `Missing map asset ${filePath}`).toBe(true);
      }

      const hdWebpSize = fs.statSync(hdWebp).size;
      const hdAvifSize = fs.statSync(hdAvif).size;
      const prevWebpSize = fs.statSync(prevWebp).size;
      const prevAvifSize = fs.statSync(prevAvif).size;

      expect(hdWebpSize).toBeGreaterThan(50_000);
      expect(hdAvifSize).toBeGreaterThan(50_000);
      expect(hdAvifSize).toBeLessThan(hdWebpSize);
      expect(prevWebpSize).toBeGreaterThan(10_000);
      expect(prevWebpSize).toBeLessThan(100_000);
      expect(prevAvifSize).toBeGreaterThan(10_000);
      expect(prevAvifSize).toBeLessThan(prevWebpSize);
    }

    const headersPath = path.resolve(process.cwd(), 'public', '_headers');
    expect(fs.existsSync(headersPath)).toBe(true);
    const headersText = fs.readFileSync(headersPath, 'utf8');
    expect(headersText).toContain('/maps/*.avif');
    expect(headersText).toContain('/maps/*.webp');
    expect(headersText).toContain('max-age=2592000');
  });

  it('ensures every marker has valid type, unique id, and normalized [0..1] coordinates', () => {
    let total = 0;
    for (const map of TACTICAL_MAPS) {
      const markers = TACTICAL_MAP_MARKERS[map.slug];
      expect(Array.isArray(markers)).toBe(true);
      const ids = new Set<string>();
      for (const m of markers) {
        expect(ids.has(m.id), `Duplicate marker id ${m.id}`).toBe(false);
        ids.add(m.id);
        expect(MARKER_TYPE_META[m.type]).toBeDefined();
        expect(m.x).toBeGreaterThanOrEqual(0);
        expect(m.x).toBeLessThanOrEqual(1);
        expect(m.y).toBeGreaterThanOrEqual(0);
        expect(m.y).toBeLessThanOrEqual(1);
        expect(m.label.trim().length).toBeGreaterThan(0);
        total++;
      }
    }
    expect(total).toBeGreaterThan(3000);
    // Verify Erangel has split fixed/random vehicles + boats + gliders + secrets
    const erangelTypes = new Set(TACTICAL_MAP_MARKERS.erangel.map((m) => m.type));
    expect(erangelTypes.has('vehicle_fixed')).toBe(true);
    expect(erangelTypes.has('vehicle_random')).toBe(true);
    expect(erangelTypes.has('boat')).toBe(true);
    expect(erangelTypes.has('glider')).toBe(true);
    expect(erangelTypes.has('secret_room')).toBe(true);
    // Verify Sanhok now has vehicle & boat spawns
    expect(TACTICAL_MAP_MARKERS.sanhok.length).toBeGreaterThan(100);
  });
});

describe('tactical map marker sync parsers, validation & SSRF protection', () => {
  it('validates optional custom marker URLs strictly (HTTPS only, no localhost/private IPs)', () => {
    expect(validateCustomMarkersUrl('')).toEqual({ ok: true, url: '' });
    expect(validateCustomMarkersUrl('https://cdn.example.com/markers.json')).toMatchObject({
      ok: true,
      url: 'https://cdn.example.com/markers.json',
    });
    expect(validateCustomMarkersUrl('http://cdn.example.com/markers.json').ok).toBe(false);
    expect(validateCustomMarkersUrl('https://localhost/markers.json').ok).toBe(false);
    expect(validateCustomMarkersUrl('https://127.0.0.1/markers.json').ok).toBe(false);
    expect(validateCustomMarkersUrl('https://192.168.1.5/markers.json').ok).toBe(false);
    expect(validateCustomMarkersUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateCustomMarkersUrl('https://[::1]/markers.json').ok).toBe(false);
    expect(validateCustomMarkersUrl('https://user:pass@cdn.example.com/m.json').ok).toBe(false);
  });

  it('parses LootLizard JSON, adzpm vehicles.js (fixed/random/boat/glider), and pubg-buddy labs with compact round-trip', () => {
    const ll = parseLootLizardMapJson('erangel', {
      points: [
        { x: 0.25, y: 0.5 },
        { x: 0.4, y: 0.6, kind: 'tunnel_entrance' },
        { x: 1.5, y: 0.2 }, // out-of-bounds ignored
      ],
    });
    expect(ll).toHaveLength(2);
    expect(ll[0]).toMatchObject({ type: 'secret_room', x: 0.25, y: 0.5 });
    expect(ll[1]).toMatchObject({ type: 'tunnel', x: 0.4, y: 0.6 });

    const buddy = parsePubgBuddyLabMarkersTs(`
      export const BUILTIN_MARKERS = [
        ...pts('Baltic_Main', 'vehicle', [[0.11, 0.22]]),
        ...pts('DihorOtok_Main', 'lab', [[0.5, 0.5]]),
      ]
    `);
    expect(buddy.erangel).toHaveLength(0); // vehicles come from adzpm now
    expect(buddy.vikendi).toHaveLength(1);
    expect(buddy.vikendi[0].type).toBe('lab');

    const adzpm = parseAdzpmVehiclesJs(`
      // Comment
      export const VEHICLES = {
        erangel: {
          groups: [
            { name: 'Road', kind: 'land', fixed: false, chance: 34.4, count: 143, spots: 416, vehicles: ['Uaz', 'Dacia'] },
            { name: 'Esports 1', kind: 'land', fixed: true, chance: 100, count: 20, spots: 20, vehicles: ['Dacia'] },
            { name: 'Esports Water', kind: 'water', fixed: true, chance: 100, count: 23, spots: 23, vehicles: ['Boat PG117'] },
            { name: 'Motorglider', kind: 'air', fixed: false, chance: 20, count: 4, spots: 20, vehicles: ['Motorglider'] },
          ],
          spots: [[4096, 2048, 0], [2048, 4096, 1], [1024, 6144, 2], [6144, 1024, 3]],
        },
      };
    `);
    expect(adzpm.erangel).toHaveLength(4);
    expect(adzpm.erangel[0]).toMatchObject({ type: 'vehicle_random', x: 0.5, y: 0.25, chance: 34 });
    expect(adzpm.erangel[0].tip).toContain('UAZ 吉普');
    expect(adzpm.erangel[1]).toMatchObject({ type: 'vehicle_fixed', x: 0.25, y: 0.5, chance: 100 });
    expect(adzpm.erangel[2]).toMatchObject({ type: 'boat', x: 0.125, y: 0.75, chance: 100 });
    expect(adzpm.erangel[3]).toMatchObject({ type: 'glider', x: 0.75, y: 0.125, chance: 20 });

    const merged = mergeUpstreamMarkers({ erangel: ll }, buddy, adzpm);
    const valid = validateMarkersDataset(merged, { minTotal: 7 });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.totalCount).toBe(7);
      const compact = packMarkersToCompact(valid.markers);
      const unpacked = unpackCompactMarkers(compact);
      expect(computeMarkersContentHash(unpacked)).toBe(computeMarkersContentHash(valid.markers));
    }

    // Legacy 'vehicle' type normalizes cleanly to 'vehicle_fixed'
    const legacyRes = validateMarkersDataset({
      erangel: [{ id: 'leg-1', type: 'vehicle', x: 0.5, y: 0.5, label: '旧刷车点' }],
    });
    expect(legacyRes.ok).toBe(true);
    if (legacyRes.ok) {
      expect(legacyRes.markers.erangel[0].type).toBe('vehicle_fixed');
    }

    // Invalid marker type rejected
    expect(
      validateMarkersDataset({
        erangel: [{ id: 'bad-1', type: 'unknown_pin', x: 0.5, y: 0.5, label: 'Bad' }],
      }).ok
    ).toBe(false);

    // Out-of-bounds coordinate rejected
    expect(
      validateMarkersDataset({
        erangel: [{ id: 'bad-2', type: 'vehicle_fixed', x: -0.1, y: 0.5, label: 'Bad' }],
      }).ok
    ).toBe(false);
  });
});

describe('runtime map markers hot-sync & admin API integration', () => {
  it('serves built-in markers by default, hot-syncs custom JSON, honors schedule cooldown, preserves cache on failure, and resets cleanly', async () => {
    const { db, close } = createSqliteD1(':memory:', MIGRATIONS_DIR);
    try {
      const env = makeTestEnv(db);
      const token = await createSessionToken(env);
      const authHeaders = {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE_NAME}=${token}`,
      };

      // 1. Default public endpoint returns built-in markers
      const pubRes1 = await app.fetch(new Request('http://local/api/tactical-maps/markers'), env);
      expect(pubRes1.status).toBe(200);
      const pub1 = (await pubRes1.json()) as TacticalMapMarkersPayload;
      expect(pub1.isCached).toBe(false);
      expect(pub1.sourceMode).toBe('builtin');
      expect(pub1.totalCount).toBeGreaterThan(400);

      // 2. Reject SSRF URL in admin config
      const badCfgRes = await app.fetch(
        new Request('http://local/api/admin/tactical-maps/markers/config', {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({ customSourceUrl: 'https://127.0.0.1/hack.json' }),
        }),
        env
      );
      expect(badCfgRes.status).toBe(400);

      // 3. Save valid custom source URL + 12h interval
      const cfgRes = await app.fetch(
        new Request('http://local/api/admin/tactical-maps/markers/config', {
          method: 'PUT',
          headers: authHeaders,
          body: JSON.stringify({
            autoSyncEnabled: true,
            syncIntervalHours: 12,
            customSourceUrl: 'https://cdn.example.com/custom-markers.json',
          }),
        }),
        env
      );
      expect(cfgRes.status).toBe(200);
      const cfgData = (await cfgRes.json()) as { ok: boolean; state: AdminTacticalMapSyncStatusDTO };
      expect(cfgData.state.syncIntervalHours).toBe(12);
      expect(cfgData.state.customSourceUrl).toBe('https://cdn.example.com/custom-markers.json');

      // 4. Run runtime sync with mocked fetchImpl (first sync updates DB)
      const t0 = Date.parse('2026-12-22T02:00:00.000Z');
      const customPayload = {
        erangel: [
          { id: 'erangel-custom-01', type: 'secret_room', x: 0.42, y: 0.58, label: '新赛季密室 #01' },
          { id: 'erangel-custom-02', type: 'vehicle_fixed', x: 0.51, y: 0.61, label: '新固定刷车点 #01', chance: 100 },
        ],
      };
      const mockFetch = (async () =>
        new Response(JSON.stringify(customPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch;

      const sync1 = await syncTacticalMapMarkers(db, {
        trigger: 'cron',
        fetchImpl: mockFetch,
        nowMs: t0,
      });
      expect(sync1.ok).toBe(true);
      expect(sync1.status).toBe('updated');
      expect(sync1.changed).toBe(true);
      expect(sync1.markerCount).toBe(2);

      // 5. Public endpoint now serves hot-updated markers from DB
      const pubRes2 = await app.fetch(new Request('http://local/api/tactical-maps/markers'), env);
      const pub2 = (await pubRes2.json()) as TacticalMapMarkersPayload;
      expect(pub2.isCached).toBe(true);
      expect(pub2.sourceMode).toBe('custom_url');
      expect(pub2.totalCount).toBe(2);
      expect(pub2.markers.erangel[0].label).toBe('新赛季密室 #01');

      // 6. Calling cron sync 1 hour later should skip (within 12h interval)
      let calledCount = 0;
      const countingFetch = (async () => {
        calledCount++;
        return new Response(JSON.stringify(customPayload), { status: 200 });
      }) as unknown as typeof fetch;

      const syncSkip = await syncTacticalMapMarkers(db, {
        trigger: 'cron',
        fetchImpl: countingFetch,
        nowMs: t0 + 3600 * 1000,
      });
      expect(syncSkip.status).toBe('skipped');
      expect(calledCount).toBe(0);

      // 7. Calling cron sync 13 hours later with identical content reports 'unchanged'
      const syncSame = await syncTacticalMapMarkers(db, {
        trigger: 'cron',
        fetchImpl: countingFetch,
        nowMs: t0 + 13 * 3600 * 1000,
      });
      expect(syncSame.status).toBe('unchanged');
      expect(syncSame.changed).toBe(false);
      expect(calledCount).toBe(1);

      // 8. Upstream failure preserves existing cached markers without wiping them
      const failingFetch = (async () => new Response('upstream error', { status: 503 })) as unknown as typeof fetch;
      const syncErr = await syncTacticalMapMarkers(db, {
        trigger: 'manual',
        force: true,
        fetchImpl: failingFetch,
        nowMs: t0 + 14 * 3600 * 1000,
      });
      expect(syncErr.ok).toBe(false);
      expect(syncErr.status).toBe('error');

      const pubResAfterErr = await app.fetch(new Request('http://local/api/tactical-maps/markers'), env);
      const pubAfterErr = (await pubResAfterErr.json()) as TacticalMapMarkersPayload;
      expect(pubAfterErr.isCached).toBe(true);
      expect(pubAfterErr.totalCount).toBe(2);

      // 9. Reset restores built-in static markers and records audit log
      const resetRes = await app.fetch(
        new Request('http://local/api/admin/tactical-maps/markers/reset', {
          method: 'POST',
          headers: authHeaders,
        }),
        env
      );
      expect(resetRes.status).toBe(200);
      const pubRes3 = await app.fetch(new Request('http://local/api/tactical-maps/markers'), env);
      const pub3 = (await pubRes3.json()) as TacticalMapMarkersPayload;
      expect(pub3.isCached).toBe(false);
      expect(pub3.totalCount).toBeGreaterThan(400);

      const auditCount = await db
        .prepare(`SELECT COUNT(*) AS cnt FROM admin_audit_logs WHERE action IN ('markers.config', 'markers.sync')`)
        .first<{ cnt: number }>();
      expect(auditCount?.cnt).toBeGreaterThanOrEqual(2);
    } finally {
      close();
    }
  });
});
