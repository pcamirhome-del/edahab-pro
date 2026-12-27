import { useCallback, useEffect, useRef, useState } from 'react';
import {
  attachPriceDeltas,
  computeRealSaghaUsd,
  fetchGlobalSpotPrices,
  fetchLiveMarketData,
  fetchRealCurrencies,
  fetchRealGoldRates,
  recalcCurrenciesWithSagha,
} from '../services/liveScraperService.ts';
import {
  fetchLiveSilverRates,
  resolveEffectiveUsdEgp,
  validateSilverPrices,
} from '../services/silverService.ts';
import {
  appendPriceHistoryTick,
  getCachedMarketSync,
  getCachedSilverSync,
  loadCachedSilverRates,
  loadPriceAlerts,
  loadPriceHistoryTicks,
  loadRefreshIntervalSetting,
  loadSoundOnMoveSetting,
  purgeCorruptedSilverCache,
  purgeCorruptedSilverCacheSync,
  saveMarketSnapshot,
  savePriceAlerts,
  saveRefreshIntervalSetting,
  saveSilverRates,
  saveSoundOnMoveSetting,
} from '../services/storageService.ts';
import type {
  MarketDataSnapshot,
  PriceAlertRule,
  PriceDeltaMap,
  PriceHistoryTick,
  RefreshIntervalSetting,
  SilverRates,
} from '../types/market.ts';
import { playGoldAlertChime, playSubtleCoinTick } from '../utils/audioAlert.ts';
import { formatTime12hAr, validateMarketSnapshot } from '../utils/consensusEngine.ts';
import { formatCurrencyValue } from '../utils/formatters.ts';
import { triggerHaptic } from '../utils/haptics.ts';

const GOLD_INTERVAL_MS = 30_000;
const SILVER_INTERVAL_MS = 60_000;
const CURRENCIES_INTERVAL_MS = 60_000;
const SPOT_INTERVAL_MS = 20_000;
const RETRY_DELAY_MS = 8_000;
const TROY_OUNCE_GRAMS = 31.1034768;

export interface UseLiveRatesResult {
  marketData: MarketDataSnapshot | null;
  silverData: SilverRates | null;
  historyTicks: PriceHistoryTick[];
  deltaMap: PriceDeltaMap;
  priceChangeToast: string | null;
  dismissPriceChangeToast: () => void;
  isInitialLoading: boolean;
  isSyncing: boolean;
  errorMsg: string | null;
  elapsedSec: number | null;
  refreshInterval: RefreshIntervalSetting;
  countdownSec: number;
  soundOnMove: boolean;
  alerts: PriceAlertRule[];
  alertBanner: string | null;
  dismissAlertBanner: () => void;
  refreshNow: (force?: boolean) => Promise<void>;
  changeRefreshInterval: (val: RefreshIntervalSetting) => void;
  toggleSoundOnMove: (enabled: boolean) => void;
  addAlert: (alert: PriceAlertRule) => void;
  deleteAlert: (id: string) => void;
}

export function useLiveRates(): UseLiveRatesResult {
  const [initialMarket] = useState<MarketDataSnapshot | null>(() => {
    purgeCorruptedSilverCacheSync();
    return getCachedMarketSync();
  });

  const [marketData, setMarketData] = useState<MarketDataSnapshot | null>(initialMarket);
  const [silverData, setSilverData] = useState<SilverRates | null>(() => {
    const cachedSilver = getCachedSilverSync();
    if (validateSilverPrices(cachedSilver)) return cachedSilver;
    const snapSilver = initialMarket?.silver;
    return validateSilverPrices(snapSilver) ? snapSilver : null;
  });
  const [historyTicks, setHistoryTicks] = useState<PriceHistoryTick[]>([]);
  const [deltaMap, setDeltaMap] = useState<PriceDeltaMap>({});
  const [priceChangeToast, setPriceChangeToast] = useState<string | null>(null);

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(() => !initialMarket);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number | null>(() =>
    initialMarket ? Math.max(0, Math.floor((Date.now() - initialMarket.fetchedAt) / 1000)) : null
  );

  const [refreshInterval, setRefreshInterval] = useState<RefreshIntervalSetting>(() =>
    loadRefreshIntervalSetting()
  );
  const [countdownSec, setCountdownSec] = useState<number>(30);
  const [soundOnMove, setSoundOnMove] = useState<boolean>(() => loadSoundOnMoveSetting());

  const [alerts, setAlerts] = useState<PriceAlertRule[]>([]);
  const [alertBanner, setAlertBanner] = useState<string | null>(null);

  const prevDisplayedRef = useRef<MarketDataSnapshot | null>(initialMarket);
  const silverRef = useRef<SilverRates | null>(silverData);
  const inFlightRef = useRef<boolean>(false);
  const flashTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    silverRef.current = silverData;
  }, [silverData]);

  // Purge legacy caches while keeping user portfolio, alerts, history, and preferences intact
  useEffect(() => {
    purgeCorruptedSilverCache().then(() => {
      loadCachedSilverRates().then((cached) => {
        if (validateSilverPrices(cached)) {
          setSilverData((prev) => prev ?? cached);
        }
      });
    });
    loadPriceAlerts().then(setAlerts);
    loadPriceHistoryTicks().then(setHistoryTicks);
  }, []);

  // Real elapsed seconds counter since last successful real fetch (does NOT touch prices!)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const last = prevDisplayedRef.current?.fetchedAt;
      if (last) {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - last) / 1000)));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const evaluateAlerts = useCallback((snapshot: MarketDataSnapshot) => {
    setAlerts((prevAlerts) => {
      let changed = false;
      const updated = prevAlerts.map((rule) => {
        if (!rule.active || rule.triggeredAt) return rule;
        const currentPrice =
          rule.priceType === 'sell'
            ? snapshot.gold.karat21.sell
            : snapshot.gold.karat21.buy;
        const hit =
          rule.condition === 'above'
            ? currentPrice >= rule.targetPrice
            : currentPrice <= rule.targetPrice;

        if (hit) {
          changed = true;
          const message = `تنبيه السعر: عيار 21 (${
            rule.priceType === 'sell' ? 'بيع' : 'شراء'
          }) وصل إلى ${formatCurrencyValue(currentPrice)} ج.م`;
          setAlertBanner(message);

          if (rule.soundEnabled) {
            playGoldAlertChime();
          }
          if (
            rule.browserNotifyEnabled &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification('eDahab - منبه أسعار الذهب', {
                body: message,
                icon: '/pwa-192x192.png',
              });
            } catch {
              // Ignore
            }
          }
          return { ...rule, triggeredAt: Date.now(), active: false };
        }
        return rule;
      });

      if (changed) {
        savePriceAlerts(updated);
      }
      return changed ? updated : prevAlerts;
    });
  }, []);

  const detectAndNotifyPriceChanges = useCallback(
    (next: MarketDataSnapshot) => {
      const prev = prevDisplayedRef.current;
      prevDisplayedRef.current = next;
      if (!prev) return;

      const diffs: PriceDeltaMap = {};
      const compare = (key: string, nextVal: number, prevVal: number, precision = 0) => {
        if (!Number.isFinite(nextVal) || !Number.isFinite(prevVal) || prevVal <= 0 || nextVal <= 0) {
          return;
        }
        const diff = Number((nextVal - prevVal).toFixed(precision));
        if (diff > 0) diffs[key] = { direction: 'up', diff };
        else if (diff < 0) diffs[key] = { direction: 'down', diff: Math.abs(diff) };
      };

      compare('karat24', next.gold.karat24.sell, prev.gold.karat24.sell);
      compare('karat21', next.gold.karat21.sell, prev.gold.karat21.sell);
      compare('karat18', next.gold.karat18.sell, prev.gold.karat18.sell);
      compare('karat14', next.gold.karat14.sell, prev.gold.karat14.sell);
      compare('goldPound', next.gold.goldPound.sell, prev.gold.goldPound.sell);
      compare('ounceUsd', next.gold.ounceUsd, prev.gold.ounceUsd, 2);

      const nextUsd = next.currencies.find((c) => c.code === 'USD')?.officialSell;
      const prevUsd = prev.currencies.find((c) => c.code === 'USD')?.officialSell;
      if (nextUsd && prevUsd) {
        compare('usd', nextUsd, prevUsd, 2);
      }

      if (Object.keys(diffs).length > 0) {
        setDeltaMap(diffs);
        triggerHaptic(30);

        if (soundOnMove) {
          const primaryDir = (diffs.karat21 ?? Object.values(diffs)[0]).direction;
          playSubtleCoinTick(primaryDir);
        }

        let toast = '';
        if (diffs.karat21) {
          toast = `تحديث حقيقي من السوق: عيار 21 الآن ${formatCurrencyValue(
            next.gold.karat21.sell
          )} ج.م`;
        } else if (diffs.karat24) {
          toast = `تحديث حقيقي من السوق: عيار 24 الآن ${formatCurrencyValue(
            next.gold.karat24.sell
          )} ج.م`;
        } else if (diffs.ounceUsd) {
          toast = `تحديث عالمي: أوقية الذهب الآن $${formatCurrencyValue(next.gold.ounceUsd, 2)}`;
        } else if (diffs.usd && nextUsd) {
          toast = `تحديث البنوك: الدولار الرسمي الآن ${formatCurrencyValue(nextUsd, 2)} ج.م`;
        }

        if (toast) {
          setPriceChangeToast(toast);
          if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = window.setTimeout(() => setPriceChangeToast(null), 4200);
        }

        if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = window.setTimeout(() => setDeltaMap({}), 1500);
      }
    },
    [soundOnMove]
  );

  const commitSnapshot = useCallback(
    async (nextRaw: MarketDataSnapshot) => {
      if (!validateMarketSnapshot(nextRaw)) return;
      const prev = prevDisplayedRef.current;
      const withDeltas = attachPriceDeltas(nextRaw, prev);
      setMarketData(withDeltas);
      setErrorMsg(null);
      setElapsedSec(0);
      detectAndNotifyPriceChanges(withDeltas);
      evaluateAlerts(withDeltas);
      await saveMarketSnapshot(nextRaw);
      const updatedHistory = await appendPriceHistoryTick(nextRaw);
      setHistoryTicks(updatedHistory);
    },
    [detectAndNotifyPriceChanges, evaluateAlerts]
  );

  const refreshNow = useCallback(
    async (force = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      setIsSyncing(true);
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }

      try {
        const snapshot = await fetchLiveMarketData(force);
        if (validateSilverPrices(snapshot.silver)) {
          setSilverData(snapshot.silver);
          void saveSilverRates(snapshot.silver);
        }
        await commitSnapshot(snapshot);
        setCountdownSec(30);
      } catch (err) {
        if (!prevDisplayedRef.current) {
          setErrorMsg(
            err instanceof Error ? err.message : 'تعذر تحميل الأسعار الحقيقية، سيتم إعادة المحاولة تلقائياً.'
          );
        }
        retryTimerRef.current = window.setTimeout(() => {
          void refreshNow(true);
        }, RETRY_DELAY_MS);
      } finally {
        inFlightRef.current = false;
        setIsInitialLoading(false);
        setIsSyncing(false);
      }
    },
    [commitSnapshot]
  );

  // Independent real-source polling functions
  const syncGoldOnly = useCallback(async () => {
    const current = prevDisplayedRef.current;
    if (!current || inFlightRef.current) return;
    const gold = await fetchRealGoldRates();
    if (!gold) {
      retryTimerRef.current = window.setTimeout(() => {
        void syncGoldOnly();
      }, RETRY_DELAY_MS);
      return;
    }
    const ounceUsd = current.gold.ounceUsd;
    const saghaUsd = computeRealSaghaUsd(gold.karat24.sell, ounceUsd);
    const currencies = recalcCurrenciesWithSagha(current.currencies, saghaUsd);
    const now = Date.now();
    await commitSnapshot({
      ...current,
      gold: {
        ...current.gold,
        karat24: gold.karat24,
        karat22: gold.karat22,
        karat21: gold.karat21,
        karat18: gold.karat18,
        karat14: gold.karat14,
        goldPound: gold.goldPound,
        ounceEgpSell: Math.round(gold.karat24.sell * TROY_OUNCE_GRAMS),
        ounceEgpBuy: Math.round(gold.karat24.buy * TROY_OUNCE_GRAMS),
      },
      saghaUsd: saghaUsd || current.saghaUsd,
      currencies,
      source: gold.source,
      sourceUrl: gold.sourceUrl,
      isFallback: gold.isFallback,
      isOfflineCache: false,
      fetchedAt: now,
      goldUpdatedAt: gold.updatedAt,
      lastUpdatedFormatted: formatTime12hAr(now),
    });
  }, [commitSnapshot]);

  const syncSpotOnly = useCallback(async () => {
    const current = prevDisplayedRef.current;
    if (!current) return;
    const spot = await fetchGlobalSpotPrices();
    if (spot.xagUsd) {
      setSilverData((prev) => {
        if (!prev) return prev;
        const nextSilver: SilverRates = {
          ...prev,
          ozUsd: spot.xagUsd!,
          prevOzUsd: prev.ozUsd,
          ozEgpSell:
            current.saghaUsd > 0
              ? Number((spot.xagUsd! * current.saghaUsd).toFixed(2))
              : prev.ozEgpSell,
        };
        void saveSilverRates(nextSilver);
        return nextSilver;
      });
    }
    if (spot.xauUsd) {
      const saghaUsd = computeRealSaghaUsd(current.gold.karat24.sell, spot.xauUsd);
      const currencies = recalcCurrenciesWithSagha(current.currencies, saghaUsd);
      const now = Date.now();
      await commitSnapshot({
        ...current,
        gold: {
          ...current.gold,
          ounceUsd: spot.xauUsd,
        },
        saghaUsd: saghaUsd || current.saghaUsd,
        currencies,
        isOfflineCache: false,
        fetchedAt: now,
        spotUpdatedAt: spot.updatedAt,
        lastUpdatedFormatted: formatTime12hAr(now),
      });
    }
  }, [commitSnapshot]);

  const syncSilverOnly = useCallback(async () => {
    const current = prevDisplayedRef.current;
    const effectiveUsd = resolveEffectiveUsdEgp(current);
    const knownOzUsd = silverRef.current?.ozUsd ?? current?.silver?.ozUsd ?? null;
    const freshSilver = await fetchLiveSilverRates(effectiveUsd, knownOzUsd);
    if (validateSilverPrices(freshSilver)) {
      setSilverData(freshSilver);
      void saveSilverRates(freshSilver);
      if (current) {
        const updated = { ...current, silver: freshSilver };
        prevDisplayedRef.current = updated;
        setMarketData(updated);
        void saveMarketSnapshot(updated);
      }
    }
  }, []);

  const syncCurrenciesOnly = useCallback(async () => {
    const current = prevDisplayedRef.current;
    if (!current) return;
    const res = await fetchRealCurrencies(current.saghaUsd);
    if (!res) return;
    const now = Date.now();
    await commitSnapshot({
      ...current,
      currencies: res.currencies,
      isOfflineCache: false,
      fetchedAt: now,
      currenciesUpdatedAt: res.updatedAt,
      lastUpdatedFormatted: formatTime12hAr(now),
    });
  }, [commitSnapshot]);

  // Initial real fetch on mount
  useEffect(() => {
    void refreshNow(true);
    return () => {
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Exact upstream polling intervals:
  // Gold: 30s | Silver: 60s | Currencies & Banks: 60s | Global Spot (XAU/XAG): 20s
  useEffect(() => {
    const goldTimer = window.setInterval(() => void syncGoldOnly(), GOLD_INTERVAL_MS);
    const silverTimer = window.setInterval(() => void syncSilverOnly(), SILVER_INTERVAL_MS);
    const currenciesTimer = window.setInterval(
      () => void syncCurrenciesOnly(),
      CURRENCIES_INTERVAL_MS
    );
    const spotTimer = window.setInterval(() => void syncSpotOnly(), SPOT_INTERVAL_MS);

    return () => {
      window.clearInterval(goldTimer);
      window.clearInterval(silverTimer);
      window.clearInterval(currenciesTimer);
      window.clearInterval(spotTimer);
    };
  }, [syncCurrenciesOnly, syncGoldOnly, syncSilverOnly, syncSpotOnly]);

  // Sync on tab return & reconnect
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshNow(true);
      }
    };
    const handleOnline = () => {
      void refreshNow(true);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [refreshNow]);

  const changeRefreshInterval = (val: RefreshIntervalSetting) => {
    setRefreshInterval(val);
    saveRefreshIntervalSetting(val);
    if (val > 0) setCountdownSec(val);
  };

  const toggleSoundOnMove = (enabled: boolean) => {
    setSoundOnMove(enabled);
    saveSoundOnMoveSetting(enabled);
  };

  const addAlert = (alert: PriceAlertRule) => {
    setAlerts((prev) => {
      const next = [alert, ...prev];
      savePriceAlerts(next);
      return next;
    });
  };

  const deleteAlert = (id: string) => {
    setAlerts((prev) => {
      const next = prev.filter((a) => a.id !== id);
      savePriceAlerts(next);
      return next;
    });
  };

  return {
    marketData,
    silverData,
    historyTicks,
    deltaMap,
    priceChangeToast,
    dismissPriceChangeToast: () => setPriceChangeToast(null),
    isInitialLoading,
    isSyncing,
    errorMsg,
    elapsedSec,
    refreshInterval,
    countdownSec,
    soundOnMove,
    alerts,
    alertBanner,
    dismissAlertBanner: () => setAlertBanner(null),
    refreshNow,
    changeRefreshInterval,
    toggleSoundOnMove,
    addAlert,
    deleteAlert,
  };
}
