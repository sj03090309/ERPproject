'use client';

import { cloneElement, isValidElement, useId, type ReactNode, type HTMLAttributes } from 'react';

export function Field({ label, hint, error, required, children }: { label: string; hint?: string; error?: string; required?: boolean; children: ReactNode }) {
  const generatedId = useId();
  const child = isValidElement<HTMLAttributes<HTMLElement>>(children) ? children : null;
  const id = child?.props.id ?? generatedId;
  const labelId = `${id}-label`;
  const descriptionId = `${id}-description`;
  return <div className="block" data-field-error={error ? 'true' : undefined}>
    <label htmlFor={id} className="mb-2 block text-[15px] font-semibold"><span id={labelId}>{label}</span>{required ? <span className="ml-0.5 text-danger" aria-hidden="true">*</span> : null}</label>
    {child ? cloneElement(child, { id, 'aria-labelledby': child.props['aria-labelledby'] ?? labelId, 'aria-invalid': error ? true : child.props['aria-invalid'], 'aria-describedby': [child.props['aria-describedby'], error || hint ? descriptionId : null].filter(Boolean).join(' ') || undefined }) : children}
    {error ? <span id={descriptionId} className="field-message mt-1.5 block text-[14px] text-danger">{error}</span> : hint ? <span id={descriptionId} className="mt-1.5 block text-[14px] leading-6 text-muted">{hint}</span> : null}
  </div>;
}
