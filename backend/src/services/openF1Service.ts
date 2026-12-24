import axios from 'axios';
import dotenv from 'dotenv';
import { f1Cache, CACHE_TTL } from '../utils/cache';

dotenv.config();

const OPENF1_API_URL = process.env.OPENF1_API_URL || 'https://api.openf1.org/v1';

const sessionKeyCache: Record<string, number | null> = {};

// OpenF1 answers a query with no rows (a session that has not run yet, or has no data yet) with
// HTTP 404 {"detail":"No results found."}. That is "nothing yet", so it stays quiet; any other
// failure is logged as one line, not as the whole request and response object.
const logUnlessNoData = (what: string, error: any): void => {
  if (error?.response?.status === 404) return;
  console.error(`Error fetching ${what} from OpenF1:`, error?.message || error);
};

export interface OpenF1Meeting {
  meeting_key: number;
  meeting_name: string;
  meeting_official_name: string;
  location: string;
  country_name: string;
  circuit_short_name: string;
  date_start: string;
  year: number;
  is_cancelled?: boolean;
}

export interface OpenF1Session {
  session_key: number;
  session_name: string;
  date_start: string;
  date_end: string;
  meeting_key: number;
  is_cancelled?: boolean;
  circuit_short_name?: string;
  gmt_offset?: string; // "10:00:00", "-05:00:00"
}

// OpenF1 has the whole 2027 Melbourne weekend on winter time (+10), but the clocks go back on Sunday
// 4 April at 03:00: Friday and Saturday are still on +11, so those sessions are an hour late there. A
// late start time is a late lock. F1's published times and the Australian press have the sprint at
// 12:00 AEDT (01:00 UTC). This stops doing anything by itself once OpenF1 sends +11.
const HOUR_MS = 3_600_000;
const MELBOURNE_2027 = { from: Date.parse('2027-04-01T00:00:00Z'), clocksBack: Date.parse('2027-04-03T16:00:00Z') };

export const correctSessionTimes = (sessions: OpenF1Session[]): OpenF1Session[] =>
  sessions.map((s) => {
    if (s.circuit_short_name !== 'Melbourne' || s.gmt_offset !== '10:00:00') return s;
    const start = Date.parse(s.date_start) - HOUR_MS;
    if (start < MELBOURNE_2027.from || start >= MELBOURNE_2027.clocksBack) return s;
    return {
      ...s,
      date_start: new Date(start).toISOString(),
      date_end: new Date(Date.parse(s.date_end) - HOUR_MS).toISOString(),
      gmt_offset: '11:00:00',
    };
  });

export interface OpenF1Driver {
  driver_number: number;
  full_name: string;
  name_acronym: string;
  team_name: string;
  country_code: string;
  session_key: number;
  headshot_url?: string;
}

export interface OpenF1SessionResult {
  session_key: number;
  driver_number: number;
  position: number;
  points: number;
}

export const getMeetings = async (year: number): Promise<OpenF1Meeting[]> => {
  try {
    const response = await axios.get(`${OPENF1_API_URL}/meetings`, {
      params: { year }
    });
    return response.data;
  } catch (error) {
    logUnlessNoData('meetings', error);
    throw error;
  }
};

export const getSessions = async (meetingKey: number): Promise<OpenF1Session[]> => {
  try {
    const response = await axios.get(`${OPENF1_API_URL}/sessions`, {
      params: { meeting_key: meetingKey }
    });
    return correctSessionTimes(response.data);
  } catch (error) {
    logUnlessNoData('sessions', error);
    throw error;
  }
};

// Every session of every meeting of a year in one call (OpenF1 answers a few calls a second at most,
// so a calendar of 24 weekends must not cost 24 of them).
export const getYearSessions = async (year: number): Promise<OpenF1Session[]> => {
  try {
    const response = await axios.get(`${OPENF1_API_URL}/sessions`, {
      params: { year }
    });
    return correctSessionTimes(response.data);
  } catch (error) {
    logUnlessNoData('sessions of the year', error);
    throw error;
  }
};

export const getDrivers = async (sessionKey: number): Promise<OpenF1Driver[]> => {
  try {
    const response = await axios.get(`${OPENF1_API_URL}/drivers`, {
      params: { session_key: sessionKey }
    });
    return response.data;
  } catch (error) {
    logUnlessNoData('drivers', error);
    throw error;
  }
};

export const getSessionResults = async (sessionKey: number): Promise<OpenF1SessionResult[]> => {
  try {
    const response = await axios.get(`${OPENF1_API_URL}/session_result`, {
      params: { session_key: sessionKey }
    });
    return response.data;
  } catch (error) {
    logUnlessNoData('session results', error);
    throw error;
  }
};

export interface OpenF1QualifyingResult {
  position: number;
  driver_number: number;
  q1?: string | null;
  q2?: string | null;
  q3?: string | null;
  dnf: boolean;
  dsq: boolean;
  session_key: number;
}

function secondsToTimeStr(s: number | undefined): string | null {
  if (s == null || s <= 0) return null;
  const mins = Math.floor(s / 60);
  const secs = (s % 60).toFixed(3).padStart(6, '0');
  return `${mins}:${secs}`;
}

// Generic session key finder — matches by session name + proximity to a target date
export const findSessionKey = async (
  year: number,
  sessionName: string,
  targetDateIso: string,
  windowHours: number = 24
): Promise<number | null> => {
  const cacheKey = `of1_session:${year}:${sessionName}:${targetDateIso}`;
  if (cacheKey in sessionKeyCache) return sessionKeyCache[cacheKey];

  try {
    const response = await axios.get(`${OPENF1_API_URL}/sessions`, {
      params: { session_name: sessionName, year }
    });
    const sessions: OpenF1Session[] = response.data;
    const targetTime = new Date(targetDateIso).getTime();
    const windowMs = windowHours * 60 * 60 * 1000;

    const candidates = sessions
      .filter(s => Math.abs(new Date(s.date_start).getTime() - targetTime) < windowMs)
      .sort((a, b) =>
        Math.abs(new Date(a.date_start).getTime() - targetTime) -
        Math.abs(new Date(b.date_start).getTime() - targetTime)
      );

    const key = candidates[0]?.session_key ?? null;
    sessionKeyCache[cacheKey] = key;
    return key;
  } catch (error) {
    logUnlessNoData(`session key for ${sessionName}`, error);
    return null;
  }
};

export const getQualifyingSessionKey = async (year: number, raceDateIso: string): Promise<number | null> => {
  // Qualifying is 1–2 days before the race
  return findSessionKey(year, 'Qualifying', raceDateIso, 72);
};

export const getRaceSessionKey = async (year: number, raceDateIso: string): Promise<number | null> => {
  return findSessionKey(year, 'Race', raceDateIso, 12);
};

export const getSprintSessionKey = async (year: number, sprintDateIso: string): Promise<number | null> => {
  return findSessionKey(year, 'Sprint', sprintDateIso, 12);
};

export const getSprintQualifyingSessionKey = async (year: number, sprintDateIso: string): Promise<number | null> => {
  // Sprint qualifying is 1–2 days before the sprint race
  return findSessionKey(year, 'Sprint Qualifying', sprintDateIso, 72);
};

// OpenF1 sends a classified position as a number, but marks others with text ("RT" for
// retired, and similar) or null. Anything that is not a whole number counts as unclassified.
const numericPosition = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : typeof value === 'string' && /^\d+$/.test(value)
      ? parseInt(value, 10)
      : null;

export const getQualifyingResults = async (sessionKey: number): Promise<OpenF1QualifyingResult[]> => {
  try {
    const response = await axios.get(`${OPENF1_API_URL}/session_result`, {
      params: { session_key: sessionKey }
    });
    const raw: any[] = response.data;
    // A driver flagged dnf in qualifying (no time in the last segment) still has a
    // classified position, so nobody is dropped; one with no position at all is
    // numbered after the last classified driver.
    const sorted = raw
      .map(r => ({ ...r, position: numericPosition(r.position) }))
      .sort((a, b) => (a.position ?? 999) - (b.position ?? 999));
    let next = Math.max(0, ...sorted.map(r => r.position ?? 0)) + 1;
    return sorted
      .map(r => ({
        position:      r.position ?? next++,
        driver_number: r.driver_number,
        q1:            secondsToTimeStr(r.duration?.[0]),
        q2:            secondsToTimeStr(r.duration?.[1]),
        q3:            secondsToTimeStr(r.duration?.[2]),
        dnf:           r.dnf,
        dsq:           r.dsq,
        session_key:   r.session_key,
      }));
  } catch (error) {
    logUnlessNoData('qualifying results', error);
    return [];
  }
};

// position is null for drivers who were not classified (retired early)
export interface OpenF1RaceResult {
  session_key: number;
  driver_number: number;
  position: number;
  points: number;
  dnf: boolean;
  dsq: boolean;
  dns: boolean;
}

// Fetch race or sprint race results for a session
export const getRaceResults = async (sessionKey: number): Promise<OpenF1RaceResult[]> => {
  const cacheKey = `of1_race_results:${sessionKey}`;
  const cached = f1Cache.get<OpenF1RaceResult[]>(cacheKey);
  if (cached) return cached;

  try {
    const response = await axios.get(`${OPENF1_API_URL}/session_result`, {
      params: { session_key: sessionKey }
    });
    const raw: any[] = response.data;
    if (!raw || raw.length === 0) return [];

    const results = raw
      .map(r => ({ ...r, position: numericPosition(r.position) }))
      .sort((a, b) => (a.position ?? 999) - (b.position ?? 999))
      .map(r => ({
        session_key: r.session_key,
        driver_number: r.driver_number,
        position: r.position,
        points: r.points ?? 0,
        dnf: r.dnf ?? false,
        dsq: r.dsq ?? false,
        dns: r.dns ?? false,
      }));

    // Only cache completed sessions (all 20 drivers present)
    if (results.length >= 15) {
      f1Cache.set(cacheKey, results, CACHE_TTL.COMPLETED_SESSION);
    }
    return results;
  } catch (error) {
    logUnlessNoData('race results', error);
    return [];
  }
};

// The real starting grid (penalties applied) as OpenF1's position feed shows it before lights
// out. The feed starts about 50 minutes before the start, and its last positions before the
// session start match Jolpi's `grid` for every race checked (Spa, Budapest, Monza, Baku,
// Kuala Lumpur, Zandvoort, Marina Bay, including the penalised ones). OpenF1's own
// starting_grid endpoint has no data for 2026. Returns [] until the feed is there.
export interface OpenF1GridRow {
  driver_number: number;
  position: number;
}

const MIN_GRID_DRIVERS = 18;

export const getStartingGrid = async (sessionKey: number): Promise<OpenF1GridRow[]> => {
  const sessionResponse = await axios.get(`${OPENF1_API_URL}/sessions`, { params: { session_key: sessionKey } });
  const session: OpenF1Session | undefined = sessionResponse.data?.[0];
  if (!session) return [];

  // 'date<' is OpenF1's way of writing date <= value. Before the feed starts the answer is a 404.
  let rows: Array<{ driver_number: number; position: number; date: string }> = [];
  try {
    const positionResponse = await axios.get(`${OPENF1_API_URL}/position`, {
      params: { session_key: sessionKey, 'date<': session.date_start.slice(0, 19) },
    });
    rows = positionResponse.data || [];
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return [];
    throw error;
  }

  const latest = new Map<number, { position: number; date: string }>();
  for (const row of rows) {
    const known = latest.get(row.driver_number);
    if (!known || row.date > known.date) latest.set(row.driver_number, { position: row.position, date: row.date });
  }

  const grid = [...latest.entries()]
    .map(([driver_number, v]) => ({ driver_number, position: v.position }))
    .sort((a, b) => a.position - b.position);

  // A usable grid is complete and has each place exactly once; anything else is still arriving.
  const complete =
    grid.length >= MIN_GRID_DRIVERS &&
    grid.every((g, i) => Number.isInteger(g.position) && g.position === i + 1);
  return complete ? grid : [];
};

export const getLatestDrivers = async (year: number): Promise<OpenF1Driver[]> => {
  try {
    // Get the latest session to fetch current drivers
    const meetings = await getMeetings(year);
    if (meetings.length === 0) return [];

    const latestMeeting = meetings[meetings.length - 1];
    const sessions = await getSessions(latestMeeting.meeting_key);

    if (sessions.length === 0) return [];

    const latestSession = sessions[sessions.length - 1];
    return await getDrivers(latestSession.session_key);
  } catch (error) {
    logUnlessNoData('latest drivers', error);
    return [];
  }
};

export interface OpenF1PracticeRow {
  position: number;
  driver_number: number;
  driver_name: string;
  driver_code: string | null;
  team: string | null;
  best_time: string;
  laps: number;
}

// Practice sessions of one weekend, looked up by name and by starting 0-4 days
// before the main race. Unlike findSessionKey this never caches a miss for the
// life of the process (a session OpenF1 hasn't published yet would otherwise
// stay "missing" until a restart); misses are remembered for a minute only, and
// concurrent requests for the same session share one upstream call.
export interface OpenF1PracticeResult {
  rows: OpenF1PracticeRow[];
  // True once the session's scheduled end has passed, so the rows are final.
  over: boolean;
}

const practiceCache = new Map<string, { at: number; result: OpenF1PracticeResult }>();
const practiceInFlight = new Map<string, Promise<OpenF1PracticeResult>>();
const PRACTICE_MISS_TTL_MS = 60 * 1000;

async function fetchPracticeResults(year: number, sessionNumber: number, raceDate: Date | string): Promise<OpenF1PracticeResult> {
  const raceMs = new Date(raceDate).getTime();
  const sessionsRes = await axios.get(`${OPENF1_API_URL}/sessions`, {
    params: { session_name: `Practice ${sessionNumber}`, year },
  });
  const sessions: OpenF1Session[] = sessionsRes.data;
  const session = sessions
    .filter((s) => {
      const lead = raceMs - new Date(s.date_start).getTime();
      return lead >= 0 && lead <= 4 * 24 * 60 * 60 * 1000;
    })
    .sort((a, b) => new Date(b.date_start).getTime() - new Date(a.date_start).getTime())[0];
  if (!session) return { rows: [], over: false };

  const [resultsRes, drivers] = await Promise.all([
    axios.get(`${OPENF1_API_URL}/session_result`, { params: { session_key: session.session_key } }),
    getDrivers(session.session_key),
  ]);
  const driverMap = new Map(drivers.map((d) => [d.driver_number, d]));

  // For practice, `duration` is the single best lap in seconds.
  const raw: any[] = resultsRes.data;
  const rows = raw
    .filter((r) => r && typeof r.driver_number === 'number')
    .sort((a, b) => (a.position ?? 999) - (b.position ?? 999))
    .map((r, i) => {
      const d = driverMap.get(r.driver_number);
      const seconds = typeof r.duration === 'number' ? r.duration : r.duration?.[0];
      return {
        position: i + 1,
        driver_number: r.driver_number,
        // OpenF1 writes surnames in capitals ("Max VERSTAPPEN"); match the
        // "Max Verstappen" form used everywhere else.
        driver_name: d?.full_name
          ? d.full_name.split(' ').map((w) => (w.length > 1 && w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w)).join(' ')
          : `Driver #${r.driver_number}`,
        driver_code: d?.name_acronym || null,
        team: d?.team_name || null,
        best_time: secondsToTimeStr(seconds) || '',
        laps: Number(r.number_of_laps) || 0,
      };
    });
  return { rows, over: new Date(session.date_end).getTime() < Date.now() };
}

export const getPracticeResults = async (
  year: number,
  sessionNumber: number,
  raceDate: Date | string
): Promise<OpenF1PracticeResult> => {
  const key = `${year}:${sessionNumber}:${new Date(raceDate).getTime()}`;
  const cached = practiceCache.get(key);
  if (cached && (cached.result.over || Date.now() - cached.at < PRACTICE_MISS_TTL_MS)) return cached.result;

  const pending = practiceInFlight.get(key);
  if (pending) return pending;

  const request = fetchPracticeResults(year, sessionNumber, raceDate)
    .catch((error) => {
      logUnlessNoData(`FP${sessionNumber} results`, error);
      return { rows: [], over: false } as OpenF1PracticeResult;
    })
    .then((result) => {
      practiceCache.set(key, { at: Date.now(), result });
      practiceInFlight.delete(key);
      return result;
    });
  practiceInFlight.set(key, request);
  return request;
};
