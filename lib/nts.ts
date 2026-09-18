import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * 국세청 사업자등록정보 진위확인 (공공데이터포털 odcloud) 연동.
 *
 * 확인되는 것 / 확인되지 않는 것
 *   이 API 는 "사업자등록번호 + 개업일자 + 대표자명" 조합이 국세청 등록 정보와
 *   일치하는지만 답한다(valid=01/02). 호출자가 그 기업의 직원인지는 증명하지 않는다.
 *   완전한 소유 증명에는 사업자등록증 확인이나 공동인증서가 추가로 필요하다.
 *   그럼에도 "아무 번호나 적어서 가입"은 이 단계에서 막힌다.
 *
 * 왜 서명 토큰까지 만드는가
 *   bootstrap_company_and_owner 는 authenticated 에게 열려 있어 PostgREST 로 직접
 *   호출할 수 있다. 검증을 여기(서버 액션)에만 두면 우회된다. 그래서 일치했을 때만
 *   서버 전용 키로 HMAC 서명을 만들고, DB 가 같은 키로 다시 계산해 대조한다.
 *   서명 대상에 호출자 user_id 와 만료시각이 들어가므로 토큰을 주워 쓰거나
 *   수명을 늘려 재사용할 수 없다.
 *
 * 이 모듈은 서버 전용이다. 'server-only' 임포트로 클라이언트 번들 유입 시
 * 빌드가 실패하게 해 둔다.
 */

const NTS_VALIDATE_URL = 'https://api.odcloud.kr/api/nts-businessman/v1/validate';
const REQUEST_TIMEOUT_MS = 8_000;

/** 토큰 수명. DB 가 강제하는 상한(1시간)보다 짧게 잡는다. */
const TOKEN_TTL_SECONDS = 15 * 60;

/** 서명 형식 버전. 정규화 규칙이 바뀌면 올린다(DB 쪽 app.business_verification_token 과 동일). */
const TOKEN_VERSION = 'nts.v1';

export type BusinessVerificationOutcome = 'matched' | 'mismatched' | 'api_error';

/** api_error 의 원인. 사용자 안내 문구와 재시도 가능 여부가 달라진다. */
export type BusinessVerificationFailure =
  | 'not_configured'
  | 'unauthorized'
  | 'quota_exceeded'
  | 'timeout'
  | 'unavailable';

export interface BusinessVerificationInput {
  /** 숫자 10자리 (zod 에서 이미 정규화된 값) */
  businessRegistrationNumber: string;
  /** YYYY-MM-DD */
  businessStartDate: string;
  /** 앞뒤 공백이 제거된 대표자명 */
  representativeName: string;
}

export interface VerificationToken {
  token: string;
  /** DB 로 넘길 만료시각(ISO). 초 단위로 끊어 DB 의 epoch 계산과 어긋나지 않게 한다. */
  expiresAt: string;
}

export type BusinessVerificationResult =
  | ({ outcome: 'matched'; detail: string } & VerificationToken)
  | { outcome: 'mismatched'; detail: string }
  | { outcome: 'api_error'; detail: string; failure: BusinessVerificationFailure };

interface NtsValidateEntry {
  b_no?: string;
  valid?: string;
  valid_msg?: string;
}

interface NtsValidateResponse {
  status_code?: string;
  data?: NtsValidateEntry[];
}

/**
 * 서명 대상 문자열. DB 의 app.business_verification_token() 과 글자 하나까지 같아야 한다.
 * 한쪽만 바꾸면 아무도 기업을 등록할 수 없게 되므로, 정규화 규칙을 여기 모아 둔다.
 */
function canonicalString(
  input: BusinessVerificationInput,
  userId: string,
  expiresAtEpoch: number,
): string {
  return [
    TOKEN_VERSION,
    input.businessRegistrationNumber.replace(/\D/g, ''),
    input.businessStartDate.replace(/\D/g, ''),
    input.representativeName.trim(),
    userId,
    String(expiresAtEpoch),
  ].join('|');
}

function signVerification(
  input: BusinessVerificationInput,
  userId: string,
  secret: string,
): VerificationToken {
  const expiresAtEpoch = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;

  return {
    token: createHmac('sha256', secret)
      .update(canonicalString(input, userId, expiresAtEpoch), 'utf8')
      .digest('hex'),
    expiresAt: new Date(expiresAtEpoch * 1000).toISOString(),
  };
}

/**
 * 테스트·점검용 대조. 운영 경로에서는 DB 가 최종 판정을 내리므로 여기서는 쓰지 않는다.
 * 길이가 다르면 timingSafeEqual 이 던지므로 먼저 걸러 낸다.
 */
export function verificationTokenMatches(
  input: BusinessVerificationInput,
  userId: string,
  expiresAt: string,
  token: string,
  secret: string,
): boolean {
  const expected = createHmac('sha256', secret)
    .update(canonicalString(input, userId, Math.floor(Date.parse(expiresAt) / 1000)), 'utf8')
    .digest('hex');

  if (token.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(token, 'utf8'), Buffer.from(expected, 'utf8'));
}

/**
 * serviceKey 는 hex(현재 포털 기본) · base64(구 Decoding 키) · 퍼센트 인코딩된
 * 문자열(구 Encoding 키) 중 하나로 발급된다. 이미 인코딩된 키를 다시 인코딩하면
 * 인증이 깨지므로 그 경우에는 그대로 둔다.
 */
function encodeServiceKey(rawKey: string): string {
  return /%[0-9A-Fa-f]{2}/.test(rawKey) ? rawKey : encodeURIComponent(rawKey);
}

function apiError(
  failure: BusinessVerificationFailure,
  detail: string,
): BusinessVerificationResult {
  return { outcome: 'api_error', failure, detail };
}

/**
 * 포털은 실패를 JSON 이 아니라 XML 오류 봉투로 돌려주기도 한다.
 * 본문에서 사유를 추려 재시도 가능 여부를 구분한다.
 */
function classifyPortalError(status: number, body: string): BusinessVerificationResult {
  if (/LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS/i.test(body) || status === 429) {
    return apiError('quota_exceeded', '국세청 조회 한도를 초과했습니다');
  }

  if (
    /SERVICE_KEY_IS_NOT_REGISTERED|SERVICE_ACCESS_DENIED|UNREGISTERED_IP/i.test(body) ||
    status === 401 ||
    status === 403
  ) {
    return apiError('unauthorized', '국세청 조회 인증키가 유효하지 않습니다');
  }

  return apiError('unavailable', `국세청 응답 오류 (HTTP ${status})`);
}

/**
 * 진위확인 1건 조회. 예외를 던지지 않고 항상 판정 결과를 돌려준다.
 * 일치한 경우에만 서명 토큰이 함께 들어 있다.
 */
export async function verifyBusinessRegistration(
  input: BusinessVerificationInput,
  userId: string,
): Promise<BusinessVerificationResult> {
  const serviceKey = process.env.NTS_BUSINESS_VALIDATION_API_KEY;
  const secret = process.env.BUSINESS_VERIFICATION_SECRET;

  if (!serviceKey || !secret) {
    return apiError('not_configured', '진위확인 설정이 완료되지 않았습니다');
  }

  const body = {
    businesses: [
      {
        b_no: input.businessRegistrationNumber.replace(/\D/g, ''),
        start_dt: input.businessStartDate.replace(/\D/g, ''),
        p_nm: input.representativeName.trim(),
      },
    ],
  };

  let response: Response;
  let raw: string;

  try {
    response = await fetch(`${NTS_VALIDATE_URL}?serviceKey=${encodeServiceKey(serviceKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    raw = await response.text();
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    return timedOut
      ? apiError('timeout', '국세청 조회가 시간 내에 응답하지 않았습니다')
      : apiError('unavailable', '국세청 조회에 연결하지 못했습니다');
  }

  if (!response.ok) return classifyPortalError(response.status, raw);

  let parsed: NtsValidateResponse;
  try {
    parsed = JSON.parse(raw) as NtsValidateResponse;
  } catch {
    // 200 이면서 XML 오류 봉투가 오는 경우가 있다.
    return classifyPortalError(response.status, raw);
  }

  if (parsed.status_code !== 'OK') {
    return apiError('unavailable', `국세청 응답 코드 ${parsed.status_code ?? '알 수 없음'}`);
  }

  const entry = parsed.data?.[0];
  if (!entry) return apiError('unavailable', '국세청 응답에 조회 결과가 없습니다');

  if (entry.valid === '01') {
    return {
      outcome: 'matched',
      detail: '국세청 등록 정보와 일치',
      ...signVerification(input, userId, secret),
    };
  }

  return {
    outcome: 'mismatched',
    detail: entry.valid_msg?.trim() || '국세청 등록 정보와 일치하지 않습니다',
  };
}
