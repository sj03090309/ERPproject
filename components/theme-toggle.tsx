'use client';

import type { ReactNode } from 'react';
import { useTheme } from './theme-provider';
import type { ThemePreference } from '@/lib/theme';

const OPTIONS: Array<{ value: ThemePreference; label: string; shortLabel: string; icon: ReactNode }> = [
  {
    value: 'system',
    label: '기기 설정',
    shortLabel: '자동',
    icon: <svg viewBox="0 0 20 20" aria-hidden><rect x="2.5" y="3.5" width="15" height="10.5" rx="2"/><path d="M7 17h6M10 14v3"/></svg>,
  },
  {
    value: 'light',
    label: '라이트 모드',
    shortLabel: '밝게',
    icon: <svg viewBox="0 0 20 20" aria-hidden><circle cx="10" cy="10" r="3.25"/><path d="M10 1.75v2M10 16.25v2M1.75 10h2M16.25 10h2M4.17 4.17l1.42 1.42M14.41 14.41l1.42 1.42M15.83 4.17l-1.42 1.42M5.59 14.41l-1.42 1.42"/></svg>,
  },
  {
    value: 'dark',
    label: '다크 모드',
    shortLabel: '어둡게',
    icon: <svg viewBox="0 0 20 20" aria-hidden><path d="M16.6 12.9A7.2 7.2 0 0 1 7.1 3.4a7.2 7.2 0 1 0 9.5 9.5Z"/></svg>,
  },
];

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const { preference, setPreference } = useTheme();

  return (
    <div
      role="group"
      aria-label="화면 모드"
      className="theme-toggle inline-flex rounded-xl border border-line bg-surface-muted p-1 shadow-[var(--shadow-card)]"
    >
      {OPTIONS.map((option) => {
        const active = preference === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            aria-label={option.label}
            title={option.label}
            onClick={() => setPreference(option.value)}
            className={`theme-option inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold ${
              active
                ? 'bg-surface text-foreground shadow-[0_1px_3px_rgb(15_23_31/12%)]'
                : 'text-muted hover:bg-surface/70 hover:text-foreground'
            }`}
          >
            <span className="[&>svg]:size-4 [&>svg]:fill-none [&>svg]:stroke-current [&>svg]:stroke-[1.6] [&>svg]:stroke-linecap-round [&>svg]:stroke-linejoin-round">
              {option.icon}
            </span>
            {!compact ? <span>{option.shortLabel}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
