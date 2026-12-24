import { query } from '../config/database';
import { teamsFor } from '../data/championTeams';
import { nameKey } from '../utils/driverName';
import { isPickingOpen, picksRevealed, switchedOnSeason } from './championWindow';

// The champion pick (decisions.md, "Champion picks"): one driver and one team per player per season.
// A pick stores who was chosen, by name, not a drivers row: the driver sync may delete a row or give it
// to a newcomer, and the pick must not move with it. Nothing here logs what was picked.

export class ChampionError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) {
    super(message);
  }
}

export const CLOSED_ERROR = 'Champion picks are closed';
export const DRIVER_ERROR = 'Choose a driver of this season';
export const TEAM_ERROR = 'Choose a team of this season';
export const NO_PICKS_ERROR = 'No champion picks';
// What both prediction endpoints answer while the pick is open and missing
export const CHAMPION_REQUIRED_ERROR = 'Pick your champions first';

export interface ChampionPick {
  driver: string;
  team: string;
  teamName: string;
  driverOnGrid: boolean;
  driverPoints: number;
  teamPoints: number;
}

export interface PoulePick {
  userId: number;
  nickname: string;
  avatarUrl: string | null;
  driver: string;
  teamName: string;
  driverPoints: number;
  teamPoints: number;
}

export const teamNameOf = (season: number, key: string): string =>
  teamsFor(season).find((t) => t.key === key)?.name ?? key;

// The season's drivers, each once: one driver can be on two rows (two car numbers).
export const getDriverOptions = async (season: number): Promise<string[]> => {
  const rows = (await query('SELECT name FROM drivers WHERE season = $1 ORDER BY id', [season])).rows;
  const byKey = new Map<string, string>();
  for (const { name } of rows) if (!byKey.has(nameKey(name))) byKey.set(nameKey(name), name);
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
};

export const getPick = async (userId: number, season: number): Promise<ChampionPick | null> => {
  const row = (
    await query(
      'SELECT driver_name, team_key, driver_points, team_points FROM season_picks WHERE user_id = $1 AND season = $2',
      [userId, season]
    )
  ).rows[0];
  if (!row) return null;
  // The drivers table's spelling of today, so a form can preselect it
  const current = (await getDriverOptions(season)).find((name) => nameKey(name) === nameKey(row.driver_name));
  return {
    driver: current ?? row.driver_name,
    team: row.team_key,
    teamName: teamNameOf(season, row.team_key),
    driverOnGrid: current !== undefined,
    driverPoints: row.driver_points,
    teamPoints: row.team_points,
  };
};

export const savePick = async (
  userId: number,
  season: number,
  driver: unknown,
  team: unknown,
  now: Date = new Date()
): Promise<ChampionPick> => {
  if (!(await isPickingOpen(season, now))) throw new ChampionError(CLOSED_ERROR);
  const name =
    typeof driver === 'string'
      ? (await getDriverOptions(season)).find((option) => nameKey(option) === nameKey(driver))
      : undefined;
  if (!name) throw new ChampionError(DRIVER_ERROR);
  const chosen = teamsFor(season).find((t) => t.key === team);
  if (!chosen) throw new ChampionError(TEAM_ERROR);

  await query(
    `INSERT INTO season_picks (user_id, season, driver_name, team_key) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, season) DO UPDATE SET
       driver_name = EXCLUDED.driver_name, team_key = EXCLUDED.team_key, submitted_at = NOW()`,
    [userId, season, name, chosen.key]
  );
  return (await getPick(userId, season))!;
};

// Picking is open and this player has not done it.
export const missingPick = async (userId: number, season: number, now: Date = new Date()): Promise<boolean> =>
  (await isPickingOpen(season, now)) &&
  (await query('SELECT 1 FROM season_picks WHERE user_id = $1 AND season = $2', [userId, season])).rows.length === 0;

// Which season a read is about: the asked one, else the switched-on one, else the newest with picks.
// Null when that season is neither switched on nor has a pick: then there is nothing to show.
export const seasonForRead = async (season?: number): Promise<number | null> => {
  const on = await switchedOnSeason();
  const wanted: number | null =
    season ?? on ?? (await query('SELECT MAX(season) AS season FROM season_picks')).rows[0].season;
  if (wanted == null) return null;
  if (wanted === on) return wanted;
  const hasPicks = (await query('SELECT 1 FROM season_picks WHERE season = $1 LIMIT 1', [wanted])).rows.length > 0;
  return hasPicks ? wanted : null;
};

// The season has been frozen, so champion points are final.
export const isScored = async (season: number): Promise<boolean> =>
  (await query('SELECT 1 FROM season_snapshots WHERE season = $1', [season])).rows.length > 0;

// Everybody's picks within these players, or null before the deadline: nobody reads another's pick
// while it can still be changed.
export const getPoulePicks = async (
  userIds: number[],
  season: number,
  now: Date = new Date()
): Promise<PoulePick[] | null> => {
  if (!(await picksRevealed(season, now))) return null;
  const rows = (
    await query(
      `SELECT p.user_id, u.nickname, u.avatar_url, p.driver_name, p.team_key, p.driver_points, p.team_points
       FROM season_picks p JOIN users u ON u.id = p.user_id
       WHERE p.season = $1 AND p.user_id = ANY($2) ORDER BY u.nickname`,
      [season, userIds]
    )
  ).rows;
  return rows.map((r: any) => ({
    userId: r.user_id,
    nickname: r.nickname,
    avatarUrl: r.avatar_url ?? null,
    driver: r.driver_name,
    teamName: teamNameOf(season, r.team_key),
    driverPoints: r.driver_points,
    teamPoints: r.team_points,
  }));
};
