'use client';

import { cloneElement, isValidElement, useId, useState, type ReactNode, type HTMLAttributes } from 'react';

export function Field({ label, hint, error, required, children }: { label: string; hint?: string; error?: string; required?: boolean; children: ReactNode }) {
  const generatedId = useId();
  const child = isValidElement<HTMLAttributes<HTMLElement>>(children) ? children : null;
  const id = child?.props.id ?? generatedId;
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;
  // 안내는 칸을 처음 누를 때 나타나 그대로 남는다. 칸을 벗어날 때 사라지면 아래 버튼이 밀려 누르기가 빗나간다.
  const [touched, setTouched] = useState(false);
  // 안내는 한 번 보이면 남긴다. 사파리의 날짜 칸처럼 focus 없이 값만 바뀌어도 남아야 아래가 당겨지지 않는다.
  const keepHint = () => { if (hint && !touched) setTouched(true); };
  return <div className="ui-field block" data-field-error={error ? 'true' : undefined} data-touched={touched || undefined} onFocusCapture={keepHint} onInputCapture={keepHint}>
    <label htmlFor={id} className="mb-2 block text-[15px] font-semibold"><span id={labelId}>{label}</span>{required ? <span className="ml-0.5 text-danger" aria-hidden="true">*</span> : null}</label>
    {child ? cloneElement(child, { id, 'aria-labelledby': child.props['aria-labelledby'] ?? labelId, 'aria-invalid': error ? true : child.props['aria-invalid'], 'aria-describedby': [child.props['aria-describedby'], error || hint ? descriptionId : null].filter(Boolean).join(' ') || undefined }) : children}
    {error ? <span id={descriptionId} className="field-message mt-1.5 block text-[14px] text-danger">{error}</span> : hint ? <span id={descriptionId} className="field-hint mt-1.5 block text-[14px] leading-6 text-muted">{hint}</span> : null}
  </div>;
}
