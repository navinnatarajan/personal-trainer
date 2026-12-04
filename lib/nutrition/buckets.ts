/**
 * Coarse daily logging for protein and calories.
 *
 * The ask, not the maths, is what failed before: one complete day of gram-level nutrition
 * logging in roughly three months. A tap is a different ask. But a tap labelled "80%"
 * moves the arithmetic onto the user — nobody wants to work out 80% of 190 while holding a
 * plate — so every bucket is labelled in the unit the user thinks in.
 *
 * The thresholds come from his own framing: a 190 g target where 160 g is "still good" and
 * 100 g is not. 160 is 84% of 190 and 100 is 53%, which is why "solid" starts at 80%.
 *
 * Buckets are stored as buckets. The midpoint of a range is never persisted as though it
 * were a measurement — a fabricated number that looks precise is worse than a coarse one
 * that admits what it is, and it would make a weekly average a lie. An exact grams field
 * sits alongside for the days anyone wants to be precise, and only that is a number.
 */

export type ProteinBucket = "hit" | "solid" | "low" | "missed";
export type CalorieBucket = "under" | "on_target" | "over";

export const PROTEIN_BUCKETS: ProteinBucket[] = ["hit", "solid", "low", "missed"];
export const CALORIE_BUCKETS: CalorieBucket[] = ["under", "on_target", "over"];

/** Fractions of target where each protein bucket begins. */
const PROTEIN_FLOOR: Record<ProteinBucket, number> = {
  hit: 1,
  solid: 0.8,
  low: 0.6,
  missed: 0,
};

export interface BucketOption<B> {
  bucket: B;
  /** Short name for the button. */
  label: string;
  /** The range in real units, e.g. "152-189 g". This is what makes it tappable. */
  range: string;
}

/**
 * The four protein buttons for a given target, labelled in grams.
 *
 * Rounded to the nearest 5 g: a boundary of 152 g implies a precision that an eyeballed
 * day does not have, and 150 reads as a threshold rather than a calculation.
 */
export function proteinOptions(targetG: number): BucketOption<ProteinBucket>[] {
  const at = (f: number) => Math.round((targetG * f) / 5) * 5;
  const hit = at(1);
  const solid = at(PROTEIN_FLOOR.solid);
  const low = at(PROTEIN_FLOOR.low);
  return [
    { bucket: "hit", label: "Hit it", range: `${hit} g or more` },
    { bucket: "solid", label: "Solid", range: `${solid}-${hit - 1} g` },
    { bucket: "low", label: "Low", range: `${low}-${solid - 1} g` },
    { bucket: "missed", label: "Missed", range: `under ${low} g` },
  ];
}

/** Which bucket an exact gram figure falls into, for the days it is typed in. */
export function proteinBucketFor(grams: number, targetG: number): ProteinBucket {
  const f = targetG > 0 ? grams / targetG : 0;
  if (f >= PROTEIN_FLOOR.hit) return "hit";
  if (f >= PROTEIN_FLOOR.solid) return "solid";
  if (f >= PROTEIN_FLOOR.low) return "low";
  return "missed";
}

/**
 * The three calorie buttons for a given target, labelled in kcal.
 *
 * Three rather than four, and symmetric rather than graded, because calories are
 * directional in a way protein is not: more protein is fine, more calories is not, and
 * what matters is which side of the target the day fell on. A tolerance of 200 kcal is
 * narrower than the error on any un-weighed estimate, so the buckets are honest about
 * being a direction rather than a measurement.
 */
const CALORIE_TOLERANCE = 200;

export function calorieOptions(targetKcal: number): BucketOption<CalorieBucket>[] {
  const lo = Math.round((targetKcal - CALORIE_TOLERANCE) / 50) * 50;
  const hi = Math.round((targetKcal + CALORIE_TOLERANCE) / 50) * 50;
  return [
    { bucket: "under", label: "Under", range: `below ${lo}` },
    { bucket: "on_target", label: "About right", range: `${lo}-${hi}` },
    { bucket: "over", label: "Over", range: `above ${hi}` },
  ];
}

export function calorieBucketFor(kcal: number, targetKcal: number): CalorieBucket {
  if (kcal < targetKcal - CALORIE_TOLERANCE) return "under";
  if (kcal > targetKcal + CALORIE_TOLERANCE) return "over";
  return "on_target";
}

/* ------------------------------------------------------------------ *
 * Targets
 * ------------------------------------------------------------------ */

export type DayType = "rest" | "gym" | "sport";

/** Activity multipliers on BMR, by what was actually logged for the day. */
const DAY_MULTIPLIER: Record<DayType, number> = {
  rest: 1.3,
  gym: 1.45,
  sport: 1.65,
};

/**
 * Mifflin-St Jeor. Returns null when the profile lacks what the formula needs, rather
 * than substituting a population average and presenting it as this person's number.
 */
export function bmrKcal(p: {
  weightLbs: number | null;
  heightIn: number | null;
  birthYear: number | null;
  sex: string | null;
  asOfYear: number;
}): number | null {
  if (p.weightLbs === null || p.heightIn === null || p.birthYear === null) return null;
  if (p.sex !== "male" && p.sex !== "female") return null;
  const kg = p.weightLbs / 2.20462;
  const cm = p.heightIn * 2.54;
  const age = p.asOfYear - p.birthYear;
  const base = 10 * kg + 6.25 * cm - 5 * age;
  return Math.round(base + (p.sex === "male" ? 5 : -161));
}

/**
 * Maintenance for a day type, and a target that sits under it.
 *
 * The deficit is deliberately shallow — 250 kcal on a rest day, 130 on a training day.
 * Both of his goals are live at once, and a steeper deficit buys fat loss by giving up the
 * muscle gain. The honest calibration is the weight trend over three weeks, not this
 * arithmetic, which is why the dashboard shows the trend next to the target.
 */
const DEFICIT: Record<DayType, number> = { rest: 250, gym: 130, sport: 100 };

export function calorieTarget(
  bmr: number | null,
  day: DayType,
): { maintenance: number; target: number } | null {
  if (bmr === null) return null;
  const maintenance = Math.round(bmr * DAY_MULTIPLIER[day] / 50) * 50;
  return { maintenance, target: Math.round((maintenance - DEFICIT[day]) / 50) * 50 };
}

/** Protein target: 1 g per lb of bodyweight, the usual figure for training in a deficit. */
export function proteinTargetG(weightLbs: number | null): number | null {
  if (weightLbs === null || weightLbs <= 0) return null;
  return Math.round(weightLbs / 5) * 5;
}
