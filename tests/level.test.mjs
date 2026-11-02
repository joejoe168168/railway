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
