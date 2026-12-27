import React from 'react';
import {
  Calculator,
  ChevronLeft,
  RefreshCw,
  Scale,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { validateSilverPrices } from '../services/silverService.ts';
import type { MarketDataSnapshot, SilverRates } from '../types/market.ts';
import { formatCurrencyValue } from '../utils/formatters.ts';
import { triggerHaptic } from '../utils/haptics.ts';
import { EdahabLogo } from './EdahabLogo.tsx';

interface SilverViewProps {
  data: MarketDataSnapshot;
  silverData?: SilverRates | null;
  onRefresh: () => void;
  isSyncing: boolean;
  onOpenAnalytics: () => void;
  onOpenChart: () => void;
  onOpenCalculator: (mode: 'workmanship' | 'zakat' | 'purity') => void;
}

function formatSilverGram(value: number): string {
  if (Number.isInteger(value)) return formatCurrencyValue(value, 0);
  const rounded1 = Number(value.toFixed(1));
  return formatCurrencyValue(value, Math.abs(rounded1 - value) > 0.001 ? 2 : 1);
}

export const SilverView: React.FC<SilverViewProps> = ({
  data,
  silverData,
  onRefresh,
  isSyncing,
  onOpenAnalytics,
  onOpenChart,
  onOpenCalculator,
}) => {
  const candidate = silverData ?? data.silver;
  const silver = validateSilverPrices(candidate) ? candidate : null;

  const officialUsd = data.currencies.find((c) => c.code === 'USD')?.officialSell ?? 0;

  if (!silver) {
    return (
      <section className="rounded-xl border border-[#2E2E2E] bg-[#1E1E1E] p-6 text-center space-y-3">
        <p className="text-sm font-bold text-[#DFC798]">
          تعذر استلام أسعار الفضة الحقيقية حالياً
        </p>
        <p className="text-xs text-[#9E9E9E]">
          اضغط للتحديث الفوري لجلب السعر المباشر من سوق الفضة.
        </p>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isSyncing}
          className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#DFC798] px-4 py-2 text-xs font-extrabold text-[#1A1A1A]"
        >
          <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
          <span>تحديث أسعار الفضة</span>
        </button>
      </section>
    );
  }

  const silverPound = silver.silverPound ?? Number((silver.gram925.sell * 8).toFixed(2));

  return (
    <div className="space-y-2.5 sm:space-y-3">
      {/* Row 1 (2 Equal Side-by-Side Cards: عيار 999 Right | عيار 925 Left) */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        {/* Right Card: عيار 999 */}
        <article className="rounded-xl border border-[#2E2E2E] bg-[#1E1E1E] p-3.5 sm:p-4 space-y-2.5">
          <h2 className="text-base sm:text-lg font-extrabold text-[#DFC798]">عيار 999</h2>

          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span className="text-[#BDBDBD]">بيع</span>
            <span className="font-mono-num text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
              {formatSilverGram(silver.gram999.sell)}{' '}
              <span className="text-[11px] sm:text-xs font-semibold text-[#BDBDBD]">جنيه</span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span className="text-[#BDBDBD]">شراء</span>
            <span className="font-mono-num text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
              {formatSilverGram(silver.gram999.buy)}{' '}
              <span className="text-[11px] sm:text-xs font-semibold text-[#BDBDBD]">جنيه</span>
            </span>
          </div>
        </article>

        {/* Left Card: عيار 925 */}
        <article className="rounded-xl border border-[#2E2E2E] bg-[#1E1E1E] p-3.5 sm:p-4 space-y-2.5">
          <h2 className="text-base sm:text-lg font-extrabold text-[#DFC798]">عيار 925</h2>

          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span className="text-[#BDBDBD]">بيع</span>
            <span className="font-mono-num text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
              {formatSilverGram(silver.gram925.sell)}{' '}
              <span className="text-[11px] sm:text-xs font-semibold text-[#BDBDBD]">جنيه</span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span className="text-[#BDBDBD]">شراء</span>
            <span className="font-mono-num text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
              {formatSilverGram(silver.gram925.buy)}{' '}
              <span className="text-[11px] sm:text-xs font-semibold text-[#BDBDBD]">جنيه</span>
            </span>
          </div>
        </article>
      </div>

      {/* Row 2: Full-Width Silver Pound Summary Bar */}
      <div className="rounded-xl border border-[#2E2E2E] bg-[#1E1E1E] px-4 py-3 flex items-center justify-between gap-2">
        <span className="text-sm sm:text-base font-extrabold text-[#DFC798]">
          سعر الجنيه الفضة
        </span>
        <span className="font-mono-num text-base sm:text-lg font-extrabold text-white whitespace-nowrap">
          {formatCurrencyValue(silverPound, Number.isInteger(silverPound) ? 0 : 2)}{' '}
          <span className="text-xs sm:text-sm font-semibold text-[#BDBDBD]">جنيه</span>
        </span>
      </div>

      {/* Row 3: 2 Equal Split Cards (الدولار Right | أونصة الفضة Left) */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <div className="rounded-xl border border-[#2E2E2E] bg-[#1E1E1E] px-3 sm:px-4 py-3 flex items-center justify-between gap-1.5">
          <span className="text-xs sm:text-sm font-extrabold text-[#DFC798]">الدولار</span>
          <span className="font-mono-num text-sm sm:text-base font-extrabold text-white whitespace-nowrap">
            {officialUsd > 0 ? formatCurrencyValue(officialUsd, 2) : '—'}{' '}
            <span className="text-[11px] font-semibold text-[#BDBDBD]">جنيه</span>
          </span>
        </div>

        <div className="rounded-xl border border-[#2E2E2E] bg-[#1E1E1E] px-3 sm:px-4 py-3 flex items-center justify-between gap-1.5">
          <span className="text-xs sm:text-sm font-extrabold text-[#DFC798]">أونصة الفضة</span>
          <span className="font-mono-num text-sm sm:text-base font-extrabold text-white whitespace-nowrap">
            {silver.ozUsd > 0
              ? formatCurrencyValue(silver.ozUsd, Number.isInteger(silver.ozUsd) ? 0 : 2)
              : '—'}{' '}
            <span className="text-[11px] font-semibold text-[#BDBDBD]">دولار</span>
          </span>
        </div>
      </div>

      {/* Exclusive Analytics Banner Button */}
      <button
        type="button"
        onClick={() => {
          triggerHaptic(15);
          onOpenAnalytics();
        }}
        className="w-full min-h-[54px] rounded-xl border border-[#DFC798] bg-[#1E1E1E] hover:bg-[#24221D] px-4 py-2.5 flex items-center justify-between gap-3 transition"
      >
        <div className="flex items-center gap-2.5">
          <EdahabLogo size={32} variant="dark" />
          <span className="text-sm sm:text-base font-extrabold text-white">
            تحليلات ومميزات حصرية
          </span>
        </div>
        <ChevronLeft className="h-5 w-5 text-[#DFC798] shrink-0" />
      </button>

      {/* Quick Tools Circular Icon Row (4 Golden Ring Buttons) */}
      <section
        aria-label="أدوات سريعة"
        className="pt-2 pb-1 grid grid-cols-4 gap-2 sm:gap-4"
      >
        {[
          {
            label: 'المؤشرات',
            Icon: TrendingUp,
            onClick: onOpenChart,
          },
          {
            label: 'الحاسبة',
            Icon: Calculator,
            onClick: () => onOpenCalculator('workmanship'),
          },
          {
            label: 'حاسبة الزكاة',
            Icon: ShieldCheck,
            onClick: () => onOpenCalculator('zakat'),
          },
          {
            label: 'محول العيارات',
            Icon: Scale,
            onClick: () => onOpenCalculator('purity'),
          },
        ].map(({ label, Icon, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              triggerHaptic(15);
              onClick();
            }}
            className="flex flex-col items-center gap-2 group"
          >
            <span className="h-14 w-14 sm:h-16 sm:w-16 rounded-full bg-[#1E1E1E] border-2 border-[#C8A96A] ring-1 ring-[#DFC798]/35 ring-offset-2 ring-offset-[#0E0E0E] flex items-center justify-center text-[#DFC798] group-hover:scale-105 group-active:scale-95 transition-transform">
              <Icon className="h-6 w-6" strokeWidth={1.9} />
            </span>
            <span className="text-[10px] sm:text-xs font-bold text-[#E5E5E5] leading-tight text-center break-words">
              {label}
            </span>
          </button>
        ))}
      </section>
    </div>
  );
};
