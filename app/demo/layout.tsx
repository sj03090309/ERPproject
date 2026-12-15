import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DemoShell } from '@/components/demo-shell';

export const metadata: Metadata = { title: '로그인 없이 체험' };

export default function DemoLayout({ children }: { children: ReactNode }) {
  return <DemoShell>{children}</DemoShell>;
}
