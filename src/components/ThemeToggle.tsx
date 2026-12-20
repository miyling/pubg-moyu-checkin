import { useState } from 'react';
import { Button, Popover } from '@heroui/react';
import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useTheme, type ThemePreference } from '../lib/theme';

const OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  Icon: typeof Monitor;
}> = [
  { id: 'system', label: '跟随系统', Icon: Monitor },
  { id: 'light', label: '浅色主题', Icon: Sun },
  { id: 'dark', label: '深色主题', Icon: Moon },
];

export function ThemeToggle() {
  const { preference, resolvedTheme, systemTheme, setPreference } = useTheme();
  const [open, setOpen] = useState(false);

  const resolvedLabel = resolvedTheme === 'dark' ? '深色' : '浅色';
  const systemLabel = systemTheme === 'dark' ? '深色' : '浅色';
  const titleText =
    preference === 'system'
      ? `外观主题：跟随系统（当前${resolvedLabel}）`
      : `外观主题：${resolvedLabel}模式`;

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button
        size="sm"
        variant="ghost"
        isIconOnly
        aria-label={titleText}
      >
        {resolvedTheme === 'dark' ? (
          <Moon className="h-4 w-4" />
        ) : (
          <Sun className="h-4 w-4" />
        )}
      </Button>

      <Popover.Content
        placement="bottom end"
        offset={6}
        className="w-52 rounded-xl border border-slate-900/10 bg-overlay p-0 shadow-xl dark:border-white/12"
      >
        <Popover.Dialog aria-label="选择外观主题" className="space-y-0.5 p-1.5 outline-none">
          {OPTIONS.map(({ id, label, Icon }) => {
            const active = preference === id;
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  setPreference(id);
                  setOpen(false);
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'bg-amber-500/12 text-amber-800 dark:bg-amber-400/14 dark:text-amber-200'
                    : 'text-slate-700 hover:bg-slate-900/[0.05] hover:text-slate-950 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-slate-50'
                }`}
              >
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      active
                        ? 'text-amber-600 dark:text-amber-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  <span>{label}</span>
                  {id === 'system' && (
                    <span className="text-[10.5px] font-normal text-slate-500 dark:text-slate-400">
                      ({systemLabel})
                    </span>
                  )}
                </span>
                {active && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
                )}
              </button>
            );
          })}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
