import { type ReactNode, useEffect, useRef, useState } from 'react';
import { VEH_COLORS } from '../colors';
import { Icon } from '../components/icons';
import { Chips } from '../components/ui';
import { clearTools } from '../map/ToolDock';
import { useApp, useStill } from '../store';
import { useUi } from '../store-extra';
import { BRAKING, type Ask, FACE_LABEL, LIGHT, onRails, pathHeading, SEVERITY, type SimpleCase, SKY, SURFACES, vehicleName } from './case';
import { FreeBoard } from './FreeBoard';
import { chooseMode, missingIn, setRails } from './mode';
import { PathWidthChips } from './SolveChoice';
import { areaOf } from './place';
import { CarQuestion, Conditions, DamageQuestion, headingWord, MoreQuestion, NeedCar, PathHint, PlaceQuestion, RoadsQuestion, SolvePanel } from './Questions';
import { loadPlace } from './RealPlace';
import { polyLen } from './roads';
import { answered, carOfAsk, go, nextBlank, useAsk } from './story';

const kmh = (v: number) => `${Math.round(v * 3.6)} km/h`;

/* --------------------------------- the story --------------------------------- */

/** A phrase of the story: what is known, or a blank to fill in. */
function Word({ ask, blank, children, car }: { ask: Ask; blank: string; children?: ReactNode; car?: 0 | 1 }) {
  const cur = useAsk();
  const ref = useRef<HTMLButtonElement>(null);
  // the phrase being filled in stays in sight
  useEffect(() => {
    const [b, box] = [ref.current, ref.current?.closest('.scroll')];
    if (cur !== ask || !b || !box) return;
    const [r, q] = [b.getBoundingClientRect(), box.getBoundingClientRect()];
    if (r.bottom > q.bottom - 12) box.scrollTop += r.bottom - q.bottom + 16;
    else if (r.top < q.top + 12) box.scrollTop -= q.top - r.top + 16;
  }, [cur, ask]);
  return (
    <button ref={ref} className={`word ${children ? '' : 'blank'} ${cur === ask ? 'on' : ''}`} aria-expanded={cur === ask} onClick={() => go(cur === ask ? 'result' : ask)} data-testid={`ask-${ask}`}>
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

/** Which way round the program works; can be changed at any time. */
function ModeTabs() {
  const mode = useUi((s) => s.simMode);
  return (
    <div className="tabs mode-tabs" data-testid="sim-mode">
      {(
        [
          ['free', 'Co by się stało?', 'Wybierasz tory i prędkości, program pokaże skutek'],
          ['solve', 'Jak szybko jechały?', 'Znasz skutki, program odtworzy prędkości'],
        ] as const
      ).map(([m, label, title]) => (
        <button key={m} className={`tab ${mode === m ? 'active' : ''}`} aria-pressed={mode === m} title={title} onClick={() => mode !== m && chooseMode(m)} data-testid={`goal-${m}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** The facts as a table; the opened one is edited right under its row. */
function Brief() {
  const { caseData: c, caseValues, solver, updateCase } = useStill();
  const { seen } = useUi();
  const cur = useAsk();
  const known = (a: Ask) => answered(a, c, seen);
  const n = c.roads?.length ?? 0;
  const w = c.weather;
  const solved = caseValues && !solver.running;
  // the same numbers as on the result cards: the median with the likely range, before that the best fit
  const speed = (k: 'v1' | 'v2') => {
    const m = solver.stale ? undefined : solver.posterior?.marginals.find((x) => x.key === k);
    return `P${k[1]} ${m ? `${Math.round(m.q50 * 3.6)} km/h (${Math.round(m.q05 * 3.6)}–${Math.round(m.q95 * 3.6)})` : kmh(caseValues![k])}`;
  };
  const rails = onRails(c);
  const stood = c.vehicles.some((v) => v.stationary);
  /** The editor of the opened fact, under the row it belongs to. */
  const edit = (...asks: Ask[]) => asks.includes(cur) && cur !== 'place' && cur !== 'roads' && <Editor ask={cur} />;
  const row = (label: string, a: Ask, blank: string, value: ReactNode) => (
    <>
      <div className="brief-row wide">
        <span className="brief-label">{label}</span>
        <Word ask={a} blank={blank}>
          {value}
        </Word>
      </div>
      {edit(a)}
    </>
  );
  /** One line of the comparison of the two vehicles. */
  const both = (label: string, kind: 'car' | 'from' | 'path' | 'rest' | 'damage', blank: string, value: (i: 0 | 1) => ReactNode) => (
    <>
      <div className="brief-row">
        <span className="brief-label">{label}</span>
        {([0, 1] as const).map((i) => (
          <Word key={i} ask={`${kind}${i}`} blank={blank} car={kind === 'car' ? i : undefined}>
            {value(i)}
          </Word>
        ))}
      </div>
      {edit(`${kind}0`, `${kind}1`)}
    </>
  );
  return (
    <section className="brief" data-testid="story" aria-label="opis zdarzenia">
      {row('Miejsce', 'place', 'gdzie to było?', known('place') && (c.site.label || 'wskazane na mapie'))}
      <div className="brief-row">
        <span className="brief-label">Droga</span>
        <Word ask="roads" blank="jakie ulice?">
          {n ? 'plan gotowy' : 'bez planu'}
        </Word>
        <Word ask="weather" blank="jaka jezdnia?">
          {`${SURFACES[c.surface].label}${w && w.sky !== 'clear' ? `, ${SKY[w.sky].label}` : ''}${w && w.light !== 'day' ? `, ${LIGHT[w.light]}` : ''}`}
        </Word>
      </div>
      {edit('roads', 'weather')}
      <div className="brief-row wide">
        <span className="brief-label">Sposób</span>
        <div className="stack">
          <Chips<'rails' | 'point'>
            testId="method"
            value={rails ? 'rails' : 'point'}
            onChange={(m) => {
              updateCase((q) => setRails(q, m === 'rails'));
              if (cur === 'impact' || carOfAsk(cur) !== null) go('result');
            }}
            options={[
              ['rails', 'auta jadą po torach', stood ? 'działa tylko, gdy oba auta jechały' : 'miejsce zderzenia wynika z torów'],
              ['point', 'od punktu zderzenia', 'zaznaczasz punkt i kierunki jazdy'],
            ]}
          />
          {c.rails && stood && <span className="muted small">Jedno auto stało, więc liczę od punktu zderzenia.</span>}
        </div>
      </div>
      {row('Zderzenie', 'impact', 'w którym punkcie?', c.impact ? 'zaznaczone na mapie' : rails && 'wyjdzie z torów')}
      <div className="brief-cars">
        {both('Auto', 'car', 'jaki model?', (i) => c.vehicles[i].modelId && vehicleName(c.vehicles[i], i))}
        {rails
          ? both('Tor', 'path', 'którędy jechało?', (i) => (c.vehicles[i].path?.length ?? 0) > 1 && `${headingWord(pathHeading(c.vehicles[i])!)}, ${polyLen(c.vehicles[i].path!).toFixed(0)} m`)
          : both('Jechało', 'from', 'w którą stronę?', (i) => c.vehicles[i].heading !== null && (c.vehicles[i].stationary ? 'stało' : headingWord(c.vehicles[i].heading!)))}
        {both('Stanęło', 'rest', 'gdzie?', (i) => {
          const r = c.vehicles[i].rest;
          return r && (c.impact ? `${Math.hypot(r.x - c.impact.x, r.y - c.impact.y).toFixed(0)} m dalej` : 'zaznaczone');
        })}
        {both('Wgniecione', 'damage', 'co?', (i) => damageText(c, i))}
      </div>
      {row('Założenia', 'more', 'wiesz coś jeszcze?', moreText(c) || 'brak')}
      <div className="brief-row wide">
        <span className="brief-label">Wynik</span>
        <Word ask="result" blank="do obliczenia">
          {solved && `${speed('v1')}, ${speed('v2')}${solver.stale ? ' (opis się zmienił, przelicz)' : ''}`}
        </Word>
      </div>
    </section>
  );
}

/* --------------------------------- questions --------------------------------- */

const LEAD: Partial<Record<Ask, string>> = {
  place: 'Wpisz adres albo przesuń mapę tak, żeby było widać miejsce wypadku.',
  roads: 'Porównaj ulice z tym, co wiesz o miejscu. Kliknij drogę na mapie, żeby ją zmienić.',
  impact: 'Kliknij na mapie miejsce zderzenia. Kolejne kliknięcie je przesunie.',
  from0: 'Kliknij na mapie drogę, którą przyjechało auto P1.',
  from1: 'Kliknij na mapie drogę, którą przyjechało auto P2.',
  path0: 'Narysuj, którędy jechało auto P1. Prowadź linię dalej przez skrzyżowanie, tak jak kierowca chciał przejechać.',
  path1: 'Narysuj, którędy jechało auto P2. Prowadź linię dalej przez skrzyżowanie, tak jak kierowca chciał przejechać.',
  rest0: 'Kliknij na mapie miejsce, w którym auto P1 zatrzymało się po zderzeniu.',
  rest1: 'Kliknij na mapie miejsce, w którym auto P2 zatrzymało się po zderzeniu.',
  damage0: 'Kliknij uszkodzone miejsca auta P1.',
  damage1: 'Kliknij uszkodzone miejsca auta P2.',
  more: 'Nic tu nie jest wymagane, ale każda pewna informacja zawęża wynik. Dopóki tego nie zmienisz, program zakłada, że obaj kierowcy hamowali przed zderzeniem.',
};

/** Names for the button that points at what is missing. */
const NAME: Partial<Record<Ask, string>> = { car0: 'model auta P1', car1: 'model auta P2', impact: 'miejsce zderzenia', from0: 'skąd jechało P1', path0: 'tor P1', path1: 'tor P2', from1: 'skąd jechało P2', rest0: 'gdzie stanęło P1', rest1: 'gdzie stanęło P2', damage0: 'uszkodzenia P1', damage1: 'uszkodzenia P2' };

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

/** Did the car move at all? One that stood has no path: the case is then solved from the impact point. */
function Moving({ i }: { i: 0 | 1 }) {
  const { caseData, updateCase } = useStill();
  return (
    <Chips<'go' | 'stood'>
      testId={`moving${i}`}
      value={caseData.vehicles[i].stationary ? 'stood' : 'go'}
      onChange={(m) => {
        updateCase((c) => {
          // directions already drawn as paths are kept
          if (onRails(c)) c.vehicles.forEach((v) => (v.heading = pathHeading(v) ?? v.heading));
          c.vehicles[i].stationary = m === 'stood';
        });
        go(`${onRails(useApp.getState().caseData) ? 'path' : 'from'}${i}`);
      }}
      options={[
        ['go', 'jechało'],
        ['stood', 'stało w miejscu', 'np. czekało na skręt'],
      ]}
    />
  );
}

function FromQuestion({ i }: { i: 0 | 1 }) {
  const { caseData, updateCase } = useStill();
  const { pathDraw, setPathDraw } = useUi();
  const v = caseData.vehicles[i];
  if (!caseData.impact)
    return (
      <div className="stack">
        <Moving i={i} />
        <ImpactFirst />
      </div>
    );
  return (
    <div className="stack">
      <Moving i={i} />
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

/** The path of a car solved along the paths. */
function PathQuestion({ i }: { i: 0 | 1 }) {
  const { caseData } = useStill();
  const missing = missingIn(caseData, 'solve').find((m) => m.ask === 'path0' && m.text.startsWith('popraw'));
  // nothing drawn yet: the first click on the map already draws
  useEffect(() => {
    if (!useApp.getState().caseData.vehicles[i].path?.length) useUi.getState().setPathDraw(i);
  }, [i]);
  return (
    <div className="stack">
      <Moving i={i} />
      <PathTools i={i} />
      {missing && <div className="hint-box warn">Na tych torach auta się nie spotykają. Popraw linie tak, żeby się przecinały albo biegły tuż obok siebie.</div>}
      {(caseData.vehicles[i].path?.length ?? 0) > 1 && (
        <div className="field">
          <span>Jak dokładnie znasz tor?</span>
          <PathWidthChips i={i} />
        </div>
      )}
      <PathHint i={i} />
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
  const rails = onRails(caseData);
  if (!caseData.impact) return rails ? <p className="muted">Nie musisz tego zaznaczać: miejsce wyjdzie z torów i prędkości. Zaznacz tylko wtedy, gdy wskazują je ślady, np. odłamki szkła.</p> : null;
  return (
    <div className="field">
      {rails && (
        <button onClick={() => updateCase((c) => void (c.impact = null))} data-testid="impact-clear">
          Usuń punkt, niech wyjdzie z torów
        </button>
      )}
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

function Editor({ ask }: { ask: Ask }) {
  const { caseData } = useStill();
  const area = areaOf(useUi((u) => u.mapView));
  const i = carOfAsk(ask) ?? 0;
  const body = () => {
    if (ask === 'place')
      return (
        <>
          <PlaceQuestion />
          {!caseData.surround && !caseData.roads?.length && (
            <button
              className="primary"
              disabled={area.tooBig}
              onClick={() => {
                void loadPlace();
                go('roads');
              }}
              data-testid="load-place"
            >
              {area.tooBig ? 'Przybliż mapę, żeby wczytać ulice' : 'Wczytaj ulice z tego miejsca'}
            </button>
          )}
        </>
      );
    if (ask === 'roads')
      return (
        <>
          <PlaceQuestion />
          <RoadsQuestion />
        </>
      );
    if (ask === 'weather') return <Conditions />;
    if (ask === 'impact') return <ImpactQuestion />;
    if (ask === 'more') return <MoreQuestion />;
    if (ask.startsWith('car')) return <CarQuestion i={i} />;
    if (ask.startsWith('path')) return <PathQuestion i={i} />;
    if (ask.startsWith('from')) return <FromQuestion i={i} />;
    if (ask.startsWith('rest')) return <RestQuestion i={i} />;
    return (
      <>
        <DamageQuestion i={i} />
        {caseData.vehicles[i].modelId && !caseData.vehicles[i].damage?.zones.length && <Unknown what="Uszkodzenia mówią, z jaką siłą auta w siebie uderzyły." />}
      </>
    );
  };
  return (
    <div className="brief-edit stack" key={ask} data-testid={`q-${ask}`}>
      {LEAD[ask] && <p className="lead">{LEAD[ask]}</p>}
      {body()}
    </div>
  );
}

/** The place and its roads: opened over the map they are about, closed when done. */
export function PlacePanel() {
  const { caseData } = useStill();
  const mode = useUi((s) => s.simMode);
  const ask = useAsk();
  const open = ask === 'place' || ask === 'roads';
  // out of the way while something is being drawn on the map
  const drawing = useUi((s) => !!(s.trace || s.roadDraw || s.curbDraw || s.objDraw));
  const close = () => go(mode === 'free' ? 'result' : (nextBlank(ask, caseData, 'solve') ?? 'result'));
  return (
    <>
      <button className={`place-pill ${open ? 'on' : ''}`} aria-expanded={open} onClick={() => (open ? close() : go('roads'))} title="Miejsce i drogi" data-testid="place-open">
        <Icon name="locate" size={16} />
        <span>{caseData.site.label || 'Miejsce i drogi'}</span>
        <i className={`chev ${open ? 'up' : ''}`} />
      </button>
      {open && !drawing && (
        <section className="place-panel" aria-label="miejsce i drogi" data-testid="place-panel">
          <header>
            <b>Miejsce i drogi</b>
            <button className="quiet" onClick={close} data-testid="place-close">
              Gotowe
            </button>
          </header>
          <Editor ask={ask} />
        </section>
      )}
    </>
  );
}

/** The reconstruction: the facts, all of them open to change, and the result under them. */
function SolveBoard() {
  const ask = useAsk();
  const { caseData, caseValues, solver, setAutoSolve } = useStill();
  // a half-finished drawing belongs to its fact
  useEffect(() => clearTools, [ask]);
  const left = missingIn(caseData, 'solve').length;
  const blank = nextBlank(ask, caseData, 'solve');
  const fresh = !!caseValues && !solver.stale;
  return (
    <>
      <div className="scroll solve-board">
        <Brief />
        {ask === 'result' && !left && (
          <div className="result-pane">
            <SolvePanel />
          </div>
        )}
      </div>
      {left > 0 ? (
        <div className="wizard-nav">
          <button className="grow" disabled={!blank} onClick={() => blank && go(blank)} data-testid="next">
            <b>Uzupełnij: {NAME[blank ?? ask]}</b>
            <span>{left === 1 ? 'to ostatnie' : `brakuje ${left}`}</span>
          </button>
        </div>
      ) : (
        ask !== 'result' && (
          <div className="wizard-nav">
            <button
              className="primary grow"
              onClick={() => {
                go('result');
                if (!fresh) setAutoSolve(true);
              }}
              data-testid="next"
            >
              {fresh ? 'Pokaż wynik' : 'Oblicz prędkości'}
              <Icon name="arrow" size={18} />
            </button>
          </div>
        )
      )}
    </>
  );
}

export function StoryPanel() {
  const mode = useUi((s) => s.simMode);
  // a case opened from the browser's memory may stand at another stage
  useEffect(() => {
    if (mode === 'free' && useApp.getState().step !== 'result') useApp.getState().setStep('result');
  }, [mode]);
  return (
    <div className="wizard">
      <ModeTabs />
      {mode === 'free' ? <FreeBoard /> : <SolveBoard />}
    </div>
  );
}
