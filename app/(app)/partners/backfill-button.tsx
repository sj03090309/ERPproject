'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { requestDeliveryConfirmations } from '@/app/actions/partners';
import { Button } from '@/components/ui';

/**
 * 미가입이었던 거래처가 연결된 뒤, 확인 요청이 없는 과거 납품을 일괄로 올린다.
 * 중복 실행해도 이미 요청이 있는 건은 건너뛴다.
 */
export function BackfillConfirmationsButton({
  partnerId,
  count,
}: {
  partnerId: string;
  count: number;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="text-right">
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            setMessage(null);
            const result = await requestDeliveryConfirmations({ partnerId });
            if (!result.ok) {
              setError(result.error.message);
              return;
            }
            setMessage(`${result.data}건 확인 요청`);
            router.refresh();
          })
        }
      >
        {pending ? '요청 중…' : `과거 납품 ${count}건 확인 요청`}
      </Button>
      {message ? <p className="mt-1 text-[12px] text-ok">{message}</p> : null}
      {error ? <p className="mt-1 text-[12px] text-danger">{error}</p> : null}
    </div>
  );
}
