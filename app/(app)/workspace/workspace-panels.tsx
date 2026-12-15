'use client';

import dynamic from 'next/dynamic';

function LoadingPanel() {
  return <div role="status" className="box py-8 text-center text-[16px] text-muted">불러오는 중…</div>;
}
const Vault = dynamic(() => import('./vault-panel').then(module => module.VaultPanel), { loading: LoadingPanel });
const Ledger = dynamic(() => import('./ledger-panel').then(module => module.LedgerPanel), { loading: LoadingPanel });
const Finance = dynamic(() => import('./finance-panel').then(module => module.FinancePanel), { loading: LoadingPanel });
type LocalView = 'items' | 'partners' | 'inventory' | 'tax-invoices' | 'evidence' | 'imports' | 'collections' | 'orders';

export function WorkspacePanels({ companyId, companyName, businessNumber, userId, isAdmin, view, companySide }: { companyId: string; companyName: string; businessNumber: string; userId: string; isAdmin: boolean; view: string; companySide: 'supplier' | 'buyer' }) {
  if (view === 'dashboard') return null;
  if (view === 'financing') return <Finance key={companyId} companyId={companyId} isAdmin={isAdmin} companySide={companySide} />;
  if (view === 'deliveries' || view === 'audit') return <Ledger key={`${companyId}:${view}`} companyId={companyId} companyName={companyName} userId={userId} view={view} companySide={companySide} />;
  return <Vault companyId={companyId} userId={userId} isAdmin={isAdmin} view={view as LocalView} businessNumber={businessNumber} />;
}
