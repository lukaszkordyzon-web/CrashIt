import { type ReactNode, useEffect, useRef, useState } from 'react';
import { VEH_COLORS } from '../colors';
import { Icon } from '../components/icons';
import { Chips } from '../components/ui';
import { clearTools } from '../map/ToolDock';
import { useApp, useStill } from '../store';
import { useUi } from '../store-extra';
import { BRAKING, type Ask, FACE_LABEL, LIGHT, SEVERITY, type SimpleCase, SKY, SURFACES, vehicleName } from './case';
import { freeSummary } from './freerun';
import { chooseMode, missingIn, startFreeRun } from './mode';
import { areaOf } from './place';
import { CarQuestion, Conditions, DamageQuestion, headingWord, MoreQuestion, NeedCar, PathHint, PlaceQuestion, ResultQuestion, RoadsQuestion } from './Questions';
import { loadPlace } from './RealPlace';
import { polyLen } from './roads';
import { answered, ASKS, carOfAsk, go, nextAsk, useAsk } from './story';

const kmh = (v: number) => `${Math.round(v * 3.6)} km/h`;

/* --------------------------------- the story --------------------------------- */

/** A phrase of the story: what is known, or a blank to fill in. */
function Word({ ask, blank, children, car }: { ask: Ask; blank: string; children?: ReactNode; car?: 0 | 1 }) {
  const cur = useAsk();
  const ref = useRef<HTMLButtonElement>(null);
  // the phrase being filled in stays in sight
  useEffect(() => {
    const [b, box] = [ref.current, ref.current?.closest('.brief')];
    if (cur !== ask || !b || !box) return;
    const [r, q] = [b.getBoundingClientRect(), box.getBoundingClientRect()];
    if (r.bottom > q.bottom - 12) box.scrollTop += r.bottom - q.bottom + 16;
    else if (r.top < q.top + 12) box.scrollTop -= q.top - r.top + 16;
  }, [cur, ask]);
  return (
    <button ref={ref} className={`word ${children ? '' : 'blank'} ${cur === ask ? 'on' : ''}`} aria-current={cur === ask ? 'step' : undefined} onClick={() => go(ask)} data-testid={`ask-${ask}`}>
      {car !== undefined && <i className="tag-car" style={{ background: VEH_COLORS[car] }}>P{car + 1}</i>}
      {children || blank}
    </button>
  );
}

const damageText = (c: SimpleCase, i: number) => {
  const d = c.vehicles[i].damage;
  if (!d?.zones.length) return null;
  const faces = [d.face, ...(Object.keys(d.other ?? {}) as Array<keyof typeof FACE_LABEL | 'roof'>)].map((f) => (f === 'roof' ? 'dach' : FACE_LABEL[f]));
  return (
    <>
      {faces.join(', ')}
      <small>{SEVERITY[d.severity].label}</small>
    </>
  );
};

/** Further facts in a few words. */
function moreText(c: SimpleCase): string {
  const out: string[] = [];
  const how = c.vehicles.map((v) => (v.stationary ? 'none' : v.braking));
  if (how[0] === how[1] && how[0] !== 'none') out.push(how[0] === 'abs' ? 'oba auta hamowały' : 'oba auta hamowały z blokadą kół');
  else how.forEach((b, i) => b !== 'none' && out.push(`P${i + 1} ${BRAKING[b]}`));
  c.vehicles.forEach((v, i) => {
    if (v.skids?.length || v.skidBefore > 0) out.push(`ślady P${i + 1}`);
    if (v.restAttitude && v.restAttitude !== 'wheels') out.push(`P${i + 1} się przewróciło`);
  });
  if (c.contacts?.length) out.push('uderzone obiekty');
  return out.join(', ');
}

function Story() {
  const { caseData: c, caseValues, solver, freeRun } = useStill();
  const { simMode: mode, seen } = useUi();
  const free = mode === 'free';
  const cur = useAsk();
  const known = (a: Ask) => answered(a, c, seen);
  const n = c.roads?.length ?? 0;
  const w = c.weather;
  const all = ASKS[mode].filter((a) => a !== 'result' && a !== 'more');
  const done = all.filter(known).length;
  const solved = !free && caseValues && !solver.running;
  // the same numbers as on the result cards: the median with the likely range, before that the best fit
  const speed = (k: 'v1' | 'v2') => {
    const m = solver.stale ? undefined : solver.posterior?.marginals.find((x) => x.key === k);
    return `P${k[1]} ${m ? `${Math.round(m.q50 * 3.6)} km/h (${Math.round(m.q05 * 3.6)}–${Math.round(m.q95 * 3.6)})` : kmh(caseValues![k])}`;
  };
  /** One line of the comparison of the two vehicles. */
  const both = (label: string, cell: (i: 0 | 1) => ReactNode) => (
    <div className="brief-row">
      <span className="brief-label">{label}</span>
      {cell(0)}
      {cell(1)}
    </div>
  );
  const more = moreText(c);
  return (
    <section className="brief" data-testid="story" aria-label="opis zdarzenia">
      <div className="brief-top">
        <Word ask="goal" blank="">
          {free ? 'Co by się stało, gdyby…?' : 'Jak szybko jechały?'}
        </Word>
        <span className="brief-count" role="progressbar" aria-valuemin={0} aria-valuemax={all.length} aria-valuenow={done}>
          {done < all.length ? `${done} z ${all.length}` : 'opis gotowy'}
          <span className="story-bar">
            <i style={{ width: `${(100 * done) / all.length}%` }} />
          </span>
        </span>
      </div>
      <div className="brief-row wide">
        <span className="brief-label">Miejsce</span>
        <Word ask="place" blank="gdzie to było?">
          {known('place') && (c.site.label || 'wskazane na mapie')}
        </Word>
      </div>
      <div className="brief-row">
        <span className="brief-label">Droga</span>
        <Word ask="roads" blank="jakie ulice?">
          {(n > 0 || known('roads')) && (n ? 'plan gotowy' : 'bez planu')}
        </Word>
        <Word ask="weather" blank="jaka jezdnia?">
          {known('weather') && `${SURFACES[c.surface].label}${w && w.sky !== 'clear' ? `, ${SKY[w.sky].label}` : ''}${w && w.light !== 'day' ? `, ${LIGHT[w.light]}` : ''}`}
        </Word>
      </div>
      {!free && (
        <div className="brief-row wide">
          <span className="brief-label">Zderzenie</span>
          <Word ask="impact" blank="w którym punkcie?">
            {c.impact && 'zaznaczone na mapie'}
          </Word>
        </div>
      )}
      <div className="brief-cars">
        {both('Auto', (i) => (
          <Word ask={`car${i}`} blank="jaki model?" car={i}>
            {c.vehicles[i].modelId && vehicleName(c.vehicles[i], i)}
          </Word>
        ))}
        {free
          ? both('Tor', (i) => (
              <Word ask={`path${i}`} blank="którędy?">
                {known(`path${i}`) && `${polyLen(c.vehicles[i].path!).toFixed(0)} m`}
              </Word>
            ))
          : (
              <>
                {both('Jechało', (i) => (
                  <Word ask={`from${i}`} blank="w którą stronę?">
                    {c.vehicles[i].stationary ? c.vehicles[i].heading !== null && 'stało' : c.vehicles[i].heading !== null && headingWord(c.vehicles[i].heading!)}
                  </Word>
                ))}
                {both('Stanęło', (i) => {
                  const r = c.vehicles[i].rest;
                  return (
                    <Word ask={`rest${i}`} blank="gdzie?">
                      {r && (c.impact ? `${Math.hypot(r.x - c.impact.x, r.y - c.impact.y).toFixed(0)} m dalej` : 'zaznaczone')}
                    </Word>
                  );
                })}
                {both('Wgniecione', (i) => (
                  <Word ask={`damage${i}`} blank="co?">
                    {damageText(c, i)}
                  </Word>
                ))}
              </>
            )}
      </div>
      {!free && (
        <div className="brief-row wide">
          <span className="brief-label">Założenia</span>
          <Word ask="more" blank="wiesz coś jeszcze?">
            {more || (known('more') && 'brak')}
          </Word>
        </div>
      )}
      {cur !== 'result' && (
        <div className="brief-row wide">
          <span className="brief-label">Wynik</span>
          <Word ask="result" blank={free ? 'puść auta' : 'do obliczenia'}>
            {free ? freeRun && freeSummary(freeRun.result)[0].replace(/\.$/, '') : solved && `${speed('v1')}, ${speed('v2')}${solver.stale ? ' (opis się zmienił, przelicz)' : ''}`}
          </Word>
        </div>
      )}
    </section>
  );
}

/* --------------------------------- questions --------------------------------- */

const TEXT: Record<string, { title: string; lead?: string }> = {
  goal: { title: 'Czego chcesz się dowiedzieć?' },
  place: { title: 'Gdzie to było?', lead: 'Wpisz adres albo przesuń mapę tak, żeby było widać miejsce wypadku.' },
  roads: { title: 'Czy plan się zgadza?', lead: 'Porównaj ulice z tym, co wiesz o miejscu. Kliknij drogę, żeby ją zmienić.' },
  weather: { title: 'Jaka była pogoda i jezdnia?', lead: 'Od tego zależy, jak daleko auta się ślizgały.' },
  car0: { title: 'Jakie było pierwsze auto?' },
  car1: { title: 'Jakie było drugie auto?' },
  impact: { title: 'Gdzie auta się zderzyły?', lead: 'Kliknij to miejsce na mapie. Kolejne kliknięcie je przesunie.' },
  from0: { title: 'Skąd nadjechało auto P1?', lead: 'Kliknij na mapie drogę, którą przyjechało.' },
  from1: { title: 'Skąd nadjechało auto P2?', lead: 'Kliknij na mapie drogę, którą przyjechało.' },
  rest0: { title: 'Gdzie stanęło auto P1?', lead: 'Kliknij na mapie miejsce, w którym zatrzymało się po zderzeniu.' },
  rest1: { title: 'Gdzie stanęło auto P2?', lead: 'Kliknij na mapie miejsce, w którym zatrzymało się po zderzeniu.' },
  damage0: { title: 'Co jest wgniecione w aucie P1?', lead: 'Kliknij uszkodzone miejsca na rysunku auta.' },
  damage1: { title: 'Co jest wgniecione w aucie P2?', lead: 'Kliknij uszkodzone miejsca na rysunku auta.' },
  path0: { title: 'Którędy jechało auto P1?', lead: 'Klikaj na mapie kolejne punkty, od miejsca startu. Program sam sprawdzi, czy auta się spotkają.' },
  path1: { title: 'Którędy jechało auto P2?', lead: 'Klikaj na mapie kolejne punkty, od miejsca startu. Program sam sprawdzi, czy auta się spotkają.' },
  more: { title: 'Wiesz coś jeszcze?', lead: 'Nic tu nie jest wymagane, ale każda pewna informacja zawęża wynik. Dopóki tego nie zmienisz, program zakłada, że obaj kierowcy hamowali przed zderzeniem.' },
  result: { title: 'Jak do tego doszło?' },
  resultFree: { title: 'Jak szybko jechały?', lead: 'Ustaw prędkości i puść auta.' },
};

/** Short names for the button that leads on. */
const NEXT: Partial<Record<Ask, string>> = { roads: 'plan miejsca', weather: 'pogoda', car0: 'pierwsze auto', car1: 'drugie auto', impact: 'miejsce zderzenia', from0: 'skąd jechało P1', from1: 'skąd jechało P2', rest0: 'gdzie stanęło P1', rest1: 'gdzie stanęło P2', damage0: 'uszkodzenia P1', damage1: 'uszkodzenia P2', path0: 'tor P1', path1: 'tor P2', more: 'co jeszcze wiadomo' };

function GoalQuestion() {
  const mode = useUi((s) => s.simMode);
  return (
    <div className="stack" data-testid="sim-mode">
      {(
        [
          ['solve', 'Jak szybko jechały?', 'Wiem, gdzie auta stanęły i co jest w nich wgniecione. Program odtworzy prędkości i przebieg.'],
          ['free', 'Co by się stało, gdyby…?', 'Znam tory jazdy i prędkości albo chcę je wypróbować. Program puści auta i pokaże skutek.'],
        ] as const
      ).map(([m, title, text]) => (
        <button key={m} className={`choice ${mode === m ? 'on' : ''}`} aria-pressed={mode === m} onClick={() => mode !== m && chooseMode(m)} data-testid={`goal-${m}`}>
          <b>{title}</b>
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

/** "I do not know": says honestly what that means and offers the other way. */
function Unknown({ what }: { what: string }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button className="link" onClick={() => setOpen(true)} data-testid="unknown">
        Nie wiem
      </button>
    );
  return (
    <div className="hint-box stack">
      <span>{what} Bez tego nie da się obliczyć prędkości. Możesz zaznaczyć najbardziej prawdopodobną wersję albo sprawdzić przebieg odwrotnie: puścić auta z wybranymi prędkościami i zobaczyć, co wyjdzie.</span>
      <button
        onClick={() => {
          chooseMode('free');
          go('path0');
        }}
      >
        Puszczę auta z wybranymi prędkościami
      </button>
    </div>
  );
}

const ImpactFirst = () => (
  <div className="hint-box stack">
    <span>Najpierw zaznacz, gdzie auta się zderzyły.</span>
    <button className="primary" onClick={() => go('impact')}>
      Zaznacz miejsce zderzenia
    </button>
  </div>
);

/** Drawing and correcting the path of vehicle i. */
function PathTools({ i }: { i: 0 | 1 }) {
  const { caseData, updateCase } = useStill();
  const { pathDraw, setPathDraw } = useUi();
  const pts = caseData.vehicles[i].path ?? [];
  const on = pathDraw === i;
  if (!on && pts.length < 2)
    return (
      <button className="primary" onClick={() => setPathDraw(i)} data-testid={`path-start${i}`}>
        Narysuj tor P{i + 1}
      </button>
    );
  return (
    <div className="stack">
      {!on && (
        <div className="hint-box">
          Tor ma {polyLen(pts).toFixed(0)} m. <b>Przeciągnij punkt</b>, żeby go przesunąć, albo <b>mały plus</b> na linii, żeby dodać nowy. Kliknij punkt, żeby go usunąć.
        </div>
      )}
      <div className="row wrap">
        {on ? (
          <button disabled={!pts.length} onClick={() => updateCase((c) => void c.vehicles[i].path!.pop())} data-testid="path-undo">
            Cofnij punkt
          </button>
        ) : (
          <button onClick={() => setPathDraw(i)} data-testid={`path-more${i}`}>
            Przedłuż tor
          </button>
        )}
        <button disabled={!pts.length} onClick={() => updateCase((c) => void delete c.vehicles[i].path)} data-testid={`path-clear${i}`}>
          Usuń tor
        </button>
        {on && pts.length > 1 && (
          <button onClick={() => setPathDraw(null)} data-testid="path-done">
            Popraw punkty
          </button>
        )}
      </div>
    </div>
  );
}

function PathQuestion({ i }: { i: 0 | 1 }) {
  // the answer is a drawing: the pen is ready at once
  useEffect(() => {
    if ((useApp.getState().caseData.vehicles[i].path?.length ?? 0) < 2) useUi.getState().setPathDraw(i);
  }, [i]);
  return <PathTools i={i} />;
}

function FromQuestion({ i }: { i: 0 | 1 }) {
  const { caseData, updateCase } = useStill();
  const { pathDraw, setPathDraw } = useUi();
  const v = caseData.vehicles[i];
  if (!caseData.impact) return <ImpactFirst />;
  return (
    <div className="stack">
      <Chips<'go' | 'stood'>
        testId={`moving${i}`}
        value={v.stationary ? 'stood' : 'go'}
        onChange={(m) => updateCase((c) => void (c.vehicles[i].stationary = m === 'stood'))}
        options={[
          ['go', 'jechało'],
          ['stood', 'stało w miejscu', 'np. czekało na skręt'],
        ]}
      />
      {v.stationary ? (
        <p className="muted">Kliknij na mapie za autem: po tej stronie miało tył.</p>
      ) : (
        v.heading !== null && (
          <>
            <div className="hint-box">
              Jechało <b>{headingWord(v.heading)}</b>. Kliknij gdzie indziej albo przeciągnij kółko P{i + 1}, żeby poprawić.
            </div>
            {v.path?.length || pathDraw === i ? (
              <>
                <PathTools i={i} />
                <PathHint i={i} />
              </>
            ) : (
              <button className="link" onClick={() => setPathDraw(i)} data-testid={`path-start${i}`}>
                Jechało po łuku? Narysuj dokładny tor
              </button>
            )}
          </>
        )
      )}
    </div>
  );
}

function RestQuestion({ i }: { i: 0 | 1 }) {
  const { caseData } = useStill();
  const v = caseData.vehicles[i];
  if (!v.modelId) return <NeedCar i={i} />;
  return v.rest ? (
    <div className="hint-box">
      <b>Przeciągnij auto</b>, żeby je przesunąć. Kółkiem <b>↻</b> przed maską ustaw, w którą stronę stało przodem.
    </div>
  ) : (
    <Unknown what="Położenie końcowe pokazuje, jak daleko auto odrzuciło." />
  );
}

function ImpactQuestion() {
  const { caseData, updateCase } = useStill();
  if (!caseData.impact) return null;
  return (
    <div className="field">
      <span>Jak dokładnie to wiadomo?</span>
      <Chips<number>
        value={caseData.impactRadius}
        onChange={(r) => updateCase((c) => void (c.impactRadius = r))}
        options={[
          [1, 'dokładnie (±1 m)'],
          [3, 'mniej więcej (±3 m)'],
          [6, 'tylko rejon (±6 m)'],
        ]}
      />
    </div>
  );
}

function Body({ ask }: { ask: Ask }) {
  const { caseData } = useStill();
  const i = carOfAsk(ask) ?? 0;
  if (ask === 'goal') return <GoalQuestion />;
  if (ask === 'place') return <PlaceQuestion />;
  if (ask === 'roads') return <RoadsQuestion />;
  if (ask === 'weather') return <Conditions />;
  if (ask === 'impact') return <ImpactQuestion />;
  if (ask === 'more') return <MoreQuestion />;
  if (ask === 'result') return <ResultQuestion />;
  if (ask.startsWith('car')) return <CarQuestion i={i} />;
  if (ask.startsWith('from')) return <FromQuestion i={i} />;
  if (ask.startsWith('rest')) return <RestQuestion i={i} />;
  if (ask.startsWith('path')) return <PathQuestion i={i} />;
  return (
    <>
      <DamageQuestion i={i} />
      {caseData.vehicles[i].modelId && !caseData.vehicles[i].damage?.zones.length && <Unknown what="Uszkodzenia mówią, z jaką siłą auta w siebie uderzyły." />}
    </>
  );
}

/** The panel: the story so far and the one question asked now. */
export function StoryPanel() {
  const ask = useAsk();
  const { caseData, caseValues, solver, freeRun, setAutoSolve } = useStill();
  const [busy, setBusy] = useState(false);
  const { simMode: mode, seen } = useUi();
  const area = areaOf(useUi((u) => u.mapView));
  const free = mode === 'free';
  // a half-finished drawing belongs to its question
  useEffect(() => clearTools, [ask]);

  const list = ASKS[mode];
  const at = list.indexOf(ask);
  const text = TEXT[ask === 'result' && free ? 'resultFree' : ask];
  const after = ask === 'goal' ? list.find((a) => !answered(a, caseData, seen)) ?? 'result' : nextAsk(ask, caseData, mode, seen);
  const ready = ask === 'goal' || answered(ask, caseData, [...seen, ask]);
  const load = ask === 'place' && !caseData.surround && !caseData.roads?.length;
  const complete = !missingIn(caseData, mode).length;
  const fresh = !!caseValues && !solver.stale;
  const compute = after === 'result' && complete && !free && !fresh;
  const release = () => {
    setBusy(true);
    // let the button show that before the (blocking) computation
    setTimeout(() => {
      try {
        startFreeRun();
      } finally {
        setBusy(false);
      }
    }, 30);
  };
  const label = load ? 'To tutaj, wczytaj ulice' : after === 'result' ? (free ? 'Dalej: prędkości' : compute ? 'Oblicz przebieg' : complete ? 'Do wyniku' : 'Dalej') : `Dalej${NEXT[after] ? `: ${NEXT[after]}` : ''}`;
  const next = () => {
    if (load) void loadPlace();
    go(after);
    if (compute) setAutoSolve(true);
  };
  return (
    <div className="wizard">
      <Story />
      <div className="scroll wizard-body" key={ask} data-testid={`q-${ask}`}>
        <h2>{text.title}</h2>
        {text.lead && <p className="lead">{text.lead}</p>}
        <Body ask={ask} />
      </div>
      {ask === 'result' && free && complete && (
        <div className="wizard-nav">
          <button className="quiet" onClick={() => go(list[at - 1])}>
            Wstecz
          </button>
          <button className="primary grow" onClick={release} disabled={busy} data-testid="free-run">
            {busy ? 'Liczę…' : freeRun ? 'Puść auta jeszcze raz' : 'Puść auta'}
            <Icon name="play" size={18} />
          </button>
        </div>
      )}
      {ask !== 'result' && (
        <div className="wizard-nav">
          {at > 0 && (
            <button className="quiet" onClick={() => go(list[at - 1])}>
              Wstecz
            </button>
          )}
          {load && (
            <button className="quiet" onClick={() => go(after)} title="Ulice narysujesz ręcznie" data-testid="skip-load">
              Bez wczytywania
            </button>
          )}
          <button className="primary grow" disabled={!ready || (load && area.tooBig)} onClick={next} data-testid="next">
            {load && area.tooBig ? 'Przybliż mapę' : label}
            <Icon name="arrow" size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
