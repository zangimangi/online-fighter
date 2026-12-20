'use strict';
/* ONLINE FIGHTER v0.2.0 / asset v3
   バランス型1キャラ（カイト数値） / オンライン対人（ホスト権威）+ トレーニング */

/* ================= コアロジック（Nodeテスト可能） ================= */
const MAX_HP = 1000;
const GAUGE_MAX = 100;
const ROUND_SECONDS = 99;
const WINS_NEEDED = 2;
const STAGE_MIN = 46, STAGE_MAX = 914;
const FPS = 60;

/* 発生/持続/硬直はフレーム数。dmgはHP1000基準（設計メモ「カイト」） */
const MOVES = {
  weak:   { dmg: 40,  startup: 4,  active: 3, recovery: 9,  range: 82,  push: 4,  hitstun: 13, blockstun: 7,  height: 'mid', hitstop: 3 },
  strong: { dmg: 90,  startup: 9,  active: 4, recovery: 17, range: 96,  push: 9,  hitstun: 19, blockstun: 11, height: 'mid', hitstop: 6 },
  low:    { dmg: 60,  startup: 6,  active: 3, recovery: 13, range: 84,  push: 5,  hitstun: 15, blockstun: 8,  height: 'low', hitstop: 4 },
  aa:     { dmg: 80,  startup: 6,  active: 5, recovery: 15, range: 74,  push: 6,  hitstun: 17, blockstun: 9,  height: 'aa', hitstop: 5 },
  throw:  { dmg: 110, startup: 5,  active: 2, recovery: 20, range: 62,  push: 14, hitstun: 26, blockstun: 0,  height: 'throw', hitstop: 6 },
  sp2:    { dmg: 100, startup: 7,  active: 8, recovery: 24, range: 78,  push: 7,  hitstun: 22, blockstun: 12, height: 'mid', special: true, hitstop: 8 },
  sp3:    { dmg: 90,  startup: 11, active: 10, recovery: 16, range: 80,  push: 8,  hitstun: 20, blockstun: 11, height: 'mid', special: true, hitstop: 8 },
  airweak:{ dmg: 40,  startup: 4,  active: 6, recovery: 6,  range: 76,  push: 4,  hitstun: 13, blockstun: 7,  height: 'overhead', hitstop: 3 }
};
const SP1 = { dmg: 70, startup: 13, recovery: 22, speed: 7.5, special: true };
const SUPER = { dmg: 220, startup: 15, recovery: 30, speed: 9.5, special: true };

const STUN_THRESHOLD = 320;   /* 気絶するスタン蓄積量（被ダメ合計） */
const STUN_WINDOW = 100;      /* スタン蓄積が保持されるフレーム */
const DIZZY_FRAMES = 150;     /* 気絶の無防備時間 */
const BUFFER_FRAMES = 6;      /* 先行入力バッファ */
const CMD_GRACE = 10;         /* コマンド成立後の発動猶予 */
const CMD_WINDOW = 22;        /* コマンド入力全体の許容フレーム */
const THROW_RANGE = 68;       /* SF2式投げ（接近+強攻撃）の間合い */
const SPECIALS = ['sp1', 'sp2', 'sp3', 'super'];
const CANCELABLE = { weak: 1, strong: 1, low: 1, aa: 1 };

/* 入力を自分の向き基準のテンキー方向(1-9)に変換 */
function dirOf(p, inp) {
  const fwd = p.face === 1 ? inp.r : inp.l;
  const back = p.face === 1 ? inp.l : inp.r;
  if (inp.d) return back ? 1 : (fwd ? 3 : 2);
  if (inp.u) return back ? 7 : (fwd ? 9 : 8);
  if (back) return 4;
  if (fwd) return 6;
  return 5;
}

const COMMANDS = [
  { move: 'super', seq: [2, 3, 6, 2, 3, 6] },
  { move: 'sp2', seq: [6, 2, 3] },
  { move: 'sp1', seq: [2, 3, 6] },
  { move: 'sp3', seq: [2, 1, 4] }
];
/* 方向履歴（変化点のみ）からコマンド成立を判定。成立直後のみ返す */
function matchCommands(hist, now) {
  for (const c of COMMANDS) {
    let idx = 0, firstF = -1, lastF = -1;
    for (const h of hist) {
      if (h.d === c.seq[idx]) {
        if (idx === 0) firstF = h.f;
        lastF = h.f; idx++;
        if (idx === c.seq.length) break;
      }
    }
    if (idx === c.seq.length && now - lastF <= 2 && lastF - firstF <= CMD_WINDOW) return c.move;
  }
  return null;
}
/* コマンド成立中の攻撃トリガを必殺技に変換する（スティックコマンド+スワイプ/タップ） */
function resolveCmdAct(p, act) {
  if (!p.cmdReady || p.cmdReady.t <= 0) return act;
  let m = p.cmdReady.move;
  if (m === 'super' && p.gauge < GAUGE_MAX) m = 'sp1';
  if (act === 'weak') return m;
  if (act === 'strong' && (m === 'sp1' || m === 'super')) return m;
  if (act === 'aa' && m === 'sp2') return 'sp2';
  if (act === 'throw' && m === 'sp3') return 'sp3';
  return act;
}

function gaugeOnDeal(dmg) { return dmg * 0.06; }
function gaugeOnTake(dmg) { return dmg * 0.04; }
function clampGauge(v) { return Math.max(0, Math.min(GAUGE_MAX, v)); }

/* タイムアップ判定: 残HP割合の多い方。戻り値 0=P1, 1=P2, -1=引き分け */
function timeUpWinner(hp1, hp2) {
  const r1 = hp1 / MAX_HP, r2 = hp2 / MAX_HP;
  if (r1 > r2) return 0;
  if (r2 > r1) return 1;
  return -1;
}

function emptyInput() {
  return { l: false, r: false, u: false, d: false, act: null };
}

function createFighter(x, colorIdx) {
  return {
    x: x, y: 0, vx: 0, vy: 0,
    hp: MAX_HP, gauge: 0, wins: 0,
    face: colorIdx === 0 ? 1 : -1,
    color: colorIdx,
    state: 'idle', stateT: 0,
    move: null, moveHitDone: true, shotDone: true,
    crouch: false, guarding: false, invuln: 0,
    prev: emptyInput(), lastInput: emptyInput(),
    dashT: 0, dashDir: 0,
    stunT: 0, stunVal: 0, stunTimer: 0,
    bufferAct: null, bufferT: 0,
    cmdHist: [], cmdReady: null, contact: false, blockCrouch: false
  };
}

function resetRoundPositions(f) {
  f[0].x = 300; f[1].x = 660;
  for (const p of f) {
    p.y = 0; p.vx = 0; p.vy = 0; p.hp = MAX_HP;
    p.state = 'idle'; p.stateT = 0; p.move = null;
    p.crouch = false; p.guarding = false; p.invuln = 0; p.dashT = 0;
    p.stunVal = 0; p.stunTimer = 0; p.bufferAct = null; p.bufferT = 0;
    p.cmdHist = []; p.cmdReady = null; p.contact = false; p.blockCrouch = false; p.moveHitDone = true;
  }
  f[0].face = 1; f[1].face = -1;
}

/* ダメージ適用。戻り値: 'hit' | 'block' | 'dizzy' | 'miss'
   ガードはSF2式レバーガード: 後ろ入力=立ちガード（通常・中段=ジャンプ攻撃を防ぐが下段は防げない）、
   斜め下後ろ=しゃがみガード（下段・通常を防ぐが中段は防げない）、下のみ=ガードなし。投げはガード不可 */
function applyHit(att, def, move, isProjectile) {
  if (def.state === 'ko' || def.invuln > 0) return 'miss';
  const inp = def.lastInput || emptyInput();
  const backHeld = (def.face === 1 && inp.l) || (def.face === -1 && inp.r);
  const downHeld = !!inp.d;
  const canGuard = def.y === 0 && (def.state === 'idle' || def.state === 'block');
  let blocked = false;
  if (move.height !== 'throw' && canGuard && backHeld) {
    if (move.height === 'low') blocked = downHeld;
    else if (move.height === 'overhead') blocked = !downHeld;
    else blocked = true;
  }
  if (blocked) {
    const chip = move.special ? Math.floor(move.dmg * 0.1) : 0;
    def.hp = Math.max(0, def.hp - chip);
    def.state = 'block'; def.stateT = 0; def.stunT = move.blockstun;
    def.blockCrouch = downHeld;
    def.x += att.face * move.push;
    att.gauge = clampGauge(att.gauge + gaugeOnDeal(chip));
    def.gauge = clampGauge(def.gauge + gaugeOnTake(chip));
    return 'block';
  }
  const wasDizzy = def.state === 'dizzy';
  def.hp = Math.max(0, def.hp - move.dmg);
  att.gauge = clampGauge(att.gauge + gaugeOnDeal(move.dmg));
  def.gauge = clampGauge(def.gauge + gaugeOnTake(move.dmg));
  def.x += att.face * move.push;
  if (move.height === 'throw') { def.x += att.face * 26; }
  if (!isProjectile && move === MOVES.sp2) { def.vy = 9; def.y = Math.max(def.y, 1); }
  /* 気絶（スタン）: 短時間の被ダメ蓄積で発動 */
  if (!wasDizzy && def.hp > 0) {
    def.stunVal = (def.stunVal || 0) + move.dmg;
    def.stunTimer = STUN_WINDOW;
    if (def.stunVal >= STUN_THRESHOLD) {
      def.stunVal = 0;
      def.state = 'dizzy'; def.stateT = 0; def.stunT = DIZZY_FRAMES;
      return 'dizzy';
    }
  }
  def.state = 'hit'; def.stateT = 0; def.stunT = move.hitstun;
  return 'hit';
}

class Fight {
  constructor(mode) {
    this.mode = mode || 'versus'; // 'versus' | 'training'
    this.f = [createFighter(300, 0), createFighter(660, 1)];
    this.projectiles = [];
    this.round = 1;
    this.phase = 'intro'; // intro | fight | roundEnd | matchEnd
    this.phaseT = 90;
    this.timer = ROUND_SECONDS * FPS;
    this.frame = 0;
    this.events = [];
    this.winner = -1; // match winner index
    this.freezeT = 0; // ヒットストップ
    this.announce = 'ROUND 1';
    this.sub = '';
  }

  startRound() {
    resetRoundPositions(this.f);
    this.projectiles = [];
    this.freezeT = 0;
    this.timer = ROUND_SECONDS * FPS;
    this.phase = 'intro'; this.phaseT = 80;
    this.announce = 'ROUND ' + this.round;
    this.sub = '';
  }

  endRound(winnerIdx, reason) {
    if (winnerIdx >= 0) this.f[winnerIdx].wins++;
    this.events.push('ko');
    const matchOver = winnerIdx >= 0 && this.f[winnerIdx].wins >= WINS_NEEDED;
    if (matchOver) {
      this.phase = 'matchEnd'; this.winner = winnerIdx;
      this.announce = winnerIdx === 0 ? 'P1 WIN' : 'P2 WIN';
      this.sub = '';
    } else {
      this.phase = 'roundEnd'; this.phaseT = 110;
      this.announce = reason === 'timeup' ? 'TIME UP' : 'K.O.';
      this.sub = winnerIdx >= 0 ? (winnerIdx === 0 ? 'P1 ラウンド取得' : 'P2 ラウンド取得') : '引き分け';
    }
  }

  nextAfterRoundEnd() {
    if (this.phase !== 'roundEnd') return;
    this.round++;
    this.startRound();
  }

  step(rawIn1, rawIn2) {
    this.events = [];
    this.frame++;
    const inputs = [rawIn1 || emptyInput(), rawIn2 || emptyInput()];

    if (this.phase === 'intro') {
      if (--this.phaseT <= 0) { this.phase = 'fight'; this.announce = 'FIGHT!'; this.sub = ''; this.phaseT = 35; }
      return;
    }
    if (this.phase === 'fight' && this.announce === 'FIGHT!' && --this.phaseT <= 0) this.announce = '';
    if (this.phase === 'roundEnd') {
      if (--this.phaseT <= 0) this.nextAfterRoundEnd();
      this.idlePhysics();
      return;
    }
    if (this.phase === 'matchEnd') { this.idlePhysics(); return; }

    /* --- fight phase --- */
    if (this.freezeT > 0) { this.freezeT--; return; }
    this.timer--;
    if (this.timer <= 0) {
      const w = this.mode === 'training' ? -1 : timeUpWinner(this.f[0].hp, this.f[1].hp);
      if (this.mode !== 'training') { this.endRound(w, 'timeup'); return; }
      this.timer = ROUND_SECONDS * FPS;
    }

    for (let i = 0; i < 2; i++) this.stepFighter(i, inputs[i], inputs[1 - i]);
    this.stepProjectiles();

    /* 体の押し合い */
    const a = this.f[0], b = this.f[1];
    if (a.y === 0 && b.y === 0 && Math.abs(a.x - b.x) < 42) {
      const push = (42 - Math.abs(a.x - b.x)) / 2 * (a.x < b.x ? 1 : -1);
      a.x -= push; b.x += push;
    }
    for (const p of this.f) p.x = Math.max(STAGE_MIN, Math.min(STAGE_MAX, p.x));

    /* KO判定 */
    for (let i = 0; i < 2; i++) {
      if (this.f[i].hp <= 0 && this.f[i].state !== 'ko') {
        this.f[i].state = 'ko'; this.f[i].stateT = 0;
        if (this.mode === 'training') {
          resetRoundPositions(this.f);
          this.projectiles = [];
        } else {
          this.endRound(1 - i, 'ko');
        }
        break;
      }
    }
  }

  idlePhysics() {
    for (const p of this.f) {
      if (p.y > 0 || p.vy !== 0) {
        p.y += p.vy; p.vy -= 0.85;
        if (p.y <= 0) { p.y = 0; p.vy = 0; }
      }
    }
  }

  startMove(p, key) {
    p.contact = false;
    if (key === 'sp1') {
      p.state = 'attack'; p.move = 'sp1'; p.stateT = 0; p.shotDone = false; p.moveHitDone = true;
      return;
    }
    if (key === 'super') {
      if (p.gauge < GAUGE_MAX) return;
      p.gauge = 0;
      p.state = 'attack'; p.move = 'super'; p.stateT = 0; p.shotDone = false; p.moveHitDone = true;
      this.events.push('super');
      return;
    }
    const mv = MOVES[key];
    if (!mv) return;
    p.state = 'attack'; p.move = key; p.stateT = 0; p.moveHitDone = false;
    if (key === 'sp2') p.invuln = Math.max(p.invuln, 12);
  }

  stepFighter(i, inp, _oppInp) {
    const p = this.f[i], o = this.f[1 - i];
    p.lastInput = inp;
    p.stateT++;
    if (p.invuln > 0) p.invuln--;

    /* コマンド履歴・各種タイマ */
    const dir = dirOf(p, inp);
    if (p.cmdHist.length === 0 || p.cmdHist[p.cmdHist.length - 1].d !== dir) {
      p.cmdHist.push({ d: dir, f: this.frame });
      if (p.cmdHist.length > 24) p.cmdHist.shift();
    }
    const cmd = matchCommands(p.cmdHist, this.frame);
    if (cmd) p.cmdReady = { move: cmd, t: CMD_GRACE };
    else if (p.cmdReady) { p.cmdReady.t--; if (p.cmdReady.t <= 0) p.cmdReady = null; }
    if (p.bufferT > 0) { p.bufferT--; if (p.bufferT <= 0) p.bufferAct = null; }
    if (p.stunTimer > 0) p.stunTimer--;
    else if (p.state !== 'dizzy' && p.stunVal > 0) p.stunVal = Math.max(0, p.stunVal - 3);

    /* 空中物理 */
    if (p.y > 0 || p.vy !== 0) {
      p.y += p.vy; p.vy -= 0.85;
      if (p.y <= 0) { p.y = 0; p.vy = 0; if (p.state === 'attack' && p.move === 'sp2') { p.state = 'idle'; p.move = null; } }
    }

    const grounded = p.y === 0;
    const fwd = p.face === 1 ? inp.r : inp.l;
    const back = p.face === 1 ? inp.l : inp.r;

    if (p.state === 'dizzy') {
      if (p.stateT >= (p.stunT || DIZZY_FRAMES)) { p.state = 'idle'; p.stateT = 0; }
      p.prev = inp; return;
    }
    if (p.state === 'hit') {
      if (inp.act) { p.bufferAct = inp.act; p.bufferT = BUFFER_FRAMES; }
      if (p.stateT >= (p.stunT || 10)) { p.state = 'idle'; p.stateT = 0; }
      p.prev = inp; return;
    }
    if (p.state === 'block') {
      /* ガード硬直中は入力を受け付けない（先行入力バッファの対象外） */
      if (p.stateT >= (p.stunT || 10)) { p.state = 'idle'; p.stateT = 0; p.blockCrouch = false; }
      p.prev = inp; return;
    }
    if (p.state === 'ko') { p.prev = inp; return; }

    if (p.state === 'attack') {
      const key = p.move;
      /* 先行入力バッファの保持と、通常技の必殺キャンセル */
      const wantAct = inp.act || p.bufferAct;
      if (wantAct) {
        const resolved = resolveCmdAct(p, wantAct);
        if (grounded && p.contact && CANCELABLE[key] && SPECIALS.indexOf(resolved) >= 0 && (resolved !== 'super' || p.gauge >= GAUGE_MAX)) {
          p.bufferAct = null; p.bufferT = 0; p.cmdReady = null;
          this.startMove(p, resolved);
          p.prev = inp; return;
        }
        if (inp.act) { p.bufferAct = inp.act; p.bufferT = BUFFER_FRAMES; }
      }
      if (key === 'sp1' || key === 'super') {
        const def = key === 'sp1' ? SP1 : SUPER;
        if (!p.shotDone && p.stateT >= def.startup) {
          p.shotDone = true;
          if (key === 'sp1') {
            const mine = this.projectiles.filter(q => q.owner === i && !q.big).length;
            if (mine === 0) { this.projectiles.push({ x: p.x + p.face * 44, y: 58, vx: p.face * SP1.speed, owner: i, dmg: SP1.dmg, big: false }); this.events.push('shoot'); }
          } else {
            this.projectiles.push({ x: p.x + p.face * 48, y: 58, vx: p.face * SUPER.speed, owner: i, dmg: SUPER.dmg, big: true });
            this.events.push('shoot');
          }
        }
        const total = def.startup + def.recovery;
        if (p.stateT >= total && grounded) { p.state = 'idle'; p.move = null; }
        p.prev = inp; return;
      }
      const mv = MOVES[key];
      if (!mv) { p.state = 'idle'; p.prev = inp; return; }
      if (key === 'sp2' && p.stateT === mv.startup) { p.vy = 11; p.y = Math.max(p.y, 1); }
      if (key === 'sp3' && p.stateT >= mv.startup && p.stateT < mv.startup + mv.active) p.x += p.face * 5.5;
      /* ヒット判定 */
      if (!p.moveHitDone && p.stateT >= mv.startup && p.stateT < mv.startup + mv.active) {
        const dx = (o.x - p.x) * p.face;
        const inRange = dx > -10 && dx < mv.range;
        let heightOk = true;
        if (mv.height === 'aa') heightOk = o.y > 24 || dx < 46;
        if (o.y > 110 && mv.height !== 'aa') heightOk = false;
        if (inRange && heightOk && o.state !== 'ko') {
          const res = applyHit(p, o, mv, false);
          if (res !== 'miss') { p.moveHitDone = true; p.contact = true; this.freezeT = mv.hitstop || 4; this.events.push(res); }
        }
      }
      if (p.stateT >= mv.startup + mv.active + mv.recovery && ((key === 'sp2' || key === 'sp3') ? grounded : true)) {
        p.state = 'idle'; p.move = null;
      }
      p.prev = inp; return;
    }

    /* --- idle（行動可能） --- */
    if (grounded) p.face = o.x >= p.x ? 1 : -1;
    const downHeld = !!inp.d;
    /* SF2レバー: ↓/↙ の間はしゃがみ維持で移動不可。←のみ後退歩行（攻撃が届けば立ちガード） */
    p.crouch = grounded && downHeld;
    p.guarding = grounded && !!back && !downHeld && o.state === 'attack';
    p.blockCrouch = false;

    let act = inp.act || p.bufferAct;
    if (act) {
      p.bufferAct = null; p.bufferT = 0;
      const resolved = resolveCmdAct(p, act);
      if (resolved !== act) { act = resolved; p.cmdReady = null; p.cmdHist = []; }
      if (act === 'dashF' || act === 'dashB') {
        if (grounded && !downHeld) { p.dashDir = act === 'dashF' ? p.face : -p.face; p.dashT = 11; }
      } else if (SPECIALS.indexOf(act) >= 0) {
        if (grounded) this.startMove(p, act);
      } else if (act === 'throw') {
        if (grounded) this.startMove(p, 'throw');
      } else if (act === 'weak') {
        this.startMove(p, grounded ? (p.crouch ? 'low' : 'weak') : 'airweak');
      } else if (act === 'strong') {
        /* SF2式投げ: 接近時の強攻撃は投げになる（投げ抜けなし） */
        const dx = (o.x - p.x) * p.face;
        if (grounded && o.y === 0 && dx > -5 && dx < THROW_RANGE) this.startMove(p, 'throw');
        else if (grounded) this.startMove(p, 'strong');
      } else if (MOVES[act]) {
        if (grounded) this.startMove(p, act);
      }
    }

    /* ダッシュ移動 */
    if (p.dashT > 0) { p.x += p.dashDir * 9; p.dashT--; }

    /* 歩行・ジャンプ */
    if (grounded && !p.crouch) {
      if (fwd && !back) p.x += p.face * 3.4;
      else if (back && !fwd) p.x -= p.face * 2.6;
      if (inp.u && !p.prev.u) {
        p.vy = 13.5;
        p.y = 1;
        if (fwd) p.vx = p.face * 3.6; else if (back) p.vx = -p.face * 3.2; else p.vx = 0;
      }
    } else if (!grounded) {
      p.x += p.vx;
    }
    p.prev = inp;
  }

  stepProjectiles() {
    const next = [];
    for (const q of this.projectiles) {
      q.x += q.vx;
      if (q.x < 10 || q.x > 950) continue;
      const o = this.f[1 - q.owner], a = this.f[q.owner];
      const dx = Math.abs(o.x - q.x);
      const reach = q.big ? 40 : 26;
      let consumed = false;
      if (dx < reach && o.y < 96 && o.state !== 'ko') {
        const mvLike = { dmg: q.dmg, push: q.big ? 12 : 6, hitstun: q.big ? 26 : 16, blockstun: 10, height: 'mid', special: true, hitstop: q.big ? 8 : 5 };
        const res = applyHit(a, o, mvLike, true);
        if (res !== 'miss') { this.events.push(res); this.freezeT = mvLike.hitstop; consumed = true; }
      }
      /* 飛び道具同士の相殺 */
      if (!consumed) {
        for (const other of next) {
          if (other.owner !== q.owner && Math.abs(other.x - q.x) < 22) { consumed = true; other.dead = true; }
        }
      }
      if (!consumed && !q.dead) next.push(q);
    }
    this.projectiles = next.filter(q => !q.dead);
  }

  snapshot() {
    return {
      f: this.f.map(p => ({
        x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, hp: p.hp,
        gauge: Math.round(p.gauge * 10) / 10, wins: p.wins, face: p.face,
        state: p.state, move: p.move, crouch: p.crouch || p.blockCrouch, color: p.color, stateT: p.stateT
      })),
      pr: this.projectiles.map(q => ({ x: Math.round(q.x), y: q.y, owner: q.owner, big: !!q.big })),
      phase: this.phase, round: this.round,
      timer: Math.ceil(this.timer / FPS),
      announce: this.announce, sub: this.sub, winner: this.winner
    };
  }

  applySnapshot(s) {
    for (let i = 0; i < 2; i++) Object.assign(this.f[i], s.f[i]);
    this.projectiles = s.pr;
    this.phase = s.phase; this.round = s.round;
    this.timer = s.timer * FPS;
    this.announce = s.announce; this.sub = s.sub; this.winner = s.winner;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { MAX_HP, GAUGE_MAX, ROUND_SECONDS, WINS_NEEDED, MOVES, SP1, SUPER,
    gaugeOnDeal, gaugeOnTake, clampGauge, timeUpWinner, emptyInput, createFighter, applyHit, Fight,
    dirOf, matchCommands, resolveCmdAct, STUN_THRESHOLD, DIZZY_FRAMES };
}

/* ================= ブラウザ部 ================= */
if (typeof document !== 'undefined') {
(function () {
  const $ = id => document.getElementById(id);
  const screens = { title: $('screen-title'), online: $('screen-online'), wait: $('screen-wait'), game: $('screen-game') };
  function show(name) {
    for (const k in screens) screens[k].classList.toggle('hidden', k !== name);
  }

  /* ---------- 音（簡易8bit風） ---------- */
  let AC = null;
  function beep(freq, dur, type, vol, slide) {
    try {
      if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
      o.type = type || 'square'; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
      g.gain.setValueAtTime(vol || 0.05, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur);
    } catch (e) { /* 音が出ない環境では無視 */ }
  }
  function playEvents(events) {
    for (const e of events) {
      if (e === 'hit') beep(180, 0.08, 'square', 0.06, -120);
      else if (e === 'block') beep(320, 0.05, 'square', 0.04);
      else if (e === 'shoot') beep(700, 0.12, 'sawtooth', 0.04, -500);
      else if (e === 'super') { beep(140, 0.3, 'sawtooth', 0.07, 500); }
      else if (e === 'ko') { beep(300, 0.5, 'square', 0.07, -260); }
      else if (e === 'dizzy') { beep(880, 0.09, 'square', 0.05, 220); beep(1174, 0.12, 'square', 0.04, 220); }
    }
  }

  /* ---------- 入力（タッチスティック＋右スワイプ/タップ＋キーボード） ---------- */
  const held = { l: false, r: false, u: false, d: false };
  const actQueue = [];
  function pushAct(a) { if (actQueue.length < 4) actQueue.push(a); }
  function buildInput() {
    const inp = { l: held.l, r: held.r, u: held.u, d: held.d, act: actQueue.length ? actQueue.shift() : null };
    return inp;
  }
  /* 現在の自分の向き（相対ジェスチャ変換用）。描画状態から取得 */
  let myFacing = 1;
  let myGauge = 0;

  /* スティック */
  const stick = $('stick'), knob = $('stick-knob');
  let stickId = null, lastTapDir = { dir: 0, t: 0 };
  function stickSet(dx, dy) {
    knob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
  }
  function stickHandle(e) {
    const rect = stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const max = rect.width / 2;
    const len = Math.hypot(dx, dy);
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    stickSet(dx, dy);
    const nx = dx / max, ny = dy / max;
    const wasR = held.r, wasL = held.l;
    held.r = nx > 0.38; held.l = nx < -0.38;
    held.u = ny < -0.55; held.d = ny > 0.42;
    /* ダッシュ: 同方向への倒し直しを短時間に2回 */
    const now = performance.now();
    const dir = held.r ? 1 : (held.l ? -1 : 0);
    if (dir !== 0 && ((dir === 1 && !wasR) || (dir === -1 && !wasL))) {
      if (lastTapDir.dir === dir && now - lastTapDir.t < 280) {
        const fwdScreen = myFacing === 1 ? 1 : -1;
        pushAct(dir === fwdScreen ? 'dashF' : 'dashB');
        lastTapDir = { dir: 0, t: 0 };
      } else lastTapDir = { dir: dir, t: now };
    }
  }
  stick.addEventListener('touchstart', e => { e.preventDefault(); const t = e.changedTouches[0]; stickId = t.identifier; stickHandle(t); }, { passive: false });
  stick.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === stickId) stickHandle(t); }, { passive: false });
  function stickEnd(e) {
    for (const t of e.changedTouches) if (t.identifier === stickId) {
      stickId = null; held.l = held.r = held.u = held.d = false; stickSet(0, 0);
    }
  }
  stick.addEventListener('touchend', stickEnd);
  stick.addEventListener('touchcancel', stickEnd);

  /* 右側ジェスチャ */
  const zone = $('attack-zone');
  let gz = null; // {id, pts:[{x,y,t}], t0}
  zone.addEventListener('touchstart', e => {
    e.preventDefault();
    const t = e.changedTouches[0];
    gz = { id: t.identifier, pts: [{ x: t.clientX, y: t.clientY }], t0: performance.now() };
  }, { passive: false });
  zone.addEventListener('touchmove', e => {
    e.preventDefault();
    if (!gz) return;
    for (const t of e.changedTouches) if (t.identifier === gz.id) gz.pts.push({ x: t.clientX, y: t.clientY });
  }, { passive: false });
  function zoneEnd(e) {
    if (!gz) return;
    for (const t of e.changedTouches) {
      if (t.identifier !== gz.id) continue;
      gz.pts.push({ x: t.clientX, y: t.clientY });
      classifyGesture(gz.pts, performance.now() - gz.t0);
      gz = null;
    }
  }
  zone.addEventListener('touchend', zoneEnd);
  zone.addEventListener('touchcancel', () => { gz = null; });

  function classifyGesture(pts, durMs) {
    const first = pts[0], last = pts[pts.length - 1];
    const total = Math.hypot(last.x - first.x, last.y - first.y);
    if (total < 16 && durMs < 300) { pushAct('weak'); return; }
    /* 経路を方向列（画面基準）に変換 */
    const seq = [];
    let anchor = pts[0];
    for (const p of pts) {
      const dx = p.x - anchor.x, dy = p.y - anchor.y;
      if (Math.hypot(dx, dy) < 26) continue;
      const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U');
      if (seq[seq.length - 1] !== dir) seq.push(dir);
      anchor = p;
    }
    if (!seq.length) { pushAct('weak'); return; }
    /* 自分の向きに対して相対化: F=相手方向, B=後ろ */
    const F = myFacing === 1 ? 'R' : 'L', B = myFacing === 1 ? 'L' : 'R';
    const rel = seq.map(s => s === F ? 'F' : s === B ? 'B' : s).join(',');
    if (rel === 'D,F,D,F') { pushAct(myGauge >= GAUGE_MAX ? 'super' : 'sp1'); return; }
    if (rel === 'F,D,F') { pushAct('sp2'); return; }
    if (rel === 'D,F') { pushAct('sp1'); return; }
    if (rel === 'D,B') { pushAct('sp3'); return; }
    if (rel === 'F') { pushAct('strong'); return; }
    if (rel === 'D') { pushAct('low'); return; }
    if (rel === 'U') { pushAct('aa'); return; }
    if (rel === 'B') { pushAct('throw'); return; }
    pushAct('weak');
  }

  /* キーボード（デスクトップ検証用） */
  const keyMap = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd' };
  const keyAct = { KeyJ: 'weak', KeyK: 'strong', KeyL: 'low', KeyU: 'aa', KeyI: 'throw', Digit1: 'sp1', Digit2: 'sp2', Digit3: 'super', Digit4: 'sp3', KeyO: 'sp3' };
  let lastKeyDir = { dir: 0, t: 0 };
  window.addEventListener('keydown', e => {
    if (e.target && (e.target.tagName === 'INPUT')) return;
    if (keyMap[e.code]) {
      const k = keyMap[e.code];
      if (!held[k] && (k === 'l' || k === 'r')) {
        const dir = k === 'r' ? 1 : -1, now = performance.now();
        if (lastKeyDir.dir === dir && now - lastKeyDir.t < 280) {
          const fwdScreen = myFacing === 1 ? 1 : -1;
          pushAct(dir === fwdScreen ? 'dashF' : 'dashB');
          lastKeyDir = { dir: 0, t: 0 };
        } else lastKeyDir = { dir: dir, t: now };
      }
      held[k] = true; e.preventDefault();
    }
    if (keyAct[e.code] && !e.repeat) pushAct(keyAct[e.code]);
  });
  window.addEventListener('keyup', e => { if (keyMap[e.code]) held[keyMap[e.code]] = false; });

  /* ---------- 描画（コード描画ドット絵） ---------- */
  const cv = $('game'), ctx = cv.getContext('2d');
  const FLOOR_Y = 452;
  const PALETTES = [
    { main: '#2e6ff2', dark: '#1a3f8f', accent: '#ffd23f', skin: '#f2c79b', pants: '#20304f' },
    { main: '#e83e4d', dark: '#8f1f2a', accent: '#7fe0ff', skin: '#f2c79b', pants: '#33203f' }
  ];
  function px(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); }

  function drawStage() {
    const g = ctx.createLinearGradient(0, 0, 0, 540);
    g.addColorStop(0, '#1b2450'); g.addColorStop(0.7, '#3a2b5e'); g.addColorStop(1, '#59355a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 960, 540);
    px(830, 52, 54, 54, '#f7e8b0'); // 月
    px(838, 44, 38, 8, '#f7e8b0'); px(838, 100, 38, 8, '#f7e8b0');
    /* 遠景ビル */
    const buildings = [[0, 210, 120], [130, 170, 90], [230, 230, 140], [380, 180, 100], [490, 215, 130], [630, 165, 95], [735, 225, 120], [865, 195, 95]];
    for (const [bx, by, bw] of buildings) {
      px(bx, by, bw, FLOOR_Y - by, '#141a38');
      ctx.fillStyle = '#ffd76e';
      for (let wy = by + 14; wy < FLOOR_Y - 16; wy += 22)
        for (let wx = bx + 10; wx < bx + bw - 12; wx += 20)
          if ((wx * 7 + wy * 13) % 5 === 0) ctx.fillRect(wx, wy, 8, 10);
    }
    /* 地面 */
    px(0, FLOOR_Y, 960, 88, '#232038');
    px(0, FLOOR_Y, 960, 6, '#57406e');
    ctx.fillStyle = '#2e2749';
    for (let x = 0; x < 960; x += 48) ctx.fillRect(x, FLOOR_Y + 34, 30, 5);
  }

  function drawFighter(p) {
    const pal = PALETTES[p.color];
    const bx = p.x, by = FLOOR_Y - p.y; // 足元
    const f = p.face;
    const t = p.stateT;
    const walkBob = (p.state === 'idle' && (p.lastInput && (p.lastInput.l || p.lastInput.r))) ? Math.sin(performance.now() / 90) * 2 : 0;
    let hipY = by - 52 + walkBob, torsoH = 34;
    if (p.crouch) { hipY = by - 36; torsoH = 26; }
    if (p.state === 'ko') {
      /* 倒れ */
      px(bx - 40, by - 14, 80, 12, pal.pants);
      px(bx - 40 + (f === 1 ? 62 : 6), by - 20, 16, 14, pal.skin);
      px(bx - 16, by - 16, 34, 13, pal.main);
      return;
    }
    const lean = p.state === 'hit' ? -f * 5 : 0;
    const cx = bx + lean;
    /* 脚 */
    const kicking = p.state === 'attack' && (p.move === 'strong');
    const lowAtk = p.state === 'attack' && p.move === 'low';
    const tatsu = p.state === 'attack' && p.move === 'sp3' && t >= MOVES.sp3.startup;
    if (tatsu) {
      px(cx + f * 2, hipY - 4, f * 46, 10, pal.pants);
      px(cx + f * 46, hipY - 6, f * 12, 9, '#e8ecf8');
      px(cx - f * 4, hipY + 10, -f * 30, 9, pal.pants);
      px(cx - f * 32, hipY + 9, -f * 10, 8, '#e8ecf8');
    } else if (kicking && t >= MOVES.strong.startup) {
      px(cx - 6, hipY, 12, 26, pal.pants);
      px(cx + f * 4, hipY - 6, f * 44, 11, pal.pants);
      px(cx + f * 46, hipY - 8, f * 12, 9, '#e8ecf8');
    } else if (lowAtk && t >= MOVES.low.startup) {
      px(cx - 8, by - 12, 14, 12, pal.pants);
      px(cx + f * 2, by - 10, f * 46, 9, pal.pants);
      px(cx + f * 46, by - 11, f * 12, 8, '#e8ecf8');
    } else if (p.y > 0) {
      px(cx - 12, hipY, 11, 22, pal.pants);
      px(cx + 3, hipY + 4, 11, 18, pal.pants);
      px(cx - 13, hipY + 21, 13, 6, '#e8ecf8'); px(cx + 2, hipY + 21, 13, 6, '#e8ecf8');
    } else {
      px(cx - 13, hipY, 12, by - hipY - 4, pal.pants);
      px(cx + 2, hipY, 12, by - hipY - 4, pal.pants);
      px(cx - 15, by - 5, 15, 5, '#e8ecf8'); px(cx + 1, by - 5, 15, 5, '#e8ecf8');
    }
    /* 胴 */
    const torsoY = hipY - torsoH;
    px(cx - 14, torsoY, 28, torsoH, p.state === 'block' ? pal.dark : pal.main);
    px(cx - 14, torsoY + 8, 28, 5, pal.accent); // 帯
    /* 頭 */
    const headY = torsoY - 20;
    px(cx - 9, headY, 18, 18, pal.skin);
    px(cx - 9, headY, 18, 6, pal.dark); // 鉢巻
    px(cx + (f === 1 ? 4 : -16), headY + 2, 12, 4, pal.accent);
    px(cx + (f === 1 ? 3 : -6), headY + 9, 3, 3, '#20242e'); // 目
    /* 腕 */
    const punching = p.state === 'attack' && (p.move === 'weak' || p.move === 'airweak') && t >= 4;
    const rising = p.state === 'attack' && p.move === 'sp2';
    const throwing = p.state === 'attack' && p.move === 'throw' && t >= 4;
    const shooting = p.state === 'attack' && (p.move === 'sp1' || p.move === 'super');
    if (rising) {
      px(cx + f * 6, torsoY - 22, 10, 26, pal.main);
      px(cx + f * 5, torsoY - 30, 12, 10, pal.skin);
      px(cx - f * 14, torsoY + 4, 10, 20, pal.dark);
    } else if (punching || throwing) {
      const len = throwing ? 34 : 40;
      px(cx + f * 10, torsoY + 6, f * len, 10, pal.main);
      px(cx + f * (10 + len), torsoY + 5, f * 11, 11, pal.skin);
      px(cx - f * 16, torsoY + 8, 10, 18, pal.dark);
    } else if (shooting && t >= 6) {
      px(cx + f * 10, torsoY + 8, f * 30, 9, pal.main);
      px(cx + f * 10, torsoY + 18, f * 30, 9, pal.dark);
      px(cx + f * 40, torsoY + 6, f * 10, 11, pal.skin);
      px(cx + f * 40, torsoY + 17, f * 10, 11, pal.skin);
    } else if (p.state === 'block' || p.guarding) {
      px(cx + f * 12, torsoY + 2, 9, 26, pal.dark);
      px(cx + f * 11, torsoY + 4, 11, 11, pal.skin);
    } else {
      px(cx + f * 12, torsoY + 6, 9, 22, pal.main);
      px(cx + f * 12, torsoY + 26, 10, 9, pal.skin);
      px(cx - f * 20, torsoY + 6, 9, 22, pal.dark);
      px(cx - f * 21, torsoY + 26, 10, 9, pal.skin);
    }
    if (p.state === 'dizzy') { /* 気絶: 頭上に星が回る */
      const now = performance.now() / 130;
      for (let k = 0; k < 3; k++) {
        const ang = now + k * (Math.PI * 2 / 3);
        px(cx + Math.cos(ang) * 17 - 3, headY - 13 + Math.sin(ang) * 4, 6, 6, '#ffd23f');
      }
    }
    if (p.invuln > 0 && p.state === 'attack') { /* 上昇技の残像風 */
      ctx.globalAlpha = 0.25; px(cx - 18, torsoY - 34, 36, 10, '#bfe9ff'); ctx.globalAlpha = 1;
    }
    /* 影 */
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.ellipse(bx, FLOOR_Y + 8, 30 - Math.min(14, p.y / 12), 6, 0, 0, Math.PI * 2); ctx.fill();
  }

  function drawProjectile(q) {
    const y = FLOOR_Y - q.y - 20;
    if (q.big) {
      px(q.x - 22, y - 16, 44, 32, '#ff9a3d'); px(q.x - 14, y - 10, 28, 20, '#ffd23f'); px(q.x - 6, y - 5, 12, 10, '#fff3c4');
    } else {
      px(q.x - 11, y - 9, 22, 18, '#3fa9f5'); px(q.x - 6, y - 5, 12, 10, '#bfe9ff');
    }
  }

  function render(state) {
    drawStage();
    for (const q of state.projectiles) drawProjectile(q);
    const sorted = state.f.slice().sort((a, b) => a.y - b.y);
    for (const p of sorted) drawFighter(p);
  }

  /* ---------- HUD ---------- */
  const hpEls = [$('hp1'), $('hp2')], gaugeEls = [$('gauge1'), $('gauge2')], winsEls = [$('wins1'), $('wins2')];
  let lastAnnounce = null, lastPhase = null, resultShown = false;
  function updateHUD(state, myIdx) {
    for (let i = 0; i < 2; i++) {
      hpEls[i].style.width = Math.max(0, state.f[i].hp / MAX_HP * 100) + '%';
      gaugeEls[i].style.width = (state.f[i].gauge / GAUGE_MAX * 100) + '%';
      gaugeEls[i].classList.toggle('full', state.f[i].gauge >= GAUGE_MAX);
      winsEls[i].textContent = '●'.repeat(state.f[i].wins);
    }
    $('timer').textContent = state.phase === 'intro' || state.phase === 'fight' || state.phase === 'roundEnd'
      ? Math.max(0, state.timer) : 99;
    const ann = state.announce || '';
    if (ann !== lastAnnounce) { $('announce').textContent = ann; lastAnnounce = ann; }
    $('sub-announce').textContent = state.sub || '';
    if (state.phase === 'matchEnd' && !resultShown) {
      resultShown = true;
      const iWon = state.winner === myIdx;
      $('result-text').textContent = currentMode === 'training' ? '終了' : (iWon ? 'YOU WIN' : 'YOU LOSE');
      $('result').classList.remove('hidden');
      $('btn-rematch').style.display = currentMode === 'training' ? 'none' : '';
    }
    if (state.phase !== 'matchEnd' && resultShown) { resultShown = false; $('result').classList.add('hidden'); }
    lastPhase = state.phase;
  }

  /* ---------- ゲーム進行（ローカル: トレーニング / ホスト） ---------- */
  let currentMode = null; // 'training' | 'host' | 'guest'
  let fight = null;       // ローカルエンジン（training/host）
  let viewState = null;   // 描画用スナップショット
  let rafId = null;
  let net = null;         // {peer, conn, isHost}
  const INPUT_DELAY = 3;
  let localDelayQueue = [], remoteDelayQueue = [], lastRemoteInput = emptyInput();

  function makeSnapshotState(f) { return f.snapshot(); }

  function localLoop() {
    rafId = requestAnimationFrame(localLoop);
    if (!fight) return;
    let in1, in2;
    if (currentMode === 'training') {
      in1 = buildInput();
      in2 = emptyInput();
    } else { /* host */
      localDelayQueue.push(buildInput());
      in1 = localDelayQueue.length > INPUT_DELAY ? localDelayQueue.shift() : emptyInput();
      if (remoteDelayQueue.length > INPUT_DELAY) lastRemoteInput = remoteDelayQueue.shift();
      in2 = { l: lastRemoteInput.l, r: lastRemoteInput.r, u: lastRemoteInput.u, d: lastRemoteInput.d, act: lastRemoteInput.act };
      lastRemoteInput = Object.assign({}, lastRemoteInput, { act: null });
    }
    fight.step(in1, in2);
    playEvents(fight.events);
    viewState = makeSnapshotState(fight);
    myFacing = fight.f[0].face; myGauge = fight.f[0].gauge;
    render(viewStateAsFight(viewState));
    updateHUD(viewState, 0);
    if (currentMode === 'host' && net && net.conn && net.conn.open) {
      try { net.conn.send({ t: 'state', s: viewState }); } catch (e) {}
    }
  }

  /* スナップショットを描画用オブジェクトに変換 */
  function viewStateAsFight(s) {
    return { f: s.f, projectiles: s.pr };
  }

  /* ---------- ゲスト側 ---------- */
  let guestView = null; // Fightインスタンスを描画専用に流用
  function guestLoop() {
    rafId = requestAnimationFrame(guestLoop);
    if (net && net.conn && net.conn.open) {
      try { net.conn.send({ t: 'in', inp: buildInput() }); } catch (e) {}
    }
    if (guestView) {
      const s = guestView.snapshot();
      myFacing = guestView.f[1].face; myGauge = guestView.f[1].gauge;
      render(viewStateAsFight(s));
      updateHUD(s, 1);
    }
  }

  /* ---------- 画面遷移・モード開始 ---------- */
  function stopLoop() { if (rafId) cancelAnimationFrame(rafId); rafId = null; }
  /* 可能な環境では全画面化して横画面ロックを試みる（失敗してもエラーにしない） */
  function tryLandscapeLock() {
    try {
      if (!('ontouchstart' in window)) return;
      const el = document.documentElement;
      if (!el || !el.requestFullscreen) return;
      const pr = el.requestFullscreen();
      const lock = () => { try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) {} };
      if (pr && pr.then) pr.then(lock).catch(() => {});
    } catch (e) {}
  }
  function enterGame(mode) {
    currentMode = mode;
    tryLandscapeLock();
    resultShown = false;
    $('result').classList.add('hidden');
    show('game');
    stopLoop();
    if (mode === 'training') {
      fight = new Fight('training');
      fight.startRound();
      localDelayQueue = [];
      localLoop();
    } else if (mode === 'host') {
      fight = new Fight('versus');
      fight.startRound();
      localDelayQueue = []; remoteDelayQueue = []; lastRemoteInput = emptyInput();
      localLoop();
    } else if (mode === 'guest') {
      guestView = new Fight('versus');
      guestLoop();
    }
  }
  function leaveToTitle() {
    stopLoop();
    closeNet();
    currentMode = null; fight = null; guestView = null;
    $('net-info').textContent = '';
    show('title');
  }

  $('btn-training').addEventListener('click', () => enterGame('training'));
  $('btn-exit').addEventListener('click', leaveToTitle);
  $('btn-result-exit').addEventListener('click', leaveToTitle);
  $('btn-rematch').addEventListener('click', () => {
    if (currentMode === 'host' && fight) {
      fight.f[0].wins = 0; fight.f[1].wins = 0; fight.f[0].gauge = 0; fight.f[1].gauge = 0;
      fight.round = 1; fight.winner = -1; fight.startRound();
    } else if (currentMode === 'guest' && net && net.conn && net.conn.open) {
      net.conn.send({ t: 'rematch' });
    }
  });

  /* ---------- オンライン（PeerJS） ---------- */
  const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function makeCode() {
    let s = '';
    for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
  }
  const PEER_PREFIX = 'online-fighter-v1-';
  function setOnlineMsg(t) { $('online-msg').textContent = t || ''; }

  function closeNet() {
    if (net) {
      try { if (net.conn) net.conn.close(); } catch (e) {}
      try { if (net.peer) net.peer.destroy(); } catch (e) {}
      net = null;
    }
  }
  function onDisconnected() {
    if (currentMode === 'host' || currentMode === 'guest') {
      stopLoop();
      $('announce').textContent = '接続が切れました';
      $('sub-announce').textContent = '';
      setTimeout(leaveToTitle, 1600);
    }
  }

  function wireConn(conn, isHost) {
    conn.on('data', data => {
      if (!data || typeof data !== 'object') return;
      if (isHost) {
        if (data.t === 'in' && data.inp) {
          remoteDelayQueue.push({ l: !!data.inp.l, r: !!data.inp.r, u: !!data.inp.u, d: !!data.inp.d, act: data.inp.act || null });
          if (remoteDelayQueue.length > 30) remoteDelayQueue.splice(0, remoteDelayQueue.length - 30);
        } else if (data.t === 'rematch') {
          if (fight && fight.phase === 'matchEnd') $('btn-rematch').click();
        } else if (data.t === 'ping') {
          try { conn.send({ t: 'pong', ts: data.ts }); } catch (e) {}
        }
      } else {
        if (data.t === 'state' && guestView) {
          guestView.applySnapshot(data.s);
          playEvents(data.s.phase === 'fight' && data.s.announce === 'K.O.' ? ['ko'] : []);
        } else if (data.t === 'pong') {
          const rtt = Math.round(performance.now() - data.ts);
          $('net-info').textContent = 'RTT ' + rtt + 'ms';
        }
      }
    });
    conn.on('close', onDisconnected);
    conn.on('error', onDisconnected);
  }

  /* ゲスト: RTT計測 */
  setInterval(() => {
    if (currentMode === 'guest' && net && net.conn && net.conn.open) {
      try { net.conn.send({ t: 'ping', ts: performance.now() }); } catch (e) {}
    }
  }, 2000);

  $('btn-online').addEventListener('click', () => { setOnlineMsg(''); show('online'); });
  $('btn-online-back').addEventListener('click', () => show('title'));

  $('btn-create').addEventListener('click', () => {
    if (typeof Peer === 'undefined') { setOnlineMsg('通信ライブラリを読み込めませんでした'); return; }
    closeNet();
    const code = makeCode();
    setOnlineMsg('ルームを作成中…');
    const peer = new Peer(PEER_PREFIX + code);
    net = { peer: peer, conn: null, isHost: true };
    peer.on('open', () => {
      $('room-code').textContent = code;
      const url = location.origin + location.pathname + '?room=' + code;
      $('room-url').value = url;
      $('wait-msg').textContent = '相手の参加を待っています…';
      show('wait');
    });
    peer.on('connection', conn => {
      if (net.conn) { conn.close(); return; } // 1対1のみ
      net.conn = conn;
      conn.on('open', () => { wireConn(conn, true); enterGame('host'); });
    });
    peer.on('error', err => {
      if (err && err.type === 'unavailable-id') { setOnlineMsg('コードが重複しました。もう一度お試しください'); }
      else setOnlineMsg('接続エラーが発生しました');
      closeNet();
    });
  });

  function joinRoom(code) {
    code = (code || '').trim().toUpperCase();
    if (code.length !== 6) { setOnlineMsg('6文字の招待コードを入力してください'); return; }
    if (typeof Peer === 'undefined') { setOnlineMsg('通信ライブラリを読み込めませんでした'); return; }
    closeNet();
    setOnlineMsg('接続中…');
    const peer = new Peer();
    net = { peer: peer, conn: null, isHost: false };
    peer.on('open', () => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
      net.conn = conn;
      let opened = false;
      conn.on('open', () => { opened = true; wireConn(conn, false); enterGame('guest'); });
      setTimeout(() => {
        if (!opened && currentMode !== 'guest') {
          setOnlineMsg('ルームが見つかりませんでした');
          closeNet();
        }
      }, 9000);
    });
    peer.on('error', err => {
      if (err && err.type === 'peer-unavailable') setOnlineMsg('ルームが見つかりませんでした');
      else if (currentMode !== 'guest') setOnlineMsg('接続エラーが発生しました');
    });
  }
  $('btn-join').addEventListener('click', () => joinRoom($('input-code').value));
  $('btn-copy').addEventListener('click', () => {
    const el = $('room-url'); el.select();
    if (navigator.clipboard) navigator.clipboard.writeText(el.value);
    else document.execCommand('copy');
    $('wait-msg').textContent = 'URLをコピーしました';
  });
  $('btn-wait-leave').addEventListener('click', () => { closeNet(); show('title'); });

  /* 参加URLで開かれた場合 */
  const params = new URLSearchParams(location.search);
  if (params.get('room')) {
    $('input-code').value = params.get('room').toUpperCase();
    show('online');
    setOnlineMsg('招待URLから開きました。「参加」を押してください');
  }
  /* 検証用: ?training でトレーニングを自動開始 */
  if (params.get('training')) enterGame('training');
  else if (!params.get('room')) show('title');
})();
}
