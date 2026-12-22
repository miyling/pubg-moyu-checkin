-- Asymmetric debounce state for left -> in_clan transitions.
-- Protects against PUBG /players API multi-replica stale clanId cache flapping after kicks or leaves.
ALTER TABLE members ADD COLUMN clan_rejoin_streak INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN clan_rejoin_since TEXT;
