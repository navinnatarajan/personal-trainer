import Link from "next/link";

/**
 * Bottom navigation.
 *
 * Sizing is the whole design here, and it was wrong. The previous version was a 10px
 * label with `py-1` inside a `pb-3.5` bar, which made each target roughly 20px tall and
 * put it inside the phone's home-gesture strip — so a tap aimed at a tab frequently
 * triggered the swipe-up-to-close gesture instead. Two fixes, both necessary:
 *
 * - **A 56px target.** Apple asks for 44pt minimum and Android for 48dp; 56 clears both
 *   with room for a mis-aimed thumb, which is what this gets used with.
 * - **`env(safe-area-inset-bottom)` below it.** On a gesture-navigation phone the bottom
 *   ~20px belongs to the system. Padding the bar by the inset lifts every target clear of
 *   it rather than overlapping and losing the race. `max()` keeps a sensible floor on
 *   devices that report no inset. This needs `viewportFit: "cover"` in the root viewport
 *   export, or `env()` resolves to zero and the fix silently does nothing.
 *
 * The label also goes from 10px to 11px with a touch less tracking: at 10px uppercase the
 * words were doing the work of icons without being as quick to read.
 */
export function TabBar({ active }: { active: "lift" | "plan" | "review" | "profile" }) {
  const tabs = [
    { id: "lift", label: "Lift", href: "/" },
    { id: "plan", label: "Plan", href: "/plan" },
    { id: "review", label: "Review", href: "/review" },
    { id: "profile", label: "You", href: "/profile" },
  ] as const;

  return (
    <nav
      className="sticky bottom-0 z-20 grid grid-cols-4 border-t border-line bg-ink px-1"
      style={{
        paddingBottom: "max(10px, env(safe-area-inset-bottom))",
        paddingTop: "4px",
      }}
    >
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={active === t.id ? "page" : undefined}
          className={`flex min-h-[56px] items-center justify-center rounded-[12px] text-center font-sans text-[11px] font-bold uppercase tracking-[0.08em] transition-colors active:bg-card ${
            active === t.id ? "text-sage" : "text-muted"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
