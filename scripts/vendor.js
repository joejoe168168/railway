// Copies the parts of three.js (and the offline speech engine) the game needs into public/vendor
// so the public folder works on its own (no CDN needed, works offline on a LAN).
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'three');
const dst = join(root, 'public', 'vendor', 'three');
rmSync(dst, { recursive: true, force: true });
mkdirSync(join(dst, 'build'), { recursive: true });
for (const f of ['three.module.js', 'three.core.js']) cpSync(join(src, 'build', f), join(dst, 'build', f));
for (const f of ['controls/OrbitControls.js', 'geometries/RoundedBoxGeometry.js', 'utils/BufferGeometryUtils.js']) {
  mkdirSync(dirname(join(dst, 'addons', f)), { recursive: true });
  cpSync(join(src, 'examples', 'jsm', f), join(dst, 'addons', f));
}
console.log('three.js copied to public/vendor/three');

const vosk = join(root, 'public', 'vendor', 'vosk');
mkdirSync(vosk, { recursive: true });
cpSync(join(root, 'node_modules', 'vosk-browser', 'dist', 'vosk.js'), join(vosk, 'vosk.js'));
console.log('vosk-browser copied to public/vendor/vosk');
