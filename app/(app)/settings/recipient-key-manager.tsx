'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { registerPublicKey } from '@/app/actions/keys';
import { CryptoError, generateRecipientKeyPair } from '@/lib/crypto';
import { Alert, Button, Card, formatDateTime } from '@/components/ui';

/**
 * 수신용 키쌍 관리 (금융기관).
 * 키쌍은 브라우저에서 생성되고, 공개키만 서버로 보낸다.
 * 비밀키는 즉시 파일로 내려받아 기업이 보관하며, 화면을 벗어나면 사라진다.
 */
export function RecipientKeyManager({
  publicKeyRegisteredAt,
  canRegister,
}: {
  publicKeyRegisteredAt: string | null;
  canRegister: boolean;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger' | 'warn'; text: string } | null>(
    null,
  );
  const [privateKeyUrl, setPrivateKeyUrl] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => () => {
    if (privateKeyUrl) URL.revokeObjectURL(privateKeyUrl);
  }, [privateKeyUrl]);

  function generate() {
    setNotice(null);

    startTransition(async () => {
      try {
        const pair = await generateRecipientKeyPair();

        // 비밀키를 먼저 내려받을 수 있게 준비한다 (등록 후 복구 불가)
        if (privateKeyUrl) URL.revokeObjectURL(privateKeyUrl);
        const url = URL.createObjectURL(
          new Blob([JSON.stringify(pair.privateKeyJwk, null, 2)], { type: 'application/json' }),
        );
        setPrivateKeyUrl(url);

        const result = await registerPublicKey({
          publicKeyJwk: pair.publicKeyJwk as Record<string, unknown>,
        });
        if (!result.ok) {
          setNotice({ tone: 'danger', text: result.error.message });
          return;
        }

        setNotice({
          tone: 'warn',
          text: '공개키를 등록했습니다. 아래에서 비밀키 파일을 지금 내려받아 안전한 곳에 보관하세요. 이 화면을 벗어나면 다시 받을 수 없습니다.',
        });
        router.refresh();
      } catch (cause) {
        setNotice({
          tone: 'danger',
          text: cause instanceof CryptoError ? cause.message : '키쌍 생성에 실패했습니다.',
        });
      }
    });
  }

  return (
    <Card
      title="봉인 전달 수신용 키"
      description="협력사는 이 공개키로 증빙을 봉인합니다. 플랫폼은 봉인을 열 수 없습니다."
    >
      <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-[13px]">
        <dt className="text-subtle">공개키 상태</dt>
        <dd>
          {publicKeyRegisteredAt ? (
            <span className="text-ok">등록됨 · {formatDateTime(publicKeyRegisteredAt)}</span>
          ) : (
            <span className="text-warn">미등록</span>
          )}
        </dd>
        <dt className="text-subtle">알고리즘</dt>
        <dd className="mono">RSA-OAEP 3072 / SHA-256 + AES-256-GCM</dd>
      </dl>

      {notice ? (
        <div className="mt-3">
          <Alert tone={notice.tone}>{notice.text}</Alert>
        </div>
      ) : null}

      {privateKeyUrl ? (
        <a
          href={privateKeyUrl}
          download="erp-recipient-private-key.json"
          className="mt-3 inline-block rounded-md bg-accent px-3.5 py-1.5 text-[14px] font-medium text-white hover:bg-accent-hover"
        >
          비밀키 파일 내려받기
        </a>
      ) : null}

      <div className="mt-4 border-t border-line pt-3">
        {canRegister ? (
          <>
            <Button variant={publicKeyRegisteredAt ? 'secondary' : 'primary'} disabled={pending} onClick={generate}>
              {pending
                ? '생성 중…'
                : publicKeyRegisteredAt
                  ? '키쌍 새로 만들기 (교체)'
                  : '키쌍 생성하고 공개키 등록'}
            </Button>
            {publicKeyRegisteredAt ? (
              <p className="mt-2 text-[12px] text-muted">
                교체하면 이후 봉인은 새 키로 이뤄집니다. <b>이미 받은 문서는 이전 비밀키로만</b> 열
                수 있으므로 기존 파일도 계속 보관해야 합니다.
              </p>
            ) : null}
          </>
        ) : (
          <Alert tone="info">공개키 등록은 관리자만 할 수 있습니다.</Alert>
        )}
      </div>
    </Card>
  );
}
