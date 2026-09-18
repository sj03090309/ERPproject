'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deletePartner, updatePartner } from '@/app/actions/partners';
import { Modal } from '@/components/modal';
import {
  Alert,
  Button,
  Field,
  Input,
  PARTNER_TYPE_OPTIONS,
  PAYMENT_METHOD_OPTIONS,
  Select,
} from '@/components/ui';
import type { PartnerType, PaymentMethod } from '@/types/erp';

export interface PartnerRowValues {
  id: string;
  name: string;
  partnerType: PartnerType;
  businessRegistrationNumber: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  paymentMethod: PaymentMethod;
  paymentTermDays: number;
  /** 플랫폼 가입 기업과 연결되어 있는가 */
  linked: boolean;
  /** 거래 기록 수. 0 이 아니면 삭제할 수 없다. */
  transactionCount: number;
}

export function PartnerRowActions({ partner }: { partner: PartnerRowValues }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const form = new FormData(event.currentTarget);
    const brn = String(form.get('businessRegistrationNumber') ?? '').trim();

    startTransition(async () => {
      const result = await updatePartner({
        id: partner.id,
        name: String(form.get('name') ?? ''),
        partnerType: String(form.get('partnerType') ?? '') as PartnerType,
        // 연결된 거래처의 사업자등록번호는 연결의 근거라 바꾸지 않는다
        businessRegistrationNumber: partner.linked ? undefined : brn || null,
        contactName: String(form.get('contactName') ?? ''),
        contactPhone: String(form.get('contactPhone') ?? ''),
        contactEmail: String(form.get('contactEmail') ?? ''),
        paymentMethod: String(form.get('paymentMethod') ?? '') as PaymentMethod,
        paymentTermDays: Number(form.get('paymentTermDays') ?? 60),
      });

      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      setEditing(false);
      router.refresh();
    });
  }

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await deletePartner({ partnerId: partner.id });

      if (!result.ok) {
        setError(result.error.message);
        return;
      }

      setConfirming(false);
      router.refresh();
    });
  }

  return (
    <>
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          수정
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(true)}
          disabled={partner.transactionCount > 0}
          title={
            partner.transactionCount > 0
              ? `거래 기록 ${partner.transactionCount}건이 있어 삭제할 수 없습니다`
              : undefined
          }
        >
          삭제
        </Button>
      </div>

      <Modal open={editing} onClose={() => setEditing(false)} title="거래처 수정">
        <form className="space-y-4" onSubmit={save}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="거래처명" required>
              <Input name="name" defaultValue={partner.name} required />
            </Field>
            <Field label="구분" required>
              <Select name="partnerType" defaultValue={partner.partnerType}>
                {PARTNER_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field
              label="사업자등록번호"
              hint={partner.linked ? '가입 기업과 연결되어 있어 변경할 수 없습니다' : undefined}
            >
              <Input
                name="businessRegistrationNumber"
                defaultValue={partner.businessRegistrationNumber ?? ''}
                readOnly={partner.linked}
                disabled={partner.linked}
                inputMode="numeric"
                placeholder="000-00-00000"
              />
            </Field>
            <Field label="결제방법" required>
              <Select name="paymentMethod" defaultValue={partner.paymentMethod}>
                {PAYMENT_METHOD_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="결제기일(일)" required>
              <Input
                name="paymentTermDays"
                type="number"
                min="0"
                max="365"
                defaultValue={partner.paymentTermDays}
                required
              />
            </Field>
            <Field label="담당자명">
              <Input name="contactName" defaultValue={partner.contactName ?? ''} />
            </Field>

            <Field label="담당자 연락처">
              <Input name="contactPhone" defaultValue={partner.contactPhone ?? ''} />
            </Field>
            <Field label="담당자 이메일">
              <Input name="contactEmail" type="email" defaultValue={partner.contactEmail ?? ''} />
            </Field>
          </div>

          {error ? <Alert tone="danger">{error}</Alert> : null}

          <div className="flex gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? '저장 중…' : '저장'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              취소
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={confirming} onClose={() => setConfirming(false)} title="거래처를 삭제할까요?">
        <p className="text-muted">
          <b>{partner.name}</b> 을(를) 거래처 목록에서 지웁니다. 거래 기록이 없는 거래처만
          지울 수 있으며, 되돌릴 수 없습니다.
        </p>

        {error ? (
          <div className="mt-3">
            <Alert tone="danger">{error}</Alert>
          </div>
        ) : null}

        <div className="mt-4 flex gap-2">
          <Button variant="danger" onClick={remove} disabled={pending}>
            {pending ? '삭제 중…' : '삭제'}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            취소
          </Button>
        </div>
      </Modal>
    </>
  );
}
