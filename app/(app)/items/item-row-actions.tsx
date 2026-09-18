'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { deleteItem, updateItem } from '@/app/actions/items';
import { Modal } from '@/components/modal';
import { Alert, Button, Field, Input, ITEM_TYPE_OPTIONS, Select } from '@/components/ui';
import type { ItemType } from '@/types/erp';

export interface ItemRowValues {
  id: string;
  itemCode: string;
  name: string;
  spec: string | null;
  unit: string;
  itemType: ItemType;
  safetyStock: number;
  /** 입출고 기록 수. 0 이 아니면 삭제할 수 없다. */
  transactionCount: number;
}

export function ItemRowActions({ item }: { item: ItemRowValues }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const form = new FormData(event.currentTarget);

    startTransition(async () => {
      const result = await updateItem({
        id: item.id,
        name: String(form.get('name') ?? ''),
        spec: String(form.get('spec') ?? ''),
        unit: String(form.get('unit') ?? ''),
        itemType: String(form.get('itemType') ?? '') as ItemType,
        safetyStock: Number(form.get('safetyStock') ?? 0),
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
      const result = await deleteItem({ id: item.id });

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
          disabled={item.transactionCount > 0}
          title={
            item.transactionCount > 0
              ? `입출고 기록 ${item.transactionCount}건이 있어 삭제할 수 없습니다`
              : undefined
          }
        >
          삭제
        </Button>
      </div>

      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title="품목 수정"
        description="품목코드는 원장이 참조하는 기준이라 변경할 수 없습니다."
      >
        <form className="space-y-4" onSubmit={save}>
          <Field label="품목코드">
            <Input value={item.itemCode} readOnly disabled className="mono" />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="품목명" required>
              <Input name="name" defaultValue={item.name} required />
            </Field>
            <Field label="단위" required>
              <Input name="unit" defaultValue={item.unit} required />
            </Field>
            <Field label="구분" required>
              <Select name="itemType" defaultValue={item.itemType}>
                {ITEM_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="안전재고">
              <Input name="safetyStock" type="number" step="0.0001" min="0" defaultValue={item.safetyStock} />
            </Field>
          </div>

          <Field label="규격">
            <Input name="spec" defaultValue={item.spec ?? ''} />
          </Field>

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

      <Modal open={confirming} onClose={() => setConfirming(false)} title="품목을 삭제할까요?">
        <p className="text-muted">
          <b>{item.itemCode}</b> · {item.name} 을(를) 삭제합니다. 입출고 기록이 없는 품목만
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
