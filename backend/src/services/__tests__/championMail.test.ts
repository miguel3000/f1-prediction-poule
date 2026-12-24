import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { seedChampionSeason, addPick } from '../../testing/championSeason';
import { setChampionSwitch } from '../championWindow';
import { findPreviewWeekend, listRecipients, previewDataFor } from '../racePreviewService';
import { usersMissingChampion } from '../reminderService';
import { renderRacePreview, sendMissedPredictionReminder, transporter } from '../emailService';
import type { JolpiRace } from '../jolpiService';

// The round 1 preview and the last-hour reminder say that the champions come first, while they can be
// picked and only then. Neither mail ever names a pick.

let lastMail: any;
(transporter as any).sendMail = async (mail: any) => {
  lastMail = mail;
};
after(closeTestDatabase);

let user: { id: number };
let picked: { id: number };
beforeEach(async () => {
  lastMail = undefined;
  await resetTestDatabase();
  await seedChampionSeason(24);
  user = await createTestUser();
  picked = await createTestUser();
});

const getCalendar = async () => [
  {
    season: '2027',
    round: '1',
    raceName: 'Bahrain Grand Prix',
    Circuit: {
      circuitId: 'bahrain',
      circuitName: 'Bahrain International Circuit',
      Location: { locality: 'Sakhir', country: 'Bahrain' },
    },
    date: '2027-03-14',
    time: '15:00:00Z',
  } as JolpiRace,
];
const weekendFor = async () => (await findPreviewWeekend({ getCalendar }))!;
const previewFor = async (userId: number) => {
  const weekend = await weekendFor();
  const [who] = await listRecipients(weekend, { userId });
  return previewDataFor(weekend, who);
};

test('the round 1 preview lists the champions while they are open', async () => {
  await setChampionSwitch(2027);
  await addPick(picked.id, 'Kimi ANTONELLI', 'mercedes');
  assert.equal((await weekendFor()).championOpen, true);

  const todo = await previewFor(user.id);
  assert.deepEqual(todo.predictions[0], { kind: 'champion', saved: false });
  assert.match(renderRacePreview(todo, 'x', 'nl').html, /Kampioenen nog niet gekozen/);

  const done = await previewFor(picked.id);
  assert.deepEqual(done.predictions[0], { kind: 'champion', saved: true });
  const { html } = renderRacePreview(done, 'x', 'en');
  assert.match(html, /Champions picked/);
  assert.doesNotMatch(html, /ANTONELLI|Mercedes/);
});

test('the reminder asks only players without a pick', async () => {
  await setChampionSwitch(2027);
  await addPick(picked.id);
  const missing = await usersMissingChampion(2027);
  assert.deepEqual([missing.has(user.id), missing.has(picked.id)], [true, false]);
  await sendMissedPredictionReminder('a@example.invalid', 'x', 'Bahrain', true, false, 'en', true);
  assert.match(lastMail.html, /Pick your champions first/);
  await sendMissedPredictionReminder('a@example.invalid', 'x', 'Bahrain', true, false, 'nl', true);
  assert.match(lastMail.html, /Kies eerst je kampioenen/);
});

test('switched off, neither mail mentions champions', async () => {
  assert.equal((await weekendFor()).championOpen, false);
  assert.ok(!(await previewFor(user.id)).predictions.some((p) => p.kind === 'champion'));
  assert.equal((await usersMissingChampion(2027)).size, 0);
  await sendMissedPredictionReminder('a@example.invalid', 'x', 'Bahrain', false, false, 'en');
  assert.doesNotMatch(lastMail.html, /champions/i);
});
