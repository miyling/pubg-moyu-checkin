import { Hono } from 'hono';
import type { WorkerEnv } from './env';
import { runSyncStep } from './lib/sync';
import { syncTacticalMapMarkers } from './lib/map-markers';
import { adminRoutes } from './routes/admin';
import { authRoutes, resolveIsAdmin, type AppVars } from './routes/auth';
import { publicRoutes } from './routes/public';

export const app = new Hono<{ Bindings: WorkerEnv; Variables: AppVars }>();

// Populate isAdmin flag on every API request from signed HttpOnly session cookie
app.use('/api/*', async (c, next) => {
  const isAdmin = await resolveIsAdmin(c.env, c.req.header('Cookie'));
  c.set('isAdmin', isAdmin);
  await next();
});

app.get('/api/health', (c) =>
  c.json({
    ok: true,
    service: 'pubg-moyu-checkin',
    timestamp: new Date().toISOString(),
  })
);

app.route('/api/auth', authRoutes);
app.route('/api', publicRoutes);
app.route('/api/admin', adminRoutes);

app.all('/api/*', (c) => c.json({ error: 'API 路由不存在' }, 404));

// Fallback to Cloudflare static SPA assets for non-API requests
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not Found', 404);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext) {
    ctx.waitUntil(runSyncStep(env.DB, env, 'cron'));
    ctx.waitUntil(syncTacticalMapMarkers(env.DB, { trigger: 'cron' }));
  },
};
