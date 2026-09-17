import { getSessionProfile } from '@/app/actions/auth';
import { listDataHashes, listAccessRequests } from '@/app/actions/evidence';
import { listOutboundDeliveries } from '@/app/actions/inventory';
import {
  Alert,
  Badge,
  ConfirmationBadge,
  EmptyRow,
  HASH_DATA_TYPE_LABEL,
  PageHeader,
  Table,
  formatCurrency,
  formatDate,
  formatDateTime,
} from '@/components/ui';
import { EvidenceWorkbench } from './evidence-workbench';

export default async function EvidencePage() {
  const [session, deliveries, hashes, access] = await Promise.all([
    getSessionProfile(),
    listOutboundDeliveries(100),
    listDataHashes({ limit: 100 }),
    listAccessRequests({ status: 'APPROVED', limit: 50 }),
  ]);

  const companyId = session.authenticated ? session.profile?.company.id : null;

  if (!companyId) {
    return (
      <>
        <PageHeader title="증빙" />
        <Alert tone="danger">기업 정보를 확인할 수 없습니다.</Alert>
      </>
    );
  }

  const validAccess = access.ok
    ? access.data.rows.filter((row) => row.expires_at && new Date(row.expires_at) > new Date())
    : [];

  return (
    <>
      <PageHeader
        title="증빙"
        description="원본은 이 브라우저에서 암호화되어 저장되고, 서버에는 평문의 SHA-256 해시만 남습니다. 복호화 키는 플랫폼이 보관하지 않습니다."
      />

      <EvidenceWorkbench
        companyId={companyId}
        deliveries={deliveries.ok ? deliveries.data : []}
        approvedAccess={validAccess.map((row) => ({
          id: row.id,
          purpose: row.purpose,
          expiresAt: row.expires_at,
          transactionIds:
            typeof row.scope === 'object' && row.scope !== null && 'transaction_ids' in row.scope
              ? ((row.scope as { transaction_ids: string[] }).transaction_ids ?? [])
              : [],
        }))}
        registeredHashes={
          hashes.ok
            ? hashes.data.rows.map((row) => ({
                id: row.id,
                dataType: row.data_type,
                sourceId: row.source_id,
                storagePath: row.storage_path,
                hashValue: row.hash_value,
                createdAt: row.created_at,
              }))
            : []
        }
      />

      <section className="mt-8">
        <h2 className="mb-3 font-semibold">납품 기록별 증빙 현황</h2>
        <Table
          head={
            <>
              <th>납품일</th>
              <th>거래처</th>
              <th>명세서</th>
              <th className="text-right">금액</th>
              <th>상대방 확인</th>
              <th className="text-right">등록된 증빙</th>
            </>
          }
        >
          {deliveries.ok && deliveries.data.length > 0 ? (
            deliveries.data.map((row) => (
              <tr key={row.id}>
                <td className="tnum whitespace-nowrap">{formatDate(row.transactionDate)}</td>
                <td>{row.partnerName ?? '-'}</td>
                <td className="mono text-[12px]">{row.statementNo ?? '-'}</td>
                <td className="tnum text-right font-medium">{formatCurrency(row.amount)}</td>
                <td>
                  <ConfirmationBadge status={row.confirmationStatus} />
                </td>
                <td className="tnum text-right">
                  {row.evidenceCount > 0 ? (
                    <Badge tone="accent">{row.evidenceCount}건</Badge>
                  ) : (
                    <span className="text-subtle">없음</span>
                  )}
                </td>
              </tr>
            ))
          ) : (
            <EmptyRow colSpan={6}>납품 기록이 없습니다.</EmptyRow>
          )}
        </Table>
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-semibold">등록된 해시 커밋먼트</h2>
        <Table
          head={
            <>
              <th>등록 시각</th>
              <th>문서 유형</th>
              <th>SHA-256</th>
              <th>암호화 블롭</th>
            </>
          }
        >
          {hashes.ok && hashes.data.rows.length > 0 ? (
            hashes.data.rows.map((row) => (
              <tr key={row.id}>
                <td className="tnum whitespace-nowrap text-muted">{formatDateTime(row.created_at)}</td>
                <td>
                  <Badge tone="accent">{HASH_DATA_TYPE_LABEL[row.data_type]}</Badge>
                </td>
                <td className="mono text-[12px] break-all text-muted">{row.hash_value}</td>
                <td className="mono text-[12px] break-all text-subtle">
                  {row.storage_path ?? '없음'}
                </td>
              </tr>
            ))
          ) : (
            <EmptyRow colSpan={4}>등록된 증빙이 없습니다.</EmptyRow>
          )}
        </Table>
      </section>
    </>
  );
}
