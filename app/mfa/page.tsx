import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/app/actions/auth';
import { localTestMfaBypassEnabled } from '@/lib/security/test-mfa';
import { MfaForm } from './mfa-form';
export default async function MfaPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect('/login');
  if (localTestMfaBypassEnabled()) {
    const session = await getSessionProfile();
    if (session.authenticated && session.mfaBypassedForTest && session.profile) redirect('/dashboard');
  }
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel === 'aal2') redirect('/');
  return <main className="mx-auto w-full max-w-lg px-4 py-16"><MfaForm /></main>;
}
