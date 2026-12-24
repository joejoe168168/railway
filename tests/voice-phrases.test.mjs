// What the game does with what the recogniser wrote: a table of phrases (voice.js parseIntents), English,
// Cantonese and Mandarin, plus results delivered more than once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice, parseIntents } from '../public/js/voice.js';
import { FakeSR, installBrowserSR, flush } from './voice-rig.mjs';

const TABLE = {
  'English: the four words and near-misses': {
    left: 'L', right: 'R', straight: 'S', go: 'GO', write: 'R', 'turn write': 'R', white: 'R', lift: 'L', street: 'S', goat: 'GO',
    'straight ahead': 'S', 'go straight': 'S', 'go left': 'L', 'go to the left': 'L', 'make a left': 'L', 'take a right': 'R',
  },
  'English: several commands at once': {
    'left left': 'L L', 'left left right': 'L L R', 'straight straight straight': 'S S S', 'left, right, straight': 'L R S',
    'go straight then turn left then turn right': 'S L R', 'left right go': 'L R GO', 'turn left and go': 'L GO', 'left right undo': 'L R UNDO',
    'go back and turn left': 'UNDO L', 'clear, then left': 'CLEAR L',
  },
  'English: one meaning, one command': {
    'go go go': 'GO', 'choo choo': 'GO', "let's go": 'GO', 'ready set go': 'GO', 'ready, steady, go!': 'GO', 'get set go': 'GO',
    'start the train': 'GO', 'start again': 'CLEAR', 'start over': 'CLEAR', 'go back': 'UNDO',
  },
  'English: chatter does nothing': {
    'let me try': '', 'good job': '', stop: '', 'where is the train': '', "what's this": '', 'oh no': '', wow: '', 'my turn': '',
  },
  Cantonese: {
    左轉: 'L', 轉左: 'L', 右轉: 'R', 轉右: 'R', 向左: 'L', 左邊: 'L', 右手邊: 'R', 直行: 'S', 一直行: 'S', 向前行: 'S', 直直行: 'S',
    左左右: 'L L R', 直行直行: 'S S', 直直: 'S S', 直行左轉右轉: 'S L R', 左轉右轉開車: 'L R GO', 先左後右: 'L R', 唔該左轉: 'L',
    開車: 'GO', 開火車: 'GO', 出發啦: 'GO', 開動: 'GO', 行啦: 'GO', 走啦: 'GO', 向左行啦: 'L', 直行啦: 'S', 左轉行啦: 'L',
    返回: 'UNDO', 取消: 'UNDO', 後退: 'UNDO', 退後: 'UNDO', 上一步: 'UNDO', 重新開始: 'CLEAR', 再嚟過: 'CLEAR', 從頭來過: 'CLEAR', 清空: 'CLEAR',
    冇問題: '', 有冇: '',
  },
  'Mandarin (simplified and traditional)': {
    左转: 'L', 右转: 'R', 往左: 'L', 直走: 'S', 直直走: 'S', 往前走: 'S', 一直往前走: 'S', 前进: 'S', 左转然后右转: 'L R', 先左后右: 'L R',
    开车: 'GO', 开火车: 'GO', 出发: 'GO', 发车: 'GO', 启动: 'GO', 啟動: 'GO', 走吧: 'GO', 开始: 'GO',
    后退: 'UNDO', 倒退: 'UNDO', 撤回: 'UNDO', 还原: 'UNDO', 删掉: 'UNDO', 重新开始: 'CLEAR', 重新来过: 'CLEAR', 再来一次: 'CLEAR', 从头再来: 'CLEAR',
  },
  'Chinese: same-sounding characters the recogniser writes': {
    咗轉: 'L', 坐转: 'L', 做轉: 'L', 又轉: 'R', 又转: 'R', 有转: 'R', 执行: 'S', 執行: 'S', 又轉左: 'L', 又左轉: 'L',
  },
};
for (const [group, phrases] of Object.entries(TABLE)) {
  test(`voice phrases, ${group}`, () => {
    const wrong = Object.entries(phrases).map(([p, want]) => [p, want, parseIntents(p).join(' ')]).filter(([, want, got]) => got !== want);
    assert.deepEqual(wrong, [], '[phrase, expected, got]');
  });
}

/** Feed results ([text, final, confidence] lists, cumulative like the real event) to a listening Voice. */
async function heard(userAgent, steps) {
  const restore = installBrowserSR();
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent }, configurable: true, writable: true });
  try {
    const v = new Voice(), got = [];
    v.onDirection = v.onControl = (c) => got.push(c);
    v.start('en-US');
    await flush();
    const rec = FakeSR.all.at(-1);
    for (const { results, from = 0 } of steps) {
      rec.onresult({ resultIndex: from, results: results.map(([transcript, isFinal, confidence = 0.9]) => Object.assign([{ transcript, confidence }], { isFinal })) });
    }
    v.stop();
    return got.join(' ');
  } finally {
    restore();
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  }
}
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';

test('interim results place nothing; a final delivered twice counts once', async () => {
  assert.equal(await heard('desktop', [
    { results: [['left', false]] }, { results: [['left right', false]] }, { results: [['left right', true]] }, { results: [['left right', true]] },
  ]), 'L R');
  assert.equal(await heard('desktop', [{ results: [['left', true]] }, { results: [['left', true], ['left', true]], from: 1 }]), 'L L', 'said twice');
});

test('Android Chrome: growing "final" results of one utterance (confidence 0) are not added up', async () => {
  const growing = [
    { results: [['left', true, 0]] },
    { results: [['left', true, 0], ['left right', true, 0]], from: 1 },
    { results: [['left', true, 0], ['left right', true, 0], ['left right go', true, 0.9]], from: 2 },
  ];
  assert.equal(await heard(ANDROID, growing), 'L R GO');
  // real separate utterances (with a confidence) still add up
  assert.equal(await heard(ANDROID, [{ results: [['left', true]] }, { results: [['left', true], ['left right', true]], from: 1 }]), 'L L R');
});
