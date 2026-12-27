import { OBSTACLE_PROPS, type ObstacleKind } from '@crashit/physics-core';
import { useEffect, useState } from 'react';
import { Icon } from '../components/icons';
import { CarTabs, Chips } from '../components/ui';
import { CURB_HEIGHTS, schemaCurbs, SKID_KINDS, type SkidMark } from '../simple/case';
import { ROAD_KINDS, type RoadKind, ROUNDABOUTS } from '../simple/roads';
import { useApp, useStill } from '../store';
import { useUi } from '../store-extra';
import { fitAll, fittable } from './photo';

const ROAD_WIDTHS: Array<[number, string, string]> = [
  [5.5, '5,5 m', 'droga lokalna, osiedlowa'],
  [7, '7 m', 'typowa jezdnia dwupasowa'],
  [10.5, '10,5 m', 'trzy pasy / szeroka ulica'],
  [14, '14 m', 'cztery pasy (bez pasa dzielącego)'],
];
export const KERBS: Array<[number, string, string]> = [[0, 'brak (pobocze)', 'droga zamiejska'], ...CURB_HEIGHTS];
const OBJ_KINDS: Array<[ObstacleKind, string]> = [
  ['lamp', 'Latarnia'],
  ['utility', 'Słup energetyczny'],
  ['signal', 'Sygnalizator'],
  ['tree', 'Drzewo'],
  ['shelter', 'Wiata'],
  ['guardrail', 'Bariera stalowa'],
  ['concrete', 'Bariera betonowa'],
  ['ditch', 'Rów'],
];
const DITCHES: Array<[number, string, string]> = [
  [0.5, 'płytki 0,5 m', 'szerokość 2 m'],
  [1.0, 'głęboki 1 m', 'szerokość 3 m'],
];

function Tool({ icon, label, on, onClick, testId, title, disabled }: { icon: string; label: string; on: boolean; onClick: () => void; testId: string; title?: string; disabled?: boolean }) {
  return (
    <button className={`tool ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick} data-testid={testId} title={title ?? label} disabled={disabled}>
      <Icon name={icon} size={22} />
      <span>{label}</span>
    </button>
  );
}

/** Switch off every drawing tool. */
const clearTools = () => {
  const u = useUi.getState();
  u.setTrace(null);
  u.setRoadDraw(null);
  u.setCurbDraw(null);
  u.setObjDraw(null);
  u.setPathDraw(null);
  u.setSkidDraw(null);
  u.setRollDraw(null);
};

/** Drawing tools of the current stage, over the map; the options of the active tool open above them. */
export function ToolDock() {
  const step = useApp((s) => s.step);
  useEffect(() => clearTools, [step]);
  if (step === 'place') return <PlaceTools />;
  if (step === 'crash') return <CrashTools />;
  return null;
}

function Options({ hint, children }: { hint: string; children?: React.ReactNode }) {
  return (
    <div className="tool-options" data-testid="tool-options">
      <div className="tool-opt-body">{children}</div>
      <div className="tool-hint">
        <span>{hint}</span>
        <button className="primary" onClick={clearTools} data-testid="tool-done">
          Gotowe
        </button>
      </div>
    </div>
  );
}

function PlaceTools() {
  const { caseData, updateCase } = useStill();
  const { trace, setTrace, roadDraw, setRoadDraw, setSelRoad, curbDraw, setCurbDraw, objDraw, setObjDraw } = useUi();
  const [opts, setOpts] = useState({ width: 7, kerb: 0.12, radius: 18 });
  const [curbH, setCurbH] = useState(0.12);
  const [ditch, setDitch] = useState(0.5);
  const [objects, setObjects] = useState(false);
  const setRoad = (o: Partial<typeof opts>) => {
    const n = { ...opts, ...o };
    setOpts(n);
    if (roadDraw) setRoadDraw({ ...roadDraw, ...n });
  };
  const only = (f: () => void) => {
    clearTools();
    setObjects(false);
    f();
  };
  const pickObj = (k: ObstacleKind) => setObjDraw(objDraw?.kind === k ? null : { kind: k, a: null, ...(k === 'ditch' ? { depth: ditch, width: ditch >= 1 ? 3 : 2 } : {}) });
  const objHint = !objDraw
    ? 'Wybierz obiekt, a potem kliknij na mapie. Auto może w niego uderzyć.'
    : OBSTACLE_PROPS[objDraw.kind].line
      ? 'Klikaj kolejne punkty. Kliknij ostatni jeszcze raz albo Esc, żeby skończyć.'
      : objDraw.kind === 'shelter'
        ? 'Kliknij środek wiaty, potem kierunek jej dłuższego boku.'
        : 'Każde kliknięcie na mapie stawia jeden obiekt.';
  return (
    <div className="dock-wrap">
      {trace && (
        <Options hint={trace.busy ? 'Czytam zdjęcie…' : 'Kliknij asfalt. Każda ulica to osobne kliknięcie, skrzyżowania połączą się same.'}>
          <div className="field">
            <span>Krawężnik (ze zdjęcia nie widać wysokości)</span>
            <Chips<number> value={trace.kerb} onChange={(kerb) => setTrace({ ...trace, kerb })} options={KERBS} />
          </div>
          {fittable(caseData.roads) > 0 && (
            <button
              disabled={trace.busy}
              onClick={async () => {
                setTrace({ ...trace, busy: true, msg: null });
                const msg = await fitAll();
                const t = useUi.getState().trace;
                if (t) setTrace({ ...t, busy: false, msg });
              }}
              data-testid="trace-all"
            >
              Dopasuj do zdjęcia drogi z mapy ({fittable(caseData.roads)})
            </button>
          )}
          {trace.msg && (
            <div className={`status ${trace.msg.ok ? 'status-good' : 'status-warning'}`} data-testid="trace-msg">
              {trace.msg.text}
            </div>
          )}
        </Options>
      )}
      {roadDraw && (
        <Options hint={ROAD_KINDS[roadDraw.kind].hint}>
          <div className="field">
            <span>Szerokość jezdni</span>
            <Chips<number> value={opts.width} onChange={(width) => setRoad({ width })} options={ROAD_WIDTHS} />
          </div>
          <div className="field">
            <span>Krawężnik</span>
            <Chips<number> value={opts.kerb} onChange={(kerb) => setRoad({ kerb })} options={KERBS} />
          </div>
          {roadDraw.kind === 'roundabout' && (
            <div className="field">
              <span>Wielkość ronda</span>
              <Chips<number> value={opts.radius} onChange={(radius) => setRoad({ radius })} options={ROUNDABOUTS} />
            </div>
          )}
        </Options>
      )}
      {curbDraw && (
        <Options hint="Klikaj kolejne punkty. Chodnik jest po lewej stronie linii. Esc kończy ciąg.">
          <div className="field">
            <span>Wysokość</span>
            <Chips<number>
              value={curbH}
              onChange={(height) => {
                setCurbH(height);
                setCurbDraw({ ...curbDraw, height });
              }}
              options={CURB_HEIGHTS}
            />
          </div>
          {caseData.basemap === 'schema' && (
            <button onClick={() => updateCase((c) => void (c.curbs = schemaCurbs(curbH)))} data-testid="curb-schema">
              Dodaj krawężniki schematu skrzyżowania
            </button>
          )}
        </Options>
      )}
      {(objects || objDraw) && (
        <Options hint={objHint}>
          <div className="chips">
            {OBJ_KINDS.map(([k, label]) => (
              <button key={k} className={`chip ${objDraw?.kind === k ? 'on' : ''}`} onClick={() => pickObj(k)} data-testid={`obj-${k}`} title={OBSTACLE_PROPS[k].label}>
                {label}
              </button>
            ))}
          </div>
          {objDraw?.kind === 'ditch' && (
            <Chips<number>
              value={ditch}
              onChange={(d) => {
                setDitch(d);
                setObjDraw({ ...objDraw, depth: d, width: d >= 1 ? 3 : 2 });
              }}
              options={DITCHES}
            />
          )}
        </Options>
      )}
      <div className="dock" role="toolbar" aria-label="narzędzia miejsca">
        <Tool
          icon="photo"
          label="Ze zdjęcia"
          title="Kliknij jezdnię na zdjęciu lotniczym, a program obrysuje jej krawędzie"
          on={!!trace}
          testId="trace"
          onClick={() => {
            const off = !!trace;
            only(() => {
              if (off) return;
              setSelRoad(null);
              if (caseData.basemap !== 'ortho') updateCase((c) => void (c.basemap = 'ortho'));
              setTrace({ kerb: opts.kerb, busy: false, msg: null });
            });
          }}
        />
        <i className="dock-sep" />
        {(Object.keys(ROAD_KINDS) as RoadKind[]).map((k) => (
          <Tool
            key={k}
            icon={k}
            label={ROAD_KINDS[k].label.replace('Skrzyżowanie T', 'Wlot T')}
            on={roadDraw?.kind === k}
            testId={`road-${k}`}
            onClick={() => {
              const off = roadDraw?.kind === k;
              only(() => {
                if (off) return;
                setSelRoad(null);
                setRoadDraw({ kind: k, pts: [], ...opts });
              });
            }}
          />
        ))}
        <i className="dock-sep" />
        <Tool icon="kerb" label="Krawężnik" on={!!curbDraw} testId="curb-draw" onClick={() => (curbDraw ? only(() => {}) : only(() => setCurbDraw({ height: curbH, a: null })))} />
        <Tool icon="object" label="Obiekt" on={objects || !!objDraw} testId="obj-menu" onClick={() => (objects || objDraw ? only(() => {}) : only(() => setObjects(true)))} />
      </div>
    </div>
  );
}

function CrashTools() {
  const { caseData, updateCase } = useStill();
  const { car, pathDraw, setPathDraw, skidDraw, setSkidDraw, rollDraw, setRollDraw } = useUi();
  const [kind, setKind] = useState<SkidMark['kind']>('skid');
  const cv = caseData.vehicles[car];
  const free = useUi((s) => s.simMode === 'free');
  const drawn = cv.path?.length ?? 0;
  // a tool belongs to one vehicle: changing the vehicle puts it away
  useEffect(() => clearTools, [car]);
  const skid = (when: SkidMark['when']) => {
    const off = skidDraw?.when === when;
    clearTools();
    if (!off) setSkidDraw({ vehicle: car, when, kind, pts: [] });
  };
  return (
    <div className="dock-wrap">
      {pathDraw !== null && (
        <Options hint={free ? `Klikaj kolejne punkty toru P${car + 1}. Kliknij ostatni jeszcze raz albo „Gotowe”, żeby skończyć.` : `Klikaj punkty drogi P${car + 1}, od miejsca skąd jechał. Zakończ kliknięciem w miejsce zderzenia.`}>
          {drawn > 0 && (
            <div className="row wrap">
              <button onClick={() => updateCase((c) => void c.vehicles[car].path!.pop())} data-testid="path-undo">
                Cofnij punkt
              </button>
              <button onClick={() => updateCase((c) => void (c.vehicles[car].path = []))}>Zacznij od nowa</button>
            </div>
          )}
        </Options>
      )}
      {rollDraw !== null && <Options hint={`Kliknij miejsce, w którym P${car + 1} zaczął dachować.`} />}
      {skidDraw && (
        <Options hint="Klikaj punkty wzdłuż śladu. Kliknij ostatni jeszcze raz albo Esc, żeby skończyć.">
          <div className="field">
            <span>Rodzaj śladu</span>
            <Chips<SkidMark['kind']>
              value={kind}
              onChange={(k) => {
                setKind(k);
                setSkidDraw({ ...skidDraw, kind: k });
              }}
              options={(Object.keys(SKID_KINDS) as Array<SkidMark['kind']>).map((k) => [k, SKID_KINDS[k]])}
            />
          </div>
        </Options>
      )}
      <div className="dock" role="toolbar" aria-label="narzędzia zdarzenia">
        <CarTabs testId="dock-car" />
        <i className="dock-sep" />
        <Tool
          icon="path"
          label="Tor jazdy"
          on={pathDraw !== null}
          testId={`path-draw${car}`}
          disabled={cv.stationary && !free}
          onClick={() => {
            const off = pathDraw !== null;
            clearTools();
            if (off) return;
            if (!cv.path) updateCase((c) => void (c.vehicles[car].path = []));
            setPathDraw(car);
          }}
        />
        {!free && <>
        <Tool icon="skid" label="Ślad przed" title="Ślad opon przed zderzeniem" on={skidDraw?.when === 'before'} testId={`skid-draw${car}-before`} onClick={() => skid('before')} />
        <Tool icon="skidAfter" label="Ślad po" title="Ślad opon lub rysy po zderzeniu" on={skidDraw?.when === 'after'} testId={`skid-draw${car}-after`} onClick={() => skid('after')} />
        <Tool
          icon="roll"
          label="Dachowanie"
          title="Miejsce, w którym zaczęło się dachowanie"
          on={rollDraw !== null}
          testId={`roll-start${car}`}
          onClick={() => {
            const off = rollDraw !== null;
            clearTools();
            if (!off) setRollDraw(car);
          }}
        />
        </>}
      </div>
    </div>
  );
}
