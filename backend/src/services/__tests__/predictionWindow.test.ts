import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase } from '../../testing/testDb';
import { predictionsOpenAt, predictionsAreOpen } from '../predictionWindow';

// A season opens for predictions 3 days before its first race. Every later race is open as soon as it
// is the next one, as it always was.

const MAIN_1 = new Date('2027-03-14T15:00:00Z'); // Bahrain, lights out
const SPRINT_1 = new Date('2027-03-13T12:00:00Z');
const OPENS = new Date('2027-03-11T15:00:00Z'); // exactly 3 x 24 h before MAIN_1

let main1: any;
let sprint1: any;
let main2: any;

const insert = async (round: number, type: 'main' | 'sprint', date: Date, season = 2027) =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES ($1, $2, 'GP', 'Circuit', 'Land', $3, $4, 'upcoming') RETURNING *`,
      [season, round, date, type]
    )
  ).rows[0];

before(async () => {
  await resetTestDatabase();
});
after(closeTestDatabase);
beforeEach(async () => {
  await query('DELETE FROM races');
  main1 = await insert(1, 'main', MAIN_1);
  sprint1 = await insert(1, 'sprint', SPRINT_1);
  main2 = await insert(2, 'main', new Date('2027-03-21T18:00:00Z'));
});

test('the_first_race_of_a_season_opens_exactly_three_days_before_it_starts', async () => {
  assert.deepEqual(await predictionsOpenAt(main1), OPENS);
});

test('the_sprint_of_the_opening_weekend_opens_together_with_its_main_race', async () => {
  // The sprint is a day earlier than the race, but players get one opening moment for the weekend.
  assert.deepEqual(await predictionsOpenAt(sprint1), OPENS);
});

test('later_rounds_have_no_window_at_all', async () => {
  assert.equal(await predictionsOpenAt(main2), null);
  assert.equal(await predictionsAreOpen(main2, new Date('2026-12-10T12:00:00Z')), true);
});

test('closed_a_millisecond_before_and_open_at_the_moment', async () => {
  assert.equal(await predictionsAreOpen(main1, new Date(OPENS.getTime() - 1)), false);
  assert.equal(await predictionsAreOpen(main1, OPENS), true);
  assert.equal(await predictionsAreOpen(sprint1, new Date(OPENS.getTime() - 1)), false);
  assert.equal(await predictionsAreOpen(sprint1, OPENS), true);
});

test('another_seasons_first_race_does_not_borrow_this_seasons_main_race', async () => {
  // Round 1 of 2028 has a sprint but its main race is a different row: the sprint must follow its own season.
  const main28 = await insert(1, 'main', new Date('2028-03-12T15:00:00Z'), 2028);
  const sprint28 = await insert(1, 'sprint', new Date('2028-03-11T12:00:00Z'), 2028);
  assert.deepEqual(await predictionsOpenAt(sprint28), new Date('2028-03-09T15:00:00Z'));
  assert.deepEqual(await predictionsOpenAt(main28), new Date('2028-03-09T15:00:00Z'));
});

test('a_sprint_whose_main_race_is_missing_has_no_window_rather_than_blocking_players', async () => {
  await query(`DELETE FROM races WHERE id = $1`, [main1.id]);
  assert.equal(await predictionsOpenAt(sprint1), null);
});
