import { getSessionProfile } from '@/app/actions/auth';
import { listTaxInvoices } from '@/app/actions/tax-invoices';
import {
  Alert,
  Badge,
  Card,
  EmptyRow,
  PageHeader,
  Table,
  formatBusinessNumber,
  formatCurrency,
  formatDate,
} from '@/components/ui';
import { TaxInvoiceForm } from './tax-invoice-form';

export default async function TaxInvoicesPage() {
  const [session, invoices] = await Promise.all([getSessionProfile(), listTaxInvoices()]);

  const profile = session.authenticated ? session.profile : null;
  if (!profile) return null;

  return (
    <>
      <PageHeader
        title="세금계산서"
        description="공급자와 구매기업이 같은 국세청 승인번호를 각자 등록하면, 버튼을 누르지 않아도 납품 확인이 성립합니다."
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px] lg:items-start">
        <div className="space-y-4">
          <Card title="이 대조가 증명하는 것">
            <ul className="space-y-1.5 text-muted">
              <li>
                · 두 회사가 <b>각자 회계 처리한 값</b>이 일치한다는 것. 한쪽만으로는 만들 수 없습니다.
              </li>
              <li>
                · 승인번호는 국세청이 부여하며, 앞 8자리가 작성일자와 맞는지 검증합니다.
              </li>
              <li>
                · <b>월합계 세금계산서</b>도 인식합니다. 작성월 전체 납품의 합계가 공급가액과
                같으면 그 납품들이 한 장에 묶입니다.
              </li>
              <li>
                · 공급자는 매입세금계산서를 등록할 수 없습니다. 자기 자신을 확인해 줄 수 없다는 뜻입니다.
              </li>
            </ul>
            <p className="mt-3 text-[12px] text-subtle">
              국세청 원본과의 직접 대조는 하지 않습니다. 국세청이 전자세금계산서 조회를
              공공데이터포털로 개방하지 않아, 민간 중개 서비스 연동이 필요합니다.
            </p>
          </Card>

          {!invoices.ok ? (
            <Alert tone="danger">{invoices.error.message}</Alert>
          ) : (
            <Table
              head={
                <>
                  <th>구분</th>
                  <th>승인번호</th>
                  <th>작성일자</th>
                  <th>상대방</th>
                  <th className="text-right">공급가액</th>
                  <th>대조</th>
                </>
              }
            >
              {invoices.data.rows.length > 0 ? (
                invoices.data.rows.map((invoice) => {
                  const isSupplier = invoice.role === 'supplier';
                  const counterpart = isSupplier
                    ? invoice.buyer_business_number
                    : invoice.supplier_business_number;
                  const matchCount = invoices.data.matchCounts[invoice.id] ?? 0;

                  return (
                    <tr key={invoice.id}>
                      <td>
                        <Badge tone={isSupplier ? 'accent' : 'neutral'}>
                          {isSupplier ? '매출' : '매입'}
                        </Badge>
                      </td>
                      <td className="mono text-[12px] whitespace-nowrap">
                        {invoice.nts_approval_number}
                      </td>
                      <td className="tnum whitespace-nowrap text-muted">
                        {formatDate(invoice.issue_date)}
                      </td>
                      <td className="mono text-[12px]">{formatBusinessNumber(counterpart)}</td>
                      <td className="tnum text-right font-medium">
                        {formatCurrency(invoice.supply_amount)}
                      </td>
                      <td>
                        {invoice.matched_at ? (
                          <Badge tone="ok">
                            {isSupplier
                              ? matchCount > 1
                                ? `월합계 · 납품 ${matchCount}건`
                                : '납품 기록 연결'
                              : '상대 계산서와 일치'}
                          </Badge>
                        ) : (
                          <Badge tone="warn">대조 안 됨</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <EmptyRow colSpan={6}>등록된 세금계산서가 없습니다.</EmptyRow>
              )}
            </Table>
          )}
        </div>

        <TaxInvoiceForm
          ownBusinessNumber={profile.company.business_registration_number}
        />
      </div>
    </>
  );
}
