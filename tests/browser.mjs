// Shared rig for browser tests: starts server.js on a free port, opens the game in headless Chromium.
//   const rig = await openRig(); const { page, errors } = await rig.page({ width: 900, height: 600 }); ... await rig.close();
// Pages draw without a graphics card (slow): keep viewports small, use timeScale, and wait on state, not time.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const freePort = () => new Promise((ok, bad) => { const s = createServer(); s.on('error', bad); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

export async function openRig() {
  const port = await freePort();
  const server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), SCORES_FILE: join(tmpdir(), `rq-rig-${process.pid}-${port}.json`) }, stdio: ['ignore', 'pipe', 'pipe'] });
  const kill = () => { if (server.exitCode === null) server.kill(); };
  process.once('exit', kill);
  await new Promise((ok, bad) => { server.stdout.on('data', (d) => String(d).includes('running') && ok()); server.on('exit', (c) => bad(new Error('server exited ' + c))); });
  const browser = await chromium.launch();
  const base = `http://127.0.0.1:${port}`;
  return {
    base, browser,
    /** A page on the title screen. No pop-ups: the daily check-in counts as done. save: fields merged into the saved game. */
    async page({ width = 900, height = 600, mobile = false, query = '', save = {} } = {}) {
      const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
      await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      await ctx.addInitScript((extra) => {
        if (localStorage.getItem('railquest.v1')) return;
        const d = new Date(), t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        localStorage.setItem('railquest.v1', JSON.stringify({ daily: { last: t, streak: 1, best: 1, done: {} }, ...extra }));
      }, save);
      const page = await ctx.newPage();
      page.setDefaultTimeout(20000);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
      await page.goto(base + '/' + query, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__rq, null, { timeout: 60000 }); // (a busy machine without a graphics card)
      return { ctx, page, errors };
    },
    /** Open a mini-game with its how-to window skipped, and wait until it has started. */
    async arcade(page, id, opts = {}) {
      await page.evaluate(([g, o]) => window.__rq.startArcade(g, { skipHow: true, ...o }), [id, opts]);
      await page.waitForFunction((g) => window.__rq.arcade?.info.id === g && window.__rq.arcade.started, id);
    },
    async close() { await browser.close(); kill(); },
  };
}
