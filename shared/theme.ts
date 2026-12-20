export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'moyu-theme';

export interface ThemeRootElement {
  classList: {
    toggle: (token: string, force?: boolean) => boolean;
  };
  setAttribute: (name: string, value: string) => void;
  style: {
    colorScheme: string;
  };
}

export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  return systemPrefersDark ? 'dark' : 'light';
}

export function applyResolvedThemeToRoot(
  resolved: ResolvedTheme,
  root: ThemeRootElement | null | undefined
): void {
  if (!root) return;
  const isDark = resolved === 'dark';
  root.classList.toggle('dark', isDark);
  root.classList.toggle('light', !isDark);
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = resolved;
}
