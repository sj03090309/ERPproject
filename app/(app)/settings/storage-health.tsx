'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card } from '@/components/ui';
import {
  assessStorageQuota,
  formatBytes,
  type StorageQuotaAssessment,
} from '@/lib/local/storage-quota';

type StorageManagerWithPersistence = StorageManager & {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
};

const tone = (health: StorageQuotaAssessment['health']): 'ok' | 'warn' | 'danger' | 'neutral' => {
  if (health === 'normal') return 'ok';
  if (health === 'nearing' || health === 'unknown') return 'warn';
  return 'danger';
};

const label: Record<StorageQuotaAssessment['health'], string> = {
  normal: '여유 있음',
  nearing: '용량 확인 필요',
  critical: '용량 부족 임박',
  full: '저장 불가',
  unknown: '한도 확인 필요',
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
          ? '현재 브라우저는 저장공간 확인 기능을 지원하지 않습니다.'
          : '기기 저장공간을 확인하지 못했습니다.');
      });
    return () => { active = false; };
  }, []);

  async function requestPersistence() {
    const manager = navigator.storage as StorageManagerWithPersistence;
    if (!manager.persist) { setNotice('현재 브라우저는 보관 유지 요청을 지원하지 않습니다.'); return; }
    setBusy(true); setNotice('');
    try {
      const granted = await manager.persist();
      setPersistent(granted);
      setNotice(granted
        ? '브라우저가 이 사이트의 로컬 자료를 자동 정리 대상에서 제외했습니다.'
        : '브라우저가 영구 보관을 허용하지 않았습니다. 회사 폴더 백업을 함께 사용해 주세요.');
      await refresh();
    } catch { setNotice('보관 유지 설정을 변경하지 못했습니다.'); }
    finally { setBusy(false); }
  }

  return (
    <Card title="저장공간 상태" description="저장 전에 여유 공간을 확인하고 부족 위험을 미리 알립니다.">
      <div className="space-y-4">
        {quota ? (
          <div className="rounded-2xl border border-line bg-background/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">이 기기의 암호화 보관공간</p>
              <Badge tone={tone(quota.health)}>{label[quota.health]}</Badge>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-[14px] sm:grid-cols-3">
              <div><p className="text-subtle">사용 중</p><p className="mt-1 font-semibold">{formatBytes(quota.usedBytes)}</p></div>
              <div><p className="text-subtle">남은 공간</p><p className="mt-1 font-semibold">{formatBytes(quota.remainingBytes)}</p></div>
              <div><p className="text-subtle">자동 정리 방지</p><p className="mt-1 font-semibold">{persistent === null ? '지원 여부 확인 불가' : persistent ? '적용됨' : '미적용'}</p></div>
            </div>
          </div>
        ) : <p className="text-[15px] text-muted">기기 저장공간을 확인하고 있습니다.</p>}

        {persistent === false ? (
          <Alert tone="warn" title="브라우저가 자료를 자동 정리할 수 있습니다">
            이 기기만 유일한 저장소로 사용하지 마세요. 보관 유지 요청을 적용하고 회사 폴더 백업을 연결하세요.
          </Alert>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {persistent === false ? <Button disabled={busy} onClick={requestPersistence}>보관 유지 요청</Button> : null}
          <Button variant="secondary" disabled={busy} onClick={() => void refresh()}>용량 다시 확인</Button>
        </div>

        <div className="rounded-2xl border border-line px-4 py-3 text-[14px] leading-6 text-muted">
          <p className="font-semibold text-foreground">Google Drive · OneDrive</p>
          <p>현재는 연결되지 않았습니다. OAuth 연결 단계에서는 앱 전용 폴더 권한만 요청하고, 연결 직후 실제 잔여 용량을 확인한 뒤 백업을 시작합니다.</p>
        </div>
        {notice ? <div aria-live="polite"><Alert>{notice}</Alert></div> : null}
      </div>
    </Card>
  );
}
