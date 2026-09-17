import { listAuditLogs } from '@/app/actions/audit';
import {
  Alert,
  Badge,
  EmptyRow,
  PageHeader,
  Table,
  formatDateTime,
} from '@/components/ui';
import { AUDIT_ACTION_LABEL, AUDIT_ACTION_TONE } from './labels';

export default async function AuditPage() {
  const result = await listAuditLogs({ limit: 200 });

  return (
    <>
      <PageHeader
        title="감사 로그"
        description="추가만 가능한 기록입니다. 트리거와 권한 회수로 수정·삭제가 차단되어 있어, 분쟁 시 책임 소재를 가릴 수 있습니다."
      />

      {!result.ok ? (
        <Alert tone="danger">{result.error.message}</Alert>
      ) : (
        <>
          <p className="mb-3 text-[13px] text-muted">
            내가 행위자인 기록과 <b>내 데이터가 대상인 기록</b>이 함께 보입니다. 금융기관이 내
            데이터를 열람하면 그 기록도 여기 남습니다. 총 {result.data.total}건.
          </p>

          <Table
            head={
              <>
                <th>시각</th>
                <th>행위</th>
                <th>대상</th>
                <th>상세</th>
                <th>접속 정보</th>
              </>
            }
          >
            {result.data.rows.length > 0 ? (
              result.data.rows.map((log) => (
                <tr key={log.id}>
                  <td className="tnum whitespace-nowrap text-muted">
                    {formatDateTime(log.timestamp)}
                  </td>
                  <td>
                    <Badge tone={AUDIT_ACTION_TONE[log.action]}>
                      {AUDIT_ACTION_LABEL[log.action] ?? log.action}
                    </Badge>
                  </td>
                  <td className="mono text-[12px] text-subtle">
                    {log.target_resource}
                    {log.target_id ? (
                      <>
                        <br />
                        {log.target_id.slice(0, 13)}
                      </>
                    ) : null}
                  </td>
                  <td className="max-w-md">
                    <code className="mono block overflow-x-auto text-[12px] text-muted">
                      {JSON.stringify(log.metadata)}
                    </code>
                  </td>
                  <td className="mono text-[12px] text-subtle">
                    {String(log.ip_address ?? '-')}
                  </td>
                </tr>
              ))
            ) : (
              <EmptyRow colSpan={5}>아직 기록이 없습니다.</EmptyRow>
            )}
          </Table>
        </>
      )}
    </>
  );
}
