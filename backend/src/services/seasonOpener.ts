import { query } from '../config/database';
import { f1Cache, CACHE_TTL } from '../utils/cache';
import * as openF1Service from './openF1Service';
import type { OpenF1Meeting, OpenF1Session } from './openF1Service';

// The first race of the next season, for the countdown on the homepage while there is no race in our
// own calendar. Jolpi (where the admin sync gets the calendar) can lag months behind the schedule the
// FIA publishes; OpenF1 already has every round with its session times. This is a read-only look, it
// never writes to the races table: once the calendar is loaded the real race takes over (see
// getSeasonOpener).

export interface SeasonOpener {
  season: number;
  race_name: string;
  country: string;
  weekend_start: string; // first session of the weekend, ISO
  race_start: string; // lights out, ISO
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
        has_sprint: sessions.some((s) => s.session_name === 'Sprint'),
      };
    }
    return null;
  } catch {
    return null;
  }
};

const FAILED_LOOKUP_TTL = 5 * 60 * 1000;

// What the public endpoint serves. Null when our own calendar has a race to come (the homepage shows
// that race instead) or when OpenF1 has nothing. The answer, including "nothing", is kept for a while so
// visitors do not each cause a call to OpenF1.
export const getSeasonOpener = async (
  now: Date = new Date(),
  source: OpenerSource = openF1Service
): Promise<SeasonOpener | null> => {
  const ours = await query(`SELECT 1 FROM races WHERE race_date > $1 AND status = 'upcoming' LIMIT 1`, [now]);
  if (ours.rows.length > 0) return null;

  const cached = f1Cache.get<{ opener: SeasonOpener | null }>('season-opener');
  if (cached) return cached.opener;

  const opener = await findSeasonOpener(source, now);
  f1Cache.set('season-opener', { opener }, opener ? CACHE_TTL.RACE_SCHEDULE : FAILED_LOOKUP_TTL);
  return opener;
};
