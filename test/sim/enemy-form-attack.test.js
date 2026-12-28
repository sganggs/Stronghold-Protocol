// test/sim/enemy-form-attack.test.js — an enemy whose model took another form attacks with that form's clip
// (data/enemies.json `attackAnim.forms`, shared/enemyForms.js; server/sim/ai.js formAttack / attackWindup / attackStand).
// Run: node --test test/sim/enemy-form-attack.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import { TICK } from '../../server/sim/constants.js';
import { attackStand, attackWindup } from '../../server/sim/ai.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import * as bossesMod from '../../server/sim/content/bosses.js';
import { FORM_ATTACKS } from '../../shared/enemyForms.js';
import { FORMS } from '../../public/js/render/units.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../data/${p}`, import.meta.url), 'utf8'));
const FILES = ['enemies.json', ...readdirSync(new URL('../../data/versions', import.meta.url)).map((v) => `versions/${v}/enemies.json`)];
const DATA = FILES.map(read);
const ENEMIES = Object.assign({}, ...DATA);
const WALL = chessRec({ id: 't_wall', profession: 'TANK', stats: { atk: 0, maxHp: 1e9, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null });

/** A wall that never attacks and one enemy of the data, standing still. */
function field(key, pos = [9, 5]) {
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 7, autoFinish: false, timeLimit: 600,
    defs: { chess: { t_wall: WALL }, enemies: { [key]: ENEMIES[key] } }, kits: { t_wall: () => ({ trait: { noAttack: true } }) },
    units: [{ chessId: 't_wall', row: 9, col: 5 }], hooks: ['attack'], captureNoisy: true,
  });
  h.step();
  return { h, e: h.spawn(key, { pos, routeIndex: 0, mods: { speedMul: 0 } }) };
}
const ticks = (s) => Math.round(s / TICK);
const wind = (e) => ticks(attackWindup(e));
/** The wind-ups of the next `n` attacks. */
function winds(h, e, n) {
  const out = [];
  let from = null;
  for (let i = 0; i < 900 && out.length < n; i++) {
    const made = e.stats.attacks;
    h.step();
    if (e.swing) from ??= h.b.tickCount;
    if (e.stats.attacks > made) { out.push(h.b.tickCount - from); from = null; }
  }
  return out;
}

test('data: the attack of every form that is timed otherwise is in `attackAnim.forms`; the page draws the same clips', () => {
  for (const [id, forms] of Object.entries(FORMS)) {
    if (!id.startsWith('enemy_')) continue;
    for (const [form, { roles }] of Object.entries(forms)) {
      if (!roles.attack?.loop || form === 'reborn') continue;   // (it does not attack while it is reborn)
      assert.equal(FORM_ATTACKS[id]?.[form]?.clip, roles.attack.loop, `${id} ${form}`);
      assert.equal(roles.timingMode, String(FORM_ATTACKS[id][form].mode), `${id} ${form}`);
    }
  }
  DATA.forEach((enemies, i) => {
    for (const [k, r] of Object.entries(enemies)) {
      for (const [form, c] of Object.entries(r.attackAnim?.forms ?? {})) assert.equal(c.clip, FORM_ATTACKS[r.spine][form].clip, `${FILES[i]} ${k}`);
    }
  });
  assert.deepEqual(ENEMIES.enemy_1535_wlfmster.attackAnim.forms, { form2: { clip: 'B_Attack', dur: 2, hit: 0.633, max: -1, shot: 0 } });
  assert.equal(ENEMIES.enemy_1116_liprr.attackAnim.forms, undefined, '普通囚犯: its three collars are timed alike');
});

test('the wind-up follows the form: 扎罗 39 frames instead of 15, 杰斯顿 69 instead of 29; the stand its clip', () => {
  for (const [key, form, before, after] of [
    ['enemy_1535_wlfmster', 'form2', 15, 39], ['enemy_1516_jakill', 'form2', 29, 69], ['enemy_1525_blkswb', 'form2', 15, 15],
    ['enemy_1172_dugago', 'fly', 26, 24], ['enemy_1388_wingnt', 'thrown', 18, 15],
  ]) {
    const { h, e } = field(key);
    e.blockedBy = h.unit('t_wall');
    e.form = null;
    assert.equal(wind(e), before, key);
    e.form = form;
    assert.equal(wind(e), after, `${key} ${form}`);
  }
  const { e } = field('enemy_1535_wlfmster', [9, 8]);
  e.form = 'form2';
  const st = attackStand(e);
  assert.equal(ticks(st.wind + st.rest), 120 + 1, 'its clip slowed down to the whole interval');
});

test('假想敌：骨刺: Attack_A while hidden, Attack_B once revealed or blocked; it looks every 0.3 s, and a change cuts the attack under way for the new form\'s own', () => {
  const { h, e } = field('enemy_9008_acbunn', [9, 6]);
  const reveal = (on) => (on ? h.b.addBuff(e, { key: 'test:reveal', persist: true, flags: { reveal: true } }) : h.b.removeBuff(e, 'test:reveal'));
  for (const [on, form, from, to] of [[true, 'revealed', 17, 23], [false, null, 23, 17]]) {
    assert.ok(h.runUntil(() => e.swing, 10));
    assert.equal(e.swing.at - h.b.tickCount + 1, from);
    const old = e.swing, made = e.stats.attacks;
    reveal(on);
    assert.ok(h.runUntil(() => e.form === form, 1));
    assert.equal(e.swing, null);
    assert.equal(e.stats.attacks, made, 'the old swing never strikes');
    assert.ok(h.runUntil(() => e.swing, 3 * TICK), 'the next one starts at once');
    assert.notEqual(e.swing, old);
    assert.equal(e.swing.at - h.b.tickCount + 1, to);
    assert.ok(h.runUntil(() => e.stats.attacks > made, 2));
  }
  reveal(true);
  reveal(false);
  h.run(0.4);
  assert.equal(e.form, null, 'back before it looks: nothing changes');
});

const pours = (h) => h.eventsOf('fx').filter((f) => f[1] === 'zone' && f[4]?.kind === 'barrel').length;

test('咸鳞汁推荐者: its first block changes its form, then it pours the barrel out on Attack, and strikes on B_Attack', () => {
  const { h, e } = field('enemy_10044_wintun');
  assert.ok(h.runUntil(() => e.blockedBy, 1));
  assert.equal(e.form, 'poured');
  assert.equal(e.findBuff('ab:barrel'), null);
  const from = h.b.tickCount;
  assert.ok(h.runUntil(() => pours(h), 2));
  assert.ok(Math.abs(h.b.tickCount - from - 22) <= 1, `${h.b.tickCount - from}`);
  assert.equal(e.stats.attacks, 0);
  assert.deepEqual(winds(h, e, 2), [15, 15]);
  h.run(10);
  assert.equal(pours(h), 1);
  assert.equal(h.eventsOf('fx').filter((f) => f[4]?.form === 'poured').length, 1);
});

/** 咸鳞汁推荐者 on the tick after it began to pour. */
function pouring() {
  const { h, e } = field('enemy_10044_wintun');
  assert.ok(h.runUntil(() => e.form === 'poured' && e.findBuff('ab:channel'), 1));
  return { h, e };
}

test('咸鳞汁推荐者 pours the barrel out where it is no longer blocked too; a stun before the strike frame costs it, 麻痹, 缴械, 恐惧, 战栗 and 沉默 do not', () => {
  const free = pouring();
  free.h.b.retreat(free.h.unit('t_wall'), {});
  free.h.run(1);
  assert.equal(pours(free.h), 1);
  const cut = pouring();
  cut.h.b.applyStatus(cut.e, 'stun', { duration: 0.5, source: null });
  cut.h.run(12);
  assert.equal(pours(cut.h), 0);
  assert.ok(cut.e.stats.attacks > 1, 'its blows go on');
  assert.equal(cut.h.b.errors.length, 0);
  for (const status of ['disarm', 'fear', 'tremble', 'silence']) {
    const { h, e } = pouring();
    h.b.applyStatus(e, status, { duration: 1.5, source: null });
    h.run(1);
    assert.equal(pours(h), 1, status);
    assert.equal(e.stats.attacks, 0);
    assert.equal(h.b.errors.length, 0);
  }
  const { h, e } = pouring();
  h.b.applyStatus(e, 'palsy', { duration: 60, value: 2, source: null });
  h.run(1);
  assert.equal(pours(h), 1, 'palsy');
  assert.equal(e.findBuff('palsy').stacks, 2, 'no stack is spent on it');
  h.run(12);
  assert.equal(e.findBuff('palsy'), null, 'its blows spend them');
  for (const status of ['disarm', 'stun']) {
    const held = field('enemy_10044_wintun');
    held.h.b.applyStatus(held.e, status, { duration: 2, source: null });
    held.h.run(1.9);
    assert.equal(held.e.form, 'poured');
    assert.equal(held.e.findBuff('ab:channel'), null, `it does not begin under ${status}`);
    held.h.run(1);
    assert.equal(pours(held.h), 1, `${status}: the first thing it does after`);
    assert.equal(held.e.stats.attacks, 0);
  }
});

test('寻路者阵地破坏者 and 寻路者信使 shoot on Attack_B while they carry ammo (two rounds, one), then strike on Attack_A at their blocker only', () => {
  for (const [key, want] of [['enemy_1216_cansld', [41, 41, 26, 26]], ['enemy_1219_mtrbty', [13, 16, 16]]]) {
    const { h, e } = field(key);
    assert.equal(e.form, 'loaded');
    assert.deepEqual(winds(h, e, want.length), want, key);
    assert.equal(e.form, null);
    const far = field(key, [9, 7]);
    assert.ok(far.h.runUntil(() => far.e.stats.attacks === (key === 'enemy_1216_cansld' ? 2 : 1), 20));
    assert.equal(far.e.form, null, `${key}: the last round is spent as the shot leaves`);
    assert.ok(far.h.b.projectiles.list.length, 'which is still in flight');
    far.h.run(30);
    assert.equal(far.e.stats.attacks, key === 'enemy_1216_cansld' ? 2 : 1, `${key}: out of ammo it no longer shoots`);
  }
});

test('寻路者阵地破坏者: both shells hit the operators on the 3×3 around the target, its blows only its blocker', () => {
  const at = [[9, 5], [10, 6], [10, 5], [9, 3], [10, 4]];   // the target, its corner, its side, two tiles off, another corner (隐匿)
  const key = 'enemy_1216_cansld';
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 7, autoFinish: false, timeLimit: 600,
    defs: { chess: { t_wall: WALL }, enemies: { [key]: ENEMIES[key] } }, kits: { t_wall: () => ({ trait: { noAttack: true } }) },
    units: at.map(([row, col], i) => ({ uid: i + 1, chessId: 't_wall', row, col })), captureNoisy: true,
  });
  h.step();
  const units = at.map((_, i) => h.unit(i + 1));
  h.b.addBuff(units[4], { key: 'test:stealth', persist: true, flags: { stealth: true } });
  const e = h.spawn(key, { pos: [9, 5], routeIndex: 0, mods: { speedMul: 0 } });
  const taken = () => units.map((u) => u.stats.taken / e.s.atk);
  assert.ok(h.runUntil(() => e.stats.attacks === 1, 10));
  h.run(1);
  assert.equal(e.blockedBy, units[0]);
  assert.deepEqual(taken(), [1, 1, 1, 0, 0], 'the first shell');
  assert.ok(h.runUntil(() => e.stats.attacks === 2, 10));
  assert.equal(e.form, null, 'the second one leaves it without ammo');
  h.run(1);
  assert.deepEqual(taken(), [2, 2, 2, 0, 0], 'the second shell');
  assert.ok(h.runUntil(() => e.stats.attacks === 3, 10));
  h.run(1);
  assert.deepEqual(taken(), [3, 2, 2, 0, 0], 'a blow');
  assert.equal(h.b.errors.length, 0);
});

test('寻路者阵地破坏者: a shell flies on to where its target stood and bursts there; the burst can be dodged', () => {
  const at = [[9, 5], [10, 5], [10, 6]], key = 'enemy_1216_cansld';
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 7, autoFinish: false, timeLimit: 600,
    defs: { chess: { t_wall: WALL }, enemies: { [key]: ENEMIES[key] } }, kits: { t_wall: () => ({ trait: { noAttack: true } }) },
    units: at.map(([row, col], i) => ({ uid: i + 1, chessId: 't_wall', row, col })), captureNoisy: true,
  });
  h.step();
  const [target, beside, nimble] = at.map((_, i) => h.unit(i + 1));
  h.b.addBuff(nimble, { key: 'test:dodge', persist: true, mods: { dodgePhys: 1 } });
  const e = h.spawn(key, { pos: [9, 5], routeIndex: 0, mods: { speedMul: 0 } });
  assert.ok(h.runUntil(() => e.stats.attacks === 1, 10));
  assert.equal(target.stats.taken, 0, 'still in flight');
  h.b.retreat(target, {});
  h.run(1);
  assert.equal(beside.stats.taken, e.s.atk);
  assert.equal(nimble.stats.taken, 0);
  assert.equal(h.b.errors.length, 0);
});

/** 扎罗 in its second form (past its invincible time) next to a wall; `hits`: [tick, amount] of what it deals. */
function wolf() {
  const { h, e } = field('enemy_1535_wlfmster', [9, 6]);
  h.b.kill(e, null);
  assert.ok(h.runUntil(() => e.form === 'form2' && !e.s.flags.invulnerable && !e.swing, 120), 'the second form');
  const hits = [], strikes = [];
  h.b.on('damaged', (c) => { if (c.source === e) hits.push([h.b.tickCount, c.amount]); });
  h.b.on('attack', (c) => { if (c.attacker === e) strikes.push(h.b.tickCount); });
  return { h, e, hits, strikes, attack: () => { const n = strikes.length; assert.ok(h.runUntil(() => strikes.length > n, 10), 'an attack'); } };
}

test('扎罗, second form: its second hit comes on the second strike frame of its slowed clip; a stun between the two takes it away, 缴械 and 恐惧 do not', () => {
  const { h, e, hits, strikes, attack } = wolf();
  attack();
  h.run(2);
  const T = e.s.intervalExact;
  const gap = Math.ceil(28 * (T / 2) - 1e-3) - Math.ceil(19 * (T / 2) - 1e-3);   // frames 19 and 28 of a 2 s clip played over T s
  assert.ok(gap > 9, `slowed down (${T} s)`);
  assert.equal(hits[0][0], strikes[0], 'the first on the strike');
  assert.ok(Math.abs(hits[1][0] - strikes[0] - gap) <= 1, `${hits[1][0] - strikes[0]} ticks after the first (${gap})`);
  assert.equal(hits[1][1], hits[0][1], 'at 100 % ATK too');

  for (const [status, second] of [['stun', 0], ['disarm', 1], ['fear', 1]]) {
    attack();
    hits.length = 0;
    h.step(5);
    h.b.applyStatus(e, status, { duration: 0.2, source: null });
    h.run(1.5);
    assert.equal(hits.length, second, status);
  }
  assert.equal(h.b.errors.length, 0);
});

test('“自在” and 锏 keep both hits on one frame', () => {
  for (const key of ['enemy_1517_xi', 'enemy_1525_blkswb']) {
    const { h, e } = field(key);
    const at = [];
    h.b.kill(e, null);
    assert.ok(h.runUntil(() => e.form === 'form2', 120), key);
    h.b.on('damaged', (c) => { if (c.source === e && (c.dmg.isAttack || c.dmg.tags?.includes('secondHit'))) at.push(h.b.tickCount); });
    assert.ok(h.runUntil(() => at.length >= 2, 60), key);
    assert.equal(at[0], at[1], key);
  }
});
