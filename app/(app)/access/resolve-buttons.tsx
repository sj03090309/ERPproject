'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { resolveDataAccess } from '@/app/actions/evidence';
import { Button, Select } from '@/components/ui';

const EXPIRY_OPTIONS = [
  { value: 24, label: '24시간' },
  { value: 72, label: '3일' },
  { value: 168, label: '7일' },
  { value: 720, label: '30일' },
];

export function ResolveAccessButtons({ accessRequestId }: { accessRequestId: string }) {
  const router = useRouter();
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function resolve(decision: 'approve' | 'reject') {
    startTransition(async () => {
      setError(null);
      const result = await resolveDataAccess({ accessRequestId, decision, expiresInHours });

      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      router.refresh();
    });
  }

  return (
    <div className="min-w-48 space-y-2 text-right">
      <Select
        aria-label="열람 허용 기간"
        value={expiresInHours}
        onChange={(event) => setExpiresInHours(Number(event.target.value))}
      >
        {EXPIRY_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label} 동안 허용
          </option>
        ))}
      </Select>

      <div className="flex justify-end gap-2">
        <Button size="sm" disabled={pending} onClick={() => resolve('approve')}>
          {pending ? '처리 중…' : '승인'}
        </Button>
        <Button variant="danger" size="sm" disabled={pending} onClick={() => resolve('reject')}>
          거부
        </Button>
      </div>

      {error ? <p className="text-[12px] text-danger">{error}</p> : null}
    </div>
  );
}
