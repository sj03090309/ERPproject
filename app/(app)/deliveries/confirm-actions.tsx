'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { confirmDelivery } from '@/app/actions/deliveries';
import { Button, Input } from '@/components/ui';

export function ConfirmDeliveryActions({ confirmationId }: { confirmationId: string }) {
  const router = useRouter();
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function resolve(decision: 'confirm' | 'dispute') {
    startTransition(async () => {
      setError(null);
      const result = await confirmDelivery({
        confirmationId,
        decision,
        disputeReason: decision === 'dispute' ? reason : undefined,
      });

      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      setDisputing(false);
      setReason('');
      router.refresh();
    });
  }

  if (disputing) {
    return (
      <div className="min-w-56 space-y-2">
        <Input
          autoFocus
          value={reason}
          placeholder="이의제기 사유 (필수)"
          onChange={(event) => setReason(event.target.value)}
        />
        <div className="flex gap-2">
          <Button
            variant="danger"
            size="sm"
            disabled={pending || reason.trim().length === 0}
            onClick={() => resolve('dispute')}
          >
            이의제기 확정
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setDisputing(false)}>
            취소
          </Button>
        </div>
        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="text-right">
      <div className="flex justify-end gap-2">
        <Button size="sm" disabled={pending} onClick={() => resolve('confirm')}>
          {pending ? '처리 중…' : '납품 확인'}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setDisputing(true)}>
          이의제기
        </Button>
      </div>
      {error ? <p className="mt-1 text-[12px] text-danger">{error}</p> : null}
    </div>
  );
}
