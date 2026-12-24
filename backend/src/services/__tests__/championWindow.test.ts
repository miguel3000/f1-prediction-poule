import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../../config/database';
import { resetTestDatabase, closeTestDatabase } from '../../testing/testDb';
import { seedChampionSeason } from '../../testing/championSeason';
import { teamsFor } from '../../data/championTeams';
import {
  championWindow,
  isPickingOpen,
  picksRevealed,
  setChampionSwitch,
  switchedOnSeason,
} from '../championWindow';

// The champion pick is open from 3 days before the first Grand Prix to the first lock of the season,
// and only for the season the owner switched on.

after(closeTestDatabase);

test('the window runs from 3 days before the first Grand Prix to the first lock', async () => {
  await resetTestDatabase();
  // Date parameters round-trip exactly through the TIMESTAMP column; ISO strings do not on every machine
  await query(
    `INSERT INTO races (season, round, race_name, circuit_name, country, race_date, race_type, status) VALUES
     (2027, 1, 'Bahrain Sprint', 'c', 'Bahrain', $1, 'sprint', 'upcoming'),
     (2027, 1, 'Bahrain Grand Prix', 'c', 'Bahrain', $2, 'main', 'upcoming')`,
    [new Date('2027-03-13T12:00:00Z'), new Date('2027-03-14T15:00:00Z')]
  );
  const w = (await championWindow(2027))!;
  assert.equal(w.opensAt.toISOString(), '2027-03-11T15:00:00.000Z');
  assert.equal(w.closesAt.toISOString(), '2027-03-13T11:59:00.000Z');
  assert.equal(await championWindow(2028), null);
});

test('picking is open only inside the window of the switched-on season', async () => {
  await resetTestDatabase();
  await seedChampionSeason(24);
  assert.equal(await isPickingOpen(2027), false); // off by default
  await setChampionSwitch(2027);
  assert.equal(await isPickingOpen(2027), true);
  assert.equal(await isPickingOpen(2028), false);
  assert.equal(await picksRevealed(2027), false);
  await setChampionSwitch(null);
  assert.equal(await switchedOnSeason(), null);
});

test('before the opening and after the first lock it is closed', async () => {
  for (const [hours, revealed] of [[100, false], [-1, true]] as const) {
    await resetTestDatabase();
    await seedChampionSeason(hours);
    await setChampionSwitch(2027);
    assert.equal(await isPickingOpen(2027), false);
    assert.equal(await picksRevealed(2027), revealed);
  }
});

test('only a season with a written list has teams', () => {
  assert.equal(teamsFor(2027).length, 11);
  assert.ok(teamsFor(2027).some((t) => t.key === 'red_bull' && t.name === 'Red Bull'));
  assert.deepEqual(teamsFor(2026), []);
});
