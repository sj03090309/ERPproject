'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { inviteUser, revokeInvitation } from '@/app/actions/members';
import { Alert, Badge, Button, Card, Field, Input, Select, formatDateTime } from '@/components/ui';
import type { User, UserInvitation, UserRole } from '@/types/erp';

function invitationState(invitation: UserInvitation): { label: string; tone: 'ok' | 'warn' | 'neutral' | 'danger' } {
  if (invitation.accepted_at) return { label: '합류 완료', tone: 'ok' };
  if (invitation.revoked_at) return { label: '취소됨', tone: 'neutral' };
  if (new Date(invitation.expires_at) <= new Date()) return { label: '만료', tone: 'neutral' };
  return { label: '대기 중', tone: 'warn' };
}

export function MemberManager({
  members,
  invitations,
  isAdmin,
}: {
  members: User[];
  invitations: UserInvitation[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);

    const formElement = event.currentTarget;
    const form = new FormData(formElement);

    startTransition(async () => {
      const result = await inviteUser({
        email: String(form.get('email') ?? ''),
        role: String(form.get('role') ?? 'staff') as UserRole,
      });

      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.error.message });
        return;
      }

      setNotice({
        tone: 'ok',
        text: `${result.data.email} 을(를) 초대했습니다. 그 이메일로 직접 가입하면 합류할 수 있습니다.`,
      });
      formElement.reset();
      router.refresh();
    });
  }

  function revoke(invitationId: string) {
    startTransition(async () => {
      setNotice(null);
      const result = await revokeInvitation({ invitationId });
      if (!result.ok) {
        setNotice({ tone: 'danger', text: result.error.message });
        return;
      }
      router.refresh();
    });
  }

  return (
    <Card
      title="직원"
      description="초대 자체는 권한을 주지 않습니다. 초대받은 이메일로 직접 가입해 이메일이 일치할 때만 합류가 성립합니다."
    >
      <ul className="divide-y divide-line">
        {members.map((member) => (
          <li key={member.id} className="flex items-center justify-between gap-3 py-2 first:pt-0">
            <div>
              <p className="font-medium">{member.name}</p>
              <p className="text-[12px] text-muted">{member.email}</p>
            </div>
            <Badge tone={member.role === 'admin' ? 'accent' : 'neutral'}>
              {member.role === 'admin' ? '관리자' : '담당자'}
            </Badge>
          </li>
        ))}
      </ul>

      {invitations.length > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="mb-2 text-[13px] font-medium">초대 이력</p>
          <ul className="divide-y divide-line">
            {invitations.map((invitation) => {
              const state = invitationState(invitation);
              const canRevoke =
                isAdmin && !invitation.accepted_at && !invitation.revoked_at;

              return (
                <li key={invitation.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="text-[13px]">{invitation.email}</p>
                    <p className="text-[12px] text-muted">
                      {invitation.role === 'admin' ? '관리자' : '담당자'} · 만료{' '}
                      {formatDateTime(invitation.expires_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={state.tone}>{state.label}</Badge>
                    {canRevoke ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={pending}
                        onClick={() => revoke(invitation.id)}
                      >
                        취소
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {isAdmin ? (
        <form className="mt-4 space-y-3 border-t border-line pt-3" onSubmit={submit}>
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field label="초대할 이메일" required>
              <Input name="email" type="email" required placeholder="staff@company.co.kr" />
            </Field>
            <Field label="권한">
              <Select name="role" defaultValue="staff">
                <option value="staff">담당자</option>
                <option value="admin">관리자</option>
              </Select>
            </Field>
          </div>

          {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

          <Button type="submit" disabled={pending}>
            {pending ? '처리 중…' : '초대 만들기'}
          </Button>
        </form>
      ) : (
        <div className="mt-4 border-t border-line pt-3">
          <Alert tone="info">직원 초대는 관리자만 할 수 있습니다.</Alert>
        </div>
      )}
    </Card>
  );
}
