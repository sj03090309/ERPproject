'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Button } from '@/components/ui';
import {
  assessStorageQuota,
  formatBytes,
  type StorageQuotaAssessment,
} from '@/lib/local/storage-quota';

type StorageManagerWithPersistence = StorageManager & {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
};

const label: Record<StorageQuotaAssessment['health'], string> = {
  normal: '넉넉해요',
  nearing: '조금 부족해요',
  critical: '거의 다 찼어요',
  full: '가득 찼어요',
  unknown: '알 수 없어요',
};

async function readBrowserStorage(): Promise<{
  quota: StorageQuotaAssessment;
  persistent: boolean | null;
}> {
  if (!navigator.storage?.estimate) throw new Error('storage_estimate_unsupported');
  const manager = navigator.storage as StorageManagerWithPersistence;
  const estimate = await manager.estimate();
  const usedBytes = Math.max(0, Math.floor(estimate.usage ?? 0));
  const limitBytes = estimate.quota === undefined ? null : Math.max(0, Math.floor(estimate.quota));
  return {
    quota: assessStorageQuota({
      provider: 'browser',
      usedBytes,
      limitBytes,
      remainingBytes: limitBytes === null ? null : Math.max(0, limitBytes - usedBytes),
      measuredAt: new Date().toISOString(),
    }),
    persistent: manager.persisted ? await manager.persisted() : null,
  };
}

export function StorageHealth() {
  const [quota, setQuota] = useState<StorageQuotaAssessment | null>(null);
  const [persistent, setPersistent] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    const reading = await readBrowserStorage();
    setQuota(reading.quota);
    setPersistent(reading.persistent);
  }, []);

  useEffect(() => {
    let active = true;
    void readBrowserStorage()
      .then((reading) => {
        if (!active) return;
        setQuota(reading.quota);
        setPersistent(reading.persistent);
      })
      .catch((error) => {
        if (!active) return;
        setNotice(error instanceof Error && error.message === 'storage_estimate_unsupported'
          ? '이 브라우저는 저장 공간을 알려 주지 않아요.'
          : '저장 공간을 확인하지 못했어요.');
      });
    return () => { active = false; };
  }, []);

  async function requestPersistence() {
    const manager = navigator.storage as StorageManagerWithPersistence;
    if (!manager.persist) { setNotice('이 브라우저는 자동 정리 막기를 지원하지 않아요.'); return; }
    setBusy(true); setNotice('');
    try {
      const granted = await manager.persist();
      setPersistent(granted);
      setNotice(granted
        ? '브라우저가 이 장부를 자동으로 지우지 않도록 설정했어요.'
        : '브라우저가 허락하지 않았어요. 백업을 꼭 해 두세요.');
      await refresh();
    } catch { setNotice('설정을 바꾸지 못했어요.'); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4 text-[15px]">
      {quota ? (
        <dl className="info-list">
          <div><dt>상태</dt><dd>{label[quota.health]}</dd></div>
          <div><dt>쓰는 공간</dt><dd>{formatBytes(quota.usedBytes)}</dd></div>
          <div><dt>남은 공간</dt><dd>{formatBytes(quota.remainingBytes)}</dd></div>
          <div><dt>자동 정리 막기</dt><dd>{persistent === null ? '알 수 없음' : persistent ? '켜짐' : '꺼짐'}</dd></div>
        </dl>
      ) : <p className="text-muted">저장 공간을 확인하는 중…</p>}
      {persistent === false ? <Alert tone="warn">저장 공간이 부족하면 브라우저가 장부를 지울 수도 있어요. ‘자동 정리 막기’를 켜고 백업도 해 두세요.</Alert> : null}
      <div className="flex flex-wrap gap-2">
        {persistent === false ? <Button disabled={busy} onClick={requestPersistence}>자동 정리 막기</Button> : null}
        <Button variant="secondary" disabled={busy} onClick={() => void refresh()}>다시 확인</Button>
      </div>
      {notice ? <div aria-live="polite"><Alert>{notice}</Alert></div> : null}
    </div>
  );
}
