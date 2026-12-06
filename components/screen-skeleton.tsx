/**
 * The placeholder every route shows while its server component runs.
 *
 * Deliberately plain, and deliberately the right shape: a title block and a few card
 * outlines at the sizes the real content uses, so the page does not jump when it arrives.
 * The tab bar is rendered by each `loading.tsx` outside this, which is the point — the
 * navigation itself stays on screen and the tab you pressed is already highlighted, so
 * the tap feels answered even though the data is still in flight.
 */
export function ScreenSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col px-5 pb-6 pt-6">
      <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-steel">
        {label}
      </span>
      <div className="mt-2 h-7 w-2/3 animate-pulse rounded-[8px] bg-card" />
      <div className="mt-2 h-4 w-1/3 animate-pulse rounded-[6px] bg-card" />
      <div className="mt-4 flex flex-col gap-1.5">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className="animate-pulse rounded-[16px] border border-line bg-card"
            style={{ height: i === 0 ? 108 : 68, animationDelay: `${i * 90}ms` }}
          />
        ))}
      </div>
    </main>
  );
}
