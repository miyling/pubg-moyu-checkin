-- Runtime Tactical Map Markers Cache & Scheduled Sync State

CREATE TABLE IF NOT EXISTS tactical_map_markers_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
  sync_interval_hours INTEGER NOT NULL DEFAULT 24,
  custom_source_url TEXT NOT NULL DEFAULT '',
  source_mode TEXT NOT NULL DEFAULT 'builtin',
  source_summary TEXT NOT NULL DEFAULT '内置静态点位包',
  content_hash TEXT NOT NULL DEFAULT '',
  marker_count INTEGER NOT NULL DEFAULT 0,
  markers_json TEXT NOT NULL DEFAULT '',
  last_checked_at TEXT,
  last_synced_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'builtin',
  last_message TEXT NOT NULL DEFAULT '当前使用内置静态点位数据',
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO tactical_map_markers_state (id, updated_at)
VALUES (1, datetime('now'));
