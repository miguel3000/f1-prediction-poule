import { query } from '../config/database';
import { teamsFor } from '../data/championTeams';
import { nameKey } from '../utils/driverName';
import { CHAMPION_POINTS, picksRevealed } from './championWindow';
import { ChampionError, teamNameOf } from './championService';
import { getFinalStandings, FinalStandings } from './jolpiService';

// What the champion picks pay, worked out at the season freeze (decisions.md, "Champion picks"). The
// final standings come from Jolpi. A driver or team that cannot be matched for certain is refused,
// never guessed, and the owner names it with a flag.

export interface ChampionOverrides {
  driver?: string[]; // one driver; more names are other spellings of the same one
  team?: string; // a key of data/championTeams
}

export interface Champions {
  driverNames: string[];
  teamKey: string;
}

export type ChampionScores = Map<number, { driver: number; team: number }>;
export type StandingsSource = (season: number) => Promise<FinalStandings>;

interface GridDriver {
  name: string;
  name_acronym: string | null;
}

const NAME_THEM = 'Try again later, or name the champions with --champion-driver and --champion-team';

const sharesFamilyName = (name: string, family: string): boolean =>
  nameKey(name) === family || nameKey(name).endsWith(` ${family}`);

// The two sources spell names differently ("Kimi ANTONELLI" and "Andrea Kimi Antonelli"), so the family
// name decides, and the three-letter code between drivers who share it.
export const matchChampionDriver = (
  champion: { givenName: string; familyName: string; code?: string },
  grid: GridDriver[]
): string | null => {
  const family = nameKey(champion.familyName);
  let found = grid.filter((d) => sharesFamilyName(d.name, family));
  if (found.length > 1) found = found.filter((d) => d.name_acronym === champion.code);
  const names = new Set(found.map((d) => d.name));
  return names.size === 1 ? [...names][0] : null;
};

const picksOf = async (season: number) =>
  (await query('SELECT user_id, driver_name, team_key FROM season_picks WHERE season = $1', [season])).rows as Array<{
    user_id: number;
    driver_name: string;
    team_key: string;
  }>;

const gridOf = async (season: number): Promise<GridDriver[]> =>
  (await query('SELECT name, name_acronym FROM drivers WHERE season = $1', [season])).rows;

const readStandings = async (season: number, standings: StandingsSource): Promise<FinalStandings> => {
  try {
    return await standings(season);
  } catch (error) {
    const why = error instanceof Error ? error.message : 'unknown error';
    throw new ChampionError(`Could not read Jolpi's final standings (${why}). ${NAME_THEM}`);
  }
};

// Standings that have not caught up with the last race would crown the wrong champion.
const mustReach = (round: number, last: number) => {
  if (round < last) throw new ChampionError(`Jolpi's standings stop at round ${round} of ${last}. ${NAME_THEM}`);
};

const resolveChampions = async (season: number, overrides: ChampionOverrides, standings: StandingsSource) => {
  const grid = await gridOf(season);
  const picks = await picksOf(season);
  const table = overrides.driver && overrides.team ? null : await readStandings(season, standings);
  const lastRound = Number(
    (await query(`SELECT MAX(round) AS round FROM races WHERE season = $1 AND race_type IS DISTINCT FROM 'sprint'`, [season]))
      .rows[0].round
  );

  let driverNames: string[];
  let driverSource = 'named by --champion-driver';
  if (overrides.driver) {
    const known = new Set([...grid.map((d) => d.name), ...picks.map((p) => p.driver_name)].map(nameKey));
    const unknown = overrides.driver.filter((name) => !known.has(nameKey(name)));
    if (unknown.length) {
      throw new ChampionError(`No driver or pick is called ${unknown.join(', ')}. Check --champion-driver`);
    }
    driverNames = overrides.driver;
  } else {
    mustReach(table!.driverRound, lastRound);
    const champion = table!.driver;
    const match = champion ? matchChampionDriver(champion, grid) : null;
    if (!champion || !match) {
      const who = champion ? `${champion.givenName} ${champion.familyName}` : 'the champion';
      throw new ChampionError(`Cannot tell which of our drivers is ${who}. Name them with --champion-driver`);
    }
    // A pick under a name that is no longer on the grid, with the same family name, is probably an older
    // spelling: paying it nothing without a word would be wrong
    const family = nameKey(champion.familyName);
    const onGrid = new Set(grid.map((d) => nameKey(d.name)));
    const strays = [
      ...new Set(
        picks.map((p) => p.driver_name).filter((n) => !onGrid.has(nameKey(n)) && sharesFamilyName(n, family))
      ),
    ];
    if (strays.length) {
      throw new ChampionError(
        `Picks also name ${strays.join(', ')}. If that is ${match}, name both with --champion-driver "${[match, ...strays].join(',')}"`
      );
    }
    driverNames = [match];
    driverSource = `${champion.givenName} ${champion.familyName} (Jolpi)`;
  }

  let teamKey = overrides.team ?? '';
  let teamSource = 'named by --champion-team';
  if (!overrides.team) {
    mustReach(table!.teamRound, lastRound);
    teamKey = table!.teamId ?? '';
    teamSource = `${teamKey} (Jolpi)`;
  }
  if (!teamsFor(season).some((t) => t.key === teamKey)) {
    throw new ChampionError(`"${teamKey}" is not one of the ${season} teams. Name it with --champion-team`);
  }

  return { driverNames, teamKey, driverSource, teamSource };
};

export const findChampions = async (
  season: number,
  overrides: ChampionOverrides = {},
  standings: StandingsSource = getFinalStandings
): Promise<Champions> => {
  const { driverNames, teamKey } = await resolveChampions(season, overrides, standings);
  return { driverNames, teamKey };
};

// What every pick of the season is worth, the wrong ones (zero) included.
export const scoreChampions = async (season: number, champions: Champions): Promise<ChampionScores> => {
  const winners = new Set(champions.driverNames.map(nameKey));
  return new Map(
    (await picksOf(season)).map((p) => [
      p.user_id,
      {
        driver: winners.has(nameKey(p.driver_name)) ? CHAMPION_POINTS.driver : 0,
        team: p.team_key === champions.teamKey ? CHAMPION_POINTS.team : 0,
      },
    ])
  );
};

const counted = (values: string[]): Array<[string, number]> =>
  [...values.reduce((all, v) => all.set(v, (all.get(v) ?? 0) + 1), new Map<string, number>())].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );

// What the dry run of the season freeze prints. The owner runs it and plays too, so before the deadline
// it names no pick and computes no points.
export const championReport = async (
  season: number,
  overrides: ChampionOverrides = {},
  standings: StandingsSource = getFinalStandings
): Promise<{ lines: string[]; scores?: ChampionScores }> => {
  const picks = await picksOf(season);
  if (picks.length === 0) return { lines: [] };
  if (!(await picksRevealed(season))) {
    return { lines: ['Champion picks stay hidden until the deadline; no champion points are computed.'] };
  }

  const onGrid = new Set((await gridOf(season)).map((d) => nameKey(d.name)));
  const lines = [
    'Drivers picked:',
    ...counted(picks.map((p) => p.driver_name)).map(
      ([name, n]) => `  ${name}: ${n}${onGrid.has(nameKey(name)) ? '' : '  (not on the grid)'}`
    ),
    'Teams picked:',
    ...counted(picks.map((p) => p.team_key)).map(([key, n]) => `  ${teamNameOf(season, key)}: ${n}`),
  ];
  try {
    const champions = await resolveChampions(season, overrides, standings);
    lines.push(`Drivers' champion: ${champions.driverSource} -> ${champions.driverNames.join(', ')}`);
    lines.push(`Constructors' champion: ${champions.teamSource} -> ${teamNameOf(season, champions.teamKey)}`);
    return { lines, scores: await scoreChampions(season, champions) };
  } catch (error) {
    if (!(error instanceof ChampionError)) throw error;
    return { lines: [...lines, error.message] };
  }
};
