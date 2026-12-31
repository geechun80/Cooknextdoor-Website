/* Moves cooks' personal details out of the public `cooks` and `dishes` records.
 *   cooks/{uid}  -> email, block, street, postal, pickupInstructions and the exact
 *                   position go to cooks_private/{uid}; the public position is
 *                   snapped to a grid of about 500 m
 *   dishes/{id}  -> email removed, position snapped
 * Safe to run again. Prints counts only, never values.
 *   node tools/move_private_cook_data.js          show what would change
 *   node tools/move_private_cook_data.js --apply  change it
 */
const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert(require('../firebase-service-key.json')) });
const db = admin.firestore();
const { FieldValue } = admin.firestore;
const PRIVATE = ['email', 'block', 'street', 'postal', 'pickupInstructions'];
const snap = v => Math.round(v * 200) / 200;
const exact = x => typeof x.lat === 'number' && typeof x.lng === 'number' && (snap(x.lat) !== x.lat || snap(x.lng) !== x.lng);
const apply = process.argv.includes('--apply');

(async () => {
  let cooks = 0, dishes = 0;
  for (const { ref } of (await db.collection('cooks').get()).docs) {
    cooks += await db.runTransaction(async t => {
      const x = (await t.get(ref)).data();
      const move = {}, clean = {};
      PRIVATE.forEach(k => { if (k in x) { move[k] = x[k]; clean[k] = FieldValue.delete(); } });
      if (exact(x)) { move.lat = x.lat; move.lng = x.lng; clean.lat = snap(x.lat); clean.lng = snap(x.lng); }
      if (!Object.keys(clean).length) return 0;
      if (apply) {
        t.set(db.collection('cooks_private').doc(ref.id), { ...move, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        t.update(ref, clean);
      }
      return 1;
    });
  }
  for (const d of (await db.collection('dishes').get()).docs) {
    const x = d.data(), clean = {};
    if ('email' in x) clean.email = FieldValue.delete();
    if (exact(x)) { clean.lat = snap(x.lat); clean.lng = snap(x.lng); }
    if (Object.keys(clean).length) { dishes++; if (apply) await d.ref.update(clean); }
  }
  console.log((apply ? 'Changed: ' : 'Would change: ') + cooks + ' cook records, ' + dishes + ' dish records');
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
