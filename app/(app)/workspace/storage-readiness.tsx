'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { Alert, Box, Button, Field, Input } from '@/components/ui';
import { getCompanyFolderStatus, pickCompanyFolderBackup, type CompanyFolderStatus } from '@/lib/local/company-folder';
import { readLocalStorage, writeLocalStorage } from '@/lib/local/safe-storage';
import { sha256Hex } from '@/lib/crypto';

type Readiness = {
  persistent: boolean | null;
  folder: CompanyFolderStatus | null;
  verifiedAt: string | null;
  markerStorageAvailable: boolean;
  envelopeHash: string | null;
};

function verificationKey(namespace: string): string {
  return `napum:backup-verified:${namespace}`;
}

export function StorageReadiness({ companyId, userId }: { companyId: string; userId: string }) {
  const namespace = `${companyId}:${userId}`;
  const [readiness, setReadiness] = useState<Readiness>({
    persistent: null,
    folder: null,
    verifiedAt: null,
    markerStorageAvailable: true,
    envelopeHash: null,
  });
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    let sequence = 0;
    function refresh() { const request = ++sequence; void Promise.all([
      navigator.storage?.persisted ? navigator.storage.persisted() : Promise.resolve(null),
      getCompanyFolderStatus(namespace),
      import('@/lib/local/vault').then(module => module.loadEnvelope(namespace)),
    ]).then(async ([persistent, folder, envelope]) => {
      if (!active || request !== sequence) return;
      const marker = readLocalStorage(verificationKey(namespace));
      const envelopeHash = envelope ? await sha256Hex(new TextEncoder().encode(JSON.stringify(envelope))) : null;
      let verifiedAt: string | null = null;
      try {
        const record = JSON.parse(marker.value ?? 'null') as { envelopeHash?: string; at?: string } | null;
        if (record?.envelopeHash === envelopeHash && envelopeHash && record.at && !Number.isNaN(Date.parse(record.at))) verifiedAt = record.at;
      } catch { /* Old date-only markers cannot verify the current vault. */ }
      if (!active || request !== sequence) return;
      setReadiness({
        persistent,
        folder,
        verifiedAt,
        markerStorageAvailable: marker.available,
        envelopeHash,
      });
    }).catch(() => {
      if (active && request === sequence) setNotice({ tone: 'danger', text: '백업 상태를 확인하지 못했어요.' });
    }); }
    const updated = (event: Event) => { if ((event as CustomEvent<string>).detail === namespace) refresh(); };
    refresh();
    window.addEventListener('napum-vault-updated', updated);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('napum-vault-updated', updated); window.removeEventListener('focus', refresh); };
  }, [namespace]);

  const folderReady = Boolean(readiness.envelopeHash && readiness.folder?.connected && readiness.folder.permission === 'granted' && readiness.folder.lastBackupAt && readiness.folder.lastEnvelopeHash === readiness.envelopeHash);
  const backupReady = folderReady || Boolean(readiness.verifiedAt);
  
  function verifyBackup(open: () => Promise<{ envelope: unknown }>, form: HTMLFormElement) {
    setNotice(null);
    startTransition(async () => {
      try {
        const opened = await open();
        const envelopeHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(opened.envelope)));
        const { loadEnvelope } = await import('@/lib/local/vault');
        const currentEnvelope = await loadEnvelope(namespace);
        const currentHash = currentEnvelope ? await sha256Hex(new TextEncoder().encode(JSON.stringify(currentEnvelope))) : null;
        if (!currentHash || envelopeHash !== currentHash) {
          setReadiness(current => ({ ...current, envelopeHash: currentHash, verifiedAt: null }));
          setNotice({ tone: 'danger', text: '백업 파일은 열렸지만 지금 장부보다 예전 것이에요. 장부에서 백업 파일을 새로 받아 확인해 주세요.' });
          return;
        }
        const verifiedAt = new Date().toISOString();
        const markerSaved = writeLocalStorage(verificationKey(namespace), JSON.stringify({ envelopeHash, at: verifiedAt }));
        setReadiness((current) => ({ ...current, envelopeHash: currentHash, verifiedAt }));
        form.reset();
        setNotice({
          tone: 'ok',
          text: markerSaved
            ? '백업 파일이 잘 열리고 지금 장부와 같아요. 이 파일을 이 기기가 아닌 곳에 보관해 주세요.'
            : '백업 파일은 잘 열렸지만 브라우저가 확인 기록을 저장하지 못했어요. 다음에 다시 확인해 주세요.',
        });
      } catch (error) {
        setNotice({ tone: 'danger', text: error instanceof Error ? error.message : '백업 파일을 확인하지 못했어요.' });
      }
    });
  }

  return (
    <Box title="장부 백업" id="backup-status">
      <p className="backup-state" data-done={backupReady || undefined}>
        <span aria-hidden="true">{backupReady ? '✓' : '!'}</span>
        {!readiness.envelopeHash ? '아직 이 기기에 장부가 없어요.' : backupReady ? '최신 장부가 백업되어 있어요.' : '아직 최신 장부를 백업하지 않았어요.'}
      </p>
      <p className="mt-2 text-[15px] leading-6 text-muted">장부는 이 기기에만 있어요. 기기를 잃어버리거나 브라우저 기록을 지우면 백업으로만 되찾을 수 있어요.</p>
      <ol className="backup-steps">
        <li data-done={folderReady || undefined}><strong>회사 폴더 자동 백업</strong><span>{!readiness.folder ? '확인하는 중…' : folderReady ? `${readiness.folder.folderName ?? '회사 폴더'}에 최신 장부가 있어요.` : readiness.folder.supported ? '아래 ‘회사 폴더에 자동으로 백업하기’에서 연결해요.' : '이 브라우저는 지원하지 않아요. 백업 파일을 써 주세요.'}</span></li>
        <li data-done={readiness.verifiedAt ? true : undefined}><strong>백업 파일 확인</strong><span>{readiness.verifiedAt ? `${new Date(readiness.verifiedAt).toLocaleString('ko-KR')}에 확인했어요.` : readiness.markerStorageAvailable ? '장부 화면에서 ‘백업 파일 받기’를 누른 뒤, 그 파일이 열리는지 여기서 확인해요.' : '이 브라우저가 확인 기록을 저장하지 못해요.'}</span></li>
      </ol>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/inventory" className="text-link">장부에서 백업 파일 받기 →</Link>
      </div>
      <details className="more mt-3">
        <summary>받은 백업 파일이 열리는지 확인하기</summary>
        <form
          method="dialog"
          className="more-body"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const fields = new FormData(form);
            const files = Array.from((form.elements.namedItem('backup') as HTMLInputElement).files ?? []);
            verifyBackup(async () => {
              const { openVaultBackupSelection } = await import('@/lib/local/vault');
              return openVaultBackupSelection(files, namespace, companyId, String(fields.get('passphrase') ?? ''));
            }, form);
          }}
        >
          <Field label="백업 파일" required><Input name="backup" type="file" accept=".json,application/json" multiple required /></Field>
          <Field label="장부 비밀번호" required><Input name="passphrase" type="password" autoComplete="off" minLength={16} required /></Field>
          <p className="text-[14px] leading-6 text-muted">파일과 비밀번호는 이 브라우저에서만 확인하고 서버로 보내지 않아요.</p>
          <div className="flex flex-wrap gap-2"><Button disabled={pending}>{pending ? '확인하는 중…' : '백업 파일 확인'}</Button><Button type="button" variant="secondary" disabled={pending} onClick={(event) => {
            const form = event.currentTarget.form;
            if (!form) return;
            const password = String(new FormData(form).get('passphrase') ?? '');
            if (password.length < 16) { setNotice({ tone: 'danger', text: '장부 비밀번호를 먼저 입력해 주세요.' }); return; }
            const reader = pickCompanyFolderBackup(namespace);
            verifyBackup(async () => {
              const { openVaultFolderBackup } = await import('@/lib/local/vault');
              return openVaultFolderBackup(await reader, companyId, password);
            }, form);
          }}>회사 폴더에서 확인</Button></div>
        </form>
      </details>
      {notice ? <div className="mt-3"><Alert tone={notice.tone}>{notice.text}</Alert></div> : null}
    </Box>
  );
}
