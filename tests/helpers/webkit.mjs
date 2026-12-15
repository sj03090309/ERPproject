// 사파리 엔진(WebKit)에서만 다른 점을 한곳에 둔다.

// 화면을 옮길 때 끊긴 요청을 WebKit 은 'access control checks' 오류로 남긴다. 서버 조회와 Next.js 의 화면 미리 받기(?_rsc=)만 허용한다.
export const isNavigationAbort = message => /(?:api\/workspace|security_session_touch|rpc\/platform_notice|[?&]_rsc=[\w-]+) due to access control checks\.$/.test(message);

// 리눅스 헤드리스 WebKit 은 View Transition 의 갱신 함수를 제때 부르지 않아 테마가 바뀌지 않을 때가 있다.
// 그 환경에서만 전환 효과를 끄고(reduced motion) 테마 적용 자체를 확인한다. 전환 효과는 나머지 조합이 거친다.
export const themeMotion = engine => engine === 'webkit' && process.platform === 'linux' ? 'reduce' : 'no-preference';
