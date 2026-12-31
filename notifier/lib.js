/* Shared by the alert sender and the unsubscribe page. No secrets in here. */
const crypto = require('crypto');

const SITE = 'https://cooknextdoor.org/';
const API = 'https://api.cooknextdoor.org/api/notify/unsubscribe';
const HOUR = 3600000;
const MIN_LEFT = 45 * 60000;         // the job runs every 15 min, so a dish listed an hour ahead is always caught
const MIN_GAP = 20 * HOUR;          // at most one alert a day per person

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const line = v => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
const money = p => /^\d+(\.\d{1,2})?$/.test(line(p)) ? '$' + line(p) : line(p);
const normal = e => String(e || '').trim().toLowerCase();
const validEmail = e => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/.test(e) && e.length <= 254;

// Unsubscribe links are signed, so nobody can unsubscribe other people.
// The key comes from the Firebase service key, which both programs already have.
const sign = (email, privateKey) => crypto.createHmac('sha256', 'notify:' + privateKey).update(normal(email)).digest('base64url').slice(0, 32);
function checkSign(email, sig, privateKey) {
  const good = Buffer.from(sign(email, privateKey)), got = Buffer.from(String(sig || ''));
  return good.length === got.length && crypto.timingSafeEqual(good, got);
}

function pickupTime(d) {
  if (!/^\d{4}-\d\d-\d\d$/.test(d.pickupDate || '')) return null;
  const t = new Date(`${d.pickupDate}T${/^\d\d:\d\d$/.test(d.pickupTime) ? d.pickupTime : '23:59'}:00+08:00`);
  return isNaN(t) ? null : t;
}

// Worth an email: active, complete, and at least 45 minutes left to collect it.
function openDishes(dishes, now) {
  return dishes
    .filter(d => d.isActive === true && d.cookUid && line(d.dishName) && line(d.price) && pickupTime(d) && pickupTime(d) - now >= MIN_LEFT)
    .map(d => ({ ...d, key: d.id + '@' + d.pickupDate }))
    .sort((a, b) => pickupTime(a) - pickupTime(b));
}

// Who gets what. subs: [{id, email, lang, sentKeys, lastSentAt, createdAt, unsubscribedAt}], times in ms
function plan(subs, dishes, now) {
  const people = new Map();
  for (const s of subs) {
    const email = normal(s.email);
    if (!validEmail(email)) continue;
    const p = people.get(email) || { email, ids: [], sent: new Set(), last: 0, joined: 0, left: 0, lang: 'en' };
    p.ids.push(s.id);
    (s.sentKeys || []).forEach(k => p.sent.add(k));
    p.last = Math.max(p.last, s.lastSentAt || 0);
    p.joined = Math.max(p.joined, s.createdAt || 0);
    p.left = Math.max(p.left, s.unsubscribedAt || 0);
    if (s.lang === 'zh') p.lang = 'zh';
    people.set(email, p);
  }
  const open = openDishes(dishes, now);
  return [...people.values()]
    .filter(p => (!p.left || p.joined > p.left) && now - p.last >= MIN_GAP)
    .map(p => ({ ...p, dishes: open.filter(d => !p.sent.has(d.key)).slice(0, 5) }))
    .filter(p => p.dishes.length);
}

const WORDS = {
  en: { one: n => `${n} is open for pickup`, many: n => `${n} home-cooked dishes are open for pickup`, intro: 'New food from home cooks near you in Singapore:',
        pickup: 'Pickup', per: 'per portion', see: 'See it and reserve', how: 'You reserve by messaging the cook on WhatsApp, then collect it and pay them directly.',
        why: 'You asked for this on cooknextdoor.org. We send at most one a day, and only when there is new food.', stop: 'Stop these emails' },
  zh: { one: n => `${n} 现在可以预留`, many: n => `有 ${n} 道家常菜可以预留`, intro: '新加坡家厨的新菜：',
        pickup: '取餐', per: '每份', see: '查看并预留', how: '用 WhatsApp 联系家厨预留，再自取并直接付款。',
        why: '您在 cooknextdoor.org 登记过新菜通知。每天最多一封，有新菜才发。', stop: '停止接收' },
};

function buildEmail(person, privateKey) {
  const w = WORDS[person.lang] || WORDS.en, D = person.dishes;
  const stop = `${API}?e=${encodeURIComponent(person.email)}&s=${sign(person.email, privateKey)}`;
  const items = D.map(d => ({
    name: line(d.dishName), price: money(d.price),
    who: [line(d.cookName), line(d.neighborhood)].filter(Boolean).join(', '),
    when: pickupTime(d).toLocaleString(person.lang === 'zh' ? 'zh-CN' : 'en-SG', { timeZone: 'Asia/Singapore', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }),
    url: `${SITE}cook-profile.html?uid=${encodeURIComponent(d.cookUid)}&dish=${encodeURIComponent(d.id)}&utm_source=email&utm_medium=alert&utm_campaign=new-dish`,
  }));
  const text = [w.intro, '', ...items.flatMap(i => [`${i.name}, ${i.price} ${w.per}`, i.who, `${w.pickup} ${i.when}`, i.url, '']), w.how, '', '--', w.why, `${w.stop}: ${stop}`].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#F5F0E8;font-family:Arial,Helvetica,sans-serif;color:#06231D">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="font-size:20px;font-weight:bold;padding-bottom:18px">CookNextDoor</td></tr>
<tr><td style="font-size:16px;line-height:1.5;padding-bottom:16px">${esc(w.intro)}</td></tr>
${items.map(i => `<tr><td style="background:#ffffff;border-radius:14px;padding:22px"><div style="font-size:20px;font-weight:bold;line-height:1.3">${esc(i.name)}</div>
<div style="font-size:15px;color:#40584F;padding-top:4px">${esc(i.who)}</div><div style="font-size:16px;padding-top:12px"><b>${esc(i.price)}</b> ${esc(w.per)}<br>${esc(w.pickup)} ${esc(i.when)}</div>
<div style="padding-top:18px"><a href="${esc(i.url)}" style="display:inline-block;background:#06231D;color:#F5F0E8;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 22px;border-radius:12px">${esc(w.see)}</a></div></td></tr><tr><td style="height:14px"></td></tr>`).join('\n')}
<tr><td style="font-size:15px;line-height:1.5;color:#40584F;padding:4px 0 22px">${esc(w.how)}</td></tr>
<tr><td style="font-size:13px;line-height:1.5;color:#40584F;border-top:1px solid #d9d5ca;padding-top:14px">${esc(w.why)}<br><a href="${esc(stop)}" style="color:#40584F">${esc(w.stop)}</a></td></tr>
</table></td></tr></table></body></html>`;
  return {
    to: person.email, subject: items.length === 1 ? w.one(items[0].name) : w.many(items.length), text, html,
    headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

module.exports = { plan, openDishes, buildEmail, sign, checkSign, normal, validEmail, esc };
