'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { readLocalStorage } from '@/lib/local/safe-storage';
import { sha256Hex } from '@/lib/crypto';

/**
 * 장부가 이 기기에만 있고 최신 백업이 확인되지 않았을 때만 홈에 한 줄로 알린다.
 * 판단 기준은 설정의 '장부 백업'(storage-readiness)과 같다: 회사 폴더에 최신본이 있거나, 최신 백업 파일을 열어 확인했으면 완료.
 */
export function BackupReminder({ namespace }: { namespace: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([
      import('@/lib/local/company-folder').then(module => module.getCompanyFolderStatus(namespace)),
      import('@/lib/local/vault').then(module => module.loadEnvelope(namespace)),
    ]).then(async ([folder, envelope]) => {
      if (!envelope) return;
      const hash = await sha256Hex(new TextEncoder().encode(JSON.stringify(envelope)));
      let verified = false;
      try { verified = (JSON.parse(readLocalStorage(`napum:backup-verified:${namespace}`).value ?? 'null') as { envelopeHash?: string } | null)?.envelopeHash === hash; } catch { /* 예전 표시는 무시 */ }
      const folderReady = folder.connected && folder.permission === 'granted' && folder.lastEnvelopeHash === hash;
      if (active) setShow(!verified && !folderReady);
    }).catch(() => { /* 알림일 뿐이다. 실패해도 홈은 그대로 쓴다. */ });
    return () => { active = false; };
  }, [namespace]);
  if (!show) return null;
  return <Link href="/settings#backup" prefetch={false} className="notice-line">
    <span>장부를 아직 백업하지 않았어요. 기기를 잃어버리면 되찾을 수 없어요.</span>
    <span aria-hidden="true">백업하기 →</span>
  </Link>;
}
