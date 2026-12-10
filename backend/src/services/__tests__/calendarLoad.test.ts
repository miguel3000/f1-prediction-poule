import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase } from '../../testing/testDb';
import {
  weekendsFromOpenF1,
  weekendsFromJolpi,
  loadCalendar,
  saveCalendar,
  CalendarSourceError,
  type CalendarWeekend,
} from '../calendarLoad';
import type { JolpiRace } from '../jolpiService';

// Shaped like OpenF1's answers (checked against the live 2027 calendar, 10 Dec 2026): meetings in
// no particular order, testing among them, and one flat list of sessions for the whole year.
const meeting = (key: number, name: string, dateStart: string, extra: Record<string, unknown> = {}) => ({
  meeting_key: key,
  meeting_name: name,
  meeting_official_name: name.toUpperCase(),
  location: 'Somewhere',
  country_name: `${name.replace(' Grand Prix', '')}land`,
  circuit_short_name: `${name.split(' ')[0]} Circuit`,
  date_start: dateStart,
  year: 2027,
  is_cancelled: false,
  ...extra,
});
const session = (meetingKey: number, name: string, start: string) => ({
  session_key: meetingKey * 10 + name.length,
  session_name: name,
  date_start: start,
  date_end: start,
  meeting_key: meetingKey,
});

const MEETINGS = [
  meeting(1311, 'Saudi Arabian Grand Prix', '2027-03-19T11:30:00+00:00'),
  meeting(1310, 'Bahrain Grand Prix', '2027-03-12T11:30:00+00:00'),
  meeting(1309, 'Pre-Season Testing', '2027-02-24T04:00:00+00:00'),
];
const SESSIONS = [
  session(1309, 'Day 1', '2027-02-24T04:00:00+00:00'),
  // Bahrain is a sprint weekend
  session(1310, 'Practice 1', '2027-03-12T11:30:00+00:00'),
  session(1310, 'Sprint Qualifying', '2027-03-12T15:30:00+00:00'),
  session(1310, 'Sprint', '2027-03-13T12:00:00+00:00'),
  session(1310, 'Qualifying', '2027-03-13T16:00:00+00:00'),
  session(1310, 'Race', '2027-03-14T15:00:00+00:00'),
  // Saudi Arabia is not
  session(1311, 'Practice 1', '2027-03-19T11:30:00+00:00'),
  session(1311, 'Practice 2', '2027-03-19T15:00:00+00:00'),
  session(1311, 'Practice 3', '2027-03-20T12:30:00+00:00'),
  session(1311, 'Qualifying', '2027-03-20T16:00:00+00:00'),
  session(1311, 'Race', '2027-03-21T17:00:00+00:00'),
];

test('testing_is_not_a_round_and_rounds_follow_the_date_order_not_the_order_openf1_lists_them', () => {
  const weekends = weekendsFromOpenF1(MEETINGS, SESSIONS);
  assert.deepEqual(
    weekends.map((w) => [w.round, w.raceName]),
    [[1, 'Bahrain Grand Prix'], [2, 'Saudi Arabian Grand Prix']]
  );
});

test('the_race_and_qualifying_starts_are_the_real_instants_from_the_sessions', () => {
  const bahrain = weekendsFromOpenF1(MEETINGS, SESSIONS)[0];
  assert.equal(bahrain.raceStart.toISOString(), '2027-03-14T15:00:00.000Z');
  assert.equal(bahrain.raceTime, '15:00:00Z');
  assert.equal(bahrain.qualifyingStart?.toISOString(), '2027-03-13T16:00:00.000Z');
});

test('a_weekend_has_a_sprint_exactly_when_it_has_a_sprint_session', () => {
  const [bahrain, saudi] = weekendsFromOpenF1(MEETINGS, SESSIONS);
  assert.equal(bahrain.sprint?.start.toISOString(), '2027-03-13T12:00:00.000Z');
  assert.equal(bahrain.sprint?.time, '12:00:00Z');
  assert.equal(saudi.sprint, null);
});

test('sprint_qualifying_is_not_mistaken_for_the_sprint_or_for_qualifying', () => {
  // Only a Sprint Qualifying session on a weekend: no sprint, and the qualifying start is the real one.
  const sessions = [
    session(1311, 'Sprint Qualifying', '2027-03-19T15:30:00+00:00'),
    session(1311, 'Qualifying', '2027-03-20T16:00:00+00:00'),
    session(1311, 'Race', '2027-03-21T17:00:00+00:00'),
  ];
  const [only] = weekendsFromOpenF1([MEETINGS[0]], sessions);
  assert.equal(only.sprint, null);
  assert.equal(only.qualifyingStart?.toISOString(), '2027-03-20T16:00:00.000Z');
});

test('a_cancelled_weekend_is_left_out_and_the_rounds_after_it_close_up', () => {
  const meetings = [
    meeting(1310, 'Bahrain Grand Prix', '2027-03-12T11:30:00+00:00', { is_cancelled: true }),
    MEETINGS[0],
  ];
  const weekends = weekendsFromOpenF1(meetings, SESSIONS);
  assert.deepEqual(weekends.map((w) => [w.round, w.raceName]), [[1, 'Saudi Arabian Grand Prix']]);
});

test('a_weekend_without_a_race_session_stops_the_load_instead_of_shifting_every_later_round', () => {
  const noRace = SESSIONS.filter((s) => !(s.meeting_key === 1310 && s.session_name === 'Race'));
  assert.throws(() => weekendsFromOpenF1(MEETINGS, noRace), (e: unknown) => e instanceof CalendarSourceError && /Bahrain Grand Prix/.test(e.message));
});

test('no_meetings_at_all_is_an_empty_calendar_not_an_error', () => {
  assert.deepEqual(weekendsFromOpenF1([], []), []);
});

// ---- Jolpi: the mapping that used to live inside the controller, kept exactly -----------------

const jolpiRace = (round: number, sprint: boolean): JolpiRace => ({
  season: '2026',
  round: String(round),
  raceName: `Round ${round} Grand Prix`,
  Circuit: { circuitId: 'c', circuitName: `Circuit ${round}`, Location: { locality: 'L', country: 'Testland' } },
  date: '2026-05-03',
  time: '19:00:00Z',
  Qualifying: { date: '2026-05-02', time: '20:00:00Z' },
  ...(sprint ? { Sprint: { date: '2026-05-02', time: '16:00:00Z' } } : {}),
});

test('a_jolpi_weekend_keeps_its_own_time_strings_and_has_a_sprint_only_when_the_schedule_lists_one', () => {
  const [plain, withSprint] = weekendsFromJolpi([jolpiRace(4, false), jolpiRace(5, true)]);
  assert.equal(plain.round, 4);
  assert.equal(plain.circuitName, 'Circuit 4');
  assert.equal(plain.country, 'Testland');
  assert.equal(plain.raceStart.toISOString(), '2026-05-03T19:00:00.000Z');
  assert.equal(plain.raceTime, '19:00:00Z');
  assert.equal(plain.qualifyingStart?.toISOString(), '2026-05-02T20:00:00.000Z');
  assert.equal(plain.sprint, null);
  assert.equal(withSprint.sprint?.start.toISOString(), '2026-05-02T16:00:00.000Z');
  assert.equal(withSprint.sprint?.time, '16:00:00Z');
});

// ---- which source ---------------------------------------------------------------------------

const weekend = (round: number): CalendarWeekend => ({
  round,
  raceName: `Round ${round} Grand Prix`,
  circuitName: 'C',
  country: 'T',
  raceStart: new Date('2027-03-14T15:00:00Z'),
  raceTime: '15:00:00Z',
  qualifyingStart: null,
  sprint: null,
});

test('the_official_calendar_from_jolpi_is_used_when_it_has_races', async () => {
  let openF1Asked = false;
  const result = await loadCalendar(2026, {
    jolpi: async () => [jolpiRace(1, false)],
    openF1: async () => { openF1Asked = true; return [weekend(1)]; },
  });
  assert.equal(result.source, 'jolpi');
  assert.equal(result.weekends.length, 1);
  assert.equal(openF1Asked, false, 'OpenF1 is a fallback, not a second opinion');
});

test('openf1_fills_in_only_when_jolpi_has_no_races_for_the_season', async () => {
  const result = await loadCalendar(2027, { jolpi: async () => [], openF1: async () => [weekend(1), weekend(2)] });
  assert.equal(result.source, 'openf1');
  assert.deepEqual(result.weekends.map((w) => w.round), [1, 2]);
});

test('a_jolpi_failure_is_reported_and_never_papered_over_with_openf1', async () => {
  await assert.rejects(
    loadCalendar(2026, { jolpi: async () => { throw new Error('jolpi down'); }, openF1: async () => [weekend(1)] }),
    /jolpi down/
  );
});

test('no_calendar_anywhere_gives_an_empty_result', async () => {
  const result = await loadCalendar(2030, { jolpi: async () => [], openF1: async () => [] });
  assert.equal(result.source, 'none');
  assert.deepEqual(result.weekends, []);
});

// ---- saving ---------------------------------------------------------------------------------

before(async () => { await resetTestDatabase(); });
after(async () => { await closeTestDatabase(); });
beforeEach(async () => {
  await query('DELETE FROM races');
});

const future = (days: number) => new Date(Date.now() + days * 86_400_000);

const sprintWeekend = (round: number, days: number): CalendarWeekend => ({
  round,
  raceName: `Round ${round} Grand Prix`,
  circuitName: 'Test Circuit',
  country: 'Testland',
  raceStart: future(days + 1),
  raceTime: '15:00:00Z',
  qualifyingStart: future(days),
  sprint: { start: future(days - 0.5), time: '12:00:00Z' },
});

test('saving_stores_the_main_race_with_its_qualifying_time_and_the_sprint_as_its_own_row', async () => {
  const saved = await saveCalendar(2027, [sprintWeekend(1, 100)]);
  assert.deepEqual(saved, { mainRaces: 1, totalWithSprints: 2 });
  const rows = (await query(`SELECT race_type, race_name, status, qualifying_date, race_time FROM races WHERE season = 2027 ORDER BY race_type`)).rows;
  assert.deepEqual(rows.map((r: any) => [r.race_type, r.race_name, r.status]), [
    ['main', 'Round 1 Grand Prix', 'upcoming'],
    ['sprint', 'Round 1 Grand Prix Sprint', 'upcoming'],
  ]);
  assert.ok(rows.find((r: any) => r.race_type === 'main').qualifying_date, 'the main race has its qualifying time');
  assert.equal(rows.find((r: any) => r.race_type === 'sprint').race_time, '12:00:00Z');
});

test('a_weekend_that_has_already_been_raced_is_stored_as_completed', async () => {
  await saveCalendar(2027, [{ ...sprintWeekend(1, -10), sprint: null }]);
  const row = (await query(`SELECT status FROM races WHERE season = 2027`)).rows[0];
  assert.equal(row.status, 'completed');
});

test('saving_again_moves_a_changed_time_and_creates_no_duplicates', async () => {
  await saveCalendar(2027, [sprintWeekend(1, 100)]);
  const moved = { ...sprintWeekend(1, 100), raceStart: future(105), raceTime: '16:00:00Z' };
  await saveCalendar(2027, [moved]);
  const rows = (await query(`SELECT race_date, race_time FROM races WHERE season = 2027 AND race_type = 'main'`)).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].race_time, '16:00:00Z');
});

test('a_sprint_row_the_schedule_no_longer_lists_is_removed_when_nobody_used_it', async () => {
  await saveCalendar(2027, [sprintWeekend(1, 100)]);
  await saveCalendar(2027, [{ ...sprintWeekend(1, 100), sprint: null }]);
  const sprints = (await query(`SELECT 1 FROM races WHERE season = 2027 AND race_type = 'sprint'`)).rows;
  assert.equal(sprints.length, 0);
});

test('saving_an_empty_calendar_removes_nothing', async () => {
  await saveCalendar(2027, [sprintWeekend(1, 100)]);
  await saveCalendar(2027, []);
  const rows = (await query(`SELECT 1 FROM races WHERE season = 2027`)).rows;
  assert.equal(rows.length, 2);
});
