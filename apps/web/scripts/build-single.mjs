/**
 * Builds the whole app into ONE self-contained HTML file (JS, CSS and the solver Web Worker inlined) for hosts that
 * can only show a single page, e.g. Streamlit (components.html). Output: streamlit/crashit.html at the repo root.
 * Usage: pnpm build:single
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, '..', '..', 'streamlit', 'crashit.html');
execSync('npx vite build -c vite.single.config.ts', { cwd: web, stdio: 'inherit' });

const dist = join(web, 'dist-single');
const assets = readdirSync(join(dist, 'assets'));
const pick = (re) => {
  const f = assets.filter((a) => re.test(a));
  if (f.length !== 1) throw new Error(`expected one asset matching ${re}, found ${f.join(', ') || 'none'}`);
  return readFileSync(join(dist, 'assets', f[0]), 'utf8');
};
const noClose = (s) => s.replace(/<\/script/gi, '<\\/script');

let js = pick(/^index-.*\.js$/);
const css = pick(/^index-.*\.css$/);
const worker = pick(/^eval\.worker-.*\.js$/);

// the worker is created from a URL next to the bundle — point it to a blob with the inlined worker code instead
const workerRef = /new URL\(new URL\(`eval\.worker-[^`]+`,import\.meta\.url\)\.href,``\+import\.meta\.url\)/g;
const hits = js.match(workerRef)?.length ?? 0;
if (hits !== 1) throw new Error(`worker reference not found exactly once (${hits})`);
js = js.replace(workerRef, 'globalThis.__crashitWorkerUrl');

const html = `<!doctype html>
<html lang="pl" data-theme="light">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>CrashIt — rekonstrukcja wypadków</title>
<style>${css}</style>
<script>globalThis.__crashitWorkerUrl = URL.createObjectURL(new Blob([${noClose(JSON.stringify(worker))}], { type: 'text/javascript' }));</script>
<script type="module">${noClose(js)}</script>
</head>
<body><div id="root"></div></body>
</html>
`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`single-file build: ${out} (${(html.length / 1024 / 1024).toFixed(2)} MB)`);
