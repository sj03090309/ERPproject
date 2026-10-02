'use client';

import { useEffect, useRef, useState, type InputHTMLAttributes, type DragEvent } from 'react';
import { Input } from './ui';

export function FilePicker({ onChange, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [names, setNames] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { const form = input.current?.form; const reset = () => { setNames([]); setError(''); }; form?.addEventListener('reset', reset); return () => form?.removeEventListener('reset', reset); }, []);
  function drop(event: DragEvent) {
    event.preventDefault(); setDragging(false);
    if (props.disabled || !input.current) return;
    const files = Array.from(event.dataTransfer.files);
    if (!props.multiple && files.length > 1) { setError('한 번에 파일 하나를 선택해 주세요.'); return; }
    if (!files.length) return;
    try {
      const transfer = new DataTransfer(); files.forEach(file => transfer.items.add(file));
      input.current.files = transfer.files;
      input.current.dispatchEvent(new Event('change', { bubbles: true }));
    } catch { setError('아래 파일 선택 버튼을 이용해 주세요.'); }
  }
  return <div onDragOver={event => { if (!props.disabled) { event.preventDefault(); setDragging(true); } }} onDragLeave={() => setDragging(false)} onDrop={drop}
    className={`rounded-xl border border-dashed p-3 ${dragging ? 'border-accent bg-accent-soft' : 'border-line-strong bg-background'}`}>
    <p className="mb-2 text-[13px] text-muted">파일을 여기에 끌어놓거나 선택하세요.</p>
    <Input {...props} ref={input} type="file" onChange={event => { setError(''); setNames(Array.from(event.target.files ?? []).map(file => file.name)); onChange?.(event); }} />
    {names.length ? <p className="mt-2 break-all text-[13px] text-muted" role="status">{names.length}개 선택: {names.join(', ')}</p> : null}
    {error ? <p className="mt-2 text-[13px] text-danger" role="alert">{error}</p> : null}
  </div>;
}
