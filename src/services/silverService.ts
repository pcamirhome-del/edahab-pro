import type { MarketDataSnapshot, SilverRates } from '../types/market.ts';

export const EGYPRICE_SILVER_URL = 'https://egyprice.com/api/silver-prices/latest';
export const GOLD_API_XAG_URL = 'https://api.gold-api.com/price/XAG';

export interface EgyPriceSilverRow {
  purity?: number;
  buyPrice?: number;
  sellPrice?: number;
  source?: string;
  createdAtUtc?: string;
}

/**
 * Validates real market silver data from EgyPrice / iSagha.
 * Enforces strict purity hierarchy and non-inverted sell/buy spreads.
 */
export function validateSilverPrices(
  silverData: SilverRates | null | undefined
): silverData is SilverRates {
  if (!silverData) return false;

  const { gram999, gram925, gram900, gram800, gram600 } = silverData;
  if (!gram999 || !gram925 || !gram900 || !gram800) return false;

  const requiredValues = [
    gram999.sell,
    gram999.buy,
    gram925.sell,
    gram925.buy,
    gram900.sell,
    gram900.buy,
    gram800.sell,
    gram800.buy,
  ];

  if (requiredValues.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) {
    return false;
  }

  if (
    gram999.sell < gram999.buy ||
    gram925.sell < gram925.buy ||
    gram900.sell < gram900.buy ||
    gram800.sell < gram800.buy
  ) {
    return false;
  }

  if (
    !(
      gram999.sell > gram925.sell &&
      gram925.sell > gram900.sell &&
      gram900.sell > gram800.sell &&
      gram800.sell > 5
    )
  ) {
    return false;
  }

  if (gram600) {
    if (
      !Number.isFinite(gram600.sell) ||
      !Number.isFinite(gram600.buy) ||
      gram600.sell <= 0 ||
      gram600.buy <= 0 ||
      gram600.sell < gram600.buy ||
      gram800.sell <= gram600.sell
    ) {
      return false;
    }
  }

  if (gram999.sell > 2000) return false;

  return true;
}

/**
 * Parses real Egyptian silver market rows from https://egyprice.com/api/silver-prices/latest
 * Purities: 999, 925, 900, 800, 600.
 * Silver Pound = gram925.sell * 8 (buy = gram925.buy * 8).
 */
export function parseEgyPriceSilver(
  rows: EgyPriceSilverRow[],
  ozUsd?: number | null,
  effectiveUsdEgp?: number | null
): SilverRates | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const byPurity = new Map<number, { sell: number; buy: number; ts: number }>();

  for (const row of rows) {
    const purity = Number(row?.purity);
    const sell = Number(row?.sellPrice);
    const buy = Number(row?.buyPrice);
    if (!Number.isFinite(purity) || !Number.isFinite(sell) || !Number.isFinite(buy)) continue;
    if (sell <= 0 || buy <= 0) continue;

    const ts = row.createdAtUtc ? Date.parse(row.createdAtUtc) : 0;
    const prev = byPurity.get(purity);
    if (!prev || ts >= prev.ts) {
      byPurity.set(purity, {
        sell: Number(sell.toFixed(2)),
        buy: Number(buy.toFixed(2)),
        ts: Number.isFinite(ts) ? ts : 0,
      });
    }
  }

  const p999 = byPurity.get(999);
  const p925 = byPurity.get(925);
  const p900 = byPurity.get(900);
  const p800 = byPurity.get(800);
  const p600 = byPurity.get(600);

  if (!p999 || !p925 || !p900 || !p800) {
    return null;
  }

  const silverPound = Number((p925.sell * 8).toFixed(2));
  const silverPoundBuy = Number((p925.buy * 8).toFixed(2));
  const safeOzUsd =
    typeof ozUsd === 'number' && Number.isFinite(ozUsd) && ozUsd > 0 ? Number(ozUsd.toFixed(2)) : 0;
  const safeUsdEgp =
    typeof effectiveUsdEgp === 'number' && Number.isFinite(effectiveUsdEgp) && effectiveUsdEgp > 0
      ? Number(effectiveUsdEgp.toFixed(2))
      : undefined;

  const latestTs = Math.max(p999.ts, p925.ts, p900.ts, p800.ts, p600?.ts ?? 0);

  const candidate: SilverRates = {
    ozUsd: safeOzUsd,
    ozEgpSell: safeOzUsd && safeUsdEgp ? Number((safeOzUsd * safeUsdEgp).toFixed(2)) : Number((p999.sell * 31.1035).toFixed(2)),
    ozEgpBuy: safeOzUsd && safeUsdEgp ? Number((p999.buy * 31.1035).toFixed(2)) : Number((p999.buy * 31.1035).toFixed(2)),
    gram999: { sell: p999.sell, buy: p999.buy },
    gram925: { sell: p925.sell, buy: p925.buy },
    gram900: { sell: p900.sell, buy: p900.buy },
    gram800: { sell: p800.sell, buy: p800.buy },
    gram600: p600 ? { sell: p600.sell, buy: p600.buy } : undefined,
    silverPound,
    silverPoundBuy,
    bar100g: Math.round(p999.sell * 100),
    bar1kg: Math.round(p999.sell * 1000),
    effectiveUsdEgp: safeUsdEgp,
    source: 'سوق الفضة المصري (egyprice.com)',
    updatedAt: latestTs > 0 ? Date.now() : Date.now(),
  };

  return validateSilverPrices(candidate) ? candidate : null;
}

export function resolveEffectiveUsdEgp(
  snapshot: Pick<MarketDataSnapshot, 'saghaUsd' | 'currencies'> | null | undefined
): number | null {
  if (!snapshot) return null;
  if (Number.isFinite(snapshot.saghaUsd) && snapshot.saghaUsd > 10 && snapshot.saghaUsd < 500) {
    return snapshot.saghaUsd;
  }
  const officialUsd = snapshot.currencies?.find((c) => c.code === 'USD')?.officialSell;
  if (
    typeof officialUsd === 'number' &&
    Number.isFinite(officialUsd) &&
    officialUsd > 10 &&
    officialUsd < 500
  ) {
    return officialUsd;
  }
  return null;
}

/**
 * Fetches live global XAG/USD spot ounce price from https://api.gold-api.com/price/XAG
 */
export async function fetchLiveXagUsd(): Promise<number | null> {
  try {
    const res = await fetch(GOLD_API_XAG_URL, {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const data = (await res.json()) as { price?: unknown };
      if (typeof data.price === 'number' && Number.isFinite(data.price) && data.price > 0) {
        return Number(data.price.toFixed(2));
      }
    }
  } catch {
    // Ignore transient network failure; caller keeps last real cached value
  }
  return null;
}

/**
 * Fetches real Egyptian Silver market rates from https://egyprice.com/api/silver-prices/latest
 */
export async function fetchLiveSilverRates(
  effectiveUsdEgp?: number | null,
  knownOzUsd?: number | null
): Promise<SilverRates | null> {
  try {
    const res = await fetch(`${EGYPRICE_SILVER_URL}?_t=${Date.now()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as EgyPriceSilverRow[];
    return parseEgyPriceSilver(rows, knownOzUsd, effectiveUsdEgp);
  } catch {
    return null;
  }
}
