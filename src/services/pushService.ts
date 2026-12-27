/* إشعارات Push على الشاشة الرئيسية — تعمل حتى والتطبيق مقفول تماماً.
   الاشتراك يُحفظ عند صاحب التطبيق ويرسل GitHub الإشعارات تلقائياً. */
export const VAPID_PUBLIC_KEY =
  'BKErooXJV36pOazAscwHWov4aiibXZY8tBqSP3JhzagQBqsuK9fUvl0lNUcJQ7_Q5kUgBGPBMELgahCHWpBHDiE';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export type PushState = 'unsupported' | 'denied' | 'subscribed' | 'idle';

export async function getPushState(): Promise<{ state: PushState; subscription?: PushSubscription }> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { state: 'unsupported' };
  }
  if (Notification.permission === 'denied') return { state: 'denied' };
  const reg = await navigator.serviceWorker.ready;
  const subscription = await reg.pushManager.getSubscription();
  return subscription
    ? { state: 'subscribed', subscription }
    : { state: 'idle' };
}

export async function subscribeToPush(): Promise<PushSubscription> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('permission-denied');
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  if (existing) return existing;
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
  });
}

export function subscriptionCode(sub: PushSubscription): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(sub.toJSON()))));
}
