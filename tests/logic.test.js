'use strict';
/* 戦闘ロジックの小テスト: node tests/logic.test.js */
const assert = require('assert');
const G = require('../app.js');
const { Fight, emptyInput, timeUpWinner, applyHit, createFighter, MOVES } = G;

let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }

function toFightPhase(f) {
  f.startRound();
  for (let i = 0; i < 90 && f.phase !== 'fight'; i++) f.step(emptyInput(), emptyInput());
  assert.strictEqual(f.phase, 'fight');
}
function place(f, x1, x2) { f.f[0].x = x1; f.f[1].x = x2; }
function run(f, n, i1, i2) { for (let k = 0; k < n; k++) f.step(i1 || emptyInput(), i2 || emptyInput()); }
function act(name) { const i = emptyInput(); i.act = name; return i; }

ok('タイムアップ判定（残HP割合）', () => {
  assert.strictEqual(timeUpWinner(800, 500), 0);
  assert.strictEqual(timeUpWinner(100, 900), 1);
  assert.strictEqual(timeUpWinner(500, 500), -1);
});

ok('弱攻撃: ダメージ40とゲージ蓄積', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  f.step(act('weak'), emptyInput());
  run(f, 25);
  assert.strictEqual(f.f[1].hp, 960);
  assert.ok(Math.abs(f.f[0].gauge - 40 * 0.06) < 0.001, '与ダメでゲージ増');
  assert.ok(Math.abs(f.f[1].gauge - 40 * 0.04) < 0.001, '被ダメでゲージ増');
});

ok('立ちガードで通常技は無傷', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 552);
  const guard = emptyInput(); guard.r = true; // P2(向き-1)の後ろ
  f.step(act('weak'), guard);
  run(f, 25, emptyInput(), guard);
  assert.strictEqual(f.f[1].hp, 1000);
});

ok('下段は立ちガードをすり抜け、しゃがみガードで防げる', () => {
  let f = new Fight('versus'); toFightPhase(f); place(f, 500, 552);
  const stand = emptyInput(); stand.r = true;
  f.step(act('low'), stand); run(f, 25, emptyInput(), stand);
  assert.strictEqual(f.f[1].hp, 940);
  f = new Fight('versus'); toFightPhase(f); place(f, 500, 552);
  const crouch = emptyInput(); crouch.r = true; crouch.d = true;
  f.step(act('low'), crouch); run(f, 25, emptyInput(), crouch);
  assert.strictEqual(f.f[1].hp, 1000);
});

ok('必殺1: 飛び道具が当たって70ダメージ', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 520);
  f.step(act('sp1'), emptyInput());
  run(f, 70);
  assert.strictEqual(f.f[1].hp, 930);
});

ok('必殺技はガードされても10%削る', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 520);
  const guard = emptyInput(); guard.r = true;
  f.step(act('sp1'), guard);
  run(f, 70, emptyInput(), guard);
  assert.strictEqual(f.f[1].hp, 1000 - 7);
});

ok('投げはガード不可', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 545);
  const guard = emptyInput(); guard.r = true;
  f.step(act('throw'), guard);
  run(f, 30, emptyInput(), guard);
  assert.strictEqual(f.f[1].hp, 1000 - 110);
});

ok('超必殺: ゲージ全消費で220ダメージ', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 700);
  f.f[0].gauge = 100;
  f.step(act('super'), emptyInput());
  run(f, 130);
  assert.strictEqual(f.f[1].hp, 1000 - 220);
  assert.ok(f.f[0].gauge < 20, 'ゲージは消費される（与ダメ分のみ残る）');
});

ok('ゲージ不足では超必殺は出ない', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 700);
  f.f[0].gauge = 50;
  f.step(act('super'), emptyInput());
  run(f, 40);
  assert.strictEqual(f.f[1].hp, 1000);
  assert.strictEqual(f.f[0].gauge, 50);
});

ok('KOでラウンド取得、2ラウンド先取で試合終了', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  f.f[1].hp = 40;
  f.step(act('weak'), emptyInput()); run(f, 25);
  assert.strictEqual(f.f[0].wins, 1);
  assert.strictEqual(f.phase, 'roundEnd');
  for (let i = 0; i < 300 && f.phase !== 'fight'; i++) f.step(emptyInput(), emptyInput());
  assert.strictEqual(f.phase, 'fight', '次ラウンド進行');
  assert.strictEqual(f.f[1].hp, 1000, 'HPリセット');
  place(f, 500, 560);
  f.f[1].hp = 40;
  f.step(act('weak'), emptyInput()); run(f, 25);
  assert.strictEqual(f.phase, 'matchEnd');
  assert.strictEqual(f.winner, 0);
});

ok('タイムアップで残HPの多い方がラウンド取得', () => {
  const f = new Fight('versus'); toFightPhase(f);
  f.f[0].hp = 700; f.f[1].hp = 300;
  f.timer = 1;
  f.step(emptyInput(), emptyInput());
  assert.strictEqual(f.f[0].wins, 1);
  assert.strictEqual(f.phase, 'roundEnd');
});

ok('applyHit: 必殺2は上昇中無敵の相手に当たらない', () => {
  const att = createFighter(400, 0), def = createFighter(460, 1);
  def.invuln = 5; def.lastInput = emptyInput();
  assert.strictEqual(applyHit(att, def, MOVES.weak, false), 'miss');
  assert.strictEqual(def.hp, 1000);
});

ok('歩行とジャンプ', () => {
  const f = new Fight('training'); toFightPhase(f);
  const x0 = f.f[0].x;
  const right = emptyInput(); right.r = true;
  run(f, 30, right);
  assert.ok(f.f[0].x > x0 + 60, '右へ歩行する');
  const jump = emptyInput(); jump.u = true;
  let maxY = 0;
  f.step(jump, emptyInput());
  for (let i = 0; i < 40; i++) { f.step(emptyInput(), emptyInput()); maxY = Math.max(maxY, f.f[0].y); }
  assert.ok(maxY > 60, 'ジャンプして着地する');
  assert.strictEqual(f.f[0].y, 0);
});

ok('トレーニング: ダミーは攻撃せず、HP0でリセットされる', () => {
  const f = new Fight('training'); toFightPhase(f); place(f, 500, 560);
  run(f, 120);
  assert.strictEqual(f.f[0].hp, 1000, 'ダミーは攻撃しない');
  f.f[1].hp = 40;
  f.step(act('weak'), emptyInput()); run(f, 25);
  assert.strictEqual(f.f[1].hp, 1000, '倒すとリセット');
  assert.strictEqual(f.phase, 'fight', 'ラウンド終了にならない');
});

console.log('\n' + passed + '件すべてPASS');
