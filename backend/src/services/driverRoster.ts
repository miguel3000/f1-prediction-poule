import { getClient, query } from '../config/database';
import * as openF1Service from './openF1Service';
import type { OpenF1Driver, OpenF1Meeting, OpenF1Session } from './openF1Service';
import { isTesting } from './calendarLoad';

// The drivers of a season, from OpenF1.
//
// OpenF1 only knows who is in a car once a session has run: it has the calendar of a season months
// ahead (see calendarLoad.ts) but no entry list until the first practice. So the roster of a season is
//   1. the entry list of the latest finished session of that season's Grand Prix weekends, or, while
//      the season has not started,
//   2. the previous season's last entry list, carried over (provisional: moves and rookies are not in it).
// Testing never counts: a team may run one car a day, so a testing day does not list every driver.

export interface RosterDriver {
  number: number;
  name: string;
  nameAcronym: string;
  team: string;
  nationality: string | null;
  imageUrl: string | null;
}

export type RosterSource = 'season' | 'carried_over' | 'none';

export interface Roster {
  source: RosterSource;
  fromSeason: number; // the season whose entry list this is (the one asked for, unless carried over)
  drivers: RosterDriver[];
}

export interface RosterDeps {
  now?: Date;
  meetings: (year: number) => Promise<OpenF1Meeting[]>;
  sessions: (year: number) => Promise<OpenF1Session[]>;
  drivers: (sessionKey: number) => Promise<OpenF1Driver[]>;
}

// A session with no data yet is rarely the newest one that ended; look back a few before giving up.
const SESSIONS_TO_TRY = 3;

const toRosterDriver = (d: OpenF1Driver): RosterDriver => ({
  number: d.driver_number,
  name: d.full_name,
  nameAcronym: d.name_acronym,
  team: d.team_name,
  nationality: d.country_code ?? null,
  imageUrl: d.headshot_url || null,
});

const latestEntryList = async (year: number, deps: RosterDeps, now: Date): Promise<RosterDriver[]> => {
  const meetings = await deps.meetings(year);
  if (meetings.length === 0) return [];
  const grandPrix = new Set(meetings.filter((m) => !isTesting(m) && !m.is_cancelled).map((m) => m.meeting_key));
  const finished = (await deps.sessions(year))
    .filter((s) => grandPrix.has(s.meeting_key) && !s.is_cancelled && Date.parse(s.date_end) <= now.getTime())
    .sort((a, b) => Date.parse(b.date_start) - Date.parse(a.date_start));
  for (const s of finished.slice(0, SESSIONS_TO_TRY)) {
    const list = await deps.drivers(s.session_key);
    if (list.length > 0) return list.map(toRosterDriver);
  }
  return [];
};

export const loadRoster = async (season: number, deps: RosterDeps = realDeps): Promise<Roster> => {
  const now = deps.now ?? new Date();
  const own = await latestEntryList(season, deps, now);
  if (own.length > 0) return { source: 'season', fromSeason: season, drivers: own };
  const before = await latestEntryList(season - 1, deps, now);
  if (before.length > 0) return { source: 'carried_over', fromSeason: season - 1, drivers: before };
  return { source: 'none', fromSeason: season, drivers: [] };
};

// OpenF1 answers a query with no rows with HTTP 404: "nothing yet", not an error. It also allows only a
// few calls a second, so the real calls are spaced.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const orNothing = <A extends unknown[], T>(call: (...args: A) => Promise<T[]>) => async (...args: A): Promise<T[]> => {
  await sleep(300);
  try {
    return await call(...args);
  } catch (error: any) {
    if (error?.response?.status === 404) return [];
    throw error;
  }
};
const realDeps: RosterDeps = {
  meetings: orNothing(openF1Service.getMeetings),
  sessions: orNothing(openF1Service.getYearSessions),
  drivers: orNothing(openF1Service.getDrivers),
};

// ---- Saving ----------------------------------------------------------------------------------

// A grid is 20 to 22 cars. A shorter list is a session that did not list everybody, never a reason to
// remove a driver.
const COMPLETE_GRID = 18;

// A driver is the person, not the number on the car: predictions point at his row. Names are compared
// without capitals and accents ("CAMARA" and "Câmara" are one driver).
const nameKey = (name: string): string => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toUpperCase().trim();

// Gives the season's rows the car numbers of this list (a champion handing back #1, say), so the rows
// keep their ids. In two steps, inside one transaction, because two drivers may swap numbers.
// Left alone: a driver with a stored result, grid or qualifying time, because results are matched by
// the number he had then (a reserve can drive for two teams under two numbers), and a number held by a
// driver who is not moving.
const renumber = async (season: number, roster: RosterDriver[]): Promise<void> => {
  const rows = (
    await query(
      `SELECT d.id, d.driver_number, d.name,
              (EXISTS (SELECT 1 FROM race_results WHERE driver_id = d.id)
               OR EXISTS (SELECT 1 FROM sprint_results WHERE driver_id = d.id)
               OR EXISTS (SELECT 1 FROM qualifying_results WHERE driver_id = d.id)
               OR EXISTS (SELECT 1 FROM starting_grid WHERE driver_id = d.id)) AS has_raced
       FROM drivers d WHERE d.season = $1 ORDER BY d.id`,
      [season]
    )
  ).rows;
  const wanted = new Map(roster.map((d) => [nameKey(d.name), d.number]));
  let moves = rows
    .filter((r: any) => !r.has_raced)
    .map((r: any) => ({ id: r.id as number, from: r.driver_number as number, to: wanted.get(nameKey(r.name)) }))
    .filter((m): m is { id: number; from: number; to: number } => m.to !== undefined && m.to !== m.from)
    .filter((m, i, all) => all.findIndex((other) => other.to === m.to) === i); // one row per number

  // Only into numbers that are free or are being given up by another move
  for (;;) {
    const moving = new Set(moves.map((m) => m.id));
    const taken = new Set(rows.filter((r: any) => !moving.has(r.id)).map((r: any) => r.driver_number));
    const possible = moves.filter((m) => !taken.has(m.to));
    if (possible.length === moves.length) break;
    moves = possible;
  }
  if (moves.length === 0) return;

  const client = await getClient();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE drivers SET driver_number = -id WHERE id = ANY($1)', [moves.map((m) => m.id)]);
    for (const m of moves) {
      await client.query('UPDATE drivers SET driver_number = $1 WHERE id = $2', [m.to, m.id]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// The numbers an existing driver already has, for a list that cannot be trusted on numbers.
const keepKnownNumbers = async (season: number, roster: RosterDriver[]): Promise<RosterDriver[]> => {
  const rows = (await query('SELECT driver_number, name FROM drivers WHERE season = $1', [season])).rows;
  const known = new Map<string, number>(rows.map((r: any) => [nameKey(r.name), r.driver_number]));
  return roster.map((d) => ({ ...d, number: known.get(nameKey(d.name)) ?? d.number }));
};

// `carNumbers` says the list is the season's own entry list, so its numbers are the ones on the cars.
// A list carried over from last season, or Jolpi's "permanent numbers", never renumbers a driver.
export const saveRoster = async (
  season: number,
  list: RosterDriver[],
  { carNumbers = true }: { carNumbers?: boolean } = {}
): Promise<{ saved: number; removed: number }> => {
  if (carNumbers) await renumber(season, list);
  const roster = carNumbers ? list : await keepKnownNumbers(season, list);

  // What an earlier season knows about a driver that this source does not say (nationality), by name
  // in capitals: Jolpi writes "Lando Norris", OpenF1 "Lando NORRIS".
  const earlier = await query(
    `SELECT DISTINCT ON (UPPER(name)) UPPER(name) AS name_key, nationality
     FROM drivers WHERE season < $1 AND nationality IS NOT NULL
     ORDER BY UPPER(name), season DESC`,
    [season]
  );
  const knownNationality = new Map<string, string>(earlier.rows.map((r: any) => [r.name_key, r.nationality]));

  for (const d of roster) {
    await query(
      `INSERT INTO drivers (driver_number, name, name_acronym, team, nationality, image_url, season)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (driver_number, season) DO UPDATE SET
         name = EXCLUDED.name,
         name_acronym = EXCLUDED.name_acronym,
         team = EXCLUDED.team,
         nationality = COALESCE(drivers.nationality, EXCLUDED.nationality),
         image_url = COALESCE(EXCLUDED.image_url, drivers.image_url)`,
      [d.number, d.name, d.nameAcronym, d.team, d.nationality ?? knownNationality.get(d.name.toUpperCase()) ?? null, d.imageUrl, season]
    );
  }

  let removed = 0;
  if (roster.length >= COMPLETE_GRID) {
    // Whoever the season's list no longer has (a driver who left over the winter), unless something
    // refers to him: a prediction, or a stored result, grid or exclusion, which would go with him.
    const gone = await query(
      `DELETE FROM drivers d
       WHERE d.season = $1 AND d.driver_number <> ALL($2::int[])
         AND NOT EXISTS (SELECT 1 FROM predictions p WHERE d.id IN
              (p.position_1, p.position_2, p.position_3, p.position_4, p.position_5,
               p.position_6, p.position_7, p.position_8, p.position_9, p.position_10, p.dnf_pick))
         AND NOT EXISTS (SELECT 1 FROM sprint_predictions p WHERE d.id IN
              (p.position_1, p.position_2, p.position_3, p.position_4, p.position_5, p.position_6, p.position_7, p.position_8))
         AND NOT EXISTS (SELECT 1 FROM race_results WHERE driver_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM sprint_results WHERE driver_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM qualifying_results WHERE driver_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM starting_grid WHERE driver_id = d.id)
         AND NOT EXISTS (SELECT 1 FROM driver_exclusions WHERE driver_id = d.id OR replaced_by_driver_id = d.id)
       RETURNING d.id`,
      [season, roster.map((d) => d.number)]
    );
    removed = gone.rowCount ?? 0;
  }

  return { saved: roster.length, removed };
};
