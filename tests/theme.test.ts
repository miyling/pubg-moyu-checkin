import { describe, expect, it } from 'vitest';
import {
  applyResolvedThemeToRoot,
  parseThemePreference,
  resolveTheme,
  type ThemeRootElement,
} from '../shared/theme';

describe('theme preference & resolution', () => {
  it('defaults to system for missing or invalid stored values', () => {
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference(undefined)).toBe('system');
    expect(parseThemePreference('')).toBe('system');
    expect(parseThemePreference('sepia')).toBe('system');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('dark')).toBe('dark');
  });

  it('follows system color scheme by default and honors explicit light/dark overrides', () => {
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('dark', true)).toBe('dark');
  });

  it('applies class, data-theme, and colorScheme cleanly when switching between light and dark', () => {
    const classes = new Set<string>(['dark']);
    const attrs = new Map<string, string>([['data-theme', 'dark']]);
    const style = { colorScheme: 'dark' };

    const mockRoot: ThemeRootElement = {
      classList: {
        toggle: (token: string, force?: boolean) => {
          if (force) classes.add(token);
          else classes.delete(token);
          return classes.has(token);
        },
      },
      setAttribute: (name: string, value: string) => {
        attrs.set(name, value);
      },
      style,
    };

    applyResolvedThemeToRoot('light', mockRoot);
    expect([...classes]).toEqual(['light']);
    expect(attrs.get('data-theme')).toBe('light');
    expect(style.colorScheme).toBe('light');

    applyResolvedThemeToRoot('dark', mockRoot);
    expect([...classes]).toEqual(['dark']);
    expect(attrs.get('data-theme')).toBe('dark');
    expect(style.colorScheme).toBe('dark');
  });
});
