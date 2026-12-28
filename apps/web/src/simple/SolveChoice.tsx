import { Chips, Fold } from '../components/ui';
import { useStill } from '../store';
import { onRails, PATH_WIDTH, type PathWidth, ACCURACY, type Accuracy, caseMu, HEADING_CERTAINTY, type HeadingCertainty, solveItem, type SolveItem, type SolveKey, solveSummary, SPEED_RANGE, vehicleName } from './case';

const MODES: Array<[SolveItem['mode'], string]> = [
  ['search', 'Szukaj'],
  ['known', 'Znam'],
];
const SPEED_MODES: Array<[SolveItem['mode'], string]> = [
  ['search', 'Szukaj'],
  ['range', 'W zakresie'],
  ['known', 'Znam'],
];

/** How far beside its line the car may have been. */
export function PathWidthChips({ i }: { i: 0 | 1 }) {
  const { caseData, updateCase } = useStill();
  return (
    <Chips<PathWidth>
      testId={`path-width${i}`}
      value={caseData.vehicles[i].pathWidth ?? 'lane'}
      onChange={(w) => updateCase((c) => void (c.vehicles[i].pathWidth = w))}
      options={(Object.keys(PATH_WIDTH) as PathWidth[]).map((w) => [w, PATH_WIDTH[w].label])}
    />
  );
}

/** Which quantities the solver may change, and which the user knows. */
export function SolveChoice() {
  const { caseData, updateCase } = useStill();
  const set = (k: SolveKey, o: Partial<SolveItem>) => updateCase((c) => void (c.solve = { ...c.solve, [k]: { ...solveItem(c, k), ...o } }));
  const row = (k: SolveKey, title: string, body: React.ReactNode, known: React.ReactNode) => {
    const it = solveItem(caseData, k);
    return (
      <div className="solve-row" key={k} data-testid={`solve-${k}`}>
        <div className="solve-head">
          <b>{title}</b>
          <Chips<SolveItem['mode']> value={it.mode} onChange={(mode) => set(k, { mode })} options={k === 'v1' || k === 'v2' ? SPEED_MODES : MODES} />
        </div>
        {it.mode === 'known' ? known : body}
      </div>
    );
  };
  const kmh = (k: 'v1' | 'v2', f: 'value' | 'lo' | 'hi', label: string) => (
    <label className="row small">
      {label}
      <input type="number" min={0} max={250} step={5} value={solveItem(caseData, k)[f]} onChange={(e) => set(k, { [f]: Math.max(0, Math.min(250, Number(e.target.value))) })} aria-label={`${label} ${k}`} />
      km/h
    </label>
  );
  const mu = caseMu(caseData);
  const rails = onRails(caseData);
  return (
    <Fold title="Co ma obliczyć program?" note={solveSummary(caseData)} testId="fold-solve">
      <p className="muted small">
        Punktem odniesienia są ślady: gdzie auta stanęły, jak są uszkodzone, ślady kół. Program zmienia to, co ma ustawione „Szukaj”, aż symulacja skończy się tak samo. „Znam” zostawia Twoją wartość bez zmian: wynik jest wtedy węższy, ale błędna wartość
        zafałszuje resztę.
      </p>
      {([0, 1] as const).map((i) => {
        const k = i === 0 ? 'v1' : 'v2';
        const v = caseData.vehicles[i];
        if (v.stationary)
          return (
            <div className="solve-row" key={k}>
              <b>Prędkość P{i + 1}</b> <span className="muted small">stał</span>
            </div>
          );
        return row(
          k,
          `Prędkość P${i + 1} (${vehicleName(v, i)})`,
          solveItem(caseData, k).mode === 'range' ? (
            <div className="row">
              {kmh(k, 'lo', 'od')}
              {kmh(k, 'hi', 'do')}
            </div>
          ) : (
            <span className="muted small">
              od {SPEED_RANGE[0]} do {SPEED_RANGE[1]} km/h
            </span>
          ),
          kmh(k, 'value', 'w chwili zderzenia'),
        );
      })}
      {([0, 1] as const).map((i) => {
        if (caseData.vehicles[i].stationary) return null;
        if (rails) return row(i === 0 ? 'psi1' : 'psi2', `Tor jazdy P${i + 1}`, <PathWidthChips i={i} />, <span className="muted small">dokładnie po narysowanej linii</span>);
        return row(
          i === 0 ? 'psi1' : 'psi2',
          `Kierunek jazdy P${i + 1}`,
          <Chips<HeadingCertainty>
            value={caseData.vehicles[i].headingCertainty}
            onChange={(h) => updateCase((c) => void (c.vehicles[i].headingCertainty = h))}
            options={(Object.keys(HEADING_CERTAINTY) as HeadingCertainty[]).map((h) => [h, HEADING_CERTAINTY[h].label, `odchyłka ok. ±${HEADING_CERTAINTY[h].sigmaDeg}°`])}
          />,
          <span className="muted small">dokładnie według strzałki na mapie</span>,
        );
      })}
      {!rails && row(
        'impact',
        'Miejsce zderzenia',
        <Chips<number>
          value={caseData.impactRadius}
          onChange={(r) => updateCase((c) => void (c.impactRadius = r))}
          options={[
            [1, 'dokładnie (±1 m)'],
            [3, 'mniej więcej (±3 m)'],
            [6, 'tylko rejon (±6 m)'],
          ]}
        />,
        <span className="muted small">dokładnie w zaznaczonym punkcie</span>,
      )}
      {row(
        'mu',
        'Przyczepność jezdni',
        <span className="muted small">
          w pobliżu {mu.mu.toFixed(2)} ({mu.measured ? 'zmierzona' : 'typowa dla nawierzchni'}, ±{mu.sigma.toFixed(2)})
        </span>,
        <span className="muted small">
          stała {mu.mu.toFixed(2)}; zmierzoną wartość wpiszesz przy pytaniu o pogodę i jezdnię
        </span>,
      )}
      {row(
        'contact',
        'Szczegóły zderzenia',
        <span className="muted small">odbicie, tarcie karoserii i kąt styku</span>,
        <span className="muted small">typowe wartości: odbicie 0,10, tarcie 0,50</span>,
      )}
      <div className="solve-row">
        <b>Skąd są położenia wraków?</b>
        <Chips<Accuracy>
          testId="accuracy"
          value={caseData.accuracy ?? 'plan'}
          onChange={(a) => updateCase((c) => void (c.accuracy = a))}
          options={(Object.keys(ACCURACY) as Accuracy[]).map((a) => [a, ACCURACY[a].label, ACCURACY[a].hint])}
        />
        <span className="muted small">{ACCURACY[caseData.accuracy ?? 'plan'].hint}</span>
      </div>
    </Fold>
  );
}
