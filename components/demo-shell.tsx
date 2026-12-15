'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppBaseProvider } from '@/components/app-path';
import { Brand } from '@/components/brand';
import { VaultLockBoundary } from '@/components/vault-lock-boundary';
import { NavLink } from '@/app/(app)/nav-link';
import { Alert, Button } from '@/components/ui';
import { LEDGER_PATHS } from '@/lib/navigation';
import { seoulDay } from '@/lib/security/analytics';
import { loadEnvelope, createVault, saveStoredVault } from '@/lib/local/vault';
import { holdVault, openVaultFor, subscribeVault } from '@/lib/local/vault-session';
import { downloadFile } from '@/lib/local/download';
import { DEMO_NAMESPACE, DEMO_SUPPLIER, DEMO_USER } from '@/lib/demo/ids';
import { demoSeed, demoTaxInvoiceXml } from '@/lib/demo/seed';
import { resetDemoServer } from '@/lib/demo/server';

export type DemoRole = 'supplier' | 'buyer';
const RoleContext = createContext<DemoRole>('supplier');
export const useDemoRole = () => useContext(RoleContext);

// 체험 장부의 비밀번호는 비밀이 아니다. 실제 화면과 같은 암호화 저장을 그대로 쓰기 위한 값이다.
const DEMO_PASSPHRASE = 'demo-ledger-not-a-secret';
let seeding: Promise<void> | null = null;

async function seed() {
  const start = await demoSeed(seoulDay());
  resetDemoServer(start);
  const created = await createVault(DEMO_SUPPLIER.id, DEMO_PASSPHRASE);
  const stored = await loadEnvelope(DEMO_NAMESPACE);
  const saved = await saveStoredVault(DEMO_NAMESPACE, start.data, created, stored?.revision ?? null, { rewriteObjects: true, skipMirror: true, minimumRevision: (stored?.revision ?? -1) + 1 });
  holdVault(DEMO_NAMESPACE, DEMO_USER, saved.vault);
}

const MENU = [
  { href: '/demo/dashboard', label: '홈', icon: 'dashboard' },
  { href: '/demo/inventory', label: '장부', icon: 'ledger', match: LEDGER_PATHS.map(path => `/demo${path}`), supplierOnly: true },
  { href: '/demo/deliveries', label: '거래 확인', icon: 'deliveries' },
  { href: '/demo/financing', label: '제출 서류', icon: 'financing', supplierOnly: true },
];

export function DemoShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [role, setRole] = useState<DemoRole>('supplier');
  const [error, setError] = useState('');
  const ready = useSyncExternalStore(subscribeVault, () => !!openVaultFor(DEMO_NAMESPACE), () => false);
  useEffect(() => {
    if (openVaultFor(DEMO_NAMESPACE)) return;
    seeding ??= seed().catch(() => setError('체험 자료를 만들지 못했어요. 시크릿 창이 아닌 일반 창에서 다시 열어 주세요.')).finally(() => { seeding = null; });
  }, []);
  function choose(next: DemoRole) {
    setRole(next);
    router.push(next === 'buyer' ? '/demo/deliveries' : '/demo/dashboard');
  }
  const menu = MENU.filter(item => role === 'supplier' || !item.supplierOnly);

  return <AppBaseProvider base="/demo"><RoleContext.Provider value={role}>
    <div className="workspace-shell">
      <VaultLockBoundary />
      <aside className="workspace-sidebar sticky top-0 hidden h-dvh flex-col border-r px-3 py-5 lg:flex">
        <Link href="/demo/dashboard" prefetch={false} aria-label="체험 홈"><Brand /></Link>
        <div className="workspace-company">
          <p className="workspace-company-name">{role === 'supplier' ? DEMO_SUPPLIER.name : '대성모빌리티(주)'}</p>
          <p className="workspace-company-meta">{role === 'supplier' ? '납품하는 회사' : '납품받는 회사'} · 체험</p>
        </div>
        <nav aria-label="주요 메뉴"><ul className="nav-main space-y-1">{menu.map(item => <li key={item.href}><NavLink href={item.href} icon={item.icon} match={item.match}>{item.label}</NavLink></li>)}</ul></nav>
      </aside>
      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="mobile-header lg:hidden">
          <Link href="/demo/dashboard" prefetch={false} aria-label="체험 홈"><Brand compact /></Link>
          <p className="mobile-header-company">{role === 'supplier' ? DEMO_SUPPLIER.name : '대성모빌리티(주)'}</p>
        </header>
        <main id="main-content" className="workspace-content">
          <aside className="demo-banner" aria-label="체험 안내">
            <p><strong>체험 모드</strong> · 가짜 자료예요. 서버에 아무것도 보내지 않고, 새로 고치면 처음으로 돌아가요.</p>
            <div className="demo-actions">
              <Button size="sm" variant={role === 'supplier' ? 'primary' : 'soft'} aria-pressed={role === 'supplier'} onClick={() => choose('supplier')}>납품하는 회사</Button>
              <Button size="sm" variant={role === 'buyer' ? 'primary' : 'soft'} aria-pressed={role === 'buyer'} onClick={() => choose('buyer')}>납품받는 회사</Button>
              {role === 'supplier' && pathname === '/demo/imports' ? <Button size="sm" variant="secondary" onClick={() => downloadFile(new Blob([demoTaxInvoiceXml(seoulDay())], { type: 'application/xml' }), '예시-전자세금계산서.xml')}>예시 세금계산서 받기</Button> : null}
              <Link href="/login" prefetch={false} className="text-link">체험 끝내기</Link>
            </div>
          </aside>
          {error ? <Alert tone="danger">{error}</Alert> : ready ? children : <p role="status" className="py-8 text-center text-[16px] text-muted">체험 자료를 준비하는 중…</p>}
        </main>
      </div>
      <nav aria-label="자주 쓰는 메뉴" className="mobile-tabbar lg:hidden">{menu.map(item => <NavLink key={item.href} href={item.href} icon={item.icon} match={item.match} variant="tab">{item.label}</NavLink>)}</nav>
    </div>
  </RoleContext.Provider></AppBaseProvider>;
}
