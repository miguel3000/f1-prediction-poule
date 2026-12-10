import { query } from '../config/database';

// When a race opens for predictions. The first weekend of a season opens 3 days before its main race:
// until then the homepage keeps the podium of the season just ended and counts down. Every later race
// is open as soon as it is the next one, as it always was.

export const PREDICTIONS_OPEN_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

// Where a season starts. Jolpi and OpenF1 both number the first Grand Prix 1.
const FIRST_ROUND = 1;

export const NOT_OPEN_ERROR = `Predictions for the first race of the season open ${PREDICTIONS_OPEN_DAYS} days before it`;

export const openingMoment = (mainRaceStart: Date): Date =>
  new Date(mainRaceStart.getTime() - PREDICTIONS_OPEN_DAYS * DAY_MS);

interface RaceRow {
  season: number;
  round: number;
  race_type: string;
  race_date: Date;
}

// The moment predictions open for this race, or null when it has no window of its own. The sprint of the
// opening weekend opens with its main race: players get one opening moment for the weekend. A sprint
// whose main race is missing from the calendar has no window rather than a locked door nobody can explain.
export const predictionsOpenAt = async (race: RaceRow): Promise<Date | null> => {
  if (Number(race.round) !== FIRST_ROUND) return null;
  if (race.race_type === 'main') return openingMoment(new Date(race.race_date));
  const main = await query(
    `SELECT race_date FROM races WHERE season = $1 AND round = $2 AND race_type = 'main'`,
    [race.season, race.round]
  );
  return main.rows.length > 0 ? openingMoment(new Date(main.rows[0].race_date)) : null;
};

export const predictionsAreOpen = async (race: RaceRow, now: Date = new Date()): Promise<boolean> => {
  const opens = await predictionsOpenAt(race);
  return opens === null || now.getTime() >= opens.getTime();
};
