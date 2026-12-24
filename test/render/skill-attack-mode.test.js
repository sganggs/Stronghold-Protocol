// test/render/skill-attack-mode.test.js — DESIGN §37.543: a skill plays the clips the client's own data names for it
// (the manifest's skill roles with a `kind`, tools/assets/operator-clips.mjs), on the shipped manifest entries:
//   cast    its clip once as it is cast — it carries the blow of a next attack the skill replaces — then ordinary attacks
//   plain   ordinary attacks all along, no clip of its own
//   attack  its own attack clip with its own pose between two of them
//   hold    one pose held for the whole skill
// and an `opening` pose first (泥岩 S3 sleeps for 10 s, then fights), a `closing` clip before the end one (歌蕾蒂娅 S3)
// (§34.31 / §35.20 had read nine of these skills by hand: 瑕光, 德克萨斯, 伺夜, 归溟幽灵鲨, 焰影苇草, 耀骑士临光.)
// Headless fake PIXI (fakepixi.js records a queued clip but never advances to it); no art files.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakePixi, fakeViewCtx } from './fakepixi.js';
import { outfitEntry, spineEntry } from '../../public/js/assets.js';
import { attackVarietyOf } from '../../public/js/render/attackVariety.js';
import { FORMS } from '../../public/js/render/units.js';
import { presetCamera } from '../../public/js/render/projection.js';
import { UF } from '../../shared/constants.js';

const assets = JSON.parse(readFileSync(new URL('../../data/assets.json', import.meta.url), 'utf8'));
let fake, SpineActor;
before(async () => {
  fake = installFakePixi();
  ({ SpineActor } = await import('../../public/js/render/spine.js'));
});
after(() => fake.restore());

const modelOf = (entry) => ({ animations: Object.keys(entry.animations).map((name) => ({ name })) });
function actor(charId, slot, { face = 'front', entry = assets.chars[charId].spine[face] } = {}) {
  const a = new SpineActor(modelOf(entry), entry);
  a.setSkillIndex(slot);
  const { state } = a.spine;
  const add = state.addAnimation;
  state.addAnimation = (i, name, loop) => { a.queued = name; return add(i, name, loop); };   // (the fake never plays it)
  return a;
}
/** Lets the clip that is playing end. */
const settle = (a) => { a.update(0.01); a.update(6); };

const CASTS = [   // skill slot, its clip, the ordinary attack clip after it
  ['char_423_blemsh', 1, 'Skill_2', 'Attack'],
  ['char_102_texas', 1, 'Skill', 'Attack_Loop'],
  ['char_427_vigil', 0, 'Skill1', 'Attack'],
  ['char_427_vigil', 1, 'Skill2', 'Attack'],
  ['char_1023_ghost2', 0, 'Skill_1', 'Attack'],
  ['char_1020_reed2', 1, 'Skill_2', 'Attack'],
  ['char_206_gnosis', 1, 'Skill_2', 'Attack'],
];

test('a stance that belongs to a carried skill is there from the start: the pose, the attacks and their pool, the skill on or not (引星棘刺 S3, 望 S2, 傀影 S2, 安洁莉娜 S2)', () => {
  const t = actor('char_1039_thorn2', 2);
  assert.deepEqual([t.roles.idle, t.roles.attack.loop, t.roles.skill.kind, t.roles.skill.loop], ['Skill_3_Idle', 'Skill_3_Loop', 'cast', 'Skill_3_Loop']);
  assert.ok(t.windUp(1.5, 0.1));
  t.attack(1.5);
  assert.equal(t.current, 'Skill_3_Loop');
  settle(t);
  assert.equal(t.current, 'Skill_3_Idle');
  t.setSkill(true);   // the throw: the same clip, once
  assert.deepEqual([t.mode, t.current], ['skillBegin', 'Skill_3_Loop']);
  t.setSkill(false);
  settle(t);
  assert.equal(t.current, 'Skill_3_Idle');
  assert.deepEqual([actor('char_1039_thorn2', 1).roles.idle, actor('char_1039_thorn2', 1).roles.attack.loop], ['Idle', 'Attack'], 'not with another skill');
  const p = actor('char_250_phatom', 1);   // a passive: never "on"
  assert.deepEqual([p.roles.idle, p.roles.attack.loop, p.roles.skill.kind], ['Idle', 'Attack_2', 'plain']);
  assert.equal(actor('char_250_phatom', 0).roles.attack.loop, 'Attack');
  const g = actor('char_291_aglina', 1);   // she floats between two casts, the skill's own clips stay
  assert.equal(g.roles.idle, 'Idle_Charge');
  g.setSkill(true);
  assert.deepEqual([g.current, g.queued], ['Skill1_Begin', 'Skill1_Loop']);
  g.setSkill(false);
  assert.equal(g.current, 'Skill1_End');
  settle(g);
  assert.equal(g.current, 'Idle_Charge');
  const w = actor('char_2027_wang', 1);
  w.setVariety(attackVarietyOf('char_2027_wang'), 1);
  const swings = [];
  for (let i = 0; i < 3; i++) { assert.ok(w.windUp(1.2, 0.1)); w.attack(1.2); swings.push(w.current); settle(w); assert.equal(w.current, 'Idle_2'); }
  assert.deepEqual(swings, ['Attack_2_A', 'Attack_2_B', 'Attack_2_A']);
});

test('a cast on the ordinary attack\'s clip plays it as it is cast (流星 S2, 华法琳 S2); 重岳 S3 its own clip, and after the 【变身】 the other set', () => {
  for (const [id, slot] of [['char_126_shotst', 1], ['char_171_bldsk', 1]]) {
    const a = actor(id, slot);
    a.setSkill(true);
    assert.deepEqual([a.roles.skill.kind, a.mode, a.current], ['cast', 'skillBegin', 'Attack'], id);
    a.setSkill(false);
    settle(a);
    assert.equal(a.current, 'Idle', id);
  }
  const c = actor('char_2024_chyue', 2);
  c.setVariety(attackVarietyOf('char_2024_chyue'), 1);
  c.setSkill(true);
  assert.equal(c.current, 'Skill_3');
  assert.ok(c.castCarries(10 / 30), 'its strike is the clip\'s own');
  c.setSkill(false);
  settle(c);
  assert.equal(c.current, 'Idle');
  c.setForm(FORMS.char_2024_chyue.changed.roles);
  assert.equal(c.current, 'Skill_3_Idle');
  const swings = [];
  for (let i = 0; i < 2; i++) { assert.ok(c.windUp(0.78, 0.1)); c.attack(0.78); swings.push(c.current); settle(c); }
  assert.deepEqual(swings, ['Skill_3_Loop_A', 'Skill_3_Loop_B']);
  c.setSkill(true);
  assert.equal(c.current, 'Skill_3_Charged');
  c.setSkill(false);
  settle(c);
  c.setForm(null);   // a new deployment
  assert.equal(c.current, 'Idle');
});

test('a cast timed by the attack interval plays at the speed the sim tells: its clip, its strike frame and the window it holds the model for (§37.548)', () => {
  // 菲亚梅塔 S2: begin + clip, 51 frames stretched over an interval of 84, the strike on frame 32 → 52
  const entry = assets.chars.char_300_phenxi.spine.front, whole = entry.animations.Skill_Begin + entry.animations.Skill_Loop;
  const strike = entry.animations.Skill_Begin + entry.hits.Skill_Loop[0];
  for (const speed of [51 / 84, 1, 2]) {
    const a = actor('char_300_phenxi', 1);
    a.setSkill(true, { speed });
    assert.deepEqual([a.current, a.spine.state.tracks[0].timeScale], ['Skill_Begin', speed]);
    assert.ok(Math.abs(a.skillBeginUntil - a.clock - whole / speed - (entry.animations[a.roles.skill.end] ?? 0)) < 1e-9, `${whole / speed} s, then its end clip`);
    // the shell leaves as its strike frame shows: that attack is the cast's own blow, one well after it is not
    assert.ok(a.castCarries(strike / speed), 'the blow');
    assert.equal(a.castCarries(strike / speed + 0.3), null, 'an attack after it');
    a.setSkill(false);
    assert.equal(a.skillEndPending, true, 'the clip plays out');
    settle(a);
    a.setSkill(true);
    assert.equal(a.spine.state.tracks[0].timeScale, 1, 'its own speed again');
  }
  // a stun in the middle: the clip goes on where it would be by now, still at that speed; one that is over does not come back
  const s = actor('char_300_phenxi', 1);
  s.setSkill(true, { speed: 0.5 });
  const T = (sec) => { s.update(sec); };
  T(entry.animations.Skill_Begin / 0.5 + 0.2);
  s.setBase('stun');
  T(0.4);
  s.setBase('idle');
  let tr = s.spine.state.tracks[0];
  assert.deepEqual([s.mode, s.current, tr.timeScale], ['skillBegin', 'Skill_Loop', 0.5]);
  assert.ok(Math.abs(tr.trackTime - 0.6 * 0.5) < 1e-6, `0.6 s into it: ${tr.trackTime}`);
  assert.equal(s.queued, 'Skill_End');
  s.setBase('stun');
  T(10);
  s.setBase('idle');
  assert.deepEqual([s.mode, s.current], ['base', 'Idle']);
  const plain = actor('char_423_blemsh', 2);
  plain.setSkill(true, { speed: 2 });
  assert.equal(plain.castSpeed, 1, 'only a cast has one');
});

test('a cast plays its clip once, on both models; the attacks after it are ordinary ones while the skill lasts', () => {
  for (const [id, slot, clip, strike] of CASTS) {
    for (const face of ['front', 'back']) {
      if (!assets.chars[id].spine[face].animations[clip]) continue;   // (德克萨斯's Back lacks it: the view turns her round)
      const a = actor(id, slot, { face });
      assert.equal(a.roles.skill.kind, 'cast', `${id} S${slot + 1}`);
      a.setSkill(true);
      assert.equal(a.current, clip, id);
      settle(a);
      assert.equal(a.current, 'Idle', id);
      for (let n = 0; n < 3; n++) {
        assert.equal(a.windUp(1.2, 0.1), true, id);
        a.attack(1.2);
        assert.equal(a.current, strike, id);
        assert.equal(a.strikePose().anim.name, strike);
        settle(a);
        assert.equal(a.skillOn, true);
      }
      a.setSkill(false);
      assert.equal(a._attackClip(), a.roles.attack);
    }
  }
});

test('a cast whose flag drops in the same tick still plays out', () => {
  for (const [id, slot, clip] of CASTS) {
    const a = actor(id, slot);
    a.setSkill(true);
    a.setSkill(false);
    assert.equal(a.current, clip, id);
    settle(a);
    assert.equal(a.current, 'Idle', id);
  }
});

test('the blow of a next attack the skill replaces lands in the cast\'s own clip, at its strike frame', () => {
  const a = actor('char_423_blemsh', 1);
  const hit = a.entry.hits.Skill_2[0];
  assert.equal(hit, 0.5, 'the shipped clip strikes');
  a.setSkill(true);
  const cast = a.spine.state.tracks[0];
  assert.equal(a.windUp(1.2, 0.2), false, 'no second swing beside the cast');
  a.update(0.2);
  cast.trackTime = 0.2;   // (the fake does not advance the track)
  a.attack(1.2);
  assert.equal(a.current, 'Skill_2');
  assert.equal(a.spine.state.tracks[0], cast, 'the clip goes on, it does not start over');
  assert.ok(Math.abs(cast.trackTime - hit) < 1e-9, 'a quick attacker: on to its strike frame');
  a.attack(1.2);   // a second target of the same blow
  assert.ok(Math.abs(cast.trackTime - hit) < 1e-9, 'once');
  assert.equal(a.strikePose().anim.name, 'Skill_2');
  assert.equal(a.strikePose().time, hit);
  a.update(0.05);
  assert.equal(a.windUp(1.2, 0.4), true, 'the attack after it is an ordinary swing');
  assert.equal(a.current, 'Attack');
});

test('the sim strikes on the frame after the clip\'s: still the cast\'s blow; its Begin and its later strike frames count', () => {
  const a = actor('char_423_blemsh', 1);
  a.setSkill(true);
  const cast = a.spine.state.tracks[0];
  a.update(17 / 30);
  cast.trackTime = 17 / 30;
  a.attack(1.2);
  assert.equal(a.spine.state.tracks[0], cast);
  assert.equal(cast.trackTime, 17 / 30, 'late, nothing to skip');
  // 菲亚梅塔 S2: Skill_Begin, then the clip that strikes at 0.833 s
  const f = actor('char_300_phenxi', 1);
  const begin = f.dur('Skill_Begin');
  f.setSkill(true);
  assert.equal(f.current, 'Skill_Begin');
  assert.equal(f.windUp(2.8, begin + 0.833), false);
  f.update(0.1);
  f.attack(2.8);
  assert.equal(f.current, 'Skill_Loop', 'struck before its Begin was over: into the clip');
  assert.ok(Math.abs(f.spine.state.tracks[0].trackTime - f.entry.hits.Skill_Loop[0]) < 1e-9);
  // 艾丽妮 S3: six shots from one clip
  const i = actor('char_4009_irene', 2);
  i.setSkill(true);
  const last = i.dur(i.roles.skill.begin) + i.entry.hits[i.roles.skill.loop].at(-1);
  i.update(last - 0.2);
  assert.equal(i.windUp(1.3, 0.2), false, 'its last strike frame');
  i.attack(1.3);
  assert.equal(i.mode, 'skillBegin');
});

test('a plain skill plays no clip of its own', () => {
  for (const [id, slot, strike] of [
    ['char_102_texas', 0, 'Attack_Loop'],
    ['char_1014_nearl2', 1, 'Attack_Loop'],
    ['char_136_hsguma', 0, 'Attack'],
  ]) {
    const a = actor(id, slot);
    assert.equal(a.roles.skill.kind, 'plain', id);
    a.setSkill(true);
    assert.equal(a.current, 'Idle', id);
    a.attack(1.2);
    assert.equal(a.current, strike, id);
    assert.equal(a._attackClip(), a.roles.attack, 'the model\'s attack role with its begin / end');
    a.setSkill(false);
    assert.equal(a.current, strike, 'the skill ends: the swing under way goes on');
    settle(a);
    assert.equal(a.current, a.roles.attack.end ?? 'Idle', id);
  }
});

test('a skill with an attack clip of its own strikes with it and rests in its own pose — the ordinary one when it has none', () => {
  for (const [id, slot, begin, strike, rest] of [
    ['char_1020_reed2', 2, 'Skill_3_Begin', 'Skill_3_Attack', 'Skill_3_Loop'],
    ['char_4207_branch', 1, 'Skill_2_Begin', 'Skill_2_Loop', 'Skill_2_Idle'],
    ['char_1023_ghost2', 2, 'Skill_3_Begin', 'Skill_3_Attack', 'Skill_3_Idle'],
    ['char_1014_nearl2', 2, null, 'Skill_3', 'Skill_3_Idle'],
    ['char_2014_nian', 2, 'Skill_2_Begin', 'Skill_2_Loop', 'Skill_2_Idle'],
    ['char_423_blemsh', 2, null, 'Skill_3', 'Idle'],
    ['char_1026_gvial2', 2, null, 'Skill_3', 'Idle'],
  ]) {
    const a = actor(id, slot);
    assert.equal(a.roles.skill.kind, 'attack', id);
    a.setSkill(true);
    assert.equal(a.current, begin ?? rest, id);
    settle(a);
    a.attack(1.2);
    assert.equal(a.current, strike, id);
    a.update(3);
    assert.equal(a.current, rest, id);
    a.setSkill(false);
    assert.equal(a.current, a.roles.skill.end ?? 'Idle', id);
  }
});

test('a held pose stays through the skill\'s attacks', () => {
  const a = actor('char_128_plosis', 1);
  assert.equal(a.roles.skill.kind, 'hold');
  a.setSkill(true);
  settle(a);
  assert.equal(a._attackClip(), null, 'no attack clip (白面鸮 S2 heals sitting)');
  a.attack(1.2);
  assert.notEqual(a.current, 'Attack');
  assert.equal(a._idleName(), 'Skill_Loop');
  a.setSkill(false);
  assert.equal(a.current, 'Skill_End');
});

test('an opening pose lasts its own time, then the skill\'s attacks have their clips', () => {
  for (const [id, slot, begin, pose, end, strike, rest] of [
    ['char_311_mudrok', 2, 'Skill_2_Begin', 'Skill_2_Sleep', 'Skill_2_Awake', 'Skill_2_Attack', 'Skill_2_Idle'],
    ['char_4229_aphris', 2, 'Skill_3_Charge_Begin', 'Skill_3_Charge_Loop', 'Skill_3_Charge_End', 'Skill_3_Loop', 'Skill_3_Idle'],
    ['char_196_sunbr', 1, 'Skill_2_Begin', 'Skill_2_Loop', 'Skill_2_End', 'Skill', 'Idle'],
  ]) {
    const a = actor(id, slot);
    const { opening } = a.roles.skill;
    assert.equal(a.roles.skill.kind, 'attack', id);
    a.setSkill(true);
    assert.equal(a.current, begin, id);
    assert.equal(a.queued, pose, id);
    a.update(opening.seconds - 0.1);
    assert.equal(a.mode, 'skillBegin', id);
    a.update(0.2);
    assert.equal(a.current, end, id);
    assert.equal(a.queued, rest, id);
    a.attack(1.2);
    assert.equal(a.current, strike, id);
    a.update(4);
    assert.equal(a.current, rest, id);
    // it ends inside the pose: straight to the end clip
    const b = actor(id, slot);
    b.setSkill(true);
    b.update(1);
    b.setSkill(false);
    assert.equal(b.current, b.roles.skill.end ?? 'Idle', id);
    b.update(20);
    assert.equal(b.current, 'Idle', id);
  }
  assert.equal(actor('char_311_mudrok', 2).roles.skill.opening.seconds, 10);
  assert.equal(actor('char_4229_aphris', 2).roles.skill.opening.seconds, 3);
});

test('a stun inside the opening pose: back to the pose while its time lasts, else on to its end clip', () => {
  const at = (stun, wake) => {
    const a = actor('char_4229_aphris', 2);   // 谬因 S3 charges for 3 s
    a.setSkill(true);
    a.update(stun);
    a.setBase('stun');
    a.update(wake - stun);
    a.setBase('idle');
    return a;
  };
  const back = at(1, 2);
  assert.equal(back.current, 'Skill_3_Charge_Loop');
  back.update(0.9);
  assert.equal(back.mode, 'skillBegin');
  back.update(0.2);
  assert.equal(back.current, 'Skill_3_Charge_End', 'its time ran on');
  const late = at(1, 3.5);
  assert.equal(late.current, 'Skill_3_Charge_End');
  assert.equal(late.queued, 'Skill_3_Idle');
  // the skill turns on during the stun
  const b = actor('char_4229_aphris', 2);
  b.setBase('stun');
  b.setSkill(true);
  b.update(1);
  b.setBase('idle');
  assert.equal(b.current, 'Skill_3_Charge_Loop');
  // an attack cut it: a later stun does not bring it back
  const c = actor('char_4229_aphris', 2);
  c.setSkill(true);
  c.update(1);
  c.attack(2);
  c.setBase('stun');
  c.setBase('idle');
  assert.equal(c.current, 'Skill_3_Idle');
});

test('the look-ahead: a cast\'s blow winds nothing up, the effects of a cast start with its clip', () => {
  const a = actor('char_423_blemsh', 1);
  a.setSkill(true);
  a.update(0.1);
  const hit = a.entry.hits.Skill_2[0];
  assert.equal(a.windUp(1.2, hit - 0.1), false);
  const c = a.castCarries(hit - 0.1);
  assert.ok(Math.abs(c.skip - 0.1) < 1e-9 && Math.abs(c.left - (a.dur('Skill_2') - 0.1)) < 1e-9, JSON.stringify(c));
  assert.equal(a.castCarries(hit + 0.5), null, 'a later attack is no blow of it');
  a.update(3);
  assert.equal(a.castCarries(0.1), null);
});

test('a cast\'s end clip follows it at once, the skill still on or not; a clip of its own toward a target below', () => {
  const a = actor('char_010_chen', 0);
  a.setSkill(true);
  a.setSkill(false);   // an instant skill
  assert.equal(a.current, 'Skill');
  assert.equal(a.queued, 'Skill_End');
  a.update(a.dur('Skill') + 0.1);
  assert.equal(a.mode, 'skillBegin', 'its end clip still plays');
  a.update(a.dur('Skill_End'));
  assert.equal(a.current, 'Idle');
  assert.equal(a.mode, 'base');
  // 风笛 S2, 莱伊 S1 (a begin and an end clip too)
  for (const [id, slot, down, clips, belowClips] of [
    ['char_222_bpipe', 1, false, ['Skill', undefined], ['Skill_Down', undefined]],
    ['char_4117_ray', 0, true, ['Skill_1_Begin', 'Skill_1_End'], ['Skill_Down_1_Begin', 'Skill_Down_1_End']],
  ]) {
    for (const below of [false, true]) {
      const b = actor(id, slot);
      b.setDeployedDown(below && down);
      b.downNow = () => below;
      b.setSkill(true);
      const [first, last] = below ? belowClips : clips;
      assert.equal(b.current, first, `${id} below ${below}`);
      assert.equal(b.queued, last, `${id} below ${below}`);
      assert.equal(b.castClip, below ? b.roles.skill.down : b.roles.skill.loop);
    }
  }
});

test('an operator deployed facing down has the skill\'s downward set: its begin, pose, attack and end', () => {
  const a = actor('char_4117_ray', 1);   // 莱伊 S2 (mode S2_Down)
  assert.equal(a.roles.skill.down, undefined, 'facing elsewhere: no downward clip, whatever she shoots at');
  a.setDeployedDown(true);
  let below = true;
  a.downNow = () => below;
  a.setSkill(true);
  assert.equal(a.current, 'Skill_Down_2_Begin');
  settle(a);
  assert.equal(a._idleName(), 'Skill_Down_2_Idle');
  a.attack(2);
  assert.equal(a.current, 'Skill_Down_2_Loop');
  settle(a);
  below = false;
  a.attack(2);
  assert.equal(a.current, 'Skill_2_Loop', 'a target beside her');
  // 煌 S3: a held pose
  const h = actor('char_017_huang', 2);
  h.setDeployedDown(true);
  h.setSkill(true);
  assert.equal(h.current, 'Skill_2_Down_Begin');
  assert.equal(h.queued, 'Skill_2_Loop_Down');
  assert.equal(h._idleName(), 'Skill_2_Loop_Down');
  h.setSkill(false);
  assert.equal(h.current, 'Skill_2_Loop_Down_End');
  h.setDeployedDown(false);
  assert.equal(h.roles.skill.loop, 'Skill_2_Loop');
  // the slot chosen after the direction, too
  const g = actor('char_4229_aphris', 0);
  g.setDeployedDown(true);
  g.setSkillIndex(2);
  assert.equal(g.roles.skill.opening.loop, 'Skill_Down_3_Charge_Loop');
  assert.equal(g.roles.skill.opening.seconds, 3);
});

test('a closing clip plays before the end clip', () => {
  const a = actor('char_474_glady', 2);
  a.setSkill(true);
  assert.equal(a.current, 'Skill_3_Startup');
  settle(a);
  assert.equal(a._idleName(), 'Skill_3_Chant');
  a.setSkill(false);
  assert.equal(a.current, 'Skill_3_Begin');
  assert.equal(a.queued, 'Skill_3_End');
  a.update(a.dur('Skill_3_Begin') + 0.1);
  assert.equal(a.mode, 'skillEnd');
  a.update(a.dur('Skill_3_End'));
  assert.equal(a.current, 'Idle');
});

test('a skill\'s own landing: at each deployment of one that starts with it, inside the others; its own death clip while it is on', () => {
  // 缄默德克萨斯 S2 / S3 start at the deployment
  for (const [slot, clip] of [[0, 'Start'], [1, 'Start_2'], [2, 'Start_3']]) {
    const a = actor('char_1028_texas2', slot);
    a.deploy();
    assert.equal(a.current, clip);
    a.setSkill(true);
    assert.equal(a.current, clip, 'the skill that starts with it does not cut it');
    a.update(2);
    assert.equal(a.current, slot === 0 ? 'Idle' : `Skill_${slot + 1}_Idle`);
  }
  // 贝洛内 S3 lands on another tile and returns; 赤刃明霄陈 S2 comes back once; a deployment outside the skill is an ordinary one
  for (const [id, slot, clips] of [['char_4037_demetr', 2, ['Skill_3_ReStart_End', 'Skill_3_Back', 'Start']], ['char_1050_chen3', 1, ['Start_2', 'Start']], ['char_4145_ulpia', 2, ['Start', 'Skill_3_Back']]]) {
    const a = actor(id, slot);
    a.deploy();
    assert.equal(a.current, 'Start', id);
    for (let n = 0; n < 2; n++) {   // (counted again each time the skill runs)
      a.setSkill(true);
      for (const clip of clips) { a.deploy(); assert.equal(a.current, clip, `${id} ${clip}`); }
      a.setSkill(false);
    }
  }
  // 耀骑士临光 S2: her death clip while it is on, also when it ends with her
  const m = actor('char_1014_nearl2', 1);
  assert.equal(m.dieClip(), 'Die');
  m.setSkill(true);
  assert.equal(m.dieClip(), 'Skill_2_Die');
  m.setSkill(false);
  assert.equal(m.dieClip(), 'Skill_2_Die');
  m.update(0.2);
  assert.equal(m.dieClip(), 'Die');
});

test('an outfit plays its operator\'s clips where its skeleton has them, else its own by name; the entry is one object', () => {
  const own = assets.chars.char_423_blemsh.spine.front;
  const byName = {
    ...own.anims, attack: { begin: null, loop: 'Attack', end: null },
    skill: { begin: null, loop: 'Skill_1', end: null, index: 0 },
    skills: Object.fromEntries([0, 1, 2].map((i) => [i, { begin: null, loop: `Skill_${i + 1}`, end: null, idle: null, index: i }])),
  };
  const outfit = { ...own, skel: '/x/outfit.skel', anims: byName };
  const e = outfitEntry(outfit, own);
  assert.equal(outfitEntry(outfit, own), e, 'the same object again (a view compares entries)');
  assert.equal(e.skel, outfit.skel);
  assert.equal(e.anims.skills[1].kind, 'cast');
  assert.equal(e.anims.skill.index, own.anims.skill.index, 'the operator\'s default skill');
  assert.equal(outfit.anims.skills[1].kind, undefined, 'the overlay itself is untouched');
  // a begin clip under another name (蛇屠箱's outfits: Skill_Start): its own by name
  const s = assets.chars.char_150_snakek.spine.front;
  const { Skill_Begin: _b, ...renamed } = s.animations;
  const worn = outfitEntry({ ...s, animations: { ...renamed, Skill_Start: 0.5 }, anims: { ...s.anims, skill: null, skills: { 1: { begin: 'Skill_Start', loop: 'Skill_Loop', end: 'Skill_End' } } } }, s);
  assert.deepEqual([worn.anims.skills[1].begin, worn.anims.skills[1].kind], ['Skill_Start', 'hold']);
  // a skeleton without the clip keeps its own role
  const { Skill_2: _gone, ...less } = own.animations;
  const bare = { ...outfit, animations: less };
  assert.equal(outfitEntry(bare, own).anims.skills[1], bare.anims.skills[1]);
  assert.equal(outfitEntry(bare, own).anims.skills[2].kind, 'attack');
  // the stance of a carried skill: whole or not at all (望 S2 on a skeleton without Idle_2)
  const w = assets.chars.char_2027_wang.spine.front;
  const { Idle_2: _idle, ...few } = w.animations;
  assert.deepEqual([outfitEntry({ ...w, skel: '/x/a.skel' }, w), outfitEntry({ ...w, skel: '/x/b.skel', animations: few }, w)].map((x) => [x.anims.skills[1].kind, x.anims.skills[1].carried]),
    [['plain', { attack: 'Attack_2_A', idle: 'Idle_2' }], ['plain', undefined]]);
  // an operator without a table row (a plugin's own): nothing to lay over
  assert.equal(outfitEntry(outfit, { ...own, anims: byName }), outfit);
  // through the lookup the renderer uses
  const m = { chars: { char_423_blemsh: { ...assets.chars.char_423_blemsh, skins: { 's@1': { spine: { front: outfit } } } } } };
  assert.equal(spineEntry(m, 'char_423_blemsh', { skin: 's@1' }), e);
  assert.equal(spineEntry(m, 'char_423_blemsh', { skin: 'gone' }), own);
});

test('UnitView: the skill that is on while the model loads, a slot change and the turn away keep the client\'s clips', async () => {
  const { UnitView } = await import('../../public/js/render/units.js');
  const spine = assets.chars.char_427_vigil.spine;
  const ctx = fakeViewCtx(fake.P, {
    cam: () => presetCamera('normal', { width: 1280, height: 720 }),
    assets: { picture: () => null, hasBack: () => true, spineEntry: (_id, { back }) => spine[back ? 'back' : 'front'],
      spine: { acquire: async (entry) => modelOf(entry), release() {} } },
  });
  const v = new UnitView(ctx, { id: 1, kind: 'op', side: 'ally', spine: 'char_427_vigil', maxHp: 100, skillIndex: 0, dir: 'RIGHT' });
  const loaded = () => new Promise((resolve) => setImmediate(resolve));
  try {
    v.flags |= UF.SKILL;
    v.setSkill(true);   // arrives before the model
    await loaded();
    assert.equal(v.actor.current, 'Skill1');
    assert.equal(v.actor._attackClip().loop, 'Attack');
    v.actor.update(0.4);
    v.setDir('UP');
    await loaded();
    assert.equal(v.actor.entry, spine.back);
    assert.equal(v.actor.current, 'Skill1', 'the Back model goes on with the cast …');
    assert.ok(Math.abs(v.actor.clock - v.actor.skillBeginAt - 0.4) < 1e-9, '… where the Front one was');
    assert.equal(v.actor._attackClip().loop, 'Attack');
    v.actor.update(2);
    assert.equal(v.actor.current, 'Idle');
    v.setDir('RIGHT');
    await loaded();
    assert.equal(v.actor.current, 'Idle', 'played out: a turn back does not play it again');
    v.setSkillSlot(2);
    assert.equal(v.actor._attackClip().loop, 'Skill3_Attack_A');
    v.setSkillSlot(1);
    assert.equal(v.actor._attackClip().loop, 'Attack');
  } finally { v.destroy(); }
});

test('enemy abilities and token controllers keep their no-event skill clips', async () => {
  const { UnitView } = await import('../../public/js/render/units.js');
  const entry = { animations: { Idle: 1, Attack: 1, Skill: 1 }, hits: {},
    anims: { idle: 'Idle', attack: { loop: 'Attack' }, skill: { begin: null, loop: 'Skill', end: null } } };
  for (const kind of ['enemy', 'token']) {
    const ctx = fakeViewCtx(fake.P, {
      cam: () => presetCamera('normal', { width: 1280, height: 720 }),
      assets: { picture: () => null, spineEntry: () => entry,
        spine: { acquire: async () => modelOf(entry), release() {} } },
    });
    const v = new UnitView(ctx, { id: 1, kind, side: kind === 'enemy' ? 'enemy' : 'ally', defId: 'fixture', maxHp: 100 });
    await new Promise((resolve) => setImmediate(resolve));
    try {
      v.setSkill(true);
      v.actor.attack(1);
      assert.equal(v.actor.current, 'Skill', kind);
    } finally { v.destroy(); }
  }
});
