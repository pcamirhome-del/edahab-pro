import type { MarketDataSnapshot } from '../types/market.ts';

export function formatTime12hAr(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleTimeString();
  }
}

/**
 * Sanity & Outlier Guard: Ensures malformed upstream JSON never corrupts valid UI/cache state.
 */
export function validateMarketSnapshot(snapshot: MarketDataSnapshot | null): boolean {
  if (!snapshot || !snapshot.gold) return false;
  const { karat24, karat21, karat18, karat14, goldPound } = snapshot.gold;
  if (!karat24 || !karat21 || !karat18 || !karat14 || !goldPound) return false;

  const checkSpread = (sell: number, buy: number): boolean => {
    if (!Number.isFinite(sell) || !Number.isFinite(buy)) return false;
    if (sell <= 0 || buy <= 0) return false;
    if (buy > sell * 1.01) return false;
    const spreadRatio = (sell - buy) / sell;
    return spreadRatio >= -0.01 && spreadRatio <= 0.1;
  };

  if (
    !checkSpread(karat24.sell, karat24.buy) ||
    !checkSpread(karat21.sell, karat21.buy) ||
    !checkSpread(karat18.sell, karat18.buy) ||
    !checkSpread(karat14.sell, karat14.buy)
  ) {
    return false;
  }

  // Purity hierarchy guard: 24K > 21K > 18K > 14K > 1000
  if (
    !(
      karat24.sell > karat21.sell &&
      karat21.sell > karat18.sell &&
      karat18.sell > karat14.sell &&
      karat14.sell > 1000
    )
  ) {
    return false;
  }

  if (!Number.isFinite(goldPound.sell) || goldPound.sell < karat21.sell * 7.5) return false;
  if (!Array.isArray(snapshot.currencies)) return false;

  return true;
}
