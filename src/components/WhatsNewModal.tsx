import React, { useEffect, useState } from 'react';
import { CheckCircle2, Sparkles } from 'lucide-react';
import { APP_UPDATES, SEEN_VERSION_STORAGE_KEY } from '../config/updates.ts';
import { triggerHaptic } from '../utils/haptics.ts';

export const WhatsNewModal: React.FC = () => {
  const latest = APP_UPDATES[0];
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!latest) return;
    try {
      const seenVersion = localStorage.getItem(SEEN_VERSION_STORAGE_KEY);
      if (seenVersion !== latest.version) {
        setIsOpen(true);
      }
    } catch {
      setIsOpen(true);
    }
  }, [latest]);

  if (!isOpen || !latest) return null;

  const handleDismiss = () => {
    triggerHaptic(15);
    try {
      localStorage.setItem(SEEN_VERSION_STORAGE_KEY, latest.version);
    } catch {
      // Ignore storage errors
    }
    setIsOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ما الجديد في هذا التحديث"
      onClick={handleDismiss}
    >
      <div
        dir="rtl"
        className="w-full max-w-md max-h-[88vh] flex flex-col rounded-2xl border border-[#DFC798] bg-[#1E1E1E] shadow-[0_0_45px_rgba(223,199,152,0.25)] text-[#E5E5E5] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[#2E2E2E] text-center shrink-0">
          <div className="mx-auto mb-2.5 h-12 w-12 rounded-2xl bg-[#DFC798]/15 border border-[#DFC798]/40 flex items-center justify-center text-[#DFC798]">
            <Sparkles className="h-6 w-6" />
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold text-[#DFC798]">ما الجديد؟ 🎉</h2>
          <p className="mt-1 text-xs font-mono-num text-[#9E9E9E]">
            الإصدار {latest.version} · {latest.date}
          </p>
        </div>

        {/* Scrollable Updates List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-2.5">
          {latest.items.map((item, idx) => (
            <div
              key={`${latest.version}-${idx}`}
              className="flex items-start gap-2.5 rounded-xl border border-[#2E2E2E] bg-[#141414] p-3.5"
            >
              <CheckCircle2 className="h-5 w-5 text-[#DFC798] shrink-0 mt-0.5" />
              <p className="text-sm font-semibold leading-relaxed text-[#E5E5E5]">{item}</p>
            </div>
          ))}
        </div>

        {/* Fixed CTA Footer so button never clips on small phones */}
        <div className="p-4 sm:p-5 pt-3 border-t border-[#2E2E2E] shrink-0">
          <button
            type="button"
            onClick={handleDismiss}
            className="w-full min-h-[46px] rounded-xl bg-[#DFC798] hover:bg-[#C8A96A] text-[#1A1A1A] text-sm font-extrabold transition active:scale-[0.99]"
          >
            فهمت، شكراً
          </button>
        </div>
      </div>
    </div>
  );
};
