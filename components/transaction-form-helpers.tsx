'use client';

import { useEffect, useRef, useState } from 'react';
import { shiftDay } from '@/lib/security/analytics';
import { formatRecordAmount, multiplyMoney } from '@/lib/security/workspace';

/** 비제어 입력칸에 값을 넣고 React·임시 저장이 알아차리도록 입력 이벤트를 보낸다. */
function setInputValue(input: HTMLInputElement, value: string) {
  // React 는 value 대입을 추적해 onChange 를 생략하므로, 원래 setter 로 넣고 input 이벤트를 보낸다.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function formOf(node: HTMLElement | null): HTMLFormElement | null {
  return node?.closest('form') ?? null;
}

/**
 * 수량 × 단가로 서버에 등록될 금액을 저장 전에 보여 준다(iOS 입출고 화면과 같은 계산).
 * 금액은 등록 후 정정 기록으로만 바꿀 수 있으므로, 저장 버튼을 누르기 전에 확인할 수 있어야 한다.
 */
export function AmountPreview() {
  const ref = useRef<HTMLParagraphElement>(null);
  const [text, setText] = useState('수량과 단가를 입력하면 금액을 계산합니다.');
  useEffect(() => {
    const form = formOf(ref.current);
    if (!form) return;
    const update = () => {
      const value = (name: string) => {
        const field = form.elements.namedItem(name);
        return field instanceof HTMLInputElement || field instanceof HTMLSelectElement ? field.value.trim() : '';
      };
      if (value('reasonCode') === 'cancellation') { setText('0원 (취소 기록)'); return; }
      const quantity = value('quantity');
      const price = value('unitPrice');
      if (!quantity || !price) { setText('수량과 단가를 입력하면 금액을 계산합니다.'); return; }
      try { setText(formatRecordAmount(multiplyMoney(quantity, price))); }
      catch { setText('수량과 단가는 숫자로, 소수점 4자리까지 입력해 주세요.'); }
    };
    // reset 은 값이 바뀌기 전에 발생하므로 다음 틱에 다시 읽는다.
    const reset = () => { setTimeout(update, 0); };
    update();
    form.addEventListener('input', update);
    form.addEventListener('change', update);
    form.addEventListener('reset', reset);
    return () => {
      form.removeEventListener('input', update);
      form.removeEventListener('change', update);
      form.removeEventListener('reset', reset);
    };
  }, []);
  return <div className="flex items-baseline justify-between gap-3 rounded-[10px] bg-background px-4 py-3">
    <span className="text-[14px] font-semibold text-muted">등록할 금액</span>
    <p ref={ref} className="tnum text-right text-[17px] font-bold">{text}</p>
  </div>;
}

/** 지급예정일을 거래일 기준 당일·30·60·90일로 바로 채운다(iOS 와 같은 단축 버튼). */
export function DueDateShortcuts({ disabled = false }: { disabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  function apply(days: number) {
    const form = formOf(ref.current);
    const date = form?.elements.namedItem('date');
    const due = form?.elements.namedItem('dueDate');
    if (!(date instanceof HTMLInputElement) || !(due instanceof HTMLInputElement) || !date.value) return;
    setInputValue(due, shiftDay(date.value, days));
  }
  return <div ref={ref} className="-mt-1 flex flex-wrap items-center gap-1.5" role="group" aria-label="지급예정일 빠른 입력">
    <span className="mr-0.5 text-[13px] text-muted" aria-hidden="true">거래일부터</span>
    {[0, 30, 60, 90].map(days => (
      <button key={days} type="button" disabled={disabled} onClick={() => apply(days)}
        aria-label={days === 0 ? '지급예정일을 거래일 당일로' : `지급예정일을 거래일 ${days}일 후로`}
        className="min-h-10 rounded-[10px] border border-line-strong bg-surface px-3 text-[14px] font-semibold hover:border-accent/40 hover:bg-accent-soft hover:text-accent disabled:text-subtle">
        {days === 0 ? '당일' : `${days}일`}
      </button>
    ))}
  </div>;
}
