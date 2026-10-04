'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { loadDraft, removeDraft, saveDraft, type FormDraft } from '@/lib/local/drafts';
import { useUnsavedChanges } from './use-unsaved-changes';
import { Button } from './ui';

const controls = (form: HTMLFormElement) => Array.from(form.elements).filter((node): node is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement => node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement);
function fieldsOf(form: HTMLFormElement) {
  const fields: Record<string, string[]> = {};
  for (const control of controls(form)) {
    if (!control.name || control.disabled || ['password', 'file', 'hidden'].includes(control.type) || control.autocomplete === 'one-time-code') continue;
    fields[control.name] ??= [];
    if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type) && !control.checked) continue;
    fields[control.name].push(control.value);
  }
  return fields;
}

export function DraftForm({ scope, encryptionKey, onSubmit, children, onValuesChange, onDirtyChange, initialDirty = false, busy = false }: { scope: string; encryptionKey: CryptoKey; onSubmit: (event: FormEvent<HTMLFormElement>) => void; children: ReactNode; onValuesChange?: () => void; onDirtyChange?: (dirty: boolean) => void; initialDirty?: boolean; busy?: boolean }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [available, setAvailable] = useState<FormDraft | null>(null);
  const [dirty, setDirty] = useState(initialDirty);
  const [status, setStatus] = useState('');
  const baseline = useRef('');
  const current = useRef<Record<string, string[]> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revision = useRef(0);
  const mounted = useRef(false);
  useUnsavedChanges(dirty);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  function save() {
    const fields = current.current;
    if (!fields) return;
    current.current = null;
    const version = ++revision.current;
    void saveDraft(scope, encryptionKey, { fields, savedAt: new Date().toISOString() })
      .then(() => { if (mounted.current && version === revision.current) setStatus('작성 중인 내용을 이 기기에 암호화해 임시 저장했습니다.'); })
      .catch(() => { if (mounted.current && version === revision.current) setStatus('임시 저장에 실패했습니다. 화면을 닫기 전에 등록해 주세요.'); });
  }
  useEffect(() => {
    mounted.current = true;
    baseline.current = JSON.stringify(fieldsOf(formRef.current!));
    if (initialDirty) { current.current = fieldsOf(formRef.current!); save(); }
    else {
      const version = revision.current;
      void loadDraft(scope, encryptionKey).then(draft => { if (mounted.current && version === revision.current) setAvailable(draft && Object.keys(draft.fields).length ? draft : null); }).catch(() => { if (mounted.current && version === revision.current) setStatus('이전 임시 내용을 읽지 못했습니다. 새로 입력한 내용부터 임시 저장합니다.'); });
    }
    const form = formRef.current!;
    const reset = () => {
      if (timer.current) clearTimeout(timer.current);
      current.current = null; setDirty(false); setAvailable(null);
      revision.current++;
      void removeDraft(scope).catch(() => { if (mounted.current) setStatus('이전 임시 내용을 지우지 못했습니다. 다시 작성할 때 중복 등록에 유의해 주세요.'); });
      setStatus('');
    };
    const hide = () => { if (document.visibilityState === 'hidden') save(); };
    form.addEventListener('reset', reset);
    document.addEventListener('visibilitychange', hide);
    return () => { mounted.current = false; if (timer.current) clearTimeout(timer.current); save(); form.removeEventListener('reset', reset); document.removeEventListener('visibilitychange', hide); };
    // scope and key are fixed for this keyed, unlocked form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, encryptionKey]);
  function changed() {
    const form = formRef.current!;
    const fields = fieldsOf(form);
    const changedFields = JSON.stringify(fields) !== baseline.current;
    const hasFiles = controls(form).some(node => node instanceof HTMLInputElement && node.type === 'file' && !!node.files?.length);
    setDirty(changedFields || hasFiles);
    revision.current++;
    onValuesChange?.();
    if (timer.current) clearTimeout(timer.current);
    if (!Object.keys(fields).length) { current.current = null; setStatus(hasFiles ? '파일을 선택했습니다. 화면을 닫기 전에 등록해 주세요.' : ''); return; }
    current.current = fields;
    setStatus(' 임시 저장 중…');
    timer.current = setTimeout(save, 500);
  }
  function restore() {
    if (!available || !formRef.current) return;
    if (dirty && !window.confirm('현재 입력한 내용을 이전 임시 내용으로 바꿀까요?')) return;
    for (const control of controls(formRef.current)) {
      const values = available.fields[control.name];
      if (!values || ['password', 'file', 'hidden'].includes(control.type) || control.autocomplete === 'one-time-code' || control.name === 'copyReviewed') continue;
      if (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type)) control.checked = values.includes(control.value);
      else control.value = values[0] ?? '';
    }
    setAvailable(null); changed();
    // 값만 바꾼 것이라 입력 이벤트가 없다. 금액 미리보기처럼 폼을 듣는 요소가 다시 읽도록 알린다.
    formRef.current.dispatchEvent(new Event('input'));
  }
  return <form ref={formRef} data-draft-form="true" method="dialog" onInputCapture={event => { const target = event.target; if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) target.setCustomValidity(''); }} onSubmit={onSubmit} onChange={changed} className="space-y-3">
    {available ? <div className="rounded-xl border border-accent/20 bg-accent-soft p-3 text-[14px]"><p>이전에 작성하던 내용이 있습니다.</p><div className="mt-2 flex gap-2"><Button type="button" size="sm" onClick={restore}>이어서 작성</Button><Button type="button" size="sm" variant="secondary" onClick={() => { void removeDraft(scope).then(() => setAvailable(null)).catch(() => setStatus('임시 내용을 삭제하지 못했습니다.')); }}>임시 내용 삭제</Button></div></div> : null}
    <fieldset disabled={busy} className="min-w-0 space-y-3">{children}</fieldset>
    <Button type="reset" disabled={busy} size="sm" variant="ghost" onClick={event => { if (dirty && !window.confirm('입력한 내용과 임시 저장을 초기화할까요?')) event.preventDefault(); }}>입력 초기화</Button>
    {/* 안내는 미리 띄우지 않고, 입력을 시작해 임시 저장이 일어날 때 알린다. */}
    <p role="status" className="text-[13px] leading-5 text-muted">{status ? `${status.trim()} 파일은 다시 선택해야 합니다.` : null}</p>
  </form>;
}
