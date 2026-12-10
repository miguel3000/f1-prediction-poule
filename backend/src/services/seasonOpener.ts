import { query } from '../config/database';
import { f1Cache, CACHE_TTL } from '../utils/cache';
import * as openF1Service from './openF1Service';
import type { OpenF1Meeting, OpenF1Session } from './openF1Service';
import { openingMoment, predictionsOpenAt } from './predictionWindow';

// The first race of the next season, for the countdown on the homepage between seasons. While our own
// calendar has no race to come it is read from OpenF1: Jolpi (where the admin sync gets the calendar) can
// lag months behind the schedule the FIA publishes, and OpenF1 already has every round with its session
// times. That is a read-only look, it never writes to the races table. Once the calendar is loaded the
// countdown runs from our own rows, and it stays until predictions open, 3 days before the race (see
// services/predictionWindow.ts).

export interface SeasonOpener {
  season: number;
  race_name: string;
  country: string;
  weekend_start: string; // first session of the weekend, ISO
  race_start: string; // lights out, ISO
  predictions_open: string; // 3 days before lights out, ISO
  has_sprint: boolean;
}

export interface OpenerSource {
  getMeetings(year: number): Promise<OpenF1Meeting[]>;
  getSessions(meetingKey: number): Promise<OpenF1Session[]>;
}

// A race weekend is over this long after its first session starts (Friday to Sunday, with margin)
const WEEKEND_MS = 4 * 24 * 60 * 60 * 1000;

const isTesting =(m: OpenF1Meeting): boolean => /testing/i.test(m.meeting_name);

// Round 1 of the first season, from this year on, that has not started yet. A season whose first race
// is over is skipped: its next race is not an "opener". Never throws; any OpenF1 trouble is "unknown".
export const findSeasonOpener = async (source: OpenerSource, now: Date): Promise<SeasonOpener | null> => {
  try {
    const thisYear = now.getUTCFullYear();
    for (const year of [thisYear, thisYear + 1]) {
      const meetings = (await source.getMeetings(year))
        .filter((m) => !isTesting(m))
        .sort((a, b) => new Date(a.date_start).getTime() - new Date(b.date_start).getTime());
      const first = meetings[0];
      if (!first) continue;
      // A season whose first weekend ended days ago needs no look at its sessions: OpenF1 allows only a
      // few calls a second and answers 429 beyond that.
      if (new Date(first.date_start).getTime() + WEEKEND_MS < now.getTime()) continue;

      const sessions = await source.getSessions(first.meeting_key);
      const race = sessions.find((s) => s.session_name === 'Race');
      if (!race) return null;
      const raceStart = new Date(race.date_start);
      if (raceStart.getTime() <= now.getTime()) continue;

      const firstSession = Math.min(...sessions.map((s) => new Date(s.date_start).getTime()));
      return {
        season: year,
        race_name: first.meeting_name,
        country: first.country_name,
        weekend_start: new Date(firstSession).toISOString(),
        race_start: raceStart.toISOString(),
        predictions_open: openingMoment(raceStart).toISOString(),
        has_sprint: sessions.some((s) => s.session_name === 'Sprint'),
      };
    }
    return null;
  } catch {
    return null;
  }
};

const FAILED_LOOKUP_TTL = 5 * 60 * 1000;

// The opening weekend from our own calendar, while it is still closed to predictions. Null when the next
// race is not round 1 (mid-season) or predictions are already open: the normal homepage takes over.
const openerFromCalendar = async (next: { season: number; round: number; race_type: string; race_date: Date }, now: Date) => {
  if (Number(next.round) !== 1) return null;
  const weekend = (
    await query(
      `SELECT race_name, country, race_type, race_date, qualifying_date FROM races
       WHERE season = $1 AND round = 1 ORDER BY race_date ASC`,
      [next.season]
    )
  ).rows;
  const main = weekend.find((r: any) => r.race_type === 'main');
  if (!main) return null;
  const opens = await predictionsOpenAt({ ...main, season: next.season, round: 1 });
  if (!opens || now.getTime() >= opens.getTime()) return null;

  // Our calendar has no practice times: the earliest session on record is the best "weekend starts".
  const sessions = weekend.flatMap((r: any) => [r.race_date, r.qualifying_date]).filter(Boolean).map((d: Date) => new Date(d).getTime());
  return {
    season: Number(next.season),
    race_name: main.race_name as string,
    country: main.country as string,
    weekend_start: new Date(Math.min(...sessions)).toISOString(),
    race_start: new Date(main.race_date).toISOString(),
    predictions_open: opens.toISOString(),
    has_sprint: weekend.some((r: any) => r.race_type === 'sprint'),
  } satisfies SeasonOpener;
};

// What the public endpoint serves. Null when there is nothing to count down to: a race is already open for
// predictions (the homepage shows that race instead) or OpenF1 has nothing. With our own calendar loaded the
// answer comes from it and costs one query; without it, OpenF1's answer, including "nothing", is kept for a
// while so visitors do not each cause a call to OpenF1.
export const getSeasonOpener = async (
  now: Date = new Date(),
  source: OpenerSource = openF1Service
): Promise<SeasonOpener | null> => {
  const ours = await query(
    `SELECT season, round, race_type, race_date FROM races WHERE race_date > $1 AND status = 'upcoming' ORDER BY race_date ASC LIMIT 1`,
    [now]
  );
  if (ours.rows.length > 0) return openerFromCalendar(ours.rows[0], now);

  const cached = f1Cache.get<{ opener: SeasonOpener | null }>('season-opener');
  if (cached) return cached.opener;

  const opener = await findSeasonOpener(source, now);
  f1Cache.set('season-opener', { opener }, opener ? CACHE_TTL.RACE_SCHEDULE : FAILED_LOOKUP_TTL);
  return opener;
};
