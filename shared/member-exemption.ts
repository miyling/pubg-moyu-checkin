import type { MemberSummaryDTO } from './types';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Current calendar date (YYYY-MM-DD) in Asia/Shanghai (UTC+8), consistent with daily heatmaps.
 */
export function getShanghaiTodayDate(nowMs = Date.now()): string {
  const shifted = new Date(nowMs + 8 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/**
 * Returns true when an exemption end date (YYYY-MM-DD) is strictly earlier than today (UTC+8).
 * Empty or invalid dates represent indefinite protection (not expired).
 */
export function isExemptionExpired(
  exemptUntil?: string | null,
  todayShanghai = getShanghaiTodayDate()
): boolean {
  const clean = String(exemptUntil ?? '').trim();
  if (!clean || !ISO_DATE_RE.test(clean)) return false;
  return todayShanghai > clean;
}

/**
 * Returns true when a member currently holds an active (non-expired) private exemption.
 */
export function isExemptionActive(
  member: { isExempt?: boolean; exemptUntil?: string | null },
  todayShanghai = getShanghaiTodayDate()
): boolean {
  return Boolean(member.isExempt) && !isExemptionExpired(member.exemptUntil, todayShanghai);
}

/**
 * Filter purge-list candidates while silently skipping active (non-expired) private exemptions
 * and tracking how many matched members had expired exemptions.
 */
export function selectPurgeCandidates(params: {
  members: MemberSummaryDTO[];
  days: number;
  includeLeft: boolean;
  includeUnknown: boolean;
  isAdmin: boolean;
  excludeProtected: boolean;
  todayShanghai?: string;
}): { targets: MemberSummaryDTO[]; skippedProtected: number; expiredProtected: number } {
  let skippedProtected = 0;
  let expiredProtected = 0;
  const targets = params.members.filter((m) => {
    const isLeft = m.clanStatus === 'left' || m.banType !== 'Innocent';
    const isUnknown = m.inactiveDays === null;
    const isOver = m.inactiveDays !== null && m.inactiveDays >= params.days;
    const matched =
      isOver || (params.includeUnknown && isUnknown) || (params.includeLeft && isLeft);
    if (!matched) return false;
    if (params.isAdmin && params.excludeProtected && m.isExempt) {
      if (isExemptionActive(m, params.todayShanghai)) {
        skippedProtected++;
        return false;
      }
      if (isExemptionExpired(m.exemptUntil, params.todayShanghai)) {
        expiredProtected++;
      }
    }
    return true;
  });
  return { targets, skippedProtected, expiredProtected };
}
