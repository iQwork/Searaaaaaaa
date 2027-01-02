import React, { useState } from 'react';
import { MapPin, RotateCcw, Sparkles } from 'lucide-react';
import { IRAQI_GOVERNORATES, numInputValue, parseNumInput } from '../../utils/ceramic';

interface GovernorateDeliveryEditorProps {
  fees?: Record<string, number>;
  defaultFee?: number;
  currency: string;
  theme?: 'light' | 'dark';
  onChange: (nextFees: Record<string, number>) => void;
}

export function GovernorateDeliveryEditor({
  fees = {},
  defaultFee = 0,
  currency,
  theme = 'light',
  onChange,
}: GovernorateDeliveryEditorProps) {
  const dark = theme === 'dark';
  const [bulkValue, setBulkValue] = useState<string>('');

  const configuredCount = IRAQI_GOVERNORATES.filter(
    (g) => typeof fees[g] === 'number' && Number.isFinite(fees[g])
  ).length;

  const updateOne = (gov: string, raw: string) => {
    const trimmed = raw.trim();
    const next = { ...fees };
    if (trimmed === '') {
      delete next[gov];
    } else {
      next[gov] = Math.max(0, Math.round(parseNumInput(trimmed)));
    }
    onChange(next);
  };

  const applyAll = (amount: number) => {
    const clean = Math.max(0, Math.round(amount));
    const next: Record<string, number> = {};
    for (const g of IRAQI_GOVERNORATES) {
      next[g] = clean;
    }
    onChange(next);
  };

  const clearAll = () => {
    onChange({});
    setBulkValue('');
  };

  return (
    <div
      className={`space-y-4 rounded-xl border p-4 ${
        dark ? 'border-[#2E2C28] bg-[#141311] text-[#F7F6F3]' : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#171717]'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-bold">
            <MapPin className={dark ? 'h-4 w-4 text-[#D8CBB8]' : 'h-4 w-4 text-[#18181B]'} />
            أسعار التوصيل حسب المحافظة (18 محافظة عراقية)
          </p>
          <p className={`mt-0.5 text-[11px] ${dark ? 'text-[#A39E93]' : 'text-[#667085]'}`}>
            عند اختيار العميل أي محافظة في نموذج الطلب يظهر له سعر التوصيل المحدد هنا تلقائياً. اترك الحقل فارغاً لاستخدام السعر الافتراضي ({defaultFee.toLocaleString('en-US')} {currency})، أو اكتب <span className="font-mono font-bold">0</span> للتوصيل المجاني.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 font-mono text-[10px] font-bold ${
            dark ? 'bg-[#2A2824] text-[#D8CBB8]' : 'bg-white text-zinc-700 border border-zinc-200'
          }`}
        >
          {configuredCount} / {IRAQI_GOVERNORATES.length} محدد
        </span>
      </div>

      {/* Quick bulk helpers */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="number"
          min={0}
          value={bulkValue}
          onChange={(e) => setBulkValue(e.target.value)}
          placeholder={`سعر موحد (${currency})`}
          dir="ltr"
          className={`h-9 w-40 rounded-lg border px-3 font-mono text-xs ${
            dark
              ? 'border-[#3E3B35] bg-[#1C1A17] text-white placeholder-[#7C776D]'
              : 'border-[#D0D5DD] bg-white text-[#101828]'
          }`}
        />
        <button
          type="button"
          onClick={() => applyAll(parseNumInput(bulkValue || String(defaultFee || 0)))}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold transition ${
            dark ? 'bg-[#D8CBB8] text-[#171717] hover:bg-white' : 'bg-[#18181B] text-white hover:bg-[#27272A]'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          تطبيق على جميع المحافظات
        </button>
        <button
          type="button"
          onClick={clearAll}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[11px] font-medium transition ${
            dark
              ? 'border-[#3E3B35] text-[#C4BFB5] hover:bg-[#22201C]'
              : 'border-[#D0D5DD] bg-white text-[#344054] hover:bg-zinc-100'
          }`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          إرجاع للافتراضي
        </button>
      </div>

      {/* 18 Governorate Fee Inputs */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {IRAQI_GOVERNORATES.map((gov) => {
          const val = fees[gov];
          const hasCustom = typeof val === 'number' && Number.isFinite(val);
          return (
            <div
              key={gov}
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                hasCustom
                  ? dark
                    ? 'border-[#C8A97E]/70 bg-[#1C1A17]'
                    : 'border-[#18181B]/30 bg-white shadow-xs'
                  : dark
                  ? 'border-[#2E2C28] bg-[#1C1A17]/60'
                  : 'border-[#E4E4E7] bg-white/70'
              }`}
            >
              <span className="truncate text-xs font-semibold">{gov}</span>
              <input
                type="number"
                min={0}
                dir="ltr"
                placeholder={defaultFee > 0 ? String(defaultFee) : '0'}
                value={hasCustom ? numInputValue(val) : ''}
                onChange={(e) => updateOne(gov, e.target.value)}
                className={`h-8 w-24 rounded-md border px-2 text-center font-mono text-xs ${
                  dark
                    ? 'border-[#3E3B35] bg-[#141311] text-white placeholder-[#6A655D] focus:border-[#D8CBB8]'
                    : 'border-[#D0D5DD] bg-[#FAFAFA] text-[#101828] focus:border-[#18181B] focus:bg-white'
                } focus:outline-none`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
