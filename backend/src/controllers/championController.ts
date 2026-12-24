import { Request, Response } from 'express';
import { query } from '../config/database';
import { teamsFor } from '../data/championTeams';
import {
  CHAMPION_POINTS,
  championWindow,
  isPickingOpen,
  setChampionSwitch,
  switchedOnSeason,
} from '../services/championWindow';
import {
  ChampionError,
  CLOSED_ERROR,
  NO_PICKS_ERROR,
  getDriverOptions,
  getPick,
  getPoulePicks,
  isScored,
  savePick,
  seasonForRead,
} from '../services/championService';
import { resolvePoule } from '../services/pouleScope';
import { GroupError } from '../services/groupService';
import { sendGroupError } from './groupController';

const userIdOf = (req: Request): number => (req as any).userId;
const askedSeason = (raw: unknown): number | undefined =>
  typeof raw === 'string' && /^\d{4}$/.test(raw) ? Number(raw) : undefined;

// Public: whether there is a champion pick to tell visitors about, and for which season.
export const getChampionStatus = async (_req: Request, res: Response) => {
  try {
    res.json({ season: await seasonForRead() });
  } catch (error) {
    console.error('Champion status error:', error);
    res.status(500).json({ error: 'Failed to load the champion picks' });
  }
};

// The caller's own pick, with what there is to choose from. Never anybody else's.
export const getChampion = async (req: Request, res: Response) => {
  try {
    const season = await seasonForRead(askedSeason(req.query.season));
    if (season === null) return res.status(404).json({ error: NO_PICKS_ERROR });
    const window = await championWindow(season);
    res.json({
      season,
      open: await isPickingOpen(season),
      opensAt: window?.opensAt.toISOString() ?? null,
      closesAt: window?.closesAt.toISOString() ?? null,
      pick: await getPick(userIdOf(req), season),
      drivers: await getDriverOptions(season),
      teams: teamsFor(season),
      points: CHAMPION_POINTS,
      scored: await isScored(season),
    });
  } catch (error) {
    console.error('Get champion pick error:', error);
    res.status(500).json({ error: 'Failed to load the champion picks' });
  }
};

// Always for the switched-on season: a request cannot name another.
export const saveChampion = async (req: Request, res: Response) => {
  try {
    const season = await switchedOnSeason();
    if (season === null) return res.status(400).json({ error: CLOSED_ERROR });
    res.json(await savePick(userIdOf(req), season, req.body?.driver, req.body?.team));
  } catch (error) {
    if (error instanceof ChampionError) return res.status(error.status).json({ error: error.message });
    console.error('Save champion pick error:', error instanceof Error ? error.name : 'unknown'); // never the pick
    res.status(500).json({ error: 'Failed to save your champions' });
  }
};

// Everybody's picks in one poule, from the deadline on.
export const getChampionPoule = async (req: Request, res: Response) => {
  try {
    const poule = typeof req.query.poule === 'string' ? req.query.poule : undefined;
    const scope = await resolvePoule(userIdOf(req), poule);
    const season = await seasonForRead(askedSeason(req.query.season));
    if (season === null) return res.status(404).json({ error: NO_PICKS_ERROR });
    const picks = await getPoulePicks(scope.userIds, season);
    res.json({ revealed: picks !== null, scored: await isScored(season), picks: picks ?? [] });
  } catch (error) {
    if (error instanceof GroupError) return sendGroupError(res, error);
    console.error('Get champion picks error:', error);
    res.status(500).json({ error: 'Failed to load the champion picks' });
  }
};

// ---- Pitlane: the season's switch, its window and who has not picked. Never what anybody picked: the
// owner plays too. ----

const championAdminStatus = async () => {
  const newest = (await query('SELECT MAX(season) AS season FROM races')).rows[0].season;
  const season: number | null = newest == null ? null : Number(newest);
  const window = season === null ? null : await championWindow(season);
  const players = (
    await query(
      `SELECT u.nickname, c.user_id IS NOT NULL AS picked FROM users u
       LEFT JOIN season_picks c ON c.user_id = u.id AND c.season = $1
       ORDER BY u.nickname`,
      [season]
    )
  ).rows as Array<{ nickname: string; picked: boolean }>;
  return {
    season,
    on: season !== null && (await switchedOnSeason()) === season,
    hasTeamList: season !== null && teamsFor(season).length > 0,
    opensAt: window?.opensAt.toISOString() ?? null,
    closesAt: window?.closesAt.toISOString() ?? null,
    picked: players.filter((p) => p.picked).length,
    missing: players.filter((p) => !p.picked).map((p) => p.nickname),
  };
};

export const getChampionAdmin = async (_req: Request, res: Response) => {
  try {
    res.json(await championAdminStatus());
  } catch (error) {
    console.error('Champion admin status error:', error);
    res.status(500).json({ error: 'Failed to load the champion picks' });
  }
};

export const setChampionAdmin = async (req: Request, res: Response) => {
  try {
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
    const { season, hasTeamList } = await championAdminStatus();
    if (enabled && season === null) return res.status(400).json({ error: 'There are no races yet' });
    if (enabled && !hasTeamList) return res.status(400).json({ error: `No team list for ${season} yet` });
    await setChampionSwitch(enabled ? season : null);
    res.json(await championAdminStatus());
  } catch (error) {
    console.error('Champion admin switch error:', error);
    res.status(500).json({ error: 'Failed to change the switch' });
  }
};
