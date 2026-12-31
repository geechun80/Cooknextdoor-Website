#!/usr/bin/env node
/* Emails homepage subscribers when a dish opens for pickup. Run by cron.
 *   node alerts.js            send what is due
 *   node alerts.js --dry-run  show who would get what (emails masked), send nothing
 *   node alerts.js --setup    ask for the mailbox password, test it, save it here
 * The mailbox password lives only in notifier/.env on the server.
 */
const fs = require('fs');
const path = require('path');
const { plan, buildEmail } = require('./lib');

const ENV = path.join(__dirname, '.env');
const USER = 'service@cooknextdoor.org';
const mask = e => e.replace(/^(.).*@/, '$1***@');
const ms = t => (t ? t.toMillis() : 0);
const stamp = () => new Date().toLocaleString('en-SG', { timeZone: 'Asia/Singapore' });

function mailer(pass) {
  return require('nodemailer').createTransport({ host: 'smtp.hostinger.com', port: 465, secure: true, auth: { user: USER, pass } });
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('Run this in a terminal'));
    stdout.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let v = '';
    stdin.on('data', function on(chunk) {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', on); stdout.write('\n'); return resolve(v); }
        if (c === '\u0003') { stdin.setRawMode(false); stdout.write('\n'); process.exit(1); }
        if (c === '\u007f' || c === '\b') v = v.slice(0, -1); else v += c;
      }
    });
  });
}

const SAMPLE = { email: USER, lang: 'en', dishes: [{ id: 'sample', cookUid: 'sample', dishName: 'Sample dish (test email)', price: '5', cookName: 'Your kitchen', neighborhood: 'Yishun', pickupDate: '2030-01-05', pickupTime: '12:00' }] };

async function setup(privateKey) {
  const pass = await askHidden(`Password for ${USER} (nothing will show as you type): `);
  const m = mailer(pass);
  try { await m.verify(); } catch (e) { console.log('Hostinger did not accept that password. Nothing was saved. Please try again.'); return 1; }
  fs.writeFileSync(ENV, 'SMTP_PASS=' + JSON.stringify(pass) + '\n', { mode: 0o600 });
  await m.sendMail({ from: `CookNextDoor <${USER}>`, ...buildEmail(SAMPLE, privateKey) });
  console.log(`Saved. A test email is on its way to ${USER}. Food alerts are now on.`);
  return 0;
}

async function main(argv) {
  const key = require('../firebase-service-key.json');
  if (argv.includes('--setup')) return setup(key.private_key);

  const admin = require('firebase-admin');
  admin.initializeApp({ credential: admin.credential.cert(key) });
  const db = admin.firestore();
  const [subs, dishes] = await Promise.all([db.collection('notify_subscriptions').get(), db.collection('dishes').where('isActive', '==', true).get()]);
  const due = plan(
    subs.docs.map(d => { const x = d.data(); return { id: d.id, email: x.email, lang: x.lang, sentKeys: x.sentKeys, createdAt: ms(x.createdAt), unsubscribedAt: ms(x.unsubscribedAt), lastSentAt: ms(x.lastSentAt) }; }),
    dishes.docs.map(d => ({ ...d.data(), id: d.id })), Date.now());

  if (argv.includes('--dry-run')) {
    console.log(`${subs.size} sign-ups, ${due.length} email(s) due`);
    due.forEach(p => console.log(' ', mask(p.email), '->', p.dishes.map(d => d.dishName).join(', ')));
    return 0;
  }
  if (!due.length) return 0;
  if (!fs.existsSync(ENV)) { console.log(stamp(), due.length, 'email(s) waiting: mailbox password not set, run --setup'); return 1; }
  const m = mailer(JSON.parse(fs.readFileSync(ENV, 'utf8').match(/^SMTP_PASS=(.*)$/m)[1]));

  let failed = 0;
  for (const p of due.slice(0, 80)) {   // stays well under the mailbox's sending limit
    // Marked before sending: a crash can lose an alert but never send it twice
    const refs = p.ids.map(id => db.collection('notify_subscriptions').doc(id));
    const keys = [...new Set([...p.sent, ...p.dishes.map(d => d.key)])].slice(-60);
    const save = f => { const b = db.batch(); refs.forEach(r => b.update(r, f)); return b.commit(); };
    await save({ sentKeys: keys, lastSentAt: admin.firestore.Timestamp.now() });
    try {
      await m.sendMail({ from: `CookNextDoor <${USER}>`, ...buildEmail(p, key.private_key) });
      console.log(stamp(), 'sent', mask(p.email), p.dishes.length, 'dish(es)');
    } catch (e) {
      failed++;
      const final = e.code === 'EENVELOPE' && e.responseCode >= 500;
      console.log(stamp(), 'failed', mask(p.email), e.code || '', e.responseCode || '', final ? '(address refused, stopping)' : '(will retry)');
      await save(final ? { unsubscribedAt: admin.firestore.Timestamp.now(), unsubscribeReason: 'address refused' }
        : { sentKeys: [...p.sent], lastSentAt: p.last ? admin.firestore.Timestamp.fromMillis(p.last) : admin.firestore.FieldValue.delete() });
      if (e.code === 'EAUTH' || e.code === 'ECONNECTION' || e.code === 'ETIMEDOUT') break;
    }
  }
  return failed ? 1 : 0;
}

main(process.argv.slice(2)).then(c => process.exit(c), e => { console.error(stamp(), 'ERR', e.message); process.exit(1); });
