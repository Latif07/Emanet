// Runs every test and measures line coverage of src/ and public/ together (Node and Chromium V8 data).
// Fails when a test fails or when less than MIN percent of the lines run.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import MCR from 'monocart-coverage-reports';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), OUT = join(ROOT, 'coverage'), RAW = join(OUT, 'raw');
const MIN = 90;
const SUITES = process.argv.length > 2 ? process.argv.slice(2) : ['test/e2e.mjs', 'test/api.mjs', 'test/ui.mjs'];
rmSync(OUT, { recursive: true, force: true }); mkdirSync(RAW, { recursive: true });
for (const s of SUITES) {
  console.log(`\n== ${s}`);
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', s], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, LOCAL_WORKER: '1', NODE_V8_COVERAGE: RAW, BROWSER_COVERAGE: RAW } });
  if (r.status !== 0) { console.error(`${s} failed`); process.exit(1); }
}

const own = (url) => ['src/', 'public/'].some((d) => url.startsWith(pathToFileURL(join(ROOT, d)).href)) && url.endsWith('.js');
const report = MCR({ outputDir: join(OUT, 'report'), reports: ['v8', 'console-details', 'json-summary'], logging: 'error', all: { dir: [join(ROOT, 'src'), join(ROOT, 'public')], filter: { '**/*.js': true } } });
for (const file of readdirSync(RAW)) {
  const data = JSON.parse(readFileSync(join(RAW, file), 'utf8'));
  // the browser's scripts are served from public/
  const local = (url) => url.startsWith('http://127.0.0.1:') ? pathToFileURL(join(ROOT, 'public', new URL(url).pathname)).href : url;
  const list = (data.result || data).map((e) => ({ ...e, url: local(e.url) })).filter((e) => own(e.url)).map((e) => ({ url: e.url, functions: e.functions, source: readFileSync(fileURLToPath(e.url), 'utf8') }));
  // one by one: a page that was loaded many times has many entries per script, and they must be merged
  for (const e of list) await report.add([e]);
}
const { summary } = await report.generate();
console.log(`\nLine coverage of src/ + public/: ${summary.lines.pct}% (minimum ${MIN}%)`);
if (!(summary.lines.pct >= MIN)) process.exit(1);
