import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { f1Cache } from '../../utils/cache';
import { getRaces } from '../jolpiService';

// Jolpi has no calendar for a season until it is published, months after OpenF1 has it. An empty
// answer must not be remembered for the six hours a real calendar is, or "sync again once Jolpi has
// it" would keep seeing the empty list.

const realGet = axios.get;
let calls = 0;
const answer = (races: unknown[]) => {
  (axios as any).get = async () => {
    calls++;
    return { data: { MRData: { RaceTable: { Races: races } } } };
  };
};
beforeEach(() => {
  calls = 0;
  f1Cache.clear();
});
afterEach(() => {
  (axios as any).get = realGet;
});

test('an_empty_calendar_is_asked_for_again_next_time', async () => {
  answer([]);
  assert.deepEqual(await getRaces(2031), []);
  assert.deepEqual(await getRaces(2031), []);
  assert.equal(calls, 2);
});

test('a_published_calendar_is_still_cached', async () => {
  answer([{ round: '1' }]);
  await getRaces(2032);
  await getRaces(2032);
  assert.equal(calls, 1);
});
