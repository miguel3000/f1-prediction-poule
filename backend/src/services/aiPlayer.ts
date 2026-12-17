import { query } from '../config/database';

// The AI player is an ordinary account with this name. It picks just before the start through the
// player API, so it gets no mail that would show or ask for its pick (scripts/gaston/ drives it).

/**
 * The AI player's account: the oldest one whose nickname starts with its name, so a namesake who
 * signs up later never takes its place. null while there is none.
 */
export const aiPlayerId = async (): Promise<number | null> => {
  const result = await query(`SELECT id FROM users WHERE nickname ILIKE 'Gaston Mazzacane%' ORDER BY id LIMIT 1`);
  return result.rows[0]?.id ?? null;
};
