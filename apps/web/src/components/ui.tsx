import { type ReactNode, useEffect, useRef, useState } from 'react';
import { VEH_COLORS } from '../colors';
import { useUi } from '../store-extra';
import { Icon } from './icons';

export function Chips<T extends string | number>({ value, options, onChange, testId }: { value: T; options: Array<[T, string, string?]>; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="chips" data-testid={testId}>
      {options.map(([v, label, title]) => (
        <button key={String(v)} className={`chip ${v === value ? 'on' : ''}`} aria-pressed={v === value} onClick={() => onChange(v)} title={title}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Collapsed group of further settings; `note` sums up what is inside. `reveal` opens it (e.g. an item was selected on the map). */
export function Fold({ title, note, reveal = false, testId, children }: { title: string; note?: string; reveal?: boolean; testId?: string; children: ReactNode }) {
  const [open, setOpen] = useState(reveal);
  useEffect(() => {
    if (reveal) setOpen(true);
  }, [reveal]);
  return (
    <details className="fold" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary data-testid={testId}>
        <span className="fold-title">{title}</span>
        {note && <span className="fold-note">{note}</span>}
      </summary>
      {open && <div className="fold-body">{children}</div>}
    </details>
  );
}

/** Switch between the two vehicles (shared by the panel and the drawing tools). */
export function CarTabs({ names, done, testId }: { names?: [string, string]; done?: [boolean, boolean]; testId: string }) {
  const { car, setCar } = useUi();
  return (
    <div className="car-tabs" role="tablist">
      {([0, 1] as const).map((i) => (
        <button key={i} role="tab" aria-selected={car === i} className={car === i ? 'on' : ''} onClick={() => setCar(i)} data-testid={`${testId}${i}`}>
          <i className="sw" style={{ background: VEH_COLORS[i] }} />
          <b>P{i + 1}</b>
          {names && <span className="car-name">{names[i]}</span>}
          {done?.[i] && <Icon name="check" size={16} />}
        </button>
      ))}
    </div>
  );
}

/** Button with a panel that closes on an outside click or Esc. */
export function Popover({ button, label, className = '', testId, children }: { button: ReactNode; label: string; className?: string; testId?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', out, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <div className={`popover ${className}`} ref={ref}>
      <button className="icon-btn" title={label} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)} data-testid={testId}>
        {button}
      </button>
      {open && <div className="pop">{children(() => setOpen(false))}</div>}
    </div>
  );
}
