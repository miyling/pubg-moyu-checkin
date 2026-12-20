import { Hono } from 'hono';
import type { WorkerEnv } from '../env';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSessionToken,
  parseCookie,
  SESSION_COOKIE_NAME,
  verifyAdminPassword,
  verifySessionToken,
} from '../lib/auth';

export type AppVars = {
  isAdmin: boolean;
};

export const authRoutes = new Hono<{ Bindings: WorkerEnv; Variables: AppVars }>();

export async function resolveIsAdmin(env: WorkerEnv, cookieHeader: string | undefined): Promise<boolean> {
  const token = parseCookie(cookieHeader, SESSION_COOKIE_NAME);
  return verifySessionToken(env, token);
}

authRoutes.get('/me', (c) => {
  return c.json({
    isAdmin: c.get('isAdmin'),
    adminConfigured: Boolean(c.env.ADMIN_PASSWORD),
  });
});

authRoutes.post('/login', async (c) => {
  if (!c.env.ADMIN_PASSWORD) {
    return c.json({ error: '服务器尚未配置 ADMIN_PASSWORD Secret' }, 503);
  }
  const body = await c.req.json<{ password?: string }>().catch(() => ({ password: '' }));
  const password = String(body.password ?? '');
  if (!password || !verifyAdminPassword(c.env, password)) {
    return c.json({ error: '管理员密码不正确' }, 401);
  }
  const token = await createSessionToken(c.env);
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const isHttps = proto === 'https' || new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildSessionCookie(token, isHttps));
  return c.json({ ok: true, isAdmin: true });
});

authRoutes.post('/logout', (c) => {
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const isHttps = proto === 'https' || new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildClearSessionCookie(isHttps));
  return c.json({ ok: true, isAdmin: false });
});
