'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { requestPartnerVerification, respondPartnerVerification } from '@/app/actions/partners';
import { Button } from '@/components/ui';

export function RequestVerificationButton({
  partnerId,
  pending,
}: {
  partnerId: string;
  pending: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [inFlight, startTransition] = useTransition();

  if (pending) {
    return <span className="text-[12px] text-muted">상대 기업 응답 대기</span>;
  }

  return (
    <div className="text-right">
      <Button
        variant="secondary"
        size="sm"
        disabled={inFlight}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await requestPartnerVerification({ partnerId });
            if (!result.ok) {
              setError(result.error.message);
              return;
            }
            router.refresh();
          })
        }
      >
        {inFlight ? '요청 중…' : '거래관계 확인 요청'}
      </Button>
      {error ? <p className="mt-1 text-[12px] text-danger">{error}</p> : null}
    </div>
  );
}

export function RespondVerificationButtons({ partnerId }: { partnerId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [inFlight, startTransition] = useTransition();

  function respond(decision: 'confirm' | 'reject') {
    startTransition(async () => {
      setError(null);
      const result = await respondPartnerVerification({ partnerId, decision });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="text-right">
      <div className="flex gap-2">
        <Button size="sm" disabled={inFlight} onClick={() => respond('confirm')}>
          거래관계 확인
        </Button>
        <Button variant="danger" size="sm" disabled={inFlight} onClick={() => respond('reject')}>
          거부
        </Button>
      </div>
      {error ? <p className="mt-1 text-[12px] text-danger">{error}</p> : null}
    </div>
  );
}
