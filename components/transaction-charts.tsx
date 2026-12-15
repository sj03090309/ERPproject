'use client';

import Link from 'next/link';
import { useAppPath } from '@/components/app-path';
import { useLayoutEffect, useRef } from 'react';
import { aggregatePeriods, relativeSizes, trendPeriods } from '@/lib/security/analytics';
import { formatRecordAmount, type LedgerEvent } from '@/lib/security/workspace';
import { sumRecordAmounts } from '@/lib/security/finance';

/**
 * 최근 6개월 납품 금액 막대. 고를 것(주별·월별, 금액·건수)을 없애고 한 가지만 보여 준다.
 * 막대를 누르면 그 달의 거래 목록으로 간다. 정확한 금액은 막대 아래 글자로 함께 적는다.
 */
export function DeliveryTrend({ events, today, truncated }: { events: LedgerEvent[]; today: string; truncated?: boolean }) {
  const path = useAppPath();
  const plot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // 좁은 화면에서는 가장 최근 달부터 보이게 한다. 이전 달은 옆으로 밀어서 본다.
    if (plot.current) plot.current.scrollLeft = plot.current.scrollWidth;
  }, []);
  const buckets = aggregatePeriods(events, trendPeriods(today, 'month'), 'delivered_on');
  const sizes = relativeSizes(buckets.map(bucket => bucket.amount));
  return <section className="box transaction-chart" aria-label="월별 납품">
    <h2 className="box-title">월별 납품 금액</h2>
    <p className="chart-total tnum">{formatRecordAmount(sumRecordAmounts(buckets.map(bucket => bucket.amount)))}</p>
    <p className="chart-period">최근 6개월 · 납품일 기준 · 막대를 누르면 그달 거래를 봐요</p>
    <div ref={plot} className="mt-4 overflow-x-auto overscroll-x-contain pb-2">
      <ul className="chart-columns" style={{ gridTemplateColumns: `repeat(${buckets.length}, minmax(52px, 1fr))` }}>
        {buckets.map((bucket, index) => <li key={bucket.key} className="min-w-0">
          <Link prefetch={false} className="chart-column" data-current={index === buckets.length - 1} href={path(`/deliveries?from=${bucket.from}&to=${bucket.to}`)} aria-label={`${bucket.label} ${bucket.count}건, ${formatRecordAmount(bucket.amount)}, 거래 보기`}>
            <span className="chart-plot" aria-hidden="true"><span style={{ height: `${sizes[index]}%` }} /></span>
            <span className="chart-column-label tnum">{bucket.label}</span>
            <span className="chart-column-value tnum">{bucket.count ? formatRecordAmount(bucket.amount) : '-'}</span>
          </Link>
        </li>)}
      </ul>
    </div>
    {!buckets.some(bucket => bucket.count) ? <p className="mt-2 text-[15px] text-muted">최근 6개월 동안 납품한 거래가 없어요.</p> : null}
    {events.some(event => event.delivered_on > today) ? <p className="mt-2 text-[14px] text-warn">납품일이 아직 오지 않은 거래는 빼고 셌어요.</p> : null}
    {truncated ? <p className="chart-scope">최근 거래 1,000건 안에서만 셌어요. 전체 실적이 아니에요.</p> : null}
  </section>;
}
