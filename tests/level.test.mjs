// Unit tests for the pure puzzle logic (no browser needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLevel, campaignParams, randomParams, simulate, countSolutions, DIFFICULTY, TOTAL_LEVELS, WORLDS, LEVELS_PER_WORLD } from '../public/js/level.js';
import { parTimes, starsFor, dailyChallenge, upgradeSave } from '../public/js/progress.js';

const strip = (l) => JSON.stringify({ ...l, params: undefined });

test('every campaign level generates, is deterministic and its solution wins', () => {
  assert.equal(TOTAL_LEVELS, WORLDS.length * LEVELS_PER_WORLD);
  for (let n = 1; n <= TOTAL_LEVELS; n++) {
    const p = campaignParams(n);
    const a = generateLevel(p);
    assert.equal(simulate(a, a.solution).result, 'win', `level ${n} solution`);
    assert.equal(a.solution.length, a.gapCount);
    assert.ok(a.gapCount >= 1);
    if (n % 7 === 0) assert.equal(strip(generateLevel(campaignParams(n))), strip(a), `level ${n} deterministic`);
  }
});

test('levels with crossings or tunnels have exactly one solution', () => {
  for (let n = 1; n <= TOTAL_LEVELS; n++) {
    const p = campaignParams(n);
    if (!p.cross && !p.tunnels) continue;
    assert.equal(countSolutions(generateLevel(p)), 1, `level ${n}`);
  }
});

test('random puzzles for every difficulty are solvable', () => {
  for (const d of Object.keys(DIFFICULTY)) {
    for (const seed of [1, 42, 99991]) {
      const l = generateLevel(randomParams(d, seed));
      assert.equal(simulate(l, l.solution).result, 'win', `${d} ${seed}`);
    }
  }
});

test('a wrong piece crashes, an incomplete set stops at the gap', () => {
  const l = generateLevel(campaignParams(1));
  const wrong = l.solution.map((c) => (c === 'S' ? 'L' : 'S'));
  assert.equal(simulate(l, wrong).result, 'crash');
  assert.equal(simulate(l, []).result, 'incomplete');
});

test('first Green Valley levels teach straight, left, right in order', () => {
  assert.deepEqual([1, 2, 3].map((n) => generateLevel(campaignParams(n)).solution[0]), ['S', 'L', 'R']);
});

test('stars and par times', () => {
  const l = generateLevel(campaignParams(5));
  const par = parTimes(l);
  assert.ok(par.par3 > 0 && par.par2 > par.par3);
  assert.equal(starsFor({ crashes: 0, hints: 0, time: par.par3 - 1 }, par).stars, 3);
  assert.ok(starsFor({ crashes: 2, hints: 0, time: par.par3 - 1 }, par).stars < 3);
});

test('daily challenge is the same all day and differs between days', () => {
  const a = dailyChallenge(new Date(2026, 10, 2, 8)), b = dailyChallenge(new Date(2026, 10, 2, 20)), c = dailyChallenge(new Date(2026, 10, 3, 8));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('an empty save upgrades to a usable save', () => {
  const s = upgradeSave({ settings: {}, stars: {} }, {});
  assert.equal(typeof s.coins, 'number');
  assert.ok(s.stars && s.settings);
});

test("adaptive skill and Today's Trip", async () => {
  const { skillOf, skillUpdate, todaysTrip, SKILL_LADDER } = await import('../public/js/progress.js');
  const s = { stars: {} };
  assert.equal(skillOf(s), 0);
  for (let i = 0; i < 10; i++) skillUpdate(s, { won: true, stars: 3 });
  assert.ok(s.skill > 3, 'clean wins raise the skill');
  const hi = s.skill;
  skillUpdate(s, { won: false, crashes: 3 });
  assert.ok(s.skill < hi, 'crashes lower it');
  for (let i = 0; i < 100; i++) skillUpdate(s, { won: true, stars: 3 });
  assert.equal(s.skill, SKILL_LADDER.length - 1, 'capped');
  const day = new Date(2026, 10, 2, 9);
  const a = todaysTrip({ stars: {} }, day);
  assert.equal(a.stops.length, 3);
  assert.deepEqual(a.stops.map((x) => x.tod), ['day', 'sunset', 'night']);
  assert.equal(new Set(a.stops.map((x) => x.theme)).size, 3, 'three different worlds');
  const b = todaysTrip({ stars: {} }, new Date(2026, 10, 3, 9));
  assert.notDeepEqual(a.stops.map((x) => x.seed), b.stops.map((x) => x.seed), 'new puzzles every day');
  const kept = { stars: {}, trip: a };
  assert.equal(todaysTrip(kept, new Date(2026, 10, 2, 20)), a, 'fixed for the day');
  for (const st of a.stops) {
    const l = generateLevel({ ...randomParams(st.difficulty, st.seed), theme: st.theme, tod: st.tod });
    assert.equal(simulate(l, l.solution).result, 'win');
    assert.equal(l.theme, st.theme);
  }
});

test('online rooms accept every difficulty the game offers (Reef and Space were missing)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../rooms.js', import.meta.url), 'utf8');
  const list = src.match(/\[([^\]]*)\]\.includes\(m\.difficulty\)/)[1];
  for (const d of Object.keys(DIFFICULTY)) assert.ok(list.includes(`'${d}'`), `rooms.js does not accept '${d}'`);
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const d of Object.keys(DIFFICULTY)) assert.ok(html.includes(`<option value="${d}"`), `lobby has no '${d}' option`);
});

test('old campaign levels never change when worlds are added (levels 1–110 keep their seeds and themes)', () => {
  assert.equal(campaignParams(101).theme, 'space');
  assert.equal(campaignParams(110).theme, 'space');
  assert.equal(campaignParams(111).theme, 'garden');
  assert.equal(campaignParams(121).theme, 'toy');
  assert.equal(campaignParams(131).theme, 'dino');
  assert.equal(campaignParams(140).theme, 'dino');
  assert.equal(campaignParams(120).theme, 'garden');
  assert.equal(campaignParams(91).seed, 7919 * 91 + 12345);
});

test('engines: old saves get the steam engine, locked engines fall back to steam, the bullet train is earned', async () => {
  const { skinOf, hasEngine } = await import('../public/js/progress.js');
  const old = upgradeSave({ settings: {}, stars: {} }, { owned: { paints: ['red'], patterns: ['plain'] }, skin: { paint: 'red', pattern: 'plain' } });
  assert.deepEqual(old.owned.engines, ['steam']);
  assert.equal(skinOf(old).engine, 'steam');
  old.skin.engine = 'tram'; // not bought: still steam
  assert.equal(skinOf(old).engine, 'steam');
  old.owned.engines.push('tram');
  assert.equal(skinOf(old).engine, 'tram');
  assert.equal(hasEngine(old, 'bullet'), false);
  for (let n = 1; n <= 34; n++) old.stars[n] = 3; // 102 stars
  assert.equal(hasEngine(old, 'bullet'), true);
});

test('the Toy Train is earned with 5 Toy Town levels; the Engine shed sticker still means the first three engines', async () => {
  const { skinOf, hasEngine, STICKER_GROUPS } = await import('../public/js/progress.js');
  const s = upgradeSave({ settings: {}, stars: {} }, { stars: {}, owned: { paints: ['red'], patterns: ['plain'], engines: ['steam', 'tram'] }, skin: { paint: 'red', pattern: 'plain', engine: 'toy' } });
  for (let n = 1; n <= 34; n++) s.stars[n] = 3; // the bullet train too
  const sticker = (id) => STICKER_GROUPS.flatMap(([, list]) => list).find((x) => x.id === id);
  assert.equal(skinOf(s).engine, 'steam', 'not earned yet: drives the steam engine');
  assert.equal(sticker('engines').check(s), true, 'Engine shed: steam, tram and bullet are enough');
  for (let n = 121; n <= 124; n++) s.stars[n] = 1;
  assert.equal(hasEngine(s, 'toy'), false);
  assert.equal(sticker('toytrain').check(s), false);
  s.stars[125] = 2;
  assert.equal(hasEngine(s, 'toy'), true);
  assert.equal(skinOf(s).engine, 'toy');
  assert.equal(sticker('toytrain').check(s), true);
});

test('Band practice: tooting all four horns (old saves start with no horns counted)', async () => {
  const { stickerEvent } = await import('../public/js/progress.js');
  const s = upgradeSave({ settings: {}, stars: {} }, { stars: {}, tally: { crash: 3, voice: 0, gadgets: [] }, owned: { paints: ['red'], patterns: ['plain'] }, skin: { paint: 'red', pattern: 'plain' } });
  assert.deepEqual(s.tally.horns, []);
  assert.equal(s.tally.crash, 3, 'old counts kept');
  for (const engine of ['steam', 'tram', 'steam', 'bullet']) stickerEvent(s, 'toot', { engine });
  assert.equal(!!s.stickers.band, false);
  const got = stickerEvent(s, 'toot', { engine: 'toy' }).map((k) => k.id);
  assert.ok(got.includes('band'));
  assert.deepEqual(s.tally.horns, ['steam', 'tram', 'bullet', 'toy']);
});

test('Night owl: the fifth puzzle won at night earns it (old saves start counting from nothing)', async () => {
  const { stickerEvent } = await import('../public/js/progress.js');
  const s = upgradeSave({ settings: {}, stars: {} }, { stars: {}, tally: { crash: 0, voice: 0, gadgets: [], horns: [] }, owned: { paints: ['red'], patterns: ['plain'] }, skin: { paint: 'red', pattern: 'plain' } });
  const win = { stars: 1, hints: 0, crashes: 0, gaps: 2, time: 30, night: true };
  for (let i = 0; i < 4; i++) stickerEvent(s, 'win', win);
  stickerEvent(s, 'win', { ...win, night: false });
  assert.equal(!!s.stickers.nightowl, false);
  assert.ok(stickerEvent(s, 'win', win).map((k) => k.id).includes('nightowl'));
  assert.equal(s.tally.nights, 5);
});

test('the Dino Train is earned with 5 Dino Valley levels (the Toy Town ones do not count)', async () => {
  const { skinOf, hasEngine, STICKER_GROUPS } = await import('../public/js/progress.js');
  const s = upgradeSave({ settings: {}, stars: {} }, { stars: {}, owned: { paints: ['red'], patterns: ['plain'], engines: ['steam'] }, skin: { paint: 'red', pattern: 'plain', engine: 'dino' } });
  const sticker = (id) => STICKER_GROUPS.flatMap(([, list]) => list).find((x) => x.id === id);
  for (let n = 121; n <= 130; n++) s.stars[n] = 3;
  for (let n = 131; n <= 134; n++) s.stars[n] = 1;
  assert.equal(hasEngine(s, 'dino'), false);
  assert.equal(skinOf(s).engine, 'steam', 'not earned yet: drives the steam engine');
  assert.equal(sticker('dinotrain').check(s), false);
  s.stars[138] = 2;
  assert.equal(hasEngine(s, 'dino'), true);
  assert.equal(skinOf(s).engine, 'dino');
  assert.equal(sticker('dinotrain').check(s), true);
});

test('levels 141-160 (Harbour City, Spooky Hollow): one answer each, every missing piece on the route, their promised tricks', () => {
  for (let n = 141; n <= 160; n++) {
    const p = campaignParams(n), l = generateLevel(p), at = `level ${n}`;
    assert.equal(l.theme, n <= 150 ? 'harbour' : 'spooky', at);
    assert.equal(countSolutions(l), 1, at);
    const run = simulate(l, l.solution);
    assert.equal(run.result, 'win', at);
    assert.equal(run.used, l.gapCount, `${at}: every missing piece is reached`);
    for (let i = 0; i < l.gapCount; i++) assert.notEqual(simulate(l, l.solution.map((c, k) => (k === i ? { S: 'L', L: 'R', R: 'S' }[c] : c))).result, 'win', at);
    const tiles = l.tiles.flat().filter(Boolean), hills = new Set(tiles.filter((t) => t.hidden));
    assert.equal(tiles.filter((t) => t.type === 'cross').length >= (p.minCross || 1) || n <= 144, true, `${at}: crossings`);
    assert.ok(hills.size >= 2, `${at}: a tunnel`);
    assert.ok(['day', 'sunset', 'night'].includes(p.tod), at);
    assert.equal(l.scenery.filter((s) => ['ferrisWheel', 'hauntedHouse'].includes(s.kind)).length, 1, `${at}: one landmark`);
    for (const s of l.scenery) assert.ok(!(s.x >= 0 && s.y >= 0 && s.x < l.w && s.y < l.h && ['hkTower', 'hkFlats', 'crane', 'neonSign'].includes(s.kind)), `${at}: ${s.kind} would hide the track`);
  }
});

test('no puzzle of any kind has two answers, and none takes long to make', () => {
  for (const d of Object.keys(DIFFICULTY)) {
    const t0 = performance.now();
    for (let seed = 1; seed <= 150; seed++) assert.equal(countSolutions(generateLevel(randomParams(d, seed * 104729))), 1, `${d} seed ${seed * 104729}`);
    const ms = (performance.now() - t0) / 150;
    assert.ok(ms < 60, `${d}: ${ms.toFixed(1)} ms a puzzle`);
  }
});
