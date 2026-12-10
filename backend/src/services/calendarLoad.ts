import { query } from '../config/database';
import * as jolpiService from './jolpiService';
import type { JolpiRace } from './jolpiService';
import * as openF1Service from './openF1Service';
import type { OpenF1Meeting, OpenF1Session } from './openF1Service';

// One race weekend of a season's calendar, whichever source it came from. The main race and, when the
// schedule lists a Sprint session, the sprint are stored from this as two rows of `races`.
export interface CalendarWeekend {
  round: number;
  raceName: string;
  circuitName: string;
  country: string;
  raceStart: Date;
  raceTime: string | null; // the start as the source writes it ("15:00:00Z"), kept in races.race_time
  qualifyingStart: Date | null;
  sprint: { start: Date; time: string } | null;
}

export type CalendarSource = 'jolpi' | 'openf1' | 'none';

// The source answered, but not with a calendar we can safely store.
export class CalendarSourceError extends Error {}

// ---- Jolpi (the official calendar once it is published) ---------------------------------------

// A weekend has a sprint exactly when the official schedule lists a Sprint session, never from a
// hand-kept list of round numbers (the 2026 calendar's numbering differs from the one such a list was
// written for).
export const weekendsFromJolpi = (races: JolpiRace[]): CalendarWeekend[] =>
  races.map((race) => {
    let sprint: CalendarWeekend['sprint'] = null;
    if (race.Sprint?.date) {
      // The sprint's real start from the schedule (UTC), which is also when its predictions lock
      const time = race.Sprint.time ?? '00:00:00Z';
      sprint = { start: new Date(`${race.Sprint.date}T${time.endsWith('Z') ? time : `${time}Z`}`), time };
    }
    return {
      round: parseInt(race.round, 10),
      raceName: race.raceName,
      circuitName: race.Circuit.circuitName,
      country: race.Circuit.Location.country,
      raceStart: new Date(`${race.date}T${race.time || '00:00:00'}`),
      raceTime: race.time ?? null,
      qualifyingStart: race.Qualifying ? new Date(`${race.Qualifying.date}T${race.Qualifying.time}`) : null,
      sprint,
    };
  });

// ---- OpenF1 (months earlier than Jolpi) -------------------------------------------------------

export const isTesting = (meeting: OpenF1Meeting) => /testing/i.test(meeting.meeting_name);
const clockTime = (start: Date) => `${start.toISOString().slice(11, 19)}Z`;

// OpenF1 lists meetings and sessions but no round numbers. The round is the place among the Grand
// Prix weekends by date, which is how the official calendar numbers them; testing is not a round and
// a cancelled weekend is not either (the official calendar closes up around it as well). A weekend
// with no Race session stops the load: leaving it out would renumber every round after it.
export const weekendsFromOpenF1 = (meetings: OpenF1Meeting[], sessions: OpenF1Session[]): CalendarWeekend[] => {
  const weekends = meetings
    .filter((m) => !isTesting(m) && !m.is_cancelled)
    .sort((a, b) => Date.parse(a.date_start) - Date.parse(b.date_start));

  return weekends.map((meeting, index) => {
    const mine = sessions.filter((s) => s.meeting_key === meeting.meeting_key && !s.is_cancelled);
    const startOf = (name: string): Date | null => {
      const found = mine.find((s) => s.session_name === name);
      return found ? new Date(found.date_start) : null;
    };
    const race = startOf('Race');
    if (!race) throw new CalendarSourceError(`OpenF1 has no Race session for the ${meeting.meeting_name} yet, so nothing was loaded`);
    const sprint = startOf('Sprint');
    return {
      round: index + 1,
      raceName: meeting.meeting_name,
      circuitName: meeting.circuit_short_name,
      country: meeting.country_name,
      raceStart: race,
      raceTime: clockTime(race),
      qualifyingStart: startOf('Qualifying'),
      sprint: sprint ? { start: sprint, time: clockTime(sprint) } : null,
    };
  });
};

const openF1Calendar = async (year: number): Promise<CalendarWeekend[]> => {
  let meetings: OpenF1Meeting[];
  try {
    meetings = await openF1Service.getMeetings(year);
  } catch (error: any) {
    if (error?.response?.status === 404) return []; // nothing published for that year (yet)
    throw error;
  }
  if (meetings.length === 0) return [];
  return weekendsFromOpenF1(meetings, await openF1Service.getYearSessions(year));
};

// ---- Which source ----------------------------------------------------------------------------

export interface CalendarDeps {
  jolpi: (season: number) => Promise<JolpiRace[]>;
  openF1: (season: number) => Promise<CalendarWeekend[]>;
}

const realDeps: CalendarDeps = {
  jolpi: (season) => jolpiService.getRaces(season),
  openF1: openF1Calendar,
};

// Jolpi is the official calendar and always wins. OpenF1 is asked only when Jolpi has no races for the
// season at all, which is the case for months after a calendar is published. A Jolpi error is an
// error, not a reason to load another source's names over the official ones.
export const loadCalendar = async (
  season: number,
  deps: CalendarDeps = realDeps
): Promise<{ source: CalendarSource; weekends: CalendarWeekend[] }> => {
  const official = weekendsFromJolpi(await deps.jolpi(season));
  if (official.length > 0) return { source: 'jolpi', weekends: official };
  const early = await deps.openF1(season);
  if (early.length > 0) return { source: 'openf1', weekends: early };
  return { source: 'none', weekends: [] };
};

// ---- Saving ----------------------------------------------------------------------------------

export const saveCalendar = async (
  season: number,
  weekends: CalendarWeekend[]
): Promise<{ mainRaces: number; totalWithSprints: number }> => {
  let totalCount = 0;

  for (const w of weekends) {
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, qualifying_date, race_time, race_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (season, round, race_type) DO UPDATE SET
         race_name = EXCLUDED.race_name,
         circuit_name = EXCLUDED.circuit_name,
         country = EXCLUDED.country,
         race_date = EXCLUDED.race_date,
         qualifying_date = EXCLUDED.qualifying_date,
         race_time = EXCLUDED.race_time`,
      [
        season,
        w.round,
        w.raceName,
        w.circuitName,
        w.country,
        w.raceStart,
        w.qualifyingStart,
        w.raceTime,
        'main',
        new Date() > w.raceStart ? 'completed' : 'upcoming',
      ]
    );
    totalCount++;

    if (w.sprint) {
      await query(
        `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_time, race_type, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (season, round, race_type) DO UPDATE SET
           race_name = EXCLUDED.race_name,
           circuit_name = EXCLUDED.circuit_name,
           country = EXCLUDED.country,
           race_date = EXCLUDED.race_date,
           race_time = EXCLUDED.race_time`,
        [
          season,
          w.round,
          `${w.raceName} Sprint`,
          w.circuitName,
          w.country,
          w.sprint.start,
          w.sprint.time,
          'sprint',
          new Date() > w.sprint.start ? 'completed' : 'upcoming',
        ]
      );
      totalCount++;
    }
  }

  // Remove sprint rows the schedule does not list (e.g. left by an older, wrong sprint list). Only rows
  // nobody has used: with predictions or results they are kept.
  if (weekends.length > 0) {
    const sprintRounds = weekends.filter((w) => w.sprint).map((w) => w.round);
    const removed = await query(
      `DELETE FROM races r
       WHERE r.season = $1 AND r.race_type = 'sprint' AND r.round <> ALL($2::int[])
         AND NOT EXISTS (SELECT 1 FROM sprint_predictions WHERE race_id = r.id)
         AND NOT EXISTS (SELECT 1 FROM sprint_results WHERE race_id = r.id)`,
      [season, sprintRounds]
    );
    if (removed.rowCount) console.log(`Removed ${removed.rowCount} sprint row(s) not in the official schedule`);
  }

  return { mainRaces: weekends.length, totalWithSprints: totalCount };
};
