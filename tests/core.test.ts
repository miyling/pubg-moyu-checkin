import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSqliteD1 } from '../server/d1-sqlite';
import type { WorkerEnv } from '../worker/env';
import {
  createSessionToken,
  parseCookie,
  timingSafeEqual,
  verifyAdminPassword,
  verifySessionToken,
} from '../worker/lib/auth';
import { getMapLabel, toShanghaiDateString } from '../worker/lib/maps';
import { parseMatchPayload, parseRateLimitHeaders } from '../worker/lib/pubg';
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

describe('self-hosted SQLite D1 adapter', () => {
  it('applies migrations and supports D1-compatible prepare, bind, first, all, run, and batch', async () => {
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const { db, close } = createSqliteD1(':memory:', migrationsDir);
    try {
      const cfg = await db
        .prepare('SELECT clan_name, warning_days_threshold, critical_days_threshold FROM clan_config WHERE id = ?')
        .bind(1)
        .first<{
          clan_name: string;
          warning_days_threshold: number;
          critical_days_threshold: number;
        }>();
      expect(cfg).toEqual({
        clan_name: '我的战队',
        warning_days_threshold: 10,
        critical_days_threshold: 30,
      });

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
});
