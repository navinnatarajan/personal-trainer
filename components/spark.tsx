import { chartBounds, plotPoints } from "@/lib/lift/review";

/**
 * A sparkline of top-set weight, oldest to newest.
 *
 * This is what makes a negative delta readable. The real Lat Pulldown history runs 145,
 * 150, 150, 155, 120, 140, 140, 140 — "down 5 since August" is arithmetically true and
 * tells you nothing; the shape tells you there was a layoff and a rebuild. The peak is
 * marked for the same reason: it is where the lift is heading back to.
 */
export function Spark({
  series,
  peak,
  height = 30,
}: {
  series: Array<{ date: string; weight: number }>;
  peak: number | null;
  height?: number;
}) {
  if (series.length < 2) {
    return (
      <div
        className="flex items-center justify-center font-mono text-[9px] text-steel"
        style={{ height }}
      >
        {series.length === 1 ? "first session" : "no history"}
      </div>
    );
  }

  const W = 100;
  const H = height;
  const values = series.map((p) => p.weight);
  // Null only when there is nothing to plot, which the guard above already excluded.
  const b = chartBounds(values, 5);
  if (!b) return null;
  const pts = plotPoints(values, b, W, H);
  const last = series[series.length - 1];
  const lastX = W;
  const lastY = H - ((last.weight - b.lo) / Math.max(1, b.hi - b.lo)) * H;
  const peakY =
    peak !== null ? H - ((peak - b.lo) / Math.max(1, b.hi - b.lo)) * H : null;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="w-full"
      style={{ height }}
      aria-hidden="true"
    >
      {peakY !== null && peak !== last.weight && (
        <line
          x1="0"
          x2={W}
          y1={peakY}
          y2={peakY}
          stroke="currentColor"
          strokeWidth="0.5"
          strokeDasharray="2 2"
          className="text-steel"
          vectorEffect="non-scaling-stroke"
        />
      )}
      <polyline
        points={pts}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="text-sage"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={lastX} cy={lastY} r="2.5" className="fill-bone" />
    </svg>
  );
}
