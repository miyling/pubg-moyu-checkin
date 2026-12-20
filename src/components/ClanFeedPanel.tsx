import { useMemo, useState } from 'react';
import { Button, Chip } from '@heroui/react';
import {
  AlertTriangle,
  ArrowUpRight,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trophy,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import type { ClanEventDTO, ClanEventType } from '../../shared/types';
import { formatDateTime, getMapBadgeClass } from '../lib/format';

interface ClanFeedPanelProps {
  events: ClanEventDTO[];
  onSelectMember: (accountId: string) => void;
}

type FeedFilter = 'all' | 'chicken_dinner' | 'clan' | 'anomaly' | 'comeback';

const EVENT_STYLE: Record<
  ClanEventType,
  {
    label: string;
    chipColor: 'warning' | 'danger' | 'success' | 'accent' | 'default';
    cardBorder: string;
  }
> = {
  chicken_dinner: {
    label: '吃鸡战报',
    chipColor: 'warning',
    cardBorder: 'border-amber-400/25 bg-gradient-to-r from-amber-500/[0.08] to-transparent',
  },
  clan_level_up: {
    label: '战队升级',
    chipColor: 'warning',
    cardBorder: 'border-amber-400/25 bg-amber-500/[0.06]',
  },
  member_count_change: {
    label: '人数变动',
    chipColor: 'accent',
    cardBorder: 'border-sky-400/20 bg-sky-500/[0.04]',
  },
  joined_clan: {
    label: '加入战队',
    chipColor: 'success',
    cardBorder: 'border-emerald-400/20 bg-emerald-500/[0.04]',
  },
  left_clan: {
    label: '退出战队',
    chipColor: 'danger',
    cardBorder: 'border-rose-400/25 bg-rose-500/[0.06]',
  },
  renamed: {
    label: '改名追踪',
    chipColor: 'warning',
    cardBorder: 'border-amber-400/18 bg-white/[0.025]',
  },
  banned: {
    label: '封禁预警',
    chipColor: 'danger',
    cardBorder: 'border-rose-500/35 bg-rose-500/[0.08]',
  },
  unbanned: {
    label: '封禁解除',
    chipColor: 'success',
    cardBorder: 'border-emerald-400/20 bg-white/[0.025]',
  },
  comeback: {
    label: '老将回归',
    chipColor: 'success',
    cardBorder: 'border-emerald-400/22 bg-emerald-500/[0.04]',
  },
};

function EventIcon({ type }: { type: ClanEventType }) {
  switch (type) {
    case 'chicken_dinner':
      return <Trophy className="h-4 w-4 text-amber-300" />;
    case 'clan_level_up':
      return <Sparkles className="h-4 w-4 text-amber-300" />;
    case 'left_clan':
      return <UserMinus className="h-4 w-4 text-rose-400" />;
    case 'joined_clan':
    case 'member_count_change':
      return <UserPlus className="h-4 w-4 text-sky-400" />;
    case 'banned':
      return <ShieldAlert className="h-4 w-4 text-rose-400" />;
    case 'comeback':
      return <RotateCcw className="h-4 w-4 text-emerald-400" />;
    default:
      return <AlertTriangle className="h-4 w-4 text-amber-400" />;
  }
}

export function ClanFeedPanel({ events, onSelectMember }: ClanFeedPanelProps) {
  const [filter, setFilter] = useState<FeedFilter>('all');

  const counts = useMemo(() => {
    let wins = 0;
    let clan = 0;
    let anomaly = 0;
    let comeback = 0;
    for (const ev of events) {
      if (ev.eventType === 'chicken_dinner') wins++;
      if (
        ['left_clan', 'joined_clan', 'member_count_change', 'clan_level_up'].includes(ev.eventType)
      ) {
        clan++;
      }
      if (['left_clan', 'renamed', 'banned', 'unbanned'].includes(ev.eventType)) anomaly++;
      if (ev.eventType === 'comeback') comeback++;
    }
    return { total: events.length, wins, clan, anomaly, comeback };
  }, [events]);

  const visible = useMemo(() => {
    return events.filter((ev) => {
      if (filter === 'all') return true;
      if (filter === 'chicken_dinner') return ev.eventType === 'chicken_dinner';
      if (filter === 'clan') {
        return ['left_clan', 'joined_clan', 'member_count_change', 'clan_level_up'].includes(
          ev.eventType
        );
      }
      if (filter === 'anomaly') {
        return ['left_clan', 'renamed', 'banned', 'unbanned'].includes(ev.eventType);
      }
      if (filter === 'comeback') return ev.eventType === 'comeback';
      return true;
    });
  }, [events, filter]);

  return (
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['all', `全部动态 (${counts.total})`],
            ['chicken_dinner', `吃鸡战报 (${counts.wins})`],
            ['clan', `进退队与升级 (${counts.clan})`],
            ['anomaly', `改名与封禁 (${counts.anomaly})`],
            ['comeback', `老将回归 (${counts.comeback})`],
          ] as Array<[FeedFilter, string]>
        ).map(([k, label]) => (
          <Button
            key={k}
            size="sm"
            variant={filter === k ? 'primary' : 'secondary'}
            onPress={() => setFilter(k)}
            className="rounded-full px-3 text-xs"
          >
            {label}
          </Button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="bento-surface rounded-2xl px-6 py-14 text-center text-xs text-slate-400">
          暂无该分类下的战队动态，完成同步后会自动记录吃鸡战报与成员变动事件。
        </div>
      ) : (
        <div className="space-y-2.5">
          {visible.map((ev) => {
            const st = EVENT_STYLE[ev.eventType] ?? EVENT_STYLE.renamed;
            const mapLabel = typeof ev.meta.mapLabel === 'string' ? ev.meta.mapLabel : '';
            const clickable = Boolean(ev.accountId);

            return (
              <div
                key={ev.id}
                onClick={() => ev.accountId && onSelectMember(ev.accountId)}
                className={`flex flex-col gap-2 rounded-2xl border p-4 transition sm:flex-row sm:items-center sm:justify-between ${st.cardBorder} ${
                  clickable ? 'cursor-pointer hover:border-amber-400/40' : ''
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-black/30 border border-white/[0.08]">
                    <EventIcon type={ev.eventType} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Chip size="sm" variant="soft" color={st.chipColor}>
                        {st.label}
                      </Chip>
                      {mapLabel && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${getMapBadgeClass(mapLabel)}`}
                        >
                          {mapLabel}
                        </span>
                      )}
                      <span className="font-semibold text-slate-100 text-sm">{ev.title}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-300/85">{ev.detail}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 sm:justify-end shrink-0">
                  <span className="font-mono-num text-xs text-slate-400">
                    {formatDateTime(ev.occurredAt)}
                  </span>
                  {clickable && <ArrowUpRight className="h-4 w-4 text-slate-500" />}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
