import { getInventoryBalance } from '@/app/actions/inventory';
import { listItemTransactionCounts } from '@/app/actions/items';
import { FilterBar } from '@/components/filter-bar';
import {
  Alert,
  Badge,
  EmptyRow,
  ITEM_TYPE_LABEL,
  ITEM_TYPE_OPTIONS,
  PageHeader,
  Table,
  formatDate,
  formatQuantity,
} from '@/components/ui';
import { ItemCreateForm } from './item-create-form';
import { ItemRowActions } from './item-row-actions';

export default async function ItemsPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; itemType?: string }>;
}) {
  const params = await searchParams;
  const [balances, txCounts] = await Promise.all([
    getInventoryBalance({
      includeHistory: false,
      search: params.search,
      itemType: params.itemType as never,
    }),
    listItemTransactionCounts(),
  ]);

  return (
    <>
      <PageHeader
        title="품목"
        description="수량은 numeric 으로 다룹니다. 현재고는 입출고 원장을 집계해 계산되며, 별도로 저장하지 않습니다."
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px] lg:items-start">
        <div>
          <FilterBar
            searchPlaceholder="품목코드 · 품목명"
            selects={[{ name: 'itemType', label: '구분', options: ITEM_TYPE_OPTIONS }]}
          />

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
                  <th />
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
                    <td className="text-right">
                      <ItemRowActions
                        item={{
                          id: item.item_id ?? '',
                          itemCode: item.item_code ?? '',
                          name: item.item_name ?? '',
                          spec: item.spec,
                          unit: item.unit ?? 'EA',
                          itemType: item.item_type ?? 'raw_material',
                          safetyStock: Number(item.safety_stock ?? 0),
                          transactionCount: txCounts.ok
                            ? (txCounts.data[item.item_id ?? ''] ?? 0)
                            : 0,
                        }}
                      />
                    </td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={7}>
                  {params.search || params.itemType
                    ? '조건에 맞는 품목이 없습니다.'
                    : '등록된 품목이 없습니다.'}
                </EmptyRow>
              )}
            </Table>
          )}
        </div>

        <ItemCreateForm />
      </div>
    </>
  );
}
