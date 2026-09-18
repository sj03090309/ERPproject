import { listDeliveryConfirmations } from '@/app/actions/deliveries';
import {
  Alert,
  ConfirmationBadge,
  EmptyRow,
  PageHeader,
  Table,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/components/ui';
import { ConfirmDeliveryActions } from './confirm-actions';

export default async function DeliveriesPage() {
  const [pending, resolved] = await Promise.all([
    listDeliveryConfirmations({ status: 'pending', limit: 100 }),
    listDeliveryConfirmations({ status: ['confirmed', 'disputed'], limit: 50 }),
  ]);

  return (
    <>
      <PageHeader
        title="납품 확인"
        description="거래 상대방으로서 받은 확인 요청입니다. 확인하면 상대방의 납품 기록이 금융기관 심사에 쓸 수 있는 증빙이 되고, 그 기록은 더 이상 수정할 수 없게 됩니다."
      />

      <Alert tone="info" title="확인은 한 번만 가능합니다">
        확인 또는 이의제기 후에는 상태를 되돌릴 수 없습니다. 납품 수량·금액·명세서 번호를 실제 입고
        내역과 대조한 뒤 처리해 주세요.
      </Alert>

      <section className="mt-6">
        <h2 className="mb-3 font-semibold">
          확인 대기 {pending.ok ? `${pending.data.total}건` : ''}
        </h2>

        {!pending.ok ? (
          <Alert tone="danger">{pending.error.message}</Alert>
        ) : (
          <Table
            head={
              <>
                <th>납품일</th>
                <th>명세서 / 발주서</th>
                <th>세금계산서</th>
                <th className="text-right">금액</th>
                <th>요청 시각</th>
                <th />
              </>
            }
          >
            {pending.data.rows.length > 0 ? (
              pending.data.rows.map((row) => (
                <tr key={row.id}>
                  <td className="tnum whitespace-nowrap">
                    {formatDate(row.inventory_transaction?.transaction_date ?? null)}
                  </td>
                  <td className="mono text-[12px]">
                    {row.inventory_transaction?.statement_no ?? '-'}
                    <br />
                    <span className="text-subtle">
                      {row.inventory_transaction?.purchase_order_no ?? '-'}
                    </span>
                  </td>
                  <td className="mono text-[12px]">
                    {row.inventory_transaction?.tax_invoice_no ?? (
                      <span className="text-subtle">미연동</span>
                    )}
                  </td>
                  <td className="tnum text-right font-medium">
                    {formatCurrency(row.inventory_transaction?.amount ?? null)}
                  </td>
                  <td className="tnum whitespace-nowrap text-muted">
                    {formatDateTime(row.created_at)}
                  </td>
                  <td>
                    <ConfirmDeliveryActions confirmationId={row.id} />
                  </td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={6}>확인 대기 중인 납품이 없습니다.</EmptyRow>
            )}
          </Table>
        )}
      </section>

      {resolved.ok && resolved.data.rows.length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-3 font-semibold">최근 처리 내역</h2>
          <Table
            head={
              <>
                <th>납품일</th>
                <th>명세서</th>
                <th className="text-right">금액</th>
                <th>상태</th>
                <th>처리 시각</th>
              </>
            }
          >
            {resolved.data.rows.map((row) => (
              <tr key={row.id}>
                <td className="tnum whitespace-nowrap">
                  {formatDate(row.inventory_transaction?.transaction_date ?? null)}
                </td>
                <td className="mono text-[12px]">{row.inventory_transaction?.statement_no ?? '-'}</td>
                <td className="tnum text-right">
                  {formatCurrency(row.inventory_transaction?.amount ?? null)}
                </td>
                <td>
                  <ConfirmationBadge status={row.status} />
                  {row.dispute_reason ? (
                    <p className="mt-1 max-w-64 text-[12px] text-muted">{row.dispute_reason}</p>
                  ) : null}
                </td>
                <td className="tnum whitespace-nowrap text-muted">
                  {/* 이의제기는 confirmed_at 이 비어 있다 (확인이 아니므로) */}
                  {formatDateTime(row.confirmed_at ?? row.created_at)}
                </td>
              </tr>
            ))}
          </Table>
        </section>
      ) : null}
    </>
  );
}
