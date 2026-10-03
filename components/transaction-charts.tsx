'use client';

import Link from 'next/link';
import { TitleWithHelp } from './help-text';
import { useLayoutEffect, useRef, useState } from 'react';
import { aggregatePeriods, confirmationBuckets, relativeSizes, trendPeriods, type Bucket } from '@/lib/security/analytics';
import { formatRecordAmount, type Decision, type LedgerEvent } from '@/lib/security/workspace';
import { sumRecordAmounts } from '@/lib/security/finance';

const SCOPE_NOTE = '조회된 우리 회사 거래 기준 · 정정 반영, 취소 제외';

/** 집계 범위는 평소엔 '?' 설명에 두고, 결과가 잘린 경우에만 경고로 바로 보여 준다. */
export function ChartScope({ truncated }: { truncated?: boolean }) {
  return truncated ? <p className="chart-scope">최근 1,000건 조회 결과 안에서 집계 · 전체 실적 아님 · 정정 반영, 취소 제외</p> : null;
}

const chartClass = 'transaction-chart';
const tones: Record<string, string> = { pending: 'bg-warn', confirmed: 'bg-accent', disputed: 'bg-danger' };
const strokes: Record<string, string> = { pending: 'var(--warn)', confirmed: 'var(--accent)', disputed: 'var(--danger)' };

export function ConfirmationChart({ events, decisions, truncated, from, to, selected }: {
  events: LedgerEvent[]; decisions: Map<string, Decision>; truncated?: boolean;
  from?: string; to?: string; selected?: string;
}) {
  const buckets = confirmationBuckets(events, decisions);
  const confirmed = buckets.find(bucket => bucket.key === 'confirmed')!.count;
  const portions = buckets.map(bucket => events.length ? bucket.count / events.length * 100 : 0);
  return <section className={`${chartClass} chart-confirmation`} aria-label="거래 확인 현황">
    <TitleWithHelp title="거래 확인 현황" help={<><p>등록 {events.length.toLocaleString('ko-KR')}건을 상대방 확인 상태별로 나눴습니다. 항목을 누르면 해당 거래를 봅니다.</p><p>{SCOPE_NOTE}</p></>} />
    <div className="chart-ring-wrap" aria-hidden="true">
      <svg className="chart-ring" viewBox="0 0 160 160" fill="none">
        <circle cx="80" cy="80" r="66" stroke="var(--surface-muted)" strokeWidth="15" />
        {buckets.map((bucket, index) => portions[index] > 0 ? <circle key={bucket.key} cx="80" cy="80" r="66" pathLength="100" stroke={strokes[bucket.key]} strokeWidth="15" strokeDasharray={`${portions[index]} ${100 - portions[index]}`} strokeDashoffset={-portions.slice(0, index).reduce((sum, value) => sum + value, 0)} /> : null)}
      </svg>
      <div className="chart-ring-center"><strong className="tnum">{events.length ? `${(confirmed / events.length * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%` : '0건'}</strong><span>{events.length ? '상대방 확인 완료' : '등록 거래 없음'}</span></div>
    </div>
    <ul className="divide-y divide-line">
      {buckets.map(bucket => {
        const params = new URLSearchParams({ confirmation: bucket.key });
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        return <li key={bucket.key}><Link prefetch={false} href={`/deliveries?${params}`} aria-current={selected === bucket.key ? 'true' : undefined} className="chart-status-link">
          <span className="chart-status-link-label"><span aria-hidden className={`size-2 shrink-0 rounded-full ${tones[bucket.key]}`} />{bucket.label}</span>
          <span className="chart-status-link-value tnum">{bucket.count}건<span className="chart-status-link-amount break-all">{formatRecordAmount(bucket.amount)}</span></span>
        </Link></li>;
      })}
    </ul>
    {!events.length ? <p className="mt-3 text-[14px] text-muted">집계할 거래가 없습니다.</p> : null}
    <ChartScope truncated={truncated} />
  </section>;
}

export function DeliveryTrend({ events, today, truncated }: { events: LedgerEvent[]; today: string; truncated?: boolean }) {
  const [interval, setInterval] = useState<'week' | 'month'>('week');
  const [metric, setMetric] = useState<'amount' | 'count'>('amount');
  const plot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Narrow screens open at the newest period instead of hiding current work
    // beyond a row of older, empty bars. Earlier periods remain scrollable.
    if (plot.current) plot.current.scrollLeft = plot.current.scrollWidth;
  }, [interval]);
  const buckets = aggregatePeriods(events, trendPeriods(today, interval), 'delivered_on');
  const sizes = relativeSizes(buckets.map(bucket => metric === 'amount' ? bucket.amount : String(bucket.count)));
  return <section className={chartClass} aria-label="납품 추이">
    <div className="chart-heading">
      <TitleWithHelp title="납품 추이" help={<><p>납품일 기준으로 모았습니다. 막대를 누르면 그 기간의 거래를 봅니다.</p><p>{SCOPE_NOTE}</p></>} />
      <div className="chart-switch" role="group" aria-label="납품 집계 간격">
        {([['week', '주별'], ['month', '월별']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={interval === key} onClick={() => setInterval(key)}>{label}</button>)}
      </div>
    </div>
    <div className="chart-summary">
      <div><p className="chart-total tnum">{metric === 'amount' ? formatRecordAmount(sumRecordAmounts(buckets.map(bucket => bucket.amount))) : `${buckets.reduce((sum, bucket) => sum + bucket.count, 0).toLocaleString('ko-KR')}건`}</p><p className="chart-period tnum">{buckets[0].from} ~ {today} · {interval === 'week' ? '이번 주는' : '이번 달은'} 오늘까지</p></div>
      <div className="chart-switch" role="group" aria-label="납품 집계 단위">
        {([['amount', '금액'], ['count', '건수']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}>{label}</button>)}
      </div>
    </div>
    <div ref={plot} className="mt-4 overflow-x-auto overscroll-x-contain pb-2">
      <ul className="chart-columns" style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(52px, 1fr))` }}>
        {buckets.map((bucket, index) => <li key={bucket.key} className="min-w-0">
          <Link prefetch={false} className="chart-column" data-current={index === buckets.length - 1} href={`/deliveries?from=${bucket.from}&to=${bucket.to}`} aria-label={`${bucket.from} ~ ${bucket.to}, ${bucket.count}건, ${formatRecordAmount(bucket.amount)}, 거래 보기`}>
            <span className="chart-plot" aria-hidden="true"><span style={{ height: `${sizes[index]}%` }} /></span>
            <span className="chart-column-label tnum">{bucket.label}{interval === 'week' ? ' 주' : ''}</span>
            <span className="chart-column-value tnum">{metric === 'amount' ? formatRecordAmount(bucket.amount) : `${bucket.count}건`}</span>
          </Link>
        </li>)}
      </ul>
    </div>
    {!buckets.some(bucket => bucket.count) ? <p className="mt-2 text-[14px] text-muted">이 기간에 등록된 납품 거래가 없습니다.</p> : null}
    {events.some(event => event.delivered_on > today) ? <p className="mt-2 text-[13px] text-warn">미래 납품일로 등록된 거래는 추이에서 제외했습니다.</p> : null}
    <ChartScope truncated={truncated} />
  </section>;
}

export function DueChart({ buckets, selected, onSelect, today, truncated, disabled }: {
  buckets: Bucket[]; selected: string | null; onSelect: (key: string | null) => void;
  today: string; truncated?: boolean; disabled?: boolean;
}) {
  const sizes = relativeSizes(buckets.map(bucket => bucket.amount));
  return <section className={chartClass} aria-label="지급예정일별 등록 금액">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <TitleWithHelp title="지급예정일별 등록 금액" titleClassName="text-[18px] font-bold" help={<><p>기준일 {today}. 기간을 누르면 아래 목록을 좁힙니다.</p><p>거래에 기록된 지급예정일과 금액입니다. 입금 여부를 수집하지 않으므로 미수금·연체·실제 잔액을 뜻하지 않습니다.</p><p>{SCOPE_NOTE}</p></>} />
      <button type="button" className="chart-reset" disabled={disabled || !selected} onClick={() => onSelect(null)}>모든 기간 보기</button>
    </div>
    <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {buckets.map((bucket, index) => <li key={bucket.key} className="min-w-0"><button type="button" disabled={disabled} className="chart-due w-full rounded-xl border border-line px-4 py-3 text-left" aria-pressed={selected === bucket.key} onClick={() => onSelect(selected === bucket.key ? null : bucket.key)}>
        <span className="flex flex-wrap justify-between gap-2 text-[14px]"><span>{bucket.label}</span><span className="tnum text-muted">{bucket.count}건</span></span>
        <span className="tnum mt-2 block break-all text-[18px] font-bold">{formatRecordAmount(bucket.amount)}</span>
        <span aria-hidden className="mt-3 block h-1.5 overflow-hidden rounded-full bg-background"><span className="block h-full bg-accent" style={{ width: `${sizes[index]}%` }} /></span>
      </button></li>)}
    </ul>
    <ChartScope truncated={truncated} />
  </section>;
}
