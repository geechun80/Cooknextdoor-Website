/* Read-only report: summarizes the affiliate_clicks Firestore collection by product. */
const admin = require('firebase-admin');
const svc = require('../firebase-service-key.json');
admin.initializeApp({ credential: admin.credential.cert(svc) });
const db = admin.firestore();

(async () => {
  const snap = await db.collection('affiliate_clicks').orderBy('ts', 'desc').get();
  console.log('total clicks logged:', snap.size);

  if (snap.size === 0) {
    console.log('No affiliate clicks recorded yet.');
    process.exit(0);
  }

  const byProduct = {};
  const byPage = {};
  let first = null, last = null;

  snap.forEach(doc => {
    const d = doc.data();
    const ts = d.ts && d.ts.toDate ? d.ts.toDate() : null;
    byProduct[d.product] = (byProduct[d.product] || 0) + 1;
    byPage[d.page] = (byPage[d.page] || 0) + 1;
    if (ts) {
      if (!last) last = ts;
      first = ts;
    }
  });

  console.log('\n--- Clicks by product ---');
  Object.entries(byProduct)
    .sort((a, b) => b[1] - a[1])
    .forEach(([name, count]) => console.log(count, 'x', name));

  console.log('\n--- Clicks by page ---');
  Object.entries(byPage)
    .sort((a, b) => b[1] - a[1])
    .forEach(([page, count]) => console.log(count, 'x', page));

  if (first && last) {
    console.log('\nDate range:', first.toISOString(), 'to', last.toISOString());
  }

  process.exit(0);
})().catch(e => { console.error('ERR:', e.message); process.exit(1); });
