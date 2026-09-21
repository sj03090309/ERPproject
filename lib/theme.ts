export const THEME_COOKIE = 'erp-theme';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export function parseThemePreference(value: string | undefined): ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference)
    ? value as ThemePreference
    : 'system';
}
