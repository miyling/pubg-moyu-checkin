import { compareMembers } from '../../shared/member-sort';
import type { ActivityStatus, MemberSummaryDTO } from '../../shared/types';

export const STATUS_META: Record<
  ActivityStatus,
  {
    label: string;
    chipColor: 'success' | 'warning' | 'danger' | 'default';
    hex: string;
    textClass: string;
    barClass: string;
  }
> = {
  active: {
    label: '活跃',
    chipColor: 'success',
    hex: '#34d399',
    textClass: 'text-emerald-600 dark:text-emerald-400',
    barClass: 'bg-emerald-500 dark:bg-emerald-400',
  },
  warning: {
    label: '预警',
    chipColor: 'warning',
    hex: '#fbbf24',
    textClass: 'text-amber-600 dark:text-amber-400',
    barClass: 'bg-amber-500 dark:bg-amber-400',
  },
  inactive: {
    label: '失活',
    chipColor: 'warning',
    hex: '#fb923c',
    textClass: 'text-orange-600 dark:text-orange-400',
    barClass: 'bg-orange-500 dark:bg-orange-400',
  },
  critical: {
    label: '严重失活',
    chipColor: 'danger',
    hex: '#f87171',
    textClass: 'text-rose-600 dark:text-rose-400',
    barClass: 'bg-rose-500',
  },
  unknown: {
    label: '无近14天记录',
    chipColor: 'default',
    hex: '#94a3b8',
    textClass: 'text-slate-500 dark:text-slate-400',
    barClass: 'bg-slate-400',
  },
};

export function formatInactiveLabel(m: Pick<MemberSummaryDTO, 'inactiveHours' | 'inactiveDays' | 'firstSeenDaysAgo'>): string {
  if (m.inactiveHours === null || m.inactiveDays === null) {
    const floorDays = Math.max(14, m.firstSeenDaysAgo || 14);
    return `>${floorDays} 天无记录`;
  }
  if (m.inactiveHours < 1) {
    return '刚刚活跃';
  }
  if (m.inactiveHours < 24) {
    return `${Math.round(m.inactiveHours)} 小时前`;
  }
  return `${m.inactiveDays.toFixed(1).replace(/\.0$/, '')} 天未活跃`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '近14天无记录';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateTimePrecise(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`;
}

export function getInitials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '');
  return (clean.slice(0, 2) || name.slice(0, 2)).toUpperCase();
}

export function getMapBadgeClass(mapLabel: string): string {
  switch (mapLabel) {
    case '艾伦格':
      return 'bg-emerald-500/12 text-emerald-700 border border-emerald-500/25 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/25';
    case '米拉玛':
      return 'bg-amber-500/12 text-amber-700 border border-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/25';
    case '泰戈':
      return 'bg-sky-500/12 text-sky-700 border border-sky-500/25 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/25';
    case '荣都':
      return 'bg-teal-500/12 text-teal-700 border border-teal-500/25 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/25';
    case '维寒迪':
      return 'bg-blue-500/12 text-blue-700 border border-blue-500/25 dark:bg-blue-400/15 dark:text-blue-200 dark:border-blue-400/25';
    case '帝斯顿':
      return 'bg-violet-500/12 text-violet-700 border border-violet-500/25 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/25';
    case '萨诺':
    case '天堂度假村':
      return 'bg-lime-500/12 text-lime-700 border border-lime-600/25 dark:bg-lime-500/15 dark:text-lime-300 dark:border-lime-500/25';
    case '豪宅':
      return 'bg-orange-500/12 text-orange-700 border border-orange-500/25 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/25';
    default:
      return 'bg-slate-500/12 text-slate-700 border border-slate-500/25 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/25';
  }
}

export function formatGameMode(mode: string): string {
  const map: Record<string, string> = {
    'squad-fpp': '四排 FPP',
    squad: '四排 TPP',
    'duo-fpp': '双排 FPP',
    duo: '双排 TPP',
    'solo-fpp': '单排 FPP',
    solo: '单排 TPP',
    'normal-squad-fpp': '常规四排 FPP',
    'normal-squad': '常规四排 TPP',
    tdm: '团队淘汰',
    ibr: '极速模式',
    mordor: '爆破模式',
    'mordor-fpp': '爆破 FPP',
    bbr: '蓝圈爆破',
    'bbr-fpp': '蓝圈爆破 FPP',
  };
  return map[(mode || '').toLowerCase()] ?? (mode || '未知模式');
}

export function formatMatchType(matchType: string): { label: string; isRanked: boolean } {
  const mt = (matchType || '').toLowerCase();
  if (mt === 'competitive') return { label: '竞技排位', isRanked: true };
  if (mt === 'arcade') return { label: '街机', isRanked: false };
  if (mt === 'event' || mt === 'seasonal') return { label: '活动', isRanked: false };
  if (mt === 'airoyale') return { label: '休闲', isRanked: false };
  if (mt === 'custom') return { label: '自定义', isRanked: false };
  return { label: '常规', isRanked: false };
}

export function formatDurationMMSS(seconds: number): string {
  const sec = Math.max(0, Math.round(seconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function buildPurgeExport(params: {
  members: MemberSummaryDTO[];
  clanName: string;
  days: number;
  includeLeft: boolean;
  includeUnknown: boolean;
  isAdmin: boolean;
  excludeProtected: boolean;
  format: 'text' | 'markdown' | 'csv';
}): { count: number; skippedProtected: number; text: string } {
  let skippedProtected = 0;
  const targets = params.members
    .filter((m) => {
      const isLeft = m.clanStatus === 'left' || m.banType !== 'Innocent';
      const isUnknown = m.inactiveDays === null;
      const isOver = m.inactiveDays !== null && m.inactiveDays >= params.days;
      const matched =
        isOver || (params.includeUnknown && isUnknown) || (params.includeLeft && isLeft);
      if (!matched) return false;
      if (params.isAdmin && params.excludeProtected && m.isExempt) {
        skippedProtected++;
        return false;
      }
      return true;
    })
    .sort((a, b) => compareMembers(a, b, 'inactive_desc'));

  const today = new Date().toISOString().slice(0, 10);

  if (params.format === 'csv') {
    const header = '游戏ID,备注,活跃状态,未活跃时长,最后对局,14天场次,战队归属,封禁状态';
    const rows = targets.map((m) =>
      [
        m.currentName,
        m.nickname,
        STATUS_META[m.status].label,
        formatInactiveLabel(m),
        formatDateTime(m.lastMatchAt),
        m.matches14d,
        m.clanStatus === 'left' ? '已离队' : '在队',
        m.banType,
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
    return { count: targets.length, skippedProtected, text: [header, ...rows].join('\n') };
  }

  if (params.format === 'markdown') {
    const head = `### ${params.clanName} 待清理名单（${today} · 阈值 ≥${params.days} 天，共 ${targets.length} 人）\n\n| 游戏 ID | 备注 | 未活跃 | 异常标记 |\n|---|---|---|---|`;
    const rows = targets.map((m) => {
      const flags = [
        m.clanStatus === 'left' ? '已离队' : '',
        m.banType !== 'Innocent' ? m.banType : '',
      ]
        .filter(Boolean)
        .join(' / ');
      return `| ${m.currentName} | ${m.nickname || '—'} | ${formatInactiveLabel(m)} | ${flags || '—'} |`;
    });
    return { count: targets.length, skippedProtected, text: [head, ...rows].join('\n') };
  }

  const lines = [
    `【${params.clanName} 活跃排查 / 待清理名单】(${today})`,
    `条件：连续 ≥${params.days} 天未活跃${params.includeLeft ? ' 或已离队/封禁' : ''}（共 ${targets.length} 人）`,
    '--------------------------------',
    ...targets.map((m, idx) => {
      const extra: string[] = [];
      if (m.clanStatus === 'left') extra.push('已离队');
      if (m.banType !== 'Innocent') extra.push(m.banType);
      if (m.nickname) extra.push(m.nickname);
      return `${idx + 1}. ${m.currentName} — ${formatInactiveLabel(m)}${extra.length ? `（${extra.join(' · ')}）` : ''}`;
    }),
    '--------------------------------',
    '如有特殊情况未能上线，请私信管理报备。',
  ];

  return { count: targets.length, skippedProtected, text: lines.join('\n') };
}
