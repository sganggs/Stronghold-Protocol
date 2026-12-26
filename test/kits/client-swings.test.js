// test/kits/client-swings.test.js — skill attacks that swing on the official client's own ability of the skill (data `skillAnims`; docs/research/15):
// the ticks from the start of the swing to its strike, on the board, at attack speed 100 and 50.
// Run: node --test test/kits/client-swings.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { loadData } from '../../server/data.js';
import { attackWindup } from '../../server/sim/ai.js';
import { DataSource, normalizeEnemy } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';

const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
const VERSIONS = ['', '/versions/act3autochess-v3_1_2', '/versions/act1autochess'];
const DATA = VERSIONS.map((v) => loadData(fileURLToPath(new URL(`../../data${v}`, import.meta.url)), { log: QUIET }));
after(() => setGameData(null));

/** The operator called `name` with skill `s` (1-based) on (10, 5) facing right, one still enemy `at` tiles in front of it. */
function field(name, s, { aspd = 100, at = 1 } = {}) {
  for (const base of DATA) {
    const chessId = Object.keys(base.chess).find((k) => k.endsWith('_a') && base.chess[k].name === name);
    const own = Object.keys(base.backups?.units ?? {}).find((k) => base.backups.units[k].name === name);
    if (!chessId && !own) continue;
    setGameData(base);
    const slot = Object.keys(base.backups?.diy?.slots ?? {}).find((k) => base.backups.diy.slots[k].tier >= 5);
    const data = new DataSource({ ...base, enemies: { ...base.enemies, still: enemyRec({ key: 'still', hp: 1e9, speed: 0, atk: 0 }) } });
    const unit = chessId ? { chessId, skillIndex: s - 1 } : { diy: { slot, charId: own, skillIndex: s - 1 } };
    const h = makeBattle({ seed: 3, data, autoFinish: false, timeLimit: 90, units: [{ uid: 1, row: 10, col: 5, ...unit }], enemies: [{ key: 'still', pos: [10, 5 + at] }] });
    const u = h.unit(1);
    h.step();
    if (aspd !== 100) h.b.addBuff(u, { key: 't:slow', persist: true, mods: { aspd: aspd - 100 } });
    return { h, u };
  }
  throw new Error(`${name}: in no version`);
}

/** Its first swing with the skill on. */
function skillSwing(name, s, opts) {
  const { h, u } = field(name, s, opts);
  h.run(0.5);
  for (let i = 0; i < 600; i++) {
    if (!u.skill.active) u.skill.gainSp(1e4, 'test');
    u.hp = u.s.maxHp / 2;   // (somebody to heal)
    const before = u.swing;
    h.step();
    if (u.swing && u.swing !== before && u.skill.active) return { h, u, swing: u.swing };
  }
  throw new Error(`${name} S${s}: no swing`);
}

const frames = (rows) => Object.fromEntries(rows.map(([name, s, opts]) => [`${name} S${s}`, [100, 50].map((aspd) => skillSwing(name, s, { ...opts, aspd }).swing.wind).join(' / ')]));

test('a skill in place of one attack strikes in the time of its own ability, not of the ordinary attack whose clip it plays (ReplacementSkill `_maxAnimScale`, `_animKey`)', () => {
  assert.deepEqual(frames([['能天使', 1], ['煌', 1], ['杰克', 1], ['录武官', 1], ['蓝毒', 1], ['银灰', 1], ['暴行', 1], ['帕拉斯', 1], ['瑕光', 1], ['梅', 1], ['黑', 1]]), {
    '能天使 S1': '8 / 10', '煌 S1': '11 / 11', '杰克 S1': '11 / 11', '录武官 S1': '17 / 18',   // never slowed down (their ordinary attacks are)
    '蓝毒 S1': '16 / 31', '银灰 S1': '15 / 30', '暴行 S1': '12 / 22', '帕拉斯 S1': '12 / 23',   // as long as the interval
    '瑕光 S1': '16 / 31', '梅 S1': '1 / 2',                                                     // up to twice its length
    '黑 S1': '2 / 3',                                                                          // (without the begin clip of 黑's and 梅's first attack)
  });
});

test('… and with its own projectile and target timing: 能天使 S1 fires bullets, 流星 S1 a quicker arrow, 帕拉斯 S1 picks its targets as it strikes', () => {
  const how = (name, k) => [field(name, 1).u.def.attackAnim[k], skillSwing(name, 1).swing.clip[k]];
  assert.deepEqual(how('能天使', 'shot'), [0, 30]);
  assert.deepEqual(how('流星', 'shot'), [6, 8]);
  assert.deepEqual(how('帕拉斯', 'late'), [undefined, 1]);
  assert.deepEqual(how('夕', 'empty'), [1, 1]);
});

test('银灰 S1 plays its one clip at the enemy he blocks too, and stays in his blows at it', () => {
  const { h, u, swing } = skillSwing('银灰', 1, { at: 0 });
  assert.equal(u.blocking.length, 1);
  assert.deepEqual([swing.clip.hit, swing.wind], [0.5, 15]);
  const cd = u.atkCd;
  h.run(swing.wind / 30 + 0.02);
  assert.equal(u.swing, null);
  assert.equal(u.skill.active, false, 'the blow was made');
  assert.ok(Math.abs(cd - u.atkCd - swing.wind / 30) < 0.04, 'on the interval it started');
  assert.equal(u.fights, true);
});

test('耀骑士临光 S3 (an attack whose ability only plays its clip) is slowed down with her interval as her other attacks are', () => {
  assert.deepEqual(frames([['耀骑士临光', 3]]), { '耀骑士临光 S3': '16 / 31' });
});

test('a clip the client plays faster than it was made strikes sooner: 铃兰 S2 and 史尔特尔 S3 1.3 times, 安哲拉 S2\'s begin clip twice, the attacks of 锋盔骑士团学徒, “左手” and the 深池逐火 soldiers 1.4', () => {
  assert.deepEqual(frames([['铃兰', 2], ['史尔特尔', 3]]), { '铃兰 S2': '19 / 19', '史尔特尔 S3': '10 / 10' });
  assert.equal(Math.round(field('安哲拉', 2).u.def.skillLeads[1] * 30), 10);
  const wind = (key) => Math.round(attackWindup({ def: normalizeEnemy(key, DATA[1].enemies[key]), s: { interval: 3 } }) * 30);
  assert.deepEqual(['enemy_1104_lfkght', 'enemy_1104_lfkght_3', 'enemy_1288_duskls', 'enemy_1288_duskls_2', 'enemy_1292_duskld'].map(wind), [21, 21, 12, 12, 11]);
});

test('早露 at attack speed 120: her 80-frame clip in 60 frames, its strike frame 16 on the 12th, so the 13th tick', () => {
  const { h, u } = field('早露', 1, { aspd: 120, at: 2 });
  u.skill.sp = 0;
  const first = u.swing;   // (under way before the buff)
  h.runUntil(() => u.swing && u.swing !== first, 5);
  assert.equal(u.swing.wind, 13);
});

/** `name`'s skill `s` cast with one enemy in front, another one stepping in, nearer, before the second strike → the enemy each hit is on. */
function twoStrikes(name, s, { gone = false } = {}) {
  const { h, u } = field(name, s, { at: 2 }), hits = [];
  const first = h.enemies()[0];
  h.b.on('damaged', (c) => { if (c.source === u && c.dmg?.isSkill && (name !== '雪猎' || c.dmg.tags.includes('snhunt'))) hits.push(c.target === first ? 'first' : 'new'); });
  u.skill.gainSp(999);
  h.runUntil(() => u.skill.cast?.next === 1, 6);
  h.spawn(first.defId, { pos: [10, 6] });
  if (gone) h.b.kill(first);
  h.run(1.5);
  return hits;
}

test('雪猎 S2 keeps its enemy for both arrows and takes another one when it is gone; 焰尾 S2 picks whom each cut hits on that cut', () => {
  assert.deepEqual(twoStrikes('雪猎', 2), ['first', 'first']);
  assert.deepEqual(twoStrikes('雪猎', 2, { gone: true }), ['new']);
  assert.deepEqual(twoStrikes('焰尾', 2).sort(), ['first', 'first', 'new']);
});
