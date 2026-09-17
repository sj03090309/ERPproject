import { getEvidenceInbox } from '@/app/actions/evidence';
import { getCompanyKeyStatus } from '@/app/actions/keys';
import { Alert, PageHeader } from '@/components/ui';
import { InboxClient } from './inbox-client';

export default async function InboxPage() {
  const [inbox, keyStatus] = await Promise.all([getEvidenceInbox(), getCompanyKeyStatus()]);

  if (!inbox.ok) {
    return (
      <>
        <PageHeader title="수신함" />
        <Alert tone="danger">{inbox.error.message}</Alert>
      </>
    );
  }

  const hasPublicKey = keyStatus.ok && keyStatus.data.publicKeyJwk !== null;

  return (
    <>
      <PageHeader
        title="수신함"
        description="협력사가 자사 공개키로 봉인해 보낸 증빙입니다. 비밀키로 봉인을 열고, 플랫폼이 보관한 커밋먼트와 직접 대조합니다."
      />

      {!hasPublicKey ? (
        <div className="mb-6">
          <Alert tone="warn" title="수신용 공개키가 등록되지 않았습니다">
            공개키를 등록해야 협력사가 자사에게 증빙을 봉인해 보낼 수 있습니다. 설정 화면에서
            키쌍을 생성해 주세요.
          </Alert>
        </div>
      ) : null}

      <InboxClient rows={inbox.data} />
    </>
  );
}
