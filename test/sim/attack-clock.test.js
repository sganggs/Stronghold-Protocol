// test/sim/attack-clock.test.js — when an ordinary attack starts, strikes and is over (server/sim/attackClock.js, DESIGN §37.557), what
// starts it anew (重置普攻, §37.556), a heal on its way (§37.558) and the strikes of a channelled skill (§37.559). The rules are the official
// client's own (docs/research/15-attack-timing-official.md); in battles with their wind-ups: attack-windup.test.js, feedback5-enemy-swing.test.js.
// Run: node --test test/sim/attack-clock.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBattle, chessRec, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { attackDue, clipScale, foeDue, intervalOver, leaveAttack, reachTicks, rescaleClock, resetClock, runClock, startClock, swingPlan, waitTicks } from '../../server/sim/attackClock.js';
import { channelStrikes } from '../../server/sim/content/kits/shared/channel.js';

const F = (s) => Math.round(s * 30);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ''} ${a} vs ${b}`);
const done = (h) => { checkInvariants(h.b); assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0])); };

test('the client\'s tick is a hair shorter than 1/30 s: a wait is the nearest number of ticks (a half counts up), a clip\'s frame n is reached on the next one', () => {
  assert.deepEqual([1, 0.05, 2.85, 1.05, 0.01, 0].map(waitTicks), [30, 2, 86, 32, 1, 1], '1.5, 85.5 and 31.5 ticks count up; at least one');
  assert.deepEqual([16, 0, 32 / 3, 10.5].map(reachTicks), [17, 1, 11, 11]);
});

test('a clip plays faster when the attacks come quicker than it, and slower only as far as the client lets it', () => {
  near(clipScale(1, 0.5), 0.5);
  near(clipScale(1, 2), 1, 'most attacks: never slower');
  near(clipScale(1, 2, 1.5), 1.5);
  near(clipScale(1, 1.2, 1.5), 1.2);
  near(clipScale(1, 2, -1), 2, 'without a limit: it fills the interval');
  near(clipScale(1, 0.5, -1), 0.5);
  near(clipScale(10, 0.2), 0.1, 'never quicker than ten times');
});

test('swingPlan: the strike, the end and whether the attack fills its interval', () => {
  const clip = { dur: 1, hit: 0.5 }, plan = (c, T, ...how) => { const p = swingPlan({ ...clip, ...c }, T, ...how); return [p.wind, p.end, p.full]; };
  assert.deepEqual(plan({}, 1), [16, 30, true]);
  assert.deepEqual(plan({}, 2), [16, 30, false], 'a clip shorter than the interval');
  assert.deepEqual(plan({}, 0.5), [8, 15, true], 'a quicker one');
  assert.deepEqual(plan({ max: -1 }, 2), [31, 60, true], 'slowed down to fill it: the strike is as much later');
  assert.deepEqual(plan({ max: 1.5 }, 2), [23, 45, false]);
  assert.deepEqual(plan({ group: 1 }, 1), [16, 30, false], 'one of a group of abilities: the half tick does not count');
  assert.deepEqual(plan({ fill: 1 }, 2), [16, 60, true], 'an ability without a clip of its own lasts the whole interval');
  assert.deepEqual(plan({ delay: 0.2 }, 2), [6, 30, false], 'a strike of its own time');
  assert.deepEqual(plan({ delay: 0.2, max: -1 }, 2), [12, 60, true], '… in the clip\'s time');
  assert.deepEqual(plan({ delay: 0.2, fill: 1, max: -1 }, 2), [6, 60, true], '… or not');
  assert.deepEqual(plan({ fill: 1, lead: 0.2 }, 2, true), [22, 60, true], 'a begin clip comes before the first attack after a pause');
  assert.deepEqual(plan({ fill: 1, lead: 0.2 }, 2), [16, 60, true], '… only');
  assert.deepEqual(plan({ fill: 1, max: -1, lead: 0.25 }, 1, true), [19, 30, true], '… and shares the interval with it: 7.5 frames × 0.8, then 15 × 0.8');
  assert.deepEqual(plan({ fill: 1, max: -1, lead: 0.25 }, 2, true), [37, 60, true], '… slowed down with it too');
  assert.deepEqual(plan({ then: { dur: 0.8, hit: 0.3 } }, 2, true), [16, 30, false], 'one clip for the first …');
  assert.deepEqual(plan({ then: { dur: 0.8, hit: 0.3 } }, 2), [10, 24, false], '… and another for those that follow at once');
  assert.deepEqual(plan({ loop: 1 }, 1, false, 20), [26, 30, true], 'a clip that runs on by itself, 20 ticks in: its next strike frame');
  assert.deepEqual(plan({ hit: undefined, shot: 0 }, 2), [30, 30 + 1, false], 'no strike frame: waited for in vain, it strikes as the time is up');
  assert.deepEqual(plan({ dur: 2.667, hit: 0.533 }, 2.5), [16, 75, true], 'the data has three decimals of 80 and 16 frames: hurried to 75, it strikes on the 15th (早露 at attack speed 96)');
  assert.deepEqual(plan({ dur: 1.167, hit: 0.5, max: -1 }, 1.4), [19, 42, true], '… as in a clip slowed down: 35 and 15 frames, on the 18th');
  assert.deepEqual(swingPlan(null, 2), { wind: 0, end: 60, full: true }, 'no clip known: it strikes as it starts');
});

/** Each operator with a begin clip before its first attack: its attack time (s), the ticks to its first strike after a pause and to the others'. */
const BEGINS = {
  char_498_inside: [1, 5, 1], char_102_texas: [1.05, 21, 15], char_107_liskam: [1.2, 9, 2], char_263_skadi: [1.5, 29, 27], char_4036_forcer: [1.2, 13, 11],
  char_4211_snhunt: [1.6, 7, 3], char_427_vigil: [1, 9, 9], char_222_bpipe: [1, 14, 10], char_1045_svash2: [1.2, 18, 16], char_4193_lemuen: [2.7, 12, 6],
  char_1041_angel2: [1.3, 12, 8], char_010_chen: [1.3, 20, 12], char_340_shwaz: [1.6, 7, 2], char_362_saga: [1.05, 8, 5], char_1052_kalts2: [2.85, 25, 18],
  char_2014_nian: [1.5, 14, 4], char_4055_bgsnow: [1.6, 15, 5], char_4117_ray: [1.6, 15, 12], char_4121_zuole: [1.2, 18, 15], char_4228_closur: [1, 16, 13],
  char_4244_tocka: [2.1, 6, 2], char_367_swllow: [1, 6, 3], char_133_mm: [1, 9, 2], 'char_279_excu S2': [2.3, 20, 4], 'char_188_helage S3': [1.2, 14, 10],
  'char_2014_nian S2': [1.5, 45, 45], 'char_133_mm S2': [1, 6, 1], char_4194_rmixer: [1.2, 14, 1],
};

test('a begin clip and the attack after it play in one interval: the first strike of every operator that has one', () => {
  const clips = new Map();
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.charId) {
      if (o.attackAnim?.lead) clips.set(o.charId, o.attackAnim);
      for (const [i, c] of Object.entries(o.skillAnims ?? {})) if (c?.lead) clips.set(`${o.charId} S${Number(i) + 1}`, c);
    }
    Object.values(o).forEach(walk);
  };
  for (const dir of ['', 'versions/act1autochess/', 'versions/act3autochess-v3_1_2/']) for (const f of ['chess', 'backups']) {
    walk(JSON.parse(readFileSync(new URL(`../../data/${dir}${f}.json`, import.meta.url), 'utf8')));
  }
  assert.deepEqual([...clips.keys()].sort(), Object.keys(BEGINS).sort());
  for (const [id, [T, first, then]] of Object.entries(BEGINS)) {
    const c = clips.get(id);
    assert.deepEqual([swingPlan(c, T, true).wind, swingPlan(c, T).wind], [first, then], id);
  }
});

/** The clock of one unit alone: the ticks its attacks start in, `T` s apart with the clip `c`, as ai.js updateAlly / updateEnemy run it. */
function starts(T, c, { foe = false, open = false, ticks = 400 } = {}) {
  const u = { atkCd: 0, altCd: 0, atkEnd: -1, atkOpen: open, _cdTick: -1 }, out = [];
  resetClock(u);
  for (let t = 1; t <= ticks; t++) {
    const due = foe ? foeDue(u, t) : attackDue(u, t);
    runClock(u, t);
    if (!due) continue;
    u.atkCd = 0;
    startClock(u, t, T, swingPlan(c, T));
    out.push(t);
  }
  return out.slice(1).map((t, i) => t - out[i]);
}
const every = (gaps, n, msg) => assert.ok(gaps.length > 2 && gaps.every((g) => g === n), `${msg}: ${gaps.slice(0, 6)} (${n})`);

test('from one attack to the next: the nearest number of ticks where the clip fills the interval, else rounded up and one more', () => {
  const clip = { dur: 0.8, hit: 0.4 }, fills = { ...clip, max: -1 };
  every(starts(1, fills), 30, '1 s');
  every(starts(1, clip), 31, '1 s with a clip of 0.8 s');
  every(starts(1.43, fills), 43, '42.9 ticks');
  every(starts(1.43, clip), 44, '42.9 ticks with a short clip');
  every(starts(2.85, fills), 86, '85.5 ticks');
  every(starts(1.348, fills), 40, '40.4 ticks');
  every(starts(1.348, clip), 42, '40.4 ticks with a short clip');
  every(starts(1.348, { ...fills, group: 1 }), 42, 'a group of abilities');
  every(starts(0.5, clip), 15, 'attacks quicker than the clip');
});

test('an enemy with nobody blocking it goes back to walking between two attacks: two ticks more where its clip fills the interval; its blows at a blocker follow at once', () => {
  const fills = { dur: 2, hit: 0.4 }, clip = { dur: 1, hit: 0.4 };
  every(starts(2, fills, { foe: true, open: true }), 62, 'free');
  every(starts(2, fills, { foe: true }), 60, 'at its blocker');
  every(starts(2, clip, { foe: true, open: true }), 61, 'free, a short clip');
  every(starts(2, clip, { foe: true }), 61, 'at its blocker, a short clip');
});

test('… in a battle: an archer and a swordsman, both with a clip as long as the interval', () => {
  for (const [range, gap] of [[3, 62], [0, 60]]) {
    const rec = { ...enemyRec({ key: 'foe', hp: 1e9, atk: 100, bat: 2, speed: 0, ...(range ? { range } : null) }), attackAnim: { clip: 'Attack', dur: 2, hit: 0.4 } };
    const h = makeBattle({
      defs: { chess: { t_wall: chessRec({ id: 't_wall', stats: { maxHp: 1e9, atk: 0 }, skill: null }) }, enemies: { foe: rec } },
      units: [{ chessId: 't_wall', row: 10, col: 6 }], enemies: [{ key: 'foe', pos: range ? [10, 9] : [10, 6] }],
      content: 'none', autoFinish: false, timeLimit: 60, hooks: ['attack'], captureNoisy: true,
    });
    h.run(12);
    const at = h.hooksOf('attack').filter((c) => c.attacker.side === 'enemy').map((c) => F(c.t));
    every(at.slice(1).map((t, i) => t - at[i]), gap, range ? 'archer' : 'swordsman');
    done(h);
  }
});

test('the timer runs whatever happens to the unit; a change of the attack time keeps its progress, not its seconds', () => {
  const u = { atkCd: 0, altCd: 0, atkEnd: -1, _cdTick: 9 };
  startClock(u, 10, 2, swingPlan({ dur: 1, hit: 0.5 }, 2));
  near(u.atkCd, 2 + Math.fround(0.0333333), 'started before the timers ran in this tick: that countdown is not the attack\'s');
  runClock(u, 10);
  for (let t = 11; t <= 40; t++) runClock(u, t);
  leaveAttack(u);   // (cut: the timer stays)
  assert.ok(Math.abs(u.atkCd - 1) < 1e-5 && u.atkEnd === -1);
  u.altCd = 0.6;
  rescaleClock(u, 2, 1);
  assert.ok(Math.abs(u.atkCd - 0.5) < 1e-5 && Math.abs(u.altCd - 0.3) < 1e-9, 'half of it left, as before; that of its other attack too');
  rescaleClock(u, 1, 4);
  assert.ok(Math.abs(u.atkCd - 2) < 1e-4);
  u.atkFixed = true;
  rescaleClock(u, 4, 1);
  assert.ok(Math.abs(u.atkCd - 2) < 1e-4, 'a timer the attack speed does not change (莱伊\'s reload)');
  for (let t = 41; t < 100; t++) runClock(u, t);
  assert.ok(!intervalOver(u, 99) && intervalOver(u, 100), 'over once the countdown of tick 100 has run');
});

test('an attack hurried by a gain in attack speed is still played out', () => {
  const u = { atkCd: 0, altCd: 0, atkEnd: -1, _cdTick: 10 };
  startClock(u, 10, 2, swingPlan({ dur: 1.8, hit: 0.5 }, 2));   // over in tick 64
  for (let t = 11; t <= 40; t++) runClock(u, t);
  rescaleClock(u, 2, 0.4);
  for (let t = 41; t <= 60; t++) runClock(u, t);
  assert.equal(u.atkCd, 0, 'its timer ran out in between');
  assert.deepEqual([60, 63, 64].map((t) => attackDue(u, t)), [false, false, true]);
});

/** An operator with a 1 s clip that strikes 0.5 s into it, every second, and an enemy in range (`op`, `foe`: more of each). */
function duel({ op = {}, foe = {} } = {}) {
  const h = makeBattle({
    defs: { chess: { op: chessRec({ id: 'op', profession: 'SNIPER', rangeGrid: [[0, 0], [0, 1], [0, 2]], attackAnim: { clip: 'Attack', dur: 1, hit: 0.5 }, skill: null, ...op, stats: { atk: 100, bat: 1, maxHp: 1e6, ...op.stats } }) },
      enemies: { e: { ...enemyRec({ key: 'e', hp: 1e9, speed: 0, atk: 0, ...foe }), ...(foe.attackAnim ? { attackAnim: foe.attackAnim } : null) } } },
    units: [{ chessId: 'op', row: 10, col: 4 }], enemies: [{ key: 'e', pos: [10, 6] }], timeLimit: 60, autoFinish: false, captureNoisy: true, hooks: ['attack', 'damaged'], content: 'none',
  });
  const at = (side) => h.hooksOf('attack').filter((c) => c.attacker.side === side).map((c) => F(c.t));
  return { h, b: h.b, u: h.unit('op'), at };
}

test('a change of the attack speed in the middle of a swing leaves its strike and its end where they were; the next attack comes at the new speed', () => {
  const plain = duel(), quick = duel();
  plain.h.run(4);
  quick.h.step(6);
  assert.ok(quick.u.swing);
  quick.b.addBuff(quick.u, { key: 't:fast', mods: { aspd: 100 } });
  quick.h.run(4);
  assert.equal(quick.at('ally')[0], plain.at('ally')[0], 'the same strike');
  every(quick.at('ally').slice(2).map((t, i, l) => t - (i ? l[i - 1] : quick.at('ally')[1])), 15, 'then twice as fast');
  done(quick.h);
});

test('… in a battle: the begin clip before the first attack moves its strike, not the interval', () => {
  const { h, u, at } = duel({ op: { attackAnim: { clip: 'Attack', dur: 1.5, hit: 0.433, fill: 1, max: -1, lead: 0.6 }, stats: { bat: 1.3 } } });   // (陈's)
  h.runUntil(() => !!u.swing, 5);
  const from = h.b.tickCount - 1;   // (the hooks' time is that at the tick's start)
  h.run(6);
  const strikes = at('ally').map((t) => t - from);
  assert.deepEqual(strikes.slice(0, 4), [20, 39 + 12, 78 + 12, 117 + 12]);
  done(h);
});

test('a target that fell and took the field again during the wind-up is another one: the swing misses (空A)', () => {
  const x = duel({ foe: { atk: 100, bat: 2, range: 3, attackAnim: { clip: 'Attack', dur: 2, hit: 1 } } }), { h, b, u } = x;
  h.step();
  const foe = h.enemy();
  h.runUntil(() => !!foe.swing, 5);
  const due = foe.swing.at;
  h.step(5);
  assert.ok(foe.swing.targets.includes(u));
  u.deploySeq += 1;   // (what a knock-out and a redeployment within the wind-up leave: the same object, another deployment)
  h.runUntil(() => b.tickCount > due, 5);
  assert.equal(x.at('enemy').length, 0, 'no strike at the new one');
  assert.ok(!foe.swing || foe.swing.at > due);
  h.run(3);
  assert.equal(x.at('enemy')[0], due + 2 + 31, 'the next swing as soon as it is back to walking, with its whole wind-up');
  done(h);
});

test('a clip that runs on by itself (`loop`) begins with the deployment: every strike on its strike frame', () => {
  const { h, b, u, at } = duel({ op: { attackAnim: { clip: 'Loop', dur: 1, hit: 0.5, fill: 1, loop: 1 } } });
  h.step(47);
  b.retreat(u, { reason: 'retreat' });
  h.step(8);
  const before = at('ally').length;
  assert.ok(b.redeploy(u));
  const from = b.tickCount;
  assert.equal(u.loopAt, from);
  h.run(4);
  const strikes = at('ally').slice(before);
  assert.ok(strikes.length >= 3 && strikes.every((t) => (t - from) % 30 === 16), `${strikes.map((t) => t - from)}: frame 15 of the clip, a tick later`);
  done(h);
});

/** An operator that strikes 0.5 s into a 1 s clip every 3 s; its skill lasts 4 s; an enemy in range. */
function moded(restarts) {
  const h = makeBattle({
    defs: { chess: { op: chessRec({ id: 'op', profession: 'SNIPER', rangeGrid: [[0, 0], [0, 1], [0, 2]], stats: { atk: 100, bat: 3 }, attackAnim: { clip: 'Attack', dur: 1, hit: 0.5 },
      skill: { index: 1, spCost: 10, initSp: 0, spType: 'INCREASE_WITH_TIME', duration: 4 }, ...(restarts == null ? {} : { skillRestarts: restarts }) }) },
    enemies: { e: enemyRec({ key: 'e', hp: 1e7, speed: 0, atk: 0 }) } },
    units: [{ chessId: 'op', row: 10, col: 4 }], enemies: [{ key: 'e', pos: [10, 6] }], flags: { startOpCooldown: 0 }, timeLimit: 60,
    kits: { op: () => ({ skill: { trigger: 'NEVER', kind: 'duration' } }) }, hooks: ['attack', 'skillStart', 'skillEnd'], captureNoisy: true, autoFinish: false,
  });
  const u = h.unit('op'), at = () => h.hooksOf('attack').filter((c) => c.attacker === u).map((c) => F(c.t));
  h.runUntil(() => at().length === 1, 5);
  h.step(30);   // the attack is over, two thirds of its interval to come
  u.skill.gainSp(999);
  assert.ok(u.skill.activate('test'));
  h.run(12);
  done(h);
  const on = F(h.hooksOf('skillStart')[0].t), off = F(h.hooksOf('skillEnd')[0].t), all = at();
  return { on, off, first: all[0], next: all.find((t) => t > on), after: all.find((t) => t > off) };
}

test('重置普攻: a skill that switches the operator\'s mode begins its attack anew as it starts and as it ends; any other leaves the interval running (§37.556)', () => {
  const none = moded({}), both = moded({ 1: 3 }), end = moded({ 1: 2 });
  assert.equal(none.next - none.first, 91, 'the interval of 3 s goes on under the skill');
  assert.ok(both.next - both.on >= 16 && both.next - both.on <= 17, `the first attack of the mode winds up at once: ${both.next - both.on} ticks after its start`);
  assert.ok(both.after - both.off >= 16 && both.after - both.off <= 17, `… and the first one after it: ${both.after - both.off}`);
  assert.equal(end.next - end.first, 91, 'only as it ends');
  assert.ok(end.after - end.off <= 17);
});

test('a heal attack flies too: the heal and `healLanded` come with it, as part of the attack it left with (§37.558)', () => {
  const h = makeBattle({
    defs: { chess: {
      med: chessRec({ id: 'med', profession: 'MEDIC', rangeGrid: [[0, 0], [0, 1], [0, 2], [0, 3]], stats: { atk: 100, bat: 3 }, attackAnim: { clip: 'Attack', dur: 1, hit: 0.5, shot: 5 }, skill: null }),
      hurt: chessRec({ id: 'hurt', stats: { maxHp: 1e4, atk: 0 }, skill: null }),
    }, enemies: {} },
    units: [{ chessId: 'med', row: 10, col: 3 }, { chessId: 'hurt', row: 10, col: 6 }], content: 'none', autoFinish: false, timeLimit: 30,
    hooks: ['attack', 'heal'], captureNoisy: true,
  });
  const med = h.unit('med'), hurt = h.unit('hurt'), landed = [];
  h.b.on('healLanded', (c) => landed.push({ ...c, tick: h.b.tickCount }));
  h.step();
  hurt.hp = 100;
  h.run(2.5);
  const swung = h.hooksOf('attack').filter((c) => c.attacker === med), healed = h.hooksOf('heal').filter((c) => c.source === med);
  assert.equal(swung.length, 1);
  const way = F(healed[0].t) - F(swung[0].t);
  assert.ok(way >= 18 && way <= 19, `three tiles at five a second: ${way} ticks`);
  assert.deepEqual([landed.length, landed[0].healer, landed[0].target, landed[0].amount, landed[0].isSkill, landed[0].mark], [1, med, hurt, 100, false, null]);
  assert.equal(landed[0].attackId, swung[0].attackId, 'the id of its attack');
  assert.equal(F(healed[0].t), landed[0].tick);
  assert.ok(h.eventsOf('atk').some((e) => e[1] === med.id && Math.abs(e[4] - 0.6) < 1e-9), 'the page is told how long it flies');
  done(h);
});

test('channelStrikes: the first after its delay (or on the strike frame of the opening clip), then one every `every` s until less than `tail` s are left (§37.559)', () => {
  const ticks = (how) => { const strike = channelStrikes(how), out = []; for (let t = 1; t <= F(how.duration); t++) if (strike()) out.push(t); return out; };
  assert.deepEqual(ticks({ delay: 0.4, every: 1, duration: 5 }), [12, 42, 72, 102, 132]);
  assert.deepEqual(ticks({ delay: 0.4, every: 1, tail: 0.7, duration: 5 }), [12, 42, 72, 102, 132], '1.6 s left at the fourth: one more');
  assert.deepEqual(ticks({ delay: 0.4, every: 1, tail: 1.7, duration: 5 }), [12, 42, 72, 102], '… or not');
  assert.deepEqual(ticks({ hit: 0.4, every: 1, duration: 3 }), [13, 43, 73], 'frame 12 of a clip: the 13th tick');
});
