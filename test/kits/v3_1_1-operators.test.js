// 第三期下半 (act3autochess@V3_1_1): 镜匠, 截云, 诗怀雅's existing kit, 定期存折, 星极's merge count,
// 风丸 / 凯瑟琳 tokens, and 莫菲丝's 自选 kit.
// File-level setGameData: node:test runs the tests in one file concurrently. Run this file in its own
// `node --test` process, apart from test/versions-keying.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, resetData, setData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { officialKitKey } from '../../server/sim/content/index.js';
import { KITTED_CHARS, PENDING_NEW_DIY_CHARS } from '../../server/sim/content/kits/index.js';
import { mitigate } from '../../server/sim/attack/calculation.js';
import { elementIntake } from '../../server/sim/attack/element.js';
import { GameData } from '../../server/match/gamedata.js';
import { createRegistry, resetDefaultRegistry } from '../../server/match/effectsMeta.js';
import { diyPool } from '../../shared/diy.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { makeMatch, give, giveItem } from '../match/harness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {} });
const V31 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1_1'), { log: QUIET });
const V3 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: QUIET });
// The passbook's round-start counter is registered only when the loaded data has that buff.
setData(V31);
const REG = createRegistry({ log: QUIET, builtins: true, content: false });

const CHAR = Object.freeze({
  caledo: 'char_4169_caledo',
  bdhkgt: 'char_4078_bdhkgt',
  swire: 'char_308_swire',
});

function chessId(data, charId, elite) {
  const normal = Object.keys(data.chess).find((id) => {
    const rec = data.chess[id];
    return rec?.charId === charId && id.endsWith('_a') && (!rec.baseId || rec.baseId === id);
  });
  if (!normal) throw new Error(`no normal chess for ${charId}`);
  if (!elite) return normal;
  const golden = data.chess[normal].goldenId;
  if (data.chess[golden]?.charId !== charId) throw new Error(`no elite chess for ${charId}`);
  return golden;
}

const ID = Object.freeze(Object.fromEntries(Object.entries(CHAR).flatMap(([name, charId]) => [
  [name, chessId(V31, charId, false)],
  [`${name}E`, chessId(V31, charId, true)],
])));

before(() => setGameData(V31));
after(() => { setGameData(null); resetData(); resetDefaultRegistry(); });

function approx(actual, expected, eps = 1e-4, msg = '') {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < eps,
    `${msg} expected ${expected} got ${actual} (eps ${eps})`);
}

/** Stop on the tick `pred` becomes true. One step only starts the swing (§37.522). */
function struck(h, pred, maxSeconds = 8) {
  assert.ok(h.runUntil(pred, maxSeconds));
}

function open(u) {
  u.skill.gainSp(9999, 'test');
  return u.skill.activate('test');
}

function foe(battle, row, col, o = {}) {
  return battle.spawnEnemy('enemy_reg_b2', {
    pos: [row, col],
    def: enemyRec({
      hp: o.hp ?? 20000, def: o.def ?? 0, res: o.res ?? 0, atk: o.atk ?? 0,
      mass: o.mass ?? 1, motion: o.motion ?? 'WALK', taunt: o.taunt ?? 0, speed: o.speed ?? 0,
    }),
  });
}

function battle(units, extra = {}) {
  return makeBattle({
    seed: 1, autoFinish: false, timeLimit: extra.timeLimit ?? 40,
    data: new DataSource(V31),
    flags: { dpInit: extra.dpInit ?? 0, dpPerSec: 0, dpMax: extra.dpMax ?? 99, startOpCooldown: extra.cooldown ?? 3 },
    units,
  });
}

function op(uid, id, col, skillIndex = null, row = 9) {
  const u = { uid, chessId: id, row, col };
  // Omitted: the chess's own selected skill. 0 is the first skill, which is not always the selected one.
  if (skillIndex != null) u.skillIndex = skillIndex;
  return u;
}

function rec(key) { return V31.chess[ID[key]]; }
function lost(before, unit) { return before - unit.hp; }
function phys(amount, def) { return mitigate(amount, 'phys', { def, res: 0 }, {}); }
function arts(amount, res) { return mitigate(amount, 'arts', { def: 0, res }, {}); }

// ---------------------------------------------------------------------------------------------------------------
// 镜匠

test('caledo S2 cuts phys and arts, fills anger on the attacker, and leaves true and elemental alone', () => {
  const chess = rec('caledo');
  assert.equal(chess.skill.skillId, 'skchr_caledo_2');
  assert.equal(chess.skill.trigger.rule, 'TAKE_DAMAGE');
  assert.equal(chess.skill.bb.damage_resistance, 0.3);
  assert.equal(chess.skill.bb.ep_damage_ratio, 0.15);
  const h = battle([op(1, ID.caledo, 5)]);
  const e = foe(h.battle, 9, 8, { hp: 50000 });
  h.battle.on('battleStart', () => {
    const u = h.unit(1);
    u.atkCd = 999;
    assert.ok(open(u));
    assert.equal(u.skill.rule, 'TAKE_DAMAGE');
  });
  h.step();
  const u = h.unit(1);
  h.begun(u);
  const resist = u.skill.bb.damage_resistance;
  const ep = u.skill.bb.ep_damage_ratio;
  const hp = u.hp;
  h.battle.dealDamage({ source: e, target: u, amount: 1000, type: 'phys' });
  const post = phys(1000, u.s.def);
  approx(lost(hp, u), post * (1 - resist), 1e-3, 'phys cut');
  approx(e.elem.anger, post * ep * elementIntake(e), 1e-3, 'anger from the pre-cut amount');

  const anger = e.elem.anger;
  const hp2 = u.hp;
  h.battle.dealDamage({ source: e, target: u, amount: 1000, type: 'arts' });
  const postA = arts(1000, u.s.res);
  approx(lost(hp2, u), postA * (1 - resist), 1e-3, 'arts cut');
  approx(e.elem.anger - anger, postA * ep * elementIntake(e), 1e-3, 'arts anger');

  const held = e.elem.anger;
  const hp3 = u.hp;
  h.battle.dealDamage({ source: e, target: u, amount: 200, type: 'true' });
  approx(lost(hp3, u), 200, 1e-6, 'true is not cut');
  assert.equal(e.elem.anger, held, 'true does not convert');

  const hp4 = u.hp;
  h.battle.dealDamage({ source: e, target: u, amount: 400, type: 'elemental' });
  const elemental = h.battle.dealDamage({ source: e, target: u, amount: 0, type: 'elemental' });
  assert.equal(elemental, 0);
  assert.ok(lost(hp4, u) > 0, 'elemental still hurts');
  assert.equal(e.elem.anger, held, 'elemental does not convert');
  u.skill.stop();
  // The skill's max-HP bonus leaves on the next stat refresh. Settle that before reading the hit.
  h.step();
  const hp5 = u.hp;
  h.battle.dealDamage({ source: e, target: u, amount: 1000, type: 'phys' });
  approx(lost(hp5, u), phys(1000, u.s.def), 1e-3, 'no cut after the skill');
});

test('caledo S2 autos on HP damage and then hits every blocked ground enemy', () => {
  const h = battle([op(1, ID.caledo, 5)], { cooldown: 0 });
  const a = foe(h.battle, 9, 5);
  const b = foe(h.battle, 9, 5);
  const fly = foe(h.battle, 9, 5, { motion: 'FLY' });
  h.battle.on('battleStart', () => {
    const u = h.unit(1);
    u.atkCd = 999;
    u.skill.gainSp(9999, 'test');
    assert.equal(u.skill.active, false);
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.skill.active, false, 'ready, but nothing has hit her');
  h.battle.dealDamage({ source: a, target: u, amount: 1000, type: 'phys' });
  h.begun(u);
  assert.equal(u.skill.active, true, 'TAKE_DAMAGE opens the manual');
  assert.equal(u.skill.id, 'skchr_caledo_2');
  const atk = u.s.atk;
  const ep = u.skill.bb['attack@ep_damage_ratio'];
  assert.equal(ep, 0.25);
  u.atkCd = 0;
  const ha = a.hp;
  const hb = b.hp;
  const hf = fly.hp;
  struck(h, () => a.hp < ha);
  approx(lost(ha, a), atk, 1e-3, 'first blocked');
  approx(lost(hb, b), atk, 1e-3, 'second blocked');
  assert.equal(fly.hp, hf, 'a ground-only attack leaves the flyer');
  approx(a.elem.anger, atk * ep * elementIntake(a), 1e-3, 'rider on the first');
  approx(b.elem.anger, atk * ep * elementIntake(b), 1e-3, 'rider on the second');
  assert.equal(fly.elem.anger, 0);
});

test('caledo without the skill hits one enemy and deals no anger', () => {
  const h = battle([op(1, ID.caledo, 5)]);
  const a = foe(h.battle, 9, 5);
  const b = foe(h.battle, 9, 5);
  h.battle.on('battleStart', () => { h.unit(1).atkCd = 0; });
  struck(h, () => a.hp < 20000 || b.hp < 20000);
  const hits = [a, b].filter((e) => e.hp < 20000);
  assert.equal(hits.length, 1, 'one target');
  approx(lost(20000, hits[0]), h.unit(1).s.atk, 1e-3, 'unskilled attack');
  assert.equal(a.elem.anger, 0);
  assert.equal(b.elem.anger, 0);
});

test('caledo S1 is the next attack on every blocked enemy and does not open when she is hit', () => {
  const chess = rec('caledo');
  const s1 = chess.skills.find((s) => s.skillId === 'skchr_caledo_1');
  assert.equal(s1.trigger.rule, 'DEFAULT');
  assert.equal(s1.skillType, 'AUTO');
  assert.equal(s1.bb.atk_scale, 2.2);
  assert.equal(s1.bb.ep_damage_ratio, 0.5);
  const h = battle([op(1, ID.caledo, 5, 0)], { cooldown: 0 });
  const a = foe(h.battle, 9, 5);
  const b = foe(h.battle, 9, 5);
  h.battle.on('battleStart', () => {
    const u = h.unit(1);
    u.atkCd = 999;
    u.skill.gainSp(9999, 'test');
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.skill.id, 'skchr_caledo_1');
  h.battle.dealDamage({ source: a, target: u, amount: 500, type: 'phys' });
  assert.equal(u.skill.active, false);
  assert.equal(u.skill.pending, false, 'S1 is not TAKE_DAMAGE');
  const atk = u.s.atk;
  u.atkCd = 0;
  struck(h, () => a.hp < 20000);
  approx(lost(20000, a), atk * 2.2, 1e-3, 'S1 scale');
  approx(lost(20000, b), atk * 2.2, 1e-3, 'S1 second target');
  approx(a.elem.anger, atk * 0.5 * elementIntake(a), 1e-3, 'S1 anger');
  approx(b.elem.anger, atk * 0.5 * elementIntake(b), 1e-3, 'S1 anger on the second');
});

test('caledo elite element scale applies only while she is blocking; the burst talent follows the element', () => {
  const elite = rec('caledoE');
  assert.equal(elite.trait.bb.ep_damage_scale, 1.15);
  assert.equal(elite.talents.find((t) => t.index === 0).bb.hp_ratio_2, 0.08);
  assert.equal(rec('caledo').trait.bb.ep_damage_scale, undefined);
  assert.equal(rec('caledo').talents.find((t) => t.index === 0).bb.max_hp, 0);
  const h = battle([op(1, ID.caledoE, 5)]);
  const e = foe(h.battle, 9, 8);
  h.step();
  const u = h.unit(1);
  assert.equal(u.findBuff('caledo:craft'), null);
  h.battle.dealElementDamage({ source: u, target: e, element: 'anger', amount: 100 });
  approx(e.elem.anger, 100 * elementIntake(e), 1e-3, 'unblocked');
  e.elem.anger = 0;
  e.blockedBy = u;
  u.blocking.push(e);
  h.battle.dealElementDamage({ source: u, target: e, element: 'anger', amount: 100 });
  approx(e.elem.anger, 100 * 1.15 * elementIntake(e), 1e-3, 'blocked scale');

  const plain = battle([op(1, ID.caledo, 5)]);
  const pe = foe(plain.battle, 9, 8);
  plain.step();
  const pu = plain.unit(1);
  pe.blockedBy = pu;
  pu.blocking.push(pe);
  plain.battle.dealElementDamage({ source: pu, target: pe, element: 'anger', amount: 100 });
  approx(pe.elem.anger, 100 * elementIntake(pe), 1e-3, 'normal has no module scale');

  pu.hp = pu.s.maxHp - 500;
  plain.battle.dealElementDamage({ source: null, target: pu, element: 'anger', amount: pu.gaugeMax });
  approx(pu.findBuff('caledo:craft').mods.hpRegenRatio, 0.05, 1e-9, '狂躁 burst');
  const burned = battle([op(1, ID.caledo, 5)]);
  burned.step();
  const bu = burned.unit(1);
  burned.battle.dealElementDamage({ source: null, target: bu, element: 'burn', amount: bu.gaugeMax });
  approx(bu.findBuff('caledo:craft').mods.hpRegenRatio, 0.02, 1e-9, 'other burst');
  burned.run(10.4);
  assert.equal(bu.findBuff('caledo:craft'), null, 'regen ends with the burst');
});

// ---------------------------------------------------------------------------------------------------------------
// 截云

test('bdhkgt first deployment raises ATK, a redeploy does not, and runtime_cost does not change the deploy cost', () => {
  const chess = rec('bdhkgt');
  assert.equal(chess.talents[0].bb.atk, 0.1);
  assert.equal(chess.talents[0].bb.runtime_cost, -1);
  assert.equal(chess.stats.cost, 25);
  const h = battle([op(1, ID.bdhkgt, 3)], { dpInit: 99, dpMax: 200 });
  h.step();
  const u = h.unit(1);
  approx(u.s.atk, 632 * 1.1, 1e-3, 'first deploy');
  assert.equal(u.base.cost, 25);
  assert.equal(u.mem.bdhkgtFirst, true);
  h.battle.retreat(u);
  assert.equal(u.findBuff('bdhkgt:first'), null);
  u.respawnAt = h.battle.time;
  h.step();
  assert.equal(u.alive, true, 'redeployed');
  approx(u.s.atk, 632, 1e-3, 'no second first-deploy bonus');
  assert.equal(u.s.defIgnoreFlat || 0, 0);
});

test('bdhkgt S1 adds attack and attack speed from the blackboard and autos when she attacks', () => {
  const chess = rec('bdhkgt');
  assert.equal(chess.skill.trigger.rule, 'DEFAULT');
  assert.equal(chess.skill.bb.atk, 0.4);
  assert.equal(chess.skill.bb.attack_speed, 20);
  const h = battle([op(1, ID.bdhkgt, 3)], { cooldown: 0 });
  const e = foe(h.battle, 9, 5, { def: 0 });
  h.battle.on('battleStart', () => {
    const u = h.unit(1);
    u.skill.gainSp(9999, 'test');
    u.atkCd = 0;
  });
  h.run(1);
  const u = h.unit(1);
  assert.equal(u.skill.active, true);
  approx(u.s.aspd, 120, 1e-6, 'aspd');
  // atkPct adds (first deployment 0.1 + skill 0.4).
  const atk = 632 * (1 + 0.1 + 0.4);
  approx(u.s.atk, atk, 1e-3, 'talent and skill');
  approx(lost(20000, e), atk, 1e-2, 'the skilled shot');
});

test('bdhkgt S2 throws the wheel three tiles ahead (§37.559), hits on its way and once a second, slows, and stops when she leaves', () => {
  const s2 = rec('bdhkgt').skills.find((s) => s.skillId === 'skchr_bdhkgt_2');
  assert.equal(s2.bb.atk_scale, 1);
  assert.equal(s2.bb.projectile_range, 1.3);
  assert.equal(s2.bb.move_speed, -0.5);
  assert.equal(s2.bb.interval, 1);
  const h = battle([op(1, ID.bdhkgt, 3, 1)], { timeLimit: 20 });
  const on = foe(h.battle, 9, 7);
  const near = foe(h.battle, 9, 6);
  // Row 8 is not a road on the flat stage, so an enemy spawned there is pushed to the
  // road edge (about half a tile) and falls inside 1.3. Row 10 col 7 is a road tile,
  // √2 from the landing tile (9, 6).
  const diag = foe(h.battle, 10, 7);
  const far = foe(h.battle, 9, 1);
  const fly = foe(h.battle, 9, 7, { motion: 'FLY' });
  h.battle.on('battleStart', () => {
    const u = h.unit(1);
    u.atkCd = 999;
    assert.equal(u.skill.id, 'skchr_bdhkgt_2');
    assert.ok(open(u));
    assert.equal(u.skill.spec.attack.noAttack, true);
  });
  h.step(11);
  assert.equal(near.hp, 20000, 'thrown 11 frames in');
  h.step(12);
  const pulse = 632 * 1.1;
  approx(lost(20000, on), pulse, 1e-2, 'inside 1.3');
  approx(lost(20000, near), pulse, 1e-2, 'landing tile: on its way there, not again within a second');
  approx(lost(20000, fly), pulse, 1e-2, 'flying enemy');
  assert.equal(diag.hp, 20000, 'diagonal is outside 1.3');
  assert.equal(far.hp, 20000, 'behind her');
  approx(on.findBuff('slow').mods.moveMul, 0.5, 1e-6, 'slow');
  h.run(1);
  approx(lost(20000, near), 2 * pulse, 1e-2, 'once a second');
  const hp = on.hp;
  h.battle.retreat(h.unit(1));
  h.run(1.2);
  assert.equal(on.hp, hp, 'the wheel does not outlive her');
});

test('bdhkgt elite ignores 100 DEF and her first-deploy ATK is 15%', () => {
  const elite = rec('bdhkgtE');
  assert.equal(elite.trait.bb.def_penetrate_fixed, 100);
  assert.equal(elite.talents[0].bb.atk, 0.15);
  const h = battle([op(1, ID.bdhkgtE, 3)]);
  const e = foe(h.battle, 9, 5, { def: 250 });
  h.battle.on('battleStart', () => { h.unit(1).atkCd = 0; });
  h.run(1);
  const u = h.unit(1);
  assert.equal(u.s.defIgnoreFlat, 100);
  approx(u.s.atk, 814 * 1.15, 1e-3, 'elite first deploy');
  const expected = mitigate(u.s.atk, 'phys', { def: 250 }, { defIgnoreFlat: 100 });
  approx(lost(20000, e), expected, 1e-2, 'flat pen');
});

// ---------------------------------------------------------------------------------------------------------------
// 诗怀雅 — the tier-3 kit, looked up by charId

test('swire on V3_1_1 uses the tier-3 kit and its melee aura, including the skill range while S1 is up', () => {
  const chess = rec('swire');
  const talent = chess.talents.find((t) => t.index === 0);
  assert.ok(talent.rangeGrid.some((p) => p[0] === 0 && p[1] === 0), 'the built grid includes her own tile');
  assert.equal(talent.bb.atk, 0.12);
  const ds = new DataSource(V31);
  assert.equal(officialKitKey(ds.getChess(ID.swire), V31), 'chess_char_3_03_a');
  const elite = rec('swireE');
  assert.ok(elite.skill.rangeGrid.some((p) => p[0] === 0 && p[1] === 2));
  assert.ok(!talent.rangeGrid.some((p) => p[0] === 0 && p[1] === 2));
  const h = battle([
    op(1, ID.swireE, 4),
    op(2, ID.caledo, 5),
    op(3, ID.caledo, 6),
    op(4, ID.caledo, 8),
  ], { cooldown: 0 });
  foe(h.battle, 8, 4, { hp: 50000 });
  h.step();
  const self = h.unit(1);
  const near = h.unit(2);
  const wide = h.unit(3);
  const far = h.unit(4);
  approx(self.findBuff('talent:swire_guide').mods.atkPct, 0.12, 1e-9, 'self is in the data grid');
  approx(near.findBuff('talent:swire_guide').mods.atkPct, 0.12, 1e-9, 'adjacent melee');
  assert.equal(wide.findBuff('talent:swire_guide'), null, 'two tiles out, before the skill');
  assert.equal(far.findBuff('talent:swire_guide'), null);
  self.skill.gainSp(9999, 'test');
  h.run(0.3);
  assert.equal(self.skill.active, true, 'SKILL_RANGE opens');
  assert.equal(self.skill.rule, 'SKILL_RANGE');
  h.run(0.3);
  approx(near.findBuff('talent:swire_guide').mods.atkPct, 0.24, 1e-9, 'scaled');
  approx(wide.findBuff('talent:swire_guide').mods.atkPct, 0.24, 1e-9, 'skill range');
  approx(self.s.atk, self.base.atk * 1.24, 1e-6, 'S1 gives Swire only the scaled aura');
  assert.equal(far.findBuff('talent:swire_guide'), null);
});

for (const [id, atkBonus, talentScale] of [[ID.swire, 0.4, 2.4], [ID.swireE, 0.5, 2.7]]) {
  test(`swire S2 on ${id} refreshes the base melee aura as soon as the skill starts and ends`, () => {
    const h = battle([op(1, id, 4, 1), op(2, ID.caledo, 5), op(3, ID.caledo, 6)]);
    h.step();
    const self = h.unit(1), near = h.unit(2), wide = h.unit(3);
    assert.equal(self.skill.id, 'skchr_swire_2');
    const aura = 'talent:swire_guide';
    assert.equal(near.findBuff(aura).mods.atkPct, 0.12);
    assert.ok(open(self));
    const boosted = 0.12 * talentScale;
    approx(near.findBuff(aura).mods.atkPct, boosted, 1e-9, 'adjacent melee on cast');
    approx(self.s.atk, self.base.atk * (1 + atkBonus + boosted), 1e-6, 'self ATK plus the aura');
    assert.equal(wide.findBuff(aura), null, 'two tiles out stays outside S2');
    self.skill.stop();
    assert.equal(near.findBuff(aura).mods.atkPct, 0.12, 'base aura on skill end');
    approx(self.s.atk, self.base.atk * 1.12, 1e-6, 'self returns to the base aura');
  });
}

test('swire elite INS-X scales attacks against enemies she does not block', () => {
  assert.equal(rec('swireE').module.id, 'uniequip_002_swire');
  const h = battle([op(1, ID.swireE, 4, 1), op(2, ID.caledo, 5)]);
  const selfBlocked = foe(h.battle, 9, 4);
  const allyBlocked = foe(h.battle, 9, 5);
  h.step();
  const self = h.unit(1);
  assert.equal(selfBlocked.blockedBy, self);
  assert.equal(allyBlocked.blockedBy, h.unit(2));
  assert.ok(open(self));
  for (const [target, scale] of [[selfBlocked, 1], [allyBlocked, 1.3]]) {
    const hp = target.hp;
    assert.ok(h.battle.forceAttack(self, [target]));
    approx(lost(hp, target), self.s.atk * scale, 1e-6, 'INS-X attack');
  }
});

// ---------------------------------------------------------------------------------------------------------------
// chess-id moves, 存折, 合成, tokens, 莫菲丝

test('moved chess ids resolve to the operator who holds them on that version', () => {
  const v31 = new DataSource(V31);
  const v3 = new DataSource(V3);
  assert.equal(officialKitKey(v31.getChess('chess_char_1_20_a'), V31), 'char_4169_caledo');
  assert.equal(officialKitKey(v31.getChess('chess_char_2_24_a'), V31), 'char_4078_bdhkgt');
  assert.equal(officialKitKey(v31.getChess('chess_char_2_18_a'), V31), 'char_274_astesi');
  assert.equal(officialKitKey(v31.getChess('chess_char_2_19_a'), V31), officialKitKey(v31.getChess(chessId(V31, 'char_4163_rosesa', false)), V31));
  assert.notEqual(officialKitKey(v31.getChess('chess_char_2_19_a'), V31), 'char_274_astesi');
  assert.equal(officialKitKey(v3.getChess('chess_char_2_19_a'), V3), 'char_274_astesi');
  assert.equal(officialKitKey(v3.getChess('chess_char_2_18_a'), V3), 'char_4221_ju');
  assert.equal(officialKitKey(v3.getChess('chess_char_2_24_a'), V3), 'char_218_cuttle');
  assert.equal(v31.getChess('chess_char_3_23_a').charId, 'char_4016_kazema');
  assert.ok(v31.rawChess('chess_char_3_23_a').tokens.includes('token_10022_kazema_shadow'));
  assert.equal(v31.getChess('chess_char_3_21_a').charId, 'char_4162_cathy');
  assert.ok(v31.rawChess('chess_char_3_21_a').tokens.includes('token_10041_cathy_catsld'));
  assert.ok(v31.rawToken('token_10022_kazema_shadow'));
  assert.ok(v31.rawToken('token_10041_cathy_catsld'));
});

test('passbook pays the record value: 1 on V3_1_1, 0 on V3_1, plus what it grew while held', () => {
  const books = (data) => Object.values(data.items).filter((r) => r && (r.effectId === 'eff_acarm129' || r.effectId === 'eff_acgarm129'));
  // One equip record. The golden effect eff_acgarm129 is on the effect table, not a second item.
  assert.deepEqual(books(V31).map((r) => [r.id, r.params.value]), [['chess_item_3_15_e_a', 1]]);
  assert.equal(V31.effects.eff_acarm129.params.value, 1);
  assert.equal(V31.effects.eff_acgarm129.params.value, 1);
  assert.deepEqual(books(V3).map((r) => [r.id, r.params.value]), [['chess_item_3_15_e_a', 0]]);
  assert.equal(V3.effects.eff_acarm129.params.value, 0);
  assert.equal(V3.effects.eff_acgarm129.params.value, 0);
  const prep = (data, seed) => {
    const h = makeMatch({ mode: 'solo', modeId: 'mode_single_1', humans: 1, seed, registry: REG, fake: true, data }).start();
    h.toPrep(1, { band: 'band_amiya' });
    const ps = h.ps('p_0');
    for (const p of [...ps.board.values(), ...ps.hand.filter(Boolean), ...ps.temp.filter(Boolean)]) if (p.kind === 'chess') ps.returnCopies(p);
    ps.board.clear(); ps.hand.fill(null); ps.temp.fill(null); ps.offers.length = 0;
    ps.funds = 50; ps.layers = {}; ps.pendingFunds = 0; ps.shop.freeRefreshes = 0;
    ps.bandId = null; ps.recompute();
    const equip = (item, target) => h.m.handle('p_0', { t: 'g.equip', itemUid: item.uid, targetUid: target.uid });
    return { h, m: h.m, ps, equip };
  };
  const carrier = Object.keys(V31.chess).find((id) => id.endsWith('_a') && V31.chess[id].charId && V3.chess[id]?.charId);
  const run = (data, seed) => {
    const s = prep(data, seed);
    try {
      const book = giveItem(s.m, s.ps, 'chess_item_3_15_e_a');
      s.m.dispatch(s.ps, 'onRoundStart', { round: 2 });
      s.m.dispatch(s.ps, 'onRoundStart', { round: 3 });
      assert.equal(s.ps.counters[`passbook:${book.uid}`], 2);
      const t = give(s.m, s.ps, carrier, 'hand');
      const f0 = s.ps.funds;
      assert.deepEqual(s.equip(book, t), { ok: true });
      return s.ps.funds - f0;
    } finally { s.m.dispose(); }
  };
  assert.equal(run(V31, 3), 1 + 2);
  assert.equal(run(V3, 4), 0 + 2);
  const fresh = prep(V31, 5);
  try {
    const t = give(fresh.m, fresh.ps, carrier, 'hand');
    const book = giveItem(fresh.m, fresh.ps, 'chess_item_3_15_e_a');
    const f0 = fresh.ps.funds;
    assert.deepEqual(fresh.equip(book, t), { ok: true });
    assert.equal(fresh.ps.funds - f0, 1);
  } finally { fresh.m.dispose(); }
});

test('星极 merges at 2 on the chess id that version gives her; 瑰盐 stays 3', () => {
  const g31 = new GameData(V31, 'mode_single_1');
  const g3 = new GameData(V3, 'mode_single_1');
  assert.equal(V31.chess.chess_char_2_18_a.charId, 'char_274_astesi');
  assert.equal(V31.chess.chess_char_2_18_a.upgradeNum, 2);
  assert.equal(g31.mergeCount('chess_char_2_18_a'), 2);
  assert.equal(V31.chess.chess_char_2_19_a.charId, 'char_4163_rosesa');
  assert.equal(V31.chess.chess_char_2_19_a.upgradeNum, 3);
  assert.equal(g31.mergeCount('chess_char_2_19_a'), 3);
  assert.equal(V3.chess.chess_char_2_19_a.charId, 'char_274_astesi');
  assert.equal(g3.mergeCount('chess_char_2_19_a'), 2);
  assert.equal(V3.chess.chess_char_2_18_a.charId, 'char_4221_ju');
  assert.equal(g3.mergeCount('chess_char_2_18_a'), 3);
  assert.deepEqual(V31.config.economy.mergeCountOverrides, { chess_char_2_18_a: 2 });
  assert.deepEqual(V3.config.economy.mergeCountOverrides, { chess_char_2_19_a: 2 });
});

test('Ebenholz S2 remnants cannot be picked by ranged enemies', () => {
  const h = makeBattle({
    data: new DataSource(V31), autoFinish: false, seed: 1,
    units: [{ chessId: 'chess_char_4_01_a', row: 10, col: 4, uid: 1, carryState: { sp: 999 } }],
  });
  h.step();
  const remnant = () => h.b.allyUnits.find((x) => x.defId === 'token_10024_ebnhlz_rcube' && x.alive);
  assert.ok(h.runUntil(remnant, 3));
  const t = remnant();
  const pos = [t.tileR, t.tileC + 2];
  const e = h.spawn('enemy_1213_mtrsnp', { pos, route: { motion: 'WALK', start: pos, end: pos, steps: [{ t: 'wait', s: 60 }] } });
  const hits = [];
  h.b.on('damaged', (c) => { if (c.source === e && c.target === t) hits.push(c.amount); });
  h.run(5);
  assert.deepEqual(hits, []);
  assert.ok(t.alive);
});

test('莫菲丝 is a legal 自选 pick the kitted gate keeps; 卡尔顿 lives on the backup token table', () => {
  assert.equal(PENDING_NEW_DIY_CHARS.includes('char_4152_morphs'), false);
  assert.ok(V31.backups.diy.ownedPool.includes('char_4152_morphs'));
  assert.equal(V3.backups.diy.ownedPool.includes('char_4152_morphs'), false);
  assert.equal(diyPool(6, { data: V31 }).includes('char_4152_morphs'), true);
  assert.equal(diyPool(5, { data: V31 }).includes('char_4152_morphs'), true);
  assert.equal(diyPool(6, { data: V31, kitted: KITTED_CHARS }).includes('char_4152_morphs'), true);
  assert.equal(V31.tokens.token_10073_morphs_ghost, undefined);
  assert.ok(V31.backups.tokens.token_10073_morphs_ghost);
  const ds = new DataSource(V31);
  assert.ok(ds.rawToken('token_10073_morphs_ghost'));
  const slot = Object.keys(V31.chess).find((id) => id.includes('diy') && id.endsWith('_a'));
  const def = ds.getChess(slot, { diy: { charId: 'char_4152_morphs', skillIndex: 0, uniEquipId: null } });
  assert.ok(def);
  assert.equal(def.charId, 'char_4152_morphs');
  assert.equal(officialKitKey(def, V31), 'char_4152_morphs');
});
