// test/render/attack-variety.test.js — DESIGN §37.495: an operator whose official prefab names several swing clips plays
// them (render/attackVariety.js): a pool picked at random (山: never the same twice in a row) or in turn (伺夜 S3), the
// blow while it blocks (拉普兰德 Combat), an unblocked clip other than our role (芳汀 Attack_01). The choice is made once
// per swing — a wind-up that is still too early neither re-draws nor advances it, and the hit keeps the wind-up's clip —
// and a Front ⇄ Back swap carries it over. Before, every swing played the role's one clip. Headless fake PIXI.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakePixi } from './fakepixi.js';
import { ATTACK_VARIETY, attackVarietyOf } from '../../public/js/render/attackVariety.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const assets = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));

let fake, SpineActor;
before(async () => {
  fake = installFakePixi();
  ({ SpineActor } = await import('../../public/js/render/spine.js'));
});
after(() => fake.restore());

const dataOf = (entry) => ({ animations: Object.keys(entry.animations).map((name) => ({ name })) });
function actor(charId, { side = 'front', seed = 7, rules = attackVarietyOf(charId) } = {}) {
  const entry = assets.chars[charId].spine[side];
  const a = new SpineActor(dataOf(entry), entry);
  a.setVariety(rules, seed);
  return a;
}
const run = (a, s, dt = 1 / 60) => { for (let t = 0; t < s - 1e-9; t += dt) a.update(dt); };
/** One wound-up swing: the wind-up `lead` s ahead (within the clip's strike frame), then the attack; returns its clip. */
function swing(a, interval = 1.2, lead = 0.02) {
  assert.ok(a.windUp(interval, lead), 'the wind-up starts');
  const wound = a.current;
  run(a, lead);
  a.attack(interval);
  assert.equal(a.current, wound, 'the hit keeps the clip its wind-up chose');
  run(a, interval);
  return wound;
}

test('every rule names clips of the operator\'s own models, keyed by the clip our roles play in that mode (char ids only)', () => {
  for (const [charId, modes] of Object.entries(ATTACK_VARIETY)) {
    assert.match(charId, /^char_\d+_[a-z0-9]+$/, 'a character id, never a chess id');
    const sp = assets.chars[charId]?.spine;
    assert.ok(sp?.front, `${charId} has a model`);
    for (const side of ['front', 'back']) {
      const e = sp[side];
      if (!e) continue;
      for (const [mode, rows] of Object.entries(modes)) {
        assert.match(mode, /^(?:Default|S[123])$/);
        const slot = mode === 'Default' ? null : Number(mode.slice(1)) - 1;
        const loops = [e.anims.attack?.loop, slot != null ? e.anims.skills?.[slot]?.loop : null].filter(Boolean);
        for (const [from, rule] of Object.entries(rows)) {
          assert.ok(loops.includes(from), `${charId} ${side} ${mode}: ${from} is a clip our roles play (${loops.join(' / ')})`);
          const named = [rule.free, rule.blocked].flatMap((p) => (p == null ? [] : typeof p === 'string' ? [p] : p.clips));
          assert.ok(named.length, `${charId} ${mode} ${from} says something`);
          for (const clip of named) assert.ok(clip in e.animations, `${charId} ${side} has ${clip}`);
        }
      }
    }
  }
});

test('山: Attack_A and Attack_B at random, never the same twice in a row (_diffFromLastOneIfNotFirst); before, Attack_A only', () => {
  const a = actor('char_264_f12yin');
  const seen = [];
  for (let i = 0; i < 12; i++) seen.push(swing(a, 0.9));
  assert.deepEqual([...new Set(seen)].sort(), ['Attack_A', 'Attack_B']);
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1], `swing ${i} repeats ${seen[i]}`);
  const plain = actor('char_264_f12yin', { rules: null });
  for (let i = 0; i < 4; i++) assert.equal(swing(plain, 0.9), 'Attack_A', 'no rules: the role clip, as before');
});

test('凛御银灰: three clips at random, repeats allowed; the same seed gives the same sequence (render-only random stream)', () => {
  const seq = (seed) => { const a = actor('char_1045_svash2', { seed }); return Array.from({ length: 24 }, () => swing(a, 1)); };
  const s1 = seq('u17');
  assert.deepEqual([...new Set(s1)].sort(), ['Attack_A', 'Attack_B', 'Attack_C']);
  assert.deepEqual(seq('u17'), s1, 'seeded by the unit id');
});

test('a wind-up that is still too early keeps its planned clip: waiting frames neither re-draw nor advance the pool', () => {
  const a = actor('char_427_vigil');
  a.setSkillIndex(2);
  a.setSkill(true);
  run(a, 0.1);
  // too early: the strike frame (0.033 s into Skill3_Attack_A) is nearer than the lead at any allowed speed-up
  for (let i = 0; i < 5; i++) assert.equal(a.windUp(1, 3), false);
  assert.equal(swing(a, 1), 'Skill3_Attack_A', 'the first of the turn, not the sixth');
  assert.equal(swing(a, 1), 'Skill3_Attack_B');
});

test('伺夜 S3: Skill3_Attack_A, _B, _C in turn, again from A when the skill turns on anew; Default untouched', () => {
  const a = actor('char_427_vigil');
  assert.equal(swing(a, 1), 'Attack', 'Default: one clip');
  a.setSkillIndex(2);
  a.setSkill(true);
  run(a, 0.1);
  assert.deepEqual([swing(a, 1), swing(a, 1), swing(a, 1), swing(a, 1)],
    ['Skill3_Attack_A', 'Skill3_Attack_B', 'Skill3_Attack_C', 'Skill3_Attack_A']);
  a.setSkill(false);
  run(a, 0.2);
  a.setSkill(true);
  run(a, 0.1);
  assert.equal(swing(a, 1), 'Skill3_Attack_A', '[ASSUMED] a new activation starts the turn again');
});

test('拉普兰德: Attack while she blocks nobody, Combat while she blocks (mode _combat); the hit keeps the wind-up\'s clip', () => {
  const a = actor('char_140_whitew');
  let blocking = false;
  a.blockedNow = () => blocking;
  assert.equal(swing(a, 1.4), 'Attack');
  blocking = true;
  assert.equal(swing(a, 1.4), 'Combat');
  // the block ends between the wind-up and the hit: the swing goes on with Combat
  assert.ok(a.windUp(1.4, 0.05));
  assert.equal(a.current, 'Combat');
  blocking = false;
  run(a, 0.05);
  a.attack(1.4);
  assert.equal(a.current, 'Combat');
  run(a, 1.4);
  assert.equal(swing(a, 1.4), 'Attack');
});

test('芳汀 and 号角: our role was the blocked clip — unblocked they play Attack_01 / Attack_B, blocking Combat / Attack_A', () => {
  for (const [charId, free, blockedClip] of [['char_271_spikes', 'Attack_01', 'Combat'], ['char_4039_horn', 'Attack_B', 'Attack_A']]) {
    const a = actor(charId);
    let blocking = false;
    a.blockedNow = () => blocking;
    assert.equal(swing(a, 1.5), free, `${charId} unblocked`);
    blocking = true;
    assert.equal(swing(a, 1.5), blockedClip, `${charId} blocking`);
  }
});

test('an attack seen without a wind-up chooses at once; a Front ⇄ Back swap resumes the swing with its clip and keeps the pools', () => {
  const a = actor('char_4133_logos');   // 逻各斯: Attack_1, Attack_2 in turn
  a.attack(1);
  assert.equal(a.current, 'Attack_1');
  run(a, 1);
  assert.ok(a.windUp(1, 0.05));
  assert.equal(a.current, 'Attack_2');
  const b = actor('char_4133_logos', { side: 'back' });
  b.adoptVariety(a);
  b.attack(1);                           // units.js _resumeAttack on the new model
  assert.equal(b.current, 'Attack_2', 'the swing in flight keeps its clip on the new model');
  run(b, 1);
  b.resumeSwing = null;
  assert.equal(swing(b, 1), 'Attack_1', 'the turn goes on where the previous model left it');
});

test('a pool clip the skeleton lacks leaves the pool; nothing playable keeps the role clip', () => {
  const a = actor('char_264_f12yin', { rules: { Default: { Attack_A: { free: { pick: 'random', clips: ['Attack_A', 'Nope'], noRepeat: true } } } } });
  for (let i = 0; i < 4; i++) assert.equal(swing(a, 0.9), 'Attack_A');
  const b = actor('char_264_f12yin', { rules: { Default: { Attack_A: { free: { pick: 'turn', clips: ['Nope'] } } } } });
  assert.equal(swing(b, 0.9), 'Attack_A');
});

test('the impostor box (GitHub #542) measures the alternative clips too: 号角 Attack_B, 拉普兰德 Combat', async () => {
  const { UnitView } = await import('../../public/js/render/units.js');
  const { varietyClips } = await import('../../public/js/render/attackVariety.js');
  assert.deepEqual([...varietyClips(attackVarietyOf('char_140_whitew'))].sort(), ['Combat']);
  for (const [charId, clip] of [['char_4039_horn', 'Attack_B'], ['char_140_whitew', 'Combat'], ['char_271_spikes', 'Attack_01']]) {
    const a = actor(charId);
    const view = { actor: a, info: { spine: charId, kind: 'op' }, lodIdle: false, _idleClip: () => 'Idle' };
    const names = UnitView.prototype._clipNames.call(view);
    assert.equal(names.get(clip), false, `${charId}: ${clip} sized as a looping attack clip`);
  }
});

test('a Front ⇄ Back swap during 伺夜 S3 keeps the turn: the new model restores the skill without restarting the pool', () => {
  const a = actor('char_427_vigil');
  a.setSkillIndex(2);
  a.setSkill(true);
  run(a, 0.1);
  assert.deepEqual([swing(a, 1), swing(a, 1)], ['Skill3_Attack_A', 'Skill3_Attack_B']);
  const b = actor('char_427_vigil', { side: 'back' });
  b.setSkillIndex(2);
  b.adoptVariety(a);
  b.setSkill(true, { restored: true });   // render/units.js _acquireSpine: the flag was already on
  run(b, 0.1);
  assert.equal(swing(b, 1), 'Skill3_Attack_C', 'the third of the turn, not A again');
  b.setSkill(false);
  run(b, 0.2);
  b.setSkill(true);                       // a real new activation still starts over
  run(b, 0.1);
  assert.equal(swing(b, 1), 'Skill3_Attack_A');
});
