import test from 'node:test';
import assert from 'node:assert/strict';
import { correctSessionTimes } from '../openF1Service';

// OpenF1 stamps the whole 2027 Melbourne weekend with winter time (+10). The clocks go back on
// Sunday 4 April at 03:00, so Friday and Saturday are still on +11: the sprint at 12:00 local starts
// at 01:00 UTC, not 02:00.
const session = (name: string, start: string, over: Record<string, unknown> = {}) => ({
  session_key: 1,
  session_name: name,
  date_start: start,
  date_end: new Date(Date.parse(start) + 3_600_000).toISOString(),
  meeting_key: 1,
  circuit_short_name: 'Melbourne',
  gmt_offset: '10:00:00',
  ...over,
});
const startOf = (s: ReturnType<typeof session>) => new Date(correctSessionTimes([s])[0].date_start).toISOString();

test('the_saturday_sprint_in_melbourne_starts_an_hour_earlier_than_openf1_says', () => {
  const [fixed] = correctSessionTimes([session('Sprint', '2027-04-03T02:00:00+00:00')]);
  assert.equal(new Date(fixed.date_start).toISOString(), '2027-04-03T01:00:00.000Z');
  assert.equal(new Date(fixed.date_end).toISOString(), '2027-04-03T02:00:00.000Z');
  assert.equal(fixed.gmt_offset, '11:00:00');
});

test('friday_is_corrected_too', () => {
  assert.equal(startOf(session('Practice 1', '2027-04-02T02:30:00+00:00')), '2027-04-02T01:30:00.000Z');
});

test('the_race_on_sunday_after_the_clocks_went_back_is_left_alone', () => {
  assert.equal(startOf(session('Race', '2027-04-04T05:00:00+00:00')), '2027-04-04T05:00:00.000Z');
});

test('nothing_changes_once_openf1_uses_the_right_offset', () => {
  assert.equal(startOf(session('Sprint', '2027-04-03T01:00:00+00:00', { gmt_offset: '11:00:00' })), '2027-04-03T01:00:00.000Z');
});

test('other_circuits_and_other_years_are_left_alone', () => {
  assert.equal(startOf(session('Sprint', '2027-04-03T02:00:00+00:00', { circuit_short_name: 'Suzuka' })), '2027-04-03T02:00:00.000Z');
  assert.equal(startOf(session('Sprint', '2028-04-01T02:00:00+00:00')), '2028-04-01T02:00:00.000Z');
});
