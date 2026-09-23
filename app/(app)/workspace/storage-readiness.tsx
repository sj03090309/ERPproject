'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { Alert, Badge, Button, Card, Field, Input } from '@/components/ui';
import { getCompanyFolderStatus, type CompanyFolderStatus } from '@/lib/local/company-folder';
import { readLocalStorage, writeLocalStorage } from '@/lib/local/safe-storage';

type Readiness = {
  persistent: boolean | null;
  folder: CompanyFolderStatus | null;
  verifiedAt: string | null;
  markerStorageAvailable: boolean;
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
  });
  const [notice, setNotice] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    void Promise.all([
      navigator.storage?.persisted ? navigator.storage.persisted() : Promise.resolve(null),
      getCompanyFolderStatus(namespace),
    ]).then(([persistent, folder]) => {
      if (!active) return;
      const marker = readLocalStorage(verificationKey(namespace));
      setReadiness({
        persistent,
        folder,
        verifiedAt: marker.value,
        markerStorageAvailable: marker.available,
      });
    }).catch(() => {
      if (active) setNotice({ tone: 'danger', text: '이 기기의 백업 준비 상태를 확인하지 못했습니다.' });
    });
    return () => { active = false; };
  }, [namespace]);

  const folderReady = readiness.folder?.connected && readiness.folder.permission === 'granted';
  const completeCount = Number(readiness.persistent === true) + Number(folderReady) + Number(Boolean(readiness.verifiedAt));

  return (
    <Card
      title="자료 보관 준비"
      description="플랫폼이 원본을 대신 보관하지 않으므로, 이 기기에서 백업과 복구 가능성을 먼저 확인합니다."
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[14px] font-semibold">필수 확인 {completeCount}/3</p>
          <Badge tone={completeCount === 3 ? 'ok' : 'warn'}>{completeCount === 3 ? '보관 준비 완료' : '설정 필요'}</Badge>
        </div>

        <details className="readiness-details">
        <summary className="cursor-pointer text-[13px] font-semibold text-accent">보관·백업 점검 항목 보기</summary>
        <div className="mt-4 divide-y divide-line rounded-[16px] border border-line">
          {[
            ['브라우저 자동 정리 방지', readiness.persistent === true, readiness.persistent === null ? '지원 여부 확인 중' : readiness.persistent ? '적용됨' : '기업 설정에서 보관 유지 요청 필요'],
            ['회사 폴더 암호화 백업', Boolean(folderReady), !readiness.folder ? '확인 중' : folderReady ? `${readiness.folder.folderName ?? '회사 폴더'}에 연결됨` : readiness.folder.supported ? '기업 설정에서 회사 폴더 선택 필요' : '이 브라우저에서는 수동 백업 파일 사용'],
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
              setNotice(null);
              startTransition(async () => {
                try {
                  const file = fields.get('backup');
                  if (!(file instanceof File) || !file.name) {
                    throw new Error('암호화 백업 파일을 선택해 주세요.');
                  }
                  const { openVaultBackup } = await import('@/lib/local/vault');
                  await openVaultBackup(
                    JSON.parse(await file.text()),
                    companyId,
                    String(fields.get('passphrase') ?? ''),
                  );
                  const verifiedAt = new Date().toISOString();
                  const markerSaved = writeLocalStorage(verificationKey(namespace), verifiedAt);
                  setReadiness((current) => ({ ...current, verifiedAt }));
                  form.reset();
                  setNotice({
                    tone: 'ok',
                    text: markerSaved
                      ? '복호화와 첨부 해시 검증을 통과했습니다. 백업 파일을 안전한 별도 위치에 보관하세요.'
                      : '복호화와 첨부 해시 검증을 통과했습니다. 브라우저가 확인 기록 저장을 차단해 다음 방문에는 다시 확인해야 합니다.',
                  });
                } catch (error) {
                  setNotice({ tone: 'danger', text: error instanceof Error ? error.message : '백업을 확인하지 못했습니다.' });
                }
              });
            }}
          >
            <Field label="암호화 백업 파일" required><Input name="backup" type="file" accept=".json" required /></Field>
            <Field label="보관함 암구문" required><Input name="passphrase" type="password" autoComplete="off" minLength={16} required /></Field>
            <p className="text-[12px] leading-5 text-muted">파일과 암구문은 이 브라우저에서만 확인하며 서버로 전송하지 않습니다.</p>
            <Button disabled={pending}>{pending ? '검증 중…' : '백업 복구 테스트'}</Button>
          </form>
        </details>
        </details>
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      </div>
    </Card>
  );
}
