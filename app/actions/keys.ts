'use server';

import { resolveActionContext } from '@/lib/auth';
import { ok, toActionError, type ActionResult } from '@/lib/errors';
import {
  parseInput,
  registerPublicKeySchema,
  setEncryptionSaltSchema,
  type RegisterPublicKeyInput,
  type SetEncryptionSaltInput,
} from '@/lib/validation';
import type { Json } from '@/types/database';
import type { Company } from '@/types/erp';

export interface CompanyKeyStatus {
  /** 원본 암호화 키 유도용 salt. 비밀이 아니므로 서버가 보관한다. */
  encryptionSalt: string | null;
  /** 봉인 전달 수신용 공개키 (JWK) */
  publicKeyJwk: JsonWebKey | null;
  publicKeyRegisteredAt: string | null;
  isAdmin: boolean;
}

export async function getCompanyKeyStatus(): Promise<ActionResult<CompanyKeyStatus>> {
  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, companyId, role } = context.data;

  const { data, error } = await supabase
    .from('companies')
    .select('encryption_salt, public_key_jwk, public_key_registered_at')
    .eq('id', companyId)
    .single();

  if (error) return { ok: false, error: toActionError(error) };

  return ok({
    encryptionSalt: data.encryption_salt,
    publicKeyJwk: (data.public_key_jwk as JsonWebKey | null) ?? null,
    publicKeyRegisteredAt: data.public_key_registered_at,
    isAdmin: role === 'admin',
  });
}

/**
 * salt 초기화. 한 번만 설정되고 이후 변경할 수 없다.
 * 이미 값이 있으면 그 값을 그대로 돌려준다(경합 시에도 기존 블롭을 지킨다).
 */
export async function setEncryptionSalt(
  input: SetEncryptionSaltInput,
): Promise<ActionResult<string>> {
  const parsed = parseInput(setEncryptionSaltSchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('set_encryption_salt', {
    p_salt: parsed.data.salt,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as string);
}

/**
 * 봉인 전달 수신용 공개키 등록. 비밀키는 절대 서버로 보내지 않으며,
 * 비밀키 성분이 섞인 JWK 는 클라이언트·서버·DB 세 곳에서 모두 거부한다.
 */
export async function registerPublicKey(
  input: RegisterPublicKeyInput,
): Promise<ActionResult<Company>> {
  const parsed = parseInput(registerPublicKeySchema, input);
  if (!parsed.ok) return parsed;

  const context = await resolveActionContext();
  if (!context.ok) return context;

  const { supabase, request } = context.data;

  const { data, error } = await supabase.rpc('register_public_key', {
    // 스키마에서 JWK 형태를 이미 검증했다. jsonb 파라미터로 그대로 넘긴다.
    p_public_key_jwk: parsed.data.publicKeyJwk as Json,
    p_ip_address: request.ipAddress ?? undefined,
    p_user_agent: request.userAgent ?? undefined,
  });

  if (error) return { ok: false, error: toActionError(error) };
  return ok(data as Company);
}
