'use client';

import { useState, useTransition } from 'react';
import { getApprovedEvidence } from '@/app/actions/evidence';
import {
  Alert,
  Badge,
  Button,
  ConfirmationBadge,
  PAYMENT_METHOD_LABEL,
  formatBusinessNumber,
  formatCurrency,
  formatDate,
} from '@/components/ui';
import type { ApprovedEvidenceRow } from '@/types/erp';

/**
 * 열람은 버튼을 눌렀을 때만 수행한다.
 * 조회 1회가 감사 로그 1건(data.transmitted)으로 남으므로, 페이지 렌더마다
 * 자동 조회하면 기록의 의미가 흐려진다.
 */
export function EvidenceViewer({ accessRequestId }: { accessRequestId: string }) {
  const [rows, setRows] = useState<ApprovedEvidenceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function load() {
    startTransition(async () => {
      setError(null);
      const result = await getApprovedEvidence({ accessRequestId });
      if (!result.ok) {
        setError(result.error.message);
        setRows(null);
        return;
      }
      setRows(result.data);
    });
  }

  return (
    <div className="space-y-2 text-right">
      <Button size="sm" variant="secondary" disabled={pending} onClick={load}>
        {pending ? '조회 중…' : rows ? '다시 조회' : '증빙 열람'}
      </Button>

      {error ? <p className="text-[12px] text-danger">{error}</p> : null}

      {rows ? (
        rows.length === 0 ? (
          <Alert tone="info">열람 범위에 해당하는 납품 기록이 없습니다.</Alert>
        ) : (
          <div className="mt-2 space-y-2 text-left">
            {rows.map((row) => (
              <div
                key={row.inventory_transaction_id}
                className="rounded-md border border-line bg-background px-3 py-2"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="tnum font-semibold">{formatCurrency(row.amount)}</p>
                  <ConfirmationBadge status={row.confirmation_status} />
                </div>

                <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                  <dt className="text-subtle">납품일</dt>
                  <dd className="tnum">{formatDate(row.transaction_date)}</dd>

                  <dt className="text-subtle">만기일</dt>
                  <dd className="tnum">
                    {formatDate(row.due_date)}
                    <span className="text-subtle">
                      {' '}
                      ({PAYMENT_METHOD_LABEL[row.payment_method]} {row.payment_term_days}일)
                    </span>
                  </dd>

                  <dt className="text-subtle">채무자</dt>
                  <dd>
                    {row.debtor_name}
                    <br />
                    <span className="mono text-subtle">
                      {formatBusinessNumber(row.debtor_business_registration_number)}
                    </span>
                  </dd>

                  <dt className="text-subtle">증빙</dt>
                  <dd>
                    <span className="mono">{row.statement_no ?? '명세서 없음'}</span>
                    <br />
                    {row.tax_invoice_linked ? (
                      <Badge tone="ok">세금계산서 연동</Badge>
                    ) : (
                      <Badge>세금계산서 미연동</Badge>
                    )}
                    {row.evidence_hash_count > 0 ? (
                      <Badge tone="accent">해시 {row.evidence_hash_count}건</Badge>
                    ) : null}
                  </dd>
                </dl>
              </div>
            ))}

            <p className="text-[12px] text-subtle">
              수량·단가·품목은 공개되지 않습니다. 이 조회는 감사 로그에 기록되었습니다.
            </p>
          </div>
        )
      ) : null}
    </div>
  );
}
