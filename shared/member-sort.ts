import type { MemberSummaryDTO } from './types';

export type MemberSortKey =
  | 'inactive_desc'
  | 'inactive_asc'
  | 'score_desc'
  | 'squad_desc'
  | 'matches_desc';

type SortableMember = Pick<
  MemberSummaryDTO,
  | 'currentName'
  | 'lastMatchAt'
  | 'firstSeenAt'
  | 'firstSeenDaysAgo'
  | 'inactiveHours'
  | 'inactiveDays'
  | 'matches14d'
  | 'squadMatches14d'
  | 'score'
>;

function parseTimestampMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function getFallbackInactiveHours(m: SortableMember): number | null {
  if (m.inactiveHours !== null && Number.isFinite(m.inactiveHours)) return m.inactiveHours;
  if (m.inactiveDays !== null && Number.isFinite(m.inactiveDays)) return m.inactiveDays * 24;
  return null;
}

function compareNames(a: SortableMember, b: SortableMember): number {
  return (
    a.currentName.localeCompare(b.currentName, undefined, { sensitivity: 'base' }) ||
    a.currentName.localeCompare(b.currentName)
  );
}

function compareUnknownLongestFirst(a: SortableMember, b: SortableMember): number {
  const aFirst = parseTimestampMs(a.firstSeenAt);
  const bFirst = parseTimestampMs(b.firstSeenAt);
  if (aFirst !== null && bFirst !== null && aFirst !== bFirst) {
    return aFirst - bFirst;
  }
  if (a.firstSeenDaysAgo !== b.firstSeenDaysAgo) {
    return b.firstSeenDaysAgo - a.firstSeenDaysAgo;
  }
  return compareNames(a, b);
}

/**
 * Compare two members strictly by how long they have been inactive.
 * Uses exact `lastMatchAt` millisecond timestamps so members within the same
 * 0.1-day (2.4h) bucket never tie and scramble into alphabetical order.
 */
function compareInactivityCore(
  a: SortableMember,
  b: SortableMember,
  direction: 'desc' | 'asc'
): number {
  const aMs = parseTimestampMs(a.lastMatchAt);
  const bMs = parseTimestampMs(b.lastMatchAt);

  if (aMs !== null && bMs !== null) {
    if (aMs !== bMs) {
      return direction === 'desc' ? aMs - bMs : bMs - aMs;
    }
    return 0;
  }

  const aFallback = aMs === null ? getFallbackInactiveHours(a) : null;
  const bFallback = bMs === null ? getFallbackInactiveHours(b) : null;
  const aKnown = aMs !== null || aFallback !== null;
  const bKnown = bMs !== null || bFallback !== null;

  if (!aKnown && !bKnown) {
    return direction === 'desc'
      ? compareUnknownLongestFirst(a, b)
      : compareUnknownLongestFirst(b, a);
  }
  if (!aKnown) return direction === 'desc' ? -1 : 1;
  if (!bKnown) return direction === 'desc' ? 1 : -1;

  if (aFallback !== null && bFallback !== null && aFallback !== bFallback) {
    return direction === 'desc' ? bFallback - aFallback : aFallback - bFallback;
  }
  return 0;
}

export function compareMembers(
  a: SortableMember,
  b: SortableMember,
  sortBy: MemberSortKey
): number {
  switch (sortBy) {
    case 'inactive_desc': {
      const primary = compareInactivityCore(a, b, 'desc');
      if (primary !== 0) return primary;
      if (a.score.total !== b.score.total) return a.score.total - b.score.total;
      if (a.matches14d !== b.matches14d) return a.matches14d - b.matches14d;
      return compareNames(a, b);
    }
    case 'inactive_asc': {
      const primary = compareInactivityCore(a, b, 'asc');
      if (primary !== 0) return primary;
      if (a.score.total !== b.score.total) return b.score.total - a.score.total;
      if (a.matches14d !== b.matches14d) return b.matches14d - a.matches14d;
      return compareNames(a, b);
    }
    case 'score_desc': {
      if (a.score.total !== b.score.total) return b.score.total - a.score.total;
      if (a.matches14d !== b.matches14d) return b.matches14d - a.matches14d;
      const recency = compareInactivityCore(a, b, 'asc');
      if (recency !== 0) return recency;
      return compareNames(a, b);
    }
    case 'squad_desc': {
      if (a.squadMatches14d !== b.squadMatches14d) return b.squadMatches14d - a.squadMatches14d;
      if (a.score.total !== b.score.total) return b.score.total - a.score.total;
      const recency = compareInactivityCore(a, b, 'asc');
      if (recency !== 0) return recency;
      return compareNames(a, b);
    }
    case 'matches_desc': {
      if (a.matches14d !== b.matches14d) return b.matches14d - a.matches14d;
      if (a.score.total !== b.score.total) return b.score.total - a.score.total;
      const recency = compareInactivityCore(a, b, 'asc');
      if (recency !== 0) return recency;
      return compareNames(a, b);
    }
  }
}

export function sortMembers<T extends SortableMember>(members: readonly T[], sortBy: MemberSortKey): T[] {
  return [...members].sort((a, b) => compareMembers(a, b, sortBy));
}
