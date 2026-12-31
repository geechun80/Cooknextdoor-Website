// node --test notifier/lib.test.js
const test = require('node:test'); const assert = require('node:assert');
const { plan, buildEmail, sign, checkSign } = require('./lib');
const NOW = +new Date('2027-01-02T09:00:00+08:00'), H = 3600000;
const dish = o => ({ id: 'd1', isActive: true, cookUid: 'c', cookName: 'K', neighborhood: 'Yishun', dishName: 'Mee', price: '4', pickupDate: '2027-01-02', pickupTime: '12:00', ...o });
const sub = o => ({ id: 's1', email: 'A@x.com', ...o });

test('sends a new open dish once', () => {
  const [p] = plan([sub()], [dish()], NOW);
  assert.equal(p.email, 'a@x.com'); assert.equal(p.dishes[0].key, 'd1@2027-01-02');
  assert.equal(plan([sub({ sentKeys: ['d1@2027-01-02'] })], [dish()], NOW).length, 0);
});
test('a new date for the same dish counts as new', () => assert.equal(plan([sub({ sentKeys: ['d1@2026-12-12'] })], [dish()], NOW).length, 1));
test('never for closed, incomplete or nearly-over dishes', () => {
  for (const o of [{ isActive: false }, { pickupDate: '2026-12-12' }, { pickupTime: '09:30' }, { price: '' }, { pickupDate: '' }]) assert.equal(plan([sub()], [dish(o)], NOW).length, 0, JSON.stringify(o));
});
test('45 minutes left is enough, 44 is not', () => {
  assert.equal(plan([sub()], [dish({ pickupTime: '09:45' })], NOW).length, 1);
  assert.equal(plan([sub()], [dish({ pickupTime: '09:44' })], NOW).length, 0);
});
test('one a day, none after unsubscribing on any duplicate sign-up, no bad addresses', () => {
  assert.equal(plan([sub({ lastSentAt: NOW - 5 * H })], [dish()], NOW).length, 0);
  assert.equal(plan([sub({ lastSentAt: NOW - 21 * H })], [dish()], NOW).length, 1);
  assert.equal(plan([sub(), sub({ id: 's2', email: 'a@X.com ', createdAt: NOW - 9 * H, unsubscribedAt: NOW - 5 * H })], [dish()], NOW).length, 0);
  assert.equal(plan([sub({ createdAt: NOW - 2 * H }), sub({ id: 's2', createdAt: NOW - 9 * H, unsubscribedAt: NOW - 5 * H })], [dish()], NOW).length, 1);
  assert.equal(plan([sub({ email: 'a@x.com,b@y.com' })], [dish()], NOW).length, 0);
  assert.deepEqual(plan([sub(), sub({ id: 's2' })], [dish()], NOW)[0].ids, ['s1', 's2']);
});
test('email is escaped, one-line subject, signed link', () => {
  const m = buildEmail(plan([sub()], [dish({ dishName: '<b>Mee</b>\r\nBcc: x' })], NOW)[0], 'k');
  assert.ok(!m.html.includes('<b>Mee')); assert.ok(!/[\r\n]/.test(m.subject)); assert.ok(m.text.includes('$4 per portion'));
  assert.ok(checkSign('A@x.com', sign('a@x.com', 'k'), 'k')); assert.ok(!checkSign('b@x.com', sign('a@x.com', 'k'), 'k')); assert.ok(!checkSign('a@x.com', undefined, 'k'));
});
