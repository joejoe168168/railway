// The Funfair (world 17, levels 161-170): its puzzles, its rides and the two engines that came with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLevel, campaignParams, randomParams, simulate, countSolutions, WORLDS, TOTAL_LEVELS } from '../public/js/level.js';
import { ENGINES, STICKERS, SKILL_LADDER, TRIP_THEMES, hasEngine, avatarIcon } from '../public/js/progress.js';

const check = (l, name) => {
  const run = simulate(l, l.solution), tiles = l.tiles.flat().filter(Boolean);
  assert.equal(run.result, 'win', name);
  assert.equal(run.used, l.gapCount, `${name}: every missing piece is on the way`);
  assert.equal(countSolutions(l), 1, `${name}: exactly one answer`);
  assert.ok(tiles.some((t) => t.type === 'cross'), `${name}: a crossing`);
  assert.ok(tiles.some((t) => t.hidden), `${name}: a big top over the line`);
  assert.ok(l.gapCount >= 5 && l.gapCount <= 6, `${name}: 5-6 pieces`);
};

test('levels 161-170: one answer each, crossings, a tent tunnel, all three times of day', () => {
  assert.equal(TOTAL_LEVELS, 170);
  assert.equal(WORLDS[16].theme, 'fair');
  const tods = new Set();
  for (let n = 161; n <= 170; n++) {
    const p = campaignParams(n), l = generateLevel(p);
    assert.equal(l.theme, 'fair');
    check(l, `level ${n}`);
    tods.add(p.tod);
  }
  assert.deepEqual([...tods].sort(), ['day', 'night', 'sunset']);
});

test('300 random Funfair puzzles: one answer each, and quick to make', () => {
  const t0 = performance.now();
  for (let s = 1; s <= 300; s++) check(generateLevel(randomParams('fair', s * 104729)), `random ${s}`);
  assert.ok((performance.now() - t0) / 300 < 150);
});

test('the rides stand on the back corners, clear of everything else; inside the grid all is low', () => {
  for (const p of [...Array.from({ length: 10 }, (_, i) => campaignParams(161 + i)), ...Array.from({ length: 40 }, (_, i) => randomParams('fair', i * 31 + 5))]) {
    const l = generateLevel(p), rides = l.scenery.filter((s) => s.kind === 'bigWheel' || s.kind === 'carousel');
    assert.deepEqual(rides.map((s) => s.kind).sort(), ['bigWheel', 'carousel']);
    for (const s of rides) {
      assert.ok(s.y < -1 && (s.x < -1 || s.x > l.w), 'at the back, off the grid');
      for (const o of l.scenery) if (o !== s) assert.ok(Math.max(Math.abs(o.x - s.x), Math.abs(o.y - s.y)) >= 1.4, `${o.kind} stands in the ${s.kind}`);
      for (const st of [l.start, l.dest]) assert.ok(Math.hypot(st.ox - s.x, st.oy - s.y) >= 1.5, 'clear of the stations');
    }
    assert.ok(l.scenery.some((s) => s.kind === 'popcorn'), 'always some popcorn to tap');
    for (const s of l.scenery) if (s.x >= 0 && s.y >= 0 && s.x < l.w && s.y < l.h) assert.ok(!['balloon', 'bigWheel', 'carousel'].includes(s.kind), s.kind);
  }
});

test('the Rocket is earned with 5 Star Station levels, the Dragon with 5 Funfair levels', () => {
  const save = (first, n) => ({ stars: Object.fromEntries(Array.from({ length: n }, (_, i) => [first + i, 3])), owned: { paints: [], patterns: [], engines: ['steam'] } });
  for (const [id, first, sticker] of [['rocket', 101, 'rockettrain'], ['dragon', 161, 'dragontrain']]) {
    assert.ok(ENGINES.some((e) => e.id === id));
    assert.equal(WORLDS[Math.floor(first / 10)].theme, id === 'rocket' ? 'space' : 'fair');
    assert.equal(hasEngine(save(first, 4), id), false);
    assert.equal(hasEngine(save(first, 5), id), true);
    assert.equal(STICKERS.find((k) => k.id === sticker).check(save(first, 5)), true);
    assert.ok(avatarIcon('engine-' + id));
  }
  for (const kind of ['wheel', 'carousel', 'popcorn']) assert.equal(STICKERS.filter((k) => k.ev === 'poke' && k.test({ kind })).length, 1, kind);
  assert.ok(SKILL_LADDER.includes('fair') && TRIP_THEMES.includes('fair'));
});
