import type {
  MarketDataSnapshot,
  PortfolioItem,
  PriceAlertRule,
  PriceHistoryTick,
  RefreshIntervalSetting,
  SilverRates,
} from '../types/market.ts';
import { validateMarketSnapshot } from '../utils/consensusEngine.ts';
import { validateSilverPrices } from './silverService.ts';

const DB_NAME = 'edahab_pwa_db';
const DB_VERSION = 1;
const STORE_KV = 'kv_store';

// Versioned keys ensure zero old pre-migration cached prices ever leak into the real-data engine
const LEGACY_KEYS = [
  'edahab_last_market_data',
  'edahab_prev_market_data',
  'edahab_silver_rates_v2',
  'edahab_silver_rates_v3',
];

const KEY_MARKET = 'edahab_real_market_v2';
const KEY_PREV_MARKET = 'edahab_real_prev_market_v2';
const KEY_SILVER = 'edahab_real_silver_v2';
const KEY_HISTORY = 'edahab_price_history_ticks';
const KEY_PORTFOLIO = 'edahab_portfolio_items';
const KEY_ALERTS = 'edahab_price_alerts';
const KEY_THEME = 'edahab_theme_mode';
const KEY_REFRESH_INTERVAL = 'edahab_refresh_interval_v2';
const KEY_SOUND_ON_MOVE = 'edahab_sound_on_move';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readonly');
      const store = tx.objectStore(STORE_KV);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, 'readwrite');
      const store = tx.objectStore(STORE_KV);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function sanitizeSnapshotSilver(snapshot: MarketDataSnapshot): MarketDataSnapshot {
  if (snapshot.silver && !validateSilverPrices(snapshot.silver)) {
    const cleaned = { ...snapshot };
    delete cleaned.silver;
    return cleaned;
  }
  return snapshot;
}

export function getCachedMarketSync(): MarketDataSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY_MARKET);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MarketDataSnapshot;
    return validateMarketSnapshot(parsed) ? sanitizeSnapshotSilver(parsed) : null;
  } catch {
    return null;
  }
}

export function getPrevMarketSync(): MarketDataSnapshot | null {
  try {
    const raw = localStorage.getItem(KEY_PREV_MARKET);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MarketDataSnapshot;
    return validateMarketSnapshot(parsed) ? sanitizeSnapshotSilver(parsed) : null;
  } catch {
    return null;
  }
}

export async function saveMarketSnapshot(snapshot: MarketDataSnapshot): Promise<void> {
  if (!validateMarketSnapshot(snapshot)) return;
  const safeSnapshot = sanitizeSnapshotSilver(snapshot);
  try {
    const existing = getCachedMarketSync();
    if (
      existing &&
      (existing.gold.karat21.sell !== safeSnapshot.gold.karat21.sell ||
        existing.gold.karat21.buy !== safeSnapshot.gold.karat21.buy ||
        existing.gold.karat24.sell !== safeSnapshot.gold.karat24.sell ||
        existing.gold.ounceUsd !== safeSnapshot.gold.ounceUsd ||
        existing.currencies.find((c) => c.code === 'USD')?.officialSell !==
          safeSnapshot.currencies.find((c) => c.code === 'USD')?.officialSell)
    ) {
      localStorage.setItem(KEY_PREV_MARKET, JSON.stringify(existing));
      await idbSet(KEY_PREV_MARKET, existing);
    }
    localStorage.setItem(KEY_MARKET, JSON.stringify(safeSnapshot));
    await idbSet(KEY_MARKET, safeSnapshot);
  } catch {
    // Ignore quota errors
  }
}

export async function loadCachedMarketSnapshot(): Promise<MarketDataSnapshot | null> {
  const fromIdb = await idbGet<MarketDataSnapshot>(KEY_MARKET);
  if (fromIdb && validateMarketSnapshot(fromIdb)) return sanitizeSnapshotSilver(fromIdb);
  return getCachedMarketSync();
}

export function getCachedSilverSync(): SilverRates | null {
  try {
    const raw = localStorage.getItem(KEY_SILVER);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SilverRates;
    if (validateSilverPrices(parsed)) return parsed;
    localStorage.removeItem(KEY_SILVER);
    return null;
  } catch {
    return null;
  }
}

export async function saveSilverRates(silver: SilverRates): Promise<void> {
  if (!validateSilverPrices(silver)) return;
  try {
    localStorage.setItem(KEY_SILVER, JSON.stringify(silver));
  } catch {
    // Ignore quota errors
  }
  await idbSet(KEY_SILVER, silver);
}

export async function loadCachedSilverRates(): Promise<SilverRates | null> {
  const fromIdb = await idbGet<SilverRates>(KEY_SILVER);
  if (fromIdb && validateSilverPrices(fromIdb)) return fromIdb;
  return getCachedSilverSync();
}

/**
 * Synchronously purges legacy pre-migration / corrupted caches from localStorage
 * while keeping Portfolio, Alerts, History, and user preferences 100% intact.
 */
export function purgeCorruptedSilverCacheSync(): void {
  try {
    for (const legacyKey of LEGACY_KEYS) {
      localStorage.removeItem(legacyKey);
    }
    for (const key of [KEY_MARKET, KEY_PREV_MARKET]) {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as MarketDataSnapshot;
        if (parsed && parsed.silver && !validateSilverPrices(parsed.silver)) {
          delete parsed.silver;
          localStorage.setItem(key, JSON.stringify(parsed));
        }
      }
    }
    const rawSilver = localStorage.getItem(KEY_SILVER);
    if (rawSilver) {
      const parsedSilver = JSON.parse(rawSilver) as SilverRates;
      if (!validateSilverPrices(parsedSilver)) {
        localStorage.removeItem(KEY_SILVER);
      }
    }
  } catch {
    // Ignore parse/storage errors
  }
}

export async function purgeCorruptedSilverCache(): Promise<void> {
  purgeCorruptedSilverCacheSync();

  try {
    const db = await openDatabase();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_KV, 'readwrite');
          const store = tx.objectStore(STORE_KV);
          for (const legacyKey of LEGACY_KEYS) {
            store.delete(legacyKey);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  } catch {
    // Ignore IndexedDB errors
  }
}

export async function loadPriceHistoryTicks(): Promise<PriceHistoryTick[]> {
  const fromIdb = await idbGet<PriceHistoryTick[]>(KEY_HISTORY);
  if (Array.isArray(fromIdb)) return fromIdb;
  try {
    const raw = localStorage.getItem(KEY_HISTORY);
    return raw ? (JSON.parse(raw) as PriceHistoryTick[]) : [];
  } catch {
    return [];
  }
}

export async function appendPriceHistoryTick(
  snapshot: MarketDataSnapshot
): Promise<PriceHistoryTick[]> {
  if (!validateMarketSnapshot(snapshot)) {
    return loadPriceHistoryTicks();
  }

  const existing = await loadPriceHistoryTicks();
  const cutoff = Date.now() - THIRTY_DAYS_MS;
  const pruned = existing.filter((t) => t.timestamp >= cutoff);

  const last = pruned[pruned.length - 1];
  const newTick: PriceHistoryTick = {
    timestamp: snapshot.fetchedAt,
    karat21Sell: snapshot.gold.karat21.sell,
    karat21Buy: snapshot.gold.karat21.buy,
    karat24Sell: snapshot.gold.karat24.sell,
    ounceUsd: snapshot.gold.ounceUsd,
  };

  // Avoid duplicate identical consecutive ticks within 25 seconds unless price changed
  const samePrice =
    last &&
    last.karat21Sell === newTick.karat21Sell &&
    last.karat21Buy === newTick.karat21Buy &&
    last.karat24Sell === newTick.karat24Sell &&
    last.ounceUsd === newTick.ounceUsd;

  if (last && samePrice && newTick.timestamp - last.timestamp < 25_000) {
    return pruned;
  }

  const updated = [...pruned, newTick].slice(-2000);
  try {
    localStorage.setItem(KEY_HISTORY, JSON.stringify(updated));
  } catch {
    // Ignore quota error
  }
  await idbSet(KEY_HISTORY, updated);
  return updated;
}

export async function loadPortfolioItems(): Promise<PortfolioItem[]> {
  const fromIdb = await idbGet<PortfolioItem[]>(KEY_PORTFOLIO);
  if (Array.isArray(fromIdb)) return fromIdb;
  try {
    const raw = localStorage.getItem(KEY_PORTFOLIO);
    return raw ? (JSON.parse(raw) as PortfolioItem[]) : [];
  } catch {
    return [];
  }
}

export async function savePortfolioItems(items: PortfolioItem[]): Promise<void> {
  try {
    localStorage.setItem(KEY_PORTFOLIO, JSON.stringify(items));
  } catch {
    // Ignore storage error
  }
  await idbSet(KEY_PORTFOLIO, items);
}

export async function loadPriceAlerts(): Promise<PriceAlertRule[]> {
  const fromIdb = await idbGet<PriceAlertRule[]>(KEY_ALERTS);
  if (Array.isArray(fromIdb)) return fromIdb;
  try {
    const raw = localStorage.getItem(KEY_ALERTS);
    return raw ? (JSON.parse(raw) as PriceAlertRule[]) : [];
  } catch {
    return [];
  }
}

export async function savePriceAlerts(alerts: PriceAlertRule[]): Promise<void> {
  try {
    localStorage.setItem(KEY_ALERTS, JSON.stringify(alerts));
  } catch {
    // Ignore storage error
  }
  await idbSet(KEY_ALERTS, alerts);
}

export function loadThemePreference(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem(KEY_THEME);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveThemePreference(theme: 'dark' | 'light'): void {
  try {
    localStorage.setItem(KEY_THEME, theme);
  } catch {
    // Ignore
  }
}

export function loadRefreshIntervalSetting(): RefreshIntervalSetting {
  try {
    const raw = localStorage.getItem(KEY_REFRESH_INTERVAL);
    if (raw === null) return 30;
    const val = Number(raw);
    if (val === 10 || val === 30 || val === 60 || val === 0) return val;
    return 30;
  } catch {
    return 30;
  }
}

export function saveRefreshIntervalSetting(val: RefreshIntervalSetting): void {
  try {
    localStorage.setItem(KEY_REFRESH_INTERVAL, String(val));
  } catch {
    // Ignore
  }
}

export function loadSoundOnMoveSetting(): boolean {
  try {
    return localStorage.getItem(KEY_SOUND_ON_MOVE) === '1';
  } catch {
    return false;
  }
}

export function saveSoundOnMoveSetting(enabled: boolean): void {
  try {
    localStorage.setItem(KEY_SOUND_ON_MOVE, enabled ? '1' : '0');
  } catch {
    // Ignore
  }
}

const KEY_FAVORITE_JEWELERS = 'edahab_favorite_jewelers';

export async function loadFavoriteJewelers<T>(): Promise<T[]> {
  const fromIdb = await idbGet<T[]>(KEY_FAVORITE_JEWELERS);
  if (Array.isArray(fromIdb)) return fromIdb;
  try {
    const raw = localStorage.getItem(KEY_FAVORITE_JEWELERS);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export async function saveFavoriteJewelers<T>(list: T[]): Promise<void> {
  try {
    localStorage.setItem(KEY_FAVORITE_JEWELERS, JSON.stringify(list));
  } catch {
    // Ignore
  }
  await idbSet(KEY_FAVORITE_JEWELERS, list);
}
