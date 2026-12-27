/* إرسال إشعارات Push عند تحرك سعر عيار 21 — يعمل من GitHub Actions كل 10 دقائق.
   الاشتراك والمفتاح الخاص في أسرار GitHub، ولا يظهران في المستودع أبداً. */
import { createRequire } from 'node:module';
const webpush = createRequire(import.meta.url)('web-push');
import fs from 'node:fs';

const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_SUBSCRIPTIONS, PUSH_TEST } = process.env;
if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.log('VAPID keys missing; skipping');
  process.exit(0);
}
let subscriptions = [];
try {
  const raw = (PUSH_SUBSCRIPTIONS || '').trim();
  if (raw) {
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded.startsWith('{') || decoded.startsWith('[') ? decoded : raw);
    subscriptions = Array.isArray(parsed) ? parsed : [parsed];
  }
} catch (e) {
  console.log('subscription parse failed:', e.message);
}
if (!subscriptions.length) {
  console.log('no subscriptions yet; skipping');
  process.exit(0);
}

webpush.setVapidDetails('mailto:pcamirhome-del@users.noreply.github.com', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

async function sendAll(payload) {
  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(sub, JSON.stringify(payload));
      console.log('push sent');
    } catch (e) {
      console.log('push failed:', e.statusCode || e.message);
    }
  }
}

if (PUSH_TEST === 'true') {
  await sendAll({
    title: 'eDahab — إشعارات Push شغالة ✅',
    body: 'دي رسالة تجريبية: الإشعارات هتوصلك على الشاشة الرئيسية حتى والتطبيق مقفول.',
    url: 'https://pcamirhome-del.github.io/edahab-pro/',
  });
  process.exit(0);
}

const config = JSON.parse(fs.readFileSync('alerts-config.json', 'utf8'));
const karats = config.karats?.length ? config.karats : [21];
const currencies = config.currencies?.length ? config.currencies : ['USD'];
const CURRENCY_CODES = { USD: 1, EUR: 2, SAR: 3, AED: 4, GBP: 5, KWD: 6, QAR: 7 };
const CURRENCY_AR = { USD: 'الدولار', EUR: 'اليورو', SAR: 'الريال السعودي', AED: 'الدرهم الإماراتي', GBP: 'الجنيه الإسترليني', KWD: 'الدينار الكويتي', QAR: 'الريال القطري' };

const statePath = '.push-state.json';
let state = {};
try { state = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch {}
const messages = [];

// الذهب: أي تغيّر في الأعيرة المختارة
const res = await fetch('https://api.gramaty.app/v1/latest.json');
const data = await res.json();
const base = data?.prices?.['24'];
if (base) {
  for (const karat of karats) {
    const sell = Math.floor((base.buy * karat) / 24);
    const buy = Math.floor((base.sell * karat) / 24);
    const key = `gold${karat}`;
    const last = state[key];
    if (typeof last === 'number' && sell !== last) {
      messages.push({
        title: `eDahab — عيار ${karat} ${sell > last ? 'ارتفع' : 'انخفض'} إلى ${sell.toLocaleString('ar-EG')} جنيه`,
        body: `بيع المحل ${sell.toLocaleString('ar-EG')} جنيه · شراء المحل منك ${buy.toLocaleString('ar-EG')} جنيه`,
        url: 'https://pcamirhome-del.github.io/edahab-pro/',
      });
    }
    state[key] = sell;
  }
  // أهداف سعرية لعيار 21
  const sell21 = Math.floor((base.buy * 21) / 24);
  const last21 = state.gold21;
  for (const t of config.targets || []) {
    if (typeof last21 === 'number' && ((last21 < t && sell21 >= t) || (last21 > t && sell21 <= t))) {
      messages.push({
        title: `eDahab — عيار 21 وصل لهدفك ${t.toLocaleString('ar-EG')} جنيه`,
        body: `سعر بيع المحل الآن ${sell21.toLocaleString('ar-EG')} جنيه`,
        url: 'https://pcamirhome-del.github.io/edahab-pro/',
      });
    }
  }
}

// العملات: أي تغيّر في السعر الرسمي للبنك المركزي للعملات المختارة
try {
  const cres = await fetch('https://egyprice.com/api/currency-rates/latest');
  const rows = await cres.json();
  for (const code of currencies) {
    const row = rows.find((r) => r.bankCode === 'CBE' && r.currency === CURRENCY_CODES[code]);
    if (!row) continue;
    const sell = Number(row.sellRate);
    const buy = Number(row.buyRate);
    const key = `cur${code}`;
    const last = state[key];
    if (typeof last === 'number' && sell !== last) {
      messages.push({
        title: `eDahab — ${CURRENCY_AR[code] || code} ${sell > last ? 'ارتفع' : 'انخفض'} إلى ${sell.toFixed(2)} جنيه`,
        body: `السعر الرسمي للبنك المركزي: بيع ${sell.toFixed(2)} · شراء ${buy.toFixed(2)} جنيه`,
        url: 'https://pcamirhome-del.github.io/edahab-pro/',
      });
    }
    state[key] = sell;
  }
} catch (e) {
  console.log('currency fetch failed:', e.message);
}

state.at = new Date().toISOString();
fs.writeFileSync(statePath, JSON.stringify(state));
console.log('state', JSON.stringify(state), 'messages', messages.length);
for (const msg of messages) await sendAll(msg);
