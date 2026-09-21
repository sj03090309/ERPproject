export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse">
      <span className="sr-only">화면을 불러오는 중입니다.</span>
      <div className="h-9 w-40 rounded-xl bg-line" />
      <div className="mt-3 h-5 w-full max-w-xl rounded-lg bg-line/70" />
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        <div className="h-28 rounded-[18px] bg-line/70" />
        <div className="h-28 rounded-[18px] bg-line/70" />
        <div className="h-28 rounded-[18px] bg-line/70" />
      </div>
      <div className="mt-5 h-72 rounded-[18px] bg-line/70" />
    </div>
  );
}
