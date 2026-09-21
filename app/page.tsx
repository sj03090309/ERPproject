import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';

export default async function RootPage() {
  const session = await getSessionProfile();

  if (!session.authenticated) redirect('/login');
  if (session.requiresReauthentication) redirect('/session-recovery');
  if (session.requiresMfa) redirect('/mfa');
  if (session.platformAdmin) redirect('/platform-admin');
  if (session.suspended) redirect('/suspended');
  if (!session.profile) redirect('/onboarding');
  if (
    session.profile.company.company_type === 'financial_institution'
    && !session.profile.company.institution_approved
  ) redirect('/institution-review');
  redirect('/dashboard');
}
