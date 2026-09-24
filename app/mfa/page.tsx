import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';
import { MfaForm } from './mfa-form';
export default async function MfaPage() {
  const session = await getSessionProfile();
  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (!session.requiresMfa) redirect(session.platformAdmin ? '/platform-admin' : '/');
  return <main className="mx-auto w-full max-w-lg px-4 py-16"><MfaForm /></main>;
}
