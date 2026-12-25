// test/content/fangzhou-frames.test.js — frame timings from the 方舟测评 frame charts (§37.520) for kits without an
// operator test file of their own: 乌尔比安 S3's throw and anchor flight, 凛御银灰 S1's release, 引星棘刺's throws, 琳琅诗怀雅's
// champagne cadence.
// Run: node --test test/content/fangzhou-frames.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { allyWindup } from '../../server/sim/ai.js';
import { S3_THROW, ANCHOR_SPEED } from '../../server/sim/content/kits/ops/chess_char_5_05-ulpia.js';

const frames = (s) => Math.round(s * 30);

test('乌尔比安 S3 (方舟测评#41 9:59: a 15–17-frame throw, the anchor at 15 tiles/s, the blast on its arrival frame): the stop locked at the cast; 无敌 and 不可阻挡 through the throw and the flight; the blast, the 【移动】 and the 25 s on frame 16 + tiles / 15', () => {
  assert.equal(frames(S3_THROW), 16);
  assert.equal(ANCHOR_SPEED, 15);
  const h = makeBattle({
    stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 120, hooks: ['damaged', 'statusApplied'], captureNoisy: true,
    defs: { enemies: { e: enemyRec({ key: 'e', hp: 1e9, speed: 0, mass: 0, atk: 0 }) } },
    units: [{ chessId: 'chess_char_5_05_a', row: 10, col: 3 }],
  });
  h.step();
  const u = h.unit('chess_char_5_05_a');
  const e = h.spawn('e', { pos: [10, 7] });   // 4 tiles ahead: a flight of 4 / 15 s = 8 frames
  h.step();
  u.skill.gainSp(999, 'test');
  if (!u.skill.cast && !u.skill.active) assert.ok(u.skill.activate('test'));
  const t0 = u.skill.lastStart;
  const hit = () => h.hooksOf('damaged').filter((c) => c.source === u && c.target === e && c.dmg.tags?.includes('anchor'));
  assert.ok(!u.skill.active && u.skill.cast?.windup, 'the 前摇 runs');
  assert.ok(u.s.flags.invulnerable && u.s.flags.noBlock, '无敌 and 不可阻挡 in the 前摇');
  assert.equal(u.skill.sp, 0, 'the SP spent at the cast');
  h.run(22 / 30);
  assert.deepEqual([hit().length, u.tileC, u.skill.active], [0, 3, false], 'no blast and no move before the anchor arrives');
  assert.ok(h.runUntil(() => u.skill.active, 1));
  assert.equal(frames(u.skill.lastStart - t0), 16 + 8, 'the 黄条 on frame 24 (16 + 4 tiles at 15 / s)');
  assert.equal(hit().length, 1, 'the blast on arrival');
  assert.ok(h.hooksOf('statusApplied').some((c) => c.source === u && c.target === e && c.status === 'stun'), 'and its stun');
  assert.deepEqual([u.tileR, u.tileC], [10, 7], 'the 【移动】 onto the anchor tile');
  assert.ok(!u.s.flags.invulnerable && !u.s.flags.noBlock, 'the throw\'s 无敌 / 不可阻挡 are over');
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('凛御银灰 S1 (方舟测评#62 7:01: a 1 s release 黄条 「期间可以回复技力，即没有阻回」, §37.520): a 30-frame release — no attack, no other cast, her SP still recovering', () => {
  const h = makeBattle({
    stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, hooks: ['attack'], captureNoisy: true,
    defs: { enemies: { e: enemyRec({ key: 'e', hp: 1e9, speed: 0, mass: 0, atk: 0 }) } },
    units: [{ chessId: 'chess_char_5_14_a', row: 10, col: 3, skillIndex: 0 }],
  });
  h.step();
  const u = h.unit('chess_char_5_14_a');
  assert.equal(u.skill.id, 'skchr_svash2_1');
  h.spawn('e', { pos: [10, 4] });
  u.skill.gainSp(u.skill.spCost, 'init');
  assert.ok(h.runUntil(() => u.skill.cast, 2), 'cast at full SP');
  const t0 = u.skill.lastStart, sp0 = u.skill.sp;
  const atk = () => h.hooksOf('attack').filter((c) => c.attacker === u && c.t > t0 + 1e-9);
  h.run(28 / 30);
  assert.ok(u.skill.cast, 'still releasing');
  assert.equal(atk().length, 0, 'no attack in the release');
  assert.ok(u.skill.sp > sp0, 'her SP recovers meanwhile (没有阻回)');
  assert.ok(h.runUntil(() => !u.skill.cast, 1));
  assert.equal(Math.round((h.b.time - t0) * 30) - 1, 30, 'the release ends on frame 30');
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('引星棘刺 S1 (方舟测评#49 「投掷阻回等于自身攻击间隔」, §37.520): the throw is a clip as long as her attack interval — no attack, no SP — shorter with more ASPD', () => {
  for (const aspd of [0, 100]) {
    const h = makeBattle({
      stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, hooks: ['attack'], captureNoisy: true,
      defs: { enemies: { e: enemyRec({ key: 'e', hp: 1e9, speed: 0, mass: 0, atk: 0 }) } },
      units: [{ chessId: 'chess_char_5_15_a', row: 10, col: 3, skillIndex: 0 }, { chessId: 'chess_char_1_02_a', row: 10, col: 4 }],
    });
    h.step();
    const u = h.unit('chess_char_5_15_a');
    assert.equal(u.skill.id, 'skchr_thorn2_1');
    if (aspd) h.b.addBuff(u, { key: 'test:aspd', mods: { aspd }, persist: true });
    h.unit('chess_char_1_02_a').hp *= 0.5;
    u.skill.gainSp(u.skill.spCost, 'init');
    assert.ok(h.runUntil(() => u.skill.cast, 2), 'thrown at full SP');
    const t0 = u.skill.lastStart, iv = u.s.interval, sp0 = u.skill.sp;
    assert.ok(h.runUntil(() => !u.skill.cast, 3));
    assert.equal(Math.round((h.b.time - 1 / 30 - t0) * 30), Math.round(iv * 30), `ASPD +${aspd}: the clip lasts her attack interval (${Math.round(iv * 30)} frames)`);
    assert.equal(h.hooksOf('attack').filter((c) => c.attacker === u && c.t > t0 + 1e-9 && c.t < t0 + iv - 1e-9).length, 0, 'no attack in the throw');
    assert.ok(u.skill.sp <= sp0 + 1 / 30 + 1e-9, 'no SP in the throw (阻回)');
    checkInvariants(h.b);
  }
});

test('琳琅诗怀雅 S2 见面礼 (§37.520): a champagne throw takes her attack\'s turn — with coins to spare her throws come one attack interval apart, never on consecutive ticks', () => {
  const TRAP = 'token_10031_swire2_gdtrap';
  const h = makeBattle({
    stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60,
    units: [{ uid: 1, chessId: 'chess_char_3_04_a', row: 9, col: 5 }],
  });
  h.step();
  const u = h.unit(1);
  u.mem.coins = 6;
  const throws = [];
  const bombs = () => h.b.allyUnits.filter((t) => t.alive && t.defId === TRAP && t.ownerUnit === u).length;
  let n = bombs();
  h.b.on('tick', () => {
    const m = bombs();
    if (m > n) throws.push(h.b.time);
    n = m;
  });
  h.run(4);
  assert.ok(throws.length >= 2, `${throws.length} throws`);
  for (let i = 1; i < throws.length; i++) assert.ok(throws[i] - throws[i - 1] >= u.s.interval - 1e-9, `throw ${i + 1}: ${(throws[i] - throws[i - 1]).toFixed(3)} s after the last`);
  checkInvariants(h.b);
});

test('琳琅诗怀雅 S2: a throw under way ends with her deployment — back in the same moment, her new life starts one of its own (Grok review of §37.546)', () => {
  const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, units: [{ uid: 1, chessId: 'chess_char_3_04_a', row: 9, col: 5 }] });
  h.step();
  const u = h.unit(1);
  u.mem.coins = 6;
  assert.ok(h.runUntil(() => u.mem.attackTurn, 3), 'a throw starts');
  h.step(8);   // 8 of its 11 frames
  h.b.retreat(u);
  assert.ok(h.b.redeploy(u));
  const t0 = h.b.tickCount;
  let at = null;
  h.b.on('tick', () => { at ??= h.b.allyUnits.some((t) => t.alive && t.ownerUnit === u && t.defId === 'token_10031_swire2_gdtrap') ? h.b.tickCount : null; });
  h.run(2);
  assert.ok(at >= t0 + 11, `the first bomb of the new deployment ${at - t0} frames after it`);
  checkInvariants(h.b);
});

test('琳琅诗怀雅 S2: throws closer than the 0.5 s her clip shows for play it anew each time, as fast as they come (Grok review of §37.546)', () => {
  const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, units: [{ uid: 1, chessId: 'chess_char_3_04_a', row: 9, col: 5 }] });
  h.step();
  const u = h.unit(1);
  h.b.addBuff(u, { key: 'test:aspd', mods: { aspd: 200 }, persist: true });
  u.mem.coins = 6;
  const from = h.events.length;
  let turns = 0, last = u.mem.attackTurn;
  h.b.on('tick', () => { const t = u.mem.attackTurn; if (t && t !== last) { turns++; last = t; } }, { priority: -9999 });
  h.run(1.5);
  const ev = h.events.slice(from).filter((e) => e[0] === 'skill' && e[1] === u.id);
  const on = ev.filter((e) => e[2] === 1);
  assert.ok(turns >= 2 && on.length === turns, `${on.length} clips for ${turns} throws`);
  assert.ok(ev.every((e, i) => i === 0 || e[2] !== ev[i - 1][2]), 'off before on again');
  assert.ok(on.every((e) => Math.abs(e[3] - 1 / u.s.interval) < 1e-2), `a 30-frame clip in ${u.s.interval} s: ${on[0]}`);
});

test('琳琅诗怀雅 S2: a refused champagne holds her next throw back exactly one attack interval — whole frames, not one more (Grok review of §37.521)', () => {
  const h = makeBattle({
    stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60,
    units: [{ uid: 1, chessId: 'chess_char_3_04_a', row: 9, col: 5 }],
  });
  h.step();
  const u = h.unit(1);
  u.mem.coins = 6;
  // a 32-frame interval (ASPD 94: 1 / 0.94 = 1.064 s): time + interval lands an ulp past a tick for about a quarter of
  // the times, which held the next try a frame longer before the fix
  h.b.addBuff(u, { key: 'test:aspd', mods: { aspd: -6 }, persist: true });
  // every spawn refused (a tile the free-tile test let through): she keeps her coins and tries again after the hold
  const tries = [];
  h.b.spawnToken = () => { tries.push(h.b.tickCount); return null; };
  h.run(40);   // (many tries: whether battle time + interval lands a few ulps past a tick depends on the time)
  const iv = frames(u.s.interval);
  assert.equal(iv, 32);
  assert.ok(tries.length >= 20, `${tries.length} tries`);
  const gaps = tries.slice(1).map((t, i) => t - tries[i]);
  // the next throw starts one interval after the refusal and drops its bomb on frame 11 (Skill_2 strikes on 10 of 30, §37.546)
  assert.ok(gaps.every((g) => g === iv + 11), `tries ${iv + 11} frames apart: ${gaps}`);
  checkInvariants(h.b);
});

/**
 * Records each tick of `u`'s windup on which `flags` are not all on, sampled in the buffs phase after the unit's earlier
 * buffs (a spy added at the end of the cast tick ticks after them) — i.e. what the enemies of that tick find.
 */
function windupLapses(h, u, flags) {
  const lapses = [];
  let armed = false;
  h.b.on('tick', () => {
    if (armed || !u.skill?.cast?.windup) return;
    armed = true;
    h.b.addBuff(u, { key: 'test:spy', persist: true, onTick() {
      if (u.alive && u.skill?.cast?.windup && !flags.every((f) => u.s.flags[f])) lapses.push(frames(h.b.time));
    } });
  });
  return lapses;
}

test('a windup\'s protection holds for the enemies of the 黄条\'s own tick — 乌尔比安 S3 无敌 / 不可阻挡, 予愿安洁莉娜 S2 起飞 (Grok review of §37.520: buffs tick before the enemies, the 黄条 begins after them)', () => {
  const dummy = enemyRec({ key: 'e', hp: 1e9, speed: 0, mass: 0, atk: 0 });
  for (const [label, unit, flags, at] of [
    ['乌尔比安 S3', { uid: 1, chessId: 'chess_char_5_05_a', row: 10, col: 3 }, ['invulnerable', 'noBlock'], [10, 7]],
    ['予愿安洁莉娜 S2', { uid: 1, diy: { slot: 6, charId: 'char_1015_aglna2', skillIndex: 1 }, elite: true, row: 10, col: 4 }, ['liftoff'], [10, 5]],
  ]) {
    const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, captureNoisy: true, defs: { enemies: { e: dummy } }, units: [unit] });
    h.step();
    const u = h.unit(1);
    h.spawn('e', { pos: at });
    const lapses = windupLapses(h, u, flags);
    u.skill.gainSp(999, 'test');
    assert.ok(h.runUntil(() => u.skill.cast?.windup, 2), `${label}: cast in the allies phase`);
    assert.ok(h.runUntil(() => u.skill.active, 5), `${label}: the 黄条 begins`);
    assert.deepEqual(lapses, [], `${label}: ${flags.join(' / ')} on every tick of the windup, the 黄条's included`);
    checkInvariants(h.b);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  }
});

test('号角 / 塔露拉 / 贝洛内 S1: a stun over the hit frame loses the hit only — the next attack one interval after the cast (unstunned: exactly), not at the clip\'s end (Grok reviews of §37.520 / §37.521)', () => {
  const dummy = enemyRec({ key: 'e', hp: 1e9, speed: 0, mass: 0, atk: 0 });
  // (号角's clip is shorter than her interval: a tick more, §37.557)
  for (const [label, unit, hitFrame, more] of [
    ['号角', { uid: 1, chessId: 'chess_char_5_08_a', skillIndex: 0, row: 10, col: 2 }, 11, 1],
    ['塔露拉', { uid: 1, diy: { slot: 6, charId: 'char_4247_oxi', skillIndex: 0 }, row: 10, col: 5 }, 10, 0],
    ['贝洛内', { uid: 1, diy: { slot: 6, charId: 'char_4037_demetr', skillIndex: 0 }, row: 10, col: 5 }, 13, 0],
  ]) {
    for (const stun of [false, true]) {
      const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, captureNoisy: true, defs: { enemies: { e: dummy } }, units: [unit] });
      h.step();
      const u = h.unit(1);
      h.spawn('e', { pos: [10, 6] });
      u.skill.gainSp(999, 'test');
      assert.ok(h.runUntil(() => u.skill.cast, 12), `${label}: cast`);
      const t0 = u.skill.lastStart, iv = u.s.interval;
      if (stun) h.b.applyStatus(u, 'stun', { duration: (hitFrame + 2) / 30, force: true });
      const atk = [];
      let wind = null;
      h.b.on('tick', () => { if (wind == null && u.swing) wind = allyWindup(h.b, u); });
      h.b.on('attack', (c) => { if (c.attacker === u) atk.push({ f: frames(h.b.time - t0), skill: !!c.isSkill }); });
      h.runUntil(() => atk.some((a) => !a.skill), iv + 2);
      const next = atk.find((a) => !a.skill)?.f;
      assert.ok(stun ? !atk.some((a) => a.skill) : atk.some((a) => a.skill), `${label}${stun ? ' stunned' : ''}: the hit ${stun ? 'lost' : 'made'} (${JSON.stringify(atk)})`);
      const rawCastTime = u.skill.spec?.cast?.time ?? 0;
      const castTime = typeof rawCastTime === 'function' ? rawCastTime({ battle: h.b, unit: u, skill: u.skill, bb: u.skill.bb }) : rawCastTime;
      const due = Math.max(frames(iv), frames(castTime));
      assert.ok(next >= due, `${label}${stun ? ' stunned' : ''}: the next attack on frame ${next}, not before frame ${frames(iv)} (one ${iv.toFixed(2)} s interval after the cast)`);
      // unstunned exactly then: the cast came in her attack check, after this tick's countdown — no extra tick (ai.js
      // restartAttackCycle; the fixed `+ dt` of §37.520 made it frame due + 1, Grok review of §37.521)
      // §37.522: +N wind-up frames
      if (!stun) assert.equal(next, due + more + wind, `${label}: the next attack on frame ${due + more} + ${wind} wind-up`);
      checkInvariants(h.b);
    }
  }
});
