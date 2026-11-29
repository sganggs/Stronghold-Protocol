// test/render/vfx-catapult.test.js — 自制投石机's official attack (round 92, DESIGN §37.391): the sim sends its volley as
// a 'lob' (content/enemies/special.js); the wiring picks the Normal shot of its trigger group (the 入戏 Special one never
// fires in this mode: NEVER_TRIGGERED), so the reticle is lockon_1 and the stone arcs; its talent blackboard
// (`Attack.attack@times` 3, `Attack.attack@hit_interval` 0.3) draws two more stones 0.3 s apart over the index's one
// extra shot with no delay (FxWiring._bbShot).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { FxWiring, pickAttacks } from '../../public/js/render/vfx/wiring.js';

const BB = { 'Attack.attack@times': 3, 'Attack.attack@projectile_range': 0.5, 'Attack.attack@offset_bound': 3, 'Attack.attack@hit_interval': 0.3 };

/** The catapult's ability as index.json records it: a trigger group, the 入戏 Special shot first, then Normal. */
function catapultAttack(group = 'Attack') {
  const shot = (name, pk, lockon, anim) => ({
    class: 'MultiRangedAttack', animKey: anim, attackType: 1, damageType: 1, projectileKey: pk, extraProjectileKeys: [], mount: 'MUZZLE',
    additionalTimes: 1, triggerDelta: 0, node: `Modes/Default/Body/${group}/${name}`,
    cast: [{ directionType: 0, effects: ['mn_start'], oneshot: 1, startEvent: 2, endEvent: 3 }],
    castTarget: [{ directionType: 0, effects: [lockon], oneshot: 0, startEvent: 2, endEvent: 3 }],
  });
  return {
    class: 'AbilitySelectableGroup', node: `Modes/Default/Body/${group}`, select: { method: 'trigger' },
    abilities: [shot('Special', 'projectile_enemy_mnctpt_offset', 'mn_lockon_2', 'Attack_2'), shot('Normal', 'projectile_enemy_mnctpt', 'mn_lockon_1', 'Attack')],
  };
}

function makeIndex() {
  const b = (k) => ({ class: 'SimpleProjectile', node: 'p', fields: { _mainEffect: k } });
  return {
    version: 3,
    units: {
      enemy_10162_mnctpt: { kind: 'enemy', modes: [{ name: 'Default', attack: catapultAttack(), combat: catapultAttack('Combat') }], skills: {} },
      enemy_t: { kind: 'enemy', modes: [{ name: 'Default', attack: null }], skills: {} },
    },
    skills: {},
    projectiles: {
      projectile_enemy_mnctpt: { main: 'mn_trail', onHit: ['mn_hit'], effects: ['mn_trail', 'mn_hit'], movement: { class: 'ParacurveMovement', speed: 8, raiseHeight: 0.3 }, behaviours: [b('mn_trail')] },
      projectile_enemy_mnctpt_offset: { main: 'mn_trail', onHit: ['mn_hit'], effects: ['mn_trail', 'mn_hit'], movement: null, behaviours: [b('mn_trail')] },
    },
    skins: {},
    generic: { hit: {}, die: {}, birth: {}, status: {} },
    prefabs: {},
  };
}

const DEFS = { mn_start: { spawn: 3 }, mn_lockon_1: { spawn: 2 }, mn_lockon_2: { spawn: 2 }, mn_trail: { spawn: 0 }, mn_hit: { spawn: 2 } };

function fakeOfx(index) {
  const spawned = [];
  const ofx = {
    active: true, time: 0, timers: [], ctx: { cam: () => ({ tilt: 30 }) },
    lib: { has: (k) => k in DEFS, def: (k) => (k in DEFS ? { isLoop: false, rotateType: 0, rotY: -1, n: 0, line: [], ...DEFS[k] } : null), index: async () => index, preload: async (keys) => keys.length, defs: new Map() },
    spawn(key, place, opts) {
      const fx = { key, anchor: place.pos.slice(), time: 0, stopped: null, stop(o = {}) { this.stopped = o; }, linkLines() { return this; } };
      const h = { key, place, opts, fx, at: this.time, alive: true, stop(o) { fx.stop(o); } };
      spawned.push(h);
      return h;
    },
  };
  return { ofx, spawned };
}

/** Run every timer the wiring queued, in time order, the effects clock following. */
function drain(ofx) {
  for (let guard = 0; ofx.timers.length && guard < 100; guard++) {
    ofx.timers.sort((a, b) => a.at - b.at);
    const t = ofx.timers.shift();
    ofx.time = Math.max(ofx.time, t.at);
    t.fn();
  }
}

const stonesAt = (spawned) => spawned.filter((h) => h.key === 'mn_trail').map((h) => Math.round(h.at * 100) / 100);

async function setup(record) {
  const f = fakeOfx(makeIndex());
  const w = new FxWiring(f.ofx, { speed: () => 8, record });
  await w.ready();
  const view = (id, key, x, y) => ({ id, x, y, z: 0, visFacing: 1, isEnemy: /^enemy_/.test(key), alive: true, flags: 0, dir: 'LEFT',
    info: { id, spine: key, defId: key, side: /^enemy_/.test(key) ? 'enemy' : 'ally', kind: 'enemy' } });
  return { ...f, w, view };
}

const ally = (id, x, y) => ({ id, x, y, z: 0, visFacing: 1, isEnemy: false, alive: true, flags: 0, dir: 'RIGHT', info: { id, spine: 'char_x', defId: 'char_x', side: 'ally', kind: 'op' } });

describe('自制投石机 official attack (wiring.js)', () => {
  test('a shot picks the Normal ability of the trigger group, not the 入戏 Special one', () => {
    const list = pickAttacks(catapultAttack(), { ranged: true }, 0);
    assert.deepEqual(list.map((x) => x.projectileKey).filter(Boolean), ['projectile_enemy_mnctpt'], 'the group, then its Normal shot');
  });

  test('the lob plays lockon_1 on the target and flies the arcing stone, then two more 0.3 s apart', async () => {
    const { w, spawned, view, ofx } = await setup((info) => (info.defId === 'enemy_10162_mnctpt' ? { talents: { bb: BB } } : null));
    const src = view(1, 'enemy_10162_mnctpt', 8, 11);
    const tgt = ally(2, 4, 11);
    assert.equal(w.attack(src, tgt, 'lob', 0), true);
    const keys = spawned.map((h) => h.key);
    assert.ok(keys.includes('mn_lockon_1'), 'the Normal reticle');
    assert.ok(!keys.includes('mn_lockon_2'), 'never the 入戏 reticle');
    assert.deepEqual(stonesAt(spawned), [0], 'one stone at the strike');
    drain(ofx);
    assert.deepEqual(stonesAt(spawned), [0, 0.3, 0.6], 'two more stones on the blackboard interval');
  });

  test('without the blackboard the index\'s own follow-up stands (one extra shot, no delay)', async () => {
    const { w, spawned, view, ofx } = await setup(() => null);
    w.attack(view(1, 'enemy_10162_mnctpt', 8, 11), ally(2, 4, 11), 'lob', 0);
    drain(ofx);
    assert.deepEqual(stonesAt(spawned), [0, 0], 'two stones together');
  });

  test('the blackboard only counts for enemies and needs both keys', async () => {
    const { w } = await setup((info) => ({ talents: { bb: { 'Attack.attack@times': 3 } } }));
    const shot = { mount: null, mountGroup: null, times: 1, delta: 0, additional: [] };
    const group = { node: 'Modes/Default/Body/Attack' };
    assert.equal(w._bbShot({ isEnemy: true, info: { defId: 'e' } }, group, shot), shot, 'times without hit_interval');
    const { w: w2 } = await setup(() => ({ talents: { bb: BB } }));
    assert.equal(w2._bbShot({ isEnemy: false, info: { defId: 'c' } }, group, shot), shot, 'not an operator');
    assert.equal(w2._bbShot({ isEnemy: true, info: { defId: 'e' } }, { node: 'Modes/Default/Body/Boom' }, shot), shot, 'another ability\'s keys');
    assert.deepEqual(w2._bbShot({ isEnemy: true, info: { defId: 'e' } }, group, shot), { ...shot, times: 2, delta: 0.3 });
  });
});
