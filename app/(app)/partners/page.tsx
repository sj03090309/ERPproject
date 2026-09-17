import { listPartners, listVerificationRequests } from '@/app/actions/partners';
import {
  Alert,
  Badge,
  Card,
  EmptyRow,
  PageHeader,
  PARTNER_TYPE_LABEL,
  PAYMENT_METHOD_LABEL,
  Table,
  VerificationBadge,
  formatBusinessNumber,
} from '@/components/ui';
import { PartnerCreateForm } from './partner-create-form';
import { RequestVerificationButton, RespondVerificationButtons } from './verification-buttons';

export default async function PartnersPage() {
  const [partners, incoming] = await Promise.all([
    listPartners({ limit: 200 }),
    listVerificationRequests(),
  ]);

  return (
    <>
      <PageHeader
        title="거래처"
        description="거래처가 플랫폼 가입 기업이면 거래관계 확인을 요청할 수 있습니다. 확인된 거래처와의 납품은 금융기관 심사에서 더 강한 증빙이 됩니다."
      />

      {incoming.ok && incoming.data.length > 0 ? (
        <div className="mb-6">
          <Card
            title={`나에게 온 거래관계 확인 요청 ${incoming.data.length}건`}
            description="상대 기업이 자사를 거래처로 등록하고 관계 확인을 요청했습니다."
          >
            <ul className="divide-y divide-line">
              {incoming.data.map((request) => (
                <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <div>
                    <p className="font-medium">{request.owner?.name ?? '알 수 없는 기업'}</p>
                    <p className="text-[13px] text-muted">
                      자사를 <b>{PARTNER_TYPE_LABEL[request.partner_type]}</b>로 등록 · 결제조건{' '}
                      {PAYMENT_METHOD_LABEL[request.payment_method]} {request.payment_term_days}일
                    </p>
                  </div>
                  <RespondVerificationButtons partnerId={request.id} />
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px] lg:items-start">
        <div>
          {!partners.ok ? (
            <Alert tone="danger">{partners.error.message}</Alert>
          ) : (
            <Table
              head={
                <>
                  <th>거래처</th>
                  <th>구분</th>
                  <th>결제조건</th>
                  <th>거래관계</th>
                  <th />
                </>
              }
            >
              {partners.data.rows.length > 0 ? (
                partners.data.rows.map((partner) => (
                  <tr key={partner.id}>
                    <td>
                      <p className="font-medium">{partner.name}</p>
                      <p className="mono text-[12px] text-subtle">
                        {formatBusinessNumber(partner.business_registration_number)}
                      </p>
                    </td>
                    <td>
                      <Badge>{PARTNER_TYPE_LABEL[partner.partner_type]}</Badge>
                    </td>
                    <td className="tnum whitespace-nowrap text-muted">
                      {PAYMENT_METHOD_LABEL[partner.payment_method]} · {partner.payment_term_days}일
                    </td>
                    <td>
                      <VerificationBadge status={partner.verification_status} />
                      {partner.partner_company_id === null ? (
                        <p className="mt-1 text-[12px] text-subtle">미가입 거래처</p>
                      ) : null}
                    </td>
                    <td className="text-right">
                      {partner.partner_company_id && partner.verification_status !== 'verified' ? (
                        <RequestVerificationButton
                          partnerId={partner.id}
                          pending={partner.verification_status === 'pending'}
                        />
                      ) : null}
                    </td>
                  </tr>
                ))
              ) : (
                <EmptyRow colSpan={5}>
                  등록된 거래처가 없습니다. 오른쪽에서 첫 거래처를 등록해 주세요.
                </EmptyRow>
              )}
            </Table>
          )}
        </div>

        <PartnerCreateForm />
      </div>
    </>
  );
}
