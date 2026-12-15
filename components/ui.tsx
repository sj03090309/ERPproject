import Link from 'next/link';
import type { ButtonHTMLAttributes, InputHTMLAttributes, Ref, ReactNode, SelectHTMLAttributes } from 'react';
import { TitleWithHelp } from './help-text';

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
  // 메뉴 화면은 제목만 쓴다(메뉴 이름이 곧 설명). 설명은 그 문장이 화면의 본문인 단독 화면
  // (세션 복구, 금융기관 안내, 운영자 화면 등)에서만 넘겨 받아 바로 보여 준다.
  return (
    <header className="ui-page-header mb-6 flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-lead max-w-3xl">{description}</p> : null}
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
    <section className="ui-card overflow-hidden bg-surface">
      {title ? (
        <div className="ui-card-head px-5 pt-5 sm:px-6">
          <TitleWithHelp title={title} help={description} titleClassName="text-[18px] font-bold tracking-[-0.02em]" />
        </div>
      ) : null}
      <div className="px-5 py-5 sm:px-6">{children}</div>
      {footer ? <div className="border-t border-line px-5 py-4 sm:px-6">{footer}</div> : null}
    </section>
  );
}

// 폼 -------------------------------------------------------------------------
export { Field } from './form-field';

const controlClass =
  'ui-control min-h-12 min-w-0 w-full max-w-full rounded-[10px] border border-line-strong bg-surface px-4 py-2.5 text-[16px] text-foreground placeholder:text-subtle hover:border-subtle focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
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
  /** soft: 회색으로 채운 보조 버튼(토스의 두 번째 버튼). 테두리 버튼보다 덜 눈에 띈다. */
  variant?: 'primary' | 'secondary' | 'soft' | 'danger' | 'ghost';
  /** lg: 화면의 주 버튼. 한 화면에 하나만 크게 둔다. */
  size?: 'sm' | 'md' | 'lg';
};

export function Button({ variant = 'primary', size = 'md', className, ...props }: ButtonProps) {
  const variants: Record<string, string> = {
    primary: 'border border-accent bg-accent text-accent-foreground shadow-sm hover:border-accent-hover hover:bg-accent-hover disabled:border-line disabled:bg-subtle disabled:shadow-none',
    secondary:
      'border border-line-strong bg-surface text-foreground hover:bg-background disabled:text-subtle',
    soft: 'border border-transparent bg-surface-muted text-foreground hover:bg-line disabled:text-subtle',
    danger: 'border border-danger/20 bg-danger-soft text-danger hover:bg-danger/10',
    ghost: 'text-accent hover:bg-accent-soft disabled:text-subtle',
  };
  const sizes: Record<string, string> = {
    sm: 'min-h-11 px-4 py-1.5 text-[15px]',
    md: 'min-h-12 px-5 py-2.5 text-[16px]',
    lg: 'min-h-14 rounded-[14px] px-6 py-3 text-[17px]',
  };

  return (
    <button
      className={cx(
        'ui-button inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold disabled:cursor-not-allowed disabled:transform-none',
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
  onDismiss,
}: {
  tone?: 'info' | 'ok' | 'warn' | 'danger';
  title?: string;
  children?: ReactNode;
  /** 한 번 읽으면 되는 안내에만 준다. 위험·오류 경고는 닫지 못하게 둔다. */
  onDismiss?: () => void;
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
      className={cx('ui-alert flex items-start gap-3 rounded-xl border px-4 py-3.5 text-[15px] leading-6', tones[tone])}
    >
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={title ? 'mt-0.5' : undefined}>{children}</div> : null}
      </div>
      {onDismiss ? <button type="button" onClick={onDismiss} className="-my-1.5 -mr-2 min-h-9 shrink-0 rounded-lg px-2.5 text-[14px] font-semibold opacity-80 hover:opacity-100">닫기</button> : null}
    </div>
  );
}

// 쉬운 화면 부품 -------------------------------------------------------------
/** 흰 바탕 묶음. 제목은 짧게, 오른쪽에는 '전체 보기' 같은 링크 하나만. */
export function Box({ title, action, children, id }: { title?: string; action?: ReactNode; children: ReactNode; id?: string }) {
  return <section className="box" aria-labelledby={title && id ? `${id}-title` : undefined} aria-label={title && !id ? title : undefined}>
    {title || action ? <div className="box-head">{title ? <h2 id={id ? `${id}-title` : undefined} className="box-title">{title}</h2> : <span />}{action}</div> : null}
    {children}
  </section>;
}

export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return <ul className="rows" aria-label={label}>{children}</ul>;
}

export function Chevron() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="row-chevron size-5"><path d="m8 5 5 5-5 5" /></svg>;
}

type RowContent = { title: ReactNode; sub?: ReactNode; value?: ReactNode; note?: ReactNode; tone?: Tone };
export type Tone = 'ok' | 'warn' | 'danger' | 'muted' | 'accent';
function RowInner({ title, sub, value, note, tone, chevron }: RowContent & { chevron?: boolean }) {
  return <>
    <span className="row-main"><span className="row-title">{title}</span>{sub ? <span className="row-sub">{sub}</span> : null}</span>
    {value || note ? <span className="row-side">{value ? <span className="row-value">{value}</span> : null}{note ? <span className={cx('row-note', tone && `tone-${tone}`)}>{note}</span> : null}</span> : null}
    {chevron ? <Chevron /> : null}
  </>;
}

/** 목록 한 줄. 왼쪽에 이름과 날짜, 오른쪽에 금액과 상태 한 단어. href 가 있으면 누르면 이동한다. */
export function Row({ href, ...content }: RowContent & { href?: string }) {
  return <li>{href ? <Link prefetch={false} href={href} className="row"><RowInner {...content} chevron /></Link> : <div className="row"><RowInner {...content} /></div>}</li>;
}

/** 누르면 아래로 자세한 내용과 할 일 버튼이 펼쳐지는 목록 한 줄. */
export function RowDetail({ children, open, ...content }: RowContent & { children: ReactNode; open?: boolean }) {
  return <li><details className="row-detail" open={open}>
    <summary className="row"><RowInner {...content} chevron /></summary>
    <div className="row-body">{children}</div>
  </details></li>;
}

export function EmptyState({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><p className="empty-title">{title}</p>{body ? <p className="empty-body">{body}</p> : null}{action}</div>;
}

/** 두세 개 중 하나를 고르는 큰 버튼(라디오). 드롭다운보다 한눈에 보이고 누르기 쉽다. */
export function Choice({ legend, name, options, defaultValue, value, onChange }: {
  legend: string; name: string; options: { value: string; label: string; hint?: string }[];
  defaultValue?: string; value?: string; onChange?: (value: string) => void;
}) {
  return <fieldset>
    <legend className="choice-legend">{legend}</legend>
    <div className="choice">
      {options.map(option => <label key={option.value}>
        <input type="radio" name={name} value={option.value}
          {...(value !== undefined ? { checked: value === option.value } : { defaultChecked: (defaultValue ?? options[0].value) === option.value })}
          onChange={event => { if (event.target.checked) onChange?.(option.value); }} />
        {option.label}{option.hint ? <small>{option.hint}</small> : null}
      </label>)}
    </div>
  </fieldset>;
}

// 표 -------------------------------------------------------------------------
export function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="ui-table overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <thead className="border-b border-line bg-elevated/80">
          <tr className="[&>th]:whitespace-nowrap [&>th]:px-4 [&>th]:py-3.5 [&>th]:text-[14px] [&>th]:font-semibold [&>th]:text-muted">
            {head}
          </tr>
        </thead>
        <tbody className="[&>tr:not(:last-child)]:border-b [&>tr]:border-line [&>tr]:transition-colors [&>tr]:hover:bg-elevated/60 [&>tr>td]:px-4 [&>tr>td]:py-4 [&>tr>td]:align-top [&>tr>td]:text-[15px]">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-14 text-center text-[15px] text-muted">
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
        'ui-badge inline-flex items-center rounded-full border px-2.5 py-1 text-[13px] font-semibold whitespace-nowrap',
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

// 오전·오후 글자는 직접 붙인다. ko-KR 표기는 브라우저마다 달라(리눅스 WebKit 은 'PM') 서버가 그린 화면과 어긋난다.
const SEOUL_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatDateTime(value: string | null): string {
  if (!value) return '-';
  const part = Object.fromEntries(SEOUL_TIME.formatToParts(new Date(value)).map(({ type, value: text }) => [type, text]));
  const hour = Number(part.hour);
  return `${part.year}. ${part.month}. ${part.day}. ${hour < 12 ? '오전' : '오후'} ${String(hour % 12 || 12).padStart(2, '0')}:${part.minute}`;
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
