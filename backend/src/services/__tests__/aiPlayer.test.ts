import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { resetTestDatabase, closeTestDatabase, createTestUser } from '../../testing/testDb';
import { query } from '../../config/database';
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

test('a_friend_with_an_older_account_cannot_take_the_name_over', async () => {
  await query('DELETE FROM users');
  const friend = await createTestUser({ nickname: 'Daan' });
  const gaston = await createTestUser({ nickname: 'Gaston Mazzacane -ai-' });
  // nicknames can be changed from the profile
  await query('UPDATE users SET nickname = $1 WHERE id = $2', ['Gaston Mazzacane -human-', friend.id]);
  assert.equal(await aiPlayerId(), gaston.id);
});

test('an_account_spelled_differently_is_still_found', async () => {
  await query('DELETE FROM users');
  const gaston = await createTestUser({ nickname: 'Gaston Mazzacane' });
  await createTestUser({ nickname: 'Gaston Mazzacane fan' });
  assert.equal(await aiPlayerId(), gaston.id);
});
