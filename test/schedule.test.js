import test from 'node:test';
import assert from 'node:assert/strict';
import { cronMaxGap, expectedGap } from '../src/schedule.js';
const H = 3_600_000, D = 24 * H;
const sched = (...interval) => [{ type: 'n8n-nodes-base.scheduleTrigger', parameters: { rule: { interval } } }];

test('cron: longest gap', () => {
  assert.equal(cronMaxGap('*/15 * * * *'), 15 * 60_000);
  assert.equal(cronMaxGap('0 9 * * *'), D);
  assert.equal(cronMaxGap('0 9 * * 1-5'), 3 * D, 'weekend is a normal silence');
  assert.equal(cronMaxGap('0 9 * * MON-FRI'), 3 * D);
  assert.equal(cronMaxGap('0 0 9 * * *'), D, 'six fields');
  assert.equal(cronMaxGap('0 9-17 * * *'), 16 * H);
  assert.equal(cronMaxGap('0 0 1 * *'), 31 * D);
  assert.equal(cronMaxGap('@hourly'), H);
  assert.equal(cronMaxGap('0 0 * * 7'), 7 * D);
  assert.equal(cronMaxGap('0 0 1 * 1'), 7 * D, 'day-of-month OR weekday');
});
test('cron: unreadable input gives null, never a guess', () => {
  for (const x of ['', 'nope', '99 * * * *', '* * *', '*/0 * * * *', '{{ $json.x }}', '0 0 30 2 *']) assert.equal(cronMaxGap(x), null, x);
});
test('schedule trigger rules', () => {
  assert.equal(expectedGap(sched({ field: 'hours', hoursInterval: 2 })).gap, 2 * H);
  assert.equal(expectedGap(sched({})).gap, D, 'n8n default is daily');
  assert.equal(expectedGap(sched({ field: 'weeks', triggerAtDay: [1, 3] })).gap, 5 * D);
  assert.equal(expectedGap(sched({ field: 'months' })).gap, 31 * D);
  assert.equal(expectedGap(sched({ field: 'days' }, { field: 'hours' })).gap, H, 'the most frequent rule wins');
  assert.equal(expectedGap(sched({ field: 'minutes', minutesInterval: '={{ 5 }}' })).gap, null);
  assert.equal(expectedGap([{ type: 'n8n-nodes-base.webhook' }]), null);
  assert.equal(expectedGap([{ ...sched({})[0], disabled: true }]), null);
});
