// test/render/vfx-bdhkgt-s2.test.js — 截云 S2 掷旧尘. The skill graph plays the cast row and files
// the debuff on targets. The wheel is projectile_chr_bdhkgt_s2, and ProjectileToTileAbility is not
// an attack, so nothing flew it. FX_BINDINGS.skchr_bdhkgt_2 throws that projectile on the kit's
// 'zone' (skill bdhkgt:wheel) and holds bdhkgt_skill_02_loop_01 at the tile for the fx's dur.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FxWiring } from '../../public/js/render/vfx/wiring.js';
import { FX_BINDINGS, bindingKeys, skillPlan, targetsOf } from '../../public/js/render/vfx/skills.js';
import { auditSkill } from '../../tools/vfx-missing-fx.mjs';

const START = 'bdhkgt_skill_02_start_01';
const DEBUFF = 'bdhkgt_skill_02_dubuff_01';
const TRAIL = 'bdhkgt_skill_02_trail_01';
const WHEEL = 'bdhkgt_skill_02_loop_01';
const HIT = 'bdhkgt_skill_02_hit_01';
const PROJ = 'projectile_chr_bdhkgt_s2';
const ALL = [START, DEBUFF, TRAIL, WHEEL, HIT];
const LOOPING = new Set([DEBUFF, TRAIL, WHEEL]);
// Her tile (4, 9) to the wheel tile (6, 9) is 2. AdvancedMovement speed is 11, so the flight is 2/11 s.
const FLIGHT = 2 / 11;

function skillNode(extra = {}) {
  return {
    rootClass: 'CastSkill', rootAbility: extra.rootAbility || 'ActiveBuffAbility', effects: extra.effects || [],
    projectiles: extra.projectiles || [], mode: extra.mode ?? null, abilities: extra.abilities || [],
    unclassified: [], roles: {}, uses: extra.uses || [],
  };
}

function makeIndex(installed = ALL) {
  const prefabs = Object.fromEntries(installed.map((k) => [k, { file: `prefabs/${k}.json`, looping: LOOPING.has(k), spawn: k === WHEEL ? 5 : 1 }]));
  const s2 = skillNode({
    rootAbility: 'ProjectileToTileAbility',
    effects: [DEBUFF, START],
    projectiles: [PROJ],
    mode: 2,
    abilities: [{ node: 'skchr_bdhkgt_2', class: 'ProjectileToTileAbility', projectileKey: PROJ, mount: 'MUZZLE' }],
    uses: [
      { role: 'loop', keys: [DEBUFF], from: 'ProjectileToTileAbility._activeBuffs', node: 'skchr_bdhkgt_2', on: 'targets', buff: 'bdhkgt_s_2' },
      {
        role: 'loop', keys: [START], from: 'UberEffectEmitter._castEffects', node: 'skchr_bdhkgt_2',
        ability: 'ProjectileToTileAbility', startEvent: 'ON_CAST_START', endEvent: 'ON_CAST_END', oneshot: false, list: 'cast',
        projectileKey: PROJ,
      },
    ],
  });
  const unit = (skills) => ({ kind: 'char', talents: {}, startEffect: null, deadEffect: null, skills, modes: [{ name: 'Default', attack: null, combat: null }, { name: 'S1', attack: null, combat: null }, { name: 'S2', attack: { class: 'EmptyActiveAbility', node: 'Modes/S2/Body/Attack' } }] });
  return {
    units: { char_4078_bdhkgt: unit({ skchr_bdhkgt_1: skillNode(), skchr_bdhkgt_2: s2 }) },
    projectiles: {
      [PROJ]: {
        main: TRAIL, onReached: [WHEEL], onHit: [HIT],
        movement: { class: 'AdvancedMovement', speed: 11 },
        effects: [HIT, WHEEL, TRAIL], lifeTime: 10,
      },
    },
    skills: { skchr_bdhkgt_1: skillNode(), skchr_bdhkgt_2: s2 },
    skins: {}, generic: { hit: {}, die: {}, birth: {}, status: { slow: 'buff_slowdown' }, keys: [] }, prefabs,
  };
}

const RECS = {
  char_4078_bdhkgt: {
    skillId: 'skchr_bdhkgt_2', index: 1, duration: 15, durationType: 'NONE',
    bb: { atk_scale: 1, move_speed: -0.5, projectile_delay_time: 15, projectile_range: 1.3, interval: 1, slow_down_duration: 1 },
  },
  'char_4078_bdhkgt#1': { skillId: 'skchr_bdhkgt_1', index: 0, duration: 10, bb: {} },
};

async function setup({ installed = ALL, active = true } = {}) {
  const index = makeIndex(installed);
  const handles = [];
  const ofx = {
    active, time: 0, lite: false, tier: active ? 'full' : 'off', timers: [],
    lib: {
      has: (k) => !!index.prefabs[k],
      def: (k) => (index.prefabs[k] ? { isLoop: index.prefabs[k].looping, spawn: index.prefabs[k].spawn } : null),
      index: async () => index, preload: async (keys) => keys.length, defs: new Map(),
    },
    spawn(key, place, opts) {
      if (!this.active) return null;
      const h = {
        key, place, opts, time: 0, anchor: place.pos ? place.pos.slice() : [0, 0, 0], yaw: 0, stopped: null,
        get alive() { return !this.stopped; }, stop(o = {}) { this.stopped = o; }, kill() { this.stopped = { killed: true }; },
      };
      handles.push(h);
      return h;
    },
  };
  const views = new Map();
  let seq = 1;
  const w = new FxWiring(ofx, {
    speed: () => 10,
    record: (info) => ({ charId: info.defId, skill: RECS[info.fxRec] || RECS[info.defId] }),
    view: (id) => views.get(id) || null,
  });
  await w.ready();
  const view = (defId, x, y, extra = {}) => {
    const id = seq++;
    const { info: infoExtra, ...rest } = extra;
    const v = {
      id, x, y, z: 0, visFacing: 1, isEnemy: false, alive: true, flags: 0, sp: 0, spMax: 30, dir: 'RIGHT',
      ...rest,
      info: { id, spine: defId, defId, side: 'ally', kind: 'op', skillIndex: 1, ...infoExtra },
    };
    views.set(id, v);
    return v;
  };
  const frame = (dt = 1 / 30) => {
    w.sync(views.values()); w.tick(); ofx.time += dt;
    for (const h of handles) if (!h.stopped && typeof h.opts?.track === 'function') { h.time += dt; h.opts.track(h); }
  };
  await w.begin([]);
  frame();
  return { w, ofx, view, frame, handles, index, keys: () => handles.map((h) => h.key) };
}

describe('截云 S2 bindings', () => {
  test('the zone flies the wheel projectile and does not rebind the cast or the debuff', () => {
    const b = FX_BINDINGS.skchr_bdhkgt_2.zone;
    assert.equal(b.fly, true);
    assert.equal(b.flight, undefined);
    assert.equal(b.tag, 'bdhkgt:wheel');
    assert.equal(b.projectile, PROJ);
    assert.equal(b.hold, 'fx');
    assert.equal(b.holdS, 15);
    assert.equal(b.at, 'point');
    assert.equal(b.during, true);
    assert.deepEqual([...b.arrive], [WHEEL]);
    assert.deepEqual([...b.cover], ['zone']);
    const named = JSON.stringify(b);
    assert.equal(named.includes(START), false);
    assert.equal(named.includes(DEBUFF), false);
    assert.equal(FX_BINDINGS.skchr_bdhkgt_1, undefined);
    assert.equal(FX_BINDINGS.skchr_clemnt_2.anchor.flight, true);
  });

  test('the trail flies at the throw and the wheel holds the tile from the landing for the fx duration', async () => {
    const { w, ofx, view, frame, handles, keys } = await setup();
    const her = view('char_4078_bdhkgt', 4, 9);
    w.skill(her, true);
    assert.equal(keys().filter((k) => k === START).length, 1, 'the cast row already played');
    assert.equal(keys().includes(DEBUFF), false, 'the debuff is not a cast row');
    const t0 = ofx.time;
    const before = ofx.timers.length;
    assert.equal(w.simFx('zone', 6, 9, { id: her.id, radius: 1.3, dur: 15, skill: 'bdhkgt:wheel' }), true);
    assert.equal(keys().filter((k) => k === TRAIL).length, 1);
    assert.equal(keys().includes(WHEEL), false, 'the wheel waits for the landing');
    assert.equal(keys().includes(HIT), false);
    assert.equal(keys().filter((k) => k === START).length, 1);
    assert.equal(keys().includes(DEBUFF), false);
    for (let i = 0; i < 5; i++) frame();
    assert.ok(ofx.time - t0 < FLIGHT);
    assert.equal(keys().includes(WHEEL), false, 'still in the air at 5/30 s');
    frame();
    assert.ok(ofx.time - t0 >= FLIGHT);
    assert.equal(keys().filter((k) => k === WHEEL).length, 1);
    assert.equal(keys().filter((k) => k === HIT).length, 1);
    assert.equal(keys().filter((k) => k === TRAIL).length, 1);
    const wheel = handles.find((h) => h.key === WHEEL);
    assert.ok(wheel && wheel.opts.loop === true, 'the wheel loops');
    assert.equal(wheel.opts.owner.x, 6);
    assert.equal(wheel.opts.owner.y, 9);
    const added = ofx.timers.slice(before);
    assert.equal(added.length, 1);
    assert.ok(Math.abs(added[0].at - (t0 + 15)) < 1e-9, 'the wheel stops at throw + dur, not landing + dur');
    assert.equal(w.simFx('zone', 6, 9, { id: her.id, radius: 1.3, dur: 15, skill: 'bdhkgt:wheel' }), true, 'the tile is already covered');
    assert.equal(keys().filter((k) => k === TRAIL).length, 1, 'a second zone there does not fly again');
    assert.equal(keys().filter((k) => k === WHEEL).length, 1);
    frame();
    assert.equal(keys().filter((k) => k === WHEEL).length, 1, 'the landing does not play the wheel again');
    assert.equal(w.simFx('zone', 9, 9, { id: her.id, radius: 1.3, dur: 10, skill: 'bdhkgt:wheel' }), true);
    assert.equal(keys().filter((k) => k === TRAIL).length, 2);
    ofx.time = t0 + 15;
    w.tick();
    assert.ok(wheel.stopped, 'the first wheel stops with the fx duration');
  });

  test('a window that ends before the projectile lands plays the hit and no wheel', async () => {
    const { w, view, frame, keys } = await setup();
    const her = view('char_4078_bdhkgt', 4, 9);
    w.skill(her, true);
    assert.equal(w.simFx('zone', 6, 9, { id: her.id, radius: 1.3, dur: 0.1, skill: 'bdhkgt:wheel' }), true);
    assert.ok(keys().includes(TRAIL));
    for (let i = 0; i < 6; i++) frame();
    assert.equal(keys().includes(WHEEL), false);
    assert.equal(keys().filter((k) => k === HIT).length, 1);
  });

  test('an untagged zone, another skill, a missing wheel, and 官方特效 off stay procedural', async () => {
    const { w, view, keys } = await setup();
    const her = view('char_4078_bdhkgt', 4, 9);
    assert.equal(w.simFx('zone', 6, 9, { id: her.id, dur: 15, skill: 'bdhkgt:wheel' }), false, 'the skill is not on');
    w.skill(her, true);
    assert.equal(w.simFx('zone', 6, 9, { id: her.id, radius: 1.3, dur: 15 }), false, 'an untagged zone is not the wheel');
    const s1 = view('char_4078_bdhkgt', 4, 8, { info: { skillIndex: 0, fxRec: 'char_4078_bdhkgt#1' } });
    w.skill(s1, true);
    assert.equal(w.simFx('zone', 6, 8, { id: s1.id, dur: 15, skill: 'bdhkgt:wheel' }), false);
    const bare = await setup({ installed: ALL.filter((k) => k !== WHEEL) });
    const b = bare.view('char_4078_bdhkgt', 4, 9);
    bare.w.skill(b, true);
    assert.equal(bare.w.simFx('zone', 6, 9, { id: b.id, dur: 15, skill: 'bdhkgt:wheel' }), false);
    assert.equal(bare.keys().includes(TRAIL), false, 'no wheel prefab, so the throw is not claimed');
    const trailOff = await setup({ installed: ALL.filter((k) => k !== TRAIL) });
    const t = trailOff.view('char_4078_bdhkgt', 4, 9);
    trailOff.w.skill(t, true);
    const t0 = trailOff.ofx.time;
    assert.equal(trailOff.w.simFx('zone', 6, 9, { id: t.id, dur: 15, skill: 'bdhkgt:wheel' }), true, 'the wheel prefab still claims the zone');
    assert.equal(trailOff.keys().includes(TRAIL), false);
    assert.equal(trailOff.keys().includes(WHEEL), false, 'without a trail the landing still waits out the flight');
    trailOff.ofx.time = t0 + FLIGHT;
    trailOff.w.tick();
    assert.equal(trailOff.keys().filter((k) => k === WHEEL).length, 1, 'the wheel holds once the flight time is up');
    const off = await setup({ active: false });
    const quiet = off.view('char_4078_bdhkgt', 4, 9);
    off.w.skill(quiet, true);
    assert.equal(off.w.simFx('zone', 6, 9, { id: quiet.id, dur: 15, skill: 'bdhkgt:wheel' }), false);
    assert.equal(off.keys().length, 0);
    assert.equal(keys().includes(WHEEL), false);
  });
});

const INDEX = 'public/assets/local/fx/index.json';
describe('截云 S2 against the extracted index', { skip: !fs.existsSync(INDEX) && 'no public/assets/local/fx/index.json' }, () => {
  const idx = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, 'utf8')) : null;
  const rec = {
    skillId: 'skchr_bdhkgt_2', index: 1, name: '掷旧尘', duration: 15, durationType: 'NONE',
    bb: { projectile_delay_time: 15, projectile_range: 1.3, interval: 1, slow_down_duration: 1, atk_scale: 1, move_speed: -0.5 },
  };

  test('the plan keeps the cast and the debuff, and the binding covers the idle projectile', () => {
    const plan = skillPlan(idx, 'char_4078_bdhkgt', 'skchr_bdhkgt_2', { rec });
    assert.equal(plan.attacks.length, 0);
    assert.deepEqual(plan.projectiles, [PROJ]);
    assert.deepEqual(plan.start.map((e) => e.key), [START]);
    assert.deepEqual(plan.loop.map((e) => e.key), []);
    assert.deepEqual(plan.targets.map((e) => e.key), [DEBUFF]);
    assert.deepEqual(targetsOf(idx, plan).none.map((e) => e.key), [DEBUFF]);
    assert.deepEqual(targetsOf(idx, plan).hit, []);
    const placed = new Set([...plan.start, ...plan.loop, ...plan.end, ...plan.range, ...plan.targets].map((e) => e.key));
    assert.equal(placed.has(TRAIL), false);
    assert.equal(placed.has(WHEEL), false);
    assert.equal(placed.has(HIT), false);
    const bound = new Set(bindingKeys(idx, 'skchr_bdhkgt_2'));
    assert.equal(bound.has(TRAIL), true);
    assert.equal(bound.has(WHEEL), true);
    assert.equal(bound.has(START), false);
    assert.equal(bound.has(DEBUFF), false);
    const proj = idx.projectiles[PROJ];
    assert.equal(proj.main, TRAIL);
    assert.deepEqual(proj.onReached, [WHEEL]);
    assert.deepEqual(proj.onHit, [HIT]);
    assert.equal(proj.movement.class, 'AdvancedMovement');
    assert.equal(proj.movement.speed, 11);
    assert.equal(proj.lifeTime, 10);
    const idle = auditSkill(idx, { group: 'ops', id: 'char_4078_bdhkgt', skill: rec }, 'act3autochess@V3_1_1', new Map([['char_4078_bdhkgt', '截云']]), () => 'ok')
      .filter((r) => r.bucket === 'official-unmapped');
    assert.equal(idle.some((r) => r.reason.startsWith('index-lists-projectiles')), false);
    assert.equal(idle.length, 0);
  });
});
