import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { seedChampionSeason, addPick } from '../../testing/championSeason';
import { setChampionSwitch } from '../championWindow';
import { checkAiPlayerAlerts } from '../aiPlayerAlerts';

// The owner is warned once when the AI player has no champion pick in the last hour it can be made.

after(closeTestDatabase);

let ai: { id: number };
let sent: [string, string][] = [];
const send = async (subject: string, message: string) => {
  sent.push([subject, message]);
  return true;
};
const championAlerts = () => sent.filter(([subject]) => subject === 'Gaston has no champion pick');

const setUp = async (hoursToSprint: number, on = true) => {
  await resetTestDatabase();
  await seedChampionSeason(hoursToSprint);
  if (on) await setChampionSwitch(2027);
  ai = await createTestUser({ nickname: 'Gaston Mazzacane -AI-' });
  sent = [];
};

test('the owner hears once, in the last hour, when he has no champions', async () => {
  for (const [hours, expected] of [[2, 0], [0.5, 1], [-0.1, 0]] as const) {
    await setUp(hours);
    await checkAiPlayerAlerts(send);
    await checkAiPlayerAlerts(send);
    assert.equal(championAlerts().length, expected, `${hours} h before the lock`);
  }
  await setUp(0.5);
  await checkAiPlayerAlerts(send);
  assert.match(championAlerts()[0][1], /PREDICTION/);
  assert.match(championAlerts()[0][1], /champion/i);
});

test('a warning that could not be sent is tried again', async () => {
  await setUp(0.5);
  await checkAiPlayerAlerts(async () => false);
  await checkAiPlayerAlerts(send);
  assert.equal(championAlerts().length, 1);
});

test('no warning with a pick or with the switch off', async () => {
  await setUp(0.5);
  await addPick(ai.id);
  await checkAiPlayerAlerts(send);
  assert.equal(championAlerts().length, 0);

  await setUp(0.5, false);
  await checkAiPlayerAlerts(send);
  assert.equal(championAlerts().length, 0);
});
