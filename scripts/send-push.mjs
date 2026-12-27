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

const res = await fetch('https://api.gramaty.app/v1/latest.json');
const data = await res.json();
const base = data?.prices?.['24'];
if (!base) { console.log('no gold price'); process.exit(0); }
const sell21 = Math.floor((base.buy * 21) / 24);
const buy21 = Math.floor((base.sell * 21) / 24);

const config = JSON.parse(fs.readFileSync('alerts-config.json', 'utf8'));
const statePath = '.push-state.json';
let state = {};
try { state = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch {}
const last = state.sell21;
const threshold = config.changeThreshold || 5;

let shouldSend = false;
let reason = '';
if (typeof last === 'number' && Math.abs(sell21 - last) >= threshold) {
  shouldSend = true;
  reason = sell21 > last ? 'ارتفع' : 'انخفض';
}
for (const t of config.targets || []) {
  if (typeof last === 'number' && ((last < t && sell21 >= t) || (last > t && sell21 <= t))) {
    shouldSend = true;
    reason = `وصل لهدفك ${t.toLocaleString('ar-EG')}`;
  }
}
fs.writeFileSync(statePath, JSON.stringify({ sell21, at: new Date().toISOString() }));
console.log('sell21', sell21, 'last', last, 'send', shouldSend);
if (shouldSend) {
  await sendAll({
    title: `eDahab — عيار 21 ${reason} إلى ${sell21.toLocaleString('ar-EG')} جنيه`,
    body: `بيع المحل ${sell21.toLocaleString('ar-EG')} جنيه · شراء المحل منك ${buy21.toLocaleString('ar-EG')} جنيه`,
    url: 'https://pcamirhome-del.github.io/edahab-pro/',
  });
}
