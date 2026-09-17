import { getInventoryBalance } from '@/app/actions/inventory';
import { listItems } from '@/app/actions/items';
import { listPartners } from '@/app/actions/partners';
import {
  Alert,
  Badge,
  ConfirmationBadge,
  EmptyRow,
  PageHeader,
  Table,
  TRANSACTION_TYPE_LABEL,
  formatCurrency,
  formatDate,
  formatQuantity,
} from '@/components/ui';
import { TransactionForm } from './transaction-form';

export default async function InventoryPage() {
  const [ledger, items, partners] = await Promise.all([
    getInventoryBalance({ includeHistory: true, historyLimit: 100 }),
    listItems({ limit: 200 }),
    listPartners({ limit: 200 }),
  ]);

  return (
    <>
      <PageHeader
        title="입출고"
        description="출고(납품) 기록이 매출채권 증빙의 원천 데이터입니다. 상대방이 확인하면 그 기록은 더 이상 수정할 수 없습니다."
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px] lg:items-start">
        <div>
          {!ledger.ok ? (
            <Alert tone="danger">{ledger.error.message}</Alert>
          ) : (
            <Table
              head={
                <>
                  <th>일자</th>
                  <th>구분</th>
                  <th>품목</th>
                  <th>거래처</th>
                  <th className="text-right">수량</th>
                  <th className="text-right">금액</th>
                  <th>증빙 상태</th>
                </>
              }
            >
              {ledger.data.history.length > 0 ? (
                ledger.data.history.map((row) => (
                  <tr key={row.id}>
                    <td className="tnum whitespace-nowrap">{formatDate(row.transaction_date)}</td>
                    <td>
                      <Badge tone={row.transaction_type === 'outbound' ? 'accent' : 'neutral'}>
                        {TRANSACTION_TYPE_LABEL[row.transaction_type]}
                      </Badge>
                    </td>
                    <td>
                      <p className="font-medium">{row.item?.name ?? '-'}</p>
                      <p className="mono text-[12px] text-subtle">{row.item?.item_code ?? ''}</p>
                    </td>
                    <td>
                      <p>{row.partner?.name ?? '-'}</p>
                      {row.statement_no ? (
                        <p className="mono text-[12px] text-subtle">명세서 {row.statement_no}</p>
                      ) : null}
                    </td>
                    <td className="tnum text-right">
                      {formatQuantity(row.quantity, row.item?.unit)}
                    </td>
                    <td className="tnum text-right font-medium">{formatCurrency(row.amount)}</td>
                    <td>
                      {row.transaction_type === 'outbound' ? (
                        <>
                          <ConfirmationBadge status={row.delivery_confirmation?.status ?? null} />
                          {row.delivery_confirmation?.dispute_reason ? (
                            <p className="mt-1 max-w-48 text-[12px] text-danger">
                              {row.delivery_confirmation.dispute_reason}
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-subtle">—</span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={7}>
                  입출고 기록이 없습니다. 오른쪽에서 첫 기록을 남겨 주세요.
                </EmptyRow>
              )}
            </Table>
          )}
        </div>

        <TransactionForm
          items={items.ok ? items.data.rows.map(({ id, item_code, name, unit }) => ({ id, item_code, name, unit })) : []}
          partners={
            partners.ok
              ? partners.data.rows.map(({ id, name, partner_type, verification_status }) => ({
                  id,
                  name,
                  partnerType: partner_type,
                  verificationStatus: verification_status,
                }))
              : []
          }
        />
      </div>
    </>
  );
}
