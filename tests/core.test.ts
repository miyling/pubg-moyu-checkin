import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  isExemptionActive,
  isExemptionExpired,
  selectPurgeCandidates,
} from '../shared/member-exemption';
import type {
  AdminAuditLogListResponse,
  DashboardPayload,
  DiscoveredTeammateDTO,
  MatchRosterDTO,
  MemberDetailDTO,
  MemberSummaryDTO,
  SyncRunDTO,
} from '../shared/types';
import { createSqliteD1 } from '../server/d1-sqlite';
import type { WorkerEnv } from '../worker/env';
import { app } from '../worker/index';
import {
  createSessionToken,
  parseCookie,
  SESSION_COOKIE_NAME,
  timingSafeEqual,
  verifyAdminPassword,
  verifySessionToken,
} from '../worker/lib/auth';
import type { ClanDbRow } from '../worker/lib/clans';
import { getMapLabel, toShanghaiDateString } from '../worker/lib/maps';
import { parseMatchPayload, parseRateLimitHeaders, type ParsedMatch } from '../worker/lib/pubg';
import { getMemberMatchRoster } from '../worker/lib/rosters';
import {
  classifyActivityStatus,
  computeContributionScore,
  computeInactiveTiming,
  evaluateComebackGap,
  isBattleRoyaleWinEligible,
  isValidActivityMatch,
} from '../worker/lib/scoring';
import {
  formatPubgTier,
  parseNormalModeStats,
  parseRankedModeStats,
} from '../worker/lib/seasons';
import {
  CLAN_JOIN_GRACE_MS,
  CLAN_REJOIN_MIN_DURATION_MS,
  CLAN_REJOIN_MIN_STREAK,
  evaluateClanMembershipTransition,
  ingestParsedMatch,
  runSyncStep,
  type TrackedMemberMatchRef,
} from '../worker/lib/sync';

describe('scoring & activity classification', () => {
  const thresholds = {
    activeDaysThreshold: 3,
    warningDaysThreshold: 7,
    criticalDaysThreshold: 14,
  };

  it('classifies inactivity tiers accurately including beyond 14d', () => {
    expect(classifyActivityStatus(null, thresholds)).toBe('unknown');
    expect(classifyActivityStatus(0.5, thresholds)).toBe('active');
    expect(classifyActivityStatus(3, thresholds)).toBe('active');
    expect(classifyActivityStatus(5.2, thresholds)).toBe('warning');
    expect(classifyActivityStatus(10.5, thresholds)).toBe('inactive');
    expect(classifyActivityStatus(28, thresholds)).toBe('critical');
  });

  it('computes contribution score decomposition', () => {
    const score = computeContributionScore(20, 10.5, 12, {
      scoreMatchWeight: 4,
      scoreHourWeight: 6,
      scoreSquadBonus: 3,
    });
    expect(score).toEqual({
      total: 179,
      matchPts: 80,
      hourPts: 63,
      squadPts: 36,
    });
  });

  it('excludes training and tutorial runs from valid clan activity, and excludes TDM from Chicken Dinner', () => {
    expect(isValidActivityMatch('official', 'Baltic_Main')).toBe(true);
    expect(isValidActivityMatch('competitive', 'Desert_Main')).toBe(true);
    expect(isValidActivityMatch('tutorialatoz', 'Range_Main')).toBe(false);
    expect(isValidActivityMatch('official', 'Range_Main')).toBe(false);
    expect(isBattleRoyaleWinEligible('official', 'squad-fpp')).toBe(true);
    expect(isBattleRoyaleWinEligible('competitive', 'squad')).toBe(true);
    expect(isBattleRoyaleWinEligible('arcade', 'tdm')).toBe(false);
    expect(isBattleRoyaleWinEligible('official', 'tdm')).toBe(false);
    expect(isBattleRoyaleWinEligible('event', 'mordor-fpp')).toBe(false);
  });

  it('computes inactive hours/days and firstSeenDaysAgo cleanly', () => {
    const now = new Date('2026-12-20T12:00:00Z').getTime();
    const t = computeInactiveTiming('2026-12-10T12:00:00Z', '2026-11-01T12:00:00Z', now);
    expect(t.inactiveDays).toBe(10);
    expect(t.inactiveHours).toBe(240);
    expect(t.firstSeenDaysAgo).toBe(49);

    const noMatch = computeInactiveTiming(null, '2026-12-01T12:00:00Z', now);
    expect(noMatch.inactiveDays).toBeNull();
    expect(noMatch.firstSeenDaysAgo).toBe(19);
  });

  it('prevents false comeback events during historical backfill and detects real comebacks', () => {
    // Historical match parsed out-of-order right after onboarding (match before firstSeenAt) -> must NOT fire
    expect(
      evaluateComebackGap({
        prevLastMatchAt: '2026-12-09T14:00:00Z',
        newMatchAt: '2026-12-19T16:49:38Z',
        firstSeenAt: '2026-12-20T12:49:00Z',
        warningDaysThreshold: 10,
      })
    ).toBeNull();

    // Match within 6h onboarding window -> must NOT fire
    expect(
      evaluateComebackGap({
        prevLastMatchAt: '2026-12-05T12:00:00Z',
        newMatchAt: '2026-12-20T15:00:00Z',
        firstSeenAt: '2026-12-20T12:49:00Z',
        warningDaysThreshold: 10,
      })
    ).toBeNull();

    // Real comeback: tracked since Nov 1, offline 12.5 days, plays brand-new match on Dec 20
    expect(
      evaluateComebackGap({
        prevLastMatchAt: '2026-12-08T00:00:00Z',
        newMatchAt: '2026-12-20T12:00:00Z',
        firstSeenAt: '2026-11-01T00:00:00Z',
        warningDaysThreshold: 10,
      })
    ).toBe(12.5);
  });
});

describe('PUBG match parser & helpers', () => {
  it('extracts rosters, skips bots, and identifies Chicken Dinner winners', () => {
    const raw = {
      data: {
        id: 'match-001',
        attributes: {
          createdAt: '2026-12-19T18:00:00Z',
          duration: 1620,
          gameMode: 'squad-fpp',
          matchType: 'official',
          mapName: 'Baltic_Main',
          isCustomMatch: false,
        },
      },
      included: [
        {
          type: 'roster',
          id: 'roster-win',
          attributes: { won: 'true' },
          relationships: {
            participants: { data: [{ id: 'p1' }, { id: 'p2' }, { id: 'p-bot' }] },
          },
        },
        {
          type: 'participant',
          id: 'p1',
          attributes: {
            stats: {
              playerId: 'account.p1',
              name: 'Squad_Kestrel',
              kills: 5,
              assists: 2,
              DBNOs: 4,
              headshotKills: 2,
              revives: 1,
              longestKill: 186.4,
              deathType: 'alive',
              damageDealt: 780.4,
              timeSurvived: 1620,
              winPlace: 1,
            },
          },
        },
        {
          type: 'participant',
          id: 'p2',
          attributes: {
            stats: {
              playerId: 'account.p2',
              name: 'Squad_Viper',
              kills: 6,
              assists: 1,
              damageDealt: 920,
              timeSurvived: 1620,
              winPlace: 1,
            },
          },
        },
        {
          type: 'participant',
          id: 'p-bot',
          attributes: {
            stats: {
              playerId: 'ai.99999',
              name: 'BotPlayer',
              kills: 0,
              winPlace: 1,
            },
          },
        },
      ],
    };

    const parsed = parseMatchPayload(raw);
    expect(parsed.matchId).toBe('match-001');
    expect(parsed.participants).toHaveLength(2);
    expect(parsed.participants[0].rosterId).toBe('roster-win');
    expect(parsed.participants[0].rosterWon).toBe(true);
    expect(parsed.participants[0].dbnos).toBe(4);
    expect(parsed.participants[0].headshotKills).toBe(2);
    expect(parsed.participants[0].revives).toBe(1);
    expect(parsed.participants[0].longestKill).toBeCloseTo(186.4);
    expect(parsed.participants[0].deathType).toBe('alive');
    expect(parsed.participants[1].accountId).toBe('account.p2');
  });

  it('parses rate limit headers and converts UTC+8 Shanghai dates', () => {
    const h = new Headers({
      'x-ratelimit-limit': '10',
      'x-ratelimit-remaining': '7',
      'x-ratelimit-reset': '1797712000',
    });
    expect(parseRateLimitHeaders(h)).toEqual({
      limit: 10,
      remaining: 7,
      reset: 1797712000,
    });
    expect(getMapLabel('Baltic_Main')).toBe('艾伦格');
    expect(getMapLabel('Hacienda_M_Main')).toBe('豪宅');
    expect(getMapLabel('Paradise_M_Main')).toBe('天堂度假村');
    expect(getMapLabel('Italy_TDM_Main')).toBe('意大利广场');
    // 2026-12-19T18:00:00Z is 2026-12-20 02:00 in Asia/Shanghai (UTC+8)
    expect(toShanghaiDateString('2026-12-19T18:00:00Z')).toBe('2026-12-20');
  });
});

describe('auth session signing & verification', () => {
  const mockEnv = {
    ADMIN_PASSWORD: 'secret-admin-password',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef',
  } as WorkerEnv;

  it('signs and verifies HMAC session tokens and rejects tampering or expiry', async () => {
    const now = 1_700_000_000;
    const token = await createSessionToken(mockEnv, now);
    expect(await verifySessionToken(mockEnv, token, now + 60)).toBe(true);
    expect(await verifySessionToken(mockEnv, `${token}x`, now + 60)).toBe(false);
    expect(await verifySessionToken(mockEnv, token, now + 60 * 60 * 24 * 8)).toBe(false);
  });

  it('verifies admin passwords in constant time and parses cookies', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(verifyAdminPassword(mockEnv, 'secret-admin-password')).toBe(true);
    expect(verifyAdminPassword(mockEnv, 'wrong')).toBe(false);
    expect(parseCookie('foo=1; moyu_admin_session=tok%2E123; bar=2', 'moyu_admin_session')).toBe(
      'tok.123'
    );
  });
});

describe('PUBG season, ranked, and lifetime stats parsing', () => {
  it('computes normal mode KD, KDA, ADR, win/top10/headshot rates and sorts by rounds', () => {
    const parsed = parseNormalModeStats({
      duo: {
        roundsPlayed: 67,
        wins: 9,
        top10s: 34,
        kills: 289,
        assists: 62,
        headshotKills: 91,
        damageDealt: 35080.77,
        longestKill: 502.9,
        timeSurvived: 61507,
      },
      squad: {
        roundsPlayed: 115,
        wins: 22,
        top10s: 72,
        kills: 334,
        assists: 109,
        headshotKills: 90,
        damageDealt: 42415.88,
        longestKill: 480.5,
        timeSurvived: 102984,
      },
      'solo-fpp': {
        roundsPlayed: 0,
        wins: 0,
        kills: 0,
      },
    });

    expect(parsed).toHaveLength(2);
    expect(parsed[0].mode).toBe('squad');
    expect(parsed[0].kd).toBe(3.59);
    expect(parsed[0].adr).toBe(369);
    expect(parsed[0].winRate).toBe(19.1);
    expect(parsed[1].mode).toBe('duo');
    expect(parsed[1].kd).toBe(4.98);
    expect(parsed[1].headshotRate).toBe(31.5);
  });

  it('computes ranked KD/KDA from kills/assists/deaths even when API returns 0 and formats tiers', () => {
    const parsed = parseRankedModeStats({
      squad: {
        currentTier: { tier: 'Platinum', subTier: '3' },
        currentRankPoint: 2350,
        bestTier: { tier: 'Master', subTier: '' },
        bestRankPoint: 3420,
        roundsPlayed: 36,
        wins: 3,
        kills: 26,
        assists: 13,
        deaths: 34,
        headshotKills: 13,
        damageDealt: 5829.34,
        avgRank: 6.78,
        top10Ratio: 0.7778,
        kda: 0,
        kdr: 0,
        avgSurvivalTime: 1061.8,
      },
    });

    expect(parsed).toHaveLength(1);
    expect(parsed[0].currentTierLabel).toBe('铂金 III');
    expect(parsed[0].bestTierLabel).toBe('大师');
    expect(parsed[0].kd).toBe(0.76);
    expect(parsed[0].kda).toBe(1.15);
    expect(parsed[0].adr).toBe(162);
    expect(parsed[0].top10Rate).toBe(77.8);
    expect(parsed[0].headshotRate).toBe(50);
    expect(formatPubgTier('Diamond', '2')).toBe('钻石 II');
    expect(formatPubgTier('Unranked')).toBe('未定级');
  });
});

describe('self-hosted SQLite D1 adapter & multi-clan migration', () => {
  it('applies migrations and supports D1-compatible prepare, bind, first, all, run, and batch', async () => {
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    try {
      const cfg = await db
        .prepare(
          'SELECT slug, clan_name, is_default, warning_days_threshold, critical_days_threshold FROM clans WHERE id = ?'
        )
        .bind(1)
        .first<{
          slug: string;
          clan_name: string;
          is_default: number;
          warning_days_threshold: number;
          critical_days_threshold: number;
        }>();
      expect(cfg).toEqual({
        slug: 'clan-1',
        clan_name: '我的战队',
        is_default: 1,
        warning_days_threshold: 10,
        critical_days_threshold: 30,
      });

      const apiState = await db
        .prepare('SELECT rate_limit_limit FROM api_state WHERE id = 1')
        .first<{ rate_limit_limit: number }>();
      expect(apiState).toEqual({ rate_limit_limit: 10 });

      const batchRes = await db.batch([
        db
          .prepare(
            `INSERT INTO pubg_seasons (season_id, shard, season_number, label, is_current, is_offseason, has_ranked, synced_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind('s44', 'steam', 44, '第 44 赛季', true, false, true, '2026-12-20T00:00:00Z'),
        db.prepare('SELECT season_id, is_current FROM pubg_seasons WHERE season_id = ?').bind('s44'),
      ]);
      expect(batchRes[0].meta.changes).toBe(1);
      expect(batchRes[1].results).toEqual([{ season_id: 's44', is_current: 1 }]);
    } finally {
      close();
    }
  });

  it('migrates legacy v1.0.0 single-clan data cleanly into Clan #1 with zero data loss', () => {
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec('PRAGMA foreign_keys = ON;');
      sqlite.exec(fs.readFileSync(path.join(migrationsDir, '0001_init.sql'), 'utf8'));
      sqlite.exec(fs.readFileSync(path.join(migrationsDir, '0002_season_stats.sql'), 'utf8'));

      // Populate legacy single-clan production rows
      sqlite
        .prepare(
          `UPDATE clan_config
           SET clan_id = 'clan.legacy1', clan_name = 'Legacy Squad', clan_tag = 'MY',
               clan_level = 12, clan_member_count = 42, warning_days_threshold = 7,
               rate_limit_remaining = 8
           WHERE id = 1`
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO members (account_id, current_name, first_seen_at, created_at, updated_at)
           VALUES ('account.old1', 'OldHero', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO clan_events (dedupe_key, event_type, title, occurred_at, created_at)
           VALUES ('win-m1-r1', 'chicken_dinner', 'OldHero 成功吃鸡！', '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z')`
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO discovered_teammates (account_id, last_name, matches_with_clan, last_played_at)
           VALUES ('account.stranger1', 'Stranger1', 3, '2026-12-10T00:00:00Z')`
        )
        .run();

      // Run 0003_multi_clan.sql
      sqlite.exec(fs.readFileSync(path.join(migrationsDir, '0003_multi_clan.sql'), 'utf8'));

      const clan1 = sqlite.prepare('SELECT * FROM clans WHERE id = 1').get() as Record<string, unknown>;
      expect(clan1.clan_id).toBe('clan.legacy1');
      expect(clan1.clan_name).toBe('Legacy Squad');
      expect(clan1.clan_tag).toBe('MY');
      expect(clan1.warning_days_threshold).toBe(7);
      expect(clan1.is_default).toBe(1);

      const apiState = sqlite.prepare('SELECT * FROM api_state WHERE id = 1').get() as Record<string, unknown>;
      expect(apiState.rate_limit_remaining).toBe(8);

      const migratedMember = sqlite
        .prepare('SELECT managed_clan_id, account_id, current_name FROM members')
        .get() as Record<string, unknown>;
      expect(migratedMember).toEqual({
        managed_clan_id: 1,
        account_id: 'account.old1',
        current_name: 'OldHero',
      });

      const migratedEvent = sqlite
        .prepare('SELECT managed_clan_id, dedupe_key FROM clan_events')
        .get() as Record<string, unknown>;
      expect(migratedEvent).toEqual({
        managed_clan_id: 1,
        dedupe_key: 'c1:win-m1-r1',
      });

      const migratedDisc = sqlite
        .prepare('SELECT managed_clan_id, account_id, matches_with_clan FROM discovered_teammates')
        .get() as Record<string, unknown>;
      expect(migratedDisc).toEqual({
        managed_clan_id: 1,
        account_id: 'account.stranger1',
        matches_with_clan: 3,
      });
    } finally {
      sqlite.close();
    }
  });
});

describe('multi-clan isolation, strict per-clan squad stats & CRUD API', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');

  async function createTestHarness() {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const env: WorkerEnv = {
      DB: db,
      ADMIN_PASSWORD: 'test-admin-password',
      SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      DEFAULT_SHARD: 'steam',
    };
    const token = await createSessionToken(env);
    const adminCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

    async function req(
      pathUrl: string,
      options?: { method?: string; body?: unknown; admin?: boolean }
    ) {
      const headers = new Headers();
      if (options?.body !== undefined) headers.set('Content-Type', 'application/json');
      if (options?.admin) headers.set('Cookie', adminCookie);
      return app.fetch(
        new Request(`http://localhost${pathUrl}`, {
          method: options?.method ?? 'GET',
          headers,
          body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        }),
        env
      );
    }

    return { db, env, close, req };
  }

  it('supports creating, updating, switching, and deleting clans with independent configs', async () => {
    const { close, req } = await createTestHarness();
    try {
      // Rename clan 1 & update slug
      const patch1 = await req('/api/admin/clans/1', {
        method: 'PATCH',
        admin: true,
        body: { clanName: '星辰一队', clanTag: 'ST1', slug: 'team-1' },
      });
      expect(patch1.status).toBe(200);

      // Cannot delete last remaining clan
      const delLast = await req('/api/admin/clans/1', { method: 'DELETE', admin: true });
      expect(delLast.status).toBe(400);

      // Create clan 2 manually
      const create2 = await req('/api/admin/clans', {
        method: 'POST',
        admin: true,
        body: { mode: 'manual', clanName: '星辰二队', clanTag: 'ST2', shard: 'kakao', slug: 'team-2' },
      });
      expect(create2.status).toBe(200);
      const create2Json = (await create2.json()) as { clan: { id: number; slug: string; shard: string } };
      expect(create2Json.clan.slug).toBe('team-2');
      expect(create2Json.clan.shard).toBe('kakao');

      // Duplicate slug rejected with 409
      const dupSlug = await req('/api/admin/clans', {
        method: 'POST',
        admin: true,
        body: { mode: 'manual', clanName: '星辰三队', slug: 'team-2' },
      });
      expect(dupSlug.status).toBe(409);

      // Update thresholds ONLY on clan 2
      const cfg2 = await req('/api/admin/config?clan=team-2', {
        method: 'PUT',
        admin: true,
        body: {
          activeDaysThreshold: 5,
          warningDaysThreshold: 14,
          criticalDaysThreshold: 45,
          scoreMatchWeight: 10,
          scoreHourWeight: 2,
          scoreSquadBonus: 8,
        },
      });
      expect(cfg2.status).toBe(200);

      // Verify clan 1 & clan 2 configs stay completely independent
      const dash1 = (await (await req('/api/dashboard?clan=team-1')).json()) as DashboardPayload;
      const dash2 = (await (await req('/api/dashboard?clan=team-2')).json()) as DashboardPayload;
      expect(dash1.clans).toHaveLength(2);
      expect(dash1.config.activeDaysThreshold).toBe(3);
      expect(dash1.config.scoreMatchWeight).toBe(4);
      expect(dash2.config.activeDaysThreshold).toBe(5);
      expect(dash2.config.warningDaysThreshold).toBe(14);
      expect(dash2.config.scoreMatchWeight).toBe(10);

      // Unknown clan returns 404
      const missingRes = await req('/api/dashboard?clan=does-not-exist');
      expect(missingRes.status).toBe(404);

      // Set clan 2 as default, then delete clan 2 -> clan 1 becomes default again
      await req(`/api/admin/clans/${create2Json.clan.id}`, {
        method: 'PATCH',
        admin: true,
        body: { isDefault: true },
      });
      const defaultBeforeDel = (await (await req('/api/dashboard')).json()) as DashboardPayload;
      expect(defaultBeforeDel.config.slug).toBe('team-2');

      const del2 = await req(`/api/admin/clans/${create2Json.clan.id}`, {
        method: 'DELETE',
        admin: true,
      });
      expect(del2.status).toBe(200);
      const del2Json = (await del2.json()) as { fallbackClanSlug: string };
      expect(del2Json.fallbackClanSlug).toBe('team-1');

      const defaultAfterDel = (await (await req('/api/dashboard')).json()) as DashboardPayload;
      expect(defaultAfterDel.config.slug).toBe('team-1');
      expect(defaultAfterDel.config.isDefault).toBe(true);
      expect(defaultAfterDel.clans).toHaveLength(1);
    } finally {
      close();
    }
  });

  it('strictly isolates squad stats, chicken dinners, discovered teammates, and privacy per clan', async () => {
    const { db, close, req } = await createTestHarness();
    try {
      // Create Clan 2
      await req('/api/admin/clans', {
        method: 'POST',
        admin: true,
        body: { mode: 'manual', clanName: 'Beta Squad', clanTag: 'BETA', slug: 'beta' },
      });

      const nowIso = new Date().toISOString();
      const recentMatchIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
      const olderMatchIso = new Date(Date.now() - 4 * 3600 * 1000).toISOString();
      const firstSeenIso = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();

      // Clan 1 members: Alice (protected), Bob
      // Clan 2 members: Charlie
      await db.batch([
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, is_exempt, exempt_reason, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.alice', 'Alice', 1, '队长特批', ?, ?, ?)`
          )
          .bind(firstSeenIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.bob', 'Bob', ?, ?, ?)`
          )
          .bind(firstSeenIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, first_seen_at, created_at, updated_at)
             VALUES (2, 'account.charlie', 'Charlie', ?, ?, ?)`
          )
          .bind(firstSeenIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
             VALUES ('match-cross', 'steam', 'pending', 100, ?, 1)`
          )
          .bind(nowIso),
        db
          .prepare(
            `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
             VALUES ('match-c1-squad', 'steam', 'pending', 100, ?, 1)`
          )
          .bind(nowIso),
      ]);

      const clansRes = await db.prepare('SELECT * FROM clans').all<ClanDbRow>();
      const clanById = new Map((clansRes.results ?? []).map((c) => [c.id, c]));
      const allMembers =
        (
          await db
            .prepare(
              'SELECT managed_clan_id, account_id, current_name, last_match_at, first_seen_at FROM members'
            )
            .all<TrackedMemberMatchRef>()
        ).results ?? [];

      // Match 1: Cross-clan roster — Alice (Clan 1) + Charlie (Clan 2) + Stranger win together!
      const crossMatch: ParsedMatch = {
        matchId: 'match-cross',
        createdAt: olderMatchIso,
        duration: 1500,
        gameMode: 'squad-fpp',
        matchType: 'official',
        mapName: 'Baltic_Main',
        isCustomMatch: false,
        participants: [
          {
            participantId: 'p-a',
            accountId: 'account.alice',
            name: 'Alice',
            rosterId: 'roster-cross',
            rosterWon: true,
            kills: 4,
            assists: 1,
            damageDealt: 500,
            timeSurvived: 1500,
            winPlace: 1,
          },
          {
            participantId: 'p-c',
            accountId: 'account.charlie',
            name: 'Charlie',
            rosterId: 'roster-cross',
            rosterWon: true,
            kills: 5,
            assists: 2,
            damageDealt: 620,
            timeSurvived: 1500,
            winPlace: 1,
          },
          {
            participantId: 'p-s',
            accountId: 'account.stranger',
            name: 'StrangerX',
            rosterId: 'roster-cross',
            rosterWon: true,
            kills: 2,
            assists: 0,
            damageDealt: 210,
            timeSurvived: 1500,
            winPlace: 1,
          },
        ],
      };

      await ingestParsedMatch(db, crossMatch, allMembers, clanById);

      // Match 2: Pure Clan 1 squad — Alice + Bob + StrangerX win together!
      const clan1SquadMatch: ParsedMatch = {
        matchId: 'match-c1-squad',
        createdAt: recentMatchIso,
        duration: 1600,
        gameMode: 'squad-fpp',
        matchType: 'official',
        mapName: 'Desert_Main',
        isCustomMatch: false,
        participants: [
          {
            participantId: 'p-a2',
            accountId: 'account.alice',
            name: 'Alice',
            rosterId: 'roster-c1',
            rosterWon: true,
            kills: 6,
            assists: 1,
            damageDealt: 740,
            timeSurvived: 1600,
            winPlace: 1,
          },
          {
            participantId: 'p-b2',
            accountId: 'account.bob',
            name: 'Bob',
            rosterId: 'roster-c1',
            rosterWon: true,
            kills: 3,
            assists: 3,
            damageDealt: 450,
            timeSurvived: 1600,
            winPlace: 1,
          },
          {
            participantId: 'p-s2',
            accountId: 'account.stranger',
            name: 'StrangerX',
            rosterId: 'roster-c1',
            rosterWon: true,
            kills: 1,
            assists: 0,
            damageDealt: 180,
            timeSurvived: 1600,
            winPlace: 1,
          },
        ],
      };

      await ingestParsedMatch(db, clan1SquadMatch, allMembers, clanById);

      // Check Clan 1 public dashboard
      const dash1 = (await (await req('/api/dashboard?clan=clan-1')).json()) as DashboardPayload;
      expect(dash1.members.map((m) => m.accountId)).toEqual(['account.alice', 'account.bob']);
      // Privacy boundary: unauthenticated visitor MUST NOT see isExempt / protectedMembers
      expect(dash1.protectedMembers).toBeUndefined();
      expect(dash1.members[0].isExempt).toBeUndefined();
      // Only Match 2 counts as Clan 1 squad (Match 1 with Charlie from Clan 2 does NOT!)
      expect(dash1.summary.squadMatches14d).toBe(1);
      expect(dash1.squadPairs).toEqual([{ memberA: 'Alice', memberB: 'Bob', matches: 1, wins: 1 }]);
      const aliceSummary = dash1.members.find((m) => m.accountId === 'account.alice')!;
      expect(aliceSummary.matches14d).toBe(2);
      expect(aliceSummary.squadMatches14d).toBe(1);
      // Chicken dinners strictly scoped to Clan 1: Match 2 is squad win, Match 1 is solo clan win
      expect(dash1.recentWins.map((w) => w.title)).toEqual([
        'Alice / Bob 战队车队吃鸡！',
        'Alice 成功吃鸡！',
      ]);

      // Check Alice detail in Clan 1
      const aliceDetail = (await (
        await req('/api/members/account.alice?clan=clan-1')
      ).json()) as MemberDetailDTO;
      expect(aliceDetail.recentMatches).toHaveLength(2);
      expect(aliceDetail.recentMatches[0]).toMatchObject({
        matchId: 'match-c1-squad',
        isClanSquad: true,
        clanTeammates: ['Bob'],
      });
      expect(aliceDetail.recentMatches[1]).toMatchObject({
        matchId: 'match-cross',
        isClanSquad: false,
        clanTeammates: [],
      });

      // Check Clan 2 dashboard — strictly isolated!
      const dash2 = (await (await req('/api/dashboard?clan=beta')).json()) as DashboardPayload;
      expect(dash2.members.map((m) => m.accountId)).toEqual(['account.charlie']);
      expect(dash2.summary.squadMatches14d).toBe(0);
      expect(dash2.squadPairs).toEqual([]);
      expect(dash2.members[0].matches14d).toBe(1);
      expect(dash2.members[0].squadMatches14d).toBe(0);
      expect(dash2.recentWins.map((w) => w.title)).toEqual(['Charlie 成功吃鸡！']);

      // Check Discovered Teammates isolation & per-match deduplication
      const disc1 = (await (await req('/api/admin/discovered?clan=clan-1', { admin: true })).json()) as {
        items: Array<{ accountId: string; matchesWithClan: number }>;
      };
      // StrangerX played in Match 1 (with Alice) and Match 2 (with Alice & Bob -> +1, NOT +2!) => 2 matches total
      // Charlie is NOT in Clan 1, so Charlie appears as a discovered peer for Clan 1 (1 match)
      expect(disc1.items).toEqual([
        expect.objectContaining({ accountId: 'account.stranger', matchesWithClan: 2 }),
        expect.objectContaining({ accountId: 'account.charlie', matchesWithClan: 1 }),
      ]);

      const disc2 = (await (await req('/api/admin/discovered?clan=beta', { admin: true })).json()) as {
        items: Array<{ accountId: string; matchesWithClan: number }>;
      };
      expect(disc2.items.map((d) => d.accountId).sort()).toEqual([
        'account.alice',
        'account.stranger',
      ]);

      // Admin sees protectedMembers ONLY in Clan 1, NOT in Clan 2
      const dash1Admin = (await (
        await req('/api/dashboard?clan=clan-1', { admin: true })
      ).json()) as DashboardPayload;
      const dash2Admin = (await (
        await req('/api/dashboard?clan=beta', { admin: true })
      ).json()) as DashboardPayload;
      expect(dash1Admin.protectedMembers).toHaveLength(1);
      expect(dash2Admin.protectedMembers).toHaveLength(0);

      // Shared member deletion guard: add Alice to Clan 2, delete Alice from Clan 1 -> Clan 2 keeps her matches!
      await db
        .prepare(
          `INSERT INTO members (managed_clan_id, account_id, current_name, first_seen_at, created_at, updated_at)
           VALUES (2, 'account.alice', 'Alice', ?, ?, ?)`
        )
        .bind(firstSeenIso, nowIso, nowIso)
        .run();

      const delAliceFromC1 = await req('/api/admin/members/account.alice?clan=clan-1', {
        method: 'DELETE',
        admin: true,
      });
      expect(delAliceFromC1.status).toBe(200);

      // Alice is gone from Clan 1, still in Clan 2 WITH her member_matches intact (now forming a squad with Charlie in Clan 2!)
      const aliceInC2 = (await (
        await req('/api/members/account.alice?clan=beta')
      ).json()) as MemberDetailDTO;
      expect(aliceInC2.matches14d).toBe(2);
      expect(aliceInC2.recentMatches.find((m) => m.matchId === 'match-cross')?.clanTeammates).toEqual([
        'Charlie',
      ]);
      expect(aliceInC2.recentMatches.find((m) => m.matchId === 'match-c1-squad')?.clanTeammates).toEqual([]);
    } finally {
      close();
    }
  });

  it('serves cached match rosters with strict per-clan isolation, lazy PUBG backfill, and >14d fallback', async () => {
    const { db, close, req } = await createTestHarness();
    try {
      await req('/api/admin/clans', {
        method: 'POST',
        admin: true,
        body: { mode: 'manual', clanName: 'Beta Squad', clanTag: 'BETA', slug: 'beta' },
      });

      const nowIso = new Date().toISOString();
      const firstSeenIso = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
      const matchIso = new Date(Date.now() - 3 * 3600 * 1000).toISOString();

      await db.batch([
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, nickname, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.alice', 'Alice', '突击手', ?, ?, ?)`
          )
          .bind(firstSeenIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, nickname, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.bob', 'Bob', '狙击手', ?, ?, ?)`
          )
          .bind(firstSeenIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, first_seen_at, created_at, updated_at)
             VALUES (2, 'account.charlie', 'Charlie', ?, ?, ?)`
          )
          .bind(firstSeenIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
             VALUES ('match-roster-cached', 'steam', 'pending', 100, ?, 1)`
          )
          .bind(nowIso),
      ]);

      const clansRes = await db.prepare('SELECT * FROM clans').all<ClanDbRow>();
      const clanById = new Map((clansRes.results ?? []).map((c) => [c.id, c]));
      const allMembers =
        (
          await db
            .prepare(
              'SELECT managed_clan_id, account_id, current_name, last_match_at, first_seen_at FROM members'
            )
            .all<TrackedMemberMatchRef>()
        ).results ?? [];

      const cachedMatch: ParsedMatch = {
        matchId: 'match-roster-cached',
        createdAt: matchIso,
        duration: 1620,
        gameMode: 'squad',
        matchType: 'official',
        mapName: 'Baltic_Main',
        isCustomMatch: false,
        participants: [
          {
            participantId: 'p1',
            accountId: 'account.alice',
            name: 'Alice',
            rosterId: 'roster-win-1',
            rosterWon: true,
            kills: 6,
            assists: 2,
            dbnos: 5,
            headshotKills: 2,
            revives: 1,
            longestKill: 215,
            deathType: 'alive',
            damageDealt: 640,
            timeSurvived: 1620,
            winPlace: 1,
          },
          {
            participantId: 'p2',
            accountId: 'account.bob',
            name: 'Bob',
            rosterId: 'roster-win-1',
            rosterWon: true,
            kills: 4,
            assists: 3,
            dbnos: 3,
            headshotKills: 1,
            revives: 2,
            longestKill: 320,
            deathType: 'alive',
            damageDealt: 780,
            timeSurvived: 1620,
            winPlace: 1,
          },
          {
            participantId: 'p3',
            accountId: 'account.charlie',
            name: 'Charlie',
            rosterId: 'roster-win-1',
            rosterWon: true,
            kills: 1,
            assists: 1,
            dbnos: 1,
            headshotKills: 0,
            revives: 0,
            longestKill: 45,
            deathType: 'byplayer',
            damageDealt: 210,
            timeSurvived: 1120,
            winPlace: 1,
          },
          {
            participantId: 'p4',
            accountId: 'account.pub',
            name: 'RandomPub',
            rosterId: 'roster-win-1',
            rosterWon: true,
            kills: 0,
            assists: 1,
            dbnos: 0,
            headshotKills: 0,
            revives: 0,
            longestKill: 0,
            deathType: 'byzone',
            damageDealt: 95,
            timeSurvived: 840,
            winPlace: 1,
          },
        ],
      };

      await ingestParsedMatch(db, cachedMatch, allMembers, clanById);

      // 1. Public API returns cached full squad sorted by damage DESC with strict per-clan tagging
      const rosterRes = await req(
        '/api/members/account.alice/matches/match-roster-cached/roster?clan=clan-1'
      );
      expect(rosterRes.status).toBe(200);
      const rosterDto = (await rosterRes.json()) as MatchRosterDTO;
      expect(rosterDto.source).toBe('cache');
      expect(rosterDto.isComplete).toBe(true);
      expect(rosterDto.won).toBe(true);
      expect(rosterDto.totals).toEqual({
        kills: 11,
        assists: 7,
        dbnos: 9,
        headshotKills: 3,
        revives: 3,
        damageDealt: 1725,
        maxTimeSurvived: 1620,
      });
      // Sorted by damageDealt DESC: Bob (780) -> Alice (640) -> Charlie (210) -> RandomPub (95)
      expect(rosterDto.members.map((m) => m.accountId)).toEqual([
        'account.bob',
        'account.alice',
        'account.charlie',
        'account.pub',
      ]);
      // Strict per-clan isolation: Bob & Alice are in Clan 1; Charlie (Clan 2) & RandomPub are NOT
      expect(rosterDto.members.map((m) => [m.accountId, m.isSelf, m.isClanMember])).toEqual([
        ['account.bob', false, true],
        ['account.alice', true, true],
        ['account.charlie', false, false],
        ['account.pub', false, false],
      ]);
      expect(rosterDto.members[0].nickname).toBe('狙击手');

      // Cross-clan access guard: Alice is not in beta -> 404
      const wrongClanRes = await req(
        '/api/members/account.alice/matches/match-roster-cached/roster?clan=beta'
      );
      expect(wrongClanRes.status).toBe(404);

      // 2. Legacy match (present in member_matches, absent in match_roster_members) -> lazy backfill & cache
      await db.batch([
        db
          .prepare(
            `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
             VALUES ('match-legacy-live', 'steam', 'fetched', 0, ?, 1)`
          )
          .bind(nowIso),
        db
          .prepare(
            `INSERT INTO member_matches
              (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name,
               is_valid_activity, roster_id, clan_teammates, is_clan_squad, time_survived, kills, assists,
               damage_dealt, win_place, won)
             VALUES ('match-legacy-live', 'account.alice', ?, '2026-12-20', 'duo', 'official', 'Desert_Main',
                     1, 'roster-legacy', '[]', 0, 1200, 3, 1, 410, 4, 0)`
          )
          .bind(matchIso),
      ]);

      let fetchCalls = 0;
      const mockFetch = async (): Promise<ParsedMatch | null> => {
        fetchCalls++;
        return {
          matchId: 'match-legacy-live',
          createdAt: matchIso,
          duration: 1500,
          gameMode: 'duo',
          matchType: 'official',
          mapName: 'Desert_Main',
          isCustomMatch: false,
          participants: [
            {
              participantId: 'lp1',
              accountId: 'account.alice',
              name: 'Alice',
              rosterId: 'roster-legacy',
              rosterWon: false,
              kills: 3,
              assists: 1,
              dbnos: 2,
              headshotKills: 1,
              revives: 1,
              longestKill: 140,
              deathType: 'byplayer',
              damageDealt: 410,
              timeSurvived: 1200,
              winPlace: 4,
            },
            {
              participantId: 'lp2',
              accountId: 'account.duoMate',
              name: 'DuoStranger',
              rosterId: 'roster-legacy',
              rosterWon: false,
              kills: 5,
              assists: 2,
              dbnos: 4,
              headshotKills: 2,
              revives: 0,
              longestKill: 260,
              deathType: 'byplayer',
              damageDealt: 590,
              timeSurvived: 1320,
              winPlace: 4,
            },
          ],
        };
      };

      const liveBackfill = await getMemberMatchRoster(db, {
        managedClanId: 1,
        accountId: 'account.alice',
        matchId: 'match-legacy-live',
        defaultShard: 'steam',
        fetchMatch: mockFetch,
      });
      expect(fetchCalls).toBe(1);
      expect(liveBackfill?.source).toBe('pubg_live');
      expect(liveBackfill?.isComplete).toBe(true);
      expect(liveBackfill?.members.map((m) => m.playerName)).toEqual(['DuoStranger', 'Alice']);

      // Subsequent call hits DB cache directly with zero external fetch
      const cachedSecond = await getMemberMatchRoster(db, {
        managedClanId: 1,
        accountId: 'account.alice',
        matchId: 'match-legacy-live',
        defaultShard: 'steam',
        fetchMatch: mockFetch,
      });
      expect(fetchCalls).toBe(1);
      expect(cachedSecond?.source).toBe('cache');
      expect(cachedSecond?.members).toHaveLength(2);

      // 3. Expired match (>14d, PUBG returns null) -> graceful fallback to local member_matches
      await db.batch([
        db
          .prepare(
            `INSERT INTO member_matches
              (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name,
               is_valid_activity, roster_id, clan_teammates, is_clan_squad, time_survived, kills, assists,
               damage_dealt, win_place, won)
             VALUES ('match-expired-old', 'account.alice', ?, '2026-11-20', 'squad', 'official', 'Baltic_Main',
                     1, 'roster-old', '["Bob"]', 1, 1400, 2, 1, 300, 3, 0)`
          )
          .bind(matchIso),
        db
          .prepare(
            `INSERT INTO member_matches
              (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name,
               is_valid_activity, roster_id, clan_teammates, is_clan_squad, time_survived, kills, assists,
               damage_dealt, win_place, won)
             VALUES ('match-expired-old', 'account.bob', ?, '2026-11-20', 'squad', 'official', 'Baltic_Main',
                     1, 'roster-old', '["Alice"]', 1, 1450, 4, 0, 520, 3, 0)`
          )
          .bind(matchIso),
      ]);

      const fallbackRes = await getMemberMatchRoster(db, {
        managedClanId: 1,
        accountId: 'account.alice',
        matchId: 'match-expired-old',
        defaultShard: 'steam',
        fetchMatch: async () => null,
      });
      expect(fallbackRes?.source).toBe('fallback');
      expect(fallbackRes?.isComplete).toBe(false);
      expect(fallbackRes?.note).toContain('14 天');
      expect(fallbackRes?.members.map((m) => m.playerName)).toEqual(['Bob', 'Alice']);
      expect(fallbackRes?.totals.damageDealt).toBe(820);
    } finally {
      close();
    }
  });
});

describe('admin audit logs: recording, diffing, filtering, privacy & export', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');

  async function createAuditHarness() {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const env: WorkerEnv = {
      DB: db,
      ADMIN_PASSWORD: 'super-secret-admin-pass',
      SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      DEFAULT_SHARD: 'steam',
    };
    const token = await createSessionToken(env);
    const adminCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

    async function req(
      pathUrl: string,
      options?: {
        method?: string;
        body?: unknown;
        admin?: boolean;
        headers?: Record<string, string>;
      }
    ) {
      const headers = new Headers(options?.headers);
      if (options?.body !== undefined) headers.set('Content-Type', 'application/json');
      if (options?.admin) headers.set('Cookie', adminCookie);
      return app.fetch(
        new Request(`http://localhost${pathUrl}`, {
          method: options?.method ?? 'GET',
          headers,
          body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        }),
        env
      );
    }

    return { db, env, close, req };
  }

  it('enforces admin-only access and audits login success/failure/logout without leaking passwords', async () => {
    const { close, req } = await createAuditHarness();
    try {
      // Unauthenticated visitors are blocked from reading or exporting audit logs
      expect((await req('/api/admin/audit-logs')).status).toBe(401);
      expect((await req('/api/admin/audit-logs/export?format=csv')).status).toBe(401);

      // Anonymous logout should not spam audit logs
      expect((await req('/api/auth/logout', { method: 'POST' })).status).toBe(200);

      // Failed login records failure with IP & UA, and MUST NOT leak submitted password
      const wrongPass = 'WrongPass_DoNotStore_999';
      const badLogin = await req('/api/auth/login', {
        method: 'POST',
        body: { password: wrongPass },
        headers: {
          'CF-Connecting-IP': '203.0.113.42',
          'User-Agent': 'Mozilla/5.0 Chrome/130.0',
        },
      });
      expect(badLogin.status).toBe(401);

      // Successful login
      const okLogin = await req('/api/auth/login', {
        method: 'POST',
        body: { password: 'super-secret-admin-pass' },
        headers: {
          'X-Forwarded-For': '::ffff:198.51.100.7, 10.0.0.1',
          'User-Agent': 'Mozilla/5.0 Safari/605.1',
        },
      });
      expect(okLogin.status).toBe(200);

      // Authenticated logout
      const okLogout = await req('/api/auth/logout', {
        method: 'POST',
        admin: true,
        headers: { 'X-Real-IP': '192.0.2.15' },
      });
      expect(okLogout.status).toBe(200);

      const listRes = await req('/api/admin/audit-logs?scope=all&category=auth', { admin: true });
      expect(listRes.status).toBe(200);
      const data = (await listRes.json()) as AdminAuditLogListResponse;
      expect(data.total).toBe(3);
      expect(data.items.map((i) => [i.action, i.status, i.ipAddress])).toEqual([
        ['auth.logout', 'success', '192.0.2.15'],
        ['auth.login', 'success', '198.51.100.7'],
        ['auth.login_failed', 'failed', '203.0.113.42'],
      ]);

      // Ensure raw passwords never appear anywhere in stored audit payload
      const serialized = JSON.stringify(data);
      expect(serialized).not.toContain(wrongPass);
      expect(serialized).not.toContain('super-secret-admin-pass');
    } finally {
      close();
    }
  });

  it('records field diffs across clan, config, member, discovered, sync operations and preserves history on clan deletion', async () => {
    const { db, close, req } = await createAuditHarness();
    try {
      // 1. Create Clan #2 manually
      const createRes = await req('/api/admin/clans', {
        method: 'POST',
        admin: true,
        body: { mode: 'manual', clanName: 'Audit Squad', clanTag: 'AUD', slug: 'audit-sq' },
      });
      expect(createRes.status).toBe(200);
      const createdClan = ((await createRes.json()) as { clan: { id: number } }).clan;

      // 2. Update Clan #2 profile & default flag
      const patchClan = await req(`/api/admin/clans/${createdClan.id}`, {
        method: 'PATCH',
        admin: true,
        body: { clanName: 'Audit Elite', isDefault: true },
      });
      expect(patchClan.status).toBe(200);

      // 3. Update Clan #2 thresholds & weights
      const cfgRes = await req('/api/admin/config?clan=audit-sq', {
        method: 'PUT',
        admin: true,
        body: {
          activeDaysThreshold: 5,
          warningDaysThreshold: 12,
          criticalDaysThreshold: 40,
          scoreMatchWeight: 5,
          scoreHourWeight: 6,
          scoreSquadBonus: 3,
        },
      });
      expect(cfgRes.status).toBe(200);

      // Seed a member and two discovered teammates in Clan #2
      const nowIso = new Date().toISOString();
      await db.batch([
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, nickname, role, is_exempt, first_seen_at, created_at, updated_at)
             VALUES (?, 'account.hero1', 'HeroOne', '', 'member', 0, ?, ?, ?)`
          )
          .bind(createdClan.id, nowIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO discovered_teammates (managed_clan_id, account_id, last_name, matches_with_clan, last_played_at)
             VALUES (?, 'account.peer1', 'PeerOne', 4, ?)`
          )
          .bind(createdClan.id, nowIso),
        db
          .prepare(
            `INSERT INTO discovered_teammates (managed_clan_id, account_id, last_name, matches_with_clan, last_played_at)
             VALUES (?, 'account.peer2', '=EvilFormulaPeer', 2, ?)`
          )
          .bind(createdClan.id, nowIso),
      ]);

      // 4. Edit member (role + nickname + private exemption)
      const patchMember = await req('/api/admin/members/account.hero1?clan=audit-sq', {
        method: 'PATCH',
        admin: true,
        body: {
          nickname: '=FormulaNote',
          role: 'officer',
          isExempt: true,
          exemptReason: '出差报备',
          exemptUntil: '2027-01-15',
        },
      });
      expect(patchMember.status).toBe(200);

      // 5. Adopt peer1 & dismiss peer2
      const adoptRes = await req('/api/admin/discovered/account.peer1/adopt?clan=audit-sq', {
        method: 'POST',
        admin: true,
      });
      expect(adoptRes.status).toBe(200);
      const dismissRes = await req('/api/admin/discovered/account.peer2/dismiss?clan=audit-sq', {
        method: 'POST',
        admin: true,
      });
      expect(dismissRes.status).toBe(200);

      // 6. Trigger manual sync step (step 1 logs, step 2 with auditLog=false does NOT duplicate)
      const sync1 = await req('/api/admin/sync/step?clan=audit-sq', {
        method: 'POST',
        admin: true,
        body: { forcePlayers: false, scope: 'clan', auditLog: true },
      });
      expect(sync1.status).toBe(200);
      const sync2 = await req('/api/admin/sync/step?clan=audit-sq', {
        method: 'POST',
        admin: true,
        body: { forcePlayers: false, scope: 'clan', auditLog: false },
      });
      expect(sync2.status).toBe(200);

      // 7. Delete member HeroOne
      const delMember = await req('/api/admin/members/account.hero1?clan=audit-sq', {
        method: 'DELETE',
        admin: true,
      });
      expect(delMember.status).toBe(200);

      // Check clan-scoped logs before clan deletion
      const clanLogsRes = await req('/api/admin/audit-logs?scope=clan&clan=audit-sq&limit=50', {
        admin: true,
      });
      expect(clanLogsRes.status).toBe(200);
      const clanLogs = (await clanLogsRes.json()) as AdminAuditLogListResponse;
      expect(clanLogs.items.map((i) => i.action)).toEqual([
        'member.delete',
        'sync.trigger',
        'discovered.dismiss',
        'discovered.adopt',
        'member.update',
        'config.update',
        'clan.update',
        'clan.create',
      ]);
      expect(clanLogs.categoryCounts).toEqual({
        all: 8,
        auth: 0,
        clan: 2,
        config: 1,
        member: 2,
        discovered: 2,
        sync: 1,
      });

      // Verify structured field diff on member.update
      const memberUpdateLog = clanLogs.items.find((i) => i.action === 'member.update')!;
      expect(memberUpdateLog.detail.changes).toEqual([
        { field: 'nickname', label: '群昵称 / 备注', before: '', after: '=FormulaNote' },
        { field: 'role', label: '队内角色', before: '普通队员', after: '战队管理' },
        { field: 'isExempt', label: '内部免清保护', before: false, after: true },
        { field: 'exemptReason', label: '免清保护原因', before: '', after: '出差报备' },
        { field: 'exemptUntil', label: '保护截止日期', before: '', after: '2027-01-15' },
      ]);

      // Verify structured field diff on config.update (only modified fields recorded)
      const configLog = clanLogs.items.find((i) => i.action === 'config.update')!;
      expect(configLog.detail.changes?.map((c) => c.field)).toEqual([
        'activeDaysThreshold',
        'warningDaysThreshold',
        'criticalDaysThreshold',
        'scoreMatchWeight',
      ]);

      // Verify pagination & search (including LIKE special char escaping)
      const page1 = (await (
        await req('/api/admin/audit-logs?scope=all&limit=3&offset=0', { admin: true })
      ).json()) as AdminAuditLogListResponse;
      expect(page1.items).toHaveLength(3);
      expect(page1.hasMore).toBe(true);

      const searchHero = (await (
        await req('/api/admin/audit-logs?scope=all&q=HeroOne', { admin: true })
      ).json()) as AdminAuditLogListResponse;
      expect(searchHero.total).toBe(2);

      const searchPercent = (await (
        await req('/api/admin/audit-logs?scope=all&q=%25', { admin: true })
      ).json()) as AdminAuditLogListResponse;
      expect(searchPercent.total).toBe(0);

      // 8. Delete Clan #2 -> historical audit logs MUST survive, plus new clan.delete record
      const delClan = await req(`/api/admin/clans/${createdClan.id}`, {
        method: 'DELETE',
        admin: true,
      });
      expect(delClan.status).toBe(200);

      const allAfterDel = (await (
        await req('/api/admin/audit-logs?scope=all&limit=50', { admin: true })
      ).json()) as AdminAuditLogListResponse;
      expect(allAfterDel.total).toBe(9);
      expect(allAfterDel.items[0].action).toBe('clan.delete');
      expect(allAfterDel.items[0].clanName).toBe('Audit Elite');
      expect(allAfterDel.items[0].detail.meta).toMatchObject({
        slug: 'audit-sq',
        trackedMemberCount: 1,
        wasDefault: true,
      });

      // 9. Export CSV (UTF-8 BOM + CSV formula injection protection) & JSON
      const csvRes = await req('/api/admin/audit-logs/export?scope=all&format=csv', {
        admin: true,
      });
      expect(csvRes.status).toBe(200);
      expect(csvRes.headers.get('content-type')).toContain('text/csv');
      expect(csvRes.headers.get('content-disposition')).toContain('.csv');
      const csvBuf = new Uint8Array(await csvRes.arrayBuffer());
      // Verify raw UTF-8 BOM bytes (0xEF, 0xBB, 0xBF) are emitted for Excel compatibility
      expect(Array.from(csvBuf.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const csvText = Buffer.from(csvBuf).toString('utf8');
      expect(csvText.startsWith('\uFEFF')).toBe(true);
      expect(csvText).toContain('时间(UTC+8)');
      expect(csvText).toContain('"\'=EvilFormulaPeer"');

      const jsonRes = await req('/api/admin/audit-logs/export?scope=all&format=json&category=clan', {
        admin: true,
      });
      expect(jsonRes.status).toBe(200);
      expect(jsonRes.headers.get('content-type')).toContain('application/json');
      const exported = (await jsonRes.json()) as {
        total: number;
        exportedCount: number;
        items: Array<{ action: string }>;
      };
      expect(exported.total).toBe(3);
      expect(exported.exportedCount).toBe(3);
      expect(exported.items.map((i) => i.action)).toEqual([
        'clan.delete',
        'clan.update',
        'clan.create',
      ]);
    } finally {
      close();
    }
  });
});

describe('multi-clan sync timestamp, run isolation & force refresh strategy', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');

  it('backfills legacy pre-multi-clan sync_runs strictly to initial clan without leaking into newer clans', async () => {
    const tmpDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-sync-mig-'));
    const dbPath = path.join(tmpDir, 'upgrade.sqlite');
    try {
      // Simulate a DB upgraded through 0005 with legacy NULL-scoped sync_runs from Clan #1
      const raw = new DatabaseSync(dbPath);
      raw.exec(`
        CREATE TABLE IF NOT EXISTS _app_migrations (
          name TEXT PRIMARY KEY,
          applied_at TEXT NOT NULL
        );
      `);
      const preFiles = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql') && f < '0006_')
        .sort();
      for (const f of preFiles) {
        raw.exec(fs.readFileSync(path.join(migrationsDir, f), 'utf8'));
        raw
          .prepare('INSERT INTO _app_migrations (name, applied_at) VALUES (?, ?)')
          .run(f, '2026-12-20T12:00:00.000Z');
      }

      raw
        .prepare("UPDATE clans SET slug = 'team-1', clan_name = 'Alpha Squad', created_at = '2026-12-20T13:02:19.000Z' WHERE id = 1")
        .run();
      raw
        .prepare(
          `INSERT INTO sync_runs
            (managed_clan_id, trigger_type, players_synced, matches_queued, matches_fetched, events_created, status, message, started_at, finished_at)
           VALUES (NULL, 'manual', 10, 5, 5, 1, 'ok', '旧单队同步', '2026-12-20T12:54:00.000Z', '2026-12-20T12:54:50.000Z')`
        )
        .run();
      raw
        .prepare(
          `INSERT INTO clans (id, slug, clan_id, clan_name, clan_tag, shard, is_default, created_at, updated_at)
           VALUES (2, 'team-2', 'clan.two', 'Beta Squad', 'BT', 'steam', 0, '2026-12-20T18:08:06.000Z', '2026-12-20T18:08:06.000Z')`
        )
        .run();
      // Seed member inserted at clan creation (same timestamp as clans.created_at)
      raw
        .prepare(
          `INSERT INTO members
            (managed_clan_id, account_id, current_name, first_seen_at, last_synced_at, created_at, updated_at)
           VALUES (2, 'account.seed2', 'SeedPlayer', '2026-12-20T18:08:06.000Z', '2026-12-20T18:08:06.000Z', '2026-12-20T18:08:06.000Z', '2026-12-20T18:08:06.000Z')`
        )
        .run();
      raw.close();

      // Now open via createSqliteD1 which applies 0006_clan_sync_isolation.sql
      const { db, close } = createSqliteD1(dbPath, migrationsDir);
      try {
        const env: WorkerEnv = {
          DB: db,
          ADMIN_PASSWORD: 'pw',
          SESSION_SECRET: '0123456789abcdef0123456789abcdef',
          DEFAULT_SHARD: 'steam',
        };
        const token = await createSessionToken(env);
        const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

        const dash1 = (await (
          await app.fetch(new Request('http://localhost/api/dashboard?clan=team-1'), env)
        ).json()) as DashboardPayload;
        const dash2 = (await (
          await app.fetch(new Request('http://localhost/api/dashboard?clan=team-2'), env)
        ).json()) as DashboardPayload;

        expect(dash1.config.lastSyncAt).toBe('2026-12-20T12:54:50.000Z');
        expect(dash2.config.lastSyncAt).toBeNull();

        const runs1 = (await (
          await app.fetch(
            new Request('http://localhost/api/admin/sync/runs?clan=team-1', {
              headers: { Cookie: cookie },
            }),
            env
          )
        ).json()) as { runs: SyncRunDTO[] };
        const runs2 = (await (
          await app.fetch(
            new Request('http://localhost/api/admin/sync/runs?clan=team-2', {
              headers: { Cookie: cookie },
            }),
            env
          )
        ).json()) as { runs: SyncRunDTO[] };

        expect(runs1.runs).toHaveLength(1);
        expect(runs1.runs[0].managedClanId).toBe(1);
        expect(runs1.runs[0].touchedClanIds).toEqual([1]);
        expect(runs2.runs).toHaveLength(0);
      } finally {
        close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('isolates lastSyncAt, sync_runs, pending match counts, matchesQueued, and forceBefore multi-step refresh', async () => {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const originalFetch = globalThis.fetch;
    try {
      const env: WorkerEnv = {
        DB: db,
        PUBG_API_KEY: 'test-pubg-key',
        ADMIN_PASSWORD: 'pw',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        DEFAULT_SHARD: 'steam',
      };
      const token = await createSessionToken(env);
      const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;

      const nowMs = Date.now();
      const staleIso = new Date(nowMs - 30 * 60 * 1000).toISOString();
      const freshIso = new Date(nowMs - 60 * 1000).toISOString();

      await db
        .prepare("UPDATE clans SET slug = 'alpha', clan_name = 'Alpha' WHERE id = 1")
        .run();
      await db
        .prepare(
          `INSERT INTO clans (id, slug, clan_id, clan_name, clan_tag, shard, is_default, created_at, updated_at)
           VALUES (2, 'beta', '', 'Beta', 'BT', 'steam', 0, ?, ?)`
        )
        .bind(freshIso, freshIso)
        .run();

      // Seed 12 stale members in Clan #1 and 1 fresh member in Clan #2
      const seedStmts: D1PreparedStatement[] = [];
      for (let i = 1; i <= 12; i++) {
        const id = `account.a${String(i).padStart(2, '0')}`;
        const ts = new Date(nowMs - (40 - i) * 60 * 1000).toISOString();
        seedStmts.push(
          db
            .prepare(
              `INSERT INTO members
                (managed_clan_id, account_id, current_name, first_seen_at, last_synced_at, created_at, updated_at)
               VALUES (1, ?, ?, ?, ?, ?, ?)`
            )
            .bind(id, `Alpha_${i}`, staleIso, ts, staleIso, ts)
        );
      }
      seedStmts.push(
        db
          .prepare(
            `INSERT INTO members
              (managed_clan_id, account_id, current_name, first_seen_at, last_synced_at, created_at, updated_at)
             VALUES (2, 'account.b01', 'Beta_1', ?, ?, ?, ?)`
          )
          .bind(freshIso, freshIso, freshIso, freshIso)
      );
      // Pre-existing fetched match + an orphaned pending match with source_clan_id = NULL
      seedStmts.push(
        db
          .prepare(
            `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
             VALUES ('match-already-fetched', 'steam', 'fetched', 100, ?, 1)`
          )
          .bind(staleIso),
        db
          .prepare(
            `INSERT INTO matches (match_id, shard, status, priority, discovered_at, source_clan_id)
             VALUES ('match-orphan-null', 'steam', 'pending', 50, ?, NULL)`
          )
          .bind(staleIso)
      );
      await db.batch(seedStmts);

      // 1. Orphaned source_clan_id = NULL match MUST NOT inflate per-clan pendingMatchesCount
      const preDash1 = (await (
        await app.fetch(new Request('http://localhost/api/dashboard?clan=alpha'), env)
      ).json()) as DashboardPayload;
      const preDash2 = (await (
        await app.fetch(new Request('http://localhost/api/dashboard?clan=beta'), env)
      ).json()) as DashboardPayload;
      expect(preDash1.config.pendingMatchesCount).toBe(0);
      expect(preDash2.config.pendingMatchesCount).toBe(0);
      expect(preDash1.config.lastSyncAt).toBeNull();
      expect(preDash2.config.lastSyncAt).toBeNull();

      // 2. Failed run (missing API key) MUST NOT falsely stamp lastSyncAt
      const errRes = await runSyncStep(db, { ...env, PUBG_API_KEY: '' }, 'manual', {
        managedClanId: 2,
      });
      expect(errRes.status).toBe('error');
      const afterErrDash2 = (await (
        await app.fetch(new Request('http://localhost/api/dashboard?clan=beta'), env)
      ).json()) as DashboardPayload;
      expect(afterErrDash2.config.lastSyncAt).toBeNull();

      // Mock PUBG API: return requested players pointing ONLY to 'match-already-fetched'
      const requestedPlayerBatches: string[][] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/players?filter%5BplayerIds%5D=')) {
            const rawIds = decodeURIComponent(url.split('filter%5BplayerIds%5D=')[1] ?? '');
            const ids = rawIds.split(',').filter(Boolean);
            requestedPlayerBatches.push(ids);
            return new Response(
              JSON.stringify({
                data: ids.map((id) => ({
                  id,
                  attributes: { name: id.replace('account.', 'P_'), clanId: '', banType: 'Innocent' },
                  relationships: {
                    matches: { data: [{ type: 'match', id: 'match-already-fetched' }] },
                  },
                })),
              }),
              {
                status: 200,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '9',
                  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
                },
              }
            );
          }
          if (url.includes('/matches/match-orphan-null')) {
            return new Response(null, { status: 404 });
          }
          return new Response(null, { status: 404 });
        })
      );

      // 3. Global Cron touches ONLY Clan #1 (10 stale members) -> Clan #2 must remain untouched & matchesQueued === 0
      const globalRes = await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
      expect(globalRes.playersSynced).toBe(10);
      expect(globalRes.matchesQueued).toBe(0);

      const postGlobalDash1 = (await (
        await app.fetch(new Request('http://localhost/api/dashboard?clan=alpha'), env)
      ).json()) as DashboardPayload;
      const postGlobalDash2 = (await (
        await app.fetch(new Request('http://localhost/api/dashboard?clan=beta'), env)
      ).json()) as DashboardPayload;
      expect(postGlobalDash1.config.lastSyncAt).not.toBeNull();
      expect(postGlobalDash2.config.lastSyncAt).toBeNull();

      const runsAlpha = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/sync/runs?clan=alpha', {
            headers: { Cookie: cookie },
          }),
          env
        )
      ).json()) as { runs: SyncRunDTO[] };
      const runsBeta = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/sync/runs?clan=beta', {
            headers: { Cookie: cookie },
          }),
          env
        )
      ).json()) as { runs: SyncRunDTO[] };
      expect(runsAlpha.runs).toHaveLength(1);
      expect(runsAlpha.runs[0].managedClanId).toBeNull();
      expect(runsAlpha.runs[0].touchedClanIds).toEqual([1]);
      // Beta had 1 errored manual run (managed_clan_id = 2) and must NOT include Alpha's global cron run
      expect(runsBeta.runs.every((r) => r.managedClanId === 2)).toBe(true);

      // 4. Multi-step force refresh with `forceBefore` refreshes ALL 12 fresh members of Clan #1 across 2 steps without duplicates
      const syncFresh = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      await db
        .prepare('UPDATE members SET last_synced_at = ? WHERE managed_clan_id = 1')
        .bind(syncFresh)
        .run();
      requestedPlayerBatches.length = 0;

      const forceBefore = new Date().toISOString();
      const fStep1 = await runSyncStep(db, env, 'manual', {
        managedClanId: 1,
        forcePlayers: true,
        forceBefore,
        skipClanRefresh: true,
      });
      expect(fStep1.playersSynced).toBe(10);
      expect(fStep1.staleMembersRemaining).toBe(2);

      const fStep2 = await runSyncStep(db, env, 'manual', {
        managedClanId: 1,
        forcePlayers: true,
        forceBefore,
        skipClanRefresh: true,
      });
      expect(fStep2.playersSynced).toBe(2);
      expect(fStep2.staleMembersRemaining).toBe(0);
      expect(fStep2.status).toBe('ok');

      const allForcedIds = requestedPlayerBatches.flat();
      expect(allForcedIds).toHaveLength(12);
      expect(new Set(allForcedIds).size).toBe(12);

      // A 3rd step with the same forceBefore does 0 redundant player calls
      const fStep3 = await runSyncStep(db, env, 'manual', {
        managedClanId: 1,
        forcePlayers: true,
        forceBefore,
        skipClanRefresh: true,
      });
      expect(fStep3.playersSynced).toBe(0);
      expect(fStep3.staleMembersRemaining).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
      close();
    }
  });
});

describe('clan membership leave/rejoin asymmetric debounce (10 rounds + 24h) & event naming', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');

  it('enforces immediate left detection and strict 10-round + 24h unbroken streak for rejoin', () => {
    const bound = 'clan.cj';
    const baseMs = Date.parse('2026-12-21T20:00:00.000Z');
    const isoAt = (offsetMinutes: number) => new Date(baseMs + offsetMinutes * 60_000).toISOString();

    expect(CLAN_REJOIN_MIN_STREAK).toBe(10);
    expect(CLAN_REJOIN_MIN_DURATION_MS).toBe(24 * 60 * 60 * 1000);

    // 1. Immediate in_clan -> left on empty clanId
    const leftRes = evaluateClanMembershipTransition({
      boundClanId: bound,
      prevStatus: 'in_clan',
      prevClanId: bound,
      prevRejoinStreak: 0,
      prevRejoinSince: null,
      hasPrevSync: true,
      prevLastSyncedAt: isoAt(0),
      observedClanId: '',
      nowIso: isoAt(70),
    });
    expect(leftRes).toEqual({
      nextClanId: '',
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: 'left_clan',
    });

    // 2. Rapid manual force-refreshes (< 10m apart) MUST NOT inflate rejoin streak
    let state = {
      status: leftRes.nextStatus as string,
      clanId: leftRes.nextClanId,
      streak: leftRes.nextRejoinStreak,
      since: leftRes.nextRejoinSince,
      lastSynced: isoAt(70),
    };
    for (let i = 0; i < 12; i++) {
      const t = isoAt(140 + i * 2); // every 2 minutes
      const res = evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: state.status,
        prevClanId: state.clanId,
        prevRejoinStreak: state.streak,
        prevRejoinSince: state.since,
        hasPrevSync: true,
        prevLastSyncedAt: state.lastSynced,
        observedClanId: bound,
        nowIso: t,
      });
      expect(res.nextStatus).toBe('left');
      expect(res.nextClanId).toBe('');
      expect(res.event).toBeNull();
      state = {
        status: res.nextStatus,
        clanId: res.nextClanId,
        streak: res.nextRejoinStreak,
        since: res.nextRejoinSince,
        lastSynced: t,
      };
    }
    expect(state.streak).toBe(1);
    expect(state.since).toBe(isoAt(140));

    // 3. 10 spaced rounds within 23h (< 24h) still holds left
    for (let r = 2; r <= 10; r++) {
      const t = isoAt(140 + r * 60); // 1h apart -> max 10h elapsed
      const res = evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: state.status,
        prevClanId: state.clanId,
        prevRejoinStreak: state.streak,
        prevRejoinSince: state.since,
        hasPrevSync: true,
        prevLastSyncedAt: state.lastSynced,
        observedClanId: bound,
        nowIso: t,
      });
      expect(res.nextStatus).toBe('left');
      expect(res.event).toBeNull();
      state = {
        status: res.nextStatus,
        clanId: res.nextClanId,
        streak: res.nextRejoinStreak,
        since: res.nextRejoinSince,
        lastSynced: t,
      };
    }
    expect(state.streak).toBe(10);

    // 4. Any single empty clanId reading resets the streak and timer immediately
    const interrupted = evaluateClanMembershipTransition({
      boundClanId: bound,
      prevStatus: state.status,
      prevClanId: state.clanId,
      prevRejoinStreak: state.streak,
      prevRejoinSince: state.since,
      hasPrevSync: true,
      prevLastSyncedAt: state.lastSynced,
      observedClanId: '',
      nowIso: isoAt(140 + 11 * 60),
    });
    expect(interrupted).toEqual({
      nextClanId: '',
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    });

    // 5. After 9 rounds over 24h+ (streak < 10), still held; 10th round confirms rejoin!
    state = {
      status: 'left',
      clanId: '',
      streak: 0,
      since: null,
      lastSynced: isoAt(1000),
    };
    const startMin = 1200;
    for (let r = 1; r <= 9; r++) {
      const t = isoAt(startMin + (r - 1) * 180); // every 3 hours -> round 9 is at +24h
      const res = evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: state.status,
        prevClanId: state.clanId,
        prevRejoinStreak: state.streak,
        prevRejoinSince: state.since,
        hasPrevSync: true,
        prevLastSyncedAt: state.lastSynced,
        observedClanId: bound,
        nowIso: t,
      });
      expect(res.nextStatus).toBe('left');
      expect(res.event).toBeNull();
      state = {
        status: res.nextStatus,
        clanId: res.nextClanId,
        streak: res.nextRejoinStreak,
        since: res.nextRejoinSince,
        lastSynced: t,
      };
    }
    expect(state.streak).toBe(9);

    const confirmedAt = isoAt(startMin + 9 * 180); // 27h elapsed & 10th round
    const confirmed = evaluateClanMembershipTransition({
      boundClanId: bound,
      prevStatus: state.status,
      prevClanId: state.clanId,
      prevRejoinStreak: state.streak,
      prevRejoinSince: state.since,
      hasPrevSync: true,
      prevLastSyncedAt: state.lastSynced,
      observedClanId: bound,
      nowIso: confirmedAt,
    });
    expect(confirmed).toEqual({
      nextClanId: bound,
      nextStatus: 'in_clan',
      nextClanJoinedAt: confirmedAt,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: 'joined_clan',
    });
  });

  it('protects newly joined and early-imported members during 36h join-convergence grace window', () => {
    const bound = 'clan.cj';
    const baseMs = Date.parse('2026-12-24T15:00:00.000Z');
    const isoAtHours = (h: number) => new Date(baseMs + h * 60 * 60 * 1000).toISOString();

    expect(CLAN_JOIN_GRACE_MS).toBe(36 * 60 * 60 * 1000);

    // 1. Newly joined in_clan member shielded against stale '' and stale old clanId within 36h
    expect(
      evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: 'in_clan',
        prevClanId: bound,
        prevRejoinStreak: 0,
        prevRejoinSince: null,
        hasPrevSync: true,
        prevLastSyncedAt: isoAtHours(0),
        firstSeenAt: isoAtHours(0),
        clanJoinedAt: isoAtHours(0),
        observedClanId: '',
        nowIso: isoAtHours(1),
      })
    ).toEqual({
      nextClanId: bound,
      nextStatus: 'in_clan',
      nextClanJoinedAt: isoAtHours(0),
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    });

    // At 36h exact, grace expires -> genuine empty clanId triggers immediate left_clan
    expect(
      evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: 'in_clan',
        prevClanId: bound,
        prevRejoinStreak: 0,
        prevRejoinSince: null,
        hasPrevSync: true,
        prevLastSyncedAt: isoAtHours(35),
        firstSeenAt: isoAtHours(0),
        clanJoinedAt: isoAtHours(0),
        observedClanId: '',
        nowIso: isoAtHours(36),
      })
    ).toEqual({
      nextClanId: '',
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: 'left_clan',
    });

    // 2. Early-imported unknown member: first boundClanId hit at +24h stamps clanJoinedAt=+24h,
    // so stale '' at +40h (>36h after firstSeenAt, but only +16h after clanJoinedAt) is STILL protected!
    const promoted = evaluateClanMembershipTransition({
      boundClanId: bound,
      prevStatus: 'unknown',
      prevClanId: '',
      prevRejoinStreak: 0,
      prevRejoinSince: null,
      hasPrevSync: true,
      prevLastSyncedAt: isoAtHours(23),
      firstSeenAt: isoAtHours(0),
      clanJoinedAt: null,
      observedClanId: bound,
      nowIso: isoAtHours(24),
    });
    expect(promoted).toEqual({
      nextClanId: bound,
      nextStatus: 'in_clan',
      nextClanJoinedAt: isoAtHours(24),
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    });

    expect(
      evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: promoted.nextStatus,
        prevClanId: promoted.nextClanId,
        prevRejoinStreak: 0,
        prevRejoinSince: null,
        hasPrevSync: true,
        prevLastSyncedAt: isoAtHours(39),
        firstSeenAt: isoAtHours(0),
        clanJoinedAt: promoted.nextClanJoinedAt,
        observedClanId: '',
        nowIso: isoAtHours(40),
      })
    ).toEqual({
      nextClanId: bound,
      nextStatus: 'in_clan',
      nextClanJoinedAt: isoAtHours(24),
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    });

    // 3. Unknown member who never confirms boundClanId stays unknown before 36h and becomes left at 36h (no event)
    expect(
      evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: 'unknown',
        prevClanId: '',
        prevRejoinStreak: 0,
        prevRejoinSince: null,
        hasPrevSync: true,
        prevLastSyncedAt: isoAtHours(34),
        firstSeenAt: isoAtHours(0),
        clanJoinedAt: null,
        observedClanId: '',
        nowIso: isoAtHours(35),
      }).nextStatus
    ).toBe('unknown');

    expect(
      evaluateClanMembershipTransition({
        boundClanId: bound,
        prevStatus: 'unknown',
        prevClanId: '',
        prevRejoinStreak: 0,
        prevRejoinSince: null,
        hasPrevSync: true,
        prevLastSyncedAt: isoAtHours(35),
        firstSeenAt: isoAtHours(0),
        clanJoinedAt: null,
        observedClanId: '',
        nowIso: isoAtHours(36),
      })
    ).toEqual({
      nextClanId: '',
      nextStatus: 'left',
      nextClanJoinedAt: null,
      nextRejoinStreak: 0,
      nextRejoinSince: null,
      event: null,
    });
  });

  it('prevents stale PUBG clanId flapping end-to-end across runSyncStep and member re-import, and includes member names in events', async () => {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const originalFetch = globalThis.fetch;
    vi.useFakeTimers();
    try {
      const startTime = new Date('2026-12-21T20:00:00.000Z');
      vi.setSystemTime(startTime);

      const env: WorkerEnv = {
        DB: db,
        PUBG_API_KEY: 'test-pubg-key',
        ADMIN_PASSWORD: 'pw',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        DEFAULT_SHARD: 'steam',
      };
      const token = await createSessionToken(env);
      const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const boundClan = 'clan.cj-prod';

      await db
        .prepare(
          `UPDATE clans
           SET slug = 'cj', clan_id = ?, clan_name = 'Pig-PuPu', clan_tag = 'CJ'
           WHERE id = 1`
        )
        .bind(boundClan)
        .run();

      const establishedSinceIso = new Date('2026-12-19T18:00:00.000Z').toISOString();
      const lastSyncedIso = new Date('2026-12-21T18:00:00.000Z').toISOString();
      await db
        .prepare(
          `INSERT INTO members
            (managed_clan_id, account_id, current_name, clan_id, clan_status, clan_joined_at, ban_type, first_seen_at, last_synced_at, created_at, updated_at)
           VALUES (1, 'account.kicked1', 'Maplefrogfrog', ?, 'in_clan', ?, 'Innocent', ?, ?, ?, ?)`
        )
        .bind(boundClan, establishedSinceIso, establishedSinceIso, lastSyncedIso, establishedSinceIso, lastSyncedIso)
        .run();

      let mockClanId = '';
      let mockBanType = 'Innocent';
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/players?')) {
            return new Response(
              JSON.stringify({
                data: [
                  {
                    id: 'account.kicked1',
                    attributes: {
                      name: 'Maplefrogfrog',
                      clanId: mockClanId,
                      banType: mockBanType,
                    },
                    relationships: { matches: { data: [] } },
                  },
                ],
              }),
              {
                status: 200,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '9',
                  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
                },
              }
            );
          }
          return new Response(null, { status: 404 });
        })
      );

      const getMemberRow = () =>
        db
          .prepare(
            `SELECT clan_id, clan_status, clan_rejoin_streak, clan_rejoin_since
             FROM members WHERE managed_clan_id = 1 AND account_id = 'account.kicked1'`
          )
          .first<{
            clan_id: string;
            clan_status: string;
            clan_rejoin_streak: number;
            clan_rejoin_since: string | null;
          }>();

      // Step 1: First empty clanId + ban -> immediate left_clan & banned events WITH player name
      mockClanId = '';
      mockBanType = 'PermanentBan';
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });

      expect(await getMemberRow()).toMatchObject({
        clan_id: '',
        clan_status: 'left',
        clan_rejoin_streak: 0,
        clan_rejoin_since: null,
      });

      const eventsAfterKick = (
        await db
          .prepare('SELECT event_type, title, detail FROM clan_events WHERE managed_clan_id = 1 ORDER BY id ASC')
          .all<{ event_type: string; title: string; detail: string }>()
      ).results ?? [];
      expect(eventsAfterKick).toEqual([
        {
          event_type: 'left_clan',
          title: 'Maplefrogfrog 已退出 CJ 战队',
          detail: 'Maplefrogfrog 当前 clanId 已为空，已不在本战队',
        },
        {
          event_type: 'banned',
          title: 'Maplefrogfrog 触发封禁状态 (PermanentBan)',
          detail: 'Maplefrogfrog · banType: Innocent → PermanentBan',
        },
      ]);

      // Step 2: 6 consecutive stale rounds returning old boundClan (simulating real PUBG 6h sticky cache)
      mockClanId = boundClan;
      for (let i = 1; i <= 6; i++) {
        vi.advanceTimersByTime(70 * 60 * 1000);
        await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
      }
      expect(await getMemberRow()).toMatchObject({
        clan_id: '',
        clan_status: 'left',
        clan_rejoin_streak: 6,
      });

      // Re-importing the same member via /api/admin/members/import while PUBG returns stale clanId MUST NOT bypass debounce
      vi.advanceTimersByTime(5 * 60 * 1000); // within 10m cooldown
      const importRes = await app.fetch(
        new Request('http://localhost/api/admin/members/import?clan=cj', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookie,
          },
          body: JSON.stringify({ names: ['Maplefrogfrog'] }),
        }),
        env
      );
      expect(importRes.status).toBe(200);
      expect(await getMemberRow()).toMatchObject({
        clan_id: '',
        clan_status: 'left',
        clan_rejoin_streak: 6,
      });

      // Step 3: 1 empty clanId reading resets the rejoin streak back to 0 without duplicating left_clan
      mockClanId = '';
      vi.advanceTimersByTime(70 * 60 * 1000);
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
      expect(await getMemberRow()).toMatchObject({
        clan_id: '',
        clan_status: 'left',
        clan_rejoin_streak: 0,
        clan_rejoin_since: null,
      });

      // Step 4: Genuine rejoin -> 10 uninterrupted rounds spanning >= 24h (3h each)
      mockClanId = boundClan;
      for (let r = 1; r <= 9; r++) {
        vi.advanceTimersByTime(3 * 60 * 60 * 1000);
        await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
        expect((await getMemberRow())?.clan_status).toBe('left');
      }

      vi.advanceTimersByTime(3 * 60 * 60 * 1000); // 10th round, 27h since streak start
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
      expect(await getMemberRow()).toEqual({
        clan_id: boundClan,
        clan_status: 'in_clan',
        clan_rejoin_streak: 0,
        clan_rejoin_since: null,
      });

      const finalEvents = (
        await db
          .prepare('SELECT event_type, title, detail FROM clan_events WHERE managed_clan_id = 1 ORDER BY id ASC')
          .all<{ event_type: string; title: string; detail: string }>()
      ).results ?? [];
      expect(finalEvents).toHaveLength(3);
      expect(finalEvents[2]).toEqual({
        event_type: 'joined_clan',
        title: 'Maplefrogfrog 重新加入 CJ 战队',
        detail: `Maplefrogfrog 已连续确认归属本战队 (${boundClan})`,
      });
    } finally {
      vi.useRealTimers();
      globalThis.fetch = originalFetch;
      close();
    }
  });

  it('shields newly imported and adopted members (ZeeruiFU post-join stale cache) without breaking established leave detection', async () => {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const originalFetch = globalThis.fetch;
    vi.useFakeTimers();
    try {
      const startTime = new Date('2026-12-24T14:58:00.000Z');
      vi.setSystemTime(startTime);

      const env: WorkerEnv = {
        DB: db,
        PUBG_API_KEY: 'test-pubg-key',
        ADMIN_PASSWORD: 'pw',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        DEFAULT_SHARD: 'steam',
      };
      const token = await createSessionToken(env);
      const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const boundClan = 'clan.cj-prod';

      await db
        .prepare(
          `UPDATE clans
           SET slug = 'cj', clan_id = ?, clan_name = 'Pig-PuPu', clan_tag = 'CJ'
           WHERE id = 1`
        )
        .bind(boundClan)
        .run();

      const liveClanById: Record<string, string> = {
        'account.zeerui': boundClan, // Fresh replica on import
        'account.stale_import': '', // Stale empty replica on import
        'account.wrong_guy': '', // Truly not a member
        'account.adopted': '', // Stale empty replica right after adopt
      };
      const idByName: Record<string, string> = {
        ZeeruiFU: 'account.zeerui',
        StaleImportNewbie: 'account.stale_import',
        WrongGuy: 'account.wrong_guy',
        AdoptedPeer: 'account.adopted',
      };
      const nameById: Record<string, string> = Object.fromEntries(
        Object.entries(idByName).map(([n, id]) => [id, n])
      );

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/players?filter%5BplayerNames%5D=')) {
            const raw = decodeURIComponent(url.split('filter%5BplayerNames%5D=')[1] ?? '');
            const names = raw.split(',').filter(Boolean);
            return new Response(
              JSON.stringify({
                data: names
                  .filter((n) => Boolean(idByName[n]))
                  .map((name) => {
                    const id = idByName[name];
                    return {
                      id,
                      attributes: { name, clanId: liveClanById[id] ?? '', banType: 'Innocent' },
                      relationships: { matches: { data: [] } },
                    };
                  }),
              }),
              {
                status: 200,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '9',
                  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
                },
              }
            );
          }
          if (url.includes('/players?filter%5BplayerIds%5D=')) {
            const raw = decodeURIComponent(url.split('filter%5BplayerIds%5D=')[1] ?? '');
            const ids = raw.split(',').filter(Boolean);
            return new Response(
              JSON.stringify({
                data: ids
                  .filter((id) => Boolean(nameById[id]))
                  .map((id) => ({
                    id,
                    attributes: {
                      name: nameById[id],
                      clanId: liveClanById[id] ?? '',
                      banType: 'Innocent',
                    },
                    relationships: { matches: { data: [] } },
                  })),
              }),
              {
                status: 200,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '9',
                  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
                },
              }
            );
          }
          return new Response(null, { status: 404 });
        })
      );

      const getStatus = (accountId: string) =>
        db
          .prepare(
            'SELECT clan_id, clan_status, clan_rejoin_streak FROM members WHERE managed_clan_id = 1 AND account_id = ?'
          )
          .bind(accountId)
          .first<{ clan_id: string; clan_status: string; clan_rejoin_streak: number }>();

      // 1. Import 3 newly joined/candidate members at t=0
      const impRes = await app.fetch(
        new Request('http://localhost/api/admin/members/import?clan=cj', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ names: ['ZeeruiFU', 'StaleImportNewbie', 'WrongGuy'] }),
        }),
        env
      );
      expect(impRes.status).toBe(200);

      // ZeeruiFU hit fresh replica -> in_clan; StaleImportNewbie & WrongGuy hit empty -> unknown (NOT left!)
      expect(await getStatus('account.zeerui')).toMatchObject({
        clan_id: boundClan,
        clan_status: 'in_clan',
      });
      expect(await getStatus('account.stale_import')).toMatchObject({
        clan_status: 'unknown',
      });
      expect(await getStatus('account.wrong_guy')).toMatchObject({
        clan_status: 'unknown',
      });

      // 2. Adopt discovered teammate who was already detected in boundClan, even if immediate sync hits stale ''
      await db
        .prepare(
          `INSERT INTO discovered_teammates
            (managed_clan_id, account_id, last_name, matches_with_clan, last_played_at, detected_clan_id, checked_at)
           VALUES (1, 'account.adopted', 'AdoptedPeer', 5, ?, ?, ?)`
        )
        .bind(startTime.toISOString(), boundClan, startTime.toISOString())
        .run();

      const adoptRes = await app.fetch(
        new Request('http://localhost/api/admin/discovered/account.adopted/adopt?clan=cj', {
          method: 'POST',
          headers: { Cookie: cookie },
        }),
        env
      );
      expect(adoptRes.status).toBe(200);
      expect(await getStatus('account.adopted')).toMatchObject({
        clan_id: boundClan,
        clan_status: 'in_clan',
      });

      // 3. t=+1h..+18h: PUBG stale cache hits ZeeruiFU with '' (and even sticky '' for 6h),
      // while StaleImportNewbie hits fresh boundClan at t=+2h then stale '' again at t=+3h
      liveClanById['account.zeerui'] = '';
      vi.advanceTimersByTime(60 * 60 * 1000); // +1h
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
      expect(await getStatus('account.zeerui')).toMatchObject({
        clan_id: boundClan,
        clan_status: 'in_clan',
        clan_rejoin_streak: 0,
      });

      // StaleImportNewbie now hits fresh replica at +2h -> immediately promotes unknown -> in_clan!
      liveClanById['account.stale_import'] = boundClan;
      vi.advanceTimersByTime(60 * 60 * 1000); // +2h
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
      expect(await getStatus('account.stale_import')).toMatchObject({
        clan_id: boundClan,
        clan_status: 'in_clan',
      });

      // At +3h..+18h, both ZeeruiFU and StaleImportNewbie hit stale '' / old clanId -> BOTH stay in_clan!
      liveClanById['account.zeerui'] = 'clan.previous-old';
      liveClanById['account.stale_import'] = '';
      for (const deltaHours of [1, 5, 10]) {
        vi.advanceTimersByTime(deltaHours * 60 * 60 * 1000);
        await runSyncStep(db, env, 'cron', { skipClanRefresh: true });
        expect(await getStatus('account.zeerui')).toMatchObject({
          clan_id: boundClan,
          clan_status: 'in_clan',
        });
        expect(await getStatus('account.stale_import')).toMatchObject({
          clan_id: boundClan,
          clan_status: 'in_clan',
        });
      }

      // Zero false left_clan or joined_clan events during join convergence!
      const eventsDuringGrace = (
        await db
          .prepare('SELECT event_type, title FROM clan_events WHERE managed_clan_id = 1')
          .all<{ event_type: string; title: string }>()
      ).results ?? [];
      expect(eventsDuringGrace).toEqual([]);

      // 4. After 36h grace elapses (+37h total):
      // - ZeeruiFU & StaleImportNewbie & AdoptedPeer converged to boundClan -> stay in_clan
      // - WrongGuy never confirmed boundClan -> transitions unknown -> left (NO left_clan event!)
      liveClanById['account.zeerui'] = boundClan;
      liveClanById['account.stale_import'] = boundClan;
      liveClanById['account.adopted'] = boundClan;
      vi.advanceTimersByTime(19 * 60 * 60 * 1000); // total +37h
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });

      expect(await getStatus('account.zeerui')).toMatchObject({ clan_status: 'in_clan' });
      expect(await getStatus('account.stale_import')).toMatchObject({ clan_status: 'in_clan' });
      expect(await getStatus('account.wrong_guy')).toMatchObject({ clan_status: 'left' });

      const eventsAfterWrongGuy = (
        await db
          .prepare('SELECT event_type, title FROM clan_events WHERE managed_clan_id = 1')
          .all<{ event_type: string; title: string }>()
      ).results ?? [];
      expect(eventsAfterWrongGuy).toEqual([]);

      // 5. Once past grace (+40h), a real leave by ZeeruiFU triggers immediate left_clan!
      liveClanById['account.zeerui'] = '';
      vi.advanceTimersByTime(3 * 60 * 60 * 1000); // total +40h
      await runSyncStep(db, env, 'cron', { skipClanRefresh: true });

      expect(await getStatus('account.zeerui')).toMatchObject({
        clan_id: '',
        clan_status: 'left',
      });
      const eventsAfterRealLeave = (
        await db
          .prepare('SELECT event_type, title FROM clan_events WHERE managed_clan_id = 1')
          .all<{ event_type: string; title: string }>()
      ).results ?? [];
      expect(eventsAfterRealLeave).toEqual([
        { event_type: 'left_clan', title: 'ZeeruiFU 已退出 CJ 战队' },
      ]);
    } finally {
      vi.useRealTimers();
      globalThis.fetch = originalFetch;
      close();
    }
  });
});

describe('v1.3.0 admin batch workflows, discovered rotation, chunked import & exemption expiry', () => {
  const migrationsDir = path.resolve(process.cwd(), 'migrations');

  it('batch-updates exemptions and batch-deletes members while preserving multi-clan shared records and writing 1 audit log', async () => {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    try {
      const env: WorkerEnv = {
        DB: db,
        ADMIN_PASSWORD: 'pw',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        DEFAULT_SHARD: 'steam',
      };
      const token = await createSessionToken(env);
      const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const nowIso = '2026-12-22T08:00:00.000Z';

      await db.batch([
        db.prepare("UPDATE clans SET slug = 'cj', clan_name = 'CJ One' WHERE id = 1"),
        db
          .prepare(
            `INSERT INTO clans (id, slug, clan_id, clan_name, clan_tag, shard, is_default, created_at, updated_at)
             VALUES (2, 'cj2', '', 'CJ Two', 'CJ2', 'steam', 0, ?, ?)`
          )
          .bind(nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, clan_status, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.left1', 'LeftOne', 'left', ?, ?, ?)`
          )
          .bind(nowIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, clan_status, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.shared1', 'SharedHero', 'left', ?, ?, ?)`
          )
          .bind(nowIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, clan_status, first_seen_at, created_at, updated_at)
             VALUES (2, 'account.shared1', 'SharedHero', 'in_clan', ?, ?, ?)`
          )
          .bind(nowIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO member_matches (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name, is_valid_activity)
             VALUES ('m-left1', 'account.left1', ?, '2026-12-22', 'squad', 'official', 'Baltic_Main', 1)`
          )
          .bind(nowIso),
        db
          .prepare(
            `INSERT INTO member_matches (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name, is_valid_activity)
             VALUES ('m-shared1', 'account.shared1', ?, '2026-12-22', 'squad', 'official', 'Baltic_Main', 1)`
          )
          .bind(nowIso),
      ]);

      // 1. Batch enable exemption
      const exOn = await app.fetch(
        new Request('http://localhost/api/admin/members/batch?clan=cj', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            action: 'set_exempt',
            accountIds: ['account.left1', 'account.shared1'],
            isExempt: true,
            exemptReason: '出差',
            exemptUntil: '2026-12-31',
          }),
        }),
        env
      );
      expect(exOn.status).toBe(200);
      expect(await exOn.json()).toEqual({
        ok: true,
        count: 2,
        names: ['LeftOne', 'SharedHero'],
      });

      // 2. Batch disable exemption (clears reason & date)
      const exOff = await app.fetch(
        new Request('http://localhost/api/admin/members/batch?clan=cj', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            action: 'set_exempt',
            accountIds: ['account.left1'],
            isExempt: false,
          }),
        }),
        env
      );
      expect(exOff.status).toBe(200);
      const afterOff = await db
        .prepare("SELECT is_exempt, exempt_reason, exempt_until FROM members WHERE managed_clan_id = 1 AND account_id = 'account.left1'")
        .first<{ is_exempt: number; exempt_reason: string; exempt_until: string }>();
      expect(afterOff).toEqual({ is_exempt: 0, exempt_reason: '', exempt_until: '' });

      // 3. Batch delete both from Clan #1 -> orphan LeftOne's matches deleted, SharedHero's matches preserved for Clan #2!
      const delRes = await app.fetch(
        new Request('http://localhost/api/admin/members/batch?clan=cj', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            action: 'delete',
            accountIds: ['account.left1', 'account.shared1'],
          }),
        }),
        env
      );
      expect(delRes.status).toBe(200);
      expect(await delRes.json()).toEqual({
        ok: true,
        count: 2,
        names: ['LeftOne', 'SharedHero'],
      });

      const remainingMatches = (
        await db.prepare('SELECT account_id FROM member_matches').all<{ account_id: string }>()
      ).results ?? [];
      expect(remainingMatches).toEqual([{ account_id: 'account.shared1' }]);

      const logs = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/audit-logs?scope=clan&clan=cj', {
            headers: { Cookie: cookie },
          }),
          env
        )
      ).json()) as AdminAuditLogListResponse;
      expect(logs.items.map((i) => i.action)).toEqual([
        'member.batch_delete',
        'member.batch_update',
        'member.batch_update',
      ]);
      expect(logs.items[0].detail.meta).toMatchObject({
        deletedCount: 2,
        leftCount: 2,
        cleanedSharedCount: 1,
      });
    } finally {
      close();
    }
  });

  it('rotates discovered teammate checks via checked_at without getting stuck on solo players and supports batch adopt/dismiss', async () => {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const originalFetch = globalThis.fetch;
    try {
      const env: WorkerEnv = {
        DB: db,
        PUBG_API_KEY: 'test-key',
        ADMIN_PASSWORD: 'pw',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        DEFAULT_SHARD: 'steam',
      };
      const token = await createSessionToken(env);
      const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const boundClan = 'clan.bound1';
      const nowIso = '2026-12-22T08:00:00.000Z';

      await db
        .prepare("UPDATE clans SET slug = 'cj', clan_id = ?, clan_name = 'CJ One' WHERE id = 1")
        .bind(boundClan)
        .run();

      // Seed 12 discovered teammates: top 10 are solo/outsiders, #11 is in boundClan, #12 stays unchecked initially
      const stmts: D1PreparedStatement[] = [];
      for (let i = 1; i <= 12; i++) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO discovered_teammates
                (managed_clan_id, account_id, last_name, matches_with_clan, last_played_at, sample_clan_mates)
               VALUES (1, ?, ?, ?, ?, '["Alpha"]')`
            )
            .bind(`account.d${String(i).padStart(2, '0')}`, `Peer_${i}`, 20 - i, nowIso)
        );
      }
      await db.batch(stmts);

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/players?filter%5BplayerIds%5D=')) {
            const rawIds = decodeURIComponent(url.split('filter%5BplayerIds%5D=')[1] ?? '');
            const ids = rawIds.split(',').filter(Boolean);
            return new Response(
              JSON.stringify({
                data: ids.map((id) => ({
                  id,
                  attributes: {
                    name: id.replace('account.d', 'Peer_'),
                    // d01..d05 solo (empty clanId!), d06..d10 other clan, d11 in boundClan, d12 other clan
                    clanId:
                      id === 'account.d11'
                        ? boundClan
                        : Number(id.slice(-2)) <= 5
                          ? ''
                          : 'clan.other',
                    banType: 'Innocent',
                  },
                  relationships: { matches: { data: [] } },
                })),
              }),
              {
                status: 200,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '9',
                  'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
                },
              }
            );
          }
          return new Response(null, { status: 404 });
        })
      );

      // Check #1: checks top 10 (d01..d10), stamps checked_at even on solo players (d01..d05), 2 unchecked remain
      const chk1 = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/discovered/check?clan=cj', {
            method: 'POST',
            headers: { Cookie: cookie },
          }),
          env
        )
      ).json()) as { checked: number; inBoundCount: number; uncheckedRemaining: number };
      expect(chk1).toMatchObject({ checked: 10, inBoundCount: 0, uncheckedRemaining: 2 });

      // Dismiss outsiders BEFORE check #2 -> must dismiss ONLY the 10 checked outsiders, NOT unchecked d11/d12!
      const dismissOutsiders = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/discovered/batch?clan=cj', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ action: 'dismiss', mode: 'outsiders' }),
          }),
          env
        )
      ).json()) as { ok: boolean; count: number };
      expect(dismissOutsiders).toMatchObject({ ok: true, count: 10 });

      // Check #2: checks the remaining 2 (d11, d12), finds d11 in boundClan!
      const chk2 = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/discovered/check?clan=cj', {
            method: 'POST',
            headers: { Cookie: cookie },
          }),
          env
        )
      ).json()) as { checked: number; inBoundCount: number; uncheckedRemaining: number };
      expect(chk2).toMatchObject({ checked: 2, inBoundCount: 1, uncheckedRemaining: 0 });

      // GET /discovered shows both remaining items with checkedAt populated & d11 first
      const discList = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/discovered?clan=cj', {
            headers: { Cookie: cookie },
          }),
          env
        )
      ).json()) as { items: DiscoveredTeammateDTO[] };
      expect(discList.items).toHaveLength(2);
      expect(discList.items[0]).toMatchObject({ accountId: 'account.d11', inBoundClan: true });
      expect(discList.items[0].checkedAt).not.toBeNull();

      // Batch adopt all in-bound discovered teammates -> adopts d11 only
      const adoptRes = (await (
        await app.fetch(
          new Request('http://localhost/api/admin/discovered/batch?clan=cj', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie },
            body: JSON.stringify({ action: 'adopt', mode: 'in_bound' }),
          }),
          env
        )
      ).json()) as { ok: boolean; count: number; names: string[] };
      expect(adoptRes).toMatchObject({ ok: true, count: 1, names: ['Peer_11'] });

      const adoptedRow = await db
        .prepare("SELECT account_id FROM members WHERE managed_clan_id = 1 AND account_id = 'account.d11'")
        .first<{ account_id: string }>();
      expect(adoptedRow).toEqual({ account_id: 'account.d11' });
    } finally {
      globalThis.fetch = originalFetch;
      close();
    }
  });

  it('returns skipped names and rateLimitReset when /members/import hits 429 mid-chunk', async () => {
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    const originalFetch = globalThis.fetch;
    try {
      const env: WorkerEnv = {
        DB: db,
        PUBG_API_KEY: 'test-key',
        ADMIN_PASSWORD: 'pw',
        SESSION_SECRET: '0123456789abcdef0123456789abcdef',
        DEFAULT_SHARD: 'steam',
      };
      const token = await createSessionToken(env);
      const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const resetTs = Math.floor(Date.now() / 1000) + 45;
      let callCount = 0;

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/players?filter%5BplayerNames%5D=')) {
            callCount++;
            if (callCount === 2) {
              return new Response(JSON.stringify({ errors: [{ title: 'Too Many Requests' }] }), {
                status: 429,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '0',
                  'x-ratelimit-reset': String(resetTs),
                },
              });
            }
            const raw = decodeURIComponent(url.split('filter%5BplayerNames%5D=')[1] ?? '');
            const names = raw.split(',').filter(Boolean);
            return new Response(
              JSON.stringify({
                data: names.map((name, idx) => ({
                  id: `account.imp_${idx}`,
                  attributes: { name, clanId: '', banType: 'Innocent' },
                  relationships: { matches: { data: [] } },
                })),
              }),
              {
                status: 200,
                headers: {
                  'x-ratelimit-limit': '10',
                  'x-ratelimit-remaining': '0',
                  'x-ratelimit-reset': String(resetTs),
                },
              }
            );
          }
          return new Response(null, { status: 404 });
        })
      );

      const names15 = Array.from({ length: 15 }, (_, idx) => `Player_${idx + 1}`);
      const res = await app.fetch(
        new Request('http://localhost/api/admin/members/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ names: names15, batchIndex: 1, totalBatches: 2 }),
        }),
        env
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        added: string[];
        skipped: string[];
        rateLimited: boolean;
        rateLimitReset: number | null;
      };
      expect(json.added).toHaveLength(10);
      expect(json.skipped).toEqual(['Player_11', 'Player_12', 'Player_13', 'Player_14', 'Player_15']);
      expect(json.rateLimited).toBe(true);
      expect(json.rateLimitReset).toBe(resetTs);
    } finally {
      globalThis.fetch = originalFetch;
      close();
    }
  });

  it('respects exemptUntil expiration in exemption helpers and buildPurgeExport', () => {
    const today = '2026-12-22';
    expect(isExemptionExpired('', today)).toBe(false);
    expect(isExemptionExpired('2026-12-22', today)).toBe(false);
    expect(isExemptionExpired('2026-12-23', today)).toBe(false);
    expect(isExemptionExpired('2026-12-21', today)).toBe(true);
    expect(isExemptionActive({ isExempt: true, exemptUntil: '' }, today)).toBe(true);
    expect(isExemptionActive({ isExempt: true, exemptUntil: '2026-12-22' }, today)).toBe(true);
    expect(isExemptionActive({ isExempt: true, exemptUntil: '2026-12-21' }, today)).toBe(false);
    expect(isExemptionActive({ isExempt: false, exemptUntil: '2026-12-30' }, today)).toBe(false);

    const makeMember = (
      name: string,
      opts: Partial<MemberSummaryDTO> = {}
    ): MemberSummaryDTO => ({
      accountId: `account.${name}`,
      currentName: name,
      previousNames: [],
      nickname: '',
      role: 'member',
      clanId: 'clan.1',
      clanStatus: 'in_clan',
      banType: 'Innocent',
      status: 'critical',
      lastMatchAt: '2026-11-01T00:00:00Z',
      firstSeenAt: '2026-10-01T00:00:00Z',
      lastSyncedAt: '2026-12-22T00:00:00Z',
      inactiveHours: 1200,
      inactiveDays: 50,
      firstSeenDaysAgo: 80,
      matches14d: 0,
      squadMatches14d: 0,
      wins14d: 0,
      hours14d: 0,
      matches30d: 0,
      score: { total: 0, matchPts: 0, hourPts: 0, squadPts: 0 },
      spark14: [],
      hasAnomaly: false,
      ...opts,
    });

    const members: MemberSummaryDTO[] = [
      makeMember('ActiveExempt', { isExempt: true, exemptUntil: '2026-12-31' }),
      makeMember('ExpiredExempt', { isExempt: true, exemptUntil: '2026-12-20' }),
      makeMember('NormalOverdue', { isExempt: false }),
    ];

    const selected = selectPurgeCandidates({
      members,
      days: 10,
      includeLeft: true,
      includeUnknown: true,
      isAdmin: true,
      excludeProtected: true,
      todayShanghai: today,
    });

    expect(selected.skippedProtected).toBe(1);
    expect(selected.expiredProtected).toBe(1);
    expect(selected.targets.map((m) => m.currentName)).toEqual(['ExpiredExempt', 'NormalOverdue']);
  });
});
