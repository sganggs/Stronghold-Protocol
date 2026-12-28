// test/kits/multi-hit-attacks.test.js — an attack that hits several times makes each hit on its own strike frame of the clip, or a fixed time
// after the one before (data `more` / `gap`; attackClock.js swingPlan `later`, ai.js volleyTick), in 30 frames a second: an ordinary attack,
// those of a skill that lasts, and a "next attack".
// Run: node --test test/kits/multi-hit-attacks.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';

const dir = (v) => fileURLToPath(new URL(`../../data${v ? `/versions/${v}` : ''}`, import.meta.url));
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
after(() => setGameData(null));

/** skill → the frames of the hits of its "next attack", from the first one (its clip sped up to the attack interval). */
const VOLLEYS = {
  '至简 S2': [0, 6], '信仰搅拌机 S1': [0, 4, 9], '风笛 S2': [0, 5], '灵知 S1': [0, 6], '赫拉格 S1': [0, 3], '艾丽妮 S1': [0, 7],
  '帕拉斯 S1': [0, 2], '酒神 S1': [0, 12], '阿斯卡纶 S1': [0, 8], '灰喉 S1': [0, 6], '摆渡人 S1': [0, 1, 2], '历阵锐枪芬 S1': [0, 7],
  '奥尔佳 S1': [0, 7],
};

/** … and of the attacks a skill makes while it lasts. */
const LASTING = {
  '风笛 S3': [0, 3, 6], '琳琅诗怀雅 S3': [0, 8], '送葬人 S2': [0, 4], '寒芒克洛丝 S1': [0, 4], '玛恩纳 S2': [0, 8], '山 S3': [0, 5],
  '赫拉格 S2': [0, 2], '斩业星熊 S2': [0, 5, 10], '赤刃明霄陈 S1': [0, 6], '赤刃明霄陈 S3': [0, 2, 4], '灰喉 S2': [0, 5, 9], '新约能天使 S3': [0, 3, 6, 9, 12], 'Stormeye S3': [0, 4],
};
/** operator → the frames of the hits of its ordinary attacks, from the first one. */
const ORDINARY = { '陈 S2': [0, 15], '艾丽妮 S2': [0, 3], '锏 S2': [0, 8], '砾 S1': [0, 6] };

const sources = new Map();
function source(version) {
  if (!sources.has(version)) sources.set(version, loadData(dir(version), { log: QUIET }));
  const data = sources.get(version);
  setGameData(data);
  return data;
}

/** Every placeable skill of every operator, once: [name S-number, version, unit]. */
function picks() {
  const out = new Map();
  for (const version of ['', 'act3autochess-v3_1_1', 'act1autochess-v1_1', 'act2autochess-v2_1']) {
    const data = source(version);
    const add = (name, i, unit) => { const k = `${name} S${i + 1}`; if (!out.has(k)) out.set(k, [version, unit]); };
    for (const [id, c] of Object.entries(data.chess)) if (id.endsWith('_b')) (c.skills ?? []).forEach((s, i) => add(c.name, s.index ?? i, { chessId: id, skillIndex: s.index ?? i }));
    const slot = Object.entries(data.backups?.diy?.slots ?? {}).find(([, s]) => s.tier >= 5)?.[0];
    for (const [charId, op] of Object.entries(data.backups?.units ?? {})) {
      const form = Object.values(op.forms ?? {})[0];
      if (form && slot) (form.skills ?? []).forEach((s, i) => add(op.name, s.index ?? i, { diy: { slot, charId, skillIndex: i }, elite: true }));
    }
  }
  return out;
}
const PICKS = picks();

/** A battle with that operator (its bar full) and one dummy on the tile in front of it. */
function field(key, { hp = 1e9, ready = true } = {}) {
  const [version, unit] = PICKS.get(key);
  const data = source(version);
  const enemies = { ...data.enemies, enemy_dummy: enemyRec({ key: 'enemy_dummy', hp, atk: 0, speed: 0 }) };
  const h = makeBattle({ seed: 3, autoFinish: false, timeLimit: 200, data: new DataSource({ ...data, enemies }), units: [{ uid: 1, row: 10, col: 5, ...unit }],
    hooks: ['damaged', 'attack', 'skillStart', 'skillEnd'], captureNoisy: true });
  const u = h.unit(1), e = h.spawn('enemy_dummy', { pos: [10, 6] });
  h.step();
  if (ready) u.skill.gainSp(999, 'init');
  return { h, u, e };
}
const frame = (h, t) => Math.round(t * 30);
/** The hits of `u`'s attacks, in frames, by attack; `skill`: those made with its skill (true), or without. */
function attacks(h, u, skill) {
  const by = new Map();
  for (const c of h.hooksOf('damaged')) {
    if (c.source !== u || !c.dmg.isAttack || c.dmg.isSplash || !!c.dmg.isSkill !== skill) continue;
    if (!by.has(c.dmg.attackId)) by.set(c.dmg.attackId, []);
    by.get(c.dmg.attackId).push(frame(h, c.t));
  }
  return [...by.values()];
}
const strikes = (h, u) => attacks(h, u, true).flat();
const fromFirst = (hits) => hits.map((f) => f - hits[0]);

for (const [key, want] of Object.entries(VOLLEYS)) {
  test(`${key}: the hits of its attack land ${want.join(' / ')} frames after the first`, () => {
    const { h, u } = field(key);
    assert.ok(h.runUntil(() => h.hooksOf('skillEnd').length > 0, 10), 'the next attack, and the skill is over with it');
    h.run(0.3);   // (the last shot's flight)
    const made = attacks(h, u, true);
    assert.equal(made.length, 1, 'one attack');
    assert.deepEqual([...new Set(fromFirst(made[0]))], want);
    assert.equal(h.hooksOf('attack').filter((x) => x.attacker === u && x.isSkill).length, 1, 'one attack hook');
    assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
  });
}

for (const [key, want] of Object.entries(LASTING)) {
  test(`${key}, every attack: ${want.join(' / ')}`, () => {
    const { h, u } = field(key);
    h.run(12);
    const made = attacks(h, u, true).filter((x) => x.length === want.length);
    assert.ok(made.length);   // (山 S3 throws the dummy out of her reach)
    for (const hits of made.slice(0, 4)) assert.deepEqual(fromFirst(hits), want);
  });
}

for (const [key, want] of Object.entries(ORDINARY)) {
  test(`${key}, ordinary attacks: ${want.join(' / ')}`, () => {
    const { h, u } = field(key, { ready: false });
    h.run(6);
    const made = attacks(h, u, false);
    for (const hits of made.slice(1, 3)) assert.deepEqual(fromFirst(hits), want);
    const at = h.hooksOf('attack').filter((x) => x.attacker === u).map((x) => frame(h, x.t));
    assert.deepEqual(at.slice(1, 3), made.slice(1, 3).map((x) => x[0]), 'the attack counts from its first hit');
    assert.ok(Math.abs(made[2][0] - made[1][0] - u.s.interval * 30) <= 1, 'and its interval as before');
  });
}

test('寒芒克洛丝 S2: two shots 2 frames apart, then four on the strike frames of its longer clip', () => {
  const { h, u } = field('寒芒克洛丝 S2');
  assert.ok(h.runUntil(() => h.hooksOf('skillEnd').length > 0, 60));
  const made = attacks(h, u, true).map(fromFirst), four = made.findIndex((x) => x.length > 2);
  assert.equal(four, u.def.skill.bb['attack@max_stack_count'] / 2);
  for (const hits of made.slice(0, four)) assert.deepEqual(hits, [0, 2]);
  assert.ok(made.length > four + 2);
  for (const hits of made.slice(four, -1)) assert.deepEqual(hits, [0, 2, 4, 7]);
});

test('a stun between two hits loses the second, the skill is spent; so does 缴械; a target that dies ends the attack; the next one waits for the interval', () => {
  for (const status of ['stun', 'disarm']) {
    const cut = field('风笛 S2');
    assert.ok(cut.h.runUntil(() => strikes(cut.h, cut.u).length === 1, 10));
    assert.ok(cut.u.skill.active && !cut.h.hooksOf('skillEnd').length, 'the skill lasts until its last hit');
    cut.h.b.applyStatus(cut.u, status, { duration: 1 });
    cut.h.run(0.5);
    assert.equal(strikes(cut.h, cut.u).length, 1, `${status}: the second hit is lost`);
    assert.ok(!cut.u.skill.active, 'and the skill is over');
  }
  const dies = field('风笛 S2', { hp: 1 });
  assert.ok(dies.h.runUntil(() => !dies.e.alive, 10));
  dies.h.run(0.2);
  assert.equal(dies.h.hooksOf('skillEnd').length, 1, 'over with its target');

  const pace = field('风笛 S2');
  assert.ok(pace.h.runUntil(() => pace.h.hooksOf('attack').filter((x) => x.attacker === pace.u).length === 3, 10));
  const starts = [...attacks(pace.h, pace.u, true), ...attacks(pace.h, pace.u, false)].map((x) => x[0]).sort((a, b) => a - b);
  assert.ok(Math.abs(starts[1] - starts[0] - pace.u.s.interval * 30) <= 1, 'the interval counts from the swing, not from the last hit');
});

test('陈: withdrawn between her two blows she does not make the second', () => {
  const { h, u } = field('陈 S2', { ready: false });
  assert.ok(h.runUntil(() => attacks(h, u, false).length === 1, 10));
  h.b.retreat(u, {});
  h.run(1);
  assert.deepEqual(attacks(h, u, false).map((x) => x.length), [1]);
});

test('each shot of an attack is drawn, the later ones marked as no attack of their own', () => {
  const { h, u } = field('灰喉 S2');
  assert.ok(h.runUntil(() => h.hooksOf('attack').some((x) => x.attacker === u && x.isSkill), 5));
  h.run(0.5);
  const shots = h.eventsOf('atk').filter((e) => e[1] === u.id);
  const later = shots.filter((e) => e[5] === 1);
  const made = h.hooksOf('attack').filter((x) => x.attacker === u);
  assert.equal(shots.length - later.length, made.length);
  assert.equal(later.length, 2 * made.filter((x) => x.isSkill).length);
});

test('艾丽妮 S1: the first strike sends the target up, the second hits it in the air', () => {
  const { h, u, e } = field('艾丽妮 S1');
  assert.ok(h.runUntil(() => strikes(h, u).length === 1, 10));
  assert.ok(e.s.flags.levitate, '浮空 with the first strike');
  assert.ok(h.runUntil(() => strikes(h, u).length === 2, 1));
  assert.ok(e.s.flags.levitate);
});

test('至简 S2: 忽有所悟 rolls for every damage of the volley, the drone’s ramp goes a step further with each strike', () => {
  const { h, u } = field('至简 S2');
  const chance = h.b.rng.chance;
  let rolls = 0;
  h.b.rng.chance = (p) => { rolls++; return chance(p) && false; };
  assert.ok(h.runUntil(() => h.hooksOf('skillEnd').length === 1, 10));
  h.run(0.5);
  const all = h.hooksOf('damaged').filter((c) => c.source === u && c.dmg.isSkill);
  const by = (drone) => all.filter((c) => !!c.dmg.tags?.includes('funnel') === drone);
  assert.deepEqual([by(false).length, by(true).length], [2, 2]);
  assert.ok(rolls >= 4);
  assert.ok(Math.abs(by(false)[0].amount - by(false)[1].amount) < 1e-6, 'body');
  const [a, b] = by(true).map((c) => c.amount / by(false)[0].amount);
  assert.ok(Math.abs(b - Math.min(u.profile.funnel.max, a + u.profile.funnel.delta)) < 1e-6, `drone ${a} → ${b}`);
});

test('a status of such an attack comes with its first hit: 酒神 S1’s 束缚, 赤刃明霄陈 S1’s 沉默', () => {
  for (const [key, status] of [['酒神 S1', 'bind'], ['赤刃明霄陈 S1', 'silence']]) {
    const { h, u, e } = field(key);
    assert.ok(h.runUntil(() => strikes(h, u).length > 0, 10), key);
    assert.equal(strikes(h, u).length, 1);
    assert.ok(e.findBuff(status), `${key}: ${status} with the first hit`);
  }
});

test('山 S3 throws with the second hit only', () => {
  const { h, u, e } = field('山 S3');
  const at = e.x;
  assert.ok(h.runUntil(() => strikes(h, u).length === 1, 10));
  assert.equal(e.x, at);
  assert.ok(h.runUntil(() => strikes(h, u).length === 2, 1));
  h.run(0.3);
  assert.ok(e.x > at);
});
