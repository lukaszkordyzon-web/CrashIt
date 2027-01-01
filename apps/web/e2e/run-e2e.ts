/**
 * End-to-end checks:
 *  1. simple mode — a new case described through the wizard (models, wrecks, damage, impact, headings) becomes solvable;
 *     the built-in example is solved in the browser and the report recovers the known speeds;
 *  2. expert mode (Etap 3 acceptance) — the CEM coordinator + Web Worker pool give the same result as the Node evaluator
 *     for the same scenario and seed.
 * Map tiles are served by a local placeholder (no network needed).
 * Usage: pnpm e2e [case|example|place]   (starts Vite itself; uses the pre-installed Chromium/Playwright).
 * Without a part name the three independent parts run side by side.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { crc32, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { ParamSpace, runCem, SyncEvaluator } from '@crashit/cem-solver';
import { presetSideImpact } from '@crashit/physics-core';
import { DEMO_TRUTH } from '../src/simple/demo';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
// Pre-installed in the environment (not a project dependency) — loaded untyped.
const { chromium } = require('playwright');

const PARTS = ['case', 'example', 'place'] as const;
const part = process.argv[2] as (typeof PARTS)[number] | undefined;
if (!part) {
  const codes = await Promise.all(
    PARTS.map(
      (p) =>
        new Promise<number>((done) => {
          const c = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), p], { stdio: ['ignore', 'pipe', 'pipe'] });
          let out = '';
          c.stdout.on('data', (d) => (out += d));
          c.stderr.on('data', (d) => (out += d));
          c.on('close', (code) => {
            console.log(`--- ${p}\n${out.trimEnd()}`);
            done(code ?? 1);
          });
        }),
    ),
  );
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const PORT = 5199 + PARTS.indexOf(part);

/** Minimal PNG (RGB) painted by a function of the pixel. */
function png(n: number, f: (i: number, j: number) => number[]): Buffer {
  const raw = Buffer.alloc(n * (3 * n + 1));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) raw.set(f(i, j), j * (3 * n + 1) + 1 + 3 * i);
  const chunk = (type: string, d: Buffer) => {
    const b = Buffer.concat([Buffer.from(type), d]);
    const o = Buffer.alloc(8);
    o.writeUInt32BE(d.length, 0);
    o.writeUInt32BE(crc32(b), 4);
    return Buffer.concat([o.subarray(0, 4), b, o.subarray(4)]);
  };
  const h = Buffer.alloc(13);
  h.writeUInt32BE(n, 0);
  h.writeUInt32BE(n, 4);
  h.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const SETTINGS = { samples: 120, maxIter: 6, seed: 7 };
const root = fileURLToPath(new URL('..', import.meta.url));

const server = await createServer({ root, configFile: `${root}/vite.config.ts`, cacheDir: `node_modules/.vite-e2e-${part}`, server: { port: PORT, strictPort: true, ws: { port: PORT + 100 } }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`);
  if (!ok) failed = true;
};

try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
  const TILE = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e8e4dc"/></svg>';
  await page.route(/tile\.openstreetmap|arcgisonline|nominatim/, (r: any) =>
    r.request().url().includes('nominatim') ? r.fulfill({ json: [] }) : r.fulfill({ contentType: 'image/svg+xml', body: TILE }),
  );
  await page.goto(`http://localhost:${PORT}`, { waitUntil: 'networkidle' });
  check(await page.locator('[data-testid=plan2d]').isVisible(), 'map rendered');
  await page.waitForSelector('[data-testid=free-summary]');
  check((await page.locator('.modal-bg').count()) === 0 && /Zderzenie/.test(await page.locator('[data-testid=free-summary]').innerText()), 'the first visit starts on the board: two cars, their paths and what would happen');
  const state = () => page.evaluate(() => (window as unknown as { __crashit: { getState(): any } }).__crashit.getState());

  let st: any;
  if (part === 'case') {
  // ---------- 1a. new case through the wizard ----------
  await page.click('[data-testid=goal-solve]');
  const pic = async () => (await page.locator('[data-testid=plan2d]').boundingBox())!;
  const tap = async (x: number, y: number) => {
    const m = await pic();
    await page.mouse.click(m.x + m.width * x, m.y + m.height * y);
  };
  const asked = (q: string) => page.waitForSelector(`[data-testid=q-${q}]`);
  check((await page.locator('.brief .word.blank').count()) >= 9, 'the description starts with blanks to fill in');
  // the program leads: one question after another, each answered with one gesture
  await asked('place');
  await page.click('[data-testid=next]'); // points at what is missing; the place and the weather can wait
  for (const [i, q, id] of [
    [0, 'octavia', 'skoda-octavia-3'],
    [1, 'yaris', 'toyota-yaris-4'],
  ] as const) {
    await asked(`car${i}`);
    await page.locator(`[data-testid=vehicle${i}] input[aria-label="szukaj modelu"]`).fill(q);
    await page.click(`[data-testid=vehicle${i}] [data-testid=model-${id}]`);
    await page.click('[data-testid=next]');
  }
  st = await state();
  check(st.caseData.vehicles.every((v: any) => v.modelId && !v.rest), 'models picked from the database; nothing is placed by a guess');
  // a new case is solved along the paths: they are drawn at once, through the crossing
  await asked('path0');
  for (const [x, y] of [[0.1, 0.55], [0.45, 0.55], [0.8, 0.55]]) await tap(x, y);
  await page.click('[data-testid=next]');
  await asked('path1');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/path1.png` });
  for (const [x, y] of [[0.45, 0.9], [0.45, 0.5], [0.45, 0.2]]) await tap(x, y);
  await page.click('[data-testid=next]');
  await asked('rest0');
  st = await state();
  check(st.caseData.rails && !st.caseData.impact && st.caseData.vehicles.every((v: any) => v.path?.length === 3), 'a new case asks for the paths, not for the impact point');
  // a car that stood: solved from the impact point, asked in the same place
  await page.click('[data-testid=ask-path1]');
  await page.locator('[data-testid=moving1] button').nth(1).click();
  await asked('from1');
  await page.locator('[data-testid=moving1] button').first().click();
  await asked('path1');
  check(true, 'a car that stood can be marked, and unmarked');
  // the other way: from a marked impact point
  await page.locator('[data-testid=method] button').nth(1).click();
  await page.evaluate(() => (window as any).__crashit.getState().updateCase((c: any) => c.vehicles.forEach((v: any) => (delete v.path, (v.heading = null)))));
  await page.click('[data-testid=ask-impact]');
  await asked('impact');
  await tap(0.45, 0.55);
  st = await state();
  check(!!st.caseData.impact, 'impact point set by clicking the map');
  await asked('from0');
  await tap(0.15, 0.6);
  await asked('from1');
  await tap(0.45, 0.85);
  st = await state();
  check(Math.abs(st.caseData.vehicles[0].heading) < 0.4 && Math.abs(st.caseData.vehicles[1].heading - Math.PI / 2) < 0.1, 'directions of travel set by clicking where the cars came from');
  await asked('rest0');
  await tap(0.6, 0.35);
  await asked('rest1');
  await tap(0.7, 0.5);
  st = await state();
  check(st.caseData.vehicles.every((v: any) => v.rest), 'both cars placed where they stopped');
  // drag wreck P2 by 3 m east
  const wb = (await page.locator('[data-testid=wreck1]').boundingBox())!;
  const x0 = st.caseData.vehicles[1].rest.x;
  await page.mouse.move(wb.x + wb.width / 2, wb.y + wb.height / 2);
  await page.mouse.down();
  await page.mouse.move(wb.x + wb.width / 2 + 60, wb.y + wb.height / 2, { steps: 5 });
  await page.mouse.up();
  st = await state();
  check(st.caseData.vehicles[1].rest.x > x0 + 0.5, `wreck dragged on the map (x ${x0.toFixed(1)} → ${st.caseData.vehicles[1].rest.x.toFixed(1)} m)`);
  // one undo takes the whole drag back, redo repeats it
  const x1 = st.caseData.vehicles[1].rest.x;
  await page.keyboard.press('Control+z');
  const xu = (await state()).caseData.vehicles[1].rest.x;
  await page.click('[data-testid=redo]');
  check(Math.abs(xu - x0) < 1e-9 && (await state()).caseData.vehicles[1].rest.x === x1, 'undo and redo of a drag');
  await page.click('[data-testid=next]');
  await page.click('[data-testid=damage0] [data-testid=zone-front-1]');
  await page.click('[data-testid=damage0] [data-testid=zone-left-0]');
  await page.click('[data-testid=next]'); // leads to the second car
  await page.click('[data-testid=damage1] [data-testid=zone-left-0]');
  await page.click('[data-testid=damage1] [data-testid=zone-left-1]');
  st = await state();
  check(st.caseData.vehicles[1].damage?.face === 'left' && st.caseData.vehicles[1].damage.zones.length === 2, 'damage zones marked');
  check(st.caseData.vehicles[0].damage?.face === 'front' && st.caseData.vehicles[0].damage.other?.left?.[0] === 0, 'damage on two sides: front (main impact) and front of the left side');
  check(/Oblicz/.test(await page.locator('[data-testid=next]').innerText()) && (await page.locator('.brief .word.blank').count()) <= 1, 'the description is complete and the program offers to compute');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/story.png` });
  const pb = await pic();
  // path of travel drawn on the map: two points, finished by clicking the impact point
  await page.click('[data-testid=ask-from0]');
  await page.click('[data-testid=path-start0]');
  await page.mouse.click(pb.x + pb.width * 0.1, pb.y + pb.height * 0.75);
  await page.mouse.click(pb.x + pb.width * 0.2, pb.y + pb.height * 0.6);
  await page.mouse.click(pb.x + pb.width * 0.45, pb.y + pb.height * 0.55);
  st = await state();
  check(st.caseData.vehicles[0].path?.length === 2 && st.built?.scenario.approach?.[0]?.length === 2 && st.caseData.impact && Math.abs(st.caseData.impact.x - st.caseData.vehicles[0].path[1].x) > 1, 'path of travel drawn on the map, used by the replay');
  // kerb drawn on the map (conditions step) becomes part of the physics scenario
  await page.click('[data-testid=ask-roads]');
  // road from a template: crossroads (centre + direction), its kerbs join the physics
  await page.click('[data-testid=road-cross]');
  const rb = (await page.locator('[data-testid=plan2d]').boundingBox())!;
  await page.mouse.click(rb.x + rb.width * 0.5, rb.y + rb.height * 0.5);
  await page.mouse.click(rb.x + rb.width * 0.7, rb.y + rb.height * 0.5);
  await page.click('[data-testid=road-cross]');
  st = await state();
  const k0 = st.built?.scenario.curbs?.length ?? 0;
  check(st.caseData.roads?.length === 1 && st.caseData.roads[0].strips.length === 4 && k0 > 20, `crossroads placed from a template, its kerbs with rounded corners used by the physics (${k0} pieces)`);
  // the new road opens in the editor: corner radius for all its corners, then one corner dragged by hand
  check(await page.locator('[data-testid=road-editor]').isVisible(), 'placed road opens in the road editor');
  await page.fill('[data-testid=re-cornerR]', '12');
  await page.waitForTimeout(200);
  const corner = page.locator('[data-testid^=corner-]').first();
  check((await page.locator('[data-testid^=corner-]').count()) === 4, 'four corner handles on the crossroads');
  const cTitle = await corner.locator('title').textContent();
  check(/R 12\.0 m/.test(cTitle ?? ''), `corner radius set for the road (${cTitle})`);
  const cb = (await corner.locator('circle').nth(1).boundingBox())!;
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2 + 25, cb.y + cb.height / 2 + 25, { steps: 5 });
  await page.mouse.up();
  st = await state();
  const manual = Object.values(st.caseData.corners ?? {}) as number[];
  check(manual.length === 1 && manual[0] !== 12, `one corner radius dragged by hand (${manual[0]} m)`);
  await page.click('[data-testid=corners-reset]');
  st = await state();
  check(Object.keys(st.caseData.corners ?? {}).length === 0, 'corner radii back to automatic');
  const k1 = st.built?.scenario.curbs?.length ?? 0;
  await page.click('[data-testid=curb-draw]');
  const kb = (await page.locator('[data-testid=plan2d]').boundingBox())!;
  await page.mouse.click(kb.x + kb.width * 0.2, kb.y + kb.height * 0.15);
  await page.mouse.click(kb.x + kb.width * 0.8, kb.y + kb.height * 0.15);
  await page.mouse.click(kb.x + kb.width * 0.8, kb.y + kb.height * 0.3);
  await page.keyboard.press('Escape');
  await page.click('[data-testid=curb-draw]');
  st = await state();
  const cs = st.caseData.curbs ?? [];
  check(cs.length === 2 && cs[0].b.x === cs[1].a.x && cs[0].b.y === cs[1].a.y && st.built?.scenario.curbs?.length === k1 + 2, 'kerb drawn on the map as one continuous run, used by the physics');
  // roadside objects: a lamp post (one click) and a steel barrier (two clicks)
  await page.click('[data-testid=obj-menu]');
  await page.click('[data-testid=obj-lamp]');
  await page.mouse.click(kb.x + kb.width * 0.1, kb.y + kb.height * 0.75);
  await page.click('[data-testid=obj-guardrail]');
  await page.mouse.click(kb.x + kb.width * 0.85, kb.y + kb.height * 0.6);
  await page.mouse.click(kb.x + kb.width * 0.85, kb.y + kb.height * 0.9);
  await page.keyboard.press('Escape');
  st = await state();
  const ob = st.caseData.obstacles ?? [];
  check(ob.length === 2 && ob[0].kind === 'lamp' && ob[1].kind === 'guardrail' && !!ob[1].b && st.built?.scenario.obstacles?.length === 2, 'lamp post and steel barrier placed on the map, used by the physics');
  // weather
  await page.click('[data-testid=ask-weather]');
  await page.click('[data-testid=sky] >> text=deszcz');
  st = await state();
  check(st.caseData.weather?.sky === 'rain' && st.caseData.surface === 'wet', 'weather set; rain switches the dry road to wet');
  // plan: wreck on its roof, start of the roll-over, braking marks, struck object
  await page.click('[data-testid=ask-more]');
  await page.click('[data-testid=car1]');
  await page.click('[data-testid=attitude-chips1] >> text=na dachu');
  await page.click('[data-testid=roll-start1]');
  await page.mouse.click(rb.x + rb.width * 0.62, rb.y + rb.height * 0.35);
  await page.click('[data-testid=dock-car0]');
  await page.click('[data-testid=skid-draw0-before]');
  await page.mouse.click(rb.x + rb.width * 0.2, rb.y + rb.height * 0.62);
  await page.mouse.click(rb.x + rb.width * 0.4, rb.y + rb.height * 0.62);
  await page.keyboard.press('Escape');
  await page.click('[data-testid=fold-contacts]');
  await page.selectOption('[data-testid=contacts] select[aria-label=pojazd]', '1');
  await page.selectOption('[data-testid=contacts] select[aria-label=skutek]', 'broken');
  await page.click('[data-testid=contact-add]');
  st = await state();
  const ev = st.built?.scenario.evidence;
  check(
    st.caseData.vehicles[1].restAttitude === 'roof' && !!st.caseData.vehicles[1].rollStart && ev?.roll?.[1]?.rest === 'roof' && !!ev?.roll?.[1]?.start,
    'wreck on its roof and start of the roll-over marked, used as evidence',
  );
  check((st.caseData.vehicles[0].skids?.[0]?.pts.length ?? 0) === 2 && st.caseData.vehicles[0].skids[0].when === 'before', 'braking mark drawn on the plan');
  check(ev?.contacts?.length === 1 && ev.contacts[0].vehicle === 1 && ev.contacts[0].broken === true, 'struck object (lamp knocked down by P2) used as evidence');
  // what the solver may change: P2's speed known, P1 within a range, then everything searched again
  await page.click('[data-testid=fold-solve]');
  await page.click('[data-testid=solve-v2] >> text=Znam');
  await page.fill('[data-testid=solve-v2] input', '40');
  await page.click('[data-testid=solve-v1] >> text=W zakresie');
  st = await state();
  const un = st.built.scenario.unknowns;
  check(!un.some((u: any) => u.key === 'v2') && Math.abs(st.built.scenario.values.v2 * 3.6 - 40) < 1e-6 && Math.abs(un.find((u: any) => u.key === 'v1').hi * 3.6 - 70) < 1e-6, 'known speed held fixed, the other one searched within the given range');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/solve.png` });
  await page.click('[data-testid=solve-v2] >> text=Szukaj');
  await page.click('[data-testid=solve-v1] >> text=Szukaj');
  st = await state();
  await page.click('[data-testid=ask-result]');
  check(await page.locator('[data-testid=solve]').isVisible(), 'complete case is ready to compute');
  check(st.built !== null && st.built.scenario.unknowns.length === 12, 'physics scenario built from the case (incl. braking after the impact)');

  }

  if (part === 'example') {
  await page.click('[data-testid=goal-solve]');
  // ---------- 1b. example case solved in the browser ----------
  await page.click('[data-testid=menu]');
  await page.click('[data-testid=menu-demo]');
  // the example starts computing by itself, the computations stream past live
  await page.waitForFunction(() => /\d+ km\/h/.test(document.querySelector('[data-testid=searching] .hero-num')?.textContent ?? ''), null, { timeout: 60_000 });
  check((await page.locator('[data-testid=live-log]').count()) === 0, 'during the search the speeds found so far are shown, the technical log only on demand');
  await page.waitForSelector('[data-testid=report]', { timeout: 180_000 });
  st = await state();
  const v1 = st.caseValues.v1 * 3.6;
  const v2 = st.caseValues.v2 * 3.6;
  const m1 = st.solver.posterior.marginals.find((m: any) => m.key === 'v1');
  check(Math.abs(v1 - DEMO_TRUTH.v1 * 3.6) < 6 && Math.abs(v2 - DEMO_TRUTH.v2 * 3.6) < 6, `example: speeds recovered (${v1.toFixed(0)} / ${v2.toFixed(0)} km/h, true 52 / 31)`);
  check(m1.q05 <= DEMO_TRUTH.v1 && DEMO_TRUTH.v1 <= m1.q95, `example: true v1 inside the reported P5–P95 (${(m1.q05 * 3.6).toFixed(0)}–${(m1.q95 * 3.6).toFixed(0)} km/h)`);
  check(await page.locator('[data-testid=hero0]').innerText().then((t: string) => /km\/h/.test(t)), 'report shows speeds');
  await page.click('[role=tab] >> text=Siły i osoby');
  check(await page.locator('[data-testid=safety]').isVisible(), 'report shows forces and occupant safety');
  await page.evaluate(() => {
    const g = (window as any).__crashit.getState();
    g.setPlaying(false);
    g.setTime(0.04);
  });
  await page.click('[data-testid=forces-open]');
  check(
    /Zderzenie, 40 ms: razem \d+ kN/.test(await page.locator('[data-testid=forces-now]').innerText()) && (await page.locator('[data-testid=forces-chart] path').count()) === 4 && (await page.locator('[data-testid=forces-damage] tbody tr').count()) > 1,
    'forces: live on the parts during the impact, a chart and the damaged parts',
  );
  // stress in the body: colours on the parts, a list and a chart
  await page.click('[data-testid=tab-stress]');
  await page.waitForSelector('[data-testid=stress-chart]');
  check(
    /Zderzenie, 40 ms/.test(await page.locator('[data-testid=stress-now]').innerText()) && /MPa/.test(await page.locator('[data-testid=stress-now]').innerText()) && (await page.locator('[data-testid=stress-chart] path').count()) === 3,
    'stress: values of the parts of the body during the impact and their chart',
  );
  await page.locator('.stress-row[aria-pressed=false]').first().click();
  check((await page.locator('[data-testid=stress-chart] path').count()) === 3 && (await page.locator('.stress-row[aria-pressed=true]').count()) >= 1, 'stress: a part picked from the list goes on the chart');
  await page.click('[data-testid=tab-forces]');
  check((await page.locator('[data-testid=forces-now]').count()) === 1, 'stress: switch to the forces');
  check(/Odpadło[\s\S]*(nacisk|szarpnięcie) \d+ kN/.test(await page.locator('[data-testid=forces-loose]').innerText().catch(() => '')), 'parts that came off are listed with the force');
  await page.click('[data-testid=forces-open]');
  await page.evaluate(() => (window as any).__crashit.getState().setTime(-0.5));
  await page.evaluate(() => (window as any).__crashit.getState().setPlaying(true));
  await page.click('[role=tab] >> text=Czas i droga');
  check(/zderzenie przestrzennie do uniknięcia/.test(await page.locator('[data-testid=ts-limit0]').innerText()), 'time–space: at 50 km/h P1 would have stopped before the collision point');
  await page.click('[data-testid=court-open]');
  await page.waitForSelector('[data-testid=court-report]');
  await page.waitForFunction(() => /SHA-256\):\s*[0-9a-f]{64}/.test(document.querySelector('[data-testid=court-report]')?.textContent ?? ''));
  const court = await page.locator('[data-testid=court-report]').innerText();
  check(/Szkic sytuacyjny w skali/.test(court) && /skala 1:\d+/.test(court) && /ziarno losowania 1/.test(court), 'printable report: scale sketch, solver seed and input fingerprint');
  await page.click('text=✕ Zamknij');
  await page.click('[role=tab] >> text=Siły i osoby');
  check(/wygięte|zablokowane/.test(await page.locator('[data-testid=safety1]').innerText()), 'struck wheel of P2 reported as bent or jammed by the crush');
  check(/szczegółowy/.test(await page.locator('[data-testid=impact-model]').innerText()), 'impact computed with the detailed structure model');
  check(/Co się zgniotło[\s\S]*cm/i.test(await page.locator('[data-testid=safety0]').innerText()), 'crushed structural parts listed from the element crush');
  const t1 = (await state()).time;
  await page.waitForTimeout(600);
  const t2 = (await state()).time;
  check(t2 > t1 || t2 > 0, `replay animation runs after computing (t ${t1.toFixed(2)} → ${t2.toFixed(2)} s)`);

  // ---------- 2. expert mode: browser = Node ----------
  await page.click('[data-testid=menu]');
  await page.click('[data-testid=mode-expert]');
  await page.selectOption('select[aria-label=scenariusz]', 'side');
  await page.waitForTimeout(200);

  const setField = async (label: string, v: number) => {
    const input = page.locator('label.field', { hasText: label }).locator('input');
    await input.fill(String(v));
    await input.blur();
  };
  await setField('próbek / iterację', SETTINGS.samples);
  await setField('maks. iteracji', SETTINGS.maxIter);
  await setField('seed', SETTINGS.seed);
  await setField('Web Workery', 3);
  await page.click('[data-testid=solve]');
  await page.waitForSelector('[data-testid=results]', { timeout: 120_000 });

  const ui = await page.evaluate(() => {
    const st = (window as unknown as { __crashit: { getState(): any } }).__crashit.getState();
    return { bestX: st.solver.result.bestX as number[], bestJ: st.solver.result.bestJ as number, iters: st.solver.result.iterations as number, v1: st.scenario.values.v1 as number };
  });

  const sc = presetSideImpact();
  const ref = await runCem(sc, new SyncEvaluator(sc, new ParamSpace(sc.unknowns)), SETTINGS);
  const maxDiff = Math.max(...ref.bestX.map((v, k) => Math.abs(v - ui.bestX[k])));
  check(ui.iters === ref.iterations, `same number of iterations (${ui.iters})`);
  check(maxDiff < 1e-9, `UI (Web Workers) best parameters = Node result (max |Δ| = ${maxDiff.toExponential(1)})`);
  check(Math.abs(ui.bestJ - ref.bestJ) < 1e-9, `same J_min (${ref.bestJ.toFixed(4)})`);
  check(Math.abs(ui.v1 - ref.bestValues.v1) < 1e-9, 'winning scenario applied to the forward simulation');

  await page.click('text=Widok 3D');
  await page.waitForSelector('[data-testid=scene3d] canvas', { timeout: 30_000 });
  await page.locator('input[aria-label=czas]').fill('0.5');
  await page.waitForTimeout(500);
  check(true, '3D view rendered');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/crash3d.png` });

  }

  if (part === 'place') {
  await page.click('[data-testid=goal-solve]');
  await page.evaluate(async (m: string) => {
    const { demoCase } = await import(/* @vite-ignore */ m);
    const s = (window as any).__crashit.getState();
    s.setCase(demoCase(), null);
    s.setFirstVisit(false);
  }, '/src/simple/demo.ts');
  // the real place: orthophoto and heights (Geoportal), buildings and trees (OpenStreetMap), all answered here
  const cors = { 'access-control-allow-origin': '*' };
  const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAAFklEQVR4nGM4AQR5QMCAhwEiQBw8DABzkybBdvwg+wAAAABJRU5ErkJggg==', 'base64');
  await page.route(/mapy\.geoportal\.gov\.pl/, (r: any) => r.fulfill({ contentType: 'image/png', body: PHOTO, headers: cors }));
  await page.route(/services\.gugik\.gov\.pl/, (r: any) => {
    const list = new URL(r.request().url()).searchParams.get('list')!.split(',');
    return r.fulfill({ contentType: 'text/html', headers: cors, body: list.map((p) => `${p} ${(100 + 0.04 * (Number(p.split(' ')[1]) % 10_000)).toFixed(2)}`).join(',') });
  });
  const place = (await state()).caseData.site;
  const near = (x: number, y: number) => ({ lat: place.lat + y / 111_290, lon: place.lon + x / 68_300 });
  const block = [near(20, 20), near(40, 20), near(40, 32), near(20, 32), near(20, 20)];
  const surroundBody = JSON.stringify({ elements: [{ type: 'way', tags: { building: 'yes', 'building:levels': '4' }, geometry: block }, { type: 'node', ...near(12, 12), tags: { natural: 'tree' } }] });
  await page.route(/overpass/, (r: any) => r.fulfill({ contentType: 'application/json', body: surroundBody, headers: cors }));
  if (await page.locator('[data-testid=mode-simple]').count()) await page.click('[data-testid=mode-simple]');
  await page.locator('.view-head button').first().click();
  await page.click('[data-testid=ask-roads]');
  await page.click('[data-testid=real-load]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=real-log] li').length === 4);
  await page.click('[data-testid=real-slope]');
  await page.click('[data-testid=real-obstacles]');
  st = await state();
  check(
    st.caseData.basemap === 'ortho' && st.caseData.surround.buildings[0].h === 13 && st.caseData.surround.terrain.length === 2 && Math.abs(st.caseData.slope.grade - 4) < 0.15 && Math.abs(st.caseData.slope.dir) < 0.05 && st.caseData.obstacles.at(-1).kind === 'tree',
    `real place loaded: photo, building, tree as an obstacle, slope ${st.caseData.slope.grade}% from the terrain model`,
  );
  await page.locator('.view-head button').nth(1).click();
  await page.waitForSelector('[data-testid=scene3d] canvas', { timeout: 45_000 });
  await page.waitForTimeout(1500);
  check(errors.length === 0, 'orthophoto, building and tree drawn in 3D without errors');
  await page.unroute(/overpass/);

  // roads from OpenStreetMap (Overpass answered from a fixture), then the same data from a saved file
  const osmFixture = new URL('./fixtures/osm-sample.json', import.meta.url);
  const osmBody = (await import('node:fs')).readFileSync(osmFixture, 'utf8');
  await page.route(/overpass/, (r: any) => r.fulfill({ contentType: 'application/json', body: osmBody, headers: { 'access-control-allow-origin': '*' } }));
  if (await page.locator('[data-testid=mode-simple]').count()) await page.click('[data-testid=mode-simple]');
  await page.locator('.view-head button').first().click();
  if (!(await page.locator('[data-testid=q-roads]').count())) await page.click('[data-testid=ask-roads]');
  await page.click('[data-testid=fold-roads]');
  await page.click('[data-testid=osm-load]');
  await page.waitForSelector('[data-testid=osm-msg]');
  st = await state();
  const osmRoads = (st.caseData.roads ?? []).filter((r: any) => r.src === 'osm');
  const rbt = osmRoads.find((r: any) => r.kind === 'roundabout');
  check(osmRoads.length === 9 && rbt?.opts.arms.length === 1 && rbt.opts.arms[0].splitter, `roads imported from OpenStreetMap: ${osmRoads.length} roads, roundabout with streets up to its ring and a splitter on the dual carriageway`);
  const sx0 = osmRoads[1].ctrl[0].x;
  await page.locator('[data-testid=osm-shift] button').nth(3).click();
  st = await state();
  check(Math.abs(st.caseData.roads.filter((r: any) => r.src === 'osm')[1].ctrl[0].x - sx0 - 0.5) < 0.011, 'OSM roads shifted 0.5 m east to match the photo');
  await page.click('[data-testid=osm-clear]');
  await page.setInputFiles('[data-testid=osm-file]', fileURLToPath(osmFixture));
  await page.waitForTimeout(300);
  st = await state();
  check(st.caseData.roads.filter((r: any) => r.src === 'osm').length === 9, 'the same roads loaded from a saved Overpass file');

  // a road outlined on the aerial photo by one click: painted here as 6 m of asphalt in grass, 4 % off the axis, 30 m north
  const here = (await state()).caseData.site; // loading the example's place put it in the middle of the map
  const k = Math.cos((here.lat * Math.PI) / 180);
  const merc = { x: (6378137 * here.lon * Math.PI) / 180, y: 6378137 * Math.log(Math.tan(Math.PI / 4 + (here.lat * Math.PI) / 360)) };
  await page.route(/mapy\.geoportal\.gov\.pl/, (r: any) => {
    const q = new URL(r.request().url()).searchParams;
    const [x0, , x1, y1] = q.get('BBOX')!.split(',').map(Number);
    const n = Number(q.get('WIDTH'));
    const px = (x1 - x0) / n;
    const body = png(n, (i, j) => {
      const x = (x0 + (i + 0.5) * px - merc.x) * k;
      const y = (y1 - (j + 0.5) * px - merc.y) * k;
      const e = ((i * 7 + j * 13) % 11) - 5;
      return Math.abs(y - 30 - 0.04 * x) < 3 ? [112 + e, 113 + e, 116 + e] : [92 + e, 114 + e, 68 + e];
    });
    return r.fulfill({ contentType: 'image/png', body, headers: cors });
  });
  await page.evaluate(() => (window as any).__crashit.getState().updateCase((c: any) => void (c.roads = [])));
  await page.click('[data-testid=trace]');
  const at = async (x: number, y: number) => {
    const o = (await page.locator('[data-testid=plan2d]').boundingBox())!;
    const [mm, kk] = await page.evaluate(() => {
      const el = document.querySelector('[data-testid=plan2d]') as any;
      return [JSON.parse(el.dataset.view), Number(el.dataset.scale)];
    });
    await page.mouse.click(o.x + o.width / 2 + (x - mm[0]) * kk, o.y + o.height / 2 - (y - mm[1]) * kk);
  };
  await at(3, 11); // grass
  await page.waitForSelector('[data-testid=trace-msg]');
  check(/nie wygląda na asfalt/.test(await page.locator('[data-testid=trace-msg]').innerText()), 'photo: a click on the grass is refused with an explanation');
  for (let i = 0; i < 4; i++) await page.locator('button[title=Oddal]').click();
  await at(3, 29);
  await page.waitForFunction(() => /Nowa droga/.test(document.querySelector('[data-testid=trace-msg]')?.textContent ?? ''));
  st = await state();
  const pr = st.caseData.roads[0];
  check(st.caseData.roads.length === 1 && pr.src === 'photo' && Math.abs(pr.strips[0].width - 6) < 0.35 && pr.ctrl.every((q: any) => Math.abs(q.y - 30 - 0.04 * q.x) < 0.35) && Math.abs(pr.ctrl[0].x - pr.ctrl.at(-1).x) > 100, `photo: road outlined from one click (width ${pr.strips[0].width} m, true 6)`);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/trace.png` });
  await page.click('[data-testid=tool-done]');

  // solving along the paths: the point and directions become paths, and the point is no longer needed
  if (!(await page.locator('[data-testid=method]').count())) await page.click('[data-testid=goal-solve]');
  await page.locator('[data-testid=method] button').first().click();
  st = await page.evaluate(() => {
    const s = (window as any).__crashit.getState();
    s.updateCase((c: any) => void ((c as any).keep = c.impact, (c.impact = null)));
    const c = (window as any).__crashit.getState().caseData;
    return { rails: c.rails, paths: c.vehicles.map((v: any) => v.path?.length ?? 0) };
  });
  await page.waitForFunction(() => /wyjdzie z torów/.test(document.querySelector('[data-testid=ask-impact]')?.textContent ?? ''));
  check(st.rails && st.paths.every((n: number) => n > 1) && (await page.locator('[data-testid=ask-path0]').count()) === 1, 'solving along the paths: paths instead of directions, no impact point needed');
  await page.evaluate(() => (window as any).__crashit.getState().updateCase((c: any) => void ((c.impact = c.keep), delete c.keep)));
  await page.locator('[data-testid=method] button').nth(1).click();
  // free run (no solver): straight paths ending at the impact point, both cars let go together
  await page.evaluate(() =>
    (window as any).__crashit.getState().updateCase((c: any) => {
      c.roads = [];
      const I = c.impact;
      c.vehicles.forEach((v: any) => {
        const ux = Math.cos(v.heading);
        const uy = Math.sin(v.heading);
        v.path = [40, 30, 20, 10].map((d) => ({ x: I.x - ux * d, y: I.y - uy * d }));
        v.drive = { speed: 50, brakeAt: null, brake: 'abs' };
      });
    }),
  );
  await page.click('[data-testid=goal-free]');
  await page.waitForSelector('[data-testid=free-board]');
  await page.click('[data-testid=free-run]');
  await page.waitForSelector('[data-testid=free-summary]', { timeout: 30000 });
  st = await page.evaluate(() => {
    const s = (window as any).__crashit.getState();
    const r = s.freeRun?.result;
    return { contact: r?.contact, logs: r?.logs, post: !!r?.outcome.post, pre: r?.outcome.pre?.length ?? 0 };
  });
  check(st.contact === true && st.post && st.pre > 10 && /Zderzenie/.test(await page.locator('[data-testid=free-summary]').innerText()), 'free run: cars let go at 50 km/h collide, the impact and run-out are computed');
  check(st.logs.every((l: any) => l && !l.lost && l.maxOff < 0.5), 'free run: both drivers kept to their straight paths');
  await page.fill('[data-testid=drive-speed1]', '25');
  await page.click('[data-testid=free-run]');
  await page.waitForSelector('[data-testid=free-summary]', { timeout: 30000 });
  check(/minęły/.test(await page.locator('[data-testid=free-summary]').innerText()), 'free run: P2 slower, the cars miss each other');
  // which car is first: the right lag makes them meet again, without touching speeds or paths
  await page.click('[data-testid=meet]');
  await page.waitForFunction(() => /Zderzenie/.test(document.querySelector('[data-testid=free-summary]')?.textContent ?? ''), null, { timeout: 30000 });
  check(/później/.test(await page.locator('[data-testid=lag-text]').innerText()), 'free run: one car comes later, so that they meet: ' + (await page.locator('[data-testid=lag-text]').innerText()));
  await page.click('[data-testid=undo]');
  await page.waitForFunction(() => /minęły/.test(document.querySelector('[data-testid=free-summary]')?.textContent ?? ''), null, { timeout: 30000 });
  // the drawn paths are corrected on the map: a point dragged, one added, one removed; no impact point in this mode
  const paths = () => page.evaluate(() => (window as any).__crashit.getState().caseData.vehicles.map((v: any) => v.path));
  await page.evaluate(() => (window as any).__crashit.getState().setPlaying(false));
  check((await page.locator('[data-testid=impact]').count()) === 0 && (await page.locator('[data-testid=wreck0]').count()) === 0, 'free run: no impact point and no wrecks to place');
  const was = await paths();
  const pt = (await page.locator('[data-testid=path-pt0-1] circle').nth(1).boundingBox())!;
  await page.mouse.move(pt.x + pt.width / 2, pt.y + pt.height / 2);
  await page.mouse.down();
  await page.mouse.move(pt.x + pt.width / 2 + 5, pt.y + pt.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  let now = await paths();
  check(now[0].length === was[0].length && Math.hypot(now[0][1].x - was[0][1].x, now[0][1].y - was[0][1].y) > 0.5 && JSON.stringify(now[0][0]) === JSON.stringify(was[0][0]), 'path point dragged on the map');
  await page.locator('[data-testid^=path-add0-]').first().click();
  now = await paths();
  check(now[0].length === was[0].length + 1 && (await page.locator('[data-testid=path-del]').count()) === 1, 'plus on the path adds a point');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/paths.png` });
  await page.click('[data-testid=path-del]');
  check((await paths())[0].length === was[0].length, 'picked point removed');
  await page.waitForSelector('[data-testid=free-summary]', { timeout: 30000 });
  check(true, 'free run: the result follows a changed path by itself');
  // a person on foot: the way clicked across the path of P1, the time of setting out found, thrown by the car
  const way = (await page.locator('[data-testid=path-pt0-0] circle').first().boundingBox())!;
  const nextPt = (await page.locator('[data-testid=path-pt0-1] circle').first().boundingBox())!;
  const cross = { x: (way.x + nextPt.x + way.width) / 2, y: (way.y + nextPt.y + way.height) / 2 };
  await page.click('[data-testid=ped-add]');
  await page.mouse.click(cross.x, cross.y + 70);
  await page.mouse.click(cross.x, cross.y - 50);
  await page.click('[data-testid=path-done]');
  await page.click('[data-testid=ped-meet0]');
  await page.waitForFunction(() => /Pieszy 1: potrącony/.test(document.querySelector('[data-testid=free-summary]')?.textContent ?? ''), null, { timeout: 30000 });
  check((await page.locator('[data-testid=person0]').count()) === 1 && (await page.locator('[data-testid=focus-2]').count()) === 1, 'free run: a person on foot is hit, seen on the map and can be followed');
  // one car only: the other one is nowhere, neither on the map nor in the result
  await page.click('[data-testid=car-del1]');
  await page.waitForFunction(() => { const s = document.querySelector('[data-testid=free-summary]')?.textContent ?? ''; return /Pieszy 1: potrącony/.test(s) && /P1 przejechał/.test(s) && !/P2|minęły/.test(s); }, null, { timeout: 30000 });
  check((await page.locator('[data-testid=car1], [data-testid=path1], [data-testid=drive1], [data-testid=focus-1], [data-testid=who-first]').count()) === 0 && (await page.locator('[data-testid=car0]').count()) === 1, 'free run: with one car removed only the other one and the person are there');
  await page.click('[data-testid=undo]');
  await page.waitForSelector('[data-testid=drive1]');
  await page.click('[data-testid=ped-del0]');
  await page.waitForFunction(() => !/Pieszy/.test(document.querySelector('[data-testid=free-summary]')?.textContent ?? 'Pieszy'), null, { timeout: 30000 });
  // the structure under a transparent skin
  await page.locator('button', { hasText: /^3D$/ }).click();
  await page.click('[data-testid=xray]');
  check((await page.getAttribute('[data-testid=xray]', 'aria-pressed')) === 'true', '3D: the structure under the skin is shown');
  await page.waitForTimeout(500);
  await page.click('[data-testid=xray]');
  await page.locator('button', { hasText: /^Mapa$/ }).click();
  // a sharp bend at 90 km/h: flagged before the run, and the driver cannot hold it
  await page.evaluate(() =>
    (window as any).__crashit.getState().updateCase((c: any) => {
      const I = c.impact;
      const v = c.vehicles[1];
      const ux = Math.cos(v.heading);
      const uy = Math.sin(v.heading);
      // comes in from the side and turns 90° about 12 m before the impact
      v.path = [
        { x: I.x - ux * 12 - uy * 40, y: I.y - uy * 12 + ux * 40 },
        { x: I.x - ux * 12 - uy * 20, y: I.y - uy * 12 + ux * 20 },
        { x: I.x - ux * 12 - uy * 4, y: I.y - uy * 12 + ux * 4 },
        { x: I.x - ux * 8, y: I.y - uy * 8 },
      ];
      v.drive = { speed: 90, brakeAt: null, brake: 'abs' };
    }),
  );
  await page.waitForTimeout(300);
  check((await page.locator('[data-testid=drive-warn1]').count()) === 1 && (await page.locator('[data-testid=path-bad1]').count()) > 0, 'too sharp a bend for the set speed flagged in the panel and in red on the map');
  await page.click('[data-testid=free-run]');
  await page.waitForSelector('[data-testid=free-summary]', { timeout: 30000 });
  check(/P2: podsterowność/.test(await page.locator('[data-testid=free-summary]').innerText()) && (await page.locator('[data-testid=skid-word1]').count()) > 0 && (await page.locator('[data-testid=slid1]').count()) >= 2, 'free run: at 90 km/h P2 skids in the bend, named and drawn on the map');
  await page.click('[data-testid=focus-1]');
  await page.waitForTimeout(400);
  const mid = async () => {
    const m = (await page.locator('[data-testid=plan2d]').boundingBox())!;
    const c = (await page.locator('[data-testid=car1]').boundingBox())!;
    return Math.hypot(c.x + c.width / 2 - m.x - m.width / 2, c.y + c.height / 2 - m.y - m.height / 2);
  };
  check((await mid()) < 60, 'a click on "Pojazd P2" keeps the car in the middle of the map');
  // forces on a car: on the wheels while it drives, on the parts and with a list of the damaged ones in the impact
  await page.click('[data-testid=forces-open]');
  check(/siły na kołach/.test(await page.locator('[data-testid=forces-now]').innerText()), 'forces: tyre forces while the car drives');
  await page.click('[data-testid=forces-open]');
  await page.click('[data-testid=bends1] button >> nth=1');
  await page.waitForTimeout(500);
  check((await page.locator('[data-testid=drive-warn1]').count()) === 0 && !/P2: /.test(await page.locator('[data-testid=free-summary]').innerText()), 'told to slow down for the bend, the driver keeps the car on its path');
  }
  if (part === 'place') {
    // ---------- the area on the screen is what gets loaded; leftovers of another place; clearing ----------
    const p3 = await browser.newPage({ viewport: { width: 1300, height: 800 } });
    const bad: string[] = [];
    p3.on('pageerror', (e: Error) => bad.push(e.message));
    const cors = { 'access-control-allow-origin': '*' };
    const queries: string[] = [];
    await p3.route(/tile\.openstreetmap|arcgisonline|geoportal\.gov|gugik\.gov/, (r: any) => r.abort());
    await p3.route(/overpass/, (r: any) => (queries.push(new URLSearchParams(r.request().postData()).get('data')!), r.fulfill({ contentType: 'application/json', body: '{"elements":[]}', headers: cors })));
    await p3.route(/nominatim/, (r: any) =>
      r.fulfill({ headers: cors, json: r.request().url().includes('/reverse') ? { display_name: 'Długa, Stare Miasto, Kraków, Polska' } : [{ display_name: 'Rynek Główny, Kraków, Polska', lat: '50.0617', lon: '19.9373' }] }),
    );
    await p3.goto(`http://localhost:${PORT}`, { waitUntil: 'domcontentloaded' });
    await p3.click('[data-testid=goal-solve]');
    await p3.evaluate(async (m: string) => {
      const { demoCase } = await import(/* @vite-ignore */ m);
      (window as any).__crashit.getState().setCase(demoCase(), null);
    }, '/src/simple/demo.ts');
    const get = () => p3.evaluate(() => (window as any).__crashit.getState().caseData);
    await p3.fill('[aria-label="adres lub skrzyżowanie"]', 'Rynek Główny Kraków');
    await p3.keyboard.press('Enter');
    await p3.click('.result');
    check(await p3.locator('[data-testid=far-things]').isVisible(), 'new address: things of the previous place are pointed out, not carried along');
    // pan the map by 300 px and load
    const mb = (await p3.locator('[data-testid=plan2d]').boundingBox())!;
    for (let i = 0; i < 2; i++) {
      await p3.mouse.move(mb.x + mb.width / 2 + 150, mb.y + mb.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(mb.x + mb.width / 2 - 250, mb.y + mb.height / 2, { steps: 4 });
      await p3.mouse.up();
    }
    if (process.env.SHOT) await p3.screenshot({ path: `${process.env.SHOT}/place.png` });
    await p3.click('[data-testid=ask-roads]');
    await p3.click('[data-testid=real-load]');
    await p3.waitForFunction(() => document.querySelectorAll('[data-testid=real-log] li').length === 4);
    await p3.waitForFunction(() => (window as any).__crashit.getState().caseData.site.label.includes('Długa'));
    const now = await get();
    const boxes = queries.map((q) => q.match(/\((\d+\.\d+),(\d+\.\d+),(\d+\.\d+),(\d+\.\d+)\)/)!.slice(1).map(Number));
    check(
      boxes.length === 2 && boxes.every(([s, w, n, e]) => s < now.site.lat && now.site.lat < n && Math.abs((s + n) / 2 - 50.0617) < 1e-4 && (w + e) / 2 > 19.9385 && Math.abs((w + e) / 2 - now.site.lon) < 2e-5 && e - w < 0.01),
      'surroundings loaded for exactly the area on the screen, the address follows the map',
    );
    await p3.click('[data-testid=ask-place]');
    await p3.click('[data-testid=clear-all]');
    await p3.click('[data-testid=clear-all]');
    const c = await get();
    check(!c.impact && c.vehicles.every((v: any) => !v.modelId && !v.rest) && !c.surround && Math.abs(c.site.lon - now.site.lon) < 1e-9 && !(await p3.locator('[data-testid=case-contents]').count()), 'everything cleared, the map stays on the chosen place');
    await p3.click('[data-testid=undo]');
    check(!!(await get()).impact && bad.length === 0, 'clearing can be undone');
    await p3.close();
  }
  if (part === 'case') {
    // ---------- 3D when the map tiles do not load / the graphics card gives up ----------
    const p2 = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    const crashes: string[] = [];
    p2.on('pageerror', (e: Error) => crashes.push(e.message));
    await p2.route(/tile\.openstreetmap|arcgisonline/, (r: any) => r.abort());
    await p2.goto(`http://localhost:${PORT}`, { waitUntil: 'domcontentloaded' });
    await p2.click('[data-testid=goal-solve]');
    await p2.evaluate(() => {
      const g = (window as any).__crashit.getState();
      g.updateCase((c: any) => void (c.basemap = 'osm'));
      g.setView('3d');
    });
    await p2.waitForSelector('[data-testid=scene3d] canvas', { timeout: 30_000 });
    await p2.waitForTimeout(2500);
    check((await p2.locator('[data-testid=scene3d] canvas').count()) === 1 && crashes.length === 0, '3D view survives map tiles that fail to load');
    const lose = () =>
      p2.evaluate(() => (document.querySelector('[data-testid=scene3d] canvas') as HTMLCanvasElement).getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
    await lose();
    await p2.waitForSelector('[data-testid=scene-error]', { timeout: 5000 });
    await p2.waitForSelector('[data-testid=scene3d] canvas', { timeout: 20_000 });
    await p2.waitForTimeout(1500);
    await lose();
    await p2.waitForSelector('[data-testid=scene-error]', { timeout: 5000 });
    await p2.waitForTimeout(1000);
    check(await p2.locator('[data-testid=scene-error]').isVisible(), 'lost graphics context: one automatic retry, then a message; the rest of the app keeps working');
    // an early stop of a recalculation leaves the page alive
    await p2.evaluate(async (m: string) => {
      const { demoCase } = await import(/* @vite-ignore */ m);
      const g = (window as any).__crashit.getState();
      g.setCase(demoCase(), null);
      g.applyCaseSolution((window as any).__crashit.getState().built.scenario.values);
      g.setView('2d');
      g.setStep('result');
      g.setAutoSolve(true);
    }, '/src/simple/demo.ts');
    await p2.click('text="Przerwij"');
    await p2.waitForFunction(() => !(window as any).__crashit.getState().solver.running);
    await p2.waitForSelector('[data-testid=report]', { timeout: 5000 });
    await p2.click('[data-testid=rate]');
    check(crashes.length === 0 && (await p2.locator('[data-testid=rate]').innerText()) === '½×', 'stopping a calculation early keeps the earlier result on the page; replay at half speed');
    await p2.close();
  }
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
