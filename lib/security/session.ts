import { z } from 'zod';
import type { TypedSupabaseClient } from '@/lib/supabase/server';

export const sessionTouchSchema = z.discriminatedUnion('active', [
  z.object({ active: z.literal(false) }),
  z.object({
    active: z.literal(true),
    serverNow: z.string().datetime({ offset: true }),
    idleExpiresAt: z.string().datetime({ offset: true }),
    absoluteExpiresAt: z.string().datetime({ offset: true }),
  }),
]);

/** Server-side registration is required for a new Auth session to access ERP data. */
export async function registerSecuritySession(supabase: TypedSupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc('security_session_touch');
  return !error && sessionTouchSchema.safeParse(data).data?.active === true;
}
