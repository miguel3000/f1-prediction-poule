import { query, getClient } from '../config/database';
import { getRaceTotals, getSeasonTotals } from './seasonPoints';
import { ChampionOverrides, ChampionScores, StandingsSource, findChampions, scoreChampions } from './championScoring';
import { picksRevealed } from './championWindow';
import { teamNameOf } from './championService';
import { getPlayerPage, PageRace } from './playerPredictionsService';
import { pickPoints } from '../utils/scoring';
import { predictionLockMinutes } from '../utils/predictionLock';
import { aiPlayerId } from './aiPlayer';

// The end of a season (decisions.md, "Season wrap-up"): final ranks, each player's recap numbers and
// the four season awards, computed once and frozen. Live standings keep moving (new sign-ups, a poule
// switch, a deleted account); the podium, the recap page and the recap mail read the frozen copy so
// they always agree. Every pick is judged by the player page, so a recap cannot contradict it.

export class SeasonRecapError extends Error {}

export const AWARD_KEYS = ['race_of_season', 'sharpshooter', 'race_pace', 'winner_caller'] as const;
export type AwardKey = (typeof AWARD_KEYS)[number];

export const AWARD_MIN_PREDICTIONS = 5; // sharpshooter: share of exact positions
export const AWARD_MIN_RACES = 5; // race pace: average per Grand Prix

// The AI player is ranked and wins awards like anyone, but gets no recap mail (same match as the tutorial).

export interface RecapStats {
  predictions: { main: number; sprint: number };
  exact: number;
  near: number;
  filled: number;
  winners: number;
  first_retirement: { right: number; races: number };
  average: number | null; // points per Grand Prix
  best_race: { race_name: string; race_type: 'main' | 'sprint'; round: number; points: number } | null;
  favourite_winner: { driver: string; picked: number; right: number } | null;
  money_driver: { driver: string; points: number } | null;
  autopilot: { count: number; points: number };
  climb: Array<{ round: number; race_name: string; rank: number; champions?: true }>; // champions: the freeze's step
  champion?: { driver: string; team: string; driverPoints: number; teamPoints: number }; // players who picked
  groups: Array<{ group_id: number; rank: number; size: number }>;
}

export interface SnapshotPlayer {
  userId: number;
  nickname: string;
  rank: number | null; // null: plays only in groups, so not in the main ranking
  points: number;
  isAi: boolean;
  stats: RecapStats;
}

export interface SnapshotAward {
  award: AwardKey;
  userId: number;
  nickname: string;
  value: number;
  detail: Record<string, unknown>;
}

export interface Snapshot {
  season: number;
  mainRaces: number;
  sprintRaces: number;
  players: SnapshotPlayer[];
  awards: SnapshotAward[];
}

const oneDecimal = (n: number) => Math.round(n * 10) / 10;

// 1, 1, 3: equal points share a place and the next place is skipped.
const placeIn = (points: number, all: number[]) => 1 + all.filter((p) => p > points).length;

// Predictions the auto-fill job copied in: saved once the race had locked, which a player cannot do.
const copiedRaceIds = async (season: number): Promise<Set<string>> => {
  const result = await query(
    `SELECT p.user_id, p.race_id FROM predictions p JOIN races r ON r.id = p.race_id
      WHERE r.season = $1 AND p.submitted_at >= r.race_date - make_interval(mins => $2)
     UNION ALL
     SELECT p.user_id, p.race_id FROM sprint_predictions p JOIN races r ON r.id = p.race_id
      WHERE r.season = $1 AND p.submitted_at >= r.race_date - make_interval(mins => $2)`,
    [season, predictionLockMinutes()]
  );
  return new Set(result.rows.map((r: any) => `${r.user_id}:${r.race_id}`));
};

const statsFrom = (
  races: PageRace[], // newest first, as the player page lists them
  pageStats: { exact: number; near: number; first_retirement_right: number; first_retirement_races: number },
  copied: (raceId: number) => boolean
): Omit<RecapStats, 'climb' | 'groups' | 'champion'> => {
  const main = races.filter((r) => r.race.race_type === 'main');
  let filled = 0;
  let winners = 0;
  let best: RecapStats['best_race'] = null;
  const autopilot = { count: 0, points: 0 };
  const topPicks = new Map<string, { picked: number; right: number }>(); // insertion order: most recent first
  const earned = new Map<string, { points: number; exact: number }>();

  for (const r of races) {
    const points = r.prediction.points ?? 0;
    if (!best || points > best.points) {
      best = { race_name: r.race.race_name, race_type: r.race.race_type, round: r.race.round, points };
    }
    if (copied(r.race.id)) {
      autopilot.count++;
      autopilot.points += points;
    }
    for (const pick of r.prediction.picks) {
      if (!pick.driver) continue;
      if (r.result) filled++;
      if (pick.position === 1) {
        const top = topPicks.get(pick.driver.name) ?? { picked: 0, right: 0 };
        top.picked++;
        if (pick.hit === 'exact') {
          top.right++;
          winners++;
        }
        topPicks.set(pick.driver.name, top);
      }
      const scored = pickPoints(pick.position, pick.hit, r.slots);
      if (scored > 0) {
        const driver = earned.get(pick.driver.name) ?? { points: 0, exact: 0 };
        driver.points += scored;
        if (pick.hit === 'exact') driver.exact++;
        earned.set(pick.driver.name, driver);
      }
    }
  }

  let favourite: RecapStats['favourite_winner'] = null;
  for (const [driver, t] of topPicks) {
    if (!favourite || t.picked > favourite.picked) favourite = { driver, ...t };
  }
  const money = [...earned].sort(
    ([an, a], [bn, b]) => b.points - a.points || b.exact - a.exact || an.localeCompare(bn)
  )[0];

  return {
    predictions: { main: main.length, sprint: races.length - main.length },
    exact: pageStats.exact,
    near: pageStats.near,
    filled,
    winners,
    first_retirement: { right: pageStats.first_retirement_right, races: pageStats.first_retirement_races },
    average: main.length ? oneDecimal(main.reduce((sum, r) => sum + (r.prediction.points ?? 0), 0) / main.length) : null,
    best_race: best,
    favourite_winner: favourite,
    money_driver: money ? { driver: money[0], points: money[1].points } : null,
    autopilot,
  };
};

// The champion pick of each of these players with what it paid: from `scores`, else as stored. Nothing
// before the deadline.
const championPicks = async (
  season: number,
  ids: number[],
  scores?: ChampionScores
): Promise<Map<number, NonNullable<RecapStats['champion']>>> => {
  if (!(await picksRevealed(season))) return new Map();
  const rows = (
    await query(
      `SELECT user_id, driver_name, team_key, driver_points, team_points FROM season_picks
       WHERE season = $1 AND user_id = ANY($2)`,
      [season, ids]
    )
  ).rows;
  return new Map(
    rows.map((r: any) => [
      r.user_id,
      {
        driver: r.driver_name,
        team: teamNameOf(season, r.team_key),
        driverPoints: scores ? scores.get(r.user_id)?.driver ?? 0 : r.driver_points,
        teamPoints: scores ? scores.get(r.user_id)?.team ?? 0 : r.team_points,
      },
    ])
  );
};

// The rank after every Grand Prix weekend, from the player's first prediction on, and one last step for
// the champion points once somebody has some.
const climbs = async (
  season: number,
  mainIds: number[],
  championPoints: Map<number, number>
): Promise<Map<number, RecapStats['climb']>> => {
  const rounds = (
    await query(`SELECT round, race_name FROM races WHERE season = $1 AND race_type = 'main' ORDER BY race_date`, [season])
  ).rows;
  const scored = (
    await query(
      `SELECT x.user_id, r.round, SUM(x.points_earned)::int AS points
       FROM (SELECT user_id, race_id, points_earned FROM predictions
             UNION ALL SELECT user_id, race_id, points_earned FROM sprint_predictions) x
       JOIN races r ON r.id = x.race_id
       WHERE r.season = $1 AND x.user_id = ANY($2)
       GROUP BY x.user_id, r.round`,
      [season, mainIds]
    )
  ).rows;
  const byRound = new Map<string, number>(scored.map((r: any) => [`${r.user_id}:${r.round}`, r.points]));
  const totals = new Map<number, number>(mainIds.map((id) => [id, 0]));
  const started = new Set<number>();
  const out = new Map<number, RecapStats['climb']>(mainIds.map((id) => [id, []]));

  for (const { round, race_name } of rounds) {
    for (const id of mainIds) {
      const points = byRound.get(`${id}:${round}`);
      if (points === undefined) continue;
      started.add(id);
      totals.set(id, totals.get(id)! + points);
    }
    const all = [...totals.values()];
    for (const id of started) out.get(id)!.push({ round, race_name, rank: placeIn(totals.get(id)!, all) });
  }
  if (rounds.length && mainIds.some((id) => (championPoints.get(id) ?? 0) > 0)) {
    for (const id of mainIds) totals.set(id, totals.get(id)! + (championPoints.get(id) ?? 0));
    const all = [...totals.values()];
    const { round } = rounds[rounds.length - 1];
    for (const id of mainIds) {
      out.get(id)!.push({ round, race_name: 'Champions', rank: placeIn(totals.get(id)!, all), champions: true });
    }
  }
  return out;
};

const groupPlaces = async (points: Map<number, number>): Promise<Map<number, RecapStats['groups']>> => {
  const members = (await query('SELECT group_id, user_id FROM group_members ORDER BY group_id')).rows;
  const groups = new Map<number, number[]>();
  for (const m of members) {
    if (!points.has(m.user_id)) continue; // only members who played
    groups.set(m.group_id, [...(groups.get(m.group_id) ?? []), m.user_id]);
  }
  const out = new Map<number, RecapStats['groups']>();
  for (const [groupId, ids] of groups) {
    if (ids.length < 2) continue;
    const all = ids.map((id) => points.get(id)!);
    for (const id of ids) {
      out.set(id, [...(out.get(id) ?? []), { group_id: groupId, rank: placeIn(points.get(id)!, all), size: ids.length }]);
    }
  }
  return out;
};

// The best of the eligible players by `compare` (positive: a beats b); everyone level with the best shares it.
const best = <T>(players: T[], compare: (a: T, b: T) => number): T[] => {
  if (players.length === 0) return [];
  const top = players.reduce((a, b) => (compare(b, a) > 0 ? b : a));
  return players.filter((p) => compare(p, top) === 0);
};

const awardsFor = (players: SnapshotPlayer[], racesByUser: Map<number, PageRace[]>): SnapshotAward[] => {
  const eligible = players
    .filter((p) => p.rank !== null)
    .sort((a, b) => a.nickname.localeCompare(b.nickname));
  const awards: SnapshotAward[] = [];
  const give = (award: AwardKey, p: SnapshotPlayer, value: number, detail: Record<string, unknown>) =>
    awards.push({ award, userId: p.userId, nickname: p.nickname, value, detail });

  const mainRaces = (p: SnapshotPlayer) => racesByUser.get(p.userId)!.filter((r) => r.race.race_type === 'main');

  // Highest score in one Grand Prix.
  const bestGp = eligible
    .map((p) => {
      const race = mainRaces(p).reduce<PageRace | null>(
        (top, r) => (!top || (r.prediction.points ?? 0) > (top.prediction.points ?? 0) ? r : top),
        null
      );
      return { p, race, points: race?.prediction.points ?? 0 };
    })
    .filter((x) => x.points > 0);
  for (const x of best(bestGp, (a, b) => a.points - b.points)) {
    give('race_of_season', x.p, x.points, { race_name: x.race!.race.race_name, round: x.race!.race.round });
  }

  // Highest share of exact positions. Compared as fractions, not as rounded percentages.
  const shooters = eligible.filter(
    (p) => p.stats.predictions.main + p.stats.predictions.sprint >= AWARD_MIN_PREDICTIONS && p.stats.exact > 0
  );
  for (const p of best(shooters, (a, b) => a.stats.exact * b.stats.filled - b.stats.exact * a.stats.filled)) {
    give('sharpshooter', p, oneDecimal((100 * p.stats.exact) / p.stats.filled), { exact: p.stats.exact, filled: p.stats.filled });
  }

  // Highest average per Grand Prix.
  const pace = eligible
    .map((p) => {
      const races = mainRaces(p);
      return { p, races: races.length, total: races.reduce((sum, r) => sum + (r.prediction.points ?? 0), 0) };
    })
    .filter((x) => x.races >= AWARD_MIN_RACES && x.total > 0);
  for (const x of best(pace, (a, b) => a.total * b.races - b.total * a.races)) {
    give('race_pace', x.p, oneDecimal(x.total / x.races), { races: x.races });
  }

  // Most winners called, Grands Prix and sprints.
  const callers = eligible.filter((p) => p.stats.winners > 0);
  for (const p of best(callers, (a, b) => a.stats.winners - b.stats.winners)) {
    give('winner_caller', p, p.stats.winners, {});
  }

  return awards;
};

// `scores`: what the champion picks are worth, when not stored yet (dry run and freeze).
export const computeSeason = async (season: number, scores?: ChampionScores): Promise<Snapshot> => {
  const participants = (
    await query(
      `SELECT u.id, u.nickname, u.plays_in_main FROM users u
       WHERE EXISTS (SELECT 1 FROM predictions p JOIN races r ON r.id = p.race_id WHERE p.user_id = u.id AND r.season = $1)
          OR EXISTS (SELECT 1 FROM sprint_predictions p JOIN races r ON r.id = p.race_id WHERE p.user_id = u.id AND r.season = $1)
          OR ($2 AND EXISTS (SELECT 1 FROM season_picks c WHERE c.user_id = u.id AND c.season = $1))
       ORDER BY u.nickname`,
      [season, await picksRevealed(season)]
    )
  ).rows as Array<{ id: number; nickname: string; plays_in_main: boolean }>;
  const counts = (
    await query(
      `SELECT COUNT(*) FILTER (WHERE race_type = 'sprint')::int AS sprints,
              COUNT(*) FILTER (WHERE race_type IS DISTINCT FROM 'sprint')::int AS mains
       FROM races WHERE season = $1`,
      [season]
    )
  ).rows[0];

  const ids = participants.map((p) => p.id);
  const mainIds = participants.filter((p) => p.plays_in_main).map((p) => p.id);
  const points = scores ? await getRaceTotals(ids, season) : await getSeasonTotals(ids, season);
  const champions = await championPicks(season, ids, scores);
  const championPoints = new Map([...champions].map(([id, c]) => [id, c.driverPoints + c.teamPoints]));
  if (scores) for (const [id, paid] of championPoints) points.set(id, (points.get(id) ?? 0) + paid);
  const mainPoints = mainIds.map((id) => points.get(id) ?? 0);
  const copied = await copiedRaceIds(season);
  const climb = await climbs(season, mainIds, championPoints);
  const groups = await groupPlaces(points);
  const ai = await aiPlayerId();

  const racesByUser = new Map<number, PageRace[]>();
  const players: SnapshotPlayer[] = [];
  for (const who of participants) {
    const page = (await getPlayerPage(who.id, ids, season))!;
    racesByUser.set(who.id, page.races);
    const total = points.get(who.id) ?? 0;
    players.push({
      userId: who.id,
      nickname: who.nickname,
      rank: who.plays_in_main ? placeIn(total, mainPoints) : null,
      points: total,
      isAi: who.id === ai,
      stats: {
        ...statsFrom(page.races, page.stats, (raceId) => copied.has(`${who.id}:${raceId}`)),
        climb: climb.get(who.id) ?? [],
        groups: groups.get(who.id) ?? [],
        ...(champions.has(who.id) ? { champion: champions.get(who.id) } : {}),
      },
    });
  }
  players.sort(
    (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.nickname.localeCompare(b.nickname)
  );

  return {
    season,
    mainRaces: counts.mains,
    sprintRaces: counts.sprints,
    players,
    awards: awardsFor(players, racesByUser),
  };
};

// Why a season cannot be frozen yet: a race that is not final, or has no results in its own table.
export const unfinishedRaces = async (season: number): Promise<string[]> => {
  const races = (
    await query(
      `SELECT r.race_name, r.race_type, r.status,
              CASE WHEN r.race_type = 'sprint'
                   THEN EXISTS (SELECT 1 FROM sprint_results s WHERE s.race_id = r.id)
                   ELSE EXISTS (SELECT 1 FROM race_results m WHERE m.race_id = r.id) END AS has_results
       FROM races r WHERE r.season = $1 ORDER BY r.race_date`,
      [season]
    )
  ).rows;
  if (races.length === 0) return [`There are no races for ${season}`];
  const problems: string[] = [];
  for (const r of races) {
    const name = r.race_type === 'sprint' && !/sprint/i.test(r.race_name) ? `${r.race_name} Sprint` : r.race_name;
    if (r.status !== 'completed') problems.push(`${name} is ${r.status}, not completed`);
    else if (!r.has_results) problems.push(`${name} has no results`);
  }
  return problems;
};

export const freezeSeason = async (
  season: number,
  opts: { replace?: boolean; champion?: ChampionOverrides; standings?: StandingsSource } = {}
): Promise<Snapshot> => {
  const problems = await unfinishedRaces(season);
  if (problems.length) throw new SeasonRecapError(`${season} is not over: ${problems.join('; ')}`);

  const frozen = (await query('SELECT 1 FROM season_snapshots WHERE season = $1', [season])).rows.length > 0;
  if (frozen && !opts.replace) throw new SeasonRecapError(`${season} is already frozen`);
  if (frozen) {
    const mailed = (await query('SELECT 1 FROM season_recap_log WHERE season = $1 LIMIT 1', [season])).rows.length > 0;
    if (mailed) throw new SeasonRecapError(`A ${season} recap mail has already gone out, so the numbers stay as they are`);
  }

  // Champion points, when anybody picked: decided before anything is written
  const picked = (await query('SELECT 1 FROM season_picks WHERE season = $1 LIMIT 1', [season])).rows.length > 0;
  const scores = picked
    ? await scoreChampions(season, await findChampions(season, opts.champion, opts.standings))
    : undefined;

  const snapshot = await computeSeason(season, scores);
  const client = await getClient();
  try {
    await client.query('BEGIN');
    // Every pick gets its value, zero included, so a second freeze leaves nothing of the first
    for (const [userId, paid] of scores ?? []) {
      await client.query('UPDATE season_picks SET driver_points = $3, team_points = $4 WHERE user_id = $1 AND season = $2', [
        userId,
        season,
        paid.driver,
        paid.team,
      ]);
    }
    await client.query('DELETE FROM season_snapshots WHERE season = $1', [season]);
    await client.query(
      'INSERT INTO season_snapshots (season, players, main_races, sprint_races) VALUES ($1, $2, $3, $4)',
      [season, snapshot.players.filter((p) => p.rank !== null).length, snapshot.mainRaces, snapshot.sprintRaces]
    );
    for (const p of snapshot.players) {
      await client.query(
        'INSERT INTO season_recaps (season, user_id, rank, points, is_ai, stats) VALUES ($1, $2, $3, $4, $5, $6)',
        [season, p.userId, p.rank, p.points, p.isAi, JSON.stringify(p.stats)]
      );
    }
    for (const a of snapshot.awards) {
      await client.query(
        'INSERT INTO season_awards (season, award, user_id, value, detail) VALUES ($1, $2, $3, $4, $5)',
        [season, a.award, a.userId, a.value, JSON.stringify(a.detail)]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return snapshot;
};

// ---- reading the frozen season ----

// The newest season that has been frozen, or null.
export const latestFrozenSeason = async (): Promise<number | null> => {
  const season = (await query('SELECT MAX(season) AS season FROM season_snapshots')).rows[0]?.season;
  return season == null ? null : Number(season);
};

const laterSeasonStarted = async (season: number): Promise<boolean> =>
  (await query('SELECT 1 FROM races WHERE season > $1 AND race_date <= NOW() LIMIT 1', [season])).rows.length > 0;

// The season a logged-out visitor can be told is over: none once a newer one is under way.
export const seasonJustEnded = async (): Promise<number | null> => {
  const season = await latestFrozenSeason();
  return season !== null && !(await laterSeasonStarted(season)) ? season : null;
};

// What the homepage shows: the final main-poule standings and the awards. Nicknames and avatars are
// read from the accounts now. A player who only plays in groups gets neither (group play rule: they
// do not see the main poule), only whether they have a recap of their own.
export const getShowcase = async (viewerId: number) => {
  const season = await latestFrozenSeason();
  if (season === null) return { season: null };

  const snapshot = (await query('SELECT players, main_races, sprint_races FROM season_snapshots WHERE season = $1', [season])).rows[0];
  const viewer = (await query('SELECT plays_in_main FROM users WHERE id = $1', [viewerId])).rows[0];
  const hasRecap = (await query('SELECT 1 FROM season_recaps WHERE season = $1 AND user_id = $2', [season, viewerId])).rows.length > 0;
  const laterStarted = await laterSeasonStarted(season);

  const mainVisible = Boolean(viewer?.plays_in_main);
  const standings = mainVisible
    ? (
        await query(
          `SELECT u.id AS user_id, u.nickname, u.avatar_url, s.rank, s.points, s.is_ai
           FROM season_recaps s JOIN users u ON u.id = s.user_id
           WHERE s.season = $1 AND s.rank IS NOT NULL AND u.plays_in_main = TRUE
           ORDER BY s.rank, u.nickname`,
          [season]
        )
      ).rows
    : [];
  const awards = mainVisible
    ? (
        await query(
          `SELECT a.award, u.id AS user_id, u.nickname, u.avatar_url, a.value::float8 AS value, a.detail
           FROM season_awards a JOIN users u ON u.id = a.user_id
           WHERE a.season = $1 AND u.plays_in_main = TRUE
           ORDER BY array_position($2::text[], a.award::text), u.nickname`,
          [season, [...AWARD_KEYS]]
        )
      ).rows
    : [];

  return {
    season,
    players: snapshot.players,
    main_races: snapshot.main_races,
    sprint_races: snapshot.sprint_races,
    standings,
    awards,
    has_recap: hasRecap,
    show_on_homepage: !laterStarted,
  };
};

// One player's own recap, or null when they have none for that season.
export const getMyRecap = async (viewerId: number, season: number) => {
  const row = (
    await query(
      `SELECT s.rank, s.points, s.stats, u.nickname, u.avatar_url, n.players, n.main_races, n.sprint_races
       FROM season_recaps s
       JOIN users u ON u.id = s.user_id
       JOIN season_snapshots n ON n.season = s.season
       WHERE s.season = $1 AND s.user_id = $2`,
      [season, viewerId]
    )
  ).rows[0];
  if (!row) return null;

  const stats = row.stats as RecapStats;
  const awards = (
    await query(
      `SELECT award, value::float8 AS value, detail FROM season_awards WHERE season = $1 AND user_id = $2
       ORDER BY array_position($3::text[], award::text)`,
      [season, viewerId, [...AWARD_KEYS]]
    )
  ).rows;
  // Group names are looked up now, and only for groups the player is still in.
  const names = new Map<number, string>(
    (
      await query(
        'SELECT g.id, g.name FROM group_members m JOIN groups g ON g.id = m.group_id WHERE m.user_id = $1',
        [viewerId]
      )
    ).rows.map((g: any) => [g.id, g.name])
  );
  const groups = stats.groups
    .filter((g) => names.has(g.group_id))
    .map((g) => ({ name: names.get(g.group_id)!, rank: g.rank, size: g.size }));
  const { groups: _stored, ...rest } = stats;

  return {
    season,
    nickname: row.nickname,
    avatar_url: row.avatar_url,
    rank: row.rank,
    players: row.players,
    points: row.points,
    main_races: row.main_races,
    sprint_races: row.sprint_races,
    stats: rest,
    awards,
    groups,
  };
};
