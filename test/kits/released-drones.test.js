// test/kits/released-drones.test.js — 「释放浮游单元锁定敌人攻击」, one rule for every 驭械术师 skill that releases drones
// (server/sim/content/kits/shared/drones.js, §37.539; PRTS 分支特性信息 驭械术师): 卡达 S2, 洛洛 S2, both 耶拉 S2, 澄闪 S1–S3.
// Controlled fields: enemies that stand still, no random procs (rng.chance is false) unless a test forces them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REGULATION = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: { warn() {}, error() {}, info() {} } });
const CAMMOU = Object.keys(REGULATION.chess).find((id) => REGULATION.chess[id].charId === 'char_328_cammou' && id.endsWith('_a'));
const gd = (skillIndex) => ({ diy: { slot: 'chess_char_5_diy1_a', charId: 'char_377_gdglow', skillIndex, uniEquipId: null } });

/** Every released-drone skill: its operator's battle unit, how many drones. `shotless`: 「停止攻击」, no attack of hers. */
const CASES = [
  { name: '卡达 S2', unit: { chessId: CAMMOU, skillIndex: 1 }, n: 1, regulation: true },
  { name: '洛洛 S2', unit: { chessId: 'chess_char_2_10_a', skillIndex: 1 }, n: 1 },
  { name: '耶拉 S2 (tier 3)', unit: { chessId: 'chess_char_3_20_a', skillIndex: 1 }, n: 2 },
  { name: '耶拉 S2 (hidden)', unit: { chessId: 'chess_char_4_03_a', skillIndex: 1 }, n: 2 },
  { name: '澄闪 S1', unit: gd(0), n: 2 },
  { name: '澄闪 S2', unit: gd(1), n: 2 },
  { name: '澄闪 S3', unit: gd(2), n: 3, shotless: true },
];
const MOVING = CASES.filter((c) => !c.shotless);
const TICK = 1 / 30;
const near = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);

/** Her on (10, 4) facing right with `sp`; enemies [row, col] that stand still, the first ones of `at`. */
function field(t, c, { at = [[10, 6]], sp = 999, chance = () => false } = {}) {
  if (c.regulation) { setGameData(REGULATION); t.after(() => setGameData(null)); }
  const enemy = enemyRec({ key: 'enemy_still', hp: 1e9, speed: 0, mass: 0 });
  const data = c.regulation ? new DataSource({ ...REGULATION, enemies: { ...REGULATION.enemies, enemy_still: enemy } }) : null;
  const h = makeBattle({
    ...(data ? { data } : { defs: { enemies: { enemy_still: enemy } } }),
    seed: 3, timeLimit: 300, autoFinish: false, captureNoisy: true, hooks: ['damaged', 'attack', 'skillStart', 'skillEnd'],
    flags: { dpPerSec: 0 }, units: [{ uid: 1, row: 10, col: 4, carryState: { sp }, ...c.unit }],
    enemies: at.map((pos) => ({ key: 'enemy_still', pos })),
  });
  h.b.rng.chance = chance;
  h.step();
  return { h, u: h.unit(1), e: h.enemies() };
}
const hits = (h, u, e = null) => h.hooksOf('damaged').filter((c) => c.source === u && c.dmg.tags?.includes('drone') && c.dmg.isSkill && (!e || c.target === e));
const strikes = (h, u) => h.hooksOf('attack').filter((c) => c.attacker === u);
const additions = (h, u) => h.hooksOf('damaged').filter((c) => c.source === u && c.dmg.tags?.includes('funnel'));
/** The hits of one moment, in slot order. */
const volleys = (list) => { const m = new Map(); for (const c of list) (m.get(c.t) ?? m.set(c.t, []).get(c.t)).push(c); return [...m.values()]; };
const open = (h, u) => assert.ok(u.skill.active || h.runUntil(() => u.skill.active, 5), 'the skill runs');
const done = (h) => { checkInvariants(h.b); assert.deepEqual(h.b.errors, []); };

for (const c of CASES) {
  test(`${c.name}: her attack sends every drone to its target; they hit in the next tick and then once per attack interval, each with its own ramp`, (t) => {
    const { h, u, e: [e] } = field(t, c);
    open(h, u);
    assert.equal(u.mem.released.drones.length, c.n);
    assert.ok(h.runUntil(() => u.mem.released.drones[0].lock, 5));
    const sent = h.b.time - TICK;   // (the hooks' time is their step's start)
    assert.ok(u.mem.released.drones.every((d) => d.lock === e), 'all of them the same enemy');
    assert.equal(hits(h, u).length, 0, 'none left before');
    if (c.shotless) assert.equal(strikes(h, u).length, 0, '停止攻击'); else near(strikes(h, u).at(-1).t, sent, 'as her attack strikes');
    h.run(6);
    const f = u.profile.funnel, v = volleys(hits(h, u, e));
    assert.ok(v.length >= 4, `${v.length} volleys`);
    v.forEach((hit, k) => {
      assert.equal(hit.length, c.n, 'one hit of each');
      near(hit[0].t, sent + TICK + k * u.s.interval, `volley ${k + 1}`);
      for (const x of hit) {
        near(x.amount, u.s.atk * u.s.atkScaleMul * Math.min(f.max, f.init + k * f.delta), `volley ${k + 1}'s ramp`);
        assert.deepEqual([x.type, x.dmg.isSkill, !!x.dmg.isAttack], ['arts', true, false], '技能直接伤害');
      }
    });
    done(h);
  });

  test(`${c.name}: a drone keeps its enemy, out of her range too; it comes back once that enemy cannot be attacked and leaves with her next attack`, (t) => {
    const { h, u, e: [a] } = field(t, c);
    open(h, u);
    assert.ok(h.runUntil(() => hits(h, u, a).length >= c.n, 5));
    const b = h.spawn('enemy_still', { pos: [10, 5] });
    if (!c.shotless) { a.x = 12; a.y = 12; }   // (S3 reaches the whole field)
    const n = hits(h, u, a).length, own = strikes(h, u).length;
    h.run(4);
    assert.ok(hits(h, u, a).length > n && hits(h, u, b).length === 0, 'still on the first one, not on the newcomer');
    if (!c.shotless) assert.ok(strikes(h, u).slice(own + 1).every((s) => s.targets[0] === b), 'she attacks the one in her range');
    // unselectable: back at once — her next attack sends them to the other one, from init
    h.b.addBuff(a, { key: 'test:hidden', flags: { untargetable: true } });
    h.step(2);
    assert.ok(u.mem.released.drones.every((d) => !d.lock), 'back');
    const m = hits(h, u, a).length;
    assert.ok(h.runUntil(() => hits(h, u, b).length >= c.n, 4));
    const first = hits(h, u, b)[0];
    if (!c.shotless) near(first.t, strikes(h, u).at(-1).t + TICK, 'right after her strike');
    near(first.amount, u.s.atk * u.s.atkScaleMul * u.profile.funnel.init, 'another enemy: init');
    assert.equal(hits(h, u, a).length, m, 'no hit on the one it cannot select');
    // it falls: the same
    h.b.removeBuff(a, 'test:hidden');
    a.x = 6; a.y = 10;
    h.b.kill(b, null);
    const k = hits(h, u, a).length;
    assert.ok(h.runUntil(() => hits(h, u, a).length >= k + c.n, 4), 'and on to the next');
    done(h);
  });

  test(`${c.name}: 晕眩 and 缴械 stop no released drone, but she sends none while they last; the end calls all of them back`, (t) => {
    const { h, u } = field(t, c, { at: [[10, 6], [10, 5]] });
    open(h, u);
    assert.ok(h.runUntil(() => hits(h, u).length >= c.n, 5));
    const all = h.enemies(), hide = (on) => all.forEach((e) => (on ? h.b.addBuff(e, { key: 'test:hidden', flags: { untargetable: true } }) : h.b.removeBuff(e, 'test:hidden')));
    for (const status of ['stun', 'disarm']) {
      h.b.applyStatus(u, status, { duration: 4, source: u, force: true });
      const n = hits(h, u).length;
      h.run(3.5);
      assert.ok(hits(h, u).length >= n + 2 * c.n, `${status}: they go on`);
      // nobody to attack for a while: they are with her, her attack ready — and stays so under the status
      hide(true);
      h.run(4);
      h.b.applyStatus(u, status, { duration: 3, source: u, force: true });
      hide(false);
      const m = hits(h, u).length;
      h.run(2.5);
      assert.equal(hits(h, u).length, m, `${status}: she cannot send them`);
      assert.ok(h.runUntil(() => hits(h, u).length >= m + c.n, 4), `${status}: until she attacks again`);
    }
    u.skill.stop();
    assert.equal(u.mem.released, null);
    const m = hits(h, u).length;
    h.run(3);
    assert.equal(hits(h, u).length, m, 'none after the skill');
    done(h);
  });
}

for (const c of MOVING) {
  test(`${c.name}: her own drone's ramp goes on from her attacks before and into those after; an extra one starts at init; no addition while they are out, a swing under way at the start or the end included`, (t) => {
    const { h, u, e: [e] } = field(t, c, { sp: 0 });
    assert.equal(u.skill.active, false);
    assert.ok(h.runUntil(() => additions(h, u).length >= 2, 12));
    const f = u.profile.funnel, before = u.trait.funnelScale;
    near(before, f.init + f.delta, 'two additions');
    assert.ok(h.runUntil(() => u.swing, 4));
    const seen = additions(h, u).length;
    u.skill.gainSp(999);
    if (!u.skill.active) u.skill.activate('test');
    const s0 = strikes(h, u).length;
    assert.ok(h.runUntil(() => hits(h, u, e).length >= 2 * c.n, 6));
    near(hits(h, u, e)[0].t, strikes(h, u)[s0].t + TICK, 'her first attack from the start on sends them');
    assert.equal(additions(h, u).length, seen, 'and no attack from the start on has the addition');
    const full = u.s.atk * u.s.atkScaleMul, v = volleys(hits(h, u, e));
    for (const k of [0, 1]) {
      near(v[k][0].amount, full * Math.min(f.max, before + (k + 1) * f.delta), `her own drone, volley ${k + 1}`);
      for (const x of v[k].slice(1)) near(x.amount, full * (f.init + k * f.delta), `an extra one, volley ${k + 1}`);
    }
    assert.ok(h.runUntil(() => u.swing, 4));
    const last = u.trait.funnelScale, s1 = strikes(h, u).length;
    u.skill.stop();
    assert.ok(h.runUntil(() => additions(h, u).length > seen, 6), 'the addition is back');
    assert.equal(strikes(h, u).length, s1 + 1, 'with the swing under way');
    near(additions(h, u).at(-1).amount, u.s.atk * u.s.atkScaleMul * Math.min(f.max, last + f.delta), 'and goes on from the drone');
    done(h);
  });
}

test("澄闪 S3: an attack due on the skill's last tick is her ordinary one again: no drone is sent for nothing and she waits no further interval", (t) => {
  const { h, u } = field(t, CASES.find((c) => c.shotless));
  open(h, u);
  assert.ok(h.runUntil(() => u.skill.timeLeft <= TICK + 1e-9, 40));
  const n = h.eventsOf('fx').filter((e) => e[1] === 'droneLock').length;
  u.atkCd = TICK / 2;
  h.step();
  assert.equal(u.skill.active, false, 'the last tick');
  assert.equal(h.eventsOf('fx').filter((e) => e[1] === 'droneLock').length, n);
  assert.ok(u.swing, 'her attack starts as the skill ends');
  done(h);
});

test('澄闪: a drone that self-destructs comes back and leaves with her next attack — one hit per interval, never two in a tick —, its ramp going on against the same enemy', (t) => {
  for (const c of CASES.filter((x) => x.name.startsWith('澄闪'))) {
    const { h, u, e: [e] } = field(t, c);
    open(h, u);
    u.mem.gdStacks = [1, 99];   // the second drone's next attack is a sure blast
    h.run(7);
    const f = u.profile.funnel;
    // §37.557: a drone that comes back is sent on her attack clock and strikes one tick after the ones still out
    const v = [];
    for (const c0 of hits(h, u, e)) {
      const g = v.at(-1);
      if (g && c0.t - g[0].t <= TICK + 1e-6) g.push(c0);
      else v.push([c0]);
    }
    assert.equal(h.hooksOf('damaged').filter((x) => x.source === u && x.dmg.tags?.includes('gdglow:blast')).length, 1, `${c.name}: one blast`);
    assert.ok(v.length >= 4);
    v.forEach((hit, k) => {
      assert.equal(hit.length, c.n, `${c.name}: volley ${k + 1}`);
      near(hit[1].amount, u.s.atk * u.s.atkScaleMul * Math.min(f.max, f.init + k * f.delta), `${c.name}: its ramp, volley ${k + 1}`);
    });
    done(h);
  }
});
