// Best times, rankings, the Daily Challenge and online rooms all rely on a level number or seed always
// giving the same puzzle. If this fails, the generator (or the order of its rng() calls) changed for
// levels people have already played: undo that, or put the change behind new parameters only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateLevel, campaignParams, randomParams } from '../public/js/level.js';

const hash = (list) => { const h = createHash('sha256'); for (const p of list) h.update(JSON.stringify(generateLevel(p))); return h.digest('hex').slice(0, 16); };
const KINDS = ['easy', 'moderate', 'hard', 'expert', 'tricky', 'master', 'junction', 'tunnel', 'reef', 'space', 'garden', 'toy', 'dino', 'ultimate'];

test('Adventure levels 1-140 are exactly the ones players know', () => {
  assert.equal(hash(Array.from({ length: 140 }, (_, i) => campaignParams(i + 1))), 'c76ccc72dfdac54a');
});
test('seeded random puzzles of the first 14 kinds have not changed', () => {
  assert.equal(hash(KINDS.flatMap((d) => Array.from({ length: 20 }, (_, i) => randomParams(d, (i + 1) * 7919)))), 'edf97b7cf691a642');
});
test('Harbour City and Spooky Hollow (levels 141-160 and their random puzzles) are fixed too', () => {
  assert.equal(hash(Array.from({ length: 20 }, (_, i) => campaignParams(i + 141))), '19198604495a42e2');
  assert.equal(hash(['harbour', 'spooky'].flatMap((d) => Array.from({ length: 20 }, (_, i) => randomParams(d, (i + 1) * 7919)))), 'e3be284635d9bec4');
});
test('the Funfair (levels 161-170 and its random puzzles) is fixed too', () => {
  assert.equal(hash(Array.from({ length: 10 }, (_, i) => campaignParams(i + 161))), 'cc3d0f62c29206a5');
  assert.equal(hash(Array.from({ length: 20 }, (_, i) => randomParams('fair', (i + 1) * 7919))), 'b34b35bd45002f1e');
});
