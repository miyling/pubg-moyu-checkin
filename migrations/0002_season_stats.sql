-- PUBG Season Catalog & Member Season/Ranked/Lifetime Stats Cache

CREATE TABLE IF NOT EXISTS pubg_seasons (
  season_id TEXT PRIMARY KEY,
  shard TEXT NOT NULL DEFAULT 'steam',
  season_number INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0,
  is_offseason INTEGER NOT NULL DEFAULT 0,
  has_ranked INTEGER NOT NULL DEFAULT 1,
  synced_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pubg_seasons_shard_num
  ON pubg_seasons(shard, is_current DESC, season_number DESC);

CREATE TABLE IF NOT EXISTS member_season_stats (
  account_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  shard TEXT NOT NULL DEFAULT 'steam',
  is_final INTEGER NOT NULL DEFAULT 0,
  normal_json TEXT NOT NULL DEFAULT '{}',
  ranked_json TEXT NOT NULL DEFAULT '{}',
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (account_id, season_id)
);

CREATE INDEX IF NOT EXISTS idx_member_season_stats_season_fetched
  ON member_season_stats(season_id, fetched_at ASC);
