import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase } from '../../testing/testDb';
import { f1Cache } from '../../utils/cache';
import { findSeasonOpener, getSeasonOpener, type OpenerSource } from '../seasonOpener';

// Shaped like OpenF1's answers (checked against the live 2027 calendar, 10 Dec 2026).
const meeting = (key: number, name: string, dateStart: string, year: number) => ({
  meeting_key: key,
  meeting_name: name,
  meeting_official_name: name,
  location: 'X',
  country_name: name.replace(' Grand Prix', ''),
  circuit_short_name: 'X',
  date_start: dateStart,
  year,
});
const session = (meetingKey: number, name: string, start: string) => ({
  session_key: meetingKey * 10,
  session_name: name,
  date_start: start,
  date_end: start,
  meeting_key: meetingKey,
});

const SPRINT_WEEKEND = [
  session(1310, 'Practice 1', '2027-03-12T11:30:00+00:00'),
  session(1310, 'Sprint Qualifying', '2027-03-12T15:30:00+00:00'),
  session(1310, 'Sprint', '2027-03-13T12:00:00+00:00'),
  session(1310, 'Qualifying', '2027-03-13T16:00:00+00:00'),
  session(1310, 'Race', '2027-03-14T15:00:00+00:00'),
];
const PLAIN_WEEKEND = [
  session(1311, 'Practice 1', '2027-03-19T11:30:00+00:00'),
  session(1311, 'Practice 2', '2027-03-19T15:00:00+00:00'),
  session(1311, 'Practice 3', '2027-03-20T12:30:00+00:00'),
  session(1311, 'Qualifying', '2027-03-20T16:00:00+00:00'),
  session(1311, 'Race', '2027-03-21T17:00:00+00:00'),
];

const MEETINGS: Record<number, ReturnType<typeof meeting>[]> = {
  2026: [meeting(1200, 'Abu Dhabi Grand Prix', '2026-12-04T09:30:00+00:00', 2026)],
  // Not in date order and testing first on purpose: the opener is the first Grand Prix by date.
  2027: [
    meeting(1311, 'Saudi Arabian Grand Prix', '2027-03-19T11:30:00+00:00', 2027),
    meeting(1310, 'Bahrain Grand Prix', '2027-03-12T11:30:00+00:00', 2027),
    meeting(1309, 'Pre-Season Testing', '2027-02-24T04:00:00+00:00', 2027),
  ],
};

const fakeSource = (overrides: Partial<OpenerSource> = {}): OpenerSource & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    getMeetings: async (year) => {
      calls.push(`meetings ${year}`);
      return MEETINGS[year] ?? [];
    },
    getSessions: async (key) => {
      calls.push(`sessions ${key}`);
      if (key === 1200) return [session(1200, 'Race', '2026-12-06T13:00:00+00:00')];
      return key === 1310 ? SPRINT_WEEKEND : key === 1311 ? PLAIN_WEEKEND : [];
    },
    ...overrides,
  };
};

const DECEMBER = new Date('2026-12-10T12:00:00Z');

before(async () => {
  await resetTestDatabase();
});
after(closeTestDatabase);
beforeEach(async () => {
  f1Cache.clear();
  await query('DELETE FROM races');
});

test('the_opener_is_round_one_of_next_season_and_testing_does_not_count', async () => {
  const opener = await findSeasonOpener(fakeSource(), DECEMBER);
  assert.deepEqual(opener, {
    season: 2027,
    race_name: 'Bahrain Grand Prix',
    country: 'Bahrain',
    weekend_start: '2027-03-12T11:30:00.000Z',
    race_start: '2027-03-14T15:00:00.000Z',
    predictions_open: '2027-03-11T15:00:00.000Z', // 3 days before lights out
    has_sprint: true,
  });
});

test('a_weekend_without_a_sprint_session_says_so', async () => {
  const source = fakeSource({ getMeetings: async () => [meeting(1311, 'Saudi Arabian Grand Prix', '2027-03-19T11:30:00+00:00', 2027)] });
  const opener = await findSeasonOpener(source, DECEMBER);
  assert.equal(opener?.has_sprint, false);
  assert.equal(opener?.race_start, '2027-03-21T17:00:00.000Z');
});

test('a_season_that_has_already_started_is_not_an_opener', async () => {
  // March 2027, Bahrain is over; 2028 is not published. Showing Saudi Arabia as "season opens" would be wrong.
  const opener = await findSeasonOpener(fakeSource(), new Date('2027-05-01T12:00:00Z'));
  assert.equal(opener, null);
});

test('nothing_when_openf1_has_no_future_season', async () => {
  const source = fakeSource({ getMeetings: async () => [] });
  assert.equal(await findSeasonOpener(source, DECEMBER), null);
});

test('nothing_when_openf1_is_down_and_it_never_throws', async () => {
  const down = fakeSource({
    getMeetings: async () => {
      throw new Error('503');
    },
  });
  assert.equal(await findSeasonOpener(down, DECEMBER), null);
  const noSessions = fakeSource({
    getSessions: async () => {
      throw new Error('404');
    },
  });
  assert.equal(await findSeasonOpener(noSessions, DECEMBER), null);
});

test('nothing_when_the_race_session_is_missing', async () => {
  const source = fakeSource({ getSessions: async () => SPRINT_WEEKEND.filter((s) => s.session_name !== 'Race') });
  assert.equal(await findSeasonOpener(source, DECEMBER), null);
});

// The ::timestamptz::timestamp cast keeps the stored time right whatever zone the database session is in
// (a bare '...Z' literal loses its zone in a timestamp column; the Pi runs on UTC, a laptop may not).
const loadOurCalendar = async () => {
  await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, qualifying_date, race_type, status) VALUES
       (2027, 1, 'Bahrain Grand Prix', 'Sakhir', 'Bahrain', '2027-03-14T15:00:00Z'::timestamptz::timestamp, '2027-03-13T16:00:00Z'::timestamptz::timestamp, 'main', 'upcoming'),
       (2027, 1, 'Bahrain Grand Prix Sprint', 'Sakhir', 'Bahrain', '2027-03-13T12:00:00Z'::timestamptz::timestamp, NULL, 'sprint', 'upcoming'),
       (2027, 2, 'Saudi Arabian Grand Prix', 'Jeddah', 'Saudi Arabia', '2027-03-21T18:00:00Z'::timestamptz::timestamp, '2027-03-20T17:00:00Z'::timestamptz::timestamp, 'main', 'upcoming')`
  );
};

test('once_our_calendar_has_the_opener_the_countdown_runs_from_it_and_openf1_is_not_asked', async () => {
  await loadOurCalendar();
  const source = fakeSource();
  const opener = await getSeasonOpener(DECEMBER, source);
  assert.deepEqual(
    { ...opener, weekend_start: undefined },
    {
      season: 2027,
      race_name: 'Bahrain Grand Prix', // the main race's name, not the sprint's
      country: 'Bahrain',
      weekend_start: undefined,
      race_start: '2027-03-14T15:00:00.000Z',
      predictions_open: '2027-03-11T15:00:00.000Z',
      has_sprint: true,
    }
  );
  assert.equal(opener?.weekend_start, '2027-03-13T12:00:00.000Z', 'the earliest session we have on record');
  assert.deepEqual(source.calls, []);
});

test('the_countdown_is_gone_the_moment_predictions_open', async () => {
  await loadOurCalendar();
  const source = fakeSource();
  assert.equal(await getSeasonOpener(new Date('2027-03-11T14:59:59Z'), source).then((o) => o?.race_name), 'Bahrain Grand Prix');
  assert.equal(await getSeasonOpener(new Date('2027-03-11T15:00:00Z'), source), null);
  assert.deepEqual(source.calls, []);
});

test('mid_season_with_the_calendar_loaded_there_is_no_countdown_and_no_lookup', async () => {
  await loadOurCalendar();
  await query(`UPDATE races SET status = 'completed' WHERE round = 1`);
  const source = fakeSource();
  assert.equal(await getSeasonOpener(new Date('2027-03-16T12:00:00Z'), source), null);
  assert.deepEqual(source.calls, []);
});

test('with_no_upcoming_race_in_our_calendar_it_answers_and_remembers_the_answer', async () => {
  const source = fakeSource();
  const first = await getSeasonOpener(DECEMBER, source);
  assert.equal(first?.race_name, 'Bahrain Grand Prix');
  const callsAfterFirst = source.calls.length;
  const second = await getSeasonOpener(DECEMBER, source);
  assert.deepEqual(second, first);
  assert.equal(source.calls.length, callsAfterFirst, 'a public page must not call OpenF1 for every visitor');
});

test('a_failed_lookup_is_remembered_briefly_too', async () => {
  let asked = 0;
  const down = fakeSource({
    getMeetings: async () => {
      asked++;
      throw new Error('503');
    },
  });
  assert.equal(await getSeasonOpener(DECEMBER, down), null);
  assert.equal(await getSeasonOpener(DECEMBER, down), null);
  assert.equal(asked, 1, 'one lookup for the first request, none for the second');
});

test('a_season_that_is_over_costs_no_session_lookup_because_openf1_rate_limits', async () => {
  const source = fakeSource();
  await findSeasonOpener(source, DECEMBER);
  assert.deepEqual(source.calls, ['meetings 2026', 'meetings 2027', 'sessions 1310']);
});
