/**
 * 체험 모드(/demo)는 `npm run demo`(NEXT_PUBLIC_DEMO_MODE=1)로 내 컴퓨터에서 실행할 때만 열린다.
 * 값이 빌드 때 코드에 박히므로, 이 값 없이 빌드한 운영 배포에서는 /demo 가 없는 주소(404)다.
 */
export const DEMO_ENABLED = process.env.NEXT_PUBLIC_DEMO_MODE === '1';
