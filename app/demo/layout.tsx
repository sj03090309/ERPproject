import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { DemoShell } from '@/components/demo-shell';
import { DEMO_ENABLED } from '@/lib/demo/enabled';

export const metadata: Metadata = { title: '로그인 없이 체험' };

export default function DemoLayout({ children }: { children: ReactNode }) {
  if (!DEMO_ENABLED) notFound();
  return <DemoShell>{children}</DemoShell>;
}
