import { query } from '../config/database';
import { openingMoment } from './predictionWindow';
import { predictionLockTime } from '../utils/predictionLock';

// When the champion pick can be made (decisions.md, "Champion picks"): from the moment the season opens
// for predictions, 3 days before the first Grand Prix, until the first lock of that weekend. And only
// for the season the owner switched on, so a switch left on never opens the next year's window.

export const CHAMPION_POINTS = { driver: 100, team: 50 } as const;

const SWITCH_SETTING = 'champion_pick_season';

export interface ChampionWindow {
  opensAt: Date;
  closesAt: Date;
}

// Null until the first Grand Prix of the season is in the calendar.
export const championWindow = async (season: number): Promise<ChampionWindow | null> => {
  const races = (
    await query('SELECT race_type, race_date FROM races WHERE season = $1 AND round = 1 ORDER BY race_date', [season])
  ).rows as Array<{ race_type: string; race_date: Date }>;
  const main = races.find((r) => r.race_type === 'main');
  if (!main) return null;
  return {
    opensAt: openingMoment(new Date(main.race_date)),
    closesAt: predictionLockTime(races[0].race_date), // the sprint, where there is one
  };
};

export const switchedOnSeason = async (): Promise<number | null> => {
  const value = (await query('SELECT value FROM app_settings WHERE key = $1', [SWITCH_SETTING])).rows[0]?.value;
  return value ? Number(value) : null;
};

export const setChampionSwitch = async (season: number | null): Promise<void> => {
  await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [SWITCH_SETTING, season === null ? '' : String(season)]
  );
};

export const isPickingOpen = async (season: number, now: Date = new Date()): Promise<boolean> => {
  if ((await switchedOnSeason()) !== season) return false;
  const window = await championWindow(season);
  return window !== null && now >= window.opensAt && now < window.closesAt;
};

// Other players' picks may be read from the deadline on, switched on or not.
export const picksRevealed = async (season: number, now: Date = new Date()): Promise<boolean> => {
  const window = await championWindow(season);
  return window !== null && now >= window.closesAt;
};
