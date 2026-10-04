'use client';

import dynamic from 'next/dynamic';

function LoadingPanel() {
  return <div role="status" className="rounded-2xl border border-line bg-surface p-6 text-[15px] text-muted">업무 도구를 불러오는 중입니다…</div>;
}
const Vault = dynamic(() => import('./vault-panel').then(module => module.VaultPanel), { loading: LoadingPanel });
const Ledger = dynamic(() => import('./ledger-panel').then(module => module.LedgerPanel), { loading: LoadingPanel });
const Finance = dynamic(() => import('./finance-panel').then(module => module.FinancePanel), { loading: LoadingPanel });
const Inbox = dynamic(() => import('./inbox-panel').then(module => module.InboxPanel), { loading: LoadingPanel });
type LocalView = 'items' | 'partners' | 'inventory' | 'tax-invoices' | 'evidence' | 'imports';

export function WorkspacePanels({ companyId, userId, isAdmin, view, companySide }: { companyId: string; userId: string; isAdmin: boolean; view: string; companySide: 'supplier' | 'buyer' }) {
  if (view === 'dashboard') return null;
  if (view === 'inbox') return <Inbox key={companyId} companyId={companyId} />;
  if (view === 'financing') return <Finance key={companyId} companyId={companyId} isAdmin={isAdmin} companySide={companySide} />;
  if (view === 'deliveries' || view === 'audit') return <Ledger key={`${companyId}:${view}`} companyId={companyId} userId={userId} view={view} companySide={companySide} />;
  return <Vault companyId={companyId} userId={userId} isAdmin={isAdmin} view={view as LocalView} />;
}
