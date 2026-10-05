'use client';

import type { FormEvent } from 'react';
import { Alert, Button, Choice, Field, Input } from '@/components/ui';

export type RestoreMode = 'open' | 'file' | 'folder';
export type LocalPresence = 'checking' | 'present' | 'missing' | 'error';

function LockIcon() {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className="vault-gate-icon">
    <rect x="9" y="21" width="30" height="21" rx="6" fill="currentColor" opacity=".16" />
    <rect x="9" y="21" width="30" height="21" rx="6" stroke="currentColor" strokeWidth="2.5" />
    <path d="M16 21v-5a8 8 0 0 1 16 0v5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="24" cy="31.5" r="3" fill="currentColor" />
  </svg>;
}

/**
 * 장부 잠금 화면. 할 일은 비밀번호 하나 입력하기뿐이다.
 * 다른 기기의 자료 가져오기는 아래 링크를 눌렀을 때만 나온다.
 */
export function VaultGate({ presence, mode, onModeChange, onFiles, acknowledge, onAcknowledge, pending, notice, onSubmit }: {
  presence: LocalPresence; mode: RestoreMode; onModeChange: (mode: RestoreMode) => void;
  onFiles: (files: File[]) => void; acknowledge: boolean; onAcknowledge: (value: boolean) => void;
  pending: boolean; notice: string; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const present = presence === 'present';
  const restoring = mode !== 'open';
  // 새로 만들 때만 두 번 받는다. 오타가 난 비밀번호로 만들면 그 장부는 아무도 다시 열 수 없다.
  const creating = presence === 'missing' && !restoring;
  const title = restoring ? '다른 기기에서 쓰던 장부 가져오기' : present ? '장부 비밀번호를 입력해 주세요' : '장부 비밀번호를 만들어 주세요';
  const lead = restoring
    ? '백업할 때 쓴 장부 비밀번호가 필요해요.'
    : present
      ? '장부를 만들 때 정한 비밀번호예요.'
      : '거래 내용은 이 기기에만 잠가서 저장해요. 비밀번호를 잊으면 아무도 열 수 없으니 꼭 기억해 주세요.';
  const button = pending ? '확인하는 중…' : restoring ? '백업 확인하고 가져오기' : present ? '장부 열기' : '장부 만들기';
  return <section className="box vault-gate" aria-labelledby="vault-gate-title">
    <LockIcon />
    <h2 id="vault-gate-title" className="page-title">{title}</h2>
    <p className="page-lead">{lead}</p>
    {presence === 'checking' ? <p className="mt-6 text-[16px] text-muted" role="status">이 기기의 장부를 찾는 중…</p> : null}
    {presence === 'error' ? <div className="mt-6"><Alert tone="danger">이 브라우저의 저장 공간을 읽지 못했어요. 시크릿 창이 아닌지, 저장 공간이 꺼져 있지 않은지 확인해 주세요.</Alert></div> : null}
    {/* 자바스크립트가 없거나 화면이 준비되기 전에도 비밀번호가 네트워크로 나가지 않도록 dialog 방식만 쓴다. */}
    <form method="dialog" onSubmit={onSubmit} className="vault-gate-form">
      {restoring ? <Choice legend="어디에서 가져올까요?" name="vault-open-mode" value={mode} onChange={value => onModeChange(value as RestoreMode)}
        options={[{ value: 'file', label: '백업 파일', hint: '받아 둔 파일' }, { value: 'folder', label: '회사 폴더', hint: '연결해 둔 폴더' }]} /> : null}
      <Field label="장부 비밀번호" hint={!present && !restoring ? '16자 이상 · 로그인 비밀번호와 다르게 정해 주세요.' : undefined}>
        <Input name="passphrase" type="password" minLength={16} maxLength={256} autoComplete="off" required />
      </Field>
      {creating ? <Field label="장부 비밀번호 다시 입력" hint="잘못 입력하지 않았는지 한 번 더 확인해요.">
        <Input name="passphraseConfirm" type="password" minLength={16} maxLength={256} autoComplete="off" required />
      </Field> : null}
      {mode === 'file' ? <Field label="백업 파일" hint="백업 파일 하나, 또는 회사 폴더에 있던 파일들을 모두 골라 주세요.">
        <Input type="file" accept=".json,application/json" multiple onChange={event => onFiles(Array.from(event.target.files ?? []))} required />
      </Field> : null}
      {mode === 'folder' ? <p className="text-[15px] leading-6 text-muted">버튼을 누르면 폴더를 고르는 창이 열려요. 창이 열리지 않는 브라우저라면 ‘백업 파일’을 골라 폴더 안의 파일을 모두 선택해 주세요.</p> : null}
      {restoring && present ? <label className="flex items-start gap-3 text-[15px] leading-6">
        <input type="checkbox" className="mt-1 size-5 accent-accent" checked={acknowledge} onChange={event => onAcknowledge(event.target.checked)} />
        이 기기에 있던 장부는 백업해 두었고, 가져온 장부로 바꿔도 괜찮아요.
      </label> : null}
      <Button size="lg" className="w-full" disabled={pending || presence === 'checking' || presence === 'error'}>{button}</Button>
      {notice ? <Alert tone="danger">{notice}</Alert> : null}
    </form>
    {presence !== 'checking' && presence !== 'error'
      ? <button type="button" className="text-link mt-3" onClick={() => onModeChange(restoring ? 'open' : 'file')}>
        {restoring ? (present ? '이 기기의 장부 열기' : '새 장부 만들기') : '다른 기기에서 쓰던 장부 가져오기'}
      </button>
      : null}
  </section>;
}
