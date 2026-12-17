import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { aiPlayerId } from '../aiPlayer';

// Which account is the AI player: the oldest one with its name, so a namesake who signs up later
// never takes its place.

before(async () => {
  await resetTestDatabase();
});
after(closeTestDatabase);

test('there_is_no_ai_player_until_the_account_exists', async () => {
  await createTestUser({ nickname: 'Gaston' });
  assert.equal(await aiPlayerId(), null);
});

test('the_oldest_matching_account_is_the_ai_player', async () => {
  const gaston = await createTestUser({ nickname: 'gaston mazzacane -ai-' });
  await createTestUser({ nickname: 'Gaston Mazzacane fan' });
  assert.equal(await aiPlayerId(), gaston.id);
});
