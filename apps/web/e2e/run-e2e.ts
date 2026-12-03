/**
 * End-to-end check (Etap 3 acceptance): the browser app — CEM coordinator + Web Worker pool — must give
 * the same result as the Node evaluator for the same scenario and seed.
 * Usage: pnpm e2e   (starts Vite itself; uses the pre-installed Chromium/Playwright)
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ParamSpace, runCem, SyncEvaluator } from '@crashit/cem-solver';
import { presetSideImpact } from '@crashit/physics-core';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
// Pre-installed in the environment (not a project dependency) — loaded untyped.
const { chromium } = require('playwright');

const SETTINGS = { samples: 120, maxIter: 6, seed: 7 };
const root = fileURLToPath(new URL('..', import.meta.url));

const server = await createServer({ root, configFile: `${root}/vite.config.ts`, server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
let failed = false;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`);
  if (!ok) failed = true;
};

try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('http://localhost:5199', { waitUntil: 'networkidle' });
  check(await page.locator('[data-testid=plan2d]').isVisible(), 'plan 2D rendered');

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
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
