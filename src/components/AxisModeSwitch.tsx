import { AXIS_MODES } from '../axis';
import type { AxisMode } from '../axis';

const AXIS_MODE_LABELS: Record<AxisMode, string> = {
  zero: 'From zero',
  fit: 'Fit data',
  log: 'Log',
};

interface AxisModeSwitchProps {
  // Names the group for screen readers, e.g. "CPU instructions axis".
  label: string;
  // `null` when the charts it controls use different modes.
  value: AxisMode | null;
  onChange: (mode: AxisMode) => void;
  // Why Log is unavailable, or undefined when it is available.
  logDisabledReason?: string;
}

export default function AxisModeSwitch({ label, value, onChange, logDisabledReason }: AxisModeSwitchProps) {
  return (
    <fieldset className="flex items-center gap-0 text-[10px] font-mono uppercase">
      <legend className="sr-only">{label}</legend>
      {AXIS_MODES.map(mode => {
        const disabled = mode === 'log' && logDisabledReason !== undefined;
        const checked = value === mode;
        return (
          <label
            key={mode}
            title={disabled ? logDisabledReason : undefined}
            className={`px-2 py-1 border border-[#00ff9d]/40 -ml-px first:ml-0 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[#00ff9d] ${
              checked ? 'bg-[#00ff9d] text-black font-bold' : 'text-[#00ff9d]'
            } ${disabled ? 'opacity-40 cursor-not-allowed' : checked ? 'cursor-pointer' : 'cursor-pointer hover:bg-[#00ff9d]/10'}`}
          >
            <input
              type="radio"
              className="sr-only"
              name={label}
              value={mode}
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(mode)}
            />
            {AXIS_MODE_LABELS[mode]}
          </label>
        );
      })}
    </fieldset>
  );
}
