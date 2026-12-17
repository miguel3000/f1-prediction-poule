import { query } from '../config/database';

// The AI player is an ordinary account with this name. It picks just before the start through the
// player API, so it gets no mail that would show or ask for its pick (scripts/gaston/ drives it).

const AI_NICKNAME = 'gaston mazzacane -ai-';

/**
 * The AI player's account. Nicknames can be changed from the profile, but not into one that is taken,
 * so whoever holds exactly this name is him, whatever others call themselves. Should his own be
 * spelled differently, the oldest account whose nickname starts with his name counts. null while
 * there is none.
 */
export const aiPlayerId = async (): Promise<number | null> => {
  const result = await query(
    `SELECT id FROM users WHERE nickname ILIKE 'Gaston Mazzacane%'
     ORDER BY (LOWER(nickname) = $1) DESC, id LIMIT 1`,
    [AI_NICKNAME]
  );
  return result.rows[0]?.id ?? null;
};
