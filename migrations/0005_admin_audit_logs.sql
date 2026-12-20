-- Admin operation audit logs (read-only trail, strictly admin-only)

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  managed_clan_id INTEGER,
  clan_name TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'success',
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  target_label TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON admin_audit_logs(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_clan_created
  ON admin_audit_logs(managed_clan_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_category_created
  ON admin_audit_logs(category, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
  ON admin_audit_logs(action, created_at DESC, id DESC);
