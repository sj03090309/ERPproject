'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { acceptInvitation, type MyInvitation } from '@/app/actions/members';
import {
  Alert,
  Badge,
  Button,
  COMPANY_TYPE_LABEL,
  Card,
  Field,
  Input,
  formatDateTime,
} from '@/components/ui';

export function InvitationAccept({ invitations }: { invitations: MyInvitation[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState(invitations[0]?.invitation_id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const form = new FormData(event.currentTarget);

    startTransition(async () => {
      const result = await acceptInvitation({
        invitationId: selected,
        userName: String(form.get('userName') ?? ''),
      });

      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      router.replace('/dashboard');
      router.refresh();
    });
  }

  return (
    <Card title="초대받은 기업에 합류">
      {/* 합류하면 데이터 접근이 생기므로 이 문장은 접지 않고 바로 보여 준다. */}
      <p className="mb-4 text-[15px] leading-6">관리자가 이 이메일로 초대를 보냈습니다. 합류하면 그 기업의 데이터에 접근하게 됩니다.</p>
      <form className="space-y-3" onSubmit={submit}>
        <ul className="space-y-2">
          {invitations.map((invitation) => (
            <li key={invitation.invitation_id}>
              <label
                className={
                  selected === invitation.invitation_id
                    ? 'flex cursor-pointer items-start gap-2.5 rounded-md border border-accent bg-accent-soft px-3 py-2'
                    : 'flex cursor-pointer items-start gap-2.5 rounded-md border border-line px-3 py-2 hover:bg-background'
                }
              >
                <input
                  type="radio"
                  name="invitation"
                  className="mt-1"
                  checked={selected === invitation.invitation_id}
                  onChange={() => setSelected(invitation.invitation_id)}
                />
                <span className="flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <b>{invitation.company_name}</b>
                    <Badge>{COMPANY_TYPE_LABEL[invitation.company_type]}</Badge>
                    <Badge tone={invitation.role === 'admin' ? 'accent' : 'neutral'}>
                      {invitation.role === 'admin' ? '관리자' : '담당자'}
                    </Badge>
                  </span>
                  <span className="mt-0.5 block text-[13px] text-muted">
                    만료 {formatDateTime(invitation.expires_at)}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>

        <Field label="담당자명" hint="기업 내에서 표시될 이름" required>
          <Input name="userName" required />
        </Field>

        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" disabled={pending || !selected}>
          {pending ? '합류 중…' : '합류하기'}
        </Button>
      </form>
    </Card>
  );
}
