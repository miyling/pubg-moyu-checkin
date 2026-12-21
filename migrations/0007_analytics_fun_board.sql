-- Per-clan Fun Leaderboard visibility toggle (enabled by default)

ALTER TABLE clans ADD COLUMN show_fun_board INTEGER NOT NULL DEFAULT 1;
