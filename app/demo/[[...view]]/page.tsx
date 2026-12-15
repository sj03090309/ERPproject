import { notFound } from 'next/navigation';
import { DemoView } from '@/components/demo-view';

const VIEWS = new Set(['dashboard', 'inventory', 'items', 'partners', 'evidence', 'tax-invoices', 'imports', 'collections', 'orders', 'deliveries', 'financing']);

export default async function DemoPage({ params }: { params: Promise<{ view?: string[] }> }) {
  const { view = ['dashboard'] } = await params;
  if (view.length !== 1 || !VIEWS.has(view[0])) notFound();
  return <DemoView view={view[0]} />;
}
