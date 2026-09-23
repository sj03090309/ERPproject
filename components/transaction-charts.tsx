'use client';

import Link from 'next/link';
import { useLayoutEffect, useRef, useState } from 'react';
import { aggregatePeriods, confirmationBuckets, relativeSizes, trendPeriods, type Bucket } from '@/lib/security/analytics';
import { formatRecordAmount, type Decision, type LedgerEvent } from '@/lib/security/workspace';

export function ChartScope({ truncated }: { truncated?: boolean }) {
  return <p className="mt-3 text-[12px] leading-5 text-muted">{truncated ? '최근 1,000건 조회 결과 안에서 집계 · 전체 실적 아님' : '조회된 우리 회사 거래 기준'} · 정정 반영, 취소 제외</p>;
}

const chartClass = 'transaction-chart min-w-0 rounded-2xl border border-line bg-surface p-5';
const tones: Record<string, string> = { pending: 'bg-warn', confirmed: 'bg-accent', disputed: 'bg-danger' };

export function ConfirmationChart({ events, decisions, truncated, from, to, selected }: {
  events: LedgerEvent[]; decisions: Map<string, Decision>; truncated?: boolean;
  from?: string; to?: string; selected?: string;
}) {
  const buckets = confirmationBuckets(events, decisions);
  return <section className={chartClass} aria-label="거래 확인 현황">
    <h2 className="text-[18px] font-bold">거래 확인 현황</h2>
    <p className="mt-1 text-[12px] text-muted">상태를 누르면 해당 거래를 볼 수 있습니다.</p>
    <p className="tnum mt-5 text-[27px] font-bold">{events.length.toLocaleString('ko-KR')}<span className="ml-1 text-[13px] font-medium text-muted">건</span></p>
    <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-background" aria-hidden="true">
      {buckets.map(bucket => <span key={bucket.key} className={tones[bucket.key]} style={{ width: `${events.length ? bucket.count / events.length * 100 : 0}%` }} />)}
    </div>
    <ul className="mt-3 divide-y divide-line">
      {buckets.map(bucket => {
        const params = new URLSearchParams({ confirmation: bucket.key });
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        return <li key={bucket.key}><Link prefetch={false} href={`/deliveries?${params}`} aria-current={selected === bucket.key ? 'true' : undefined} className="chart-status-link flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg px-2 py-2 hover:bg-background aria-[current=true]:bg-accent-soft">
          <span className="flex items-center gap-2 text-[13px]"><span aria-hidden className={`size-2 rounded-full ${tones[bucket.key]}`} />{bucket.label}</span>
          <span className="tnum text-right"><span className="block text-[14px] font-bold">{bucket.count}건</span><span className="block break-all text-[12px] text-muted">{formatRecordAmount(bucket.amount)}</span></span>
        </Link></li>;
      })}
    </ul>
    {!events.length ? <p className="mt-3 text-[13px] text-muted">집계할 거래가 없습니다.</p> : null}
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
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-[18px] font-bold">납품 추이</h2><p className="mt-1 text-[12px] text-muted">납품일 기준 · 막대를 누르면 거래 목록으로 이동</p></div>
      <div className="chart-switch" role="group" aria-label="납품 집계 간격">
        {([['week', '주별'], ['month', '월별']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={interval === key} onClick={() => setInterval(key)}>{label}</button>)}
      </div>
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <p className="tnum text-[12px] text-muted">{buckets[0].from} ~ {today}<br />{interval === 'week' ? '이번 주' : '이번 달'}는 오늘까지</p>
      <div className="chart-switch" role="group" aria-label="납품 집계 단위">
        {([['amount', '금액'], ['count', '건수']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)}>{label}</button>)}
      </div>
    </div>
    <div ref={plot} className="mt-4 overflow-x-auto overscroll-x-contain pb-2">
      <ul className="chart-columns" style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(52px, 1fr))` }}>
        {buckets.map((bucket, index) => <li key={bucket.key} className="min-w-0">
          <Link prefetch={false} className="chart-column" href={`/deliveries?from=${bucket.from}&to=${bucket.to}`} aria-label={`${bucket.from} ~ ${bucket.to}, ${bucket.count}건, ${formatRecordAmount(bucket.amount)}, 거래 보기`}>
            <span className="chart-plot" aria-hidden="true"><span style={{ height: `${sizes[index]}%` }} /></span>
            <span className="tnum mt-2 text-[12px] font-semibold">{bucket.label}{interval === 'week' ? ' 주' : ''}</span>
            <span className="tnum mt-1 break-all text-[11px] leading-4 text-muted">{metric === 'amount' ? formatRecordAmount(bucket.amount) : `${bucket.count}건`}</span>
          </Link>
        </li>)}
      </ul>
    </div>
    <p className="mt-1 text-[11px] text-muted sm:hidden">가로로 밀어 이전 기간을 확인할 수 있습니다.</p>
    {!buckets.some(bucket => bucket.count) ? <p className="mt-2 text-[13px] text-muted">이 기간에 등록된 납품 거래가 없습니다.</p> : null}
    {events.some(event => event.delivered_on > today) ? <p className="mt-2 text-[12px] text-warn">미래 납품일로 등록된 거래는 추이에서 제외했습니다.</p> : null}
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
      <div><h2 className="text-[18px] font-bold">지급예정일별 등록 금액</h2><p className="tnum mt-1 text-[12px] text-muted">기준일 {today} · 기간을 누르면 아래 목록을 좁힙니다.</p></div>
      <button type="button" className="chart-reset" disabled={disabled || !selected} onClick={() => onSelect(null)}>모든 기간 보기</button>
    </div>
    <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {buckets.map((bucket, index) => <li key={bucket.key} className="min-w-0"><button type="button" disabled={disabled} className="chart-due w-full rounded-xl border border-line px-4 py-3 text-left" aria-pressed={selected === bucket.key} onClick={() => onSelect(selected === bucket.key ? null : bucket.key)}>
        <span className="flex flex-wrap justify-between gap-2 text-[13px]"><span>{bucket.label}</span><span className="tnum text-muted">{bucket.count}건</span></span>
        <span className="tnum mt-2 block break-all text-[18px] font-bold">{formatRecordAmount(bucket.amount)}</span>
        <span aria-hidden className="mt-3 block h-1.5 overflow-hidden rounded-full bg-background"><span className="block h-full bg-accent" style={{ width: `${sizes[index]}%` }} /></span>
      </button></li>)}
    </ul>
    <p className="mt-3 text-[12px] leading-5 text-muted">거래에 기록된 지급예정일과 금액입니다. 입금 여부를 수집하지 않으므로 미수금·연체·실제 잔액을 뜻하지 않습니다.</p>
    <ChartScope truncated={truncated} />
  </section>;
}
