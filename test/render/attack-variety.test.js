// test/render/attack-variety.test.js — DESIGN §37.495: an operator whose official prefab names several swing clips plays
// them (render/attackVariety.js): a pool picked at random (山: never the same twice in a row) or in turn (伺夜 S3), the
// blow while it blocks (拉普兰德 Combat), an unblocked clip other than our role (芳汀 Attack_01). The choice is made once
// per swing — a wind-up that is still too early neither re-draws nor advances it, and the hit keeps the wind-up's clip —
// and a Front ⇄ Back swap carries it over. Before, every swing played the role's one clip. Headless fake PIXI.

import { test, before, after } from 'node:test';
import { FORMS } from '../../public/js/render/units.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakePixi, fakeViewCtx } from './fakepixi.js';
import {
  ATTACK_VARIETY, ENEMY_ATTACK_VARIETY, attackVarietyOf,
  ATTACK_DOWN_MODES, attackDownModesOf,
  FIRST_ATTACK_BEGIN_MODES, firstAttackBeginModesOf,
} from '../../public/js/render/attackVariety.js';
import { presetCamera } from '../../public/js/render/projection.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const assets = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));

let fake, SpineActor;
before(async () => {
  fake = installFakePixi();
  ({ SpineActor } = await import('../../public/js/render/spine.js'));
});
after(() => fake.restore());

const dataOf = (entry) => ({ animations: Object.keys(entry.animations).map((name) => ({ name })) });
function actor(charId, {
  side = 'front',
  seed = 7,
  rules = attackVarietyOf(charId),
  downModes = attackDownModesOf(charId),
  beginModes = firstAttackBeginModesOf(charId),
} = {}) {
  const entry = assets.chars[charId].spine[side];
  const a = new SpineActor(dataOf(entry), entry);
  a.setVariety(rules, seed, { downModes, beginModes });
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
  const namesOf = (p) => (p == null ? [] : typeof p === 'string' ? [p] : p.clips);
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
        const role = slot != null ? e.anims.skills?.[slot] : null;
        const loops = [e.anims.attack?.loop, role?.loop, role?.carried?.attack, ...(slot == null ? Object.values(FORMS[charId] ?? {}).map((f) => f.roles.attack?.loop) : [])].filter(Boolean);
        for (const [from, rule] of Object.entries(rows)) {
          assert.ok(loops.includes(from), `${charId} ${side} ${mode}: ${from} is a clip our roles play (${loops.join(' / ')})`);
          const baseNamed = [rule.free, rule.blocked].flatMap(namesOf);
          const downNamed = [rule.down, rule.blockedDown].flatMap(namesOf);
          assert.ok(baseNamed.length + downNamed.length, `${charId} ${mode} ${from} says something`);
          for (const clip of baseNamed) {
            assert.ok(clip in e.animations, `${charId} ${side} has ${clip}`);
          }
          if (side === 'front') {
            for (const clip of downNamed) assert.ok(clip in e.animations, `${charId} ${side} has ${clip}`);
          }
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

test('enemies: 碎骨 throws on Attack while free and strikes with Combat_NoPre while blocked; every rule names clips of the enemy\'s model', () => {
  for (const [id, modes] of Object.entries(ENEMY_ATTACK_VARIETY)) {
    const sp = assets.enemies[id]?.spine ?? assets.enemies[id]?.spineLocal;
    const [[from, rule], ...more] = Object.entries(modes.Default);
    assert.equal(more.length, 0, id);
    assert.equal(from, sp.anims.attack.loop, id);
    assert.ok(sp.anims.timing.Default.attack && sp.anims.timing.Default.blocked, `${id}: two abilities`);
    for (const pick of [rule.free ?? from, rule.blocked]) for (const clip of pick.clips ?? [pick]) assert.ok(clip in sp.animations && sp.hits[clip], `${id} ${clip}`);
  }
  const entry = assets.enemies.enemy_1500_skulsr.spine;
  const a = new SpineActor(dataOf(entry), entry);
  a.setVariety(attackVarietyOf('enemy_1500_skulsr'), 7);
  a.clipPerAttack = true;
  let blocked = false;
  a.blockedNow = () => blocked;
  assert.equal(swing(a, 3), 'Attack');
  blocked = true;
  assert.equal(swing(a, 3), 'Combat_NoPre');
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

test('棘刺 S3: its role plays Skill2_2 on Front (unblocked and blocked), Attack_1 on the Back that lacks it; Default keeps Attack_2 / Attack_1', () => {
  const a = actor('char_293_thorns');
  let blocking = false;
  a.blockedNow = () => blocking;
  assert.equal(swing(a, 1.3), 'Attack_2');
  blocking = true;
  assert.equal(swing(a, 1.3), 'Attack_1');
  a.setSkillIndex(2);
  a.setSkill(true);
  assert.equal(swing(a, 1.3), 'Skill2_2', 'S3 blocked');
  blocking = false;
  assert.equal(swing(a, 1.3), 'Skill2_2', 'S3 unblocked');
  const b = actor('char_293_thorns', { side: 'back' });
  b.setSkillIndex(2);
  b.setSkill(true);
  assert.equal(swing(b, 1.3), 'Attack_1', 'Back skeleton lacks Skill2_2: falls back to Attack_1');
});

test('仇白 S2: casts Skill_2 once on activation, then attacks with Attack unblocked and Combat_A / Combat_B while blocking', () => {
  const a = actor('char_4082_qiubai');
  let blocking = false;
  a.blockedNow = () => blocking;
  a.setSkillIndex(1);
  a.setSkill(true);
  assert.equal(a.current, 'Skill_2', 'one-shot S2 cast clip plays on activation');
  run(a, 2);
  assert.equal(swing(a, 1.3), 'Attack', 'unblocked S2 swing');
  blocking = true;
  const seen = Array.from({ length: 16 }, () => swing(a, 1.3));
  assert.deepEqual([...new Set(seen)].sort(), ['Combat_A', 'Combat_B'], 'blocked S2 swings pick Combat_A / Combat_B');
});

test('贝洛内 S3: alternates Skill_3_Loop_A / _B without repeating (the mode he lands in, S3_Resapwn), Skill_3_Idle between swings', () => {
  const a = actor('char_4037_demetr');
  a.setSkillIndex(2);
  a.setSkill(true);
  assert.equal(a.current, 'Skill_3_Begin');
  run(a, 2);
  const seen = [];
  for (let i = 0; i < 8; i++) {
    seen.push(swing(a, 1.2));
    assert.equal(a.current, 'Skill_3_Idle', 'returns to Skill_3_Idle between swings');
  }
  assert.deepEqual([...new Set(seen)].sort(), ['Skill_3_Loop_A', 'Skill_3_Loop_B']);
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
  a.setSkill(false);
  assert.equal(a.current, 'Skill_3_End');
});

test('维什戴尔, 望, 重岳, 阿斯卡纶, 弑君者, 予愿安洁莉娜, Sharp: verified official multi-clip and blocked rules', () => {
  // 维什戴尔: Attack_A/B/C (noRepeat) and Attack_Down_A/B/C (noRepeat) facing DOWN; Back falls back to Attack_A/B/C
  const w = actor('char_1035_wisdel');
  let down = false;
  w.downNow = () => down;
  const wFree = Array.from({ length: 18 }, () => swing(w, 2));
  assert.deepEqual([...new Set(wFree)].sort(), ['Attack_A', 'Attack_B', 'Attack_C']);
  for (let i = 1; i < wFree.length; i++) assert.notEqual(wFree[i], wFree[i - 1]);
  down = true;
  const wDown = Array.from({ length: 18 }, () => swing(w, 2));
  assert.deepEqual([...new Set(wDown)].sort(), ['Attack_Down_A', 'Attack_Down_B', 'Attack_Down_C']);
  for (let i = 1; i < wDown.length; i++) assert.notEqual(wDown[i], wDown[i - 1]);
  const wBack = actor('char_1035_wisdel', { side: 'back' });
  wBack.downNow = () => true;
  assert.ok(['Attack_A', 'Attack_B', 'Attack_C'].includes(swing(wBack, 2)), 'Back lacks *_Down clips: falls back to free pool');

  // 望: Default/S1 alternate Attack_1_A/B; S2 alternates Attack_2_A/B
  const wang = actor('char_2027_wang');
  assert.deepEqual([swing(wang, 1.5), swing(wang, 1.5), swing(wang, 1.5)], ['Attack_1_A', 'Attack_1_B', 'Attack_1_A']);
  wang.setSkillIndex(1);
  wang.setSkill(true);
  assert.deepEqual([swing(wang, 1.5), swing(wang, 1.5), swing(wang, 1.5)], ['Attack_2_A', 'Attack_2_B', 'Attack_2_A']);

  // 重岳, 阿斯卡纶: inTurn Attack_A / Attack_B
  for (const id of ['char_2024_chyue', 'char_4132_ascln']) {
    const a = actor(id);
    assert.deepEqual([swing(a, 1), swing(a, 1), swing(a, 1)], ['Attack_A', 'Attack_B', 'Attack_A']);
  }

  // 弑君者: random Attack_A/B in Default, Skill_1_A/B in S1
  const cr = actor('char_1502_crosly');
  assert.deepEqual([...new Set(Array.from({ length: 16 }, () => swing(cr, 1)))].sort(), ['Attack_A', 'Attack_B']);
  cr.setSkillIndex(0);
  cr.setSkill(true);
  run(cr, 2);
  assert.deepEqual([...new Set(Array.from({ length: 16 }, () => swing(cr, 1)))].sort(), ['Skill_1_A', 'Skill_1_B']);

  // 予愿安洁莉娜 S3 blocked → Skill_3_Combat; Sharp Default blocked → Combat
  const ag = actor('char_1015_aglna2');
  let blk = false;
  ag.blockedNow = () => blk;
  ag.setSkillIndex(2);
  ag.setSkill(true);
  run(ag, 2);
  assert.equal(swing(ag, 1.5), 'Skill_3_Loop');
  blk = true;
  assert.equal(swing(ag, 1.5), 'Skill_3_Combat');
  const sh = actor('char_617_sharp2');
  sh.blockedNow = () => blk;
  blk = false;
  assert.equal(swing(sh, 1.2), 'Attack');
  blk = true;
  assert.equal(swing(sh, 1.2), 'Combat');
});

test('领主 via:combat guard (银灰 / 霜叶 / 断崖) and 烈夏 / 灰毫 downward vs blocked attacks', () => {
  for (const id of ['char_172_svrash', 'char_193_frostl', 'char_294_ayer']) {
    const a = actor(id);
    let down = true, blocking = false;
    a.downNow = () => down;
    a.blockedNow = () => blocking;
    assert.equal(swing(a, 1.3), 'Attack', `${id}: unblocked DOWN never plays Combat_Down`);
    blocking = true;
    assert.equal(swing(a, 1.3), 'Combat_Down', `${id}: blocked DOWN plays Combat_Down`);
    down = false;
    assert.equal(swing(a, 1.3), 'Combat', `${id}: blocked non-DOWN plays Combat`);
    // Back skeleton has no Combat_Down: falls back to Combat while blocking
    const b = actor(id, { side: 'back' });
    b.downNow = () => true;
    b.blockedNow = () => true;
    assert.equal(swing(b, 1.3), 'Combat', `${id}: Back blocked falls back to Combat`);
  }
  // 霜叶 S2 keeps the same guard
  const fl = actor('char_193_frostl');
  let flBlk = false;
  fl.downNow = () => true;
  fl.blockedNow = () => flBlk;
  fl.setSkillIndex(1);
  fl.setSkill(true);
  assert.equal(swing(fl, 1.3), 'Attack');
  flBlk = true;
  assert.equal(swing(fl, 1.3), 'Combat_Down');

  // 烈夏 / 灰毫: unblocked DOWN plays Attack_Down / Attack01_Down, blocked plays melee Combat / Attack02
  for (const [id, downClip, blockedClip] of [['char_194_leto', 'Attack_Down', 'Combat'], ['char_431_ashlok', 'Attack01_Down', 'Attack02']]) {
    const a = actor(id);
    let blocking = false;
    a.downNow = () => true;
    a.blockedNow = () => blocking;
    assert.equal(swing(a, 1.5), downClip, `${id} unblocked DOWN`);
    blocking = true;
    assert.equal(swing(a, 1.5), blockedClip, `${id} blocked DOWN`);
  }
});

test('ATTACK_DOWN_MODES (47) and FIRST_ATTACK_BEGIN_MODES (20) only name valid char ids, modes, and manifest roles', () => {
  assert.equal(Object.keys(ATTACK_DOWN_MODES).length, 47);
  for (const [charId, list] of Object.entries(ATTACK_DOWN_MODES)) {
    assert.match(charId, /^char_\d+_[a-z0-9]+$/);
    assert.ok(list.length > 0);
    for (const m of list) assert.match(m, /^(?:Default|S[123])$/);
    const e = assets.chars[charId]?.spine?.front;
    assert.ok(e?.anims?.attackDown?.loop, `${charId} Front has anims.attackDown`);
    assert.notEqual(e.anims.attackDown.via, 'combat', `${charId} is ordinary attackDown, not via:combat`);
    assert.ok(e.anims.attackDown.loop in e.animations, `${charId} Front has ${e.anims.attackDown.loop}`);
  }
  assert.equal(Object.keys(FIRST_ATTACK_BEGIN_MODES).length, 20);
  for (const [charId, list] of Object.entries(FIRST_ATTACK_BEGIN_MODES)) {
    assert.match(charId, /^char_\d+_[a-z0-9]+$/);
    assert.ok(list.length > 0);
    for (const m of list) assert.match(m, /^(?:Default|S[123])$/);
    const e = assets.chars[charId]?.spine?.front;
    assert.ok(e?.anims?.attack?.begin, `${charId} Front has anims.attack.begin`);
    assert.ok(e.anims.attack.begin in e.animations, `${charId} Front has ${e.anims.attack.begin}`);
  }
});

test('_swingPlan keeps attackDown when a rule has free but no down override (blocked still overrides)', () => {
  // 烈夏 has Attack_Down; simulate a rule that also sets a `free` pool without `down`
  const a = actor('char_194_leto', {
    rules: { Default: { Attack: { free: 'Idle', blocked: 'Combat' } } },
  });
  let down = true, blocking = false;
  a.downNow = () => down;
  a.blockedNow = () => blocking;
  assert.equal(swing(a, 1.5), 'Attack_Down', 'attackDown stays on Attack_Down instead of falling back to rule.free');
  blocking = true;
  assert.equal(swing(a, 1.5), 'Combat', 'blocking still plays rule.blocked');
  blocking = false;
  down = false;
  assert.equal(swing(a, 1.5), 'Idle', 'non-DOWN uses rule.free');
});

test('ordinary downward attacks: Target mode uses target direction (before windUp/attack), deploy-facing modes keep dir, and unverified ops stay off', async () => {
  const { UnitView } = await import('../../public/js/render/units.js');
  const makeView = async (charId, dir) => {
    const ctx = fakeViewCtx(fake.P, {
      cam: () => presetCamera('normal', { width: 1280, height: 720 }),
      assets: {
        picture: () => null,
        hasBack: () => !!assets.chars[charId].spine.back,
        spineEntry: (_id, { back }) => assets.chars[charId].spine[back ? 'back' : 'front'],
        spine: { acquire: async (entry) => dataOf(entry), release() {} },
      },
    });
    const v = new UnitView(ctx, { id: 9, kind: 'op', side: 'ally', spine: charId, defId: charId, x: 5, y: 5, maxHp: 100, dir });
    await new Promise((r) => setImmediate(r));
    return v;
  };

  // 野鬃 (Target mode, verified in ATTACK_DOWN_MODES):
  // 1) deployed RIGHT, target BELOW -> plays Attack_Down on windUp immediately (before turn finishes)
  const wmRight = await makeView('char_496_wildmn', 'RIGHT');
  try {
    assert.equal(wmRight.windUp(2, 'none', null, 1, { x: 5, y: 3 }), false, 'too early probe leaves state intact');
    assert.equal(wmRight._attackDown, false, 'failed windUp restores _attackDown');
    assert.equal(wmRight.windUp(0.1, 'none', null, 1, { x: 5, y: 3 }), true);
    assert.equal(wmRight.actor.current, 'Attack_Down', 'deployed RIGHT hitting target BELOW plays Attack_Down');
    assert.equal(wmRight._clipNames().get('Attack_Down'), false, 'verified Attack_Down sized into impostor box');
    run(wmRight.actor, 0.1);
    wmRight.onAttack({ x: 5, y: 3 }, 1, 'none', true);
    assert.equal(wmRight.actor.current, 'Attack_Down');
    run(wmRight.actor, 1.2);
    // Late strike without windUp hitting target to the RIGHT -> switches back to Attack
    wmRight.onAttack({ x: 7, y: 5 }, 2.3, 'none', false);
    assert.equal(wmRight.actor.current, 'Attack', 'late strike toward side target plays Attack');
  } finally { wmRight.destroy(); }

  // 2) deployed DOWN, target TO THE SIDE -> plays Attack (NOT Attack_Down)
  const wmDown = await makeView('char_496_wildmn', 'DOWN');
  try {
    assert.equal(wmDown.windUp(0.1, 'none', null, 1, { x: 7, y: 5 }), true);
    assert.equal(wmDown.actor.current, 'Attack', 'deployed DOWN hitting side target plays Attack, not Attack_Down');
    run(wmDown.actor, 1.2);
    // Subsequent target BELOW plays Attack_Down
    assert.equal(wmDown.windUp(0.1, 'none', null, 1, { x: 5, y: 3 }), true);
    assert.equal(wmDown.actor.current, 'Attack_Down');
  } finally { wmDown.destroy(); }

  // 伊芙利特 (none) & 水陈 / 圣约送葬人 (Default+ForceToDirection): keep deploy direction even on off-axis targets
  for (const [id, downClip, normClip] of [
    ['char_134_ifrit', 'Attack_Down', 'Attack'],
    ['char_1013_chen2', 'Attack_Down', 'Attack'],
    ['char_1032_excu2', 'Attack_Down_A', 'Attack_A'],
  ]) {
    const vd = await makeView(id, 'DOWN');
    const vr = await makeView(id, 'RIGHT');
    try {
      assert.equal(vd.windUp(0.1, 'none', null, 1.5, { x: 6, y: 4 }), true);
      assert.equal(vd.actor.current, downClip, `${id} deployed DOWN keeps downward clip`);
      run(vd.actor, 2);
      // Repeat after Attack_Down_A to verify _faceMode still resolves Default+ForceToDirection on Attack_A
      assert.equal(vd.windUp(0.1, 'none', null, 1.5, { x: 6, y: 4 }), true);
      assert.equal(vd.actor.current, downClip, `${id} second swing still keeps deploy facing`);
      assert.equal(vr.windUp(0.1, 'none', null, 1.5, { x: 5, y: 3 }), true);
      assert.equal(vr.actor.current, normClip, `${id} deployed RIGHT does not play downward clip`);
    } finally { vd.destroy(); vr.destroy(); }
  }

  // Unverified Attack_Down skeletons (煌, 克莱门莎) & 云迹 Default: never play ordinary Attack_Down or add to impostor box
  for (const id of ['char_017_huang', 'char_4231_clemnt']) {
    const v = await makeView(id, 'DOWN');
    try {
      assert.equal(v._clipNames().has('Attack_Down'), false, `${id}: unverified Attack_Down stays out of impostor box`);
      assert.equal(v.windUp(0.1, 'none', null, 1.2, { x: 5, y: 3 }), true);
      assert.equal(v.actor.current, 'Attack', `${id}: unverified Attack_Down never plays`);
    } finally { v.destroy(); }
  }
  const ct = await makeView('char_4165_ctrail', 'DOWN');
  try {
    assert.equal(ct.windUp(0.1, 'none', null, 1.3, { x: 5, y: 3 }), true);
    assert.equal(ct.actor.current, 'Attack', '云迹 Default has no _downAnimKey (only S1/S2)');
  } finally { ct.destroy(); }
});

test('first-attack begin clip: verified 20 ops play once from idle and skip mid-volley; unverified ops (提丰/临光/远牙/阿) and enemies never play begin', () => {
  // Negative tests: 提丰, 远牙, 阿, 耀骑士临光 (Default and S2) have attack.begin in the skeleton but no official first-attack begin
  const ty = actor('char_2012_typhon');
  assert.equal(ty.windUp(2.4, 0.2), false, '提丰 has no official Attack_Begin: lead > hit/ts stays false');
  assert.equal(ty.windUp(2.4, 0.03), true);
  assert.equal(ty.current, 'Attack_Loop', '提丰 enters Attack_Loop directly');
  const tyDown = actor('char_2012_typhon');
  tyDown.downNow = () => true;
  assert.equal(tyDown.windUp(2.4, 0.2), false, '提丰 DOWN has no official Attack_Down_Begin');
  assert.equal(tyDown.windUp(2.4, 0.03), true);
  assert.equal(tyDown.current, 'Attack_Down_Loop', '提丰 DOWN enters Attack_Down_Loop directly');

  for (const [id, iv, beginLead] of [['char_430_fartth', 2.667, 0.25], ['char_225_haak', 1.4, 0.3], ['char_1014_nearl2', 1.5, 0.5]]) {
    const a = actor(id);
    assert.equal(a.windUp(iv, beginLead), false, `${id} Default: no first-attack begin`);
  }
  // 耀骑士临光 S2 attacks with the normal attack role in a mode of its own, and still must not play Attack_Begin
  const nearlS2 = actor('char_1014_nearl2');
  nearlS2.setSkillIndex(1);
  nearlS2.setSkill(true);
  assert.equal(nearlS2.windUp(1.5, 0.5), false, '耀骑士临光 S2: no Attack_Begin');
  assert.equal(nearlS2.windUp(1.5, 0.4), true);
  assert.equal(nearlS2.current, 'Attack_Loop');

  // 年: Default plays Attack_Begin, S3 (the sword's own clips) has no first-attack clip
  const nian = actor('char_2014_nian');
  assert.equal(nian.windUp(1.5, 0.55), true, '年 Default plays Attack_Begin');
  assert.equal(nian.current, 'Attack_Begin');
  run(nian, 2.2);
  nian.setSkillIndex(2);
  nian.setSkill(true);
  assert.equal(nian.current, 'Skill_2_Begin');
  run(nian, 1);
  assert.equal(nian.windUp(1.5, 0.55), false, '年 S3 does not play Attack_Begin');
  assert.equal(nian.windUp(1.5, 0.08), true);
  assert.equal(nian.current, 'Skill_2_Loop');

  // Enemies (clipPerAttack): never play begin, and #246 whole-clip branch on attack() stays untouched
  const enemyEntry = {
    anims: { idle: 'Idle', attack: { begin: 'Attack_Begin', loop: 'Attack_Loop', end: 'Attack_End' } },
    animations: { Idle: 1, Attack_Begin: 0.4, Attack_Loop: 1.0, Attack_End: 0.2 },
    hits: { Attack_Loop: [0.2] },
  };
  const enemy = new SpineActor(dataOf(enemyEntry), enemyEntry);
  enemy.clipPerAttack = true;
  assert.equal(enemy.windUp(1.5, 0.5), false, 'enemy never enters Attack_Begin');
  enemy.attack(1.5);
  assert.equal(enemy.current, 'Attack_Loop');
  assert.equal(enemy.spine.state.tracks[0].trackTime, 0, 'enemy whole-clip branch (#246) starts at 0');

  // Positive: 莱伊 (verified in both ATTACK_DOWN_MODES and FIRST_ATTACK_BEGIN_MODES):
  // Attack_Begin (0.2 s) -> Attack_Loop (1.6 s, hit 0.367 s) -> skip mid-volley -> Attack_End -> replay
  const ray = actor('char_4117_ray');
  assert.equal(ray.windUp(1.6, 0.8), false, 'still earlier than begin + hit');
  assert.equal(ray.windUp(1.6, 0.55), true, 'enters Attack_Begin at begin + hit');
  assert.equal(ray.current, 'Attack_Begin');
  assert.equal(ray.windSkip, 0, '[ASSUMED] cast effects start with Attack_Begin');
  run(ray, 0.2);
  assert.equal(ray.current, 'Attack_Loop', 'transitions to Attack_Loop after Attack_Begin');
  run(ray, 0.35);
  ray.attack(1.6);
  assert.equal(ray.current, 'Attack_Loop');
  // Mid-volley (still in mode === attack): next wind-up does NOT replay Attack_Begin
  run(ray, 1.2);
  assert.equal(ray.mode, 'attack');
  assert.equal(ray.windUp(1.6, 0.3), true);
  assert.equal(ray.current, 'Attack_Loop');
  run(ray, 0.3);
  ray.attack(1.6);
  // Volley ends -> Attack_End -> mode base -> next volley replays Attack_Begin
  run(ray, 1.5);
  assert.equal(ray.mode, 'base');
  assert.equal(ray.current, 'Attack_End');
  assert.equal(ray.windUp(1.6, 0.55), true);
  assert.equal(ray.current, 'Attack_Begin');

  // Facing DOWN: Attack_Down_Begin -> Attack_Down_Loop -> Attack_Down_End
  const rayDown = actor('char_4117_ray');
  rayDown.downNow = () => true;
  assert.equal(rayDown.windUp(1.6, 0.55), true);
  assert.equal(rayDown.current, 'Attack_Down_Begin');
  run(rayDown, 0.2);
  assert.equal(rayDown.current, 'Attack_Down_Loop');
  run(rayDown, 0.35);
  rayDown.attack(1.6);
  run(rayDown, 1.5);
  assert.equal(rayDown.current, 'Attack_Down_End');

  // 响石: hits[Attack_Loop] = [0] — Attack_Begin (0.667 s) winds up cleanly, including early attack() during begin
  const rm = actor('char_4194_rmixer');
  assert.equal(rm.windUp(1.2, 0.667), true);
  assert.equal(rm.current, 'Attack_Begin');
  run(rm, 0.2);
  rm.attack(1.2);
  assert.equal(rm.current, 'Attack_Loop');

  // 风笛 facing DOWN: Attack_Loop_Down shares Attack_Begin / Attack_End with Attack_Loop
  const bp = actor('char_222_bpipe');
  bp.downNow = () => true;
  assert.equal(bp.windUp(0.833, 0.43), true);
  assert.equal(bp.current, 'Attack_Begin');
  run(bp, 0.18);
  assert.equal(bp.current, 'Attack_Loop_Down');
  run(bp, 0.25);
  bp.attack(0.833);
  run(bp, 1.0);
  assert.equal(bp.current, 'Attack_End');

  // 凛御银灰: Attack_Begin composes with ATTACK_VARIETY random clip selection
  const sv = actor('char_1045_svash2', { seed: 'u42' });
  assert.equal(sv.windUp(1.2, 0.6), true);
  assert.equal(sv.current, 'Attack_Begin');
  run(sv, 0.15);
  const chosen = sv.current;
  assert.ok(['Attack_A', 'Attack_B', 'Attack_C'].includes(chosen), `transitions into chosen variety clip (${chosen})`);
  run(sv, 0.45);
  sv.attack(1.2);
  assert.equal(sv.current, chosen, 'attack() preserves the clip committed before Attack_Begin');
});

test('Front ⇄ Back swap (adoptVariety) continues begin without restarting from 0 and skips begin mid-volley (even without ATTACK_VARIETY)', () => {
  // 响石 has no ATTACK_VARIETY rules (variety === null), only FIRST_ATTACK_BEGIN_MODES: swap mid-begin continues from remaining time
  const rmA = actor('char_4194_rmixer');
  assert.equal(rmA.windUp(1.2, 0.667), true);
  assert.equal(rmA.current, 'Attack_Begin');
  run(rmA, 0.25); // ~0.417 s of begin left
  const rmB = actor('char_4194_rmixer', { side: 'back' });
  rmB.adoptVariety(rmA);
  assert.equal(rmB.windUp(1.2, 0.417), true);
  assert.equal(rmB.current, 'Attack_Begin');
  assert.ok(rmB.spine.state.tracks[0].trackTime > 0.2, `resumed begin continues past 0 (${rmB.spine.state.tracks[0].trackTime})`);
  run(rmB, 0.45);
  assert.equal(rmB.current, 'Attack_Loop', 'transitions to Attack_Loop on schedule');

  // Swap mid-volley (after begin already ended, in Attack_Loop): new model must NOT replay Attack_Begin
  const rayA = actor('char_4117_ray');
  assert.equal(rayA.windUp(1.6, 0.55), true);
  run(rayA, 0.22); // now in Attack_Loop (past Attack_Begin)
  assert.equal(rayA.current, 'Attack_Loop');
  const rayB = actor('char_4117_ray', { side: 'back' });
  rayB.adoptVariety(rayA);
  // Even if resumed with a lead inside begin+hit window, _skipResumeBegin prevents replaying Attack_Begin
  assert.equal(rayB.windUp(1.6, 0.35), true);
  assert.equal(rayB.current, 'Attack_Loop', 'mid-volley swap skips Attack_Begin');
});
