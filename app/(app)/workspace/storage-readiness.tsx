'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { Alert, Badge, Button, Card, Field, Input } from '@/components/ui';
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
      if (active && request === sequence) setNotice({ tone: 'danger', text: '이 기기의 백업 준비 상태를 확인하지 못했습니다.' });
    }); }
    const updated = (event: Event) => { if ((event as CustomEvent<string>).detail === namespace) refresh(); };
    refresh();
    window.addEventListener('napum-vault-updated', updated);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.removeEventListener('napum-vault-updated', updated); window.removeEventListener('focus', refresh); };
  }, [namespace]);

  const folderReady = Boolean(readiness.envelopeHash && readiness.folder?.connected && readiness.folder.permission === 'granted' && readiness.folder.lastBackupAt && readiness.folder.lastEnvelopeHash === readiness.envelopeHash);
  const backupReady = folderReady || Boolean(readiness.verifiedAt);
  const completeCount = Number(backupReady) + Number(Boolean(readiness.verifiedAt));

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
          setNotice({ tone: 'danger', text: '백업을 열고 원본을 검증했지만 현재 기기의 최신 보관함과 다릅니다. 최신 백업을 다시 만들어 확인해 주세요.' });
          return;
        }
        const verifiedAt = new Date().toISOString();
        const markerSaved = writeLocalStorage(verificationKey(namespace), JSON.stringify({ envelopeHash, at: verifiedAt }));
        setReadiness((current) => ({ ...current, envelopeHash: currentHash, verifiedAt }));
        form.reset();
        setNotice({
          tone: 'ok',
          text: markerSaved
            ? '현재 보관함과 백업이 일치하고 원본 해시 검증을 통과했습니다. 백업 파일은 별도 위치에 보관하세요.'
            : '백업 검증은 통과했지만 브라우저가 확인 기록을 저장하지 못했습니다. 다음 방문에 다시 확인해 주세요.',
        });
      } catch (error) {
        setNotice({ tone: 'danger', text: error instanceof Error ? error.message : '백업을 확인하지 못했습니다.' });
      }
    });
  }

  return (
    <Card
      title="자료 보관 준비"
      description="플랫폼이 원본을 대신 보관하지 않으므로, 이 기기에서 백업과 복구 가능성을 먼저 확인합니다."
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] font-semibold">복구 준비 {completeCount}/2</p>
          <Badge tone={completeCount === 2 ? 'ok' : 'warn'}>{completeCount === 2 ? '백업 검증 완료' : '백업 확인 필요'}</Badge>
        </div>

        <details className="readiness-details">
        <summary className="cursor-pointer text-[13px] font-semibold text-accent">보관·백업 점검 항목 보기</summary>
        <div className="mt-4 divide-y divide-line rounded-[16px] border border-line">
          {[
            ['브라우저 자동 정리 방지', readiness.persistent === true, readiness.persistent === null ? '지원 여부 확인 중 · 별도 백업은 계속 필요' : readiness.persistent ? '적용됨 · 별도 백업은 계속 필요' : '미지원 또는 미적용 · 별도 백업을 보관하세요'],
            ['현재 자료의 복구 사본', backupReady, !readiness.folder ? '확인 중' : folderReady ? `${readiness.folder.folderName ?? '회사 폴더'}에 현재 변경내용 저장됨` : readiness.verifiedAt ? '현재 백업 파일을 검증함 · 별도 위치에 보관 필요' : readiness.folder.supported ? '회사 폴더 연결만으로는 완료되지 않습니다. 최신 백업을 확인하세요' : '이 브라우저에서는 백업 파일을 직접 내려받아 확인하세요'],
            [
              '백업 복구 테스트',
              Boolean(readiness.verifiedAt),
              readiness.verifiedAt
                ? new Date(readiness.verifiedAt).toLocaleString('ko-KR')
                : readiness.markerStorageAvailable
                  ? '아직 검증하지 않음'
                  : '브라우저가 확인 기록 저장을 차단함',
            ],
          ].map(([label, ready, detail]) => (
            <div key={String(label)} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
              <div><p className="text-[13px] font-semibold">{label}</p><p className="mt-0.5 text-[12px] text-muted">{detail}</p></div>
              <Badge tone={ready ? 'ok' : 'warn'}>{ready ? '확인됨' : '필요'}</Badge>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <Link href="/items" className="inline-flex min-h-11 items-center rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-semibold hover:bg-background">
            보관함에서 백업 만들기
          </Link>
          <Link href="/settings" className="inline-flex min-h-11 items-center rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-semibold hover:bg-background">
            보관 설정 열기
          </Link>
        </div>

        <details className="rounded-[16px] border border-line bg-background/50 px-4 py-3">
          <summary className="cursor-pointer text-[13px] font-semibold">백업 파일이 실제로 열리는지 확인</summary>
          <form
            method="dialog"
            className="mt-4 max-w-xl space-y-3"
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
            <Field label="암호화 백업 파일" required><Input name="backup" type="file" accept=".json,application/json" multiple required /></Field>
            <Field label="보관함 암구문" required><Input name="passphrase" type="password" autoComplete="off" minLength={16} required /></Field>
            <p className="text-[12px] leading-5 text-muted">파일과 암구문은 이 브라우저에서만 확인하며 서버로 전송하지 않습니다.</p>
            <div className="flex flex-wrap gap-2"><Button disabled={pending}>{pending ? '검증 중…' : '백업 파일 검증'}</Button><Button type="button" variant="secondary" disabled={pending} onClick={(event) => {
              const form = event.currentTarget.form;
              if (!form) return;
              const password = String(new FormData(form).get('passphrase') ?? '');
              if (password.length < 16) { setNotice({ tone: 'danger', text: '보관함 암구문을 먼저 입력해 주세요.' }); return; }
              const reader = pickCompanyFolderBackup(namespace);
              verifyBackup(async () => {
                const { openVaultFolderBackup } = await import('@/lib/local/vault');
                return openVaultFolderBackup(await reader, companyId, password);
              }, form);
            }}>회사 폴더 검증</Button></div>
          </form>
        </details>
        </details>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </div>
    </Card>
  );
}
