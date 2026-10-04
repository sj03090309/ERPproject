# 모아크 · MOARC

기업의 거래 기록과 확인, 증빙 준비를 한 흐름으로 모으는 업무 공간.

- 이름: 모아크 / MOARC
- 설명: 기업 거래 플랫폼
- 문구: 거래부터 증빙까지, 한 흐름으로.
- 심볼: 높이가 다른 세 장의 기록과 하나의 접힌 모서리. 문서 사이의 여백이 M을 암시한다.
- 방향: 잉크색과 청록색, 정돈된 면과 충분한 여백. 숫자와 업무 상태를 우선한다.

## 적용 기준

| 역할 | 색 |
| --- | --- |
| 심볼 잉크 | #233E41 |
| 심볼 청록 | #428979 |
| 기본 동작 | #25685F |
| 선택 배경 | #E7F1EE |
| 본문 | #233247 |
| 업무 배경 | #F3F5F8 |
| 메뉴·상단 바·로그인 패널 바탕 | #233E41 (심볼 잉크) |

한국어 시스템 글꼴을 사용하고, 금액과 수량은 고정폭 숫자로 정렬한다. 로그인에는 큰 심볼, 메뉴에는 작은 심볼과 이름을 사용한다. 차트는 실제 거래 데이터와 상태를 표시하며, 정보가 없을 때는 빈 상태를 표시한다.

## 자산

- 원본(1254px): `public/brand/moarc-profile.png` — 화면에는 직접 쓰지 않는다(800KB).
- 로그인 / 메뉴 / 단독 화면의 심볼: `public/brand/moarc-mark.png` (256px, 약 22KB)
- 홈 화면 아이콘(apple-touch-icon): `public/brand/apple-touch-icon.png` (180px)
- 작은 브라우저 아이콘: `app/icon.svg` (동일한 형태를 단순화한 벡터)
- 제품 이름의 공통 정의: `lib/brand.ts`

화면에 드러나는 이름만 변경한다. 보관함 저장 키와 내보내기 형식의 기존 식별자는 자료 호환성을 위해 유지한다.

## 이미지 제작 기록

내장 image_gen 도구로 제작. 초기 파란 입체 아치가 다른 서비스의 인상을 강하게 준다는 피드백을 반영해 형태와 색을 다시 설계했다.

최종 생성 프롬프트:

```text
Use case: logo-brand redesign.
Asset type: production square app profile icon for MOARC, a Korean business records and transaction platform.
Input image 1 is the CURRENT REJECTED icon to replace. The user says it resembles Toss too closely. DO NOT preserve its blue arches, inflated silhouette, soft 3D blob material, or cobalt palette.
Primary request: redesign into a distinctive, compact symbol of business records coming together. Three substantial flat document panels, with offset heights and a single asymmetric folded corner, arranged into one connected stepped monogram suggesting an abstract M. A clever clear negative-space channel between the record panels. Strong precise geometric silhouette, crisp straight edges with only subtly softened corners. Warm-white tile, near-black ink #233E41 body and one muted jade/teal #428979 front panel or folded tab. Restrained depth only through overlapping planes, almost flat editorial paper construction. Refined, calm, memorable business-software identity.
Composition: ONE icon only, centered with about 16 percent clear space on each side. White opaque square canvas, clean edges. Keep the mark bold enough to read at 24px. No typography.
Avoid: arches, lowercase n, rainbow, blue, shiny 3D, pillow-like inflated objects, heavy shadows, floating spheres, notebook spiral, sparkles, generic AI icons, known company logos, text, numbers, mockup grid, watermark.
```

