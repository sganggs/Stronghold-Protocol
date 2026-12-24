// test/kits/client-casts.test.js — every operator skill cast on the official client's own clip (DESIGN §37.548; SkillSpec
// `cast: 'client'`, data `skillCasts`): its strike frames and its length, at the operator's own attack interval, 30 frames a second.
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
  '锡人 S1': '18 / 45', '锡人 S2': '17 / 45', '见行者 S2': '12 / 36', '松果 S1': '14 / 39', '雪猎 S2': '6 11 / 25',
  '流星 S2': '16 / 30', '伺夜 S1': '- / 30', '伺夜 S2': '- / 30', '空弦 S2': '15 / 29', '灵知 S2': '13 / 35',
  '莱恩哈特 S2': '9 / 32', '泥岩 S2': '20 / 48', '焰尾 S2': '15 21 / 35', '华法琳 S2': '15 / 35', '烛煌 S1': '14 / 38',
  '号角 S1': '11 / 36', '塞雷娅 S2': '14 / 30', '凛御银灰 S2': '12 / 36', '引星棘刺 S2': '17 / 45', '圣聆初雪 S1': '23 / 60',
  '异客 S3': '8 / 36', '塑心 S1': '16 / 48', '妮芙 S2': '8 / 33', '流明 S2': '24 / 40', '锏 S2': '5 / 39', '陈 S2': '15 / 39',
  'W S1': '12 / 44', 'W S2': '8 / 84', 'W S3': '15 / 58', '菲亚梅塔 S2': '52 / 84', '嵯峨 S2': '10 / 25',
  '温蒂 S3': '10 / 35', '死芒 S1': '15 / 48', '令 S2': '15 / 36', '重岳 S1': '3 / 23', '重岳 S3': '10 / 35',
  '鸿雪 S2': '16 / 48', '莱伊 S1': '12 / 48', '陨星 S2': '12 / 31', '复奏 S2': '8 / 45', '承曦格雷伊 S2': '24 / 38',
  '渡桥 S1': '10 / 28', '旅骨 S1': '13 / 40', '旅骨 S2': '13 / 40', '暴行 S2': '16 / 33',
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
      const c = clientCast(u.def, u.s.interval);
      assert.ok(c, `${key}: its record has the clip`);
      seen[key] = `${c.hits.map((h) => Math.round(h * 30)).join(' ') || '-'} / ${Math.round(c.time * 30)}`;
    }
  }
  assert.deepEqual(seen, FRAMES);
});
