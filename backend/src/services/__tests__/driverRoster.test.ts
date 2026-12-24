import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { loadRoster, saveRoster, type RosterDeps, type RosterDriver } from '../driverRoster';

// ---- fixtures shaped like OpenF1's answers ---------------------------------------------------

const NOW = new Date('2026-12-10T12:00:00Z');

const meeting = (key: number, name: string, dateStart: string, year: number) => ({
  meeting_key: key,
  meeting_name: name,
  meeting_official_name: name,
  location: 'X',
  country_name: 'X',
  circuit_short_name: 'X',
  date_start: dateStart,
  year,
  is_cancelled: false,
});
const session = (sessionKey: number, meetingKey: number, name: string, start: string, end: string) => ({
  session_key: sessionKey,
  session_name: name,
  date_start: start,
  date_end: end,
  meeting_key: meetingKey,
});
const driver = (number: number, name: string, team = 'Team A') => ({
  driver_number: number,
  full_name: name,
  name_acronym: name.slice(-3).toUpperCase(),
  team_name: team,
  country_code: 'XXX',
  session_key: 0,
  headshot_url: `https://img.example/${number}.png`,
});

// 2026: Abu Dhabi is over. 2027: testing and round 1 are still to come.
const MEETINGS: Record<number, ReturnType<typeof meeting>[]> = {
  2026: [meeting(1200, 'Qatar Grand Prix', '2026-11-27T10:00:00Z', 2026), meeting(1201, 'Abu Dhabi Grand Prix', '2026-12-04T09:30:00Z', 2026)],
  2027: [meeting(1309, 'Pre-Season Testing', '2027-02-24T04:00:00Z', 2027), meeting(1310, 'Bahrain Grand Prix', '2027-03-12T11:30:00Z', 2027)],
};
const SESSIONS: Record<number, ReturnType<typeof session>[]> = {
  2026: [
    session(120001, 1200, 'Race', '2026-11-29T15:00:00Z', '2026-11-29T17:00:00Z'),
    session(120101, 1201, 'Qualifying', '2026-12-05T14:00:00Z', '2026-12-05T15:00:00Z'),
    session(120102, 1201, 'Race', '2026-12-06T13:00:00Z', '2026-12-06T15:00:00Z'),
  ],
  2027: [
    session(130901, 1309, 'Day 1', '2027-02-24T04:00:00Z', '2027-02-24T13:00:00Z'),
    session(131001, 1310, 'Practice 1', '2027-03-12T11:30:00Z', '2027-03-12T12:30:00Z'),
    session(131005, 1310, 'Race', '2027-03-14T15:00:00Z', '2027-03-14T17:00:00Z'),
  ],
};
const GRID_2026 = [driver(1, 'Lando NORRIS', 'McLaren'), driver(3, 'Max VERSTAPPEN', 'Red Bull Racing')];

const deps = (over: Partial<RosterDeps> & { entries?: Record<number, ReturnType<typeof driver>[]> } = {}): RosterDeps => {
  const entries = over.entries ?? { 120102: GRID_2026 };
  return {
    now: NOW,
    meetings: async (year) => MEETINGS[year] ?? [],
    sessions: async (year) => SESSIONS[year] ?? [],
    drivers: async (key) => entries[key] ?? [],
    ...over,
  };
};

// ---- which list --------------------------------------------------------------------------------

test('the_roster_is_the_entry_list_of_the_latest_finished_race_weekend_session_of_the_season', async () => {
  const result = await loadRoster(2026, deps());
  assert.equal(result.source, 'season');
  assert.deepEqual(result.drivers.map((d) => d.number), [1, 3]);
});

test('a_session_that_has_not_finished_yet_is_not_used', async () => {
  const early = new Date('2026-12-06T14:00:00Z'); // Abu Dhabi's race is still running
  const calls: number[] = [];
  const result = await loadRoster(2026, deps({
    now: early,
    drivers: async (key) => { calls.push(key); return key === 120101 ? [driver(1, 'Lando NORRIS')] : []; },
  }));
  assert.equal(calls[0], 120101, 'the race is not over, so the newest finished session is qualifying');
  assert.deepEqual(result.drivers.map((d) => d.number), [1]);
});

test('a_finished_session_with_no_driver_data_yet_falls_back_to_the_one_before_it', async () => {
  const result = await loadRoster(2026, deps({ entries: { 120101: GRID_2026 } }));
  assert.equal(result.source, 'season');
  assert.deepEqual(result.drivers.map((d) => d.number), [1, 3]);
});

test('testing_never_counts_because_a_day_of_testing_does_not_list_every_driver', async () => {
  const asked: number[] = [];
  const later = new Date('2027-03-01T12:00:00Z'); // testing is over, round 1 has not started
  const result = await loadRoster(2027, deps({
    now: later,
    drivers: async (key) => { asked.push(key); return key === 130901 ? [driver(99, 'Test DRIVER')] : key === 120102 ? GRID_2026 : []; },
  }));
  assert.ok(!asked.includes(130901), 'the testing day was never asked for');
  assert.equal(result.source, 'carried_over');
  assert.deepEqual(result.drivers.map((d) => d.number), [1, 3]);
});

test('a_season_that_has_not_started_carries_over_last_seasons_roster_and_says_so', async () => {
  const result = await loadRoster(2027, deps());
  assert.equal(result.source, 'carried_over');
  assert.equal(result.fromSeason, 2026);
  assert.deepEqual(result.drivers.map((d) => d.number), [1, 3]);
});

test('once_the_first_weekend_of_the_season_has_run_its_own_entry_list_wins_over_the_carried_over_one', async () => {
  const afterFp1 = new Date('2027-03-12T13:00:00Z');
  const result = await loadRoster(2027, deps({
    now: afterFp1,
    entries: { 131001: [driver(7, 'New DRIVER')], 120102: GRID_2026 },
  }));
  assert.equal(result.source, 'season');
  assert.deepEqual(result.drivers.map((d) => d.number), [7]);
});

test('only_the_previous_season_is_carried_over_never_one_from_further_back', async () => {
  const result = await loadRoster(2028, deps()); // 2027 has no finished session and 2026 is two seasons back
  assert.equal(result.source, 'none');
  assert.deepEqual(result.drivers, []);
});

test('nothing_anywhere_is_an_empty_roster', async () => {
  const result = await loadRoster(2026, deps({ entries: {} }));
  assert.equal(result.source, 'none');
  assert.deepEqual(result.drivers, []);
});

test('a_roster_entry_carries_the_number_name_acronym_team_and_headshot', async () => {
  const [norris] = (await loadRoster(2026, deps())).drivers;
  assert.deepEqual(norris, {
    number: 1,
    name: 'Lando NORRIS',
    nameAcronym: 'RIS',
    team: 'McLaren',
    nationality: 'XXX',
    imageUrl: 'https://img.example/1.png',
  });
});

// ---- saving ------------------------------------------------------------------------------------

const entry = (number: number, name: string, over: Partial<RosterDriver> = {}): RosterDriver => ({
  number,
  name,
  nameAcronym: name.slice(-3).toUpperCase(),
  team: 'Team A',
  nationality: null,
  imageUrl: null,
  ...over,
});
// A full grid of 20, so the "is this list complete" guard is satisfied
const FULL = Array.from({ length: 20 }, (_, i) => entry(i + 1, `Driver Number${i + 1}`));

before(async () => { await resetTestDatabase(); });
after(async () => { await closeTestDatabase(); });
beforeEach(async () => {
  await query('DELETE FROM predictions');
  await query('DELETE FROM race_results');
  await query('DELETE FROM races');
  await query('DELETE FROM drivers');
});

const numbersOf = async (season: number) =>
  (await query('SELECT driver_number FROM drivers WHERE season = $1 ORDER BY driver_number', [season])).rows.map((r: any) => r.driver_number);

test('saving_a_roster_adds_the_drivers_to_the_season_and_reports_how_many', async () => {
  const saved = await saveRoster(2027, FULL);
  assert.equal(saved.saved, 20);
  assert.equal((await numbersOf(2027)).length, 20);
});

test('saving_again_updates_a_driver_in_place_instead_of_adding_a_second_row', async () => {
  await saveRoster(2027, FULL);
  await saveRoster(2027, FULL.map((d) => (d.number === 5 ? { ...d, team: 'New Team' } : d)));
  const rows = (await query(`SELECT team FROM drivers WHERE season = 2027 AND driver_number = 5`)).rows;
  assert.deepEqual(rows.map((r: any) => r.team), ['New Team']);
});

test('a_new_season_takes_nationality_from_the_same_driver_the_season_before_when_the_source_has_none', async () => {
  await query(`INSERT INTO drivers (driver_number, name, team, nationality, season) VALUES (1, 'Driver Number1', 'Old', 'British', 2026)`);
  await saveRoster(2027, FULL);
  const row = (await query(`SELECT nationality FROM drivers WHERE season = 2027 AND driver_number = 1`)).rows[0];
  assert.equal(row.nationality, 'British');
  const other = (await query(`SELECT nationality FROM drivers WHERE season = 2027 AND driver_number = 2`)).rows[0];
  assert.equal(other.nationality, null, 'no earlier row, nothing to carry');
});

test('the_nationality_match_ignores_capital_letters_because_the_sources_write_names_differently', async () => {
  await query(`INSERT INTO drivers (driver_number, name, team, nationality, season) VALUES (1, 'Driver NUMBER1', 'Old', 'Dutch', 2026)`);
  await saveRoster(2027, FULL);
  const row = (await query(`SELECT nationality FROM drivers WHERE season = 2027 AND driver_number = 1`)).rows[0];
  assert.equal(row.nationality, 'Dutch');
});

test('a_sync_never_blanks_a_nationality_that_is_already_stored', async () => {
  await saveRoster(2027, FULL);
  await query(`UPDATE drivers SET nationality = 'Finnish' WHERE season = 2027 AND driver_number = 7`);
  await saveRoster(2027, FULL); // the source still has no nationality
  const row = (await query(`SELECT nationality FROM drivers WHERE season = 2027 AND driver_number = 7`)).rows[0];
  assert.equal(row.nationality, 'Finnish');
});

test('a_driver_missing_from_the_new_list_is_removed_when_nothing_refers_to_him', async () => {
  await saveRoster(2027, FULL);
  const saved = await saveRoster(2027, FULL.filter((d) => d.number !== 20));
  assert.equal(saved.removed, 1);
  assert.ok(!(await numbersOf(2027)).includes(20));
});

test('a_driver_somebody_predicted_stays_even_when_the_new_list_does_not_have_him', async () => {
  await saveRoster(2027, FULL);
  const raceId = (
    await query(`INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
                 VALUES (2027, 1, 'R', 'C', 'T', NOW() + interval '30 days', 'main', 'upcoming') RETURNING id`)
  ).rows[0].id;
  const user = await createTestUser({ nickname: 'Picker' });
  const picked = (await query(`SELECT id FROM drivers WHERE season = 2027 AND driver_number = 20`)).rows[0].id;
  await query(`INSERT INTO predictions (user_id, race_id, position_1) VALUES ($1, $2, $3)`, [user.id, raceId, picked]);
  const saved = await saveRoster(2027, FULL.filter((d) => d.number !== 20));
  assert.equal(saved.removed, 0);
  assert.ok((await numbersOf(2027)).includes(20));
});

test('a_driver_with_a_stored_result_stays_even_when_the_new_list_does_not_have_him', async () => {
  await saveRoster(2027, FULL);
  const raceId = (
    await query(`INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
                 VALUES (2027, 1, 'R', 'C', 'T', NOW() - interval '1 day', 'main', 'completed') RETURNING id`)
  ).rows[0].id;
  const raced = (await query(`SELECT id FROM drivers WHERE season = 2027 AND driver_number = 20`)).rows[0].id;
  await query(`INSERT INTO race_results (race_id, driver_id, position, points) VALUES ($1, $2, 1, 25)`, [raceId, raced]);
  const saved = await saveRoster(2027, FULL.filter((d) => d.number !== 20));
  assert.equal(saved.removed, 0);
  assert.equal((await query(`SELECT 1 FROM race_results WHERE driver_id = $1`, [raced])).rows.length, 1, 'the result was not cascaded away');
});

test('a_short_list_is_never_taken_for_the_whole_grid_so_nobody_is_removed_on_it', async () => {
  await saveRoster(2027, FULL);
  const saved = await saveRoster(2027, FULL.slice(0, 10));
  assert.equal(saved.removed, 0);
  assert.equal((await numbersOf(2027)).length, 20);
});

test('other_seasons_are_left_alone', async () => {
  await saveRoster(2026, FULL);
  await saveRoster(2027, FULL.slice(0, 18));
  assert.equal((await numbersOf(2026)).length, 20);
});

// ---- a new car number is the same driver ------------------------------------------------------

// Eighteen others, numbered out of the way, so the list counts as a complete grid
const OTHERS = Array.from({ length: 18 }, (_, i) => entry(i + 21, `Filler Number${i + 1}`));

const rowsNamed = async (surname: string) =>
  (await query(`SELECT id, driver_number FROM drivers WHERE season = 2027 AND name ILIKE $1 ORDER BY id`, [`%${surname}`])).rows;

const pickEverywhere = async (driverId: number) => {
  const raceId = (
    await query(`INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
                 VALUES (2027, 1, 'R', 'C', 'T', NOW() + interval '30 days', 'main', 'upcoming') RETURNING id`)
  ).rows[0].id;
  const user = await createTestUser();
  await query(`INSERT INTO predictions (user_id, race_id, position_1) VALUES ($1, $2, $3)`, [user.id, raceId, driverId]);
};

test('a_driver_who_takes_a_new_car_number_keeps_the_row_the_picks_point_at', async () => {
  await saveRoster(2027, [entry(1, 'Lando NORRIS'), ...OTHERS]);
  const [before] = await rowsNamed('NORRIS');
  await pickEverywhere(before.id);
  await saveRoster(2027, [entry(4, 'Lando NORRIS'), ...OTHERS]);
  assert.deepEqual(await rowsNamed('NORRIS'), [{ id: before.id, driver_number: 4 }]);
});

test('two_drivers_who_swap_numbers_each_keep_their_row', async () => {
  await saveRoster(2027, [entry(1, 'Lando NORRIS'), entry(4, 'Kimi ANTONELLI'), ...OTHERS]);
  const [norris] = await rowsNamed('NORRIS');
  const [antonelli] = await rowsNamed('ANTONELLI');
  await saveRoster(2027, [entry(4, 'Lando NORRIS'), entry(1, 'Kimi ANTONELLI'), ...OTHERS]);
  assert.deepEqual(await rowsNamed('NORRIS'), [{ id: norris.id, driver_number: 4 }]);
  assert.deepEqual(await rowsNamed('ANTONELLI'), [{ id: antonelli.id, driver_number: 1 }]);
});

test('the_same_name_written_with_accents_or_other_capitals_is_the_same_driver', async () => {
  await saveRoster(2027, [entry(51, 'Rafael CAMARA'), ...OTHERS]);
  const [before] = await rowsNamed('CAMARA');
  await saveRoster(2027, [entry(50, 'Rafael Câmara'), ...OTHERS]);
  const rows = (await query(`SELECT id, driver_number FROM drivers WHERE season = 2027 AND name ILIKE 'rafael%'`)).rows;
  assert.deepEqual(rows, [{ id: before.id, driver_number: 50 }]);
});

test('a_driver_who_has_raced_under_a_number_keeps_that_row_for_its_results', async () => {
  await saveRoster(2027, [entry(39, 'Oliver BEARMAN'), ...OTHERS]);
  const [raced] = await rowsNamed('BEARMAN');
  const raceId = (
    await query(`INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
                 VALUES (2027, 2, 'R', 'C', 'T', NOW() - interval '1 day', 'main', 'completed') RETURNING id`)
  ).rows[0].id;
  await query(`INSERT INTO race_results (race_id, driver_id, position, points) VALUES ($1, $2, 7, 6)`, [raceId, raced.id]);
  await saveRoster(2027, [entry(50, 'Oliver BEARMAN'), ...OTHERS]);
  assert.deepEqual((await rowsNamed('BEARMAN')).map((r: any) => r.driver_number), [39, 50]);
});

test('a_name_that_is_already_stored_twice_never_stops_a_sync', async () => {
  await query(`INSERT INTO drivers (driver_number, name, team, season) VALUES (1, 'Lando NORRIS', 'A', 2027), (99, 'Lando Norris', 'A', 2027)`);
  await saveRoster(2027, [entry(4, 'Lando NORRIS'), ...OTHERS]);
  assert.ok((await rowsNamed('NORRIS')).some((r: any) => r.driver_number === 4));
});

test('a_list_that_is_not_the_seasons_own_never_changes_a_number_we_already_have', async () => {
  await saveRoster(2027, [entry(4, 'Lando NORRIS'), ...OTHERS]);
  const [before] = await rowsNamed('NORRIS');
  const saved = await saveRoster(2027, [entry(1, 'Lando NORRIS'), ...OTHERS], { carNumbers: false });
  assert.equal(saved.removed, 0);
  assert.deepEqual(await rowsNamed('NORRIS'), [{ id: before.id, driver_number: 4 }]);
});
