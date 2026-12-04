// test/render/board-trap.test.js — a theme's shop trap on the board (DESIGN §37.456: 可露希尔's TV, render/vfx/boardTrap.js):
// the official Animator as a state machine, where the trap stands, its files from the theme group, the player that drives
// it; the effects player's additions (playClip / hideNode, the library's extra sources) and the three shader families of
// its parts, the two-sided material passes. Synthetic data only: no official file (the theme is a paid cosmetic).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { AnimatorMachine, reached, trapTile, trapSource, BoardTrapFx, TRAP_ROW, TRAP_SOURCE, REST_LONG_EVERY } from '../../public/js/render/vfx/boardTrap.js';
import { compileEffect, Effect } from '../../public/js/render/vfx/effect.js';
import { compileMaterial, familyOf } from '../../public/js/render/vfx/materials.js';
import { FAMILIES } from '../../public/js/render/vfx/glsl.js';
import { FxLibrary } from '../../public/js/render/vfx/library.js';
import { boardToUnity } from '../../public/js/render/vfx/math.js';

const T = (to, conditions = [], hasExitTime = false, exitTime = 0) => ({ to, conditions, hasExitTime, exitTime, duration: 0 });
const C = (param, mode = 'if') => ({ param, mode, threshold: 0 });
/** The shape of trap_2000_acclsr's controller (skin_trap.py machine_of), transitions in the official order. */
const MACHINE = {
  params: [{ name: 'Bool_rest', type: 'bool', default: false }, ...['rest_long', 'rest_cheer', 'rest_click', 'battle_cheer', 'battle_click'].map((name) => ({ name, type: 'trigger', default: false }))],
  defaultState: 'begin',
  states: [
    { name: 'begin', clipName: 'begin', speed: 1, transitions: [T('rest_loop', [C('Bool_rest')], true, 1), T('battle_begin', [C('Bool_rest', 'ifNot')], true, 1)] },
    { name: 'battle_cheer', clipName: 'battle_cheer', speed: 1, transitions: [T('battle_click', [C('battle_click')], false, 1.006), T('battle_loop', [], true, 1)] },
    { name: 'battle_loop', clipName: 'battle_loop', speed: 1, transitions: [T('battle_click', [C('battle_click')], false, 0.88), T('battle_cheer', [C('battle_cheer')], false, 0.941)] },
    { name: 'battle_click', clipName: 'battle_click', speed: 1, transitions: [T('battle_loop', [], true, 1), T('battle_cheer', [C('battle_cheer')], false, 0.999)] },
    { name: 'rest_cheer', clipName: 'rest_cheer', speed: 1, transitions: [T('rest_click', [C('rest_click')], false, 0.992), T('rest_loop', [], true, 1)] },
    { name: 'battle_begin', clipName: 'battle_begin', speed: 1, transitions: [T('battle_loop', [], true, 1)] },
    { name: 'rest_click', clipName: 'rest_click', speed: 1, transitions: [T('rest_loop', [], true, 1), T('rest_cheer', [C('rest_cheer')], false, 0.998)] },
    { name: 'rest_long', clipName: 'rest_long', speed: 1, transitions: [T('rest_loop', [], true, 1), T('rest_cheer', [C('rest_cheer')], false, 0.956), T('rest_click', [C('rest_click')], false, 0.919)] },
    { name: 'rest_loop', clipName: 'rest_loop', speed: 1, transitions: [T('rest_cheer', [C('rest_cheer')], false, 0.91), T('rest_long', [C('rest_long')], true, 1), T('rest_click', [C('rest_click')], false, 0.828)] },
  ],
  anyState: [],
};
const LEN = { begin: 4.5, battle_cheer: 2.93, battle_loop: 1.47, battle_click: 5.4, rest_cheer: 2.93, battle_begin: 1.47, rest_click: 5.4, rest_long: 3.97, rest_loop: 1.47 };
const lengthOf = (n) => LEN[n];
const loops = (n) => n === 'rest_loop' || n === 'battle_loop';
/** Step a machine in 1/30 s frames for `secs`; the states entered, in order. */
function run(m, secs) {
  const seen = [];
  for (let t = 0; t < secs - 1e-9; t += 1 / 30) { const s = m.update(1 / 30, lengthOf, loops); if (s) seen.push(s); }
  return seen;
}

describe('the official Animator as a state machine', () => {
  test('begin leads to rest_loop while Bool_rest, else to battle_begin and battle_loop, at its end', () => {
    const rest = new AnimatorMachine(MACHINE);
    rest.set('Bool_rest', true);
    assert.equal(rest.state, 'begin');
    assert.deepEqual(run(rest, 4.4), []);
    assert.deepEqual(run(rest, 0.2), ['rest_loop']);
    const battle = new AnimatorMachine(MACHINE);
    battle.set('Bool_rest', false);
    assert.deepEqual(run(battle, 6.1), ['battle_begin', 'battle_loop']);
  });

  test('a click trigger cuts in at once (no exit time), is consumed, and the click returns to the loop when it ends', () => {
    const m = new AnimatorMachine(MACHINE);
    m.set('Bool_rest', true);
    run(m, 4.6);
    assert.equal(m.state, 'rest_loop');
    m.trigger('rest_click');
    assert.deepEqual(run(m, 0.05), ['rest_click']);
    assert.equal(m.values.get('rest_click'), false, 'the trigger is consumed');
    assert.deepEqual(run(m, 5.5), ['rest_loop']);
  });

  test('rest_long waits for the end of a rest_loop cycle (exit time 1), then plays and comes back', () => {
    const m = new AnimatorMachine(MACHINE);
    m.set('Bool_rest', true);
    run(m, 4.6);
    run(m, 0.5);            // 0.5 s into a 1.47 s cycle
    m.trigger('rest_long');
    assert.deepEqual(run(m, 0.6), [], 'not before the cycle ends');
    assert.deepEqual(run(m, 0.5), ['rest_long']);
    assert.deepEqual(run(m, 4.1), ['rest_loop']);
  });

  test('play() jumps to a state and counts the entry; unknown states are refused', () => {
    const m = new AnimatorMachine(MACHINE);
    const e = m.entered;
    assert.equal(m.play('battle_begin'), true);
    assert.equal(m.entered, e + 1);
    assert.equal(m.t, 0);
    assert.equal(m.play('nope'), false);
    assert.equal(m.clipOf('rest_loop'), 'rest_loop');
  });

  test('reached(): exit times of looping and one-shot states', () => {
    assert.equal(reached(0.9, 1.01, 1, false), true);
    assert.equal(reached(0.5, 0.9, 1, false), false);
    assert.equal(reached(2.9, 3.05, 1, true), true, 'a loop wraps');
    assert.equal(reached(2.1, 2.5, 1, true), false);
    assert.equal(reached(2.85, 2.95, 0.91, true), true, 'the fraction 0.91 of any cycle');
    assert.equal(reached(2.95, 3.05, 0.91, true), false);
    assert.equal(reached(0, 2, 0.5, true), true, 'a whole cycle in one step');
  });
});

/** A composed 19 × 21 grid: '#' platform, '.' field, a few columns undrawn (outside the visible piece). */
function grid(rows, undrawn = []) {
  return rows.map((line, r) => [...line].map((g, c) => ({ glyph: g, h: g === '#' ? 0.6 : 0, drawn: !undrawn.some(([rr, cc]) => rr === r && cc === c) })));
}

describe('where the trap stands', () => {
  const rows = Array.from({ length: 19 }, () => '#'.repeat(21));
  rows[TRAP_ROW] = '###brbbbrf##fffffff##';
  test('two tiles left of the field on the platform — even when the piece leaves that tile undrawn', () => {
    assert.deepEqual(trapTile(grid(rows)), { row: TRAP_ROW, col: 1 });
    assert.deepEqual(trapTile(grid(rows, [[TRAP_ROW, 0], [TRAP_ROW, 1]])), { row: TRAP_ROW, col: 1 });
  });
  test('the nearer platform tile when only one; none without a field or a platform', () => {
    const r2 = rows.slice();
    r2[TRAP_ROW] = '#.' + '.'.repeat(19);
    assert.deepEqual(trapTile(grid(r2)), { row: TRAP_ROW, col: 0 });
    const r3 = rows.slice();
    r3[TRAP_ROW] = '.'.repeat(21);
    assert.equal(trapTile(grid(r3)), null);
    assert.equal(trapTile(grid(rows.map(() => '#'.repeat(21)))), null);
    assert.equal(trapTile(null), null);
  });
});

const GROUP = 'themes/ac_s_closur';
const entry = (rel) => ({ path: `/assets/local/${GROUP}/${rel}` });
const DOC = {
  format: 'sp-board-trap', version: 1, id: 'trap_x', key: 'trap_x', prefab: 'trap/prefabs/trap_x.json',
  meshes: { 'm-1': 'trap/mesh/m-1.json' }, textures: { 't-1': { file: 'trap/tex/t-1.webp', half: 'trap/tex/half/t-1.webp', w: 4, h: 4 } },
  variants: { left: { node: 1, animator: 2, clips: { begin: 0, rest_loop: 1, battle_begin: 2, battle_loop: 3 } }, right: { node: 3, animator: 4, clips: { begin: 4 } } },
  machine: MACHINE,
};
const ENTRIES = Object.fromEntries(['trap/trap.json', 'trap/prefabs/trap_x.json', 'trap/mesh/m-1.json', 'trap/tex/t-1.webp', 'trap/tex/half/t-1.webp'].map((r) => [r, entry(r)]));

describe('the trap\'s files from the theme group', () => {
  test('trapSource maps the document\'s files to the group\'s URLs', () => {
    const src = trapSource(DOC, GROUP, ENTRIES);
    assert.deepEqual(src.prefabs, { trap_x: `/assets/local/${GROUP}/trap/prefabs/trap_x.json` });
    assert.deepEqual(src.meshes, { 'm-1': `/assets/local/${GROUP}/trap/mesh/m-1.json` });
    assert.equal(src.textures['t-1'].url, `/assets/local/${GROUP}/trap/tex/t-1.webp`);
    assert.equal(src.textures['t-1'].half, `/assets/local/${GROUP}/trap/tex/half/t-1.webp`);
    assert.equal(trapSource(DOC, GROUP, {}), null, 'no prefab entry: no source');
  });

  test('the library serves a source\'s files by key and forgets them with it', () => {
    const lib = new FxLibrary({ list: { groups: {} } });
    assert.equal(lib.available, false);
    lib.addSource(TRAP_SOURCE, trapSource(DOC, GROUP, ENTRIES));
    assert.equal(lib.available, true);
    assert.equal(lib.has('trap_x'), true);
    assert.equal(lib.url('fx/mesh', 'm-1'), `/assets/local/${GROUP}/trap/mesh/m-1.json`);
    assert.deepEqual(lib._texEntry('t-1'), { path: `/assets/local/${GROUP}/trap/tex/t-1.webp`, half: `/assets/local/${GROUP}/trap/tex/half/t-1.webp` });
    assert.equal(lib._srcInfo('t-1').w, 4);
    lib.removeSource(TRAP_SOURCE);
    assert.equal(lib.has('trap_x'), false);
    assert.equal(lib.available, false);
  });
});

describe('the board trap player', () => {
  function fakes() {
    const calls = { spawn: [], play: [], hide: [], killed: 0, updates: 0 };
    const clips = [{ length: 4.5 }, { length: 1.47, loop: true }, { length: 1.47 }, { length: 1.47, loop: true }, { length: 4.5 }];
    const effect = { def: { clips }, playClip: (node, ci) => calls.play.push([node, ci]), hideNode: (n) => calls.hide.push(n) };
    const lib = { sources: new Map(), addSource(id, s) { this.sources.set(id, s); }, removeSource(id) { this.sources.delete(id); } };
    const ofx = {
      lib, active: true, tier: 'full',
      spawn(key, place, opts) { calls.spawn.push({ key, place, opts }); return { effect, kill() { calls.killed++; } }; },
      update() { calls.updates++; }, clear() {},
    };
    const rows = Array.from({ length: 19 }, () => '#'.repeat(21));
    rows[TRAP_ROW] = '###brbbbrf##fffffff##';
    const board = { stageKey: 's', areaKey: 'a', stage: { arena: {}, scenePiece: { group: 'sub_01' } }, board: { grid: grid(rows) } };
    return { calls, ofx, board };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  test('loads the active official theme\'s trap, stands it on its tile, hides the other facing, plays its states by phase', async () => {
    const { calls, ofx, board } = fakes();
    const fetch = async (url) => ({ ok: true, json: async () => (url.endsWith('trap/trap.json') ? DOC : null) });
    const trap = new BoardTrapFx(ofx, { groups: () => ({ [GROUP]: ENTRIES }), themeId: () => 'ac_s_closur', fetch });
    trap.update(board, 'prep', 0.016);
    await flush(); await flush();
    assert.ok(ofx.lib.sources.has(TRAP_SOURCE), 'the files are registered');
    trap.update(board, 'prep', 0.016);
    assert.equal(calls.spawn.length, 1);
    assert.equal(calls.spawn[0].key, 'trap_x');
    assert.deepEqual(calls.spawn[0].place.pos, boardToUnity(1, TRAP_ROW, 0.6));
    assert.equal(calls.spawn[0].opts.loop, true);
    assert.deepEqual(trap.tile(), { row: TRAP_ROW, col: 1 });
    assert.deepEqual(calls.hide, [3], 'the right facing group is hidden');
    assert.deepEqual(calls.play.at(-1), [2, 0], 'begin on the left Animator');
    for (let i = 0; i < 300; i++) trap.update(board, 'prep', 1 / 60);
    assert.deepEqual(calls.play.at(-1), [2, 1], 'then rest_loop (Bool_rest)');
    trap.update(board, 'battle', 1 / 60);
    assert.deepEqual(calls.play.at(-1), [2, 2], 'a battle enters battle_begin');
    for (let i = 0; i < 100; i++) trap.update(board, 'battle', 1 / 60);
    assert.deepEqual(calls.play.at(-1), [2, 3], 'then battle_loop');
    trap.update(board, 'prep', 1 / 60);
    assert.deepEqual(calls.play.at(-1), [2, 1], 'the next preparation re-enters rest_loop');
    assert.ok(calls.updates > 0);
  });

  test('no trap on a boss field, without an official theme, or with the effects off', async () => {
    const { calls, ofx, board } = fakes();
    const fetch = async () => ({ ok: true, json: async () => DOC });
    let theme = 'ac_s_closur';
    const trap = new BoardTrapFx(ofx, { groups: () => ({ [GROUP]: ENTRIES }), themeId: () => theme, fetch });
    trap.update(board, 'prep', 0.016);
    await flush(); await flush();
    trap.update({ ...board, stage: { arena: {}, scenePiece: { group: 'sub_03' } } }, 'prep', 0.016);
    assert.equal(calls.spawn.length, 0, 'boss field');
    ofx.active = false;
    trap.update(board, 'prep', 0.016);
    assert.equal(calls.spawn.length, 0, 'effects off');
    ofx.active = true;
    theme = '';
    trap.update(board, 'prep', 0.016);
    assert.equal(calls.spawn.length, 0, 'the built-in look');
    assert.equal(ofx.lib.sources.size, 0, 'its files are dropped with the theme');
  });

  test('rest_long comes every REST_LONG_EVERY seconds of rest_loop', async () => {
    const { calls, ofx, board } = fakes();
    const doc = { ...DOC, variants: { ...DOC.variants, left: { ...DOC.variants.left, clips: { ...DOC.variants.left.clips, rest_long: 4 } } } };
    const fetch = async () => ({ ok: true, json: async () => doc });
    const trap = new BoardTrapFx(ofx, { groups: () => ({ [GROUP]: ENTRIES }), themeId: () => 'ac_s_closur', fetch });
    trap.update(board, 'prep', 0.016);
    await flush(); await flush();
    for (let t = 0; t < 4.6 + REST_LONG_EVERY + 2; t += 1 / 30) trap.update(board, 'prep', 1 / 30);
    assert.ok(calls.play.some(([, ci]) => ci === 4), 'rest_long played');
  });
});

describe('the effects player\'s additions', () => {
  const node = (id, parent, extra = {}) => ({ id, name: `n${id}`, parent, children: [], active: true, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], ...extra });
  const clip = (name, x, length = 1, loop = false) => ({ name, legacy: false, sampleRate: 30, wrapMode: 0, events: [], length, loop, start: 0,
    curves: [{ node: 1, path: 'n1', type: 'Transform', property: 'localPosition.x', keys: [[0, x, 0, 0], [length, x, 0, 0]] }] });
  function make() {
    const nodes = [node(0, null), node(1, 0, { animator: { controller: 'c', clips: [0, 1], default: 0, enabled: true } }), node(2, 0)];
    nodes[0].children = [1, 2];
    const def = compileEffect({ format: 'fx-prefab', version: 1, key: 'k', nodes, materials: [], clips: [clip('a', 1), clip('b', 5, 2, true)], textures: [], meshes: [], refs: [], stats: {} }, {});
    return new Effect(def, {});
  }

  test('playClip switches an Animator node\'s clip and restarts its time; clipTime reads it', () => {
    const fx = make();
    fx.update(0.5);
    assert.ok(Math.abs(fx.loc[10 * 1] - 1) < 1e-6, 'clip a sets x = 1');
    assert.equal(fx.playClip(1, 1), true);
    fx.update(0.25);
    assert.ok(Math.abs(fx.loc[10 * 1] - 5) < 1e-6, 'clip b sets x = 5');
    assert.ok(Math.abs(fx.clipTime(1) - 0.25) < 1e-6);
    assert.equal(fx.playClip(1, 9), false, 'no such clip');
  });

  test('hideNode hides a node and its subtree for good', () => {
    const fx = make();
    fx.hideNode(2);
    fx.update(0.1);
    assert.equal(fx.hier[2], 0);
    assert.equal(fx.hier[1], 1);
  });
});

describe('the trap parts\' shaders', () => {
  test('the three shaders have their own families (no fallback)', () => {
    assert.deepEqual(familyOf('Torappu/Furni/Height-Dissolve'), { family: 'heightDissolve' });
    assert.deepEqual(familyOf('Torappu/Scene/Trap/Shadow'), { family: 'trapLit' });
    assert.deepEqual(familyOf('Torappu/Furni/AlphaBlend(2Face)'), { family: 'basic' });
    assert.match(FAMILIES.heightDissolve.src({}), /u_DissolveAmount[\s\S]*v_opos\.y/);
    assert.match(FAMILIES.trapLit.src({}), /u_Ambient \+ u_Diffuse/);
  });

  test('a back-face pass then a front-face pass draws both faces in one pass; other materials keep their cull', () => {
    const pass = (cull) => ({ blend: ['SrcAlpha', 'OneMinusSrcAlpha', 'SrcAlpha', 'OneMinusSrcAlpha'], blendOp: 'Add', zTest: 'LessEqual', zWrite: true, cull, colorMask: 15 });
    const m = (passes) => compileMaterial({ name: 'x', shader: 'Torappu/Furni/Height-Dissolve', passes, queue: 'Transparent', floats: {}, colors: {}, textures: {} });
    assert.equal(m([pass('Front'), pass('Back')]).state.cull, 'Off');
    assert.equal(m([pass('Front')]).state.cull, 'Front');
    assert.equal(m([pass('Back'), pass('Front')]).state.cull, 'Back');
  });
});

describe('round 101 review fixes', () => {
  test('the no-loss cheer set as the preparation begins (still "battle" in the player) plays rest_cheer, not a late battle_cheer', async () => {
    const calls = { play: [] };
    const clips = [{ length: 4.5 }, { length: 1.47, loop: true }, { length: 1.47 }, { length: 1.47, loop: true }, { length: 2.93 }, { length: 2.93 }];
    const effect = { def: { clips }, playClip: (node, ci) => calls.play.push(ci), hideNode() {} };
    const lib = { addSource() {}, removeSource() {} };
    const ofx = { lib, active: true, tier: 'full', spawn: () => ({ effect, kill() {} }), update() {}, clear() {} };
    const rows = Array.from({ length: 19 }, () => '#'.repeat(21));
    rows[TRAP_ROW] = '###brbbbrf##fffffff##';
    const board = { stageKey: 's', areaKey: 'a', stage: { arena: {}, scenePiece: { group: 'sub_01' } }, board: { grid: grid(rows) } };
    const doc = { ...DOC, variants: { ...DOC.variants, left: { ...DOC.variants.left, clips: { ...DOC.variants.left.clips, rest_cheer: 4, battle_cheer: 5 } } } };
    const trap = new BoardTrapFx(ofx, { groups: () => ({ [GROUP]: ENTRIES }), themeId: () => 'ac_s_closur', fetch: async () => ({ ok: true, json: async () => doc }) });
    trap.update(board, 'battle', 0.016);
    await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0));
    for (let i = 0; i < 400; i++) trap.update(board, 'battle', 1 / 60);   // begin → battle_begin → battle_loop
    trap.cheer();                                                         // the cue, before the renderer's prep frame
    trap.update(board, 'prep', 1 / 60);
    trap.update(board, 'prep', 1 / 60);
    assert.equal(calls.play.at(-1), 4, 'rest_cheer during this preparation');
    for (let i = 0; i < 400; i++) trap.update(board, 'prep', 1 / 60);
    trap.update(board, 'battle', 1 / 60);
    for (let i = 0; i < 200; i++) trap.update(board, 'battle', 1 / 60);
    assert.ok(!calls.play.slice(-30).includes(5), 'no battle_cheer in the next battle');
  });

  test('a new board restarts the rest_long timer', () => {
    const t = new BoardTrapFx({ lib: { removeSource() {} }, clear() {} }, { groups: () => null, themeId: () => '' });
    t.restT = 11;
    t._kill();
    assert.equal(t.restT, 0);
  });
});
