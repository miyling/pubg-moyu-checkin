-- PUBG Clan Activity System — Cloudflare D1 Initial Schema

CREATE TABLE IF NOT EXISTS clan_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  clan_id TEXT NOT NULL DEFAULT '',
  clan_name TEXT NOT NULL DEFAULT '我的战队',
  clan_tag TEXT NOT NULL DEFAULT '',
  clan_level INTEGER NOT NULL DEFAULT 0,
  clan_member_count INTEGER NOT NULL DEFAULT 0,
  clan_synced_at TEXT,
  shard TEXT NOT NULL DEFAULT 'steam',
  active_days_threshold INTEGER NOT NULL DEFAULT 3,
  warning_days_threshold INTEGER NOT NULL DEFAULT 10,
  critical_days_threshold INTEGER NOT NULL DEFAULT 30,
  score_match_weight REAL NOT NULL DEFAULT 4,
  score_hour_weight REAL NOT NULL DEFAULT 6,
  score_squad_bonus REAL NOT NULL DEFAULT 3,
  rate_limit_limit INTEGER NOT NULL DEFAULT 10,
  rate_limit_remaining INTEGER,
  rate_limit_reset INTEGER,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO clan_config (id, updated_at) VALUES (1, datetime('now'));

CREATE TABLE IF NOT EXISTS members (
  account_id TEXT PRIMARY KEY,
  current_name TEXT NOT NULL,
  previous_names TEXT NOT NULL DEFAULT '[]',
  nickname TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',
  is_exempt INTEGER NOT NULL DEFAULT 0,
  exempt_reason TEXT NOT NULL DEFAULT '',
  exempt_until TEXT NOT NULL DEFAULT '',
  clan_id TEXT NOT NULL DEFAULT '',
  clan_status TEXT NOT NULL DEFAULT 'unknown',
  ban_type TEXT NOT NULL DEFAULT 'Innocent',
  last_match_id TEXT,
  last_match_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_synced_at TEXT,
  last_sync_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_members_synced_at ON members(last_synced_at ASC);
CREATE INDEX IF NOT EXISTS idx_members_last_match ON members(last_match_at ASC);

CREATE TABLE IF NOT EXISTS matches (
  match_id TEXT PRIMARY KEY,
  shard TEXT NOT NULL DEFAULT 'steam',
  status TEXT NOT NULL DEFAULT 'pending',
  priority INTEGER NOT NULL DEFAULT 0,
  created_at TEXT,
  duration INTEGER NOT NULL DEFAULT 0,
  game_mode TEXT NOT NULL DEFAULT '',
  match_type TEXT NOT NULL DEFAULT '',
  map_name TEXT NOT NULL DEFAULT '',
  is_custom INTEGER NOT NULL DEFAULT 0,
  is_valid_activity INTEGER NOT NULL DEFAULT 1,
  clan_member_count INTEGER NOT NULL DEFAULT 0,
  clan_squad_match INTEGER NOT NULL DEFAULT 0,
  discovered_at TEXT NOT NULL,
  fetched_at TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_matches_queue ON matches(status, priority DESC, discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_created_at ON matches(created_at DESC);

CREATE TABLE IF NOT EXISTS member_matches (
  match_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  match_created_at TEXT NOT NULL,
  match_date TEXT NOT NULL,
  game_mode TEXT NOT NULL DEFAULT '',
  match_type TEXT NOT NULL DEFAULT '',
  map_name TEXT NOT NULL DEFAULT '',
  is_valid_activity INTEGER NOT NULL DEFAULT 1,
  roster_id TEXT NOT NULL DEFAULT '',
  clan_teammates TEXT NOT NULL DEFAULT '[]',
  is_clan_squad INTEGER NOT NULL DEFAULT 0,
  time_survived INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  damage_dealt REAL NOT NULL DEFAULT 0,
  win_place INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_mm_account_time ON member_matches(account_id, match_created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mm_time ON member_matches(match_created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mm_date ON member_matches(match_date DESC);

CREATE TABLE IF NOT EXISTS clan_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT UNIQUE,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  account_id TEXT,
  actor_names TEXT NOT NULL DEFAULT '[]',
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  meta_json TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_occurred ON clan_events(occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_events_type ON clan_events(event_type, occurred_at DESC);

CREATE TABLE IF NOT EXISTS discovered_teammates (
  account_id TEXT PRIMARY KEY,
  last_name TEXT NOT NULL,
  matches_with_clan INTEGER NOT NULL DEFAULT 1,
  last_played_at TEXT NOT NULL,
  sample_clan_mates TEXT NOT NULL DEFAULT '[]',
  detected_clan_id TEXT NOT NULL DEFAULT '',
  dismissed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger_type TEXT NOT NULL,
  players_synced INTEGER NOT NULL DEFAULT 0,
  matches_queued INTEGER NOT NULL DEFAULT 0,
  matches_fetched INTEGER NOT NULL DEFAULT 0,
  events_created INTEGER NOT NULL DEFAULT 0,
  rate_limit_remaining INTEGER,
  status TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);
