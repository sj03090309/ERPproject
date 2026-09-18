'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTransition } from 'react';
import { Button, Input, Select } from '@/components/ui';

export interface FilterSelectSpec {
  name: string;
  label: string;
  options: { value: string; label: string }[];
}

/**
 * 목록 화면의 검색·필터. 상태를 URL 검색 파라미터에만 둔다.
 *
 * 그래야 (1) 새로고침해도 조건이 남고 (2) 링크로 공유할 수 있고
 * (3) 서버 컴포넌트가 그 조건으로 바로 질의할 수 있다.
 *
 * 입력칸은 제어하지 않는다(defaultValue + key). URL 을 유일한 출처로 두면
 * 뒤로가기로 주소가 바뀔 때 입력칸을 되돌리는 동기화 코드가 필요 없다.
 * 검색어는 글자마다 보내지 않고 Enter 로 확정한다 — 타이핑마다 질의하면 느려지고
 * DB 부하만 늘어난다.
 */
export function FilterBar({
  searchPlaceholder = '검색',
  selects = [],
}: {
  searchPlaceholder?: string;
  selects?: FilterSelectSpec[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const currentSearch = params.get('search') ?? '';
  const hasAny = currentSearch !== '' || selects.some((spec) => params.get(spec.name));

  function apply(next: URLSearchParams) {
    // 조건이 좁아지면 뒤 페이지는 빈 화면이 된다. 항상 첫 페이지로 돌아간다.
    next.delete('offset');
    const query = next.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  function setParam(name: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(name, value);
    else next.delete(name);
    apply(next);
  }

  return (
    <div className="mb-3 flex flex-wrap items-end gap-2">
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = String(new FormData(event.currentTarget).get('search') ?? '');
          setParam('search', value.trim());
        }}
      >
        <Input
          name="search"
          key={currentSearch}
          defaultValue={currentSearch}
          placeholder={searchPlaceholder}
          className="w-56"
        />
        <Button type="submit" variant="secondary" disabled={pending}>
          검색
        </Button>
      </form>

      {selects.map((spec) => (
        <Select
          key={spec.name}
          value={params.get(spec.name) ?? ''}
          aria-label={spec.label}
          className="w-auto"
          onChange={(event) => setParam(spec.name, event.target.value)}
        >
          <option value="">{spec.label} 전체</option>
          {spec.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      ))}

      {hasAny ? (
        <Button variant="ghost" onClick={() => apply(new URLSearchParams())} disabled={pending}>
          조건 지우기
        </Button>
      ) : null}
    </div>
  );
}
