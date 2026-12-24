import { query } from '../config/database';

// Round 1 of 2027 around now, for the champion pick tests: a sprint `hoursToSprint` from now (negative:
// already started), its Grand Prix a day later, and twelve drivers of the season.

export interface ChampionSeason {
  sprintId: number;
  mainId: number;
  drivers: number[];
}

const NAMED = [
  { number: 1, name: 'Lando NORRIS', acronym: 'NOR' },
  { number: 12, name: 'Kimi ANTONELLI', acronym: 'ANT' },
  { number: 3, name: 'Max VERSTAPPEN', acronym: 'VER' },
];

export const seedChampionSeason = async (hoursToSprint: number): Promise<ChampionSeason> => {
  const race = async (name: string, type: 'main' | 'sprint', hours: number): Promise<number> =>
    (
      await query(
        `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
         VALUES (2027, 1, $1, 'Sakhir', 'Bahrain', NOW() + ($2 || ' hours')::interval, $3, 'upcoming') RETURNING id`,
        [name, String(hours), type]
      )
    ).rows[0].id;
  const sprintId = await race('Bahrain Grand Prix Sprint', 'sprint', hoursToSprint);
  const mainId = await race('Bahrain Grand Prix', 'main', hoursToSprint + 24);

  const rest = Array.from({ length: 9 }, (_, i) => ({ number: 20 + i, name: `Driver ${i + 4}`, acronym: `D${i + 4}` }));
  const drivers: number[] = [];
  for (const d of [...NAMED, ...rest]) {
    const row = await query(
      `INSERT INTO drivers (driver_number, name, name_acronym, team, season) VALUES ($1, $2, $3, 'Team', 2027) RETURNING id`,
      [d.number, d.name, d.acronym]
    );
    drivers.push(row.rows[0].id);
  }
  return { sprintId, mainId, drivers };
};

export const addPick = async (
  userId: number,
  driver = 'Lando NORRIS',
  team = 'mclaren',
  season = 2027
): Promise<void> => {
  await query('INSERT INTO season_picks (user_id, season, driver_name, team_key) VALUES ($1, $2, $3, $4)', [
    userId,
    season,
    driver,
    team,
  ]);
};
