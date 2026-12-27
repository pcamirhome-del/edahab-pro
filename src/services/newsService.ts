import type { MarketNewsItem } from '../types/market.ts';
import { formatRelativeArabicTime } from '../utils/newsParser.ts';

const NEWS_API_URL = 'https://pcamirhome-del.github.io/sagha-misr-pro/data/news.json';
const NEWS_CACHE_KEY = 'edahab_cached_market_news_v2';

interface RawNewsJson {
  updatedAt?: string;
  items?: Array<{
    title?: string;
    link?: string;
    source?: string;
    publishedAt?: string;
  }>;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function parseSaghaNewsJson(payload: RawNewsJson, maxItems = 30): MarketNewsItem[] {
  if (!payload || !Array.isArray(payload.items)) return [];
  const nowMs = Date.now();
  const parsed: MarketNewsItem[] = [];

  for (let i = 0; i < payload.items.length && parsed.length < maxItems; i++) {
    const entry = payload.items[i];
    const title = entry?.title?.trim() ?? '';
    const link = entry?.link?.trim() ?? '';
    if (!title || !isSafeHttpUrl(link)) continue;

    const source = entry?.source?.trim() || 'أخبار الاقتصاد';
    const rawDate = entry?.publishedAt ? Date.parse(entry.publishedAt) : NaN;
    const pubDateMs = Number.isFinite(rawDate) ? rawDate : nowMs;
    const isCurrency = /دولار|عملات|البنك المركزي|الجنيه المصري|صرف|فائدة|بنوك/i.test(title);
    const hasGold = /ذهب|صاغة|عيار|سبائك|فضة/i.test(title);

    parsed.push({
      id: `${pubDateMs}-${i}`,
      title,
      link,
      source,
      pubDateMs,
      relativeTimeAr: formatRelativeArabicTime(pubDateMs, nowMs),
      category: isCurrency && !hasGold ? 'currency' : 'gold',
    });
  }

  return parsed.sort((a, b) => b.pubDateMs - a.pubDateMs);
}

function loadCachedNews(): MarketNewsItem[] {
  try {
    const raw = localStorage.getItem(NEWS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MarketNewsItem[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.map((item) => ({
      ...item,
      relativeTimeAr: formatRelativeArabicTime(item.pubDateMs, now),
    }));
  } catch {
    return [];
  }
}

function saveCachedNews(items: MarketNewsItem[]): void {
  try {
    localStorage.setItem(NEWS_CACHE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchLiveMarketNews(): Promise<{
  items: MarketNewsItem[];
  fromCache: boolean;
}> {
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const res = await fetch(`${NEWS_API_URL}?_t=${Date.now()}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const json = (await res.json()) as RawNewsJson;
        const items = parseSaghaNewsJson(json, 30);
        if (items.length > 0) {
          saveCachedNews(items);
          return { items, fromCache: false };
        }
      }
    } catch {
      // Fall back to local cache
    }
  }

  const cached = loadCachedNews();
  if (cached.length > 0) {
    return { items: cached, fromCache: true };
  }

  throw new Error('تعذر جلب أخبار السوق المباشرة حالياً.');
}
