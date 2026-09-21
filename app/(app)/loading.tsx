export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="skeleton-stack">
      <span className="sr-only">화면을 불러오는 중입니다.</span>
      <div className="skeleton h-9 w-40 rounded-xl" />
      <div className="skeleton mt-3 h-5 w-full max-w-xl rounded-lg" />
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="skeleton h-28 rounded-[18px]" />
        <div className="skeleton h-28 rounded-[18px]" />
        <div className="skeleton h-28 rounded-[18px]" />
      </div>
      <div className="skeleton mt-5 h-72 rounded-[18px]" />
    </div>
  );
}
