// The ride-along camera (world.js chase / viewCamera), run in plain node: a real Board without WebGL.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Board } from '../public/js/world.js';
import { CELL } from '../public/js/models.js';
import { quality } from '../public/js/quality.js';
import { generateLevel, campaignParams } from '../public/js/level.js';

function headless(n, aspect = 1.6) {
  const level = generateLevel(campaignParams(n));
  const b = Object.create(Board.prototype);
  const part = () => ({ position: new THREE.Vector3(), rotation: new THREE.Euler(), userData: { body: new THREE.Object3D() } });
  Object.assign(b, {
    level, runs: [], mood: {}, folks: { goal: [] }, theme: { tod: 'day', ground: ['#fff', '#fff'] }, animators: [], time: 0, shake: 0,
    camera: new THREE.PerspectiveCamera(38, 1, 0.1, 500), trackExtent: { x: (level.w / 2 + 2) * CELL, z: (level.h / 2 + 2) * CELL }, hills: new Map(), pieces: new Map(),
    train: { parts: [part(), part(), part()], offsets: [0, 1.42, 2.72], roll() {}, group: { visible: true } },
    burstConfetti() {}, burstStars() {}, rainbow() {}, fireworks() {}, puff() {}, impact() {}, revealHill() {}, hideHills() {},
  });
  for (let y = 0; y < level.h; y++) for (let x = 0; x < level.w; x++) if (level.tiles[y][x]?.hidden) b.hills.set(x + ',' + y, { position: b.cellPos(x, y) });
  b.frame(aspect, { top: 60, bottom: 200, height: 800, elevation: 54 });
  return b;
}
/** Drive the solution at 60 fps with the ride on; calls each(cam, run) every frame until the camera is home again. */
function ride(b, each, { choices = b.level.solution, onFrame = () => {} } = {}) {
  const run = b.run(choices, {});
  b.chase();
  let frames = 0;
  do {
    b.time += 1 / 60;
    for (const r of b.runs) b.updateRun(r, 1 / 60);
    onFrame(frames, run);
    each(b.viewCamera(1 / 60), run, frames++);
  } while ((b.ride || run.state === 'moving') && frames < 20000);
  return { run, frames };
}

test('the camera glides down to the train, never jumps, stays above every hill and comes home', () => {
  for (const [n, aspect] of [[1, 1.6], [66, 1.6], [126, 0.46], [104, 2.1]]) {
    const b = headless(n, aspect), home = b.camera.position.clone(), homeQ = b.camera.quaternion.clone(), homeD = b.camDist;
    let prev = home.clone(), prevQ = homeQ.clone(), step = 0, turn = 0, low = 99, near = 1e9, seen = 0, off = 0;
    const at = new THREE.Vector3();
    const { run } = ride(b, (cam, r) => {
      step = Math.max(step, cam.position.distanceTo(prev)); turn = Math.max(turn, cam.quaternion.angleTo(prevQ));
      prev = cam.position.clone(); prevQ = cam.quaternion.clone();
      low = Math.min(low, cam.position.y); near = Math.min(near, cam.position.distanceTo(r.train.parts[0].position));
      if (b.ride?.k === 1) { seen++; at.copy(r.train.parts[0].position).project(cam); off = Math.max(off, Math.abs(at.x), Math.abs(at.y)); }
    });
    assert.equal(run.state, 'win');
    assert.equal(b.ride, null, `level ${n}: the ride is over`);
    assert.equal(b.cam, b.camera, `level ${n}: taps use the normal camera again`);
    assert.ok(prev.distanceTo(home) < 1e-6 && prevQ.angleTo(homeQ) < 1e-3, `level ${n}: back exactly where it was`);
    assert.ok(home.distanceTo(b.camera.position) < 1e-9, 'the player\'s own camera is never moved');
    assert.ok(step < homeD * 0.05, `level ${n}: largest move in one frame ${step.toFixed(2)} of ${homeD.toFixed(1)}`);
    assert.ok(turn < 0.05, `level ${n}: largest turn in one frame ${turn.toFixed(3)} rad`);
    assert.ok(low > 5, `level ${n}: lowest camera ${low.toFixed(1)} is above every hill and tower`);
    assert.ok(near < homeD * 0.86, `level ${n}: it did get closer`);
    assert.ok(seen > 30 && off < 0.95, `level ${n}: the engine stays in the picture (${off.toFixed(2)})`);
  }
});

test('turning the board by hand ends the ride; a resize does not', () => {
  const b = headless(126);
  let endedAt = null;
  ride(b, () => { if (endedAt === null && b.ride && !b.ride.on) endedAt = b.ride.k; }, { onFrame: (f) => {
    if (f === 60) b.frame(1.2, { top: 60, bottom: 220, height: 700, elevation: 54 }); // the phone was turned
    if (f === 61) assert.equal(b.ride.on, true);
    if (f === 150) { assert.equal(b.ride.on, true); b.camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.1); } // a drag
    if (f === 152) assert.equal(b.ride.on, false);
  } });
  assert.equal(b.ride, null);
});

test('no ride with less motion; stopping the run brings the camera home', () => {
  const b = headless(1);
  quality.calm = true;
  b.run(b.level.solution, {}); b.chase();
  assert.equal(b.ride ?? null, null);
  assert.equal(b.viewCamera(0.02), b.camera);
  quality.calm = false;
  b.chase();
  for (let i = 0; i < 90; i++) { for (const r of b.runs) b.updateRun(r, 1 / 60); b.viewCamera(1 / 60); }
  assert.ok(b.ride.k > 0.9);
  b.stopRuns();
  for (let i = 0; i < 70; i++) b.viewCamera(1 / 60);
  assert.equal(b.ride, null);
});
