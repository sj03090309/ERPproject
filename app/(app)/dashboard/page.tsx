import Link from 'next/link';
import { getSessionProfile } from '@/app/actions/auth';
import { getDashboardSnapshot } from '@/app/actions/dashboard';
import { listAuditLogs } from '@/app/actions/audit';
import {
  Alert,
  Card,
  PageHeader,
  Stat,
  Table,
  EmptyRow,
  formatCurrency,
  formatDateTime,
} from '@/components/ui';
import { AUDIT_ACTION_LABEL } from '../audit/labels';

export default async function DashboardPage() {
  const [session, snapshot, audit] = await Promise.all([
    getSessionProfile(),
    getDashboardSnapshot(),
    listAuditLogs({ limit: 8 }),
  ]);

  const profile = session.authenticated ? session.profile : null;
  const isFinancial = profile?.company.company_type === 'financial_institution';

  if (!snapshot.ok) {
    return (
      <>
        <PageHeader title="대시보드" />
        <Alert tone="danger">{snapshot.error.message}</Alert>
      </>
    );
  }

  const data = snapshot.data;
  const receivables = data.receivables;
  const confirmedRatio =
    receivables && Number(receivables.total_amount) > 0
      ? Math.round((Number(receivables.confirmed_amount) / Number(receivables.total_amount)) * 100)
      : 0;

  return (
    <>
      <PageHeader
        title="대시보드"
        description={
          isFinancial
            ? '승인된 범위의 매출채권 증빙을 확인하고, 열람 요청을 관리합니다.'
            : '금융기관이 심사 근거로 쓸 수 있는 채권은 "상대방이 확인한 납품"입니다.'
        }
      />

      {isFinancial ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="승인 대기 중인 요청"
              value={`${data.pendingAccessRequests}건`}
              hint="협력사의 승인을 기다리는 중"
              tone={data.pendingAccessRequests > 0 ? 'warn' : 'default'}
            />
            <Stat
              label="열람 가능한 범위"
              value={`${data.activeApprovals}건`}
              hint="승인되어 아직 유효한 요청"
              tone={data.activeApprovals > 0 ? 'ok' : 'default'}
            />
            <Stat
              label="받은 봉인 문서"
              value={`${data.transfers.total}건`}
              hint={`미개봉 ${data.transfers.unopened}건`}
              tone={data.transfers.unopened > 0 ? 'warn' : 'default'}
            />
            <Stat
              label="대조 성공"
              value={`${data.transfers.verified}건`}
              hint={
                data.transfers.mismatched > 0
                  ? `대조 실패 ${data.transfers.mismatched}건`
                  : '커밋먼트와 일치 확인'
              }
              tone={data.transfers.mismatched > 0 ? 'warn' : 'ok'}
            />
          </div>

          {data.transfers.mismatched > 0 ? (
            <div className="mt-4">
              <Alert tone="danger" title={`대조 실패 ${data.transfers.mismatched}건`}>
                받은 문서가 플랫폼에 등록된 커밋먼트와 다릅니다. 심사 근거로 사용할 수 없습니다.
              </Alert>
            </div>
          ) : null}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Card title="열람 요청">
              <p className="text-muted">
                심사할 거래를 지정해 요청하면, 협력사가 승인한 범위·기간에서만 증빙이 열립니다.
                공개되는 것은 납품 사실과 채권 금액이며 <b>수량·단가·품목은 제공되지 않습니다</b>.
              </p>
              <Link href="/access" className="mt-3 inline-block font-medium text-accent hover:underline">
                열람 요청 관리 →
              </Link>
            </Card>
            <Card title="수신함">
              <p className="text-muted">
                협력사가 자사 공개키로 봉인해 보낸 원본입니다. 비밀키로 직접 열고, 플랫폼이 보관한
                해시와 스스로 대조합니다. 플랫폼은 이 원본을 볼 수 없습니다.
              </p>
              <Link href="/inbox" className="mt-3 inline-block font-medium text-accent hover:underline">
                수신함 열기 →
              </Link>
            </Card>
          </div>
        </>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label="확인된 매출채권"
              value={formatCurrency(receivables?.confirmed_amount ?? 0)}
              hint={
                Number(receivables?.tax_invoice_confirmed_count ?? 0) > 0
                  ? `${receivables?.confirmed_count ?? 0}건 · 그중 세금계산서 대조 ${receivables?.tax_invoice_confirmed_count}건`
                  : `${receivables?.confirmed_count ?? 0}건 · 전체의 ${confirmedRatio}%`
              }
              tone="ok"
            />
            <Stat
              label="확인 대기"
              value={formatCurrency(receivables?.pending_amount ?? 0)}
              hint={`${receivables?.pending_count ?? 0}건 · 상대방 확인 전`}
              tone={Number(receivables?.pending_count ?? 0) > 0 ? 'warn' : 'default'}
            />
            <Stat
              label="자가 입력 상태"
              value={formatCurrency(receivables?.unconfirmable_amount ?? 0)}
              hint={`${receivables?.unconfirmable_count ?? 0}건 · 미가입 거래처`}
            />
            <Stat
              label="등록된 증빙"
              value={`${data.evidenceCount}건`}
              hint="해시 커밋먼트 등록 완료"
            />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Stat
              label="내가 확인할 납품"
              value={`${data.incomingConfirmations}건`}
              hint="거래 상대방으로서 확인 요청 받음"
              tone={data.incomingConfirmations > 0 ? 'warn' : 'default'}
            />
            <Stat
              label="승인 대기 열람 요청"
              value={`${data.pendingAccessRequests}건`}
              hint="금융기관이 내 데이터 열람을 요청"
              tone={data.pendingAccessRequests > 0 ? 'warn' : 'default'}
            />
            <Stat
              label="안전재고 미달"
              value={`${data.belowSafetyStock}개`}
              hint="품목 기준"
              tone={data.belowSafetyStock > 0 ? 'warn' : 'default'}
            />
          </div>

          {data.transfers.total > 0 ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <Stat
                label="보낸 봉인 문서"
                value={`${data.transfers.total}건`}
                hint="금융기관 공개키로 봉인해 전달"
              />
              <Stat
                label="수신 측 대조 성공"
                value={`${data.transfers.verified}건`}
                hint="원본이 등록 시점과 동일함을 확인"
                tone="ok"
              />
              <Stat
                label="열람 대기"
                value={`${data.transfers.unopened}건`}
                hint="금융기관이 아직 열지 않음"
                tone={data.transfers.unopened > 0 ? 'warn' : 'default'}
              />
            </div>
          ) : null}

          {Number(receivables?.tax_invoiced_only_count ?? 0) > 0 ? (
            <div className="mt-4">
              <Alert tone="info" title={`세금계산서가 등록된 미확인 납품 ${receivables?.tax_invoiced_only_count}건`}>
                {formatCurrency(receivables?.tax_invoiced_only_amount ?? 0)} 어치입니다. 구매기업이
                같은 승인번호의 매입세금계산서를 등록하면 버튼을 누르지 않아도 확인으로 승격됩니다.{' '}
                <Link href="/tax-invoices" className="font-medium text-accent hover:underline">
                  세금계산서 보기 →
                </Link>
              </Alert>
            </div>
          ) : null}

          {Number(receivables?.disputed_count ?? 0) > 0 ? (
            <div className="mt-4">
              <Alert tone="danger" title={`이의제기된 납품 ${receivables?.disputed_count}건`}>
                거래 상대방이 납품 내용에 이의를 제기했습니다. 증빙으로 사용할 수 없으니 확인이
                필요합니다.
              </Alert>
            </div>
          ) : null}

          {Number(receivables?.unconfirmable_count ?? 0) > 0 ? (
            <div className="mt-4">
              <Alert tone="info" title="자가 입력 상태의 납품이 있습니다">
                거래처가 플랫폼에 가입되어 있지 않으면 상대방 확인을 받을 수 없습니다. 거래처를
                초대하거나, <Link href="/tax-invoices" className="font-medium text-accent hover:underline">
                  세금계산서 대조
                </Link>
                로 확인 경로를 만들어야 금융기관 심사에 쓸 수 있습니다.
              </Alert>
            </div>
          ) : null}
        </>
      )}

      <section className="mt-8">
        <div className="mb-3 flex items-end justify-between">
          <div>
            <h2 className="font-semibold">최근 감사 기록</h2>
            <p className="text-[13px] text-muted">
              내가 남긴 기록과 내 데이터를 대상으로 한 기록이 함께 보입니다.
            </p>
          </div>
          <Link href="/audit" className="text-[13px] font-medium text-accent hover:underline">
            전체 보기 →
          </Link>
        </div>

        <Table
          head={
            <>
              <th>시각</th>
              <th>행위</th>
              <th>대상</th>
            </>
          }
        >
          {audit.ok && audit.data.rows.length > 0 ? (
            audit.data.rows.map((log) => (
              <tr key={log.id}>
                <td className="tnum whitespace-nowrap text-muted">{formatDateTime(log.timestamp)}</td>
                <td className="font-medium">{AUDIT_ACTION_LABEL[log.action] ?? log.action}</td>
                <td className="mono text-[12px] text-subtle">
                  {log.target_resource}
                  {log.target_id ? ` · ${log.target_id.slice(0, 8)}` : ''}
                </td>
              </tr>
            ))
          ) : (
            <EmptyRow colSpan={3}>아직 기록이 없습니다.</EmptyRow>
          )}
        </Table>
      </section>
    </>
  );
}
