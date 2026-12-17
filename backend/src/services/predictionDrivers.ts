import { query } from '../config/database';

// Which drivers a prediction may name. Scoring judges each position on its own (utils/scoring.ts), so
// one driver in three positions would score for all three. The web form cannot send that; a hand-made
// request can, so both prediction endpoints check it here.

// Names no driver: what a player picked must not show up in a log or an error before the lock.
export const INVALID_POSITIONS_ERROR =
  'Each position needs a different driver of this season. Reload the page and pick again.';

// Driver rows are per season, so the same person has another id in another year.
export const getSeasonDriverIds = async (season: number): Promise<Set<number>> => {
  const result = await query('SELECT id FROM drivers WHERE season = $1', [season]);
  return new Set(result.rows.map((r: any) => r.id));
};

export const areDifferentDrivers = (ids: number[], seasonDriverIds: Set<number>): boolean =>
  new Set(ids).size === ids.length && ids.every((id) => seasonDriverIds.has(id));
