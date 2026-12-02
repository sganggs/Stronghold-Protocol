// test/render/vfx-clemnt-s2.test.js — 克莱门莎 S2 风暴潮. The skill graph only loops
// clemnt_skill_02_buff_01. The cabin bullets and the vortex are projectiles of the mode ability
// EmitProjectile and were not played. FX_BINDINGS.skchr_clemnt_2 flies the facing bullet on the
// kit's 'anchor' and holds clemnt_skill_02_bullet_range_01 on the kit's 'tide'. The mode attack's
// start / hit and the owner's mark stay on their own signals.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FxWiring } from '../../public/js/render/vfx/wiring.js';
import { FX_BINDINGS, bindingKeys, skillPlan } from '../../public/js/render/vfx/skills.js';

const BUFF = 'clemnt_skill_02_buff_01';
const LR = 'clemnt_skill_02_bullet_01';
const UD = 'clemnt_skill_02_bullet_02';
const RANGE = 'clemnt_skill_02_bullet_range_01';
const PROJ_LR = 'projectile_chr_clemnt_s2_lr';
const PROJ_UD = 'projectile_chr_clemnt_s2_ud';
const PROJ_RANGE = 'projectile_chr_clemnt_s2_range';
const ALL = [BUFF, LR, UD, RANGE];
const MODE_KEYS = [
  'clemnt_skill_02_start_01', 'clemnt_skill_02_start_01_up', 'clemnt_skill_02_start_01_down',
  'clemnt_skill_02_hit_01', 'clemnt_skill_02_mark_01',
];

function skillNode(extra = {}) {
  return {
    rootClass: 'CastSkill', rootAbility: 'ActiveBuffAbility', effects: [], projectiles: [],
    mode: extra.mode ?? null, abilities: [], unclassified: [], roles: {}, uses: extra.uses || [],
  };
}

function makeIndex(installed = ALL) {
  const prefabs = Object.fromEntries(installed.map((k) => [k, { file: `prefabs/${k}.json`, looping: true, spawn: k === RANGE ? 7 : 1 }]));
  const s2 = skillNode({
    mode: 1,
    uses: [{ role: 'loop', keys: [BUFF], node: 'skchr_clemnt_2', on: 'owner' }],
  });
  const unit = (skills) => ({ kind: 'char', talents: {}, startEffect: null, deadEffect: null, skills, modes: [{ name: 'Default', attack: null, combat: null }] });
  return {
    units: { char_4231_clemnt: unit({ skchr_clemnt_1: skillNode(), skchr_clemnt_2: s2, skchr_clemnt_3: skillNode({ mode: 3 }) }) },
    projectiles: {
      [PROJ_LR]: { main: LR, onReached: [], onHit: [], movement: { class: 'AdvancedMovement', speed: 2 }, effects: [LR] },
      [PROJ_UD]: { main: UD, onReached: [], onHit: [], movement: { class: 'AdvancedMovement', speed: 2 }, effects: [UD] },
      [PROJ_RANGE]: { main: RANGE, onReached: [], onHit: [], movement: null, effects: [RANGE] },
    },
    skills: { skchr_clemnt_1: skillNode(), skchr_clemnt_2: s2, skchr_clemnt_3: skillNode({ mode: 3 }) },
    skins: {}, generic: { hit: {}, die: {}, birth: {}, status: {}, keys: [] }, prefabs,
  };
}

const RECS = {
  char_4231_clemnt: { skillId: 'skchr_clemnt_2', index: 1, duration: 16, durationType: 'NONE', bb: {} },
  'char_4231_clemnt#1': { skillId: 'skchr_clemnt_1', index: 0, duration: 0, bb: {} },
  'char_4231_clemnt#3': { skillId: 'skchr_clemnt_3', index: 2, duration: 20, durationType: 'AMMO', bb: {} },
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
  };
  await w.begin([]);
  frame();
  return { w, ofx, view, frame, handles, index, keys: () => handles.map((h) => h.key) };
}

describe('克莱门莎 S2 bindings', () => {
  test('the anchor flies a facing bullet and the tide holds the vortex; neither rebinds the skill loop', () => {
    const b = FX_BINDINGS.skchr_clemnt_2;
    assert.equal(b.anchor.flight, true);
    assert.equal(b.anchor.during, true);
    assert.equal(b.anchor.projectile, undefined);
    assert.deepEqual({ ...b.anchor.facing }, {
      LEFT: PROJ_LR, RIGHT: PROJ_LR, UP: PROJ_UD, DOWN: PROJ_UD,
    });
    assert.deepEqual([...b.tide.keys], [RANGE]);
    assert.equal(b.tide.projectile, PROJ_RANGE);
    assert.equal(b.tide.hold, 'fx');
    assert.deepEqual([...b.tide.cover], ['tide']);
    const named = JSON.stringify(b);
    for (const k of [BUFF, ...MODE_KEYS]) assert.equal(named.includes(k), false, k);
    assert.equal(FX_BINDINGS.skchr_clemnt_3.lock.projectile, 'projectile_chr_clemnt_s3');
    assert.equal(FX_BINDINGS.skchr_ulpia_3.anchor.facing, undefined);
    assert.equal(FX_BINDINGS.skchr_ulpia_3.anchor.projectile, 'projectile_chr_ulpia_s3');
  });

  test('LEFT and RIGHT fly bullet_01; UP and DOWN fly bullet_02; a blocked cabin still claims the anchor', async () => {
    const { w, view, keys } = await setup();
    const her = view('char_4231_clemnt', 3, 9);
    w.skill(her, true);
    assert.ok(keys().includes(BUFF), 'the skill loop was already played');
    assert.equal(w.simFx('anchor', 6, 9, { id: her.id, fromX: 3, fromY: 9, dur: 1.5 }), true);
    assert.equal(keys().filter((k) => k === LR).length, 1);
    assert.equal(keys().includes(UD), false);
    assert.equal(keys().includes(RANGE), false);
    her.dir = 'LEFT';
    assert.equal(w.simFx('anchor', 0, 9, { id: her.id, fromX: 3, fromY: 9, dur: 1.5 }), true);
    assert.equal(keys().filter((k) => k === LR).length, 2);
    her.dir = 'UP';
    assert.equal(w.simFx('anchor', 3, 12, { id: her.id, fromX: 3, fromY: 9, dur: 1.5 }), true);
    her.dir = 'down';
    assert.equal(w.simFx('anchor', 3, 6, { id: her.id, fromX: 3, fromY: 9, dur: 1.5 }), true);
    assert.equal(keys().filter((k) => k === UD).length, 2);
    const blocked = view('char_4231_clemnt', 4, 8, { dir: 'RIGHT' });
    w.skill(blocked, true);
    assert.equal(w.simFx('anchor', 4, 8, { id: blocked.id, fromX: 4, fromY: 8, dur: 0 }), true);
    assert.ok(keys().filter((k) => k === LR).length >= 3, 'a zero-length cabin still flies the installed trail');
  });

  test('the tide plays the vortex at the stop for the fx duration and swallows a second tide there', async () => {
    const { w, ofx, view, handles, keys } = await setup();
    const her = view('char_4231_clemnt', 3, 9);
    w.skill(her, true);
    const before = ofx.timers.length;
    assert.equal(w.simFx('tide', 6, 9, { id: her.id, r: 1.5, dur: 14.5 }), true);
    const h = handles.find((x) => x.key === RANGE);
    assert.ok(h && h.opts.loop === true, 'the vortex loops');
    assert.equal(h.opts.owner.x, 6);
    assert.equal(h.opts.owner.y, 9);
    const added = ofx.timers.slice(before);
    assert.equal(added.length, 1);
    assert.ok(Math.abs(added[0].at - (ofx.time + 14.5)) < 1e-9);
    assert.equal(w.simFx('tide', 6, 9, { id: her.id, r: 1.5, dur: 14.5 }), true, 'the same tile is already covered');
    assert.equal(keys().filter((k) => k === RANGE).length, 1);
    assert.equal(w.simFx('tide', 8, 9, { id: her.id, r: 1.5, dur: 10 }), true);
    assert.equal(keys().filter((k) => k === RANGE).length, 2);
    ofx.time += 14.5;
    w.tick();
    assert.ok(h.stopped, 'the first vortex stops with the fx duration');
  });

  test('a passenger teleport, another skill, a missing prefab, and 官方特效 off stay procedural', async () => {
    const { w, view, keys } = await setup();
    const her = view('char_4231_clemnt', 3, 9);
    const foe = view('enemy_dummy', 4, 9, { isEnemy: true, info: { side: 'enemy', kind: 'enemy', skillIndex: 0 } });
    assert.equal(w.simFx('anchor', 6, 9, { id: her.id }), false, 'the skill is not on');
    w.skill(her, true);
    assert.equal(w.simFx('teleport', 4, 9, { id: foe.id, src: her.id, fromX: 3, fromY: 9 }), false);
    her.dir = 'NONE';
    assert.equal(w.simFx('anchor', 6, 9, { id: her.id, dur: 1.5 }), false, 'a dir the map does not name flies nothing');
    her.dir = 'RIGHT';
    const s1 = view('char_4231_clemnt', 3, 8, { info: { skillIndex: 0, fxRec: 'char_4231_clemnt#1' } });
    w.skill(s1, true);
    assert.equal(w.simFx('anchor', 6, 8, { id: s1.id }), false);
    assert.equal(w.simFx('tide', 6, 8, { id: s1.id, dur: 10 }), false);
    const s3 = view('char_4231_clemnt', 3, 7, { info: { skillIndex: 2, fxRec: 'char_4231_clemnt#3' } });
    w.skill(s3, true);
    assert.equal(w.simFx('tide', 6, 7, { id: s3.id, dur: 10 }), false);
    assert.equal(w.simFx('anchor', 6, 7, { id: s3.id }), false);
    const bare = await setup({ installed: ALL.filter((k) => k !== LR && k !== RANGE) });
    const b = bare.view('char_4231_clemnt', 3, 9, { dir: 'RIGHT' });
    bare.w.skill(b, true);
    assert.equal(bare.w.simFx('anchor', 6, 9, { id: b.id, dur: 1.5 }), false);
    b.dir = 'UP';
    assert.equal(bare.w.simFx('anchor', 3, 12, { id: b.id, dur: 1.5 }), true);
    assert.ok(bare.keys().includes(UD));
    assert.equal(bare.w.simFx('tide', 3, 12, { id: b.id, r: 1.5, dur: 14 }), false);
    const off = await setup({ active: false });
    const quiet = off.view('char_4231_clemnt', 3, 9);
    off.w.skill(quiet, true);
    assert.equal(off.w.simFx('anchor', 6, 9, { id: quiet.id, dur: 1.5 }), false);
    assert.equal(off.w.simFx('tide', 6, 9, { id: quiet.id, dur: 14 }), false);
    assert.equal(off.keys().length, 0);
    assert.equal(keys().includes(RANGE), false);
  });
});

const INDEX = 'public/assets/local/fx/index.json';
describe('克莱门莎 S2 against the extracted index', { skip: !fs.existsSync(INDEX) && 'no public/assets/local/fx/index.json' }, () => {
  const idx = fs.existsSync(INDEX) ? JSON.parse(fs.readFileSync(INDEX, 'utf8')) : null;

  test('the skill plan keeps only the buff loop; the binding preloads the cabin and the vortex', () => {
    const plan = skillPlan(idx, 'char_4231_clemnt', 'skchr_clemnt_2', {
      rec: { skillId: 'skchr_clemnt_2', index: 1, duration: 16, durationType: 'NONE' },
    });
    assert.deepEqual(plan.loop.map((e) => e.key), [BUFF]);
    assert.equal(plan.attacks.length, 0);
    assert.deepEqual(plan.projectiles, []);
    const placed = new Set([...plan.start, ...plan.loop, ...plan.end, ...plan.range].map((e) => e.key));
    for (const k of [LR, UD, RANGE, ...MODE_KEYS]) assert.equal(placed.has(k), false, k);
    const bound = new Set(bindingKeys(idx, 'skchr_clemnt_2'));
    assert.equal(bound.has(LR), true);
    assert.equal(bound.has(UD), true);
    assert.equal(bound.has(RANGE), true);
    assert.equal(bound.has(PROJ_RANGE), true);
    const lr = idx.projectiles[PROJ_LR];
    const ud = idx.projectiles[PROJ_UD];
    const range = idx.projectiles[PROJ_RANGE];
    assert.equal(lr.main, LR);
    assert.equal(ud.main, UD);
    assert.equal(range.main, RANGE);
    assert.equal(lr.movement.speed, 2);
    assert.equal(ud.movement.speed, 2);
    assert.equal(range.movement, null);
  });
});
