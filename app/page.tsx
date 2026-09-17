import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/app/actions/auth';

export default async function RootPage() {
  const session = await getSessionProfile();

  if (!session.authenticated) redirect('/login');
  if (!session.profile) redirect('/onboarding');
  redirect('/dashboard');
}
