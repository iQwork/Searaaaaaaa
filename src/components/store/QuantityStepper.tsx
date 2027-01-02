import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

interface QuantityStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  step?: number;
  size?: 'sm' | 'md';
  unitLabel?: string;
  allowZero?: boolean;
  allowDecimal?: boolean;
}

export function QuantityStepper({
  value,
  onChange,
  min = 1,
  step = 1,
  size = 'md',
  unitLabel,
  allowZero = false,
  allowDecimal = false,
}: QuantityStepperProps) {
  const isSm = size === 'sm';
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const decDisabled = allowZero ? value <= 0 : value <= min;

  const commitValue = (raw: string) => {
    const normalized = raw.replace(/[,،]/g, '.').replace(/[^0-9.]/g, '');
    const parsed = parseFloat(normalized);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      const fallback = allowZero ? 0 : min;
      onChange(fallback);
      setDraft(String(fallback));
      return;
    }
    const next = allowDecimal
      ? Math.max(allowZero ? 0 : min, Number(parsed.toFixed(2)))
      : Math.max(allowZero ? 0 : min, Math.round(parsed));
    onChange(next);
    setDraft(String(next));
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[,،]/g, '.');
    const clean = allowDecimal
      ? raw.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
      : raw.replace(/[^0-9]/g, '');
    setDraft(clean);
    const parsed = parseFloat(clean);
    if (Number.isFinite(parsed) && parsed > 0 && !clean.endsWith('.')) {
      onChange(allowDecimal ? Number(parsed.toFixed(2)) : Math.round(parsed));
    }
  };

  const handleDecrease = () => {
    const next = Number((value - step).toFixed(2));
    if (allowZero && next <= 0) {
      onChange(0);
      return;
    }
    onChange(Math.max(min, next));
  };

  const handleIncrease = () => {
    const next = Number((value + step).toFixed(2));
    onChange(next);
  };

  return (
    <div
      className={`inline-flex items-center overflow-hidden rounded-lg border border-[#D0D5DD] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] transition focus-within:border-[#465FFF] focus-within:ring-2 focus-within:ring-[#ECF3FF] ${
        isSm ? 'h-8' : 'h-10'
      }`}
    >
      <button
        type="button"
        onClick={handleDecrease}
        disabled={decDisabled}
        aria-label="إنقاص الكمية"
        className={`flex h-full items-center justify-center text-[#344054] transition hover:bg-[#F9FAFB] disabled:cursor-not-allowed disabled:opacity-40 ${
          isSm ? 'w-8' : 'w-10'
        }`}
      >
        <Minus className={isSm ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      </button>

      <div
        className={`flex h-full items-center justify-center gap-1 border-x border-[#E4E7EC] px-2 font-mono font-semibold tabular-nums text-[#101828] ${
          isSm ? 'min-w-[3.5rem] text-xs' : 'min-w-[5.25rem] text-sm'
        }`}
      >
        <input
          type="text"
          dir="ltr"
          inputMode={allowDecimal ? 'decimal' : 'numeric'}
          value={draft}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            commitValue(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          onChange={handleInputChange}
          aria-label={unitLabel ? `الكمية (${unitLabel})` : 'الكمية'}
          className={`bg-transparent text-center font-mono font-semibold tabular-nums text-[#101828] focus:outline-none ${
            isSm ? 'w-10 text-xs' : 'w-14 text-sm'
          }`}
        />
        {unitLabel && (
          <span className={`shrink-0 font-sans font-normal text-[#667085] ${isSm ? 'text-[10px]' : 'text-xs'}`}>
            {unitLabel}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={handleIncrease}
        aria-label="زيادة الكمية"
        className={`flex h-full items-center justify-center text-[#344054] transition hover:bg-[#F9FAFB] ${
          isSm ? 'w-8' : 'w-10'
        }`}
      >
        <Plus className={isSm ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
      </button>
    </div>
  );
}
