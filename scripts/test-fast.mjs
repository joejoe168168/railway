// Runs the whole test suite in parallel shards: `npm run test:fast`.
// The browser tests (tests/smoke.test.mjs and friends) draw 3D without a graphics card, so they are slow and
// use a lot of CPU: each is its own job, longest first, and only a few browsers run at a time.
// Nothing is skipped: every test file and every test name runs exactly once. A browser test that fails is
// run once more on its own at the end; it only counts as passed if that quiet run passes (and says so).
//   JOBS=n   browsers at once (default: a third of the CPU cores, at least 1)
//   ONLY=re  run only browser tests whose name matches
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';

const jobs = Number(process.env.JOBS) || Math.max(1, Math.floor(availableParallelism() / 3));
const files = readdirSync('tests').filter((f) => f.endsWith('.test.mjs')).map((f) => 'tests/' + f);
const isBrowser = (f) => /from 'playwright-core'|browser\.mjs/.test(readFileSync(f, 'utf8'));
const browser = files.filter(isBrowser), unit = files.filter((f) => !isBrowser(f));
const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';

/** Runs `node --test` with args; resolves { ok, out, ran }. */
const run = (args) => new Promise((done) => {
  const p = spawn(process.execPath, ['--test', '--test-reporter=tap', ...args], { env: { ...process.env, SCORES_FILE: join(tmpdir(), `rq-fast-${process.pid}.json`) } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => done({ ok: code === 0, out, ran: Number(/^# pass (\d+)/m.exec(out)?.[1] || 0) + Number(/^# fail (\d+)/m.exec(out)?.[1] || 0) }));
});

let failed = 0;
if (!process.env.ONLY) {
  const u = await run(['--test-concurrency=2', ...unit]);
  console.log(`${u.ok ? '✔' : '✖'} ${unit.length} logic test files, ${u.ran} tests (${secs()})`);
  if (!u.ok) { failed++; console.log(u.out.split('\n').filter((l) => /^\s*not ok|error:|expected:|actual:/.test(l)).slice(0, 60).join('\n')); }
}

// every browser test by the name written in its file (a computed name `${x}: ...` runs as one job)
const names = [];
for (const f of browser) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/^\s*test\((['"`])((?:\\.|(?!\1).)*)\1/gm)) names.push({ f, name: m[2].replace(/\\(.)/g, '$1'), timeout: Number(/timeout:\s*(\d+)/.exec(src.slice(m.index, m.index + 600))?.[1] || 0) });
}
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const queue = names.filter((t) => !only || only.test(t.name)).map((t) => ({ ...t, pattern: t.name.includes('${') ? rx(t.name.replace(/\$\{[^}]*\}/g, '\u0000')).replace(/\u0000/g, '.*') : rx(t.name) + '$' }))
  .sort((a, b) => b.timeout - a.timeout);
const again = [];
const worker = async (list, last) => {
  for (let t; (t = list.shift());) {
    const at = Date.now(), r = await run([`--test-name-pattern=${t.pattern}`, t.f]);
    const ok = r.ok && r.ran > 0;
    console.log(`${ok ? '✔' : last ? '✖' : '…'} ${t.name.slice(0, 110)} (${((Date.now() - at) / 1000).toFixed(0)}s)${ok ? (last ? ' passed on its own' : '') : last ? '' : ' failed: will run again on its own'}`);
    if (!ok && last) { failed++; console.log(r.ran ? r.out.split('\n').filter((l) => /error:|expected:|actual:|\.mjs:\d+/.test(l)).slice(0, 14).join('\n') : 'no test matched this name'); }
    if (!ok && !last) again.push(t);
  }
};
const total = queue.length;
await Promise.all(Array.from({ length: jobs }, () => worker(queue, false)));
await worker(again, true);
console.log(`${failed ? '✖ ' + failed + ' failed' : '✔ all passed'}: ${total} browser tests, ${unit.length} logic files (${secs()})`);
process.exit(failed ? 1 : 0);
