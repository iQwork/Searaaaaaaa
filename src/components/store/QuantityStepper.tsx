import { Minus, Plus } from 'lucide-react';

interface QuantityStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  step?: number;
  size?: 'sm' | 'md';
  unitLabel?: string;
  allowZero?: boolean;
}

export function QuantityStepper({
  value,
  onChange,
  min = 1,
  step = 1,
  size = 'md',
  unitLabel,
  allowZero = false,
}: QuantityStepperProps) {
  const isSm = size === 'sm';
  const decDisabled = allowZero ? value <= 0 : value <= min;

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
      className={`inline-flex items-center overflow-hidden rounded-lg border border-[#D0D5DD] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.05)] ${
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
        className={`flex h-full items-center justify-center gap-1 border-x border-[#E4E7EC] px-2.5 font-mono font-semibold tabular-nums text-[#101828] ${
          isSm ? 'min-w-[2.5rem] text-xs' : 'min-w-[3.75rem] text-sm'
        }`}
      >
        <span>{value}</span>
        {unitLabel && (
          <span className={`font-sans font-normal text-[#667085] ${isSm ? 'text-[10px]' : 'text-xs'}`}>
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
