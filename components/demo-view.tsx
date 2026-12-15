'use client';

import { RoleDashboard } from '@/app/(app)/dashboard/role-dashboard';
import { WorkspacePanels } from '@/app/(app)/workspace/workspace-panels';
import { useDemoRole } from '@/components/demo-shell';
import { SubNav } from '@/components/sub-nav';
import { Box, EmptyState, PageHeader } from '@/components/ui';
import { DEMO_BUYER, DEMO_SUPPLIER, DEMO_USER } from '@/lib/demo/ids';
import { LEDGER_TABS, PAGE_TITLE } from '@/lib/navigation';

export function DemoView({ view }: { view: string }) {
  const role = useDemoRole();
  const company = role === 'supplier' ? DEMO_SUPPLIER : DEMO_BUYER;
  const dashboard = view === 'dashboard';
  const ledger = PAGE_TITLE[view] === '장부';
  if (role === 'buyer' && !dashboard && view !== 'deliveries') {
    return <Box><EmptyState title="납품받는 회사는 홈과 거래 확인을 써 볼 수 있어요" body="위에서 ‘납품하는 회사’를 누르면 장부와 제출 서류를 볼 수 있어요." /></Box>;
  }
  return <>
    {dashboard ? null : <PageHeader title={PAGE_TITLE[view] ?? '장부'} />}
    {ledger ? <SubNav label="장부 메뉴" items={LEDGER_TABS} /> : null}
    <div className="space-y-6">
      {dashboard ? <RoleDashboard key={`home-${role}`} companyId={company.id} userId={DEMO_USER} companyType={role} role="admin" userName="체험" /> : null}
      <WorkspacePanels key={`panels-${role}`} companyId={company.id} companyName={company.name} businessNumber={company.number} userId={DEMO_USER} isAdmin view={view} companySide={role} />
    </div>
  </>;
}
