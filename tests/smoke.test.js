'use strict';
/* ブラウザ部のスモークテスト: DOMスタブ上で app.js を読み込み、
   ?training 自動開始で数百フレーム描画・進行させて例外が出ないことを確認する */
const fs = require('fs');
const path = require('path');

let fillRectCalls = 0;
function makeCtx() {
  return {
    fillStyle: '', globalAlpha: 1,
    createLinearGradient: () => ({ addColorStop() {} }),
    fillRect() { fillRectCalls++; },
    beginPath() {}, ellipse() {}, fill() {}
  };
}
function makeEl(id) {
  const classes = new Set();
  const el = {
    id, style: {}, value: '', textContent: '', children: [],
    classList: {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      toggle: (c, force) => { if (force === undefined) force = !classes.has(c); force ? classes.add(c) : classes.delete(c); },
      contains: c => classes.has(c)
    },
    addEventListener() {}, select() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 128, height: 128 }),
    getContext: () => makeCtx(), click() {}
  };
  return el;
}
const els = {};
global.document = {
  getElementById: id => els[id] || (els[id] = makeEl(id)),
  execCommand() {}
};
let rafCb = null;
global.window = global;
global.addEventListener = () => {};
global.requestAnimationFrame = cb => { rafCb = cb; return 1; };
global.cancelAnimationFrame = () => { rafCb = null; };
global.location = { search: '?training=1', origin: 'http://localhost', pathname: '/index.html' };
Object.defineProperty(global, 'navigator', { value: {}, configurable: true });

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
eval(src);

if (els['screen-game'].classList.contains('hidden') || !els['screen-title'].classList.contains('hidden')) {
  console.error('FAIL: ?training 自動開始後にゲーム画面が表示されていません'); process.exit(1);
}
if (!rafCb) { console.error('FAIL: rAFが開始されていません（トレーニング自動開始）'); process.exit(1); }
let frames = 0;
while (rafCb && frames < 600) {
  const cb = rafCb; rafCb = null;
  cb(performance.now());
  frames++;
}
console.log('描画フレーム実行:', frames);
console.log('fillRect呼び出し:', fillRectCalls);
if (frames < 300 || fillRectCalls < 1000) { console.error('FAIL: 描画が進んでいません'); process.exit(1); }
console.log('PASS smoke: 例外なしで600フレーム進行');
process.exit(0);
