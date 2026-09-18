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
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-muted">{description}</p> : null}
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
    <section className="rounded-lg border border-line bg-surface">
      {title ? (
        <div className="border-b border-line px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
        </div>
      ) : null}
      <div className="px-4 py-4">{children}</div>
      {footer ? <div className="border-t border-line px-4 py-3">{footer}</div> : null}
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
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <p className="text-[12px] font-medium uppercase tracking-wide text-subtle">{label}</p>
      <p className={cx('tnum mt-1 text-2xl font-semibold', valueTone)}>{value}</p>
      {hint ? <p className="mt-0.5 text-[12px] text-muted">{hint}</p> : null}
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
      <span className="mb-1 block text-[13px] font-medium">
        {label}
        {required ? <span className="ml-0.5 text-danger">*</span> : null}
      </span>
      {children}
      {error ? (
        <span className="mt-1 block text-[12px] text-danger">{error}</span>
      ) : hint ? (
        <span className="mt-1 block text-[12px] text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

const controlClass =
  'w-full rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-[14px] placeholder:text-subtle disabled:bg-background disabled:text-muted';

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
    primary: 'bg-accent text-white hover:bg-accent-hover disabled:bg-subtle',
    secondary:
      'border border-line-strong bg-surface text-foreground hover:bg-accent-soft disabled:text-subtle',
    danger: 'border border-danger/30 bg-danger-soft text-danger hover:bg-danger/10',
    ghost: 'text-accent hover:bg-accent-soft',
  };
  const sizes: Record<string, string> = {
    sm: 'px-2.5 py-1 text-[13px]',
    md: 'px-3.5 py-1.5',
  };

  return (
    <button
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed',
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
    <div className={cx('rounded-md border px-3 py-2 text-[13px]', tones[tone])}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? 'mt-0.5' : undefined}>{children}</div> : null}
    </div>
  );
}

// 표 -------------------------------------------------------------------------
export function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full border-collapse text-left">
        <thead className="border-b border-line bg-background">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-[12px] [&>th]:font-semibold [&>th]:uppercase [&>th]:tracking-wide [&>th]:text-subtle">
            {head}
          </tr>
        </thead>
        <tbody className="[&>tr:not(:last-child)]:border-b [&>tr]:border-line [&>tr>td]:px-3 [&>tr>td]:py-2 [&>tr>td]:align-top">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-10 text-center text-muted">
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
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap',
        tones[tone],
      )}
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
