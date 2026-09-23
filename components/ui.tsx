import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

// 레이아웃 -------------------------------------------------------------------
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="ui-page-header mb-8 flex flex-wrap items-start justify-between gap-5">
      <div className="min-w-0">
        <h1 className="text-[27px] font-bold leading-tight tracking-[-0.03em] sm:text-[32px]">
          {title}
        </h1>
        {description ? (
          <p className="mt-2 max-w-3xl text-[14px] leading-6 text-muted">
            {description}
          </p>
        ) : null}
      </div>
      {actions}
    </header>
  );
}

export function Card({
  title,
  description,
  children,
  footer,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="ui-card overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      {title ? (
        <div className="border-b border-line bg-elevated/55 px-5 py-4">
          <h2 className="text-[16px] font-bold tracking-[-0.015em]">{title}</h2>
          {description ? <p className="mt-1 max-w-3xl text-[13px] leading-5 text-muted">{description}</p> : null}
        </div>
      ) : null}
      <div className="px-5 py-5">{children}</div>
      {footer ? <div className="border-t border-line bg-elevated/65 px-5 py-4">{footer}</div> : null}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'warn' | 'ok';
}) {
  const valueTone =
    tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-ok' : 'text-foreground';
  return (
    <div className="ui-stat rounded-2xl border border-line bg-surface px-5 py-4 shadow-[var(--shadow-card)]">
      <p className="text-[13px] font-semibold text-muted">{label}</p>
      <p className={cx('tnum mt-1.5 text-[26px] font-bold tracking-[-0.025em]', valueTone)}>{value}</p>
      {hint ? <p className="mt-1 text-[12px] leading-5 text-muted">{hint}</p> : null}
    </div>
  );
}

// 폼 -------------------------------------------------------------------------
export function Field({
  label,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold">
        {label}
        {required ? <span className="ml-0.5 text-danger">*</span> : null}
      </span>
      {children}
      {error ? (
        <span className="field-message mt-1 block text-[12px] text-danger">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-[12px] text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

const controlClass =
  'ui-control min-h-11 min-w-0 w-full max-w-full rounded-[10px] border border-line-strong bg-surface px-3.5 py-2 text-[14px] text-foreground placeholder:text-subtle hover:border-subtle focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(controlClass, className)} {...props} />;
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(controlClass, className)} {...props}>
      {children}
    </select>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
};

export function Button({ variant = 'primary', size = 'md', className, ...props }: ButtonProps) {
  const variants: Record<string, string> = {
    primary: 'border border-accent bg-accent text-accent-foreground shadow-sm hover:border-accent-hover hover:bg-accent-hover disabled:border-line disabled:bg-subtle disabled:shadow-none',
    secondary:
      'border border-line-strong bg-surface text-foreground hover:bg-background disabled:text-subtle',
    danger: 'border border-danger/20 bg-danger-soft text-danger hover:bg-danger/10',
    ghost: 'text-accent hover:bg-accent-soft disabled:text-subtle',
  };
  const sizes: Record<string, string> = {
    sm: 'min-h-9 px-3 py-1.5 text-[13px]',
    md: 'min-h-11 px-4 py-2 text-[14px]',
  };

  return (
    <button
      className={cx(
        'ui-button inline-flex items-center justify-center gap-1.5 rounded-[10px] font-semibold disabled:cursor-not-allowed disabled:transform-none',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

export function Alert({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'ok' | 'warn' | 'danger';
  title?: string;
  children?: ReactNode;
}) {
  const tones: Record<string, string> = {
    info: 'border-accent/20 bg-accent-soft text-accent',
    ok: 'border-ok/20 bg-ok-soft text-ok',
    warn: 'border-warn/20 bg-warn-soft text-warn',
    danger: 'border-danger/20 bg-danger-soft text-danger',
  };
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      data-tone={tone}
      className={cx('ui-alert rounded-xl border px-4 py-3 text-[13px] leading-5', tones[tone])}
    >
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? 'mt-0.5' : undefined}>{children}</div> : null}
    </div>
  );
}

// 표 -------------------------------------------------------------------------
export function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="ui-table overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <thead className="border-b border-line bg-elevated/80">
          <tr className="[&>th]:whitespace-nowrap [&>th]:px-4 [&>th]:py-3 [&>th]:text-[12px] [&>th]:font-semibold [&>th]:text-muted">
            {head}
          </tr>
        </thead>
        <tbody className="[&>tr:not(:last-child)]:border-b [&>tr]:border-line [&>tr]:transition-colors [&>tr]:hover:bg-elevated/60 [&>tr>td]:px-4 [&>tr>td]:py-3.5 [&>tr>td]:align-top">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-14 text-center text-[14px] text-muted">
        {children}
      </td>
    </tr>
  );
}

// 상태 배지 ------------------------------------------------------------------
type BadgeTone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent';

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'border-line-strong bg-background text-muted',
    ok: 'border-ok/25 bg-ok-soft text-ok',
    warn: 'border-warn/25 bg-warn-soft text-warn',
    danger: 'border-danger/25 bg-danger-soft text-danger',
    accent: 'border-accent/25 bg-accent-soft text-accent',
  };
  return (
    <span
      className={cx(
        'ui-badge inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap',
        tones[tone],
      )}
      data-tone={tone}
    >
      {children}
    </span>
  );
}

// 도메인 표시 헬퍼 -----------------------------------------------------------
const VERIFICATION_LABEL = {
  unverified: { label: '미확인', tone: 'neutral' as BadgeTone },
  pending: { label: '확인 요청중', tone: 'warn' as BadgeTone },
  verified: { label: '거래관계 확인', tone: 'ok' as BadgeTone },
};

export function VerificationBadge({ status }: { status: keyof typeof VERIFICATION_LABEL }) {
  const { label, tone } = VERIFICATION_LABEL[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const CONFIRMATION_LABEL = {
  pending: { label: '확인 대기', tone: 'warn' as BadgeTone },
  confirmed: { label: '납품 확인', tone: 'ok' as BadgeTone },
  disputed: { label: '이의제기', tone: 'danger' as BadgeTone },
};

export function ConfirmationBadge({ status }: { status: keyof typeof CONFIRMATION_LABEL | null }) {
  if (!status) return <Badge tone="neutral">확인 요청 없음</Badge>;
  const { label, tone } = CONFIRMATION_LABEL[status];
  return <Badge tone={tone}>{label}</Badge>;
}

const ACCESS_LABEL = {
  PENDING: { label: '승인 대기', tone: 'warn' as BadgeTone },
  APPROVED: { label: '승인', tone: 'ok' as BadgeTone },
  REJECTED: { label: '거부', tone: 'danger' as BadgeTone },
  EXPIRED: { label: '만료', tone: 'neutral' as BadgeTone },
};

export function AccessStatusBadge({ status }: { status: keyof typeof ACCESS_LABEL }) {
  const { label, tone } = ACCESS_LABEL[status];
  return <Badge tone={tone}>{label}</Badge>;
}

// 포맷터 ---------------------------------------------------------------------
export function formatCurrency(value: number | string | null): string {
  if (value === null) return '-';
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric)) return '-';
  return `${numeric.toLocaleString('ko-KR', { maximumFractionDigits: 4 })}원`;
}

export function formatQuantity(value: number | string | null, unit?: string | null): string {
  if (value === null) return '-';
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric)) return '-';
  return `${numeric.toLocaleString('ko-KR', { maximumFractionDigits: 4 })}${unit ? ` ${unit}` : ''}`;
}

export function formatDate(value: string | null): string {
  if (!value) return '-';
  return value.slice(0, 10);
}

export function formatDateTime(value: string | null): string {
  if (!value) return '-';
  return new Date(value).toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBusinessNumber(value: string | null): string {
  if (!value || value.length !== 10) return value ?? '-';
  return `${value.slice(0, 3)}-${value.slice(3, 5)}-${value.slice(5)}`;
}

export const COMPANY_TYPE_LABEL: Record<string, string> = {
  supplier: '협력사',
  buyer: '구매기업',
  financial_institution: '금융기관',
};

export const PARTNER_TYPE_LABEL: Record<string, string> = {
  vendor: '매입처',
  customer: '매출처',
  both: '매입·매출',
};

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: '현금',
  promissory_note: '어음',
  win_win_payment: '상생결제',
  other: '기타',
};

export const ITEM_TYPE_LABEL: Record<string, string> = {
  raw_material: '원자재',
  wip: '반제품',
  finished_goods: '완제품',
};

/**
 * 선택 목록은 라벨 맵에서 파생시킨다.
 * 같은 값 집합을 화면마다 손으로 적으면 반드시 어긋난다 — 실제로 품목 구분이
 * 등록 폼에서는 '반제품', 수정 폼에서는 '재공품' 으로 갈렸던 적이 있다.
 */
function toOptions(labels: Record<string, string>): { value: string; label: string }[] {
  return Object.entries(labels).map(([value, label]) => ({ value, label }));
}

export const ITEM_TYPE_OPTIONS = toOptions(ITEM_TYPE_LABEL);
export const PARTNER_TYPE_OPTIONS = toOptions(PARTNER_TYPE_LABEL);
export const PAYMENT_METHOD_OPTIONS = toOptions(PAYMENT_METHOD_LABEL);
export const VERIFICATION_STATUS_OPTIONS = Object.entries(VERIFICATION_LABEL).map(
  ([value, { label }]) => ({ value, label }),
);

export const TRANSACTION_TYPE_LABEL: Record<string, string> = {
  inbound: '입고',
  outbound: '출고(납품)',
  adjustment: '재고조정',
};

export const HASH_DATA_TYPE_LABEL: Record<string, string> = {
  tax_invoice: '세금계산서',
  transaction_statement: '거래명세서',
  promissory_note: '어음',
  purchase_order: '발주서',
  inventory_record: '재고기록',
};
