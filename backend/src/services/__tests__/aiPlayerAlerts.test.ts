import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { checkAiPlayerAlerts } from '../aiPlayerAlerts';

// The owner is warned when the AI player has not reported ready an hour before a start, and again
// when it has no pick a few minutes before it. Once each.

let ai: { id: number };
let sent: [string, string][] = [];
let sendSucceeds = true;
const send = async (subject: string, message: string) => {
  sent.push([subject, message]);
  return sendSucceeds;
};
const subjects = () => sent.map(([subject]) => subject);

const addRace = async (minutes: number, o: { type?: 'main' | 'sprint'; ready?: boolean } = {}) =>
  (
    await query(
      `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status, ai_ready_at)
       VALUES (2027, 2, 'Round 2 GP', 'Test Circuit', 'Testland', NOW() + ($1 || ' minutes')::interval, $2, 'upcoming',
               CASE WHEN $3 THEN NOW() END) RETURNING id`,
      [String(minutes), o.type ?? 'main', o.ready ?? false]
    )
  ).rows[0].id as number;

before(async () => {
  await resetTestDatabase();
  ai = await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });
});
after(closeTestDatabase);
beforeEach(async () => {
  sent = [];
  sendSucceeds = true;
  await query('DELETE FROM predictions');
  await query('DELETE FROM sprint_predictions');
  await query('DELETE FROM races');
});

test('warns_once_when_not_ready_an_hour_before', async () => {
  await addRace(60);
  await checkAiPlayerAlerts(send);
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), ['Gaston is not ready for Round 2 GP']);
  assert.match(sent[0][1], /journalctl --user -u gaston/);
});

test('quiet_when_ready', async () => {
  await addRace(60, { ready: true });
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), []);
});

test('quiet_two_hours_ahead', async () => {
  await addRace(90);
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), []);
});

test('warns_once_when_there_is_no_pick', async () => {
  await addRace(5);
  await checkAiPlayerAlerts(send);
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), ['Gaston has no pick for Round 2 GP']);
  assert.match(sent[0][1], /PREDICTION/);
});

test('a_sprint_is_named_as_one', async () => {
  await addRace(5, { type: 'sprint' });
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), ['Gaston has no pick for Round 2 GP (Sprint)']);
});

test('quiet_when_he_has_picked', async () => {
  const main = await addRace(5);
  const sprint = await addRace(6, { type: 'sprint' });
  await query('INSERT INTO predictions (user_id, race_id) VALUES ($1, $2)', [ai.id, main]);
  await query('INSERT INTO sprint_predictions (user_id, race_id) VALUES ($1, $2)', [ai.id, sprint]);
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), []);
});

test('a_failed_send_is_tried_again', async () => {
  await addRace(60);
  sendSucceeds = false;
  await checkAiPlayerAlerts(send);
  sendSucceeds = true;
  await checkAiPlayerAlerts(send);
  await checkAiPlayerAlerts(send);
  assert.equal(sent.length, 2);
});

test('quiet_without_an_ai_account', async () => {
  await query('DELETE FROM users');
  await addRace(60);
  await addRace(5, { type: 'sprint' });
  await checkAiPlayerAlerts(send);
  assert.deepEqual(subjects(), []);
});
