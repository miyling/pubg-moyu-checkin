-- Per-Clan Sync Timestamp & Run Isolation
-- 1. Track each clan's real last synced timestamp independently on `clans.last_synced_at`.
-- 2. Track which managed clans each sync step actually touched on `sync_runs.touched_clan_ids`.
-- 3. Attribute legacy pre-multi-clan `sync_runs` to the initial clan so historical logs never leak.

ALTER TABLE clans ADD COLUMN last_synced_at TEXT;

ALTER TABLE sync_runs ADD COLUMN touched_clan_ids TEXT NOT NULL DEFAULT '[]';

-- Attribute pre-multi-clan sync_runs (finished before any second clan existed) to the initial clan
UPDATE sync_runs
SET managed_clan_id = (SELECT id FROM clans ORDER BY id ASC LIMIT 1)
WHERE managed_clan_id IS NULL
  AND EXISTS (SELECT 1 FROM clans)
  AND NOT EXISTS (
    SELECT 1 FROM clans c2
    WHERE c2.id != (SELECT id FROM clans ORDER BY id ASC LIMIT 1)
      AND c2.created_at <= sync_runs.finished_at
  );

-- Populate touched_clan_ids for all clan-scoped sync runs
UPDATE sync_runs
SET touched_clan_ids = '[' || managed_clan_id || ']'
WHERE managed_clan_id IS NOT NULL
  AND (touched_clan_ids IS NULL OR touched_clan_ids = '' OR touched_clan_ids = '[]');

-- Backfill each clan's independent last_synced_at from its own sync runs (or post-creation member syncs)
UPDATE clans
SET last_synced_at = COALESCE(
  (
    SELECT MAX(sr.finished_at)
    FROM sync_runs sr
    WHERE sr.managed_clan_id = clans.id
      AND (
        sr.status = 'ok'
        OR (sr.status = 'partial' AND (sr.players_synced > 0 OR sr.matches_fetched > 0))
      )
  ),
  (
    SELECT MAX(m.last_synced_at)
    FROM members m
    WHERE m.managed_clan_id = clans.id
      AND m.last_synced_at IS NOT NULL
      AND m.last_synced_at > clans.created_at
  )
)
WHERE last_synced_at IS NULL;
