// test/kits/summon-forms.test.js — a summon plays, and strikes with, the clips of the mode it is in in the official client
// (DESIGN §37.549): the kits name the mode (`unit.form`, kits/shared/forms.js), render/summonModes.js has the clips, the data the
// strike frames (`formAnims`), ai.js allyClip swings with them. The client side: test/render/summon-modes.test.js.
// Run: node --test test/kits/summon-forms.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { allyWindup, strikeFrames } from '../../server/sim/ai.js';
import { unitInfo } from '../../server/sim/snapshot.js';
import { SUMMON_MODES } from '../../public/js/render/summonModes.js';

const ENEMIES = {
  enemy_tank: enemyRec({ key: 'enemy_tank', hp: 1e9, speed: 0, mass: 0, atk: 0 }),
  enemy_weak: enemyRec({ key: 'enemy_weak', hp: 1, speed: 0, mass: 0, atk: 0 }),
};
/** A tier-5 自选 operator on (10, 3) with skill `skillIndex`, and summon pieces [token id, row, col, dir]. */
function field(charId, skillIndex, pieces = [], enemies = []) {
  const h = makeBattle({
    defs: { enemies: ENEMIES }, timeLimit: 600, autoFinish: false, seed: 5, flags: { dpPerSec: 0, dpMax: 999, dpInit: 99 }, captureNoisy: true, hooks: ['deploy', 'death'],
    units: [{ uid: 1, diy: { slot: 'chess_char_5_diy1_a', charId, skillIndex }, row: 10, col: 3 },
      ...pieces.map(([tokenId, row, col, dir], i) => ({ uid: 10 + i, kind: 'token', tokenId, ownerUid: 1, row, col, dir: dir ?? 'RIGHT' }))],
    enemies,
  });
  h.step();
  return { h, u: h.unit(1), ts: h.b.allyUnits.filter((a) => a.kind === 'token') };
}
/** What the client has been told of `u`'s mode. */
const told = (h, u) => h.eventsOf('fx').filter((e) => e[4]?.id === u.id && 'form' in (e[4] ?? {})).map((e) => e[4].form);
/** The frames of `u`'s next wind-up with a clip that strikes on frame `hit` of `dur`. */
const frames = (u, hit, dur) => strikeFrames(hit / 30, dur / 30, u.s.interval);
const cast = (h, u) => { u.skill.gainSp(9999); assert.ok(u.skill.active || u.skill.activate('test', { free: true })); h.step(); };
const done = (h) => { checkInvariants(h.b); assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0])); };

test('凯尔希\'s Mon3tr attacks with Skill during her S2 and Skill_2 during her S3, with Attack otherwise', () => {
  for (const [slot, form, hit, dur] of [[1, 'S2', 11, 30], [2, 'S3', 20, 38]]) {
    const { h, u, ts: [m] } = field('char_003_kalts', slot, [['token_10002_kalts_mon3tr', 10, 4]]);
    assert.deepEqual([m.form, allyWindup(h.b, m)], [null, frames(m, 7, 28)]);
    cast(h, u);
    assert.deepEqual([m.form, allyWindup(h.b, m)], [form, frames(m, hit, dur)], form);
    assert.ok(h.runUntil(() => !u.skill.active, 60));
    h.step(2);
    assert.deepEqual([m.form, told(h, m)], [null, [form, null]], `${form}: over`);
    done(h);
  }
});

test('傀影\'s 镜中虚影 has his skill\'s attack clip (S2) or landing (S3) from its deployment on', () => {
  for (const [slot, form, hit, dur] of [[0, null, 8, 26], [1, 'S2', 12, 27], [2, 'S3', 8, 26]]) {
    const { h, ts: [t] } = field('char_250_phatom', slot, [['token_10007_phatom_twin', 12, 4]]);
    assert.deepEqual([t.form, unitInfo(t).form, allyWindup(h.b, t)], [form, form ?? undefined, frames(t, hit, dur)], `S${slot + 1}`);
    assert.deepEqual(told(h, t), [], 'known as it lands: nothing to tell later');
    done(h);
  }
});

test('令\'s “弦惊”: the 高级形态 has a body and an attack of its own; the one it takes in leaves with Die_Skill', () => {
  const { h, ts } = field('char_2023_ling', 2, [['token_10020_ling_soul3', 10, 4], ['token_10020_ling_soul3', 10, 5]]);
  const big = ts.find((t) => t.alive), gone = ts.find((t) => !t.alive);
  assert.ok(big && gone && big.mem.lingAdvanced, 'merged at the deployment');
  assert.deepEqual([big.form, allyWindup(h.b, big)], ['Evolution', frames(big, 15, 50)]);
  assert.deepEqual([told(h, big), told(h, gone), gone.form], [['Evolution'], ['Absorbed', null], null]);
  h.b.kill(big, null);
  assert.equal(big.form, null, 'a basic one when it comes back');
  done(h);
});

test('电弧: 桑特拉 fights in another stance during her S3, 赛柯 only stands so during her S2; one deployed meanwhile too', () => {
  const a = field('char_4195_radian', 2, [['token_10053_radian_tower3', 10, 4]]);
  // §37.557: both clips strike 0.1 s in (the client's `_preDelay`; 2.6 frames at her interval), not on the spine hit frame
  assert.deepEqual([a.ts[0].form, allyWindup(a.h.b, a.ts[0])], [null, 2]);
  cast(a.h, a.u);
  assert.deepEqual([a.ts[0].form, allyWindup(a.h.b, a.ts[0])], ['S3', 2]);
  assert.ok(a.h.runUntil(() => !a.u.skill.active, 60));
  assert.deepEqual([a.ts[0].form, told(a.h, a.ts[0])], [null, ['S3', null]]);
  done(a.h);
  const b = field('char_4195_radian', 1, [['token_10052_radian_tower2', 10, 4]]);
  cast(b.h, b.u);
  assert.equal(b.ts[0].form, 'S2');
  done(b.h);
  const c = field('char_4195_radian', 0, [['token_10051_radian_tower1', 10, 4]]);   // 戴乌 has one set of clips
  cast(c.h, c.u);
  assert.deepEqual([c.ts.length, c.ts[0].form, told(c.h, c.ts[0])], [1, null, []]);
  // down again while the skill runs: in the stance at once
  const d = field('char_4195_radian', 2, [['token_10053_radian_tower3', 10, 4]]);
  d.h.b.retreat(d.ts[0], { reason: 'retreat' });
  cast(d.h, d.u);
  assert.equal(d.ts[0].form, null);
  assert.ok(d.h.b.redeploy(d.ts[0], { free: true }));
  assert.equal(d.ts[0].form, 'S3');
});

test('鸿雪\'s “打字机” deployed facing down has the set for that; its timing is the same', () => {
  for (const [dir, form] of [['DOWN', 'Down'], ['RIGHT', null], ['UP', null]]) {
    const { h, ts: [t] } = field('char_4055_bgsnow', 2, [['token_10026_bgsnow_subbow', 11, 4, dir]]);
    assert.deepEqual([t.form, unitInfo(t).form], [form, form ?? undefined], dir);
    done(h);
  }
});

test('死芒: her S3\'s special form lands with its own body, the 悲叹的仆役 after it are the ordinary ones', () => {
  const { h, u } = field('char_450_necras', 2);
  const knockOut = (pos) => { const e = h.spawn('enemy_weak', { pos }); h.step(); h.b.kill(e, null); };
  knockOut([10, 5]);
  const skels = () => (u.mem.necras?.skels ?? []).filter((s) => s.alive);
  assert.ok(h.runUntil(() => skels().length >= 1, 10));
  knockOut([10, 6]);
  assert.ok(h.runUntil(() => skels().length >= 2, 10));
  const [big, small] = skels();
  assert.deepEqual([big.form, unitInfo(big).form, allyWindup(h.b, big)], ['Dragon', 'Dragon', frames(big, 17, 60)]);
  assert.deepEqual([small.form, unitInfo(small).form, allyWindup(h.b, small)], [null, undefined, frames(small, 15, 60)]);
  assert.deepEqual(told(h, big), [], 'known as it lands');
  done(h);
});

test('娜斯提\'s “质检专员” works while her S1 runs; 机械师\'s 结构性原理 leaves and lands with the charge\'s clips', () => {
  const n = field('char_4212_nasti', 0, [['token_10059_nasti_nstdef', 10, 4]]);
  assert.equal(n.ts.length, 1);
  cast(n.h, n.u);
  assert.equal(n.ts[0].form, 'S1');
  n.u.skill.end('test');
  n.h.step(2);
  assert.deepEqual([n.ts[0].alive, n.ts[0].form, told(n.h, n.ts[0])], [true, null, ['S1', null]]);
  const m = field('char_4230_mcnist', 2, [['token_10069_mcnist_mcgraf', 10, 4]]);
  const seen = [];
  m.h.b.on('death', (c) => { if (c.unit === m.ts[0]) seen.push(['off', c.unit.form]); });
  m.h.b.on('deploy', (c) => { if (c.unit === m.ts[0]) seen.push(['on', c.unit.form]); });
  cast(m.h, m.u);
  assert.ok(m.h.runUntil(() => seen.length >= 2, 3));
  assert.deepEqual([seen, m.ts[0].form, told(m.h, m.ts[0])], [[['off', 'Rush'], ['on', 'Rush']], null, ['Rush', null]]);
  done(m.h);
});

test('every mode of the table is one a kit names', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../../server/sim/content/kits/ops/', import.meta.url);
  const kits = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), 'utf8'));
  for (const [id, modes] of Object.entries(SUMMON_MODES)) {
    const own = kits.filter((s) => s.includes(id));
    assert.ok(own.length, id);
    for (const form of Object.keys(modes)) assert.ok(own.some((s) => s.includes(`'${form}'`)), `${id} ${form}`);
  }
});
