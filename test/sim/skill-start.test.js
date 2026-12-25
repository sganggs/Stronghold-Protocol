// test/sim/skill-start.test.js — how a skill that lasts starts (DESIGN §37.550): one the official client starts with a clip of its own
// (data `skillLeads`) runs from the end of that clip on; one it opens with a cast (`skillCasts[].opens`) runs from the cast on, its
// attacks wait for the clip.
// Run: node --test test/sim/skill-start.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeBattle, chessRec, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { castClipsOf } from '../../server/plugins/officialUnitBuilder.js';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';

const F = (s) => Math.round(s * 30);
after(() => setGameData(null));

/** An operator on (10, 4), its attack every 1 s striking on frame 9 (+1), an enemy in range; its skill is `spec`. */
function field(spec, rec = {}, { sp = 0 } = {}) {
  const h = makeBattle({
    defs: { chess: { op: chessRec({ id: 'op', profession: 'SNIPER', attackKind: 'ranged', projectile: 'none', rangeGrid: [[0, 0], [0, 1], [0, 2]], stats: { atk: 100, bat: 1 },
      skill: { index: 1, spCost: 10, initSp: sp, spType: 'INCREASE_WITH_TIME', duration: 3 }, attackAnim: { clip: 'Attack', dur: 1, hit: 0.3 }, ...rec }) },
    enemies: { e: enemyRec({ key: 'e', hp: 1e7, speed: 0, atk: 0, def: 0, res: 0 }) } },
    units: [{ chessId: 'op', row: 10, col: 4 }], enemies: [{ key: 'e', pos: [10, 6] }], flags: { startOpCooldown: 0 }, timeLimit: 60,
    kits: { op: () => ({ skill: { trigger: 'NEVER', ...spec } }) }, hooks: ['attack', 'skillStart', 'skillEnd', 'spGain'], captureNoisy: true, autoFinish: false,
  });
  const u = h.unit('op');
  h.step();
  return { h, u, attacks: () => h.hooksOf('attack').filter((c) => c.attacker === u).map((c) => F(c.t)) };
}
const cast = ({ h, u }) => { u.skill.gainSp(999); assert.ok(u.skill.activate('test')); return F(h.b.time); };
// (a mode of its own, as most skills that last have: its attack begins anew with it, §37.556)
const ANEW = { skillRestarts: { 1: 1 } }, LEAD = { skillLeads: { 1: 0.5 }, ...ANEW };

test('the start clip: the SP is spent and the clip shown at the cast; no attack and no SP under it; the skill, its mods and its time start at its end', () => {
  for (const kind of ['duration', 'toggle', 'ammo']) {
    const x = field({ kind, ...(kind === 'ammo' ? { ammo: 3 } : {}), mods: { atkPct: 1 } }, LEAD), { h, u } = x;
    const t0 = cast(x);
    assert.deepEqual([u.skill.active, !!u.skill.cast?.windup, u.skill.sp, u.skill.activations, u.s.atk], [false, true, 0, 1, 100], kind);
    assert.deepEqual(h.eventsOf('skill').map((e) => e.slice(2)), [[1]], 'the client plays it from now on');
    h.step(14);
    assert.deepEqual([u.skill.active, u.skill.sp, x.attacks()], [false, 0, []], kind);
    assert.equal(h.begun(u), true);
    const on = F(h.hooksOf('skillStart')[0].t);
    assert.deepEqual([on - t0, u.s.atk, F(u.skill.lastStart)], [15, 200, on], `${kind}: 15 frames later`);
    h.run(4);
    assert.equal(x.attacks()[0], on + 10, `${kind}: the first attack winds up then`);
    if (kind === 'duration') assert.equal(F(h.hooksOf('skillEnd')[0].t) - on, 90, 'its 3 s count from there');
    checkInvariants(h.b);
  }
});

test('a kit\'s own `windup` takes its place; a skill that starts with the deployment has none; another skill\'s clip is not its', () => {
  const own = field({ kind: 'duration', windup: 0.2 }, LEAD), t0 = cast(own);
  own.h.begun(own.u);
  assert.equal(F(own.u.skill.lastStart) - t0, 6);
  const none = field({ kind: 'duration', windup: 0 }, LEAD);
  cast(none);
  assert.ok(none.u.skill.active);
  const deploy = field({ kind: 'duration', activateOnDeploy: true, spCost: 0, spType: 'none' }, LEAD);
  assert.ok(deploy.u.skill.active && !deploy.u.skill.cast);
  const other = field({ kind: 'duration' }, { skillLeads: { 0: 0.5 } });
  cast(other);
  assert.ok(other.u.skill.active);
});

test('a skill opened with a cast of its own runs from the cast on; its first attack winds up when the clip is over', () => {
  const OPENS = { skillCasts: { 1: { dur: 0.8, hits: [0.4], own: 1, by: 'clip', opens: 1 } }, ...ANEW };
  const x = field({ kind: 'duration', mods: { atkPct: 1 } }, OPENS), t0 = cast(x);
  assert.deepEqual([x.u.skill.active, x.u.skill.holding, x.u.s.atk], [true, true, 200]);
  x.h.run(4);
  assert.equal(x.attacks()[0] - t0, 25 + 10);
  const ran = F(x.h.hooksOf('skillEnd')[0].t) - t0;
  assert.ok(ran === 89 || ran === 90, `its 3 s from the cast (${ran})`);   // (cast between two ticks)
  // a swing under way is not made; SkillSpec `hold` says otherwise
  const y = field({ kind: 'duration' }, OPENS);
  assert.ok(y.h.runUntil(() => y.u.swing, 2));
  const t1 = cast(y);
  y.h.run(2);
  assert.equal(y.attacks()[0] - t1, 35);
  const z = field({ kind: 'duration', hold: 0 }, OPENS), t2 = cast(z);
  z.h.run(1);
  assert.equal(z.attacks()[0] - t2, 10);
  // the clip it attacks with is no opening (望 S3), nor is one that takes an attack's place
  const of = (role) => castClipsOf({ anims: { skills: { 0: role } }, animations: { A: 1, B: 0.2 }, hits: { A: [0.5] } }).skillCasts[0].opens;
  assert.deepEqual([of({ kind: 'hold', loop: 'B', timing: { clip: 'A', own: 1 } }), of({ kind: 'cast', loop: 'A', timing: { clip: 'A' } }), of({ kind: 'attack', loop: 'B', begin: 'A', timing: { clip: 'A', own: 1 } })],
    [undefined, undefined, 1]);
});

// The start clip of every skill of the six versions, in frames (the official client's `_beginAnim`): a row that moves means the
// clip table or a skeleton changed. 方舟测评 has frame charts for those marked *: 赤刃明霄陈 6, 黍 5, 贝洛内 5, 可露希尔 10 / 13, 新约能天使 17,
// 克莱门莎 18 / 6, 冻河 24, 莫菲丝 12, 谬因 4, 凯尔希·思衡托 22 (their kits keep the chart's number where it differs).
const LEADS = {
  1: '伺夜3', 3: '假日威龙陈1 假日威龙陈2 假日威龙陈3 吉星1 吉星2', 4: '忍冬3 凛御银灰3 嵯峨3',
};
test('the start clips of the roster: 157 skills; nobody has one longer than 1.5 s', () => {
  const seen = {};
  for (const v of ['', 'act3autochess-v3_1_1', 'act1autochess-v1_1', 'act2autochess-v2_1', 'act1autochess', 'act3autochess-v3_1']) {
    const data = loadData(fileURLToPath(new URL(`../../data${v ? `/versions/${v}` : ''}`, import.meta.url)), { log: { warn() {}, error() {}, info() {}, log() {} } });
    const src = new DataSource(data);
    for (const [id, c] of Object.entries(data.chess)) for (const [i, s] of Object.entries(src.getChess(id)?.skillLeads ?? {})) seen[`${c.name}${Number(i) + 1}`] = F(s);
    for (const u of Object.values(data.backups?.units ?? {})) for (const [i, s] of Object.entries(u.skillLeads ?? {})) seen[`${u.name}${Number(i) + 1}`] = F(s);
  }
  const by = {};
  for (const [k, n] of Object.entries(seen)) (by[n] ??= []).push(k);
  assert.equal(Object.keys(seen).length, 157);
  assert.ok(Math.max(...Object.keys(by).map(Number)) <= 45);
  for (const [n, list] of Object.entries(LEADS)) assert.deepEqual(by[n].sort(), list.split(' ').sort(), `${n} frames`);
  for (const [k, n] of Object.entries({ 赤刃明霄陈1: 6, 黍3: 5, 贝洛内2: 5, 可露希尔2: 10, 可露希尔3: 15, 新约能天使2: 16, 克莱门莎2: 18, 克莱门莎3: 6, 冻河3: 24, 莫菲丝3: 12, 谬因1: 5, '凯尔希·思衡托2': 20, 死芒3: 22, 煌2: 42, 赫德雷3: 45 })) {
    assert.equal(seen[k], n, k);
  }
});
