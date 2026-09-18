'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { createItem } from '@/app/actions/items';
import { Alert, Button, Card, Field, Input, ITEM_TYPE_OPTIONS, Select } from '@/components/ui';
import type { ItemType } from '@/types/erp';

export function ItemCreateForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});

    const formElement = event.currentTarget;
    const form = new FormData(formElement);

    startTransition(async () => {
      const result = await createItem({
        itemCode: String(form.get('itemCode') ?? ''),
        name: String(form.get('name') ?? ''),
        spec: String(form.get('spec') ?? ''),
        unit: String(form.get('unit') ?? 'EA'),
        itemType: String(form.get('itemType') ?? 'finished_goods') as ItemType,
        safetyStock: Number(form.get('safetyStock') ?? 0),
      });

      if (!result.ok) {
        setError(result.error.message);
        setFieldErrors(result.error.fieldErrors ?? {});
        return;
      }

      formElement.reset();
      router.refresh();
    });
  }

  return (
    <Card title="품목 등록" description="품목코드는 자사 내에서 중복될 수 없습니다.">
      <form className="space-y-3" onSubmit={submit}>
        <Field label="품목코드" error={fieldErrors.itemCode?.[0]} required>
          <Input name="itemCode" required placeholder="A-001" />
        </Field>

        <Field label="품목명" error={fieldErrors.name?.[0]} required>
          <Input name="name" required placeholder="정밀가공 브라켓" />
        </Field>

        <Field label="규격">
          <Input name="spec" placeholder="SUS304 · t2.0" />
        </Field>

        <div className="grid grid-cols-3 gap-3">
          <Field label="구분" required>
            <Select name="itemType" defaultValue="finished_goods">
              {ITEM_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="단위">
            <Input name="unit" defaultValue="EA" />
          </Field>

          <Field label="안전재고">
            <Input name="safetyStock" type="number" min={0} step="0.0001" defaultValue={0} />
          </Field>
        </div>

        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? '처리 중…' : '품목 등록'}
        </Button>
      </form>
    </Card>
  );
}
