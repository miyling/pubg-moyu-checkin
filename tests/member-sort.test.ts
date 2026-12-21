import { describe, expect, it } from 'vitest';
import { sortMembers } from '../shared/member-sort';
import { computeInactiveTiming } from '../worker/lib/scoring';

interface TestMember {
  currentName: string;
  lastMatchAt: string | null;
  firstSeenAt: string;
  firstSeenDaysAgo: number;
  inactiveHours: number | null;
  inactiveDays: number | null;
  matches14d: number;
  squadMatches14d: number;
  score: { total: number; matchPts: number; hourPts: number; squadPts: number };
}

function makeMember(
  currentName: string,
  lastMatchAt: string | null,
  opts: {
    nowMs: number;
    firstSeenAt?: string;
    score?: number;
    matches14d?: number;
    squadMatches14d?: number;
  }
): TestMember {
  const firstSeenAt = opts.firstSeenAt ?? '2026-11-01T00:00:00Z';
  const timing = computeInactiveTiming(lastMatchAt, firstSeenAt, opts.nowMs);
  const total = opts.score ?? 100;
  return {
    currentName,
    lastMatchAt,
    firstSeenAt,
    firstSeenDaysAgo: timing.firstSeenDaysAgo,
    inactiveHours: timing.inactiveHours,
    inactiveDays: timing.inactiveDays,
    matches14d: opts.matches14d ?? 10,
    squadMatches14d: opts.squadMatches14d ?? 5,
    score: { total, matchPts: total, hourPts: 0, squadPts: 0 },
  };
}

describe('member roster sorting precision', () => {
  const nowMs = Date.parse('2026-12-22T03:07:00+08:00');

  it('orders members within the same 2.4h inactiveDays bucket strictly by exact lastMatchAt timestamp', () => {
    // Reproduces the screenshot scenario: multiple members share inactiveDays = 0.1 or 0.2
    // and arrived from SQL in alphabetical order.
    const members = [
      makeMember('AniRuW_', '2026-12-22T01:42:00+08:00', { nowMs, score: 602 }),
      makeMember('Awake_WXR', '2026-12-21T23:39:00+08:00', { nowMs, score: 436 }),
      makeMember('Charlie_W-Aug12L', '2026-12-22T01:22:00+08:00', { nowMs, score: 222 }),
      makeMember('ElevenQuQ', '2026-12-21T23:39:00+08:00', { nowMs, score: 478 }),
      makeMember('heypgr-hh', '2026-12-21T21:33:00+08:00', { nowMs, score: 495 }),
      makeMember('JOHE_ZiYe', '2026-12-21T23:39:00+08:00', { nowMs, score: 717 }),
      makeMember('lietianlong', '2026-12-21T21:50:00+08:00', { nowMs, score: 288 }),
      makeMember('melodyxlh', '2026-12-21T22:46:00+08:00', { nowMs, score: 194 }),
      makeMember('O711i_-', '2026-12-22T02:02:00+08:00', { nowMs, score: 783 }),
      makeMember('songhuarong520', '2026-12-21T21:50:00+08:00', { nowMs, score: 289 }),
      makeMember('yangdaye59', '2026-12-22T00:13:00+08:00', { nowMs, score: 219 }),
    ];

    // Confirm the input indeed had rounded inactiveDays ties
    expect(members.find((m) => m.currentName === 'AniRuW_')!.inactiveDays).toBe(0.1);
    expect(members.find((m) => m.currentName === 'Awake_WXR')!.inactiveDays).toBe(0.1);

    const descNames = sortMembers(members, 'inactive_desc').map((m) => m.currentName);
    expect(descNames).toEqual([
      'heypgr-hh', // 21:33
      'lietianlong', // 21:50 (score 288)
      'songhuarong520', // 21:50 (score 289)
      'melodyxlh', // 22:46
      'Awake_WXR', // 23:39 (score 436)
      'ElevenQuQ', // 23:39 (score 478)
      'JOHE_ZiYe', // 23:39 (score 717)
      'yangdaye59', // 00:13
      'Charlie_W-Aug12L', // 01:22
      'AniRuW_', // 01:42
      'O711i_-', // 02:02
    ]);

    const ascNames = sortMembers(members, 'inactive_asc').map((m) => m.currentName);
    expect(ascNames).toEqual([
      'O711i_-', // 02:02
      'AniRuW_', // 01:42
      'Charlie_W-Aug12L', // 01:22
      'yangdaye59', // 00:13
      'JOHE_ZiYe', // 23:39 (score 717)
      'ElevenQuQ', // 23:39 (score 478)
      'Awake_WXR', // 23:39 (score 436)
      'melodyxlh', // 22:46
      'songhuarong520', // 21:50 (score 289)
      'lietianlong', // 21:50 (score 288)
      'heypgr-hh', // 21:33
    ]);
  });

  it('places unknown-activity members at top for inactive_desc and bottom for inactive_asc, ordered by firstSeenAt', () => {
    const members = [
      makeMember('RecentPlayer', '2026-12-22T01:00:00+08:00', { nowMs }),
      makeMember('NewUnknown', null, { nowMs, firstSeenAt: '2026-12-10T00:00:00Z' }),
      makeMember('OldUnknown', null, { nowMs, firstSeenAt: '2026-11-01T00:00:00Z' }),
      makeMember('OldPlayer', '2026-12-01T00:00:00+08:00', { nowMs }),
    ];

    expect(sortMembers(members, 'inactive_desc').map((m) => m.currentName)).toEqual([
      'OldUnknown',
      'NewUnknown',
      'OldPlayer',
      'RecentPlayer',
    ]);

    expect(sortMembers(members, 'inactive_asc').map((m) => m.currentName)).toEqual([
      'RecentPlayer',
      'OldPlayer',
      'NewUnknown',
      'OldUnknown',
    ]);
  });

  it('breaks score/squad/matches ties deterministically by secondary metric and recency', () => {
    const members = [
      makeMember('OlderTie', '2026-12-21T20:00:00+08:00', {
        nowMs,
        score: 300,
        matches14d: 20,
        squadMatches14d: 10,
      }),
      makeMember('NewerTie', '2026-12-22T02:00:00+08:00', {
        nowMs,
        score: 300,
        matches14d: 20,
        squadMatches14d: 10,
      }),
      makeMember('HigherMatches', '2026-12-21T19:00:00+08:00', {
        nowMs,
        score: 300,
        matches14d: 25,
        squadMatches14d: 8,
      }),
    ];

    expect(sortMembers(members, 'score_desc').map((m) => m.currentName)).toEqual([
      'HigherMatches',
      'NewerTie',
      'OlderTie',
    ]);

    expect(sortMembers(members, 'squad_desc').map((m) => m.currentName)).toEqual([
      'NewerTie',
      'OlderTie',
      'HigherMatches',
    ]);

    expect(sortMembers(members, 'matches_desc').map((m) => m.currentName)).toEqual([
      'HigherMatches',
      'NewerTie',
      'OlderTie',
    ]);
  });
});
