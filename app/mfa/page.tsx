import { safeReturnPath } from '@/lib/security/return-path';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';
import { MfaForm } from './mfa-form';
import { StandaloneFrame } from '@/components/standalone-frame';
export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const returnTo = safeReturnPath((await searchParams).next);
  const session = await getSessionProfile();
  if (!session.authenticated) redirect(`/login${returnTo ? `?next=${encodeURIComponent(returnTo)}` : ''}`);
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (!session.requiresMfa) redirect(session.platformAdmin ? '/platform-admin' : returnTo ?? '/');
  return <StandaloneFrame><MfaForm returnTo={returnTo} /></StandaloneFrame>;
}
