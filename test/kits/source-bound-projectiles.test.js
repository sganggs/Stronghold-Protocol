// Projectiles the client ends with their source (projectile config `_stopWhenSourceInvalid`): what is still in the air, or
// still falling, when the operator is knocked out or withdrawn does nothing. An ordinary shot lands all the same.

import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const dummy = () => enemyRec({ key: 'enemy_dummy', hp: 1e9, atk: 0, speed: 0 });

/** `op` on (10,4) facing two dummies; with an injured ally on (9,4). */
function field(op) {
  const h = makeBattle({
    defs: { enemies: { enemy_dummy: dummy() } }, seed: 3, autoFinish: false, timeLimit: 60,
    units: [{ uid: 1, row: 10, col: 4, ...op }, { uid: 2, chessId: 'chess_char_1_01_a', row: 9, col: 4 }],
    enemies: [{ key: 'enemy_dummy', pos: [10, 5] }, { key: 'enemy_dummy', pos: [10, 6] }],
    hooks: ['damaged', 'heal'], captureNoisy: true,
  });
  h.step();
  const u = h.unit(1), ally = h.unit(2);
  ally.hp = ally.s.maxHp * 0.1;
  return { h, u };
}

/** Frames, from the cast on, of what `pick` keeps of `u`'s damage and heals; `leave(h, u)` is called `at` frames in. */
function landings({ op, pick }, at = Infinity, leave = null) {
  const { h, u } = field(op);
  u.skill.gainSp(999, 'test');
  if (!u.skill.active) u.skill.activate('test', { free: true });
  const out = [], t0 = h.b.time;
  let read = [0, 0];
  for (let f = 0; f < 240; f++) {
    if (f === at) { leave(h, u); assert.equal(u.alive, false); }
    h.step();
    ['damaged', 'heal'].forEach((hook, i) => {
      const list = h.hooksOf(hook);
      for (const c of list.slice(read[i])) if (c.source === u && pick(c, hook)) out.push(Math.round((h.b.time - t0) * 30));
      read[i] = list.length;
    });
  }
  assert.deepEqual(h.b.errors, []);
  return out;
}

const diy = (slot, charId, skillIndex) => ({ diy: { slot, charId, skillIndex }, elite: true });
const tag = (t) => (c) => !!c.dmg?.tags?.includes(t);
const CASES = [
  ['妮芙 S2: the bolt', { op: { chessId: 'chess_char_5_22_b' }, pick: (c, hook) => hook === 'damaged' && !!c.dmg.isSkill }],
  ['妮芙 S2 (规程): the bolt', { op: { chessId: 'chess_char_6_10_b', skillIndex: 1 }, pick: (c, hook) => hook === 'damaged' && !!c.dmg.isSkill }],
  ['提丰 S3: the later arrows of a round', { op: diy('chess_char_6_diy1_a', 'char_2012_typhon', 2), pick: tag('typhon:rain'), later: true }],
  ['克莱门莎 S3: the later bombs of a mark', { op: diy('chess_char_6_diy1_a', 'char_4231_clemnt', 2), pick: tag('clemnt:bomb'), later: true }],
  ['流明 S1: the rain', { op: { chessId: 'chess_char_6_14_b', skillIndex: 0 }, pick: (c, hook) => hook === 'heal' && !!c.opts?.hot, later: true }],
];

for (const [name, c] of CASES) {
  test(`${name} ends when its source is knocked out or withdrawn`, () => {
    const all = landings(c);
    assert.ok(all.length, 'it lands while she stands');
    // just before the first landing; or, of several from one cast, just after it
    const at = c.later ? all[0] : all[0] - 2;
    assert.ok(all.some((f) => f > at), `something is left to land (${all})`);
    for (const leave of [(h, u) => h.b.kill(u, null), (h, u) => h.b.retreat(u, {})]) {
      assert.deepEqual(landings(c, at, leave).filter((f) => f > at), [], 'nothing lands afterwards');
    }
  });
}

test('an ordinary shot still lands after its shooter is gone', () => {
  const c = { op: { chessId: 'chess_char_5_22_b', skillIndex: 0 }, pick: (x, hook) => hook === 'damaged' && !!x.dmg.isAttack };
  const [first] = landings(c);
  assert.deepEqual(landings(c, first - 1, (h, u) => h.b.kill(u, null)), [first]);
});

test('琴柳 S3: the blow of her flag lands all the same', () => {
  const c = { op: diy('chess_char_6_diy1_a', 'char_479_sleach', 2), pick: tag('sleach:strike') };
  const all = landings(c);
  assert.ok(all.length);
  assert.deepEqual(landings(c, all[0] - 2, (h, u) => h.b.kill(u, null)), all);
});

test('`stopWithSource` of a timer and of a projectile: dropped with the deployment it came from, kept without it', () => {
  const { h, u } = field({ chessId: 'chess_char_5_22_b' });
  const ran = [];
  const fire = (tagName, opts) => {
    h.b.after(0.5, () => ran.push(`${tagName} timer`), { owner: u, ...opts });
    h.b.addProjectile({ from: u, to: { x: u.x + 3, y: u.y }, speed: 6, source: u, onHit: () => ran.push(`${tagName} shot`), ...opts });
  };
  fire('bound', { stopWithSource: true });
  fire('free', {});
  h.b.retreat(u, {});
  assert.ok(h.b.redeploy(u, { free: true }));   // back at once: a new deployment, not the one it came from
  h.run(1);
  assert.deepEqual(ran.sort(), ['free shot', 'free timer']);
});
