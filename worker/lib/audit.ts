import type {
  AdminAuditAction,
  AdminAuditCategory,
  AdminAuditChangeItem,
  AdminAuditDetail,
  AdminAuditLogDTO,
  AdminAuditLogListResponse,
  AdminAuditStatus,
} from '../../shared/types';

export const ADMIN_AUDIT_CATEGORIES: readonly AdminAuditCategory[] = [
  'auth',
  'clan',
  'config',
  'member',
  'discovered',
  'sync',
] as const;

export const ADMIN_AUDIT_STATUSES: readonly AdminAuditStatus[] = [
  'success',
  'failed',
  'partial',
] as const;

export const CATEGORY_LABELS: Record<AdminAuditCategory, string> = {
  auth: '登录审计',
  clan: '战队管理',
  config: '配置调整',
  member: '成员管理',
  discovered: '队友发现',
  sync: '数据同步',
};

export const ACTION_LABELS: Record<AdminAuditAction, string> = {
  'auth.login': '管理员登录',
  'auth.login_failed': '登录失败',
  'auth.logout': '退出登录',
  'clan.create': '新增战队',
  'clan.update': '编辑战队资料',
  'clan.delete': '删除战队',
  'clan.detect': '自动识别绑定战队',
  'clan.bind': '手动绑定战队',
  'config.update': '修改阈值与权重',
  'member.import': '批量导入成员',
  'member.update': '更新成员配置',
  'member.batch_update': '批量更新成员配置',
  'member.delete': '移出监控名单',
  'member.batch_delete': '批量移出监控名单',
  'discovered.check': '检测疑似队友归属',
  'discovered.adopt': '采纳发现队友',
  'discovered.batch_adopt': '批量采纳发现队友',
  'discovered.dismiss': '忽略疑似队友',
  'discovered.batch_dismiss': '批量忽略疑似队友',
  'sync.trigger': '手动触发同步',
  'markers.sync': '同步战术地图点位',
  'markers.config': '调整地图点位同步设置',
};

export const STATUS_LABELS: Record<AdminAuditStatus, string> = {
  success: '成功',
  failed: '失败',
  partial: '部分完成',
};

export interface RequestAuditMeta {
  ipAddress: string;
  userAgent: string;
}

export function normalizeIpAddress(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  const first = value.split(',')[0]?.trim() ?? '';
  const stripped = first.startsWith('::ffff:') ? first.slice(7) : first;
  return stripped.slice(0, 64);
}

export function extractRequestAuditMeta(headers: Headers): RequestAuditMeta {
  const ipAddress =
    normalizeIpAddress(headers.get('cf-connecting-ip')) ||
    normalizeIpAddress(headers.get('x-forwarded-for')) ||
    normalizeIpAddress(headers.get('x-real-ip'));
  const userAgent = String(headers.get('user-agent') ?? '')
    .trim()
    .slice(0, 240);
  return { ipAddress, userAgent };
}

export function diffAuditFields(items: AdminAuditChangeItem[]): AdminAuditChangeItem[] {
  return items.filter((item) => item.before !== item.after);
}

export interface RecordAuditLogInput {
  managedClanId?: number | null;
  clanName?: string;
  category: AdminAuditCategory;
  action: AdminAuditAction | string;
  status?: AdminAuditStatus;
  targetType?: string;
  targetId?: string;
  targetLabel?: string;
  summary: string;
  detail?: AdminAuditDetail;
  requestHeaders?: Headers;
  ipAddress?: string;
  userAgent?: string;
  createdAt?: string;
}

export async function recordAdminAuditLog(
  db: D1Database,
  input: RecordAuditLogInput
): Promise<void> {
  try {
    const reqMeta = input.requestHeaders ? extractRequestAuditMeta(input.requestHeaders) : null;
    const ipAddress = input.ipAddress ?? reqMeta?.ipAddress ?? '';
    const userAgent = input.userAgent ?? reqMeta?.userAgent ?? '';
    const createdAt = input.createdAt ?? new Date().toISOString();
    const detailJson = JSON.stringify(input.detail ?? {});

    await db
      .prepare(
        `INSERT INTO admin_audit_logs
          (managed_clan_id, clan_name, category, action, status,
           target_type, target_id, target_label, summary, detail_json,
           ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        input.managedClanId ?? null,
        (input.clanName ?? '').trim().slice(0, 120),
        input.category,
        input.action,
        input.status ?? 'success',
        (input.targetType ?? '').slice(0, 40),
        (input.targetId ?? '').slice(0, 120),
        (input.targetLabel ?? '').slice(0, 160),
        input.summary.slice(0, 500),
        detailJson,
        ipAddress.slice(0, 64),
        userAgent.slice(0, 240),
        createdAt
      )
      .run();
  } catch (err) {
    console.error('[audit] failed to record admin audit log:', err);
  }
}

interface AuditLogDbRow {
  id: number;
  managed_clan_id: number | null;
  clan_name: string;
  category: string;
  action: string;
  status: string;
  target_type: string;
  target_id: string;
  target_label: string;
  summary: string;
  detail_json: string;
  ip_address: string;
  user_agent: string;
  created_at: string;
}

function parseDetailJson(raw: string): AdminAuditDetail {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as AdminAuditDetail;
    }
    return {};
  } catch {
    return {};
  }
}

function mapRowToDto(row: AuditLogDbRow): AdminAuditLogDTO {
  const category = (ADMIN_AUDIT_CATEGORIES as readonly string[]).includes(row.category)
    ? (row.category as AdminAuditCategory)
    : 'clan';
  const status = (ADMIN_AUDIT_STATUSES as readonly string[]).includes(row.status)
    ? (row.status as AdminAuditStatus)
    : 'success';

  return {
    id: row.id,
    managedClanId: row.managed_clan_id,
    clanName: row.clan_name || '',
    category,
    action: row.action,
    status,
    targetType: row.target_type || '',
    targetId: row.target_id || '',
    targetLabel: row.target_label || '',
    summary: row.summary,
    detail: parseDetailJson(row.detail_json),
    ipAddress: row.ip_address || '',
    userAgent: row.user_agent || '',
    createdAt: row.created_at,
  };
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

export interface AuditLogFilterParams {
  managedClanId?: number;
  category?: AdminAuditCategory | 'all';
  status?: AdminAuditStatus | 'all';
  q?: string;
}

function buildWhereClause(
  filters: AuditLogFilterParams,
  options?: { includeCategory?: boolean }
): { whereSql: string; bindings: unknown[] } {
  const clauses: string[] = [];
  const bindings: unknown[] = [];

  if (filters.managedClanId !== undefined) {
    clauses.push('managed_clan_id = ?');
    bindings.push(filters.managedClanId);
  }

  if (
    options?.includeCategory !== false &&
    filters.category &&
    filters.category !== 'all' &&
    (ADMIN_AUDIT_CATEGORIES as readonly string[]).includes(filters.category)
  ) {
    clauses.push('category = ?');
    bindings.push(filters.category);
  }

  if (
    filters.status &&
    filters.status !== 'all' &&
    (ADMIN_AUDIT_STATUSES as readonly string[]).includes(filters.status)
  ) {
    clauses.push('status = ?');
    bindings.push(filters.status);
  }

  const q = (filters.q ?? '').trim();
  if (q) {
    const pattern = `%${escapeLikePattern(q)}%`;
    clauses.push(
      `(summary LIKE ? ESCAPE '\\' OR target_label LIKE ? ESCAPE '\\' OR target_id LIKE ? ESCAPE '\\' OR clan_name LIKE ? ESCAPE '\\' OR ip_address LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\')`
    );
    bindings.push(pattern, pattern, pattern, pattern, pattern, pattern);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    bindings,
  };
}

export interface QueryAuditLogsParams extends AuditLogFilterParams {
  limit?: number;
  offset?: number;
}

export async function queryAdminAuditLogs(
  db: D1Database,
  params: QueryAuditLogsParams
): Promise<AdminAuditLogListResponse> {
  const limit = Math.max(1, Math.min(100, Math.round(Number(params.limit ?? 20)) || 20));
  const offset = Math.max(0, Math.round(Number(params.offset ?? 0)) || 0);

  const mainFilter = buildWhereClause(params, { includeCategory: true });
  const countFilter = buildWhereClause(params, { includeCategory: false });

  const [totalRow, rowsRes, catRes] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM admin_audit_logs ${mainFilter.whereSql}`)
      .bind(...mainFilter.bindings)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT * FROM admin_audit_logs ${mainFilter.whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`
      )
      .bind(...mainFilter.bindings, limit, offset)
      .all<AuditLogDbRow>(),
    db
      .prepare(
        `SELECT category, COUNT(*) AS cnt FROM admin_audit_logs ${countFilter.whereSql} GROUP BY category`
      )
      .bind(...countFilter.bindings)
      .all<{ category: string; cnt: number }>(),
  ]);

  const categoryCounts: Record<AdminAuditCategory | 'all', number> = {
    all: 0,
    auth: 0,
    clan: 0,
    config: 0,
    member: 0,
    discovered: 0,
    sync: 0,
  };

  for (const row of catRes.results ?? []) {
    const cnt = Number(row.cnt ?? 0);
    categoryCounts.all += cnt;
    if ((ADMIN_AUDIT_CATEGORIES as readonly string[]).includes(row.category)) {
      categoryCounts[row.category as AdminAuditCategory] = cnt;
    }
  }

  const total = Number(totalRow?.cnt ?? 0);
  const items = (rowsRes.results ?? []).map(mapRowToDto);

  return {
    items,
    total,
    limit,
    offset,
    hasMore: offset + items.length < total,
    categoryCounts,
  };
}

export async function exportAdminAuditLogs(
  db: D1Database,
  params: AuditLogFilterParams & { maxRows?: number }
): Promise<{ items: AdminAuditLogDTO[]; total: number }> {
  const maxRows = Math.max(1, Math.min(5000, Math.round(Number(params.maxRows ?? 2000)) || 2000));
  const filter = buildWhereClause(params, { includeCategory: true });

  const [totalRow, rowsRes] = await Promise.all([
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM admin_audit_logs ${filter.whereSql}`)
      .bind(...filter.bindings)
      .first<{ cnt: number }>(),
    db
      .prepare(`SELECT * FROM admin_audit_logs ${filter.whereSql} ORDER BY id DESC LIMIT ?`)
      .bind(...filter.bindings, maxRows)
      .all<AuditLogDbRow>(),
  ]);

  return {
    items: (rowsRes.results ?? []).map(mapRowToDto),
    total: Number(totalRow?.cnt ?? 0),
  };
}

function formatChangeVal(val: string | number | boolean | null): string {
  if (val === null || val === '') return '空';
  if (typeof val === 'boolean') return val ? '是' : '否';
  return String(val);
}

function formatDetailForCsv(detail: AdminAuditDetail): string {
  const parts: string[] = [];
  if (detail.changes && detail.changes.length > 0) {
    parts.push(
      detail.changes
        .map((c) => `${c.label}: ${formatChangeVal(c.before)} -> ${formatChangeVal(c.after)}`)
        .join('; ')
    );
  }
  if (detail.error) {
    parts.push(`错误: ${detail.error}`);
  }
  if (detail.meta && Object.keys(detail.meta).length > 0) {
    parts.push(JSON.stringify(detail.meta));
  }
  return parts.join(' | ');
}

function escapeCsvCell(value: unknown, sanitizeFormula = false): string {
  let str = String(value ?? '');
  if (sanitizeFormula && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

function formatShanghaiIso(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const shifted = new Date(ms + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(
    shifted.getUTCDate()
  )} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`;
}

export function formatAuditLogsCsv(items: AdminAuditLogDTO[]): string {
  const header = [
    'ID',
    '时间(UTC+8)',
    'ISO时间',
    '战队范围',
    '分类',
    '操作动作',
    '状态',
    '目标类型',
    '目标名称',
    '目标ID',
    '操作摘要',
    '变更与详情',
    '来源IP',
    'User-Agent',
  ].join(',');

  const rows = items.map((item) =>
    [
      escapeCsvCell(item.id),
      escapeCsvCell(formatShanghaiIso(item.createdAt)),
      escapeCsvCell(item.createdAt),
      escapeCsvCell(item.clanName || (item.managedClanId === null ? '全站' : `#${item.managedClanId}`), true),
      escapeCsvCell(CATEGORY_LABELS[item.category] ?? item.category),
      escapeCsvCell(ACTION_LABELS[item.action as AdminAuditAction] ?? item.action),
      escapeCsvCell(STATUS_LABELS[item.status] ?? item.status),
      escapeCsvCell(item.targetType),
      escapeCsvCell(item.targetLabel, true),
      escapeCsvCell(item.targetId, true),
      escapeCsvCell(item.summary, true),
      escapeCsvCell(formatDetailForCsv(item.detail), true),
      escapeCsvCell(item.ipAddress),
      escapeCsvCell(item.userAgent, true),
    ].join(',')
  );

  return `\uFEFF${[header, ...rows].join('\n')}`;
}
