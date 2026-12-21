import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClanAnalyticsPayload, DashboardPayload } from '../shared/types';
import { createSqliteD1 } from '../server/d1-sqlite';
import type { WorkerEnv } from '../worker/env';
import { app } from '../worker/index';
import { createSessionToken, SESSION_COOKIE_NAME } from '../worker/lib/auth';
import { buildClanAnalytics, parseAnalyticsRange } from '../worker/lib/analytics';
import { getShanghaiDateParts, normalizeCanonicalMapId } from '../worker/lib/maps';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'migrations');

function makeTestEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('not found', { status: 404 })) } as unknown as Fetcher,
    PUBG_API_KEY: 'test-key',
    ADMIN_PASSWORD: 'secret-password',
    SESSION_SECRET: 'super-secret-signing-key-32-chars!!',
    DEFAULT_SHARD: 'steam',
  };
}

describe('analytics helpers & pure aggregation', () => {
  it('parses analytics ranges safely with 14d default', () => {
    expect(parseAnalyticsRange('14d')).toBe('14d');
    expect(parseAnalyticsRange('30d')).toBe('30d');
    expect(parseAnalyticsRange('90D')).toBe('90d');
    expect(parseAnalyticsRange('all')).toBe('all');
    expect(parseAnalyticsRange('invalid')).toBe('14d');
    expect(parseAnalyticsRange(null)).toBe('14d');
  });

  it('normalizes legacy Erangel_Main to Baltic_Main and extracts UTC+8 weekday/hour accurately', () => {
    expect(normalizeCanonicalMapId('Erangel_Main')).toBe('Baltic_Main');
    expect(normalizeCanonicalMapId('Baltic_Main')).toBe('Baltic_Main');
    expect(normalizeCanonicalMapId('Tiger_Main')).toBe('Tiger_Main');

    // 2026-12-20T17:30:00Z -> 2026-12-21 01:30 UTC+8 (Monday, hour=1)
    const parts = getShanghaiDateParts('2026-12-20T17:30:00.000Z');
    expect(parts).toEqual({ date: '2026-12-21', dayOfWeek: 0, hour: 1 });

    // 2026-12-19T13:15:00Z -> 2026-12-19 21:15 UTC+8 (Saturday, dayOfWeek=5, hour=21)
    const satNight = getShanghaiDateParts('2026-12-19T13:15:00.000Z');
    expect(satNight).toEqual({ date: '2026-12-19', dayOfWeek: 5, hour: 21 });
  });

  it('aggregates schedule heatmap, map stats, squad pairs, and all 8 fun awards with strict clan isolation', () => {
    const nowMs = Date.parse('2026-12-21T12:00:00.000Z');
    const result = buildClanAnalytics({
      clan: {
        id: 1,
        slug: 'alpha',
        score_match_weight: 4,
        score_hour_weight: 6,
        score_squad_bonus: 3,
        show_fun_board: 1,
      },
      members: [
        { account_id: 'account.a', current_name: 'Alpha', nickname: '队长' },
        { account_id: 'account.b', current_name: 'Bravo', nickname: '医疗兵' },
        { account_id: 'account.c', current_name: 'Charlie', nickname: '狙击手' },
      ],
      rows: [
        // Match 1: Sat 21:30 UTC+8 (Erangel_Main, squad win with A+B+C)
        {
          match_id: 'm1',
          account_id: 'account.a',
          match_created_at: '2026-12-19T13:30:00.000Z',
          match_date: '2026-12-19',
          game_mode: 'squad',
          match_type: 'official',
          map_name: 'Erangel_Main',
          roster_id: 'r1',
          time_survived: 1800,
          kills: 5,
          assists: 4,
          damage_dealt: 650,
          win_place: 1,
          won: 1,
          revives: 1,
          longest_kill: 180,
        },
        {
          match_id: 'm1',
          account_id: 'account.b',
          match_created_at: '2026-12-19T13:30:00.000Z',
          match_date: '2026-12-19',
          game_mode: 'squad',
          match_type: 'official',
          map_name: 'Erangel_Main',
          roster_id: 'r1',
          time_survived: 1750,
          kills: 2,
          assists: 2,
          damage_dealt: 310,
          win_place: 1,
          won: 1,
          revives: 5,
          longest_kill: 95,
        },
        {
          match_id: 'm1',
          account_id: 'account.c',
          match_created_at: '2026-12-19T13:30:00.000Z',
          match_date: '2026-12-19',
          game_mode: 'squad',
          match_type: 'official',
          map_name: 'Erangel_Main',
          roster_id: 'r1',
          time_survived: 1700,
          kills: 6,
          assists: 1,
          damage_dealt: 820,
          win_place: 1,
          won: 1,
          revives: 0,
          longest_kill: 423.7,
        },
        // Match 2: Sun 02:15 UTC+8 (Baltic_Main, late-night solo by A)
        {
          match_id: 'm2',
          account_id: 'account.a',
          match_created_at: '2026-12-19T18:15:00.000Z',
          match_date: '2026-12-20',
          game_mode: 'squad',
          match_type: 'official',
          map_name: 'Baltic_Main',
          roster_id: 'r2',
          time_survived: 1400,
          kills: 1,
          assists: 2,
          damage_dealt: 210,
          win_place: 8,
          won: 0,
          revives: 0,
          longest_kill: 60,
        },
        // Match 3: Mon 21:00 UTC+8 (Tiger_Main, TDM win should NOT count toward BR wins or map stats)
        {
          match_id: 'm3',
          account_id: 'account.a',
          match_created_at: '2026-12-21T13:00:00.000Z',
          match_date: '2026-12-21',
          game_mode: 'tdm',
          match_type: 'arcade',
          map_name: 'Tiger_Main',
          roster_id: 'r3',
          time_survived: 600,
          kills: 15,
          assists: 5,
          damage_dealt: 1800,
          win_place: 1,
          won: 1,
          revives: 0,
          longest_kill: 0,
        },
      ],
      range: '14d',
      nowMs,
    });

    expect(result.totalValidMatches).toBe(3);
    expect(result.totalSquadMatches).toBe(1);
    expect(result.totalWins).toBe(1); // TDM win excluded
    expect(result.activeMembersInRange).toBe(3);
    expect(result.scheduleHeatmap).toHaveLength(168);

    // Saturday 21:00 UTC+8 cell should have 1 match and 3 player-matches
    const sat21 = result.scheduleHeatmap.find((c) => c.dayOfWeek === 5 && c.hour === 21);
    expect(sat21).toEqual({ dayOfWeek: 5, hour: 21, matches: 1, playerMatches: 3 });

    // Erangel_Main and Baltic_Main merged into single Baltic_Main entry (2 BR matches, 1 win => 50%)
    expect(result.mapStats).toHaveLength(1);
    expect(result.mapStats[0]).toMatchObject({
      mapId: 'Baltic_Main',
      mapLabel: '艾伦格',
      matches: 2,
      squadMatches: 1,
      wins: 1,
      winRate: 50,
      sharePct: 100,
    });

    expect(result.funBoardEnabled).toBe(true);
    expect(result.funBoard).toHaveLength(8);

    const byKey = Object.fromEntries(result.funBoard.map((c) => [c.key, c]));
    expect(byKey.medic.entries[0]).toMatchObject({ currentName: 'Bravo', value: 5, formattedValue: '5 次' });
    expect(byKey.sniper.entries[0]).toMatchObject({ currentName: 'Charlie', value: 424, formattedValue: '424m' });
    expect(byKey.social.entries[0].value).toBe(2); // played with 2 distinct clanmates
    expect(byKey.night_owl.entries[0]).toMatchObject({ currentName: 'Alpha', value: 1 });
    expect(byKey.wingman.entries[0]).toMatchObject({ currentName: 'Alpha', value: 11 });
    expect(byKey.lucky_chicken.entries).toHaveLength(3); // each won m1 (TDM win excluded)
    expect(byKey.marathon.entries[0]).toMatchObject({ currentName: 'Alpha', value: 3800 });
    expect(byKey.attendance.entries[0]).toMatchObject({ currentName: 'Alpha', value: 3 }); // Dec 19, 20, 21 streak!
  });

  it('hides funBoard payload completely when show_fun_board is disabled', () => {
    const result = buildClanAnalytics({
      clan: {
        id: 1,
        slug: 'alpha',
        score_match_weight: 4,
        score_hour_weight: 6,
        score_squad_bonus: 3,
        show_fun_board: 0,
      },
      members: [{ account_id: 'account.a', current_name: 'Alpha', nickname: '' }],
      rows: [
        {
          match_id: 'm1',
          account_id: 'account.a',
          match_created_at: '2026-12-21T10:00:00.000Z',
          match_date: '2026-12-21',
          game_mode: 'squad',
          match_type: 'official',
          map_name: 'Baltic_Main',
          roster_id: 'r1',
          time_survived: 1200,
          kills: 3,
          assists: 2,
          damage_dealt: 400,
          win_place: 1,
          won: 1,
          revives: 2,
          longest_kill: 210,
        },
      ],
      range: '14d',
      nowMs: Date.parse('2026-12-21T12:00:00.000Z'),
    });

    expect(result.funBoardEnabled).toBe(false);
    expect(result.funBoard).toEqual([]);
  });
});

describe('analytics & fun board toggle HTTP integration (SQLite + migrations)', () => {
  it('defaults showFunBoard to true, toggles via PUT /api/admin/config with audit log, and serves /api/analytics', async () => {
    const { db, close } = createSqliteD1(':memory:', MIGRATIONS_DIR);
    try {
      const env = makeTestEnv(db);
      const nowIso = new Date().toISOString();
      const today = nowIso.slice(0, 10);

      // Seed member + match + roster stats
      await db.batch([
        db
          .prepare(
            `INSERT INTO members (managed_clan_id, account_id, current_name, first_seen_at, created_at, updated_at)
             VALUES (1, 'account.medic', 'DoctorOne', ?, ?, ?)`
          )
          .bind(nowIso, nowIso, nowIso),
        db
          .prepare(
            `INSERT INTO member_matches
              (match_id, account_id, match_created_at, match_date, game_mode, match_type, map_name,
               is_valid_activity, roster_id, time_survived, kills, assists, damage_dealt, win_place, won)
             VALUES ('match-1', 'account.medic', ?, ?, 'squad', 'official', 'Tiger_Main', 1, 'r1', 1500, 4, 3, 520, 1, 1)`
          )
          .bind(nowIso, today),
        db
          .prepare(
            `INSERT INTO match_roster_members
              (match_id, roster_id, account_id, player_name, kills, assists, revives, longest_kill, damage_dealt, time_survived, win_place)
             VALUES ('match-1', 'r1', 'account.medic', 'DoctorOne', 4, 3, 4, 312.4, 520, 1500, 1)`
          ),
      ]);

      // 1. Default dashboard & analytics should have showFunBoard = true
      const dashRes = await app.fetch(new Request('http://local/api/dashboard'), env);
      expect(dashRes.status).toBe(200);
      const dash = (await dashRes.json()) as DashboardPayload;
      expect(dash.config.showFunBoard).toBe(true);

      const anaRes1 = await app.fetch(new Request('http://local/api/analytics?range=30d'), env);
      expect(anaRes1.status).toBe(200);
      const ana1 = (await anaRes1.json()) as ClanAnalyticsPayload;
      expect(ana1.range).toBe('30d');
      expect(ana1.funBoardEnabled).toBe(true);
      expect(ana1.funBoard.find((c) => c.key === 'medic')?.entries[0]?.value).toBe(4);
      expect(ana1.funBoard.find((c) => c.key === 'sniper')?.entries[0]?.value).toBe(312);
      expect(ana1.mapStats[0]).toMatchObject({ mapId: 'Tiger_Main', mapLabel: '泰戈', wins: 1 });

      // 2. Admin disables showFunBoard via PUT /api/admin/config
      const token = await createSessionToken(env);
      const cfgRes = await app.fetch(
        new Request('http://local/api/admin/config', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Cookie: `${SESSION_COOKIE_NAME}=${token}`,
          },
          body: JSON.stringify({
            activeDaysThreshold: 3,
            warningDaysThreshold: 10,
            criticalDaysThreshold: 30,
            scoreMatchWeight: 4,
            scoreHourWeight: 6,
            scoreSquadBonus: 3,
            showFunBoard: false,
          }),
        }),
        env
      );
      expect(cfgRes.status).toBe(200);

      // 3. Public analytics now hides funBoard
      const anaRes2 = await app.fetch(new Request('http://local/api/analytics?range=all'), env);
      expect(anaRes2.status).toBe(200);
      const ana2 = (await anaRes2.json()) as ClanAnalyticsPayload;
      expect(ana2.funBoardEnabled).toBe(false);
      expect(ana2.funBoard).toEqual([]);

      // 4. Audit log recorded the showFunBoard change
      const auditRow = await db
        .prepare(`SELECT detail_json FROM admin_audit_logs WHERE action = 'config.update' ORDER BY id DESC LIMIT 1`)
        .first<{ detail_json: string }>();
      expect(auditRow?.detail_json).toContain('showFunBoard');
    } finally {
      close();
    }
  });
});
