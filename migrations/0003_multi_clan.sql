-- Multi-Clan Support Migration
-- Migrates existing single-clan data cleanly into Clan #1 (default) with zero data loss.

-- 1. Global PUBG API rate-limit state (shared across all managed clans)
CREATE TABLE IF NOT EXISTS api_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rate_limit_limit INTEGER NOT NULL DEFAULT 10,
  rate_limit_remaining INTEGER,
  rate_limit_reset INTEGER,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO api_state (id, rate_limit_limit, rate_limit_remaining, rate_limit_reset, updated_at)
SELECT 1, rate_limit_limit, rate_limit_remaining, rate_limit_reset, updated_at
FROM clan_config
WHERE id = 1;

INSERT OR IGNORE INTO api_state (id, updated_at) VALUES (1, datetime('now'));

-- 2. Managed clans table (each clan has its own PUBG binding, shard, thresholds & scoring weights)
CREATE TABLE IF NOT EXISTS clans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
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
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO clans (
  id, slug, clan_id, clan_name, clan_tag, clan_level, clan_member_count, clan_synced_at,
  shard, active_days_threshold, warning_days_threshold, critical_days_threshold,
  score_match_weight, score_hour_weight, score_squad_bonus,
  sort_order, is_default, created_at, updated_at
)
SELECT
  1, 'clan-1', clan_id, clan_name, clan_tag, clan_level, clan_member_count, clan_synced_at,
  shard, active_days_threshold, warning_days_threshold, critical_days_threshold,
  score_match_weight, score_hour_weight, score_squad_bonus,
  0, 1, updated_at, updated_at
FROM clan_config
WHERE id = 1;

INSERT OR IGNORE INTO clans (id, slug, is_default, created_at, updated_at)
VALUES (1, 'clan-1', 1, datetime('now'), datetime('now'));

CREATE INDEX IF NOT EXISTS idx_clans_order ON clans(is_default DESC, sort_order ASC, id ASC);

DROP TABLE IF EXISTS clan_config;

-- 3. Rebuild members with composite PK (managed_clan_id, account_id) for strict per-clan isolation
CREATE TABLE IF NOT EXISTS members_v2 (
  managed_clan_id INTEGER NOT NULL DEFAULT 1,
  account_id TEXT NOT NULL,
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
  updated_at TEXT NOT NULL,
  PRIMARY KEY (managed_clan_id, account_id)
);

INSERT INTO members_v2 (
  managed_clan_id, account_id, current_name, previous_names, nickname, role,
  is_exempt, exempt_reason, exempt_until, clan_id, clan_status, ban_type,
  last_match_id, last_match_at, first_seen_at, last_synced_at, last_sync_error,
  created_at, updated_at
)
SELECT
  1, account_id, current_name, previous_names, nickname, role,
  is_exempt, exempt_reason, exempt_until, clan_id, clan_status, ban_type,
  last_match_id, last_match_at, first_seen_at, last_synced_at, last_sync_error,
  created_at, updated_at
FROM members;

DROP TABLE members;
ALTER TABLE members_v2 RENAME TO members;

CREATE INDEX IF NOT EXISTS idx_members_clan_synced ON members(managed_clan_id, last_synced_at ASC);
CREATE INDEX IF NOT EXISTS idx_members_synced_at ON members(last_synced_at ASC);
CREATE INDEX IF NOT EXISTS idx_members_account ON members(account_id);
CREATE INDEX IF NOT EXISTS idx_members_clan_last_match ON members(managed_clan_id, last_match_at ASC);

-- 4. Track which clan queued pending matches (matches table remains global for deduplication)
ALTER TABLE matches ADD COLUMN source_clan_id INTEGER;
UPDATE matches SET source_clan_id = 1 WHERE source_clan_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_matches_clan_queue ON matches(source_clan_id, status, priority DESC, discovered_at DESC);

-- 5. Scope clan_events strictly per managed_clan_id and namespace dedupe_key
ALTER TABLE clan_events ADD COLUMN managed_clan_id INTEGER NOT NULL DEFAULT 1;
UPDATE clan_events
SET dedupe_key = 'c1:' || dedupe_key
WHERE dedupe_key IS NOT NULL AND dedupe_key NOT GLOB 'c[0-9]*:*';
CREATE INDEX IF NOT EXISTS idx_events_clan_occurred ON clan_events(managed_clan_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_events_clan_type ON clan_events(managed_clan_id, event_type, occurred_at DESC);

-- 6. Rebuild discovered_teammates with composite PK (managed_clan_id, account_id)
CREATE TABLE IF NOT EXISTS discovered_teammates_v2 (
  managed_clan_id INTEGER NOT NULL DEFAULT 1,
  account_id TEXT NOT NULL,
  last_name TEXT NOT NULL,
  matches_with_clan INTEGER NOT NULL DEFAULT 1,
  last_played_at TEXT NOT NULL,
  sample_clan_mates TEXT NOT NULL DEFAULT '[]',
  detected_clan_id TEXT NOT NULL DEFAULT '',
  dismissed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (managed_clan_id, account_id)
);

INSERT INTO discovered_teammates_v2 (
  managed_clan_id, account_id, last_name, matches_with_clan,
  last_played_at, sample_clan_mates, detected_clan_id, dismissed
)
SELECT
  1, account_id, last_name, matches_with_clan,
  last_played_at, sample_clan_mates, detected_clan_id, dismissed
FROM discovered_teammates;

DROP TABLE discovered_teammates;
ALTER TABLE discovered_teammates_v2 RENAME TO discovered_teammates;

CREATE INDEX IF NOT EXISTS idx_discovered_clan ON discovered_teammates(managed_clan_id, dismissed, matches_with_clan DESC);

-- 7. Annotate sync_runs with optional managed_clan_id (NULL = global cron sync across all clans)
ALTER TABLE sync_runs ADD COLUMN managed_clan_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_sync_runs_clan ON sync_runs(managed_clan_id, id DESC);
