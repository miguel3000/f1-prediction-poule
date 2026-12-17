import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { usersMissingPrediction } from '../reminderService';

// Who gets "you have not predicted yet" an hour before a start: everyone without a pick, except the
// AI player, who picks in the last quarter of an hour.

let race = 0;
let sprint = 0;
let carol: { id: number };

const addRace = async (type: 'main' | 'sprint') =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status)
       VALUES (2027, 2, 'Round 2 GP', 'Test Circuit', 'Testland', NOW() + INTERVAL '1 hour', $1, 'upcoming') RETURNING id`,
      [type]
    )
  ).rows[0].id as number;

const names = async (raceId: number, isSprint: boolean) =>
  (await usersMissingPrediction(raceId, isSprint)).map((u) => u.nickname).sort();

before(async () => {
  await resetTestDatabase();
  await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });
  await createTestUser({ nickname: 'Gaston Mazzacane fan' });
  await createTestUser({ nickname: 'Alice' });
  carol = await createTestUser({ nickname: 'Carol' });
  race = await addRace('main');
  sprint = await addRace('sprint');
  await query('INSERT INTO sprint_predictions (user_id, race_id) VALUES ($1, $2)', [carol.id, sprint]);
});
after(closeTestDatabase);

test('the_reminder_list_leaves_the_ai_player_out_but_not_a_namesake', async () => {
  assert.deepEqual(await names(race, false), ['Alice', 'Carol', 'Gaston Mazzacane fan']);
});

test('someone_who_has_picked_is_not_listed', async () => {
  assert.deepEqual(await names(sprint, true), ['Alice', 'Gaston Mazzacane fan']);
});
