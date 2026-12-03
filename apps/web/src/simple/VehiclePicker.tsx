import { BODY_LABEL, findModel, modelLabel, searchVehicles, toVehicleParams, type VehicleModel } from '@crashit/vehicle-db';
import { useMemo, useState } from 'react';
import { CarTop } from '../ui-2d/CarTop';

/** Small, self-contained top-view thumbnail of a catalogue model. */
export function CarThumb({ model, color, w = 120, h = 56, crush = null }: { model: VehicleModel; color: string; w?: number; h?: number; crush?: Parameters<typeof CarTop>[0]['crush'] }) {
  const v = useMemo(() => toVehicleParams(model), [model]);
  const k = Math.min((w - 8) / v.length, (h - 8) / v.width);
  const cx = (v.lf + v.frontOverhang - (v.length - v.lf - v.frontOverhang)) / 2;
  return (
    <svg width={w} height={h} className="thumb">
      <CarTop v={v} pose={{ x: 0, y: 0, psi: 0 }} color={color} crush={crush} sx={(x) => w / 2 + (x - cx) * k} sy={(y) => h / 2 - y * k} k={k} />
    </svg>
  );
}

export function VehiclePicker({ value, color, onPick }: { value: string | null; color: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(!value);
  const list = useMemo(() => searchVehicles(q, 60), [q]);
  const current = value ? findModel(value) : undefined;

  if (current && !open)
    return (
      <div className="picked">
        <CarThumb model={current} color={color} />
        <div className="grow">
          <div className="picked-name">{modelLabel(current)}</div>
          <div className="muted small">
            {BODY_LABEL[current.body]} · {current.length.toFixed(2)} × {current.width.toFixed(2)} m · {current.mass} kg
          </div>
        </div>
        <button onClick={() => setOpen(true)}>Zmień</button>
      </div>
    );

  return (
    <div className="picker">
      <input autoFocus placeholder="Szukaj: marka, model, np. „octavia”, „golf 7”, „SUV”…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="szukaj modelu" />
      <div className="picker-list">
        {list.map((m) => (
          <button
            key={m.id}
            className={`picker-item ${m.id === value ? 'sel' : ''}`}
            onClick={() => {
              onPick(m.id);
              setOpen(false);
              setQ('');
            }}
            data-testid={`model-${m.id}`}
          >
            <CarThumb model={m} color={color} w={84} h={40} />
            <span className="grow">
              <b>
                {m.make} {m.model}
              </b>{' '}
              <span className="muted">
                {m.gen} ({m.years})
              </span>
              <br />
              <span className="muted small">
                {BODY_LABEL[m.body]} · {m.length.toFixed(2)} m · {m.mass} kg
              </span>
            </span>
          </button>
        ))}
        {list.length === 0 && <div className="muted pad">Brak wyników — spróbuj wybrać klasę ogólną, np. „samochód kompaktowy”.</div>}
      </div>
      {current && (
        <button className="link" onClick={() => setOpen(false)}>
          Anuluj
        </button>
      )}
    </div>
  );
}
