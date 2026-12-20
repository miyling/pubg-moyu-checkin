-- Per-match squad/roster participant stats cache (stores only rosters containing tracked members)

CREATE TABLE IF NOT EXISTS match_roster_members (
  match_id TEXT NOT NULL,
  roster_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  player_name TEXT NOT NULL DEFAULT '',
  kills INTEGER NOT NULL DEFAULT 0,
  assists INTEGER NOT NULL DEFAULT 0,
  dbnos INTEGER NOT NULL DEFAULT 0,
  headshot_kills INTEGER NOT NULL DEFAULT 0,
  revives INTEGER NOT NULL DEFAULT 0,
  damage_dealt REAL NOT NULL DEFAULT 0,
  time_survived INTEGER NOT NULL DEFAULT 0,
  longest_kill REAL NOT NULL DEFAULT 0,
  win_place INTEGER NOT NULL DEFAULT 0,
  death_type TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (match_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_mrm_match_roster
  ON match_roster_members(match_id, roster_id);
