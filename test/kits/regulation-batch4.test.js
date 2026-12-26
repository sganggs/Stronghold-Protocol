// 规程·序列Ⅰ batch 4 kits: each skill's main effect at the built blackboard, summons leave with
// the owner, and a 60s field does not throw. Numbers are the normal (_a) blackboards unless a test says elite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { effectiveProfile } from '../../server/sim/ai.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { KITS } from '../../server/sim/content/index.js';
import { makeBattle, checkInvariants } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: { warn() {}, error() {}, info() {} } });
const DOG = 'enemy_1000_gopro_2';
const CHARS = [
  'char_328_cammou', 'char_194_leto', 'char_499_kaitou', 'char_129_bluep', 'char_1027_greyy2',
  'char_4222_taraxa', 'char_484_robrta', 'char_455_nothin', 'char_488_buildr',
];

const use = (t) => {
  setGameData(DATA);
  t.after(() => setGameData(null));
};

function chessId(charId, elite) {
  const normal = Object.keys(DATA.chess).find((id) => {
    const rec = DATA.chess[id];
    return rec?.charId === charId && id.endsWith('_a') && (!rec.baseId || rec.baseId === id);
  });
  if (!normal) return null;
  if (!elite) return normal;
  const golden = DATA.chess[normal].goldenId;
  return DATA.chess[golden]?.charId === charId ? golden : null;
}

function near(a, b, eps = 1e-6) {
  assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
}

function tagged(h, tag) {
  return h.hooksOf('hit').filter((c) => c.dmg && (c.dmg.tags || []).includes(tag));
}

/** One operator, optional allies / enemies. `uid` 1 is the operator. `before` is created first (allyUnits order). */
function fight(charId, opts = {}) {
  const allies = opts.allies ?? [];
  const units = [
    ...(opts.before ?? []),
    {
      uid: 1, chessId: chessId(charId, !!opts.elite), row: opts.row ?? 10, col: opts.col ?? 4,
      skillIndex: opts.skill ?? 0,
      carryState: { sp: opts.sp ?? 999, ...(opts.hpPct != null ? { hpPct: opts.hpPct } : {}) },
    },
    ...allies,
  ];
  const enemies = opts.enemies === false ? [] : (opts.enemies ?? [{ key: DOG, time: 0, pos: opts.pos ?? [10, 5], mods: { hpMul: opts.hpMul ?? 30 } }]);
  return makeBattle({
    data: new DataSource(DATA), seed: opts.seed ?? 1, timeLimit: opts.timeLimit ?? 40, autoFinish: false,
    captureNoisy: !!opts.capture, units, enemies, flags: opts.flags, setup: opts.setup,
  });
}

const ally = (uid, charId, row, col, hpPct) => ({
  uid, chessId: chessId(charId, false), row, col, skillIndex: 0, carryState: { sp: 0, hpPct },
});

/** Deploy the opening lineup and stop. Attacks and scheduled spawns wait for the next step. */
function began(h) {
  if (!h.battle.started) h.battle.start();
  return h;
}

test('both forms author every selectable skill', (t) => {
  use(t);
  const ds = new DataSource(DATA);
  for (const charId of CHARS) {
    for (const elite of [false, true]) {
      const id = chessId(charId, elite);
      assert.ok(id, `${charId} ${elite ? 'elite' : 'normal'}`);
      const raw = DATA.chess[id];
      for (let i = 0; i < raw.skills.length; i++) {
        const def = ds.getChess(id, { skillIndex: i });
        assert.equal(def.charId, charId);
        const built = KITS[charId](def.skill.bb, def.raw, def);
        const spec = built.skills[def.skill.id];
        assert.ok(spec, `${id} skill ${i} ${def.skill.id}`);
        assert.equal(typeof spec.kind, 'string');
        if (spec.kind === 'duration' && def.skill.duration > 0) assert.equal(spec.duration, def.skill.duration);
      }
    }
  }
});

test('卡达: talent attack speed, S1 attack, S2 drone locks, leaves for the next enemy with her next attack, and stops with her', (t) => {
  use(t);
  const s1 = fight('char_328_cammou', { skill: 0, enemies: false });
  began(s1);
  const a = s1.unit(1);
  assert.equal(a.findBuff('cammou:sync').mods.aspd, 6);
  assert.equal(a.s.aspd, 112);
  assert.equal(a.skill.activate('manual'), true);
  near(a.s.atk, 259 * 1.35);

  const h = fight('char_328_cammou', {
    skill: 1, capture: true, hpMul: 40, seed: 2,
    enemies: [
      { key: DOG, time: 0, pos: [10, 5], mods: { hpMul: 40 } },
      { key: DOG, time: 0, pos: [10, 6], mods: { hpMul: 40 } },
    ],
  });
  const u = h.unit(1);
  assert.ok(h.runUntil(() => u.skill.active, 3), `S2 did not open (rule ${u.skill.rule})`);
  assert.ok(h.runUntil(() => tagged(h, 'cammou:drone').length >= 1, 8), 'no drone hit');
  const first = tagged(h, 'cammou:drone')[0];
  const init = u.profile.funnel?.init ?? 0.2;
  near(first.dmg.amount, u.s.atk * u.s.atkScaleMul * init, 1e-4);
  const lock = first.target;
  const other = h.enemies().find((e) => e !== lock);
  assert.ok(lock?.alive && other?.alive, 'lock and a second enemy');
  const otherHits = () => tagged(h, 'cammou:drone').filter((c) => c.target === other);
  h.battle.dealDamage({ source: null, target: lock, amount: lock.hp + 500, type: 'true' });
  assert.ok(h.runUntil(() => otherHits().length >= 2, 6), 'her next attack sends it to the next one');
  near(otherHits()[0].dmg.amount, u.s.atk * u.s.atkScaleMul * init, 1e-4);

  const mid = tagged(h, 'cammou:drone').length;
  h.battle.dealDamage({ source: null, target: u, amount: u.hp + 500, type: 'true' });
  assert.equal(u.alive, false);
  h.run(3);
  assert.equal(tagged(h, 'cammou:drone').length, mid);
});

test('卡达 S2: an untargetable/stealth locked enemy is not hit and does not advance the drone ramp', (t) => {
  use(t);
  const h = fight('char_328_cammou', {
    skill: 1, capture: true, hpMul: 40, seed: 2,
    enemies: [
      { key: DOG, time: 0, pos: [10, 5], mods: { hpMul: 40 } },
      { key: DOG, time: 0, pos: [10, 6], mods: { hpMul: 40 } },
    ],
  });
  const u = h.unit(1);
  assert.ok(h.runUntil(() => u.skill.active, 3), 'S2 opens');
  assert.ok(h.runUntil(() => tagged(h, 'cammou:drone').length >= 1, 8), 'first drone hit');
  const lock = tagged(h, 'cammou:drone')[0].target;
  assert.ok(lock.alive, 'locked target');
  const on = (e) => tagged(h, 'cammou:drone').filter((c) => c.target === e);
  const before = on(lock).length, scale = u.trait.funnelScale;
  h.b.addBuff(lock, { key: 'test:untargetable', flags: { untargetable: true }, duration: 10 });
  h.step(2);
  assert.equal(u.mem.released.drones[0].lock, null, 'it comes back (PRTS 「会在无法再攻击到锁定目标时取消锁定」)');
  assert.equal(u.trait.funnelScale, scale, 'no free ramp while the locked enemy is unselectable');
  const other = h.enemies().find((e) => e !== lock);
  assert.ok(h.runUntil(() => on(other).length >= 2, 6), 'and leaves with her next attack for the one she can select');
  assert.equal(on(lock).length, before, 'no hits while the locked enemy is unselectable');
});

test('烈夏: S1 attack speed, S2 opens a ready student and the aura', (t) => {
  use(t);
  const s1 = fight('char_194_leto', { skill: 0, enemies: false });
  began(s1);
  const a = s1.unit(1);
  assert.equal(a.skill.activate('manual'), true);
  near(a.s.atk, 548 * 1.27);
  assert.equal(a.s.aspd, 125);

  const h = fight('char_194_leto', {
    skill: 1, col: 4, enemies: false,
    allies: [{ uid: 2, chessId: chessId('char_195_glassb', false), row: 10, col: 6, skillIndex: 0, carryState: { sp: 999 } }],
  });
  began(h);
  const leto = h.unit(1);
  const glass = h.unit(2);
  assert.equal(glass.skill.activations, 0);
  assert.equal(leto.skill.activate('manual'), true);
  assert.ok(glass.skill.activations >= 1, '真理 was ready and 烈夏 opened her skill');
  assert.equal(leto.skill.activations, 1);
  assert.equal(leto.profile.rangedScale, 1);
  assert.equal(leto.skill.spec.targeting.maxTargets, 2);
  h.run(0.4);
  const key = `leto:rush:${leto.id}`;
  assert.equal(leto.findBuff(key).mods.aspd, 13);
  assert.equal(glass.findBuff(key).mods.aspd, 13);
});

test('折光: apoptosis damage, burst elemental, conditional attack, elite module', (t) => {
  use(t);
  const h = fight('char_499_kaitou', { skill: 0, capture: true, enemies: false });
  began(h);
  const u = h.unit(1);
  const e = h.spawn(DOG, { pos: [10, 5], mods: { hpMul: 20 } });
  h.battle.addBuff(e, { key: 'apoptosisBurst', duration: 30 });
  assert.equal(u.skill.activate('manual'), true);
  assert.ok(h.runUntil(() => tagged(h, 'kaitou:burst').length >= 1, 4), 'no burst elemental');
  const burst = tagged(h, 'kaitou:burst')[0];
  near(burst.dmg.amount, u.s.atk * 0.3, 1e-4);
  assert.ok(e.elem.apoptosis > 0, 'apoptosis gauge');
  assert.equal(u.findBuff('kaitou:warn').mods.atkPct, 0.13);
  const arts = h.hooksOf('hit').find((c) => c.source === u && c.dmg?.isAttack && c.dmg.type === 'arts');
  assert.ok(arts);
  near(arts.dmg.mul, 1);

  const h2 = fight('char_499_kaitou', { skill: 1, enemies: false });
  began(h2);
  const s2 = h2.unit(1);
  assert.equal(s2.skill.spec.targeting.maxTargets, 2);
  assert.equal(s2.skill.activate('manual'), true);
  assert.equal(s2.s.aspd, 155);

  const elite = fight('char_499_kaitou', { elite: true, skill: 0, capture: true, enemies: false });
  began(elite);
  const eu = elite.unit(1);
  const ee = elite.spawn(DOG, { pos: [10, 5], mods: { hpMul: 20 } });
  elite.battle.addBuff(ee, { key: 'apoptosisBurst', duration: 30 });
  assert.equal(eu.skill.activate('manual'), true);
  assert.ok(elite.runUntil(() => elite.hooksOf('hit').some((c) => c.source === eu && c.dmg?.isAttack && c.dmg.type === 'arts' && c.dmg.mul > 1), 4));
  const em = elite.hooksOf('hit').find((c) => c.source === eu && c.dmg?.isAttack && c.dmg.type === 'arts');
  near(em.dmg.mul, 1.1);
});

test('Kaitou elite module amplifies a basic attack during an anger burst', (t) => {
  use(t);
  const elite = fight('char_499_kaitou', { elite: true, skill: 0, capture: true, enemies: false });
  began(elite);
  const eu = elite.unit(1);
  const ee = elite.spawn(DOG, { pos: [10, 5], mods: { hpMul: 20 } });
  elite.battle.dealElementDamage({ source: eu, target: ee, element: 'anger', amount: ee.gaugeMax });
  assert.ok(ee.findBuff('angerBurst'));
  assert.equal(eu.skill.activate('manual'), true);
  assert.ok(elite.runUntil(() => elite.hooksOf('hit').some((c) => c.source === eu && c.dmg?.isAttack && c.dmg.type === 'arts' && c.dmg.mul > 1), 4));
  const em = elite.hooksOf('hit').find((c) => c.source === eu && c.dmg?.isAttack && c.dmg.type === 'arts');
  near(em.dmg.mul, 1.1);
});

test('蓝毒: poison, extra targets, elite ground attack speed', (t) => {
  use(t);
  const s1 = fight('char_129_bluep', {
    skill: 0, capture: true, hpMul: 40,
    enemies: [
      { key: DOG, time: 0, pos: [10, 5], mods: { hpMul: 40 } },
      { key: DOG, time: 0, pos: [11, 5], mods: { hpMul: 40 } },
    ],
  });
  const a = s1.unit(1);
  assert.equal(a.skill.spec.attack.atkScale, 1.4);
  assert.equal(a.skill.spec.targeting.maxTargets, 2);
  assert.ok(s1.runUntil(() => s1.enemies().some((e) => e.findBuff(`bluep:poison:${a.id}`)), 3), 'poison');
  assert.equal(s1.enemies().find((e) => e.findBuff(`bluep:poison:${a.id}`)).findBuff(`bluep:poison:${a.id}`).data.dmg, 40);
  assert.equal(a.findBuff('bluep:ground'), null);
  assert.ok(s1.runUntil(() => a.skill.activations >= 1 && s1.hooksOf('attack').some((c) => c.attacker === a && c.targets.length === 2), 8), 'S1 volley');

  const s2 = fight('char_129_bluep', {
    skill: 1, capture: true, hpMul: 40,
    enemies: [
      { key: DOG, time: 0, pos: [10, 5], mods: { hpMul: 40 } },
      { key: DOG, time: 0, pos: [11, 5], mods: { hpMul: 40 } },
      { key: DOG, time: 0, pos: [9, 5], mods: { hpMul: 40 } },
    ],
  });
  began(s2);
  const b = s2.unit(1);
  assert.equal(b.skill.spec.targeting.maxTargets, 3);
  assert.equal(b.skill.activate('manual'), true);
  near(b.s.atk, 442 * 1.2);
  assert.ok(s2.runUntil(() => s2.hooksOf('attack').some((c) => c.attacker === b && c.targets.length === 3), 4), 'S2 three targets');

  const elite = fight('char_129_bluep', { elite: true, skill: 0, pos: [10, 5] });
  const eu = elite.unit(1);
  assert.ok(elite.runUntil(() => eu.findBuff('bluep:ground'), 1), 'ground aspd');
  assert.equal(eu.findBuff('bluep:ground').mods.aspd, 8);
  assert.equal(eu.findBuff('trait:attack_speed'), null);
});

test('承曦格雷伊: aftershocks and the lightning ball', (t) => {
  use(t);
  const h = fight('char_1027_greyy2', { skill: 1, capture: true, enemies: false });
  began(h);
  const u = h.unit(1);
  assert.equal(u.profile.shockTimes, 2);
  assert.equal(u.skill.kind, 'charges');
  assert.equal(u.skill.maxCharges, 2);
  h.spawn(DOG, { pos: [10, 6], mods: { hpMul: 20 } });
  h.battle._buildEnemyIndex();
  assert.equal(u.skill.activate('manual'), true);
  h.castHits(u);
  const ball = tagged(h, 'greyy2:ball');
  assert.ok(ball.length >= 1, 'ball pulse');
  near(ball[0].dmg.amount, u.s.atk * 0.95, 1e-4);
  h.run(2);
  assert.ok(tagged(h, 'greyy2:ball').length >= 2, 'the ball keeps pulsing');

  const elite = fight('char_1027_greyy2', { elite: true, skill: 0, enemies: false });
  assert.equal(elite.unit(1).profile.shockTimes, 3);
});

test('风絮: liftoff heal, extra airborne ally, splash', (t) => {
  use(t);
  const s1 = fight('char_4222_taraxa', {
    skill: 0, capture: true, enemies: false,
    allies: [ally(2, 'char_195_glassb', 10, 5, 0.4)],
  });
  began(s1);
  const u = s1.unit(1);
  const patient = s1.unit(2);
  const hp0 = patient.hp;
  assert.equal(u.skill.activate('manual'), true);
  near(u.s.interval, 0.2);
  assert.equal(u.s.flags.liftoff, true);
  assert.ok(s1.runUntil(() => s1.hooksOf('heal').some((c) => c.source === u && c.target === patient && !c.opts?.regen), 2));
  const heal = s1.hooksOf('heal').find((c) => c.source === u && c.target === patient && !c.opts?.regen);
  near(heal.amount, 368 * 0.45, 1e-4);
  assert.ok(patient.hp > hp0);
  s1.run(0.4);
  assert.ok(u.findBuff('protect'));
  assert.equal(u.findBuff(`taraxa:block:${u.id}`).mods.blockCnt, 1);

  const s2 = fight('char_4222_taraxa', {
    skill: 1, capture: true, enemies: false, col: 4,
    before: [ally(2, 'char_195_glassb', 9, 3, 0.2)],
    allies: [
      ally(3, 'char_195_glassb', 11, 5, 0.7),
      ally(4, 'char_195_glassb', 10, 5, 0.15),
    ],
    setup(b) {
      b.on('deploy', (ctx) => {
        if (ctx.unit.uid === 2) b.addBuff(ctx.unit, { key: 'test:fly', flags: { liftoff: true, blockFly: true } });
      });
    },
  });
  began(s2);
  const w = s2.unit(1);
  const flyer = s2.unit(2);
  const splash = s2.unit(3);
  const primary = s2.unit(4);
  assert.equal(w.skill.activate('manual'), true);
  near(w.s.atk, 368 * 1.8);
  assert.equal(w.s.flags.liftoff, true);
  // the three shots land on different ticks (§37.558)
  assert.ok(s2.runUntil(() => [primary, flyer, splash].every((tgt) => s2.hooksOf('heal').some((c) => c.source === w && c.target === tgt)), 4));
  const primaryHeal = s2.hooksOf('heal').find((c) => c.source === w && c.target === primary);
  const flyerHeal = s2.hooksOf('heal').find((c) => c.source === w && c.target === flyer);
  const splashHeal = s2.hooksOf('heal').find((c) => c.source === w && c.target === splash);
  near(primaryHeal.amount, w.s.atk);
  near(flyerHeal.amount, w.s.atk);
  near(splashHeal.amount, w.s.atk * 0.4);
  // the splash heal flies from the healed ally at 5 tiles/s: 1 tile is 6 ticks, and it first moves the tick after it was made
  const ticks = (a, b) => Math.round((b.t - a.t) * 30);
  assert.equal(ticks(primaryHeal, splashHeal), 7);
});

test('风絮 S2: allies that block flyers come first, and a heal of one brings a second heal of the most injured other', (t) => {
  use(t);
  /** The allies her first S2 heal attack is aimed at. */
  const picked = (allies, flying) => {
    const h = fight('char_4222_taraxa', { skill: 1, enemies: false, col: 4, allies,
      setup(b) { b.on('deploy', (ctx) => { if (flying.includes(ctx.unit.uid)) b.addBuff(ctx.unit, { key: 'test:fly', flags: { liftoff: true, blockFly: true } }); }); } });
    began(h);
    const w = h.unit(1);
    let got = null;
    h.b.on('attack', (c) => { if (c.attacker === w && c.isSkill) got ??= c.targets.map((a) => a.uid); });
    assert.equal(w.skill.activate('manual'), true);
    assert.ok(h.runUntil(() => got, 4));
    return got;
  };
  const three = [ally(2, 'char_195_glassb', 9, 5, 0.6), ally(3, 'char_195_glassb', 11, 5, 0.4), ally(4, 'char_195_glassb', 10, 5, 0.2)];
  assert.deepEqual(picked(three, [2]), [2, 4], 'the one in the air first, then the most injured on the ground');
  assert.deepEqual(picked(three, []), [4], 'nobody blocks flyers: one heal');
  assert.deepEqual(picked(three.slice(0, 1), [2]), [2], 'nobody else is injured: one heal');
});

/** 罗比菈塔 at (10, 7) facing right, with 造型仪 on the board: [row, col, dir]. */
const MACHINE = 'token_10018_robrta_mach';
const machine = ([row, col, dir = 'RIGHT'], i) => ({ kind: 'token', uid: 21 + i, ownerUid: 1, tokenId: MACHINE, row, col, dir });
function salon(devices, { elite = false, moduleId, skill = 1, allies = [], stageId, timeLimit = 200 } = {}) {
  const h = began(makeBattle({
    data: new DataSource(DATA), stageId, autoFinish: false, timeLimit,
    units: [
      { uid: 1, chessId: chessId('char_484_robrta', elite), moduleId, row: 10, col: 7, dir: 'RIGHT', skillIndex: skill, carryState: { sp: 999 } },
      ...allies, ...devices.map(machine),
    ],
  }));
  const owner = h.unit(1);
  const shield = (u) => u.buffs.filter((b) => b.key.startsWith('robrta:shield')).map((b) => b.shieldHits);
  const up = () => h.allies().filter((u) => u.defId === MACHINE);
  const hit = (u, type = 'true') => { const hp = u.hp; h.battle.dealDamage({ source: null, target: u, amount: 10, type }); return hp - u.hp; };
  return { ...h, h, owner, stock: owner.mem.craftsman, ps: h.battle.getPlayer(owner.ownerId), shield, up, hit };
}

test('罗比菈塔: 造型仪 on 活性源石 take no damage and leave with her; the 机动盾牌 there is still hurt', (t) => {
  use(t);
  // Board order can list a device before its owner. Both (10,6) and (11,6) have 活性源石.
  const s = salon([[10, 6], [9, 4], [12, 5]], {
    skill: 0, stageId: 'act3autochess_m04',
    allies: [
      { uid: 5, chessId: chessId('char_1034_jesca2', false), row: 11, col: 7, skillIndex: 0 },
      { kind: 'token', uid: 6, ownerUid: 5, tokenId: 'token_10032_jesca2_jckshd', row: 11, col: 6 },
    ],
  });
  const devices = s.up();
  assert.equal(devices.length, 3);
  assert.equal(s.stock.stock, s.stock.cap, 'the opening pieces are free, as 白铁\'s');
  const dev = s.unit(21), hp = dev.hp, jack = s.unit(6), before = jack.hp;
  assert.ok(dev.findBuff('terrain:infection'));
  assert.equal(dev.s.flags.noHeal, true);
  s.run(2.1);
  assert.equal(dev.alive, true);
  assert.equal(dev.hp, hp);
  assert.ok(jack.hp < before);
  assert.deepEqual(s.shield(s.owner), [2], 'the one facing her');
  s.battle.retreat(s.owner);
  assert.ok(devices.every((d) => !d.alive && d.removeReason === 'expired'));
  assert.equal(s.battle.errorCount, 0);
});

test('罗比菈塔: a 造型仪 stands 25 s and is back on its tile 15 s later, for its cost and one of the stock (§37.536)', (t) => {
  use(t);
  for (const [elite, moduleId, cap, cost] of [[false, undefined, 3, 5], [true, 'uniequip_002_robrta', 4, 3]]) {
    const s = salon([[10, 6]], { elite, moduleId, skill: 0 });
    const dev = s.unit(21);
    assert.equal(s.stock.stock, cap);
    s.run(24.9);
    assert.equal(dev.alive, true);
    near(s.owner.s.def, s.owner.base.def * 1.33, 1e-4);
    s.run(0.2);
    assert.equal(dev.alive, false);
    assert.equal(dev.removeReason, 'expired');
    near(s.owner.s.def, s.owner.base.def, 1e-4);
    assert.deepEqual(s.shield(s.owner), []);
    s.ps.dp = 0;
    s.run(14.8);
    assert.equal(dev.alive, false);
    s.ps.dp = cost - 1;   // the time is over, the DP not there yet (it comes back 1 a second)
    s.run(0.9);
    assert.equal(dev.alive, false);
    assert.equal(s.stock.stock, cap);
    s.run(0.5);
    assert.equal(dev.alive, true);
    assert.deepEqual([dev.tileR, dev.tileC], [10, 6]);
    assert.ok(s.ps.dp < 1, `${s.ps.dp} DP left`);
    assert.equal(s.stock.stock, cap - 1);
    s.run(0.1);
    assert.deepEqual(s.shield(s.owner), [2], 'its layers are new');
    // an empty stock keeps it away
    s.stock.stock = 0;
    s.ps.dp = 99;
    s.run(45);
    assert.equal(dev.alive, false);
    s.stock.stock = 1;
    s.run(0.5);
    assert.equal(dev.alive, true);
    assert.equal(s.battle.errorCount, 0);
  }
});

test('罗比菈塔 S2: its end puts one in the stock and none on the field; her next deployment fills it', (t) => {
  use(t);
  const s = salon([[10, 6]]);
  s.stock.stock = 1;
  assert.equal(s.owner.skill.activate('manual'), true);
  s.owner.skill.end('manual');
  assert.equal(s.stock.stock, 2);
  assert.equal(s.up().length, 1);
  s.battle.retreat(s.owner);
  assert.equal(s.up().length, 0);
  assert.equal(s.battle.redeploy(s.owner, { free: true }), true);
  assert.equal(s.stock.stock, 3);
  s.ps.dp = 99;
  s.run(14.9);
  assert.equal(s.up().length, 0);
  s.run(0.5);
  assert.deepEqual(s.up().map((d) => [d.id, d.tileR, d.tileC]), [[s.unit(21).id, 10, 6]]);
  assert.equal(s.stock.stock, 2);
  assert.equal(s.battle.errorCount, 0);
});

test('罗比菈塔: no 造型仪 on the board, none in the battle — as 白铁 without his devices', (t) => {
  use(t);
  const s = salon([]);
  s.run(1);
  assert.equal(s.owner.skill.activate('manual'), true);
  s.owner.skill.end('manual');
  s.run(1);
  assert.equal(s.battle.allyUnits.filter((d) => d.defId === MACHINE).length, 0);
  assert.equal(s.stock.stock, 3);
  assert.equal(s.battle.errorCount, 0);
});

test('造型仪: the layers are the device\'s — whoever stands on its tile spends them, the next one gets the rest', (t) => {
  use(t);
  const s = salon([[11, 7, 'DOWN']], { allies: [ally(2, 'char_328_cammou', 9, 4)] });
  const other = s.unit(2);
  s.run(0.1);
  assert.deepEqual([s.shield(s.owner), s.shield(other)], [[2], []]);
  assert.equal(s.hit(s.owner, 'arts'), 0, 'any type of damage');
  assert.deepEqual(s.shield(s.owner), [1]);
  assert.equal(s.battle.relocate(s.owner, 10, 5), true);
  s.run(0.1);
  assert.deepEqual(s.shield(s.owner), []);
  near(s.owner.s.def, s.owner.base.def, 1e-4);
  assert.equal(s.battle.relocate(other, 10, 7), true);
  s.run(0.1);
  assert.deepEqual(s.shield(other), [1], 'what she left');
  near(other.s.def, other.base.def * 1.33, 1e-4);
  assert.equal(s.hit(other), 0);
  assert.deepEqual(s.shield(other), []);
  assert.equal(s.hit(other), 10);
  s.run(1);
  assert.deepEqual(s.shield(other), [], 'a spent device gives no more');
  near(other.s.def, other.base.def * 1.33, 1e-4);
  assert.equal(s.battle.errorCount, 0);
});

test('罗比菈塔: a board device leaves the stock full with or without CRA-X and preserves both skill triggers', (t) => {
  use(t);
  for (const [elite, moduleId, cap] of [[false, null, 3], [true, 'none', 3], [true, 'uniequip_002_robrta', 4]]) {
    for (const skillIndex of [0, 1]) {
      const h = began(makeBattle({
        data: new DataSource(DATA), autoFinish: false,
        units: [
          { uid: 1, chessId: chessId('char_484_robrta', elite), moduleId, skillIndex, row: 10, col: 7,
            dir: 'RIGHT', carryState: { sp: 999 } },
          // Face away so the machine's DEF bonus cannot mask the skill's own modifier.
          { kind: 'token', uid: 2, ownerUid: 1, tokenId: 'token_10018_robrta_mach', row: 10, col: 6, dir: 'LEFT' },
        ],
      }));
      const u = h.unit(1);
      h.run(0.5);
      assert.equal(u.mem.craftsman.cap, cap);
      assert.equal(u.mem.craftsman.stock, cap);
      assert.equal(u.skill.active, false);
      assert.equal(u.s.blockCnt, 2);
      assert.deepEqual(u.def.rangeGrid, [[0, 0], [0, 1]]);
      h.spawn(DOG, { pos: [10, 8] });
      assert.ok(h.runUntil(() => u.skill.active, 1));
      const attack = effectiveProfile(u);
      assert.equal(attack.canHitFly, false);
      assert.equal(attack.dmgType, 'phys');
      assert.equal(attack.noAttack, skillIndex === 1);
      assert.equal(u.s.blockCnt, 2 + skillIndex);
      near(u.s.atk / u.base.atk, skillIndex ? 1 : (elite ? 1.35 : 1.22));
      near(u.s.def / u.base.def, skillIndex ? (elite ? 1.5 : 1.35) : (elite ? 1.35 : 1.22));
      assert.equal(h.battle.errorCount, 0);
    }
  }
});

test('造型仪: two on one unit are one DEF bonus and two shields, spent one after the other and before her own', (t) => {
  use(t);
  const s = salon([[10, 6], [11, 7, 'DOWN']]);
  s.battle.addBuff(s.owner, { key: 'test:own', shieldHits: 1 });
  s.run(0.1);
  near(s.owner.s.def, s.owner.base.def * 1.33, 1e-4);
  assert.deepEqual(s.shield(s.owner), [2, 2]);
  assert.deepEqual([s.hit(s.owner), s.hit(s.owner), s.hit(s.owner), s.hit(s.owner)], [0, 0, 0, 0]);
  assert.deepEqual(s.shield(s.owner), []);
  assert.equal(s.owner.findBuff('test:own').shieldHits, 1);
  assert.equal(s.hit(s.owner), 0);
  assert.equal(s.hit(s.owner), 10);
  // the one whose bonus is not the one in effect leaves: nothing changes, not even for a tick
  const bonus = s.owner.findBuff('robrta:def');
  const [giver, other] = bonus.source === s.unit(21) ? [s.unit(21), s.unit(22)] : [s.unit(22), s.unit(21)];
  assert.equal(bonus.source, giver);
  s.battle.retreat(other, { reason: 'expired' });
  assert.equal(s.owner.findBuff('robrta:def'), bonus);
  s.run(0.1);
  near(s.owner.s.def, s.owner.base.def * 1.33, 1e-4);
  s.battle.retreat(giver, { reason: 'expired' });
  s.run(0.1);
  near(s.owner.s.def, s.owner.base.def, 1e-4);
  assert.equal(s.battle.errorCount, 0);
});

test('造型仪: it reaches a ranged operator and a summon on a 近战位 tile, and nobody on a 高台', (t) => {
  use(t);
  const s = salon([[9, 4], [11, 4], [12, 3, 'LEFT']], {
    allies: [
      { uid: 2, chessId: chessId('char_1027_greyy2', false), row: 9, col: 5, skillIndex: 0 },
      { uid: 5, chessId: chessId('char_1034_jesca2', false), row: 10, col: 9, skillIndex: 0 },
      { kind: 'token', uid: 6, ownerUid: 5, tokenId: 'token_10032_jesca2_jckshd', row: 11, col: 5 },
      { uid: 3, chessId: chessId('char_4222_taraxa', false), row: 12, col: 2, skillIndex: 0 },
    ],
  });
  s.run(0.1);
  const grid = s.battle.grid;
  assert.equal(s.unit(2).def.position, 'RANGED');
  assert.deepEqual([[9, 5], [11, 5], [12, 2]].map(([r, c]) => grid.blockable(r, c)), [true, true, false]);
  assert.deepEqual([2, 6, 3].map((uid) => s.shield(s.unit(uid))), [[2], [2], []]);
  assert.deepEqual([2, 6, 3].map((uid) => !!s.unit(uid).findBuff('robrta:def')), [true, true, false]);
  assert.equal(s.battle.errorCount, 0);
});

test('乌有: S1 window, ambush, merchant retreat, S2 branches', (t) => {
  use(t);
  const s1 = fight('char_455_nothin', { skill: 0, enemies: false });
  began(s1);
  const a = s1.unit(1);
  assert.equal(a.skill.active, false);
  assert.equal(a.s.blockCnt, 2);
  const low = a.s.maxHp * 0.15;
  a.hp = low;
  s1.run(1.2);
  assert.equal(a.skill.active, true);
  assert.equal(a.s.flags.noBlock, true);
  assert.equal(a.s.taunt, -1);
  near(a.s.hpRegen, a.s.maxHp * 0.09, 1e-3);
  assert.ok(a.hp > low);

  const amb = fight('char_455_nothin', { skill: 0, capture: true, enemies: false, timeLimit: 20 });
  const n = amb.unit(1);
  amb.run(4.5);
  const foe = amb.spawn(DOG, { pos: [10, 5], mods: { hpMul: 10 } });
  assert.ok(amb.runUntil(() => amb.hooksOf('hit').some((c) => c.source === n && c.dmg?.isAttack), 3));
  const hit = amb.hooksOf('hit').find((c) => c.source === n && c.dmg?.isAttack);
  // 出其不意 atk_scale is this attack's ATK, on amount before DEF. Against DEF 0 the two readings match; mul stays 1.
  near(hit.dmg.amount, n.s.atk * 1.55);
  near(hit.dmg.mul ?? 1, 1);
  const stun = foe.findBuff('stun');
  assert.ok(stun && stun.timeLeft <= 4 + 1e-6 && stun.timeLeft > 3, `stun ${stun?.timeLeft}`);

  const merch = fight('char_455_nothin', { skill: 0, enemies: false, flags: { dpInit: 0, dpPerSec: 0 } });
  const m = merch.unit(1);
  assert.ok(merch.runUntil(() => m.removeReason === 'merchant', 4), `reason ${m.removeReason} dp ${merch.battle.getPlayer('p1').dp}`);
  assert.equal(m.alive, false);

  const seen = new Map();
  for (let seed = 1; seed <= 80 && seen.size < 3; seed++) {
    const h = fight('char_455_nothin', { skill: 1, seed, enemies: false, capture: seed === 1 });
    began(h);
    const u = h.unit(1);
    assert.equal(u.skill.activate('manual'), true, `seed ${seed}`);
    h.begun(u);
    const br = u.mem.nothinBranch;
    if (seen.has(br)) continue;
    if (br === 0) {
      h.spawn(DOG, { pos: [10, 5], mods: { hpMul: 20 } });
      assert.ok(h.runUntil(() => h.enemies()[0]?.findBuff('nothin:slow'), 4), `seed ${seed} slow`);
      assert.equal(h.enemies()[0].findBuff('nothin:slow').mods.aspd, -25);
      const slow = h.enemies()[0].findBuff('nothin:slow');
      u.skill.end('manual');
      assert.equal(u.skill.active, false);
      assert.equal(u.findBuff('nothin:branch'), null);
      assert.equal(h.enemies()[0].findBuff('nothin:slow'), slow);
    } else if (br === 1) {
      assert.equal(u.findBuff('nothin:branch').mods.aspd, 20);
      near(u.s.atk, 626 * 1.3);
      u.skill.end('manual');
      assert.equal(u.skill.active, false);
      assert.equal(u.findBuff('nothin:branch'), null);
    } else if (br === 2) {
      assert.equal(u.findBuff('nothin:branch').mods.dodgePhys, 0.35);
      assert.equal(u.findBuff('nothin:branch').mods.blockCnt, 1);
      assert.equal(u.s.blockCnt, 2);
      near(u.s.atk, 626 * 1.3);
      u.skill.end('manual');
      assert.equal(u.findBuff('nothin:branch'), null);
    }
    seen.set(br, seed);
  }
  assert.deepEqual([...seen.keys()].sort((x, y) => x - y), [0, 1, 2], `seeds ${[...seen.entries()]}`);
  const again = fight('char_455_nothin', { skill: 1, seed: seen.get(0), enemies: false });
  began(again);
  const z = again.unit(1);
  assert.equal(z.skill.activate('manual'), true);
  again.begun(z);
  assert.equal(z.mem.nothinBranch, 0);
});

test('青枳: S1 cost, talent HP, S2 second cast, elite block', (t) => {
  use(t);
  const s1 = fight('char_488_buildr', { skill: 0, enemies: false, flags: { dpInit: 0, dpPerSec: 0 }, timeLimit: 40 });
  const a = s1.unit(1);
  s1.run(0.5);
  assert.equal(s1.battle.getPlayer('p1').dp, 12);
  s1.run(30);
  assert.equal(a.findBuff('buildr:hp').mods.hpPct, 0.18);

  const s2 = fight('char_488_buildr', { skill: 1, enemies: false, flags: { dpInit: 0, dpPerSec: 0 } });
  began(s2);
  const b = s2.unit(1);
  const dp = () => s2.battle.getPlayer('p1').dp;
  assert.equal(b.skill.activate('manual'), true);
  assert.equal(dp(), 10);
  assert.ok(Number.isFinite(b.skill.timeLeft) && b.skill.timeLeft > 1);
  assert.equal(b.findBuff('buildr:s2').mods.atkPct, 0.1);
  assert.equal(b.findBuff('buildr:s2').mods.defPct, 0.4);
  b.skill.end('manual');
  assert.equal(b.findBuff('buildr:s2'), null);
  b.skill.gainSp(999);
  assert.equal(b.skill.activate('manual'), true);
  assert.equal(b.skill.timeLeft, Infinity);
  assert.equal(dp(), 20);
  assert.equal(b.findBuff('buildr:s2').mods.atkPct, 0.1);
  assert.equal(b.findBuff('buildr:s2').mods.defPct, 0.4);
  s2.run(4);
  assert.equal(dp(), 20);
  assert.equal(b.skill.active, true);
  s2.run(0.6);
  assert.equal(dp(), 21);
  assert.equal(b.skill.active, true);
  checkInvariants(s2.battle); // the endless second cast is a toggle, not a duration skill with an infinite timeLeft

  const elite = fight('char_488_buildr', { elite: true, skill: 0, pos: [10, 5], hpMul: 20 });
  const eu = elite.unit(1);
  assert.ok(elite.runUntil(() => eu.findBuff('buildr:block'), 5), 'not blocking');
  assert.equal(eu.findBuff('buildr:block').mods.atkPct, 0.08);
  assert.equal(eu.findBuff('buildr:block').mods.defPct, 0.08);
});

test('a 60-second battle of all nine does not throw', (t) => {
  use(t);
  const lineup = [
    ['char_328_cammou', 10, 4], ['char_194_leto', 10, 5], ['char_499_kaitou', 10, 6],
    ['char_129_bluep', 10, 7], ['char_1027_greyy2', 10, 8], ['char_4222_taraxa', 10, 9],
    ['char_484_robrta', 11, 3], ['char_455_nothin', 11, 5], ['char_488_buildr', 11, 6],
  ];
  const h = makeBattle({
    data: new DataSource(DATA), seed: 4, timeLimit: 60, autoFinish: false,
    units: [
      ...lineup.map(([charId, row, col], i) => ({
        uid: i + 1, chessId: chessId(charId, false), row, col, skillIndex: 0, carryState: { sp: 999 },
      })),
      { kind: 'token', uid: 21, ownerUid: 7, tokenId: MACHINE, row: 11, col: 2, dir: 'RIGHT' },
    ],
    enemies: [{ key: DOG, time: 0, pos: [9, 10], mods: { hpMul: 30 } }],
  });
  h.run(60);
  h.invariants();
  for (const [charId] of lineup) {
    const u = h.unit(chessId(charId, false));
    assert.ok(u && u.deploySeq > 0, charId);
  }
  const robrta = h.unit(chessId('char_484_robrta', false));
  const dev = h.unit(21);
  assert.equal(dev.ownerUnit, robrta);
  if (!robrta.alive) assert.equal(dev.alive, false);
});
