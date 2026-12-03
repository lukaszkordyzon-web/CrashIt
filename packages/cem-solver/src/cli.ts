/* Usage: pnpm solve [side|frontal|rear|path/to/scenario.json] [--seed N] [--samples N] */
import { readFileSync } from 'node:fs';
import { kmh, PRESETS, type Scenario } from '@crashit/physics-core';
import { computePosterior, ParamSpace, runCem, SyncEvaluator } from './index';

const args = process.argv.slice(2);
const opt = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const target = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a)) ?? 'side';
const preset = PRESETS.find((p) => p.id === target);
const sc: Scenario = preset ? preset.make() : JSON.parse(readFileSync(target, 'utf8'));

const t0 = performance.now();
const res = await runCem(sc, new SyncEvaluator(sc, new ParamSpace(sc.unknowns)), {
  seed: opt('seed', 1),
  samples: opt('samples', 500),
  onProgress: (p) => process.stderr.write(`iter ${String(p.iter).padStart(2)}  J_best=${p.bestJ.toFixed(3)}  J_elite=${p.eliteMeanJ.toFixed(3)}\n`),
});
const post = computePosterior(res);
const fmt = (key: string, v: number) => (key.startsWith('v') ? `${kmh(v).toFixed(1)} km/h` : v.toFixed(3));
console.log(`\n${sc.name}: ${res.stopReason} after ${res.iterations} iterations, ${res.evaluations} simulations, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log(`J_min = ${res.bestJ.toFixed(3)}, ESS = ${post.ess.toFixed(0)}`);
console.table(
  post.marginals.map((m) => ({
    param: m.key,
    best: fmt(m.key, m.best),
    P5: fmt(m.key, m.q05),
    P50: fmt(m.key, m.q50),
    P95: fmt(m.key, m.q95),
    truth: sc.truth ? fmt(m.key, sc.truth[m.key as keyof typeof sc.truth]) : '-',
  })),
);
