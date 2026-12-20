import { useMemo, useRef, useState } from 'react';
import { Calendar, DateField, DatePicker } from '@heroui/react';
import {
  CalendarDate,
  getLocalTimeZone,
  parseDate,
  today,
  type DateValue,
} from '@internationalized/date';
import { X } from 'lucide-react';

interface TacticalDatePickerProps {
  value: string; // YYYY-MM-DD or ''
  onChange: (nextIsoDate: string) => void;
  ariaLabel?: string;
  className?: string;
  placement?: 'bottom' | 'bottom start' | 'bottom end' | 'top' | 'top start' | 'top end';
}

function safeParseCalendarDate(raw: string): CalendarDate | null {
  const trimmed = (raw || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  try {
    return parseDate(trimmed);
  } catch {
    return null;
  }
}

export function TacticalDatePicker({
  value,
  onChange,
  ariaLabel = '选择日期',
  className,
  placement = 'bottom end',
}: TacticalDatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const groupRef = useRef<HTMLDivElement>(null);

  const parsedValue = useMemo(() => safeParseCalendarDate(value), [value]);

  const { minCalendarDate, maxCalendarDate } = useMemo(() => {
    const nowYear = new Date().getFullYear();
    const minYear = Math.min(nowYear - 1, parsedValue?.year ?? nowYear - 1);
    const maxYear = Math.max(nowYear + 10, parsedValue?.year ?? nowYear + 10);
    return {
      minCalendarDate: new CalendarDate(minYear, 1, 1),
      maxCalendarDate: new CalendarDate(maxYear, 12, 31),
    };
  }, [parsedValue?.year]);

  function handleChange(next: DateValue | null) {
    onChange(next ? next.toString() : '');
  }

  function applyQuickDays(daysFromToday: number) {
    const target = today(getLocalTimeZone()).add({ days: daysFromToday });
    onChange(target.toString());
    setIsOpen(false);
  }

  return (
    <DatePicker
      aria-label={ariaLabel}
      value={parsedValue}
      onChange={handleChange}
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      className={className ? `w-full ${className}` : 'w-full'}
    >
      <div
        ref={groupRef}
        className="w-full"
        onClickCapture={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-slot="date-picker-trigger"], [data-clear-date]')) {
            return;
          }
          setIsOpen(true);
        }}
      >
        <DateField.Group fullWidth className="cursor-pointer">
          <DateField.Input className="font-mono-num cursor-pointer text-[13px]">
            {(segment) => <DateField.Segment segment={segment} className="cursor-pointer" />}
          </DateField.Input>

          <DateField.Suffix className="me-1.5 flex items-center gap-0.5">
            {parsedValue && (
              <button
                type="button"
                data-clear-date="true"
                aria-label="清除日期"
                title="清除截止日期"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange('');
                }}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-white/10 hover:text-slate-100"
              >
                <X className="h-3 w-3" />
              </button>
            )}
            <DatePicker.Trigger
              aria-label="打开日历选择日期"
              className="inline-flex size-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-slate-100"
            >
              <DatePicker.TriggerIndicator />
            </DatePicker.Trigger>
          </DateField.Suffix>
        </DateField.Group>
      </div>

      <DatePicker.Popover
        placement={placement}
        shouldCloseOnInteractOutside={(el) => !groupRef.current?.contains(el)}
        className="rounded-2xl border border-white/12 bg-[#131924] p-3.5 shadow-2xl"
      >
        <Calendar
          aria-label={ariaLabel}
          minValue={minCalendarDate}
          maxValue={maxCalendarDate}
        >
          <Calendar.Header>
            <Calendar.YearPickerTrigger>
              <Calendar.YearPickerTriggerHeading />
              <Calendar.YearPickerTriggerIndicator />
            </Calendar.YearPickerTrigger>
            <Calendar.NavButton slot="previous" />
            <Calendar.NavButton slot="next" />
          </Calendar.Header>

          <Calendar.Grid>
            <Calendar.GridHeader>
              {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
            </Calendar.GridHeader>
            <Calendar.GridBody>
              {(date) => <Calendar.Cell date={date} />}
            </Calendar.GridBody>
          </Calendar.Grid>

          <Calendar.YearPickerGrid>
            <Calendar.YearPickerGridBody>
              {({ year }) => <Calendar.YearPickerCell year={year} />}
            </Calendar.YearPickerGridBody>
          </Calendar.YearPickerGrid>
        </Calendar>

        {/* Tactical Quick Expiry Presets */}
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5 text-[11px]">
          <div className="flex items-center gap-1">
            {(
              [
                [7, '+7天'],
                [30, '+30天'],
                [0, '今天'],
              ] as const
            ).map(([offset, label]) => (
              <button
                key={label}
                type="button"
                onClick={() => applyQuickDays(offset)}
                className="cursor-pointer rounded-md border border-white/[0.08] bg-white/[0.04] px-2 py-1 font-medium text-slate-200 transition-colors hover:border-amber-400/35 hover:bg-amber-400/12 hover:text-amber-200"
              >
                {label}
              </button>
            ))}
          </div>

          {parsedValue && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setIsOpen(false);
              }}
              className="cursor-pointer rounded-md px-1.5 py-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
            >
              清除
            </button>
          )}
        </div>
      </DatePicker.Popover>
    </DatePicker>
  );
}
