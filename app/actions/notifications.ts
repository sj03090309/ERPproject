'use server';

import { createSupabaseServerClient } from '@/lib/supabase/server';

/**
 * 알림 메일 발송이 설정되어 있는지만 알려준다.
 *
 * 수신자 주소와 API 키는 DB 밖으로 나오지 않는다. 발송 자체가 DB 안에서
 * 일어나기 때문에(0037), 애플리케이션이 알 수 있는 것은 "설정됨/미설정" 뿐이다.
 * 확인에 실패하면 미설정으로 본다 — 실제로 안 나갈 수도 있는데 나간다고
 * 표시하는 쪽이 더 나쁘다.
 */
export async function isNotificationDeliveryEnabled(): Promise<boolean> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('notification_delivery_enabled');

  if (error) return false;
  return data === true;
}
