import { ThemeToggle } from './theme-toggle';

/** A quiet, discoverable utility instead of a persistent work-screen control. */
export function AppearanceSetting() {
  return (
    <details className="group text-[14px] text-muted">
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 font-medium hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        화면 표시
      </summary>
      <div className="mt-1 pb-2"><ThemeToggle /></div>
    </details>
  );
}
