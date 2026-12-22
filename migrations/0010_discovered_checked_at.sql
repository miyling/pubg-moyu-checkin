-- Track when each discovered teammate's live clanId was last verified so checks rotate across
-- every candidate (including players currently without a clan whose detected_clan_id stays empty).
ALTER TABLE discovered_teammates ADD COLUMN checked_at TEXT;

UPDATE discovered_teammates
SET checked_at = last_played_at
WHERE detected_clan_id != '' AND checked_at IS NULL;
