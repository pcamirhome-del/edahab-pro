import type {
  BankCurrencyRate,
  CurrencyRateItem,
  MarketDataSnapshot,
} from '../types/market.ts';
import { formatTime12hAr, validateMarketSnapshot } from '../utils/consensusEngine.ts';
import { fetchLiveSilverRates, fetchLiveXagUsd } from './silverService.ts';
import {
  getPrevMarketSync,
  loadCachedMarketSnapshot,
  saveMarketSnapshot,
} from './storageService.ts';

export const GRAMATY_GOLD_URL = 'https://api.gramaty.app/v1/latest.json';
export const EGYPRICE_GOLD_URL = 'https://egyprice.com/api/gold-prices/latest';
export const EGYPRICE_CURRENCY_URL = 'https://egyprice.com/api/currency-rates/latest';
export const BANKS_JSON_URL = 'https://pcamirhome-del.github.io/sagha-misr-pro/data/banks.json';
export const GOLD_API_XAU_URL = 'https://api.gold-api.com/price/XAU';

const TROY_OUNCE_GRAMS = 31.1034768;

const EGYPRICE_CURRENCY_CODE_MAP: Record<number, string> = {
  1: 'USD',
  2: 'EUR',
  3: 'SAR',
  4: 'AED',
  5: 'GBP',
  6: 'KWD',
  7: 'QAR',
};

const BANK_CODE_TO_SLUG: Record<string, string> = {
  CBE: 'cbe',
  NBE: 'nbe',
  BM: 'banque-misr',
  CIB: 'cib',
  QNB: 'qnb-alahli',
  BDC: 'banque-du-caire',
  FAIB: 'faisal-islamic',
  ADIB: 'adib',
  CAE: 'credit-agricole',
  SAIB: 'saib',
  ABK: 'abk',
  NBK: 'nbk',
  FAB: 'fabmisr',
  ADCB: 'adcb',
  AAIB: 'aaib',
  ALEX: 'alex-bank',
  EGB: 'eg-bank',
  IDB: 'idb',
  UB: 'united-bank',
};

const CORE_CURRENCY_ORDER = ['USD', 'EUR', 'SAR', 'AED', 'GBP', 'KWD', 'QAR'];

const CURRENCY_META: Record<string, { nameAr: string; flag: string }> = {
  USD: { nameAr: 'الدولار الأمريكي', flag: '🇺🇸' },
  EUR: { nameAr: 'اليورو الأوروبي', flag: '🇪🇺' },
  SAR: { nameAr: 'الريال السعودي', flag: '🇸🇦' },
  AED: { nameAr: 'الدرهم الإماراتي', flag: '🇦🇪' },
  GBP: { nameAr: 'الجنيه الإسترليني', flag: '🇬🇧' },
  KWD: { nameAr: 'الدينار الكويتي', flag: '🇰🇼' },
  QAR: { nameAr: 'الريال القطري', flag: '🇶🇦' },
  BHD: { nameAr: 'الدينار البحريني', flag: '🇧🇭' },
  OMR: { nameAr: 'الريال العماني', flag: '🇴🇲' },
  JOD: { nameAr: 'الدينار الأردني', flag: '🇯🇴' },
  CHF: { nameAr: 'الفرنك السويسري', flag: '🇨🇭' },
  CAD: { nameAr: 'الدولار الكندي', flag: '🇨🇦' },
  AUD: { nameAr: 'الدولار الأسترالي', flag: '🇦🇺' },
  JPY: { nameAr: 'الين الياباني', flag: '🇯🇵' },
  SEK: { nameAr: 'الكرونا السويدية', flag: '🇸🇪' },
  DKK: { nameAr: 'الكرونا الدنماركية', flag: '🇩🇰' },
  NOK: { nameAr: 'الكرونا النرويجية', flag: '🇳🇴' },
  CNY: { nameAr: 'اليوان الصيني', flag: '🇨🇳' },
};

export interface RealGoldPayload {
  karat24: MarketDataSnapshot['gold']['karat24'];
  karat22: NonNullable<MarketDataSnapshot['gold']['karat22']>;
  karat21: MarketDataSnapshot['gold']['karat21'];
  karat18: MarketDataSnapshot['gold']['karat18'];
  karat14: MarketDataSnapshot['gold']['karat14'];
  goldPound: { sell: number; buy: number };
  source: string;
  sourceUrl: string;
  isFallback: boolean;
  updatedAt: number;
}

export interface GlobalSpotPayload {
  xauUsd: number | null;
  xagUsd: number | null;
  updatedAt: number;
}

interface GramatyResponse {
  checked_at?: string;
  prices?: {
    '24'?: { buy?: number; sell?: number };
  };
}

interface EgyPriceGoldRow {
  karat?: number;
  buyPrice?: number;
  sellPrice?: number;
  source?: string;
  createdAtUtc?: string;
}

interface EgyPriceCurrencyRow {
  bankCode?: string;
  bankNameArabic?: string;
  bankNameEnglish?: string;
  currency?: number;
  buyRate?: number;
  sellRate?: number;
  createdAtUtc?: string;
}

interface BanksJsonBankRow {
  bankSlug?: string;
  bankNameEn?: string;
  bankNameAr?: string;
  currencyCode?: string;
  currencyNameAr?: string;
  flagEmoji?: string;
  buyRate?: number;
  sellRate?: number;
  scrapedAt?: string;
}

interface BanksJsonResponse {
  success?: boolean;
  updatedAt?: string;
  data?: Record<string, BanksJsonBankRow[]>;
}

function parseTimestampMs(raw?: string | null): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  const normalized =
    trimmed.includes(' ') && !trimmed.includes('T')
      ? `${trimmed.replace(' ', 'T')}${trimmed.endsWith('Z') ? '' : 'Z'}`
      : trimmed;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

export function attachPriceDeltas(
  current: MarketDataSnapshot,
  previous: MarketDataSnapshot | null
): MarketDataSnapshot {
  if (!previous) return current;

  const prevCurrMap = new Map(previous.currencies.map((c) => [c.code, c.officialSell]));

  return {
    ...current,
    gold: {
      ...current.gold,
      karat24: {
        ...current.gold.karat24,
        prevSell: previous.gold.karat24.sell,
        prevBuy: previous.gold.karat24.buy,
      },
      karat22: current.gold.karat22
        ? {
            ...current.gold.karat22,
            prevSell: previous.gold.karat22?.sell,
            prevBuy: previous.gold.karat22?.buy,
          }
        : undefined,
      karat21: {
        ...current.gold.karat21,
        prevSell: previous.gold.karat21.sell,
        prevBuy: previous.gold.karat21.buy,
      },
      karat18: {
        ...current.gold.karat18,
        prevSell: previous.gold.karat18.sell,
        prevBuy: previous.gold.karat18.buy,
      },
      karat14: {
        ...current.gold.karat14,
        prevSell: previous.gold.karat14.sell,
        prevBuy: previous.gold.karat14.buy,
      },
      goldPound: {
        ...current.gold.goldPound,
        prevSell: previous.gold.goldPound.sell,
        prevBuy: previous.gold.goldPound.buy,
      },
      prevOunceUsd: previous.gold.ounceUsd,
    },
    silver: current.silver
      ? {
          ...current.silver,
          prevOzUsd: previous.silver?.ozUsd,
        }
      : undefined,
    currencies: current.currencies.map((c) => ({
      ...c,
      prevOfficialSell: prevCurrMap.get(c.code),
    })),
  };
}

/**
 * Exact eDahab gold derivation from Gramaty 24K base:
 * - prices["24"].buy = shop sell price to customer (higher)
 * - prices["24"].sell = shop buy price from customer (lower)
 * - karats 22, 21, 18, 14 = Math.floor(base * karat / 24)
 * - Gold Pound = Math.floor(base * 21 / 24 * 8)
 */
export function parseGramatyGold(data: GramatyResponse): RealGoldPayload | null {
  const baseSell = Number(data?.prices?.['24']?.buy);
  const baseBuy = Number(data?.prices?.['24']?.sell);
  if (!Number.isFinite(baseSell) || !Number.isFinite(baseBuy) || baseSell <= 1000 || baseBuy <= 1000) {
    return null;
  }
  if (baseSell < baseBuy) return null;

  const k = (karat: number) => ({
    sell: Math.floor((baseSell * karat) / 24),
    buy: Math.floor((baseBuy * karat) / 24),
  });

  const k24 = { sell: Math.floor(baseSell), buy: Math.floor(baseBuy) };
  const k22 = k(22);
  const k21 = k(21);
  const k18 = k(18);
  const k14 = k(14);
  const goldPound = {
    sell: Math.floor((baseSell * 21) / 24 * 8),
    buy: Math.floor((baseBuy * 21) / 24 * 8),
  };

  return {
    karat24: { karat: '24', label: 'ذهب عيار 24', purity: 'نقاء 99.9%', ...k24 },
    karat22: { karat: '22', label: 'ذهب عيار 22', purity: 'نقاء 91.6%', ...k22 },
    karat21: { karat: '21', label: 'ذهب عيار 21', purity: 'نقاء 87.5%', ...k21 },
    karat18: { karat: '18', label: 'ذهب عيار 18', purity: 'نقاء 75.0%', ...k18 },
    karat14: { karat: '14', label: 'ذهب عيار 14', purity: 'نقاء 58.3%', ...k14 },
    goldPound,
    source: 'Gramaty (مطابق لـ eDahab)',
    sourceUrl: 'https://gramaty.app/prices',
    isFallback: false,
    updatedAt: Date.now(),
  };
}

/**
 * Fallback real gold source: https://egyprice.com/api/gold-prices/latest
 * Uses rows where source === "سوق الصاغة": sellPrice = shop sell, buyPrice = shop buy, karat 100 = Gold Pound.
 */
export function parseEgyPriceGold(rows: EgyPriceGoldRow[]): RealGoldPayload | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const saghaRows = rows.filter((r) => r?.source === 'سوق الصاغة');
  const pool = saghaRows.length > 0 ? saghaRows : rows;

  const byKarat = new Map<number, { sell: number; buy: number }>();
  for (const row of pool) {
    const karat = Number(row?.karat);
    const sell = Number(row?.sellPrice);
    const buy = Number(row?.buyPrice);
    if (!Number.isFinite(karat) || !Number.isFinite(sell) || !Number.isFinite(buy)) continue;
    if (sell <= 0 || buy <= 0 || sell < buy) continue;
    byKarat.set(karat, { sell: Math.floor(sell), buy: Math.floor(buy) });
  }

  const k24 = byKarat.get(24);
  const k21 = byKarat.get(21);
  const k18 = byKarat.get(18);
  const k14 = byKarat.get(14);
  if (!k24 || !k21 || !k18 || !k14) return null;

  const k22 = byKarat.get(22) ?? {
    sell: Math.floor((k24.sell * 22) / 24),
    buy: Math.floor((k24.buy * 22) / 24),
  };
  const goldPound = byKarat.get(100) ?? {
    sell: Math.floor(k21.sell * 8),
    buy: Math.floor(k21.buy * 8),
  };

  return {
    karat24: { karat: '24', label: 'ذهب عيار 24', purity: 'نقاء 99.9%', ...k24 },
    karat22: { karat: '22', label: 'ذهب عيار 22', purity: 'نقاء 91.6%', ...k22 },
    karat21: { karat: '21', label: 'ذهب عيار 21', purity: 'نقاء 87.5%', ...k21 },
    karat18: { karat: '18', label: 'ذهب عيار 18', purity: 'نقاء 75.0%', ...k18 },
    karat14: { karat: '14', label: 'ذهب عيار 14', purity: 'نقاء 58.3%', ...k14 },
    goldPound,
    source: 'سوق الصاغة (egyprice.com)',
    sourceUrl: 'https://egyprice.com/',
    isFallback: true,
    updatedAt: Date.now(),
  };
}

export async function fetchRealGoldRates(): Promise<RealGoldPayload | null> {
  try {
    const res = await fetch(`${GRAMATY_GOLD_URL}?_t=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = (await res.json()) as GramatyResponse;
      const parsed = parseGramatyGold(json);
      if (parsed) return parsed;
    }
  } catch {
    // Try EgyPrice fallback
  }

  try {
    const res = await fetch(`${EGYPRICE_GOLD_URL}?_t=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const rows = (await res.json()) as EgyPriceGoldRow[];
      const parsed = parseEgyPriceGold(rows);
      if (parsed) return parsed;
    }
  } catch {
    // Unavailable
  }

  return null;
}

export async function fetchGlobalSpotPrices(): Promise<GlobalSpotPayload> {
  const [xauRes, xagUsd] = await Promise.all([
    fetch(GOLD_API_XAU_URL, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const json = (await res.json()) as { price?: unknown };
        return typeof json.price === 'number' && Number.isFinite(json.price) && json.price > 500
          ? Number(json.price.toFixed(2))
          : null;
      })
      .catch(() => null),
    fetchLiveXagUsd(),
  ]);

  return {
    xauUsd: xauRes,
    xagUsd,
    updatedAt: Date.now(),
  };
}

export function mergeCurrencySources(
  banksPayload: BanksJsonResponse | null,
  liveRows: EgyPriceCurrencyRow[] | null,
  saghaUsd = 0
): CurrencyRateItem[] {
  const currencyMap = new Map<string, { nameAr: string; flag: string; banks: Map<string, BankCurrencyRate> }>();

  // 1. Seed full 18-currency bank catalog from banks.json
  if (banksPayload?.data && typeof banksPayload.data === 'object') {
    for (const [code, rows] of Object.entries(banksPayload.data)) {
      if (!Array.isArray(rows) || rows.length === 0) continue;
      const meta = CURRENCY_META[code] ?? {
        nameAr: rows[0]?.currencyNameAr || code,
        flag: rows[0]?.flagEmoji || '💱',
      };
      const banksMap = new Map<string, BankCurrencyRate>();

      for (const r of rows) {
        const buyRate = Number(r?.buyRate);
        const sellRate = Number(r?.sellRate);
        const slug = (r?.bankSlug || '').toLowerCase();
        if (!slug || !Number.isFinite(buyRate) || !Number.isFinite(sellRate) || buyRate <= 0 || sellRate <= 0) {
          continue;
        }
        banksMap.set(slug, {
          bankSlug: slug,
          bankCode: slug === 'cbe' ? 'CBE' : undefined,
          bankNameAr: r.bankNameAr || r.bankNameEn || slug,
          bankNameEn: r.bankNameEn,
          buyRate,
          sellRate,
          updatedAt: parseTimestampMs(r.scrapedAt),
        });
      }

      if (banksMap.size > 0) {
        currencyMap.set(code, { nameAr: meta.nameAr, flag: meta.flag, banks: banksMap });
      }
    }
  }

  // 2. Merge live egyprice rows ONLY when newer than the existing bank row
  if (Array.isArray(liveRows)) {
    for (const row of liveRows) {
      const code = EGYPRICE_CURRENCY_CODE_MAP[Number(row?.currency)];
      if (!code) continue;
      const buyRate = Number(row?.buyRate);
      const sellRate = Number(row?.sellRate);
      if (!Number.isFinite(buyRate) || !Number.isFinite(sellRate) || buyRate <= 0 || sellRate <= 0) {
        continue;
      }

      const rawBankCode = (row?.bankCode || '').toUpperCase();
      const slug = BANK_CODE_TO_SLUG[rawBankCode] ?? rawBankCode.toLowerCase();
      if (!slug) continue;

      const liveTs = parseTimestampMs(row.createdAtUtc);

      let bucket = currencyMap.get(code);
      if (!bucket) {
        const meta = CURRENCY_META[code] ?? { nameAr: code, flag: '💱' };
        bucket = { nameAr: meta.nameAr, flag: meta.flag, banks: new Map() };
        currencyMap.set(code, bucket);
      }

      const existing = bucket.banks.get(slug);
      if (!existing || (liveTs > 0 && liveTs > existing.updatedAt)) {
        bucket.banks.set(slug, {
          bankSlug: slug,
          bankCode: rawBankCode || existing?.bankCode,
          bankNameAr: row.bankNameArabic || existing?.bankNameAr || rawBankCode,
          bankNameEn: row.bankNameEnglish || existing?.bankNameEn,
          buyRate,
          sellRate,
          updatedAt: liveTs > 0 ? liveTs : Date.now(),
        });
      }
    }
  }

  // Compute CBE USD reference first to derive real Sagha ratio
  const usdBucket = currencyMap.get('USD');
  const usdRefRow =
    usdBucket?.banks.get('cbe') ??
    usdBucket?.banks.get('nbe') ??
    usdBucket?.banks.get('banque-misr') ??
    (usdBucket ? Array.from(usdBucket.banks.values())[0] : undefined);
  const officialUsdSell = usdRefRow ? Number(usdRefRow.sellRate.toFixed(2)) : 0;
  const saghaFactor = officialUsdSell > 0 && saghaUsd > 0 ? saghaUsd / officialUsdSell : 0;

  const sortedCodes = Array.from(currencyMap.keys()).sort((a, b) => {
    const ia = CORE_CURRENCY_ORDER.indexOf(a);
    const ib = CORE_CURRENCY_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  const result: CurrencyRateItem[] = [];
  for (const code of sortedCodes) {
    const bucket = currencyMap.get(code)!;
    const banksList = Array.from(bucket.banks.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    const officialRow =
      bucket.banks.get('cbe') ??
      bucket.banks.get('nbe') ??
      bucket.banks.get('banque-misr') ??
      bucket.banks.get('cib') ??
      banksList[0];

    if (!officialRow) continue;

    const officialSell = Number(officialRow.sellRate.toFixed(2));
    const officialBuy = Number(officialRow.buyRate.toFixed(2));
    const saghaSell = saghaFactor > 0 ? Number((officialSell * saghaFactor).toFixed(2)) : officialSell;
    const saghaBuy = saghaFactor > 0 ? Number((officialBuy * saghaFactor).toFixed(2)) : officialBuy;

    result.push({
      code,
      nameAr: bucket.nameAr,
      flag: bucket.flag,
      officialSell,
      officialBuy,
      saghaSell,
      saghaBuy,
      officialSource:
        officialRow.bankSlug === 'cbe' ? 'البنك المركزي المصري (CBE)' : officialRow.bankNameAr,
      updatedAt: officialRow.updatedAt,
      banks: banksList,
    });
  }

  return result;
}

export function recalcCurrenciesWithSagha(
  currencies: CurrencyRateItem[],
  saghaUsd: number
): CurrencyRateItem[] {
  const usdOfficial = currencies.find((c) => c.code === 'USD')?.officialSell ?? 0;
  const saghaFactor = usdOfficial > 0 && saghaUsd > 0 ? saghaUsd / usdOfficial : 0;
  if (saghaFactor <= 0) return currencies;
  return currencies.map((c) => ({
    ...c,
    saghaSell: Number((c.officialSell * saghaFactor).toFixed(2)),
    saghaBuy: Number((c.officialBuy * saghaFactor).toFixed(2)),
  }));
}

export function computeRealSaghaUsd(karat24Sell: number, ounceUsd: number): number {
  if (!Number.isFinite(karat24Sell) || !Number.isFinite(ounceUsd) || karat24Sell <= 0 || ounceUsd <= 0) {
    return 0;
  }
  return Number(((karat24Sell * TROY_OUNCE_GRAMS) / ounceUsd).toFixed(2));
}

export async function fetchRealCurrencies(
  saghaUsd = 0
): Promise<{ currencies: CurrencyRateItem[]; updatedAt: number } | null> {
  const bust = Date.now();
  const [banksRes, liveRes] = await Promise.all([
    fetch(`${BANKS_JSON_URL}?_t=${bust}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
      .then((r) => (r.ok ? (r.json() as Promise<BanksJsonResponse>) : null))
      .catch(() => null),
    fetch(`${EGYPRICE_CURRENCY_URL}?_t=${bust}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
      .then((r) => (r.ok ? (r.json() as Promise<EgyPriceCurrencyRow[]>) : null))
      .catch(() => null),
  ]);

  if (!banksRes && !liveRes) return null;

  const currencies = mergeCurrencySources(banksRes, liveRes, saghaUsd);
  if (currencies.length === 0) return null;

  return { currencies, updatedAt: Date.now() };
}

/**
 * Full unified fetch (used on initial load, manual refresh, and server-side API route).
 * Zero mock data: uses only real Gramaty, EgyPrice, Banks JSON, and Gold-API endpoints.
 */
export async function fetchLiveMarketData(_force = false): Promise<MarketDataSnapshot> {
  const prevSnapshot = getPrevMarketSync();
  const startTime = performance.now();

  if (typeof navigator === 'undefined' || navigator.onLine) {
    const [gold, spot, currenciesResult] = await Promise.all([
      fetchRealGoldRates(),
      fetchGlobalSpotPrices(),
      fetchRealCurrencies(0),
    ]);

    const cached = prevSnapshot ?? (await loadCachedMarketSnapshot());
    const finalGold = gold;

    if (finalGold) {
      const ounceUsd = spot.xauUsd ?? cached?.gold.ounceUsd ?? 0;
      const saghaUsd = computeRealSaghaUsd(finalGold.karat24.sell, ounceUsd);
      const rawCurrencies = currenciesResult?.currencies ?? cached?.currencies ?? [];
      const currencies = recalcCurrenciesWithSagha(rawCurrencies, saghaUsd);
      const silver =
        (await fetchLiveSilverRates(saghaUsd, spot.xagUsd ?? cached?.silver?.ozUsd ?? null)) ??
        cached?.silver;

      const now = Date.now();
      const snapshot: MarketDataSnapshot = {
        gold: {
          karat24: finalGold.karat24,
          karat22: finalGold.karat22,
          karat21: finalGold.karat21,
          karat18: finalGold.karat18,
          karat14: finalGold.karat14,
          goldPound: finalGold.goldPound,
          ounceUsd,
          ounceEgpSell: Math.round(finalGold.karat24.sell * TROY_OUNCE_GRAMS),
          ounceEgpBuy: Math.round(finalGold.karat24.buy * TROY_OUNCE_GRAMS),
        },
        silver,
        saghaUsd,
        currencies,
        source: finalGold.source,
        sourceUrl: finalGold.sourceUrl,
        isFallback: finalGold.isFallback,
        isOfflineCache: false,
        latencyMs: Math.max(1, Math.round(performance.now() - startTime)),
        fetchedAt: now,
        goldUpdatedAt: finalGold.updatedAt,
        currenciesUpdatedAt: currenciesResult?.updatedAt ?? cached?.currenciesUpdatedAt,
        spotUpdatedAt: spot.xauUsd ? spot.updatedAt : cached?.spotUpdatedAt,
        lastUpdatedFormatted: formatTime12hAr(now),
      };

      if (validateMarketSnapshot(snapshot)) {
        await saveMarketSnapshot(snapshot);
        return attachPriceDeltas(snapshot, prevSnapshot);
      }
    }
  }

  // Offline / Upstream failure fallback: show ONLY last real saved snapshot from localStorage/IndexedDB
  const cached = await loadCachedMarketSnapshot();
  if (cached) {
    return attachPriceDeltas(
      {
        ...cached,
        isOfflineCache: true,
        lastUpdatedFormatted: formatTime12hAr(cached.fetchedAt),
      },
      prevSnapshot
    );
  }

  throw new Error('لا يمكن الاتصال بمصادر الأسعار الحية ولا توجد بيانات حقيقية مخزنة مسبقاً.');
}
