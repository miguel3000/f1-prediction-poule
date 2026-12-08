import { Request, Response } from 'express';
import { getMyRecap, getShowcase, seasonJustEnded } from '../services/seasonRecapService';

// The frozen end of a season (decisions.md, "Season wrap-up").

// Public, and deliberately only the year: the logged-out homepage says which season is over.
export const getLatestSeason = async (_req: Request, res: Response) => {
  try {
    res.json({ season: await seasonJustEnded() });
  } catch (error) {
    console.error('Season recap latest error:', error);
    res.status(500).json({ error: 'Failed to get the season' });
  }
};

export const getSeasonShowcase = async (req: Request, res: Response) => {
  try {
    res.json(await getShowcase((req as any).userId));
  } catch (error) {
    console.error('Season recap showcase error:', error);
    res.status(500).json({ error: 'Failed to get the season' });
  }
};

export const getOwnRecap = async (req: Request, res: Response) => {
  try {
    const season = /^\d{4}$/.test(req.params.season) ? Number(req.params.season) : null;
    const recap = season === null ? null : await getMyRecap((req as any).userId, season);
    if (!recap) return res.status(404).json({ error: 'There is no recap for you for that season' });
    res.json(recap);
  } catch (error) {
    console.error('Season recap error:', error);
    res.status(500).json({ error: 'Failed to get your recap' });
  }
};
