-- Track when a member was confirmed in the bound clan so newly joined/imported/adopted members
-- are shielded from PUBG /players multi-replica stale empty/old clanId cache during initial convergence.
ALTER TABLE members ADD COLUMN clan_joined_at TEXT;

UPDATE members
SET clan_joined_at = first_seen_at
WHERE clan_status = 'in_clan' AND clan_joined_at IS NULL;
