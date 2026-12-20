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

/* ===== v0.2.0 SF2踏襲の追加テスト ===== */
function inp(o) { const i = emptyInput(); Object.assign(i, o || {}); return i; }
const E = emptyInput();

ok('コマンド入力: ↓↘→＋前スワイプ(強)で波動拳', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 520);
  f.step(inp({ d: true }), E); f.step(inp({ d: true }), E);
  f.step(inp({ d: true, r: true }), E); f.step(inp({ d: true, r: true }), E);
  f.step(inp({ r: true }), E);
  f.step(act('strong'), E);
  assert.strictEqual(f.f[0].move, 'sp1', 'コマンド成立で必殺1になる');
  run(f, 80);
  assert.strictEqual(f.f[1].hp, 930);
});

ok('コマンド入力: ↓↘→＋タップ(弱)でも波動拳（補助入力）', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 520);
  f.step(inp({ d: true }), E);
  f.step(inp({ d: true, r: true }), E);
  f.step(inp({ r: true }), E);
  f.step(act('weak'), E);
  assert.strictEqual(f.f[0].move, 'sp1');
});

ok('コマンド入力: →↓↘＋上スワイプ(対空)で昇龍拳', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 520);
  f.step(inp({ r: true }), E);
  f.step(inp({ d: true }), E);
  f.step(inp({ d: true, r: true }), E);
  f.step(act('aa'), E);
  assert.strictEqual(f.f[0].move, 'sp2');
});

ok('コマンド入力: ↓↙←＋後ろスワイプ(投げ)で旋風脚', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 700);
  f.step(inp({ d: true }), E);
  f.step(inp({ d: true, l: true }), E);
  f.step(inp({ l: true }), E);
  f.step(act('throw'), E);
  assert.strictEqual(f.f[0].move, 'sp3');
});

ok('コマンド入力: ↓↘→↓↘→＋前スワイプで超必殺', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 700);
  f.f[0].gauge = 100;
  for (let n = 0; n < 2; n++) {
    f.step(inp({ d: true }), E);
    f.step(inp({ d: true, r: true }), E);
    f.step(inp({ r: true }), E);
  }
  f.step(act('strong'), E);
  assert.strictEqual(f.f[0].move, 'super');
  run(f, 140);
  assert.strictEqual(f.f[1].hp, 1000 - 220);
});

ok('コマンドなしの前スワイプは通常の強攻撃（必殺にならない）', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 520);
  f.step(act('strong'), E);
  assert.strictEqual(f.f[0].move, 'strong');
  run(f, 40);
  assert.strictEqual(f.f[1].hp, 1000, '間合い外で空振り');
});

ok('簡易入力: 必殺3(旋風脚)が移動しながら当たる', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 440, 560);
  f.step(act('sp3'), E);
  run(f, 45);
  assert.strictEqual(f.f[1].hp, 1000 - 90);
});

ok('通常技キャンセル: 弱がヒットすれば必殺1に繋がる', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  f.step(act('weak'), E); run(f, 3);
  f.step(act('sp1'), E);
  run(f, 6);
  assert.strictEqual(f.f[0].move, 'sp1', 'ヒット後の先行入力でキャンセルが成立');
  run(f, 80);
  assert.strictEqual(f.f[1].hp, 1000 - 40 - 70);
});

ok('空振りした通常技は必殺キャンセルできない', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 800);
  f.step(act('weak'), E); run(f, 4);
  f.step(act('sp1'), E);
  run(f, 30);
  assert.strictEqual(f.f[0].move, null);
  assert.strictEqual(f.projectiles.length, 0);
  assert.strictEqual(f.f[1].hp, 1000);
});

ok('先行入力バッファ: 技の終わり際の入力が次に発動する', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 300, 800);
  f.step(act('weak'), E); run(f, 11);
  f.step(act('strong'), E);
  let saw = false;
  for (let k = 0; k < 15; k++) { f.step(E, E); if (f.f[0].state === 'attack' && f.f[0].move === 'strong') { saw = true; break; } }
  assert.ok(saw, 'バッファされた強攻撃が発動する');
});

ok('ヒットストップ: ヒットした瞬間にfreezeTが入る', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  f.step(act('weak'), E);
  let froze = 0;
  for (let k = 0; k < 12; k++) { f.step(E, E); if (f.f[1].hp < 1000) { froze = f.freezeT; break; } }
  assert.strictEqual(froze, MOVES.weak.hitstop);
});

ok('中段: ジャンプ攻撃はしゃがみガードで防げず、立ちガードで防げる', () => {
  function jumpAttack(f, early, late) {
    f.step(inp({ u: true }), early);
    for (let k = 0; k < 20 && f.f[0].y < 40; k++) f.step(E, early);
    f.step(act('weak'), late);
    run(f, 30, E, late);
  }
  let f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  jumpAttack(f, inp({ r: true, d: true }), inp({ r: true, d: true }));
  assert.strictEqual(f.f[1].hp, 960, 'しゃがみガードでは中段を受ける');
  f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  jumpAttack(f, E, inp({ r: true }));
  assert.strictEqual(f.f[1].hp, 1000, '立ちガードで中段を防ぐ');
});

ok('気絶: 短時間の連続被弾でスタンし無防備になる', () => {
  const f = new Fight('versus'); toFightPhase(f);
  for (let n = 0; n < 4; n++) { place(f, 500, 575); f.step(act('strong'), E); run(f, 40); }
  assert.strictEqual(f.f[1].state, 'dizzy');
  const hpBefore = f.f[1].hp;
  place(f, 500, 560);
  f.step(act('weak'), E); run(f, 25);
  assert.strictEqual(f.f[1].hp, hpBefore - 40, '気絶中はガードできず被弾する');
});

ok('レバー↙: しゃがみガードが成立し、その間は移動しない', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  const db = inp({ r: true, d: true });
  const x0 = f.f[1].x;
  run(f, 30, E, db);
  assert.strictEqual(f.f[1].x, x0, '↙入力中は移動しない');
  f.step(act('weak'), db); run(f, 25, E, db);
  assert.strictEqual(f.f[1].hp, 1000, '通常技をしゃがみガード');
  f.step(act('low'), db); run(f, 25, E, db);
  assert.strictEqual(f.f[1].hp, 1000, '下段もしゃがみガード');
});

ok('レバー↓: ただのしゃがみでガード判定はなく移動もしない', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  const dOnly = inp({ d: true });
  const x0 = f.f[1].x;
  run(f, 30, E, dOnly);
  assert.strictEqual(f.f[1].x, x0, '↓入力中は移動しない');
  f.step(act('weak'), dOnly); run(f, 25, E, dOnly);
  assert.strictEqual(f.f[1].hp, 960, 'ガードにはならず被弾する');
});

ok('レバー←: 通常時は後退歩行し、攻撃が届く状況では立ちガードになる', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  const back = inp({ r: true });
  const x0 = f.f[1].x;
  run(f, 20, E, back);
  assert.ok(f.f[1].x > x0 + 40, '後退歩行する');
  place(f, 500, 560);
  f.step(act('weak'), back); run(f, 25, E, back);
  assert.strictEqual(f.f[1].hp, 1000, '立ちガード成立');
});

ok('ガード硬直中は入力を受け付けない（攻撃が出ない）', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 560);
  const guard = inp({ r: true });
  f.step(act('weak'), guard); run(f, 6, E, guard);
  assert.strictEqual(f.f[1].state, 'block');
  let attacked = false;
  for (let k = 0; k < 50; k++) {
    f.step(E, k === 2 ? act('weak') : E);
    if (f.f[1].state === 'attack') attacked = true;
  }
  assert.ok(!attacked, 'ガード硬直中の入力では攻撃しない');
  assert.strictEqual(f.f[0].hp, 1000);
});

ok('SF2式投げ: 接近時の強攻撃は投げになる', () => {
  const f = new Fight('versus'); toFightPhase(f); place(f, 500, 550);
  f.step(act('strong'), E);
  assert.strictEqual(f.f[0].move, 'throw');
  run(f, 30);
  assert.strictEqual(f.f[1].hp, 1000 - 110);
});

console.log('\n' + passed + '件すべてPASS');
