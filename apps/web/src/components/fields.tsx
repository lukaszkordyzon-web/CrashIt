import { useEffect, useState } from 'react';

/** Numeric input that only commits valid numbers (on blur / Enter / arrows). */
export function NumberInput({
  label,
  value,
  onChange,
  step = 0.1,
  min,
  max,
  unit,
  digits,
  title,
}: {
  label?: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  digits?: number;
  title?: string;
}) {
  const show = (v: number) => (digits !== undefined ? v.toFixed(digits) : String(+v.toPrecision(10)));
  const [text, setText] = useState(show(value));
  useEffect(() => setText(show(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (t: string) => {
    const v = Number(t.replace(',', '.'));
    if (Number.isFinite(v)) {
      const c = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
      if (c !== value) onChange(c);
      setText(show(c));
    } else setText(show(value));
  };
  return (
    <label className="field" title={title}>
      {label && <span className="field-label">{label}</span>}
      <span className="field-input">
        <input
          type="number"
          value={text}
          step={step}
          min={min}
          max={max}
          onChange={(e) => {
            setText(e.target.value);
            // Arrow keys / spinner: commit immediately.
            if ((e.nativeEvent as InputEvent).inputType === undefined) commit(e.target.value);
          }}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
        />
        {unit && <span className="unit">{unit}</span>}
      </span>
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<[T, string]>; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'tab active' : 'tab'} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** Two-step button (no window.confirm — it is blocked in sandboxed frames): first click arms, second confirms. */
export function ConfirmButton({ label, confirmLabel, onConfirm, className, testId }: { label: string; confirmLabel: string; onConfirm: () => void; className?: string; testId?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      data-testid={testId}
      className={`${className ?? ''} ${armed ? 'danger' : ''}`}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}
