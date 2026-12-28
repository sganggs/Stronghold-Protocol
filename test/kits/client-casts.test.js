// test/kits/client-casts.test.js — every operator skill cast on the official client's own clip (DESIGN §37.548, §37.557;
// SkillSpec `cast: 'client'`, data `skillCasts`): the ticks of its strikes and its length, at the operator's own attack interval, 30 a second.
// (郁金香 S1, a stand-in's: test/content/standin_acpion.test.js.) A row that changes means the clip table, the timing rule or a kit changed; a skill missing here is a new one to add.
// Run: node --test test/kits/client-casts.test.js
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeBattle } from '../helpers/battleHarness.js';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { clientCast } from '../../server/sim/skills.js';
import { setGameData } from '../../server/sim/content/support/index.js';

const dir = (v) => fileURLToPath(new URL(`../../data${v ? `/versions/${v}` : ''}`, import.meta.url));
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
after(() => setGameData(null));

/** skill → "strike frames / length" ("-": the clip has no strike frame, the effect is at the cast). */
const FRAMES = {
  '锡人 S1': '19 / 45', '锡人 S2': '18 / 46', '见行者 S2': '13 / 37', '松果 S1': '15 / 40', '雪猎 S2': '7 12 / 26', '流星 S2': '17 / 31',
  '伺夜 S1': '- / 30', '伺夜 S2': '- / 30', '空弦 S2': '16 / 30', '灵知 S2': '18 / 49', '莱恩哈特 S2': '10 / 33', '泥岩 S2': '21 / 49',
  '焰尾 S2': '16 22 / 36', '华法琳 S2': '16 / 36', '烛煌 S1': '15 / 39', '号角 S1': '12 / 36', '塞雷娅 S2': '17 / 37', '凛御银灰 S2': '11 / 37',
  '引星棘刺 S2': '18 / 46', '圣聆初雪 S1': '24 / 61', '异客 S3': '9 / 37', '塑心 S1': '17 / 49', '妮芙 S2': '9 / 34', '流明 S2': '25 / 41',
  '锏 S2': '7 / 40', '陈 S2': '16 / 40', 'W S1': '13 / 45', 'W S2': '9 / 84', 'W S3': '16 / 59', '菲亚梅塔 S2': '53 / 85',
  '嵯峨 S2': '11 / 26', '温蒂 S3': '11 / 36', '死芒 S1': '16 / 49', '令 S2': '16 / 37', '重岳 S1': '4 / 24', '重岳 S3': '11 / 36',
  '鸿雪 S2': '17 / 49', '莱伊 S1': '13 / 49', '陨星 S2': '13 / 32', '复奏 S2': '9 / 46', '承曦格雷伊 S2': '25 / 39', '渡桥 S1': '11 / 29',
  '伊芙利特 S2': '38 / 39', '旅骨 S1': '14 / 41', '旅骨 S2': '14 / 41', '暴行 S2': '18 / 34', '引星棘刺 S1': '19 / 45', '引星棘刺 S3': '22 / 46', '艾丽妮 S2': '9 / 33',
};

test('the strike frames and the length of every skill cast on the client\'s clip', () => {
  const seen = {};
  for (const version of ['', 'act3autochess-v3_1_1', 'act1autochess-v1_1', 'act2autochess-v2_1']) {
    const data = loadData(dir(version), { log: QUIET }), ds = new DataSource(data);
    setGameData(data);
    const picks = [];
    for (const [id, c] of Object.entries(data.chess)) if (id.endsWith('_b')) (c.skills ?? []).forEach((s, i) => picks.push([c.name, s.index ?? i, { chessId: id, skillIndex: s.index ?? i }]));
    const slot = Object.entries(data.backups?.diy?.slots ?? {}).find(([, s]) => s.tier >= 5)?.[0];
    for (const [charId, op] of Object.entries(data.backups?.units ?? {})) {
      const form = Object.values(op.forms ?? {})[0];
      if (form && slot) (form.skills ?? []).forEach((s, i) => picks.push([op.name, s.index ?? i, { diy: { slot, charId, skillIndex: i }, elite: true }]));
    }
    for (const [name, i, unit] of picks) {
      const key = `${name} S${i + 1}`;
      if (key in seen) continue;
      let u;
      try { u = makeBattle({ seed: 3, autoFinish: false, timeLimit: 9, data: ds, units: [{ uid: 1, row: 10, col: 5, ...unit }] }).unit(1); } catch { continue; } // (not placeable alone)
      if (u?.skill?.spec?.cast !== 'client') continue;
      const c = clientCast(u.def, u.s.intervalExact);
      assert.ok(c, `${key}: its record has the clip`);
      seen[key] = `${c.hits.map((h) => Math.round(h * 30)).join(' ') || '-'} / ${Math.round(c.time * 30)}`;
    }
  }
  assert.deepEqual(seen, FRAMES);
});

test('a cast lasts its clip, whatever `_cooldown` its prefab carries beside it (`_timeMode` 1: 焰影苇草 S2 has 20 s there); only these have a time of their own', () => {
  const own = {}, long = [];
  for (const version of ['', 'act3autochess-v3_1_2', 'act1autochess-v1_1', 'act2autochess-v2_1']) {
    const data = loadData(dir(version), { log: QUIET });
    const walk = (o) => {
      for (const [i, c] of Object.entries(o.skillCasts ?? {})) {
        if (c.time) own[`${o.charId ?? o.chessId} S${+i + 1}`] = c.time;
        else if (c.by === 'clip') {
          const t = clientCast({ skill: { index: +i }, skillCasts: { [i]: c } }, 1).time;
          if (Math.abs(t - c.dur) > 0.07) long.push([o.charId ?? o.chessId, i, t, c.dur]);
        }
      }
      for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v);
    };
    walk(data.chess); walk(data.backups ?? {});
  }
  assert.deepEqual(long, [], 'as long as its clip (a tick or two more), up to 怒潮凛冬 S3\'s 9.2 s');
  assert.deepEqual([...new Set(Object.values(own))].sort(), [1.3, 4], `塔露拉 S2, 赤刃明霄陈 S2: ${JSON.stringify(own)}`);
});
