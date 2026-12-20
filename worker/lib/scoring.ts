import type { ActivityStatus, ScoreBreakdown } from '../../shared/types';

export interface ActivityThresholds {
  activeDaysThreshold: number;
  warningDaysThreshold: number;
  criticalDaysThreshold: number;
}

export interface ScoreWeights {
  scoreMatchWeight: number;
  scoreHourWeight: number;
  scoreSquadBonus: number;
}

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Exclude basic training/tutorial runs from clan activity & contribution scoring.
 */
export function isValidActivityMatch(matchType: string, mapName: string): boolean {
  const mt = (matchType || '').toLowerCase();
  if (mt === 'tutorialatoz' || mt === 'training') return false;
  if (mapName === 'Range_Main') return false;
  return true;
}

/**
 * Only classic Battle Royale modes count as "吃鸡" (Chicken Dinner), excluding 8v8 TDM / Arcade rounds.
 */
export function isBattleRoyaleWinEligible(matchType: string, gameMode: string): boolean {
  const mt = (matchType || '').toLowerCase();
  const gm = (gameMode || '').toLowerCase();
  if (mt === 'arcade' || mt === 'custom' || mt === 'tutorialatoz' || mt === 'training') {
    return false;
  }
  if (
    gm === 'tdm' ||
    gm.startsWith('mordor') ||
    gm.startsWith('bbr') ||
    gm.startsWith('war') ||
    gm.startsWith('lab')
  ) {
    return false;
  }
  return true;
}

export function computeInactiveTiming(
  lastMatchAt: string | null,
  firstSeenAt: string,
  nowMs = Date.now()
): { inactiveHours: number | null; inactiveDays: number | null; firstSeenDaysAgo: number } {
  const firstSeenMs = new Date(firstSeenAt).getTime();
  const firstSeenDaysAgo = Number.isFinite(firstSeenMs)
    ? Math.max(0, Math.floor((nowMs - firstSeenMs) / DAY_MS))
    : 0;

  if (!lastMatchAt) {
    return { inactiveHours: null, inactiveDays: null, firstSeenDaysAgo };
  }

  const lastMs = new Date(lastMatchAt).getTime();
  if (!Number.isFinite(lastMs)) {
    return { inactiveHours: null, inactiveDays: null, firstSeenDaysAgo };
  }

  const diffMs = Math.max(0, nowMs - lastMs);
  const inactiveHours = Number((diffMs / HOUR_MS).toFixed(1));
  const inactiveDays = Number((diffMs / DAY_MS).toFixed(1));
  return { inactiveHours, inactiveDays, firstSeenDaysAgo };
}

/**
 * Classify a member strictly by real match activity (protected status never alters public tier).
 */
export function classifyActivityStatus(
  inactiveDays: number | null,
  thresholds: ActivityThresholds
): ActivityStatus {
  if (inactiveDays === null) return 'unknown';
  if (inactiveDays <= thresholds.activeDaysThreshold) return 'active';
  if (inactiveDays <= thresholds.warningDaysThreshold) return 'warning';
  if (inactiveDays <= thresholds.criticalDaysThreshold) return 'inactive';
  return 'critical';
}

export function computeContributionScore(
  matches14d: number,
  hours14d: number,
  squadMatches14d: number,
  weights: ScoreWeights
): ScoreBreakdown {
  const matchPts = Math.round(matches14d * weights.scoreMatchWeight);
  const hourPts = Math.round(hours14d * weights.scoreHourWeight);
  const squadPts = Math.round(squadMatches14d * weights.scoreSquadBonus);
  return {
    total: matchPts + hourPts + squadPts,
    matchPts,
    hourPts,
    squadPts,
  };
}

/**
 * Return real comeback gap in days ONLY when a member plays a brand-new match
 * after onboarding/initial backfill and genuinely had a gap >= warningDaysThreshold.
 */
export function evaluateComebackGap(params: {
  prevLastMatchAt: string | null;
  newMatchAt: string;
  firstSeenAt: string;
  warningDaysThreshold: number;
}): number | null {
  if (!params.prevLastMatchAt) return null;
  const prevMs = new Date(params.prevLastMatchAt).getTime();
  const matchMs = new Date(params.newMatchAt).getTime();
  const firstSeenMs = new Date(params.firstSeenAt).getTime();
  if (!Number.isFinite(prevMs) || !Number.isFinite(matchMs) || !Number.isFinite(firstSeenMs)) {
    return null;
  }
  if (matchMs <= prevMs) return null;
  // Never trigger comeback for historical backfill matches or during the initial 6h onboarding window
  if (matchMs - firstSeenMs < 6 * HOUR_MS) return null;

  const gapDays = (matchMs - prevMs) / DAY_MS;
  if (gapDays < params.warningDaysThreshold) return null;
  return Number(gapDays.toFixed(1));
}
