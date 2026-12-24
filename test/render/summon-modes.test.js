// test/render/summon-modes.test.js — a summon's model in the modes of the official client (DESIGN §37.549): render/summonModes.js as
// forms of units.js FORMS, the base clips of the ones the names mislead (tools/assets/spine.mjs LOCAL_SPINE_ROLES). The sim side:
// test/kits/summon-forms.test.js.
// Run: node --test test/render/summon-modes.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakePixi } from './fakepixi.js';
import { FORMS } from '../../public/js/render/units.js';
import { SUMMON_MODES } from '../../public/js/render/summonModes.js';
import { fxSpec } from '../../public/js/render/fx/kinds.js';

const assets = JSON.parse(readFileSync(new URL('../../data/assets.json', import.meta.url), 'utf8'));
const model = (id) => assets.tokens[id].spine || assets.tokens[id].spineLocal;
let fake, SpineActor;
before(async () => {
  fake = installFakePixi();
  ({ SpineActor } = await import('../../public/js/render/spine.js'));
});
after(() => fake.restore());
const actor = (id) => { const e = model(id); return new SpineActor({ animations: Object.keys(e.animations).map((name) => ({ name })) }, e); };
const settle = (a) => { a.update(0.01); a.update(6); };
const set = (a, id, form) => { const f = form && FORMS[id][form]; a.setForm(f ? f.roles : null, f ? f.change : null); };

test('every clip of the table is one of the summon\'s own; an attack clip has a strike frame', () => {
  for (const [id, modes] of Object.entries(SUMMON_MODES)) {
    const e = model(id);
    assert.ok(e, id);
    for (const [form, row] of Object.entries(modes)) {
      for (const [k, clip] of Object.entries(row)) assert.ok(clip in e.animations, `${id} ${form} ${k} ${clip}`);
      if (row.attack) assert.ok(e.hits?.[row.attack]?.length, `${id} ${form}: ${row.attack} strikes`);
      assert.deepEqual(Object.keys(FORMS[id][form].roles).sort(), [...new Set(Object.keys(row).filter((k) => !['change', 'leave'].includes(k)).flatMap((k) => (k === 'attack' ? ['attack', 'attackDown'] : [k])))].sort());
    }
  }
});

test('悲叹的仆役: the ordinary one has the small body, the special form the big one', () => {
  const id = 'token_10043_necras_skeltn', a = actor(id);
  assert.deepEqual([a.roles.idle, a.roles.deploy, a.roles.attack.loop, a.roles.die, a.roles.stun.loop], ['Idle_2', 'Start_2', 'Attack_2', 'Die_2', 'Stun_2']);
  set(a, id, 'Dragon');   // known before it lands (UnitInfo `form`)
  a.deploy();
  assert.equal(a.current, 'Start');
  settle(a);
  assert.equal(a.current, 'Idle');
  a.attack(2);
  assert.equal(a.current, 'Attack');
  a.setSkill(true);   // 怨火缠身
  assert.equal(a.current, 'Skill_Begin');
});

test('“弦惊” grows into its 高级形态 through Start_02 and falls with Die_02; 桑特拉 takes its stance and leaves it', () => {
  const soul = 'token_10020_ling_soul3', s = actor(soul);
  set(s, soul, 'Evolution');
  assert.equal(s.current, 'Start_02');
  settle(s);
  assert.equal(s.current, 'Idle_02');
  s.attack(2);
  assert.equal(s.current, 'Attack_02');
  s.die();
  assert.equal(s.current, 'Die_02');
  const taken = actor(soul);
  set(taken, soul, 'Absorbed');
  assert.equal(taken.current, 'Idle', 'nothing shows before it goes');
  taken.die();
  assert.equal(taken.current, 'Die_Skill');
  const tower = 'token_10053_radian_tower3', t = actor(tower);
  set(t, tower, 'S3');
  assert.equal(t.current, 'Skill_Begin');
  settle(t);
  assert.equal(t.current, 'Skill_Idle');
  t.attack(2);
  assert.equal(t.current, 'Skill_Loop');
  settle(t);
  t.setForm(null, FORMS[tower].S3.leave);
  assert.equal(t.current, 'Skill_End');
  settle(t);
  assert.equal(t.current, 'Idle');
});

test('Mon3tr and the 镜中虚影 change their blow alone; a change of clips draws no puff', () => {
  for (const [id, form, clip] of [['token_10002_kalts_mon3tr', 'S2', 'Skill'], ['token_10002_kalts_mon3tr', 'S3', 'Skill_2'], ['token_10007_phatom_twin', 'S2', 'Attack_2']]) {
    const a = actor(id), idle = a.roles.idle;
    set(a, id, form);
    a.attack(1.5);
    assert.deepEqual([a.current, a.roles.idle], [clip, idle], id);
  }
  assert.equal(fxSpec('phase', { kind: 'mode' }).a, 'none');
  assert.deepEqual([model('token_10018_robrta_mach').anims.die, model('token_10019_nearl2_sword').anims.die], ['End', 'End']);
});
