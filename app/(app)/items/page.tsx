import { getInventoryBalance } from '@/app/actions/inventory';
import {
  Alert,
  Badge,
  EmptyRow,
  ITEM_TYPE_LABEL,
  PageHeader,
  Table,
  formatDate,
  formatQuantity,
} from '@/components/ui';
import { ItemCreateForm } from './item-create-form';

export default async function ItemsPage() {
  const balances = await getInventoryBalance({ includeHistory: false });

  return (
    <>
      <PageHeader
        title="품목"
        description="수량은 numeric 으로 다룹니다. 현재고는 입출고 원장을 집계해 계산되며, 별도로 저장하지 않습니다."
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px] lg:items-start">
        <div>
          {!balances.ok ? (
            <Alert tone="danger">{balances.error.message}</Alert>
          ) : (
            <Table
              head={
                <>
                  <th>품목코드</th>
                  <th>품목명</th>
                  <th>구분</th>
                  <th className="text-right">현재고</th>
                  <th className="text-right">안전재고</th>
                  <th>최근 거래</th>
                </>
              }
            >
              {balances.data.balances.length > 0 ? (
                balances.data.balances.map((item) => (
                  <tr key={item.item_id} className={item.below_safety_stock ? 'bg-warn-soft/40' : undefined}>
                    <td className="mono whitespace-nowrap">{item.item_code}</td>
                    <td>
                      <p className="font-medium">{item.item_name}</p>
                      {item.spec ? <p className="text-[12px] text-subtle">{item.spec}</p> : null}
                    </td>
                    <td>
                      <Badge>{ITEM_TYPE_LABEL[item.item_type ?? '']}</Badge>
                    </td>
                    <td className="tnum text-right font-medium">
                      {formatQuantity(item.quantity_on_hand, item.unit)}
                      {item.below_safety_stock ? (
                        <p className="text-[12px] font-normal text-warn">안전재고 미달</p>
                      ) : null}
                    </td>
                    <td className="tnum text-right text-muted">
                      {formatQuantity(item.safety_stock, item.unit)}
                    </td>
                    <td className="tnum whitespace-nowrap text-muted">
                      {formatDate(item.last_transaction_date)}
                    </td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={6}>등록된 품목이 없습니다.</EmptyRow>
              )}
            </Table>
          )}
        </div>

        <ItemCreateForm />
      </div>
    </>
  );
}
