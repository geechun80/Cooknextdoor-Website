/* Read-only report of everything the site tracks:
 *   reserve_clicks   — WhatsApp "Reserve" taps (demand)
 *   traffic_sources  — visits from tagged links (?utm_source=, e.g. Instagram posts)
 *   referrals        — visits from invite links (?ref=)
 *   affiliate_clicks — TOKIT product card clicks
 *   dish_wishes      — Food Mood "I'd eat this" taps (taps, not people)
 *   notify_subscriptions — areas people gave when asking for food alerts
 * Usage: node tools/report_tracking.js [days]   (default: all time)
 */
const admin = require('firebase-admin');
const svc = require('../firebase-service-key.json');
admin.initializeApp({ credential: admin.credential.cert(svc) });
const db = admin.firestore();

const days = parseInt(process.argv[2], 10);
const since = days > 0 ? new Date(Date.now() - days * 86400000) : null;

async function load(col, time = 'ts') {
  let q = db.collection(col);
  if (since) q = q.where(time, '>=', since);
  const snap = await q.get();
  return snap.docs.map(d => d.data());
}

function tally(rows, keyFn) {
  const m = {};
  rows.forEach(r => { const k = keyFn(r); m[k] = (m[k] || 0) + 1; });
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}

function print(title, rows, keyFn) {
  console.log('\n' + title + ' — ' + rows.length);
  tally(rows, keyFn).forEach(([k, n]) => console.log('  ' + String(n).padStart(4) + '  ' + k));
}

(async () => {
  console.log(since ? 'Last ' + days + ' days (since ' + since.toLocaleString('en-SG', { timeZone: 'Asia/Singapore', dateStyle: 'medium', timeStyle: 'short' }) + ')' : 'All time');

  const [reserves, visits, refs, aff, wishes, subs, dishes, cooks] = await Promise.all([
    load('reserve_clicks'), load('traffic_sources'), load('referrals'), load('affiliate_clicks'), load('dish_wishes'), load('notify_subscriptions', 'createdAt'),
    db.collection('dishes').get(), db.collection('cooks').get()
  ]);
  const dishName = {}; dishes.forEach(d => { dishName[d.id] = d.data().dishName; });
  const cookName = {}; cooks.forEach(c => { cookName[c.id] = c.data().cookName; });

  print('WhatsApp reserve taps, by dish', reserves,
    r => (dishName[r.dishId] || (r.dishId ? r.dishId : '(no dish — profile pop-up)')) + '  · ' + (cookName[r.cookUid] || r.cookUid || '?'));
  print('WhatsApp reserve taps, by where', reserves, r => r.source);
  print('Tagged visits, by source / campaign', visits, r => r.source + ' / ' + (r.campaign || '-') + (r.content ? ' (' + r.content + ')' : ''));
  print('Invite-link visits, by code', refs, r => r.ref);
  print('TOKIT clicks, by product', aff, r => r.product);
  print('Food Mood "I\'d eat this" taps, by dish', wishes, r => r.dish);
  print('Food alert sign-ups, by page / area', subs, r => r.source + ' / ' + (r.area || 'no area given'));
  process.exit(0);
})().catch(e => { console.error('ERR:', e.message); process.exit(1); });
