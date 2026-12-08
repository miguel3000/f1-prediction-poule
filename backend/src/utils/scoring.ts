export type PickHit = 'exact' | 'near' | 'miss';

// The scoring rule for one pick, in one place: the driver finished exactly where predicted (full
// points), one place off (half the points of the predicted position) or anything else, including
// finishing outside the scored positions (nothing). `actualPosition` is undefined when the driver
// is not in the results at all.
export const judgePick = (
  predictedPosition: number,
  actualPosition: number | undefined,
  scoredPositions: number
): PickHit => {
  if (actualPosition === undefined || actualPosition > scoredPositions) return 'miss';
  const difference = Math.abs(predictedPosition - actualPosition);
  return difference === 0 ? 'exact' : difference === 1 ? 'near' : 'miss';
};

const MAIN_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const SPRINT_POINTS = [8, 7, 6, 5, 4, 3, 2, 1];

// What one marked pick scored: the points of the predicted position, half (rounded) for one place off.
export const pickPoints = (predictedPosition: number, hit: PickHit | null, scoredPositions: number): number => {
  const base = (scoredPositions === SPRINT_POINTS.length ? SPRINT_POINTS : MAIN_POINTS)[predictedPosition - 1] ?? 0;
  return hit === 'exact' ? base : hit === 'near' ? Math.round(base * 0.5) : 0;
};
