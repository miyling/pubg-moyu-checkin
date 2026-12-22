import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { WorkerEnv } from '../worker/env';
import { app } from '../worker/index';
import { runSyncStep } from '../worker/lib/sync';
import { syncTacticalMapMarkers } from '../worker/lib/map-markers';
import { createSqliteD1 } from './d1-sqlite';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function loadDotEnvFileIfExists(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function createStaticAssetsFetcher(clientDir: string): Fetcher {
  const rootDir = path.resolve(clientDir);
  const indexHtmlPath = path.join(rootDir, 'index.html');

  const fetcher = {
    async fetch(input: RequestInfo | URL): Promise<Response> {
      const req = input instanceof Request ? input : new Request(input);
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405 });
      }

      const url = new URL(req.url);
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(url.pathname);
      } catch {
        return new Response('Bad Request', { status: 400 });
      }

      const relPath = decodedPath.replace(/^\/+/, '');
      const candidate = path.resolve(rootDir, relPath || 'index.html');

      // Guard against path traversal
      if (!candidate.startsWith(rootDir + path.sep) && candidate !== rootDir) {
        return new Response('Forbidden', { status: 403 });
      }

      let targetFile: string | null = null;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        targetFile = candidate;
      } else if (!path.extname(relPath) && fs.existsSync(indexHtmlPath)) {
        // SPA history fallback
        targetFile = indexHtmlPath;
      }

      if (!targetFile) {
        return new Response('Not Found', { status: 404 });
      }

      const ext = path.extname(targetFile).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const isHashedAsset = decodedPath.startsWith('/assets/');
      const isStaticMapAsset = decodedPath.startsWith('/maps/');
      const cacheControl = isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : isStaticMapAsset
          ? 'public, max-age=2592000, stale-while-revalidate=86400'
          : 'no-cache';

      const headers = new Headers({
        'Content-Type': contentType,
        'Cache-Control': cacheControl,
      });

      if (req.method === 'HEAD') {
        const stat = fs.statSync(targetFile);
        headers.set('Content-Length', String(stat.size));
        return new Response(null, { status: 200, headers });
      }

      const data = fs.readFileSync(targetFile);
      headers.set('Content-Length', String(data.byteLength));
      return new Response(data, { status: 200, headers });
    },
  };

  return fetcher as unknown as Fetcher;
}

async function readNodeRequestBody(req: http.IncomingMessage): Promise<Uint8Array | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return chunks.length > 0 ? new Uint8Array(Buffer.concat(chunks)) : undefined;
}

// Auto-load local env files when running outside Docker (never overrides real env vars)
loadDotEnvFileIfExists(path.resolve('.env'));
loadDotEnvFileIfExists(path.resolve('.dev.vars'));

const PORT = Math.max(1, Number(process.env.PORT || 3000));
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(DATA_DIR, 'pubg-moyu-checkin.sqlite'));
const CLIENT_DIR = path.resolve(process.env.CLIENT_DIR || './dist/client');
const MIGRATIONS_DIR = path.resolve(process.env.MIGRATIONS_DIR || './migrations');
const SYNC_INTERVAL_SECONDS = Math.max(0, Number(process.env.SYNC_INTERVAL_SECONDS ?? 300));

const { db, close: closeDb } = createSqliteD1(DB_PATH, MIGRATIONS_DIR);
const assetsFetcher = createStaticAssetsFetcher(CLIENT_DIR);

const workerEnv: WorkerEnv = {
  DB: db,
  ASSETS: assetsFetcher,
  PUBG_API_KEY: process.env.PUBG_API_KEY || '',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  SESSION_SECRET: process.env.SESSION_SECRET || '',
  DEFAULT_SHARD: process.env.DEFAULT_SHARD || 'steam',
};

const server = http.createServer(async (req, res) => {
  try {
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto =
      typeof protoHeader === 'string' && protoHeader.split(',')[0].trim().toLowerCase() === 'https'
        ? 'https'
        : 'http';
    const host = req.headers.host || `127.0.0.1:${PORT}`;
    const url = `${proto}://${host}${req.url || '/'}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else {
        headers.set(k, v);
      }
    }
    if (
      !headers.has('cf-connecting-ip') &&
      !headers.has('x-forwarded-for') &&
      !headers.has('x-real-ip') &&
      req.socket.remoteAddress
    ) {
      headers.set('x-real-ip', req.socket.remoteAddress);
    }

    const body = await readNodeRequestBody(req);
    const webReq = new Request(url, {
      method: req.method || 'GET',
      headers,
      body: body ? Buffer.from(body) : undefined,
    });

    const webRes = await app.fetch(webReq, workerEnv);

    // Preserve multiple Set-Cookie headers cleanly
    const hdrs = webRes.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies = typeof hdrs.getSetCookie === 'function' ? hdrs.getSetCookie() : [];
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    if (setCookies.length > 0) {
      res.setHeader('set-cookie', setCookies);
    }

    res.statusCode = webRes.status;
    if (req.method === 'HEAD' || !webRes.body) {
      res.end();
      return;
    }

    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error('[server] unhandled request error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify({ error: 'Internal Server Error' }));
  }
});

// Background incremental sync loop (replaces Cloudflare Cron Trigger)
let syncTimer: NodeJS.Timeout | null = null;
let syncRunning = false;

async function runScheduledSync() {
  if (syncRunning) return;
  syncRunning = true;
  try {
    if (workerEnv.PUBG_API_KEY) {
      const result = await runSyncStep(db, workerEnv, 'cron');
      console.log(
        `[sync] status=${result.status} players=${result.playersSynced} matches=${result.matchesFetched} pending=${result.pendingMatchesRemaining} msg="${result.message}"`
      );
    }
    const markerRes = await syncTacticalMapMarkers(db, { trigger: 'cron' });
    if (markerRes.status !== 'skipped') {
      console.log(
        `[map-markers] status=${markerRes.status} count=${markerRes.markerCount} msg="${markerRes.message}"`
      );
    }
  } catch (err) {
    console.error('[sync] scheduled step failed:', err);
  } finally {
    syncRunning = false;
  }
}

if (SYNC_INTERVAL_SECONDS > 0) {
  syncTimer = setInterval(runScheduledSync, SYNC_INTERVAL_SECONDS * 1000);
  syncTimer.unref?.();
}

server.listen(PORT, HOST, () => {
  console.log(`[pubg-moyu-checkin] listening on http://${HOST}:${PORT}`);
  console.log(`[pubg-moyu-checkin] sqlite db: ${DB_PATH}`);
  console.log(
    `[pubg-moyu-checkin] background sync: ${
      SYNC_INTERVAL_SECONDS > 0 ? `every ${SYNC_INTERVAL_SECONDS}s` : 'disabled'
    }`
  );
  if (!workerEnv.PUBG_API_KEY) {
    console.warn('[pubg-moyu-checkin] warning: PUBG_API_KEY is not set');
  }
  if (!workerEnv.ADMIN_PASSWORD) {
    console.warn('[pubg-moyu-checkin] warning: ADMIN_PASSWORD is not set');
  }
});

function shutdown(signal: string) {
  console.log(`[pubg-moyu-checkin] received ${signal}, shutting down...`);
  if (syncTimer) clearInterval(syncTimer);
  server.close(() => {
    try {
      closeDb();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
