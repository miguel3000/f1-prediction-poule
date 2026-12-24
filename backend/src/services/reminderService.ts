import { query } from '../config/database';
import { aiPlayerId } from './aiPlayer';
import { isPickingOpen } from './championWindow';

export interface UnpredictedUser {
  id: number;
  nickname: string;
  email: string;
  language: string | null;
}

/**
 * Everyone without a prediction for this race or sprint. The AI player is left out: it picks in the
 * last quarter of an hour, so an hour before the start it never has one.
 */
export const usersMissingPrediction = async (raceId: number, isSprint: boolean): Promise<UnpredictedUser[]> => {
  const table = isSprint ? 'sprint_predictions' : 'predictions';
  const result = await query(
    `SELECT u.id, u.nickname, u.email, u.language
     FROM users u
     WHERE u.id IS DISTINCT FROM $2
       AND NOT EXISTS (
         SELECT 1 FROM ${table} p WHERE p.user_id = u.id AND p.race_id = $1
       )`,
    [raceId, await aiPlayerId()]
  );
  return result.rows;
};

// Who still has to pick champions while that is open: their race reminder says it comes first.
export const usersMissingChampion = async (season: number): Promise<Set<number>> => {
  if (!(await isPickingOpen(season))) return new Set();
  const result = await query(
    'SELECT u.id FROM users u WHERE NOT EXISTS (SELECT 1 FROM season_picks c WHERE c.user_id = u.id AND c.season = $1)',
    [season]
  );
  return new Set(result.rows.map((r: any) => r.id));
};
