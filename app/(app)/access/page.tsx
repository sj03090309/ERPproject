import { getSessionProfile } from '@/app/actions/auth';
import { listAccessRequests } from '@/app/actions/evidence';
import { listOutboundDeliveries } from '@/app/actions/inventory';
import {
  AccessStatusBadge,
  Alert,
  Card,
  EmptyRow,
  PageHeader,
  Table,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/components/ui';
import { AccessRequestForm } from './request-form';
import { EvidenceViewer } from './evidence-viewer';
import { ResolveAccessButtons } from './resolve-buttons';

function scopeIds(scope: unknown): string[] {
  if (typeof scope === 'object' && scope !== null && 'transaction_ids' in scope) {
    const ids = (scope as { transaction_ids?: unknown }).transaction_ids;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  }
  return [];
}

export default async function AccessPage() {
  const session = await getSessionProfile();
  const profile = session.authenticated ? session.profile : null;
  const isFinancial = profile?.company.company_type === 'financial_institution';

  const [requests, deliveries] = await Promise.all([
    listAccessRequests({ limit: 100 }),
    isFinancial
      ? Promise.resolve({ ok: true as const, data: [] })
      : listOutboundDeliveries(200),
  ]);

  const deliveryById = new Map(
    (deliveries.ok ? deliveries.data : []).map((delivery) => [delivery.id, delivery]),
  );

  return (
    <>
      <PageHeader
        title="열람 요청"
        description={
          isFinancial
            ? '심사할 거래를 지정해 열람을 요청합니다. 협력사가 승인한 범위·기간에서만 증빙이 열립니다.'
            : '금융기관의 열람 요청입니다. 승인하면 지정된 거래에 대해서만, 정해진 기간 동안만 열립니다.'
        }
      />

      {isFinancial ? (
        <div className="mb-6">
          <AccessRequestForm />
        </div>
      ) : (
        <div className="mb-6">
          <Alert tone="info" title="공개되는 정보의 범위">
            승인 시 금융기관이 보는 것은 <b>거래일·채권 금액·명세서/세금계산서 번호·채무자
            상호·결제조건·상대방 확인 여부</b>입니다. <b>수량·단가·품목 정보는 공개되지 않습니다</b>{' '}
            — 금액과 수량을 함께 주면 단가가 계산되기 때문입니다.
          </Alert>
        </div>
      )}

      {!requests.ok ? (
        <Alert tone="danger">{requests.error.message}</Alert>
      ) : (
        <Table
          head={
            <>
              <th>요청 시각</th>
              <th>심사 목적</th>
              <th>열람 범위</th>
              <th>상태</th>
              <th>유효 기간</th>
              <th />
            </>
          }
        >
          {requests.data.rows.length > 0 ? (
            requests.data.rows.map((request) => {
              const ids = scopeIds(request.scope);
              const scoped = ids.map((id) => deliveryById.get(id)).filter(Boolean);
              const scopedAmount = scoped.reduce(
                (sum, delivery) => sum + Number(delivery?.amount ?? 0),
                0,
              );

              return (
                <tr key={request.id}>
                  <td className="tnum whitespace-nowrap text-muted">
                    {formatDateTime(request.requested_at)}
                  </td>
                  <td className="max-w-64">{request.purpose}</td>
                  <td>
                    <p className="tnum">{ids.length}건</p>
                    {scoped.length > 0 ? (
                      <p className="tnum text-[12px] text-muted">
                        {formatCurrency(scopedAmount)}
                        <br />
                        {scoped
                          .slice(0, 2)
                          .map((delivery) => formatDate(delivery!.transactionDate))
                          .join(', ')}
                        {scoped.length > 2 ? ` 외 ${scoped.length - 2}건` : ''}
                      </p>
                    ) : null}
                  </td>
                  <td>
                    <AccessStatusBadge status={request.status} />
                  </td>
                  <td className="tnum whitespace-nowrap text-muted">
                    {request.expires_at ? formatDateTime(request.expires_at) : '-'}
                  </td>
                  <td className="text-right">
                    {!isFinancial && request.status === 'PENDING' ? (
                      <ResolveAccessButtons accessRequestId={request.id} />
                    ) : null}
                    {isFinancial && request.status === 'APPROVED' ? (
                      <EvidenceViewer accessRequestId={request.id} />
                    ) : null}
                  </td>
                </tr>
              );
            })
          ) : (
            <EmptyRow colSpan={6}>
              {isFinancial ? '보낸 열람 요청이 없습니다.' : '받은 열람 요청이 없습니다.'}
            </EmptyRow>
          )}
        </Table>
      )}

      {!isFinancial && deliveries.ok && deliveries.data.length > 0 ? (
        <section className="mt-8">
          <Card
            title="금융기관에 전달할 거래 식별자"
            description="금융기관은 자사의 거래 목록을 직접 조회할 수 없습니다. 심사를 신청할 때 아래 식별자를 전달하면, 금융기관이 그 범위로만 열람을 요청할 수 있습니다."
          >
            <Table
              head={
                <>
                  <th>납품일</th>
                  <th>거래처</th>
                  <th className="text-right">금액</th>
                  <th>거래 식별자</th>
                </>
              }
            >
              {deliveries.data.slice(0, 20).map((delivery) => (
                <tr key={delivery.id}>
                  <td className="tnum whitespace-nowrap">{formatDate(delivery.transactionDate)}</td>
                  <td>{delivery.partnerName ?? '-'}</td>
                  <td className="tnum text-right">{formatCurrency(delivery.amount)}</td>
                  <td className="mono text-[12px] break-all text-subtle">{delivery.id}</td>
                </tr>
              ))}
            </Table>
          </Card>
        </section>
      ) : null}
    </>
  );
}
