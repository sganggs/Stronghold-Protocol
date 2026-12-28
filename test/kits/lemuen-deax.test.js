// 蕾缪安's selectable modules on her 第三期下半 elite shop record.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1', { log: { info() {}, warn() {}, error() {} } });
const DEA_X = 'uniequip_003_lemuen';
const DEA_Y = 'uniequip_002_lemuen';

before(() => setGameData(data));
after(() => setGameData(null));

function battle(units) {
  return makeBattle({ units, data: new DataSource(data), autoFinish: false, seed: 1 });
}

function lemuen(uid, col, skillIndex, moduleId, potential = 6) {
  return { uid, row: 9, col, chessId: 'chess_char_6_18_b', skillIndex, moduleId, potential };
}

function foe(b, row, col, stats) {
  return b.spawnEnemy('target', { pos: [row, col], def: enemyRec({ key: 'target', speed: 0, ...stats }) });
}

function open(u) {
  u.skill.gainSp(9999, 'test');
  return u.skill.activate('test');
}

function approx(actual, expected, message = 'damage') {
  assert.ok(Math.abs(actual - expected) < 1e-4, `${message}: expected ${expected}, got ${actual}`);
}

for (const moduleId of [DEA_X, DEA_Y]) test(`lemuen ${moduleId}: distance on normal shots and S1, SP on surviving hits`, () => {
  const h = battle([lemuen(1, 3, 0, moduleId)]);
  h.step();
  const u = h.unit(1);
  u.atkCd = 999;
  // The diagonal target is 2.75 tiles away, halfway up the ramp.
  const targets = [[0, 0.5, 1], [0, 1, 1], [1.65, 2.2, 1.075], [0, 4.5, 1.15], [0, 5, 1.15]].map(([dy, dx, scale]) => ({
    e: foe(h.b, 9 + dy, 3 + dx, { def: 200 }), scale: moduleId === DEA_X ? scale : 1,
  }));
  for (const { e, scale } of targets) {
    const hp = e.hp;
    u.skill.sp = 0;
    assert.ok(h.b.forceAttack(u, [e]));
    assert.ok(h.runUntil(() => e.hp < hp, 2));
    approx(hp - e.hp, (u.s.atk - 200) * scale);
    assert.equal(u.skill.sp, moduleId === DEA_Y ? 2 : 1, 'attack SP plus the selected trait');
  }
  const lethal = foe(h.b, 9, 4, { hp: 1 });
  u.skill.sp = 0;
  assert.ok(h.b.forceAttack(u, [lethal]));
  assert.ok(h.runUntil(() => !lethal.alive, 2));
  assert.equal(u.skill.sp, 1, 'only attack SP on a kill');

  assert.ok(open(u));
  h.begun(u);
  // §37.557: the opening's last tick restarts the ordinary attack and has already begun its swing
  u.swing = null;
  u.atkCd = 999;
  const pair = [targets[1], targets[4]];
  const hp = pair.map(({ e }) => e.hp);
  assert.ok(h.b.forceAttack(u, pair.map(({ e }) => e)));
  assert.ok(h.runUntil(() => pair.every(({ e }, i) => e.hp < hp[i]), 2));
  pair.forEach(({ e, scale }, i) => approx(hp[i] - e.hp, (u.s.atk * u.skill.bb['attack@atk_scale'] - 200) * scale));
  h.invariants();
});

for (const [skillIndex, tag] of [[1, 'snipe'], [2, 'bombard']]) test(`lemuen DEA-X scales the S${skillIndex + 1} ${tag} hit`, () => {
  const h = battle([lemuen(1, 3, skillIndex, DEA_X)]);
  h.step();
  const u = h.unit(1);
  u.atkCd = 999;
  const snipe = tag === 'snipe';
  const e = foe(h.b, 9, 5.75, { rank: snipe ? 'BOSS' : 'NORMAL', hp: 100000, def: 200 });
  let damage;
  h.b.on('damaged', (c) => {
    if (c.source === u && c.target === e && c.dmg.tags.includes(tag)) damage = c.amount;
  });
  assert.ok(open(u));
  assert.ok(h.runUntil(() => damage != null, 10), tag);
  const atkScale = u.skill.bb[snipe ? 'attack@fin_atk_scale' : 'attack@proj_atk_scale_1'];
  approx(damage, (u.s.atk * atkScale - 200) * 1.075 * (snipe ? 1.35 : 1));
  h.invariants();
});

test('lemuen DEA-X uses each active talent at its own potential for Laterano and personal Wanted damage', () => {
  const h = battle([lemuen(1, 2, 0, DEA_X), lemuen(2, 3, 0, DEA_X, 4), lemuen(3, 4, 0, DEA_Y),
    { uid: 4, chessId: 'chess_char_3_16_a', row: 9, col: 8 }, // Archetto (Laterano)
    { uid: 5, chessId: 'chess_char_3_27_a', row: 9, col: 7 }]);
  const e = foe(h.b, 9, 9, { rank: 'ELITE', hp: 100000 });
  h.step();
  for (const u of h.allies()) u.atkCd = 999;
  // Only Archetto can detect the target. All three Lemuens are at or beyond the DEA-X distance cap.
  const hit = (uid) => h.b.dealDamage({ source: h.unit(uid), target: e, amount: 100, type: 'phys', isAttack: true });
  h.run(3.9);
  assert.equal(e.findBuff('lemuen:wanted'), null);
  h.run(0.1);
  assert.ok(e.findBuff('lemuen:wanted'));
  approx(hit(4), 125);
  approx(hit(1), 135 * 1.15);
  approx(hit(2), 132 * 1.15, 'her own 1.22 + 0.10 exceeds the shared 1.25');
  approx(hit(3), 125, 'DEA-Y receives the ally bonus');
  approx(hit(5), 100, 'another nation');
  h.b.retreat(h.unit(1));
  assert.equal(e.findBuff('lemuen:wanted'), null, 'the lower-potential source still needs six seconds');
  h.run(1.9);
  assert.equal(e.findBuff('lemuen:wanted'), null);
  h.run(0.1);
  assert.ok(e.findBuff('lemuen:wanted'));
  approx(hit(4), 122);
  approx(hit(2), 132 * 1.15);
  h.invariants();
});

test('DEA-Y supplies a Laterano ammo user without a Laterano bond after 15 s', () => {
  for (const mod of [DEA_X, DEA_Y]) {
    const h = battle([lemuen(1, 3, 0, mod), { uid: 2, row: 9, col: 4, chessId: 'chess_char_6_18_a', skillIndex: 0 }]);
    h.step();
    h.run(16);
    const u = h.unit(2);
    assert.ok(open(u));
    assert.ok(h.begun(u));
    assert.equal(u.skill.ammoLeft, mod === DEA_Y ? 6 : 5);
  }
});

test('DEA-Y supplies 新约能天使, whose second faction is 拉特兰', () => {
  for (const mod of [DEA_X, DEA_Y]) for (const skillIndex of [0, 1, 2]) {
    const h = battle([lemuen(1, 3, 0, mod), { uid: 2, row: 9, col: 5, diy: { slot: 6, charId: 'char_1041_angel2', skillIndex } }]);
    h.step();
    h.run(16);
    const u = h.unit(2);
    foe(h.b, 9, 6, { hp: 1e6 });
    h.step();
    const grants = [];
    const addAmmo = u.skill.addAmmo.bind(u.skill);
    u.skill.addAmmo = (n) => { grants.push(n); return addAmmo(n); };
    u.skill.gainSp(9999, 'test');
    if (!u.skill.active) u.skill.activate('test', { free: true });
    assert.ok(h.runUntil(() => u.skill.active, 3));
    assert.deepEqual(grants, mod === DEA_Y ? [1] : []);
  }
});
