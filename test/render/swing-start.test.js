// test/render/swing-start.test.js — DESIGN §37.557: the sim tells when a wound-up attack starts (['swing', id, target, kind, s, area?]),
// the page plays its clip from the first frame at the client's speed, its strike frame on the strike; the look-ahead leaves that attack's
// 'atk' alone. Real manifest entries, headless fake PIXI (test/render/fakepixi.js).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakePixi } from './fakepixi.js';
import { createWindUpLookahead } from '../../public/js/render/app/windup.js';
import { attackRateEvents } from '../../public/js/render/attackRate.js';
import { isCosmeticEvent } from '../../public/js/render/interp.js';
import { firstAttackBeginModesOf } from '../../public/js/render/attackVariety.js';
import { swingPlan } from '../../server/sim/attackClock.js';
import { TICK } from '../../server/sim/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8'));

let fake, SpineActor;
before(async () => {
  fake = installFakePixi();
  ({ SpineActor } = await import('../../public/js/render/spine.js'));
});
after(() => fake.restore());

function actor(entry, charId = null) {
  const a = new SpineActor({ animations: Object.keys(entry.animations).map((name) => ({ name })) }, entry);
  a.clipPerAttack = !charId;
  if (charId) a.setVariety(null, 1, { beginModes: firstAttackBeginModesOf(charId) });
  a.setBase('idle');
  return a;
}
const track = (a) => a.spine.state.tracks[0];
// (the fake skeleton plays nothing by itself: its track moves here)
const run = (a, s, dt = 1 / 60) => { for (let t = 0; t < s - 1e-9; t += dt) { track(a).trackTime += dt * track(a).timeScale; a.update(dt); } };

test('an enemy whose clip fills its interval lifts its weapon all the way to the strike (破胄之锤)', () => {
  const id = Object.keys(ASSETS.enemies).find((k) => ASSETS.enemies[k].spine?.anims?.timing?.Default?.blocked?.max === -1
    && ASSETS.enemies[k].spine.hits?.[ASSETS.enemies[k].spine.anims.attack?.loop]);
  const entry = ASSETS.enemies[id].spine, loop = entry.anims.attack.loop, dur = entry.animations[loop], hit = entry.hits[loop][0], T = dur * 2;
  const a = actor(entry);
  a.blockedNow = () => true;
  const lead = swingPlan({ dur, hit, max: -1 }, T).wind * TICK;
  assert.ok(lead > hit * 1.9, 'twice as slow');
  assert.ok(a.windUp(T, lead, false, true), id);
  assert.equal(a.current, loop);
  assert.equal(track(a).trackTime, 0, 'from its first frame');
  run(a, lead);
  assert.ok(Math.abs(track(a).trackTime - hit) < 0.03, `${track(a).trackTime} on the strike frame ${hit}`);
  const playing = track(a);
  a.attack(T);
  assert.equal(track(a), playing, 'its strike goes on with the clip');
  assert.ok(Math.abs(track(a).timeScale - 0.5) < 1e-9);
});

test('a clip the client plays faster than it was made is shown so, its strike frame on the strike (深池逐火战士, 1.4 times)', () => {
  const entry = ASSETS.enemies.enemy_1288_duskls.spine, loop = entry.anims.attack.loop, dur = entry.animations[loop], hit = entry.hits[loop][0], T = 3;
  assert.equal(entry.anims.timing.speed[loop], 1.4);
  const a = actor(entry), lead = swingPlan({ dur: dur / 1.4, hit: hit / 1.4 }, T).wind * TICK;
  assert.ok(a.windUp(T, lead, false, true));
  run(a, lead);
  assert.ok(Math.abs(track(a).trackTime - hit) < 0.04, `${track(a).trackTime} vs ${hit}`);
  a.attack(T);
  assert.ok(Math.abs(track(a).timeScale - 1.4) < 1e-9);
});

test('德克萨斯: her first attack after a pause plays the begin clip, the others do not — as the strike time says', () => {
  const entry = ASSETS.chars.char_102_texas.spine.front, T = 1.05, loop = entry.anims.attack.loop;
  const c = { dur: entry.animations[loop], hit: entry.hits[loop][0], fill: 1, max: -1, lead: entry.animations.Attack_Start };
  const a = actor(entry, 'char_102_texas');
  const first = swingPlan(c, T, true).wind * TICK, then = swingPlan(c, T, false).wind * TICK;
  assert.ok(first > then);
  assert.ok(a.windUp(T, first, false, true));
  assert.equal(a.current, 'Attack_Start');
  run(a, first);
  assert.equal(a.current, loop);
  assert.ok(Math.abs(track(a).trackTime - c.hit) < 0.04, `${track(a).trackTime} vs ${c.hit}`);
  a.attack(T);
  run(a, T - first);
  assert.ok(a.windUp(T, then, false, true), 'a swing may start over the last one\'s recovery');
  assert.equal(a.current, loop, 'no begin clip in a row of attacks');
  run(a, then);
  assert.ok(Math.abs(track(a).trackTime - c.hit) < 0.04);
});

test('萨卡兹大剑手: the attacks that follow one another play the clip without its start', () => {
  const entry = ASSETS.enemies.enemy_1010_demon.spine;
  const a = actor(entry);
  a.blockedNow = () => true;
  assert.ok(a.windUp(3, 0.6, false, true));
  assert.equal(a.current, entry.anims.attack.loop);
  run(a, 0.6); a.attack(3); run(a, 0.1);
  assert.ok(a.windUp(3, 0.4, false, true));
  assert.equal(a.current, 'Attack_NoPre');
  run(a, 0.4); a.attack(3); run(a, 6);
  assert.ok(a.windUp(3, 0.6, false, true));
  assert.equal(a.current, entry.anims.attack.loop, 'after a pause: the whole clip again');
});

test('a loop the client lets run on by itself is not started over by its attacks (安洁莉娜 S3)', () => {
  const entry = ASSETS.chars.char_291_aglina.spine.front;
  const a = actor(entry, 'char_291_aglina');
  a.setSkillIndex(2);
  a.setSkill(true);   // (its Begin, the loop queued behind it: skill-loop-hold.test.js)
  assert.equal(entry.anims.timing.S3.attack.loop, 1);
  const playing = track(a);
  assert.equal(a.windUp(0.5, 0.2, false, true), false);
  a.attack(0.5);
  assert.equal(track(a), playing);
});

test('the look-ahead: a swing told by the sim winds up once, its strike\'s events are its own; a cut one and a cast slot are not', () => {
  const calls = [], woundUp = new WeakSet(), casts = [];
  const view = { actor: { windCastLeft: 0.7 }, windUp: (lead, kind, slot, iv, target, area, now = false) => { calls.push([+lead.toFixed(3), slot, now, area]); return true; } };
  const la = createWindUpLookahead({ views: new Map([[1, view]]), woundUp, castStart: (v, t, k, o) => casts.push(o) });
  const queue = (evs) => ({ forEachUpcoming: (from, to, fn) => { for (const [t, e] of evs) if (t > from && t <= to) fn(e, t); } });
  const swing = ['swing', 1, 2, 'arrow', 0.5], hits = [['atk', 1, 2, 'arrow', 0.2], ['atk', 1, 3, 'arrow', 0.4]];
  const later = ['atk', 1, 2, 'arrow', 0.2];
  // the swing and its strike are both still queued: the look-ahead starts nothing
  la.run(queue([[1, swing], [1.5, hits[0]], [1.5, hits[1]]]), 0.9);
  assert.deepEqual(calls, []);
  la.swing(swing, 1);
  assert.deepEqual(calls, [[0.5, null, true, false]]);
  assert.deepEqual(casts, [{ skip: 0, left: 0.7 }]);
  la.run(queue([[1.5, hits[0]], [1.5, hits[1]], [2.4, later]]), 1.3);
  assert.ok(woundUp.has(hits[0]) && woundUp.has(hits[1]), 'every target\'s event of that strike');
  assert.equal(calls.length, 2, 'an attack no swing announced is wound up as before');
  assert.equal(calls[1][2], false);
  assert.ok(woundUp.has(later));
  // the strike turns out to be a skill's: its slot's clip takes over
  const struck = ['atk', 1, 2, 'enemy', 0];
  la.swing(['swing', 1, 2, 'enemy', 0.5], 5);
  la.run(queue([[5.5, ['cast', 1, 0]], [5.5, struck]]), 5.3);
  assert.deepEqual(calls.at(-1).slice(1, 3), [0, false]);
});

test('its interval is known before a swing starts, and a stale swing may be dropped', () => {
  const swing = ['swing', 1, 2, 'arrow', 0.5], rate = ['rate', 1, 0.8];
  assert.deepEqual(attackRateEvents([swing, rate]), [rate, swing]);
  assert.equal(isCosmeticEvent(swing), true);
});
