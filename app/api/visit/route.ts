import { createHash } from 'node:crypto';
import { after } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { clientAddress, isLikelyBot, visitPageGroup } from '@/lib/security/visit';
import type { Database } from '@/types/database';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({ path: z.string().min(1).max(256) }).strict();
const MAX_BODY_BYTES = 1024;
const done = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

/** 길이 표시 없이(chunked) 큰 본문을 보내도 1KB 넘게 읽지 않는다. */
async function readSmallBody(request: Request): Promise<string | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done: finished, value } = await reader.read();
    if (finished) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * 쿠키 없는 방문 집계. 응답은 항상 204 이고, 집계 실패가 화면에 영향을 주지 않도록 응답 뒤에 기록한다.
 * IP 와 브라우저 정보는 이 서버에서 SHA-256 지문으로만 바꿔 보내고, DB 가 하루짜리 비밀값을 섞어
 * 오늘 안의 중복만 거른다(supabase/migrations/0065). 로그인 쿠키는 읽지도 보내지도 않는다.
 */
export async function POST(request: Request) {
  const headers = request.headers;
  const site = headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return done();
  if (headers.get('sec-gpc') === '1' || headers.get('dnt') === '1') return done();
  const userAgent = (headers.get('user-agent') ?? '').slice(0, 512);
  if (isLikelyBot(userAgent)) return done();
  if (Number(headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return done();

  let path: string;
  try {
    const raw = await readSmallBody(request);
    if (raw === null) return done();
    path = bodySchema.parse(JSON.parse(raw)).path;
  } catch {
    return done();
  }
  const group = visitPageGroup(path);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!group || !url || !key) return done();

  const fingerprint = createHash('sha256').update(`${clientAddress(headers)}\n${userAgent}`).digest('hex');
  after(async () => {
    try {
      const supabase = createClient<Database>(url, key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      await supabase.rpc('record_site_visit', { p_page_group: group, p_fingerprint: fingerprint });
    } catch {
      // 집계는 부가 기능이다. DB 가 아직 0065 이전이거나 잠시 끊겨도 사용자 요청은 성공으로 끝낸다.
    }
  });
  return done();
}
