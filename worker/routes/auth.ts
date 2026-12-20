import { Hono } from 'hono';
import type { WorkerEnv } from '../env';
import { recordAdminAuditLog } from '../lib/audit';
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
    await recordAdminAuditLog(c.env.DB, {
      category: 'auth',
      action: 'auth.login_failed',
      status: 'failed',
      targetType: 'session',
      targetLabel: '管理员会话',
      summary: '管理员登录失败：服务器未配置 ADMIN_PASSWORD',
      detail: { error: 'ADMIN_PASSWORD_NOT_CONFIGURED' },
      requestHeaders: c.req.raw.headers,
    });
    return c.json({ error: '服务器尚未配置 ADMIN_PASSWORD Secret' }, 503);
  }
  const body = await c.req.json<{ password?: string }>().catch(() => ({ password: '' }));
  const password = String(body.password ?? '');
  if (!password || !verifyAdminPassword(c.env, password)) {
    const reason = !password ? '未输入密码' : '密码不正确';
    await recordAdminAuditLog(c.env.DB, {
      category: 'auth',
      action: 'auth.login_failed',
      status: 'failed',
      targetType: 'session',
      targetLabel: '管理员会话',
      summary: `管理员登录失败（${reason}）`,
      detail: { error: reason },
      requestHeaders: c.req.raw.headers,
    });
    return c.json({ error: '管理员密码不正确' }, 401);
  }
  const token = await createSessionToken(c.env);
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const isHttps = proto === 'https' || new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildSessionCookie(token, isHttps));

  await recordAdminAuditLog(c.env.DB, {
    category: 'auth',
    action: 'auth.login',
    status: 'success',
    targetType: 'session',
    targetLabel: '管理员会话',
    summary: '管理员登录成功',
    detail: { meta: { secureCookie: isHttps } },
    requestHeaders: c.req.raw.headers,
  });

  return c.json({ ok: true, isAdmin: true });
});

authRoutes.post('/logout', async (c) => {
  const wasAdmin = c.get('isAdmin');
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const isHttps = proto === 'https' || new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', buildClearSessionCookie(isHttps));

  if (wasAdmin) {
    await recordAdminAuditLog(c.env.DB, {
      category: 'auth',
      action: 'auth.logout',
      status: 'success',
      targetType: 'session',
      targetLabel: '管理员会话',
      summary: '管理员退出登录',
      requestHeaders: c.req.raw.headers,
    });
  }

  return c.json({ ok: true, isAdmin: false });
});
