import {
  computeRealSaghaUsd,
  fetchGlobalSpotPrices,
  fetchRealCurrencies,
  fetchRealGoldRates,
  recalcCurrenciesWithSagha,
} from '../src/services/liveScraperService.ts';
import { parseSaghaNewsJson } from '../src/services/newsService.ts';
import { fetchLiveSilverRates } from '../src/services/silverService.ts';
import type { MarketDataSnapshot, MarketNewsItem } from '../src/types/market.ts';
import { formatTime12hAr } from '../src/utils/consensusEngine.ts';

const NEWS_JSON_URL = 'https://pcamirhome-del.github.io/sagha-misr-pro/data/news.json';
const TROY_OUNCE_GRAMS = 31.1034768;

export async function fetchLiveNewsFromUpstream(): Promise<MarketNewsItem[]> {
  const res = await fetch(`${NEWS_JSON_URL}?_t=${Date.now()}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`News JSON HTTP ${res.status}`);
  }
  const json = await res.json();
  return parseSaghaNewsJson(json, 30);
}

export async function fetchLiveRatesFromUpstream(): Promise<MarketDataSnapshot> {
  const start = Date.now();
  const [gold, spot, currenciesRes] = await Promise.all([
    fetchRealGoldRates(),
    fetchGlobalSpotPrices(),
    fetchRealCurrencies(0),
  ]);

  if (!gold) {
    throw new Error('Real gold sources (Gramaty & EgyPrice) are currently unavailable');
  }

  const ounceUsd = spot.xauUsd ?? 0;
  const saghaUsd = computeRealSaghaUsd(gold.karat24.sell, ounceUsd);
  const currencies = currenciesRes
    ? recalcCurrenciesWithSagha(currenciesRes.currencies, saghaUsd)
    : [];
  const silver = (await fetchLiveSilverRates(saghaUsd, spot.xagUsd)) ?? undefined;
  const now = Date.now();

  return {
    gold: {
      karat24: gold.karat24,
      karat22: gold.karat22,
      karat21: gold.karat21,
      karat18: gold.karat18,
      karat14: gold.karat14,
      goldPound: gold.goldPound,
      ounceUsd,
      ounceEgpSell: Math.round(gold.karat24.sell * TROY_OUNCE_GRAMS),
      ounceEgpBuy: Math.round(gold.karat24.buy * TROY_OUNCE_GRAMS),
    },
    silver,
    saghaUsd,
    currencies,
    source: gold.source,
    sourceUrl: gold.sourceUrl,
    isFallback: gold.isFallback,
    latencyMs: now - start,
    fetchedAt: now,
    goldUpdatedAt: gold.updatedAt,
    currenciesUpdatedAt: currenciesRes?.updatedAt,
    spotUpdatedAt: spot.xauUsd ? spot.updatedAt : undefined,
    lastUpdatedFormatted: formatTime12hAr(now),
  };
}

interface ServerlessRequest {
  query?: Record<string, string | string[] | undefined>;
}

interface ServerlessResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ServerlessResponse;
  json: (body: unknown) => void;
}

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse
): Promise<void> {
  try {
    if (req.query?.news === '1') {
      const news = await fetchLiveNewsFromUpstream();
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=300');
      res.status(200).json({ items: news, fetchedAt: Date.now() });
      return;
    }

    const snapshot = await fetchLiveRatesFromUpstream();
    const isBust = Boolean(req.query?._t || req.query?.force === '1');
    res.setHeader(
      'Cache-Control',
      isBust ? 'no-store, max-age=0' : 's-maxage=20, stale-while-revalidate=30'
    );
    res.status(200).json(snapshot);
  } catch (error) {
    res.status(503).json({
      error: 'تعذر جلب البيانات الحقيقية المباشرة حالياً.',
      details: error instanceof Error ? error.message : 'Upstream error',
    });
  }
}
