// Every selectable skill has a hand-authored spec on every official data directory (round 107 kit audit): the shop chess
// (normal + elite, every loadout skill — tools/kit-coverage.mjs kitCoverage), every legal 自选 pick with each of its skills
// in both slot forms, and every 补位 stand-in. A kit's `skill` serves the record's DEFAULT skill only, so a skill another
// version makes selectable (第二期上半 sells 魔王 / 百炼嘉维尔 / 华法琳 … at other tiers; 第一期 defaults 风笛 / 圣约送葬人 to S3)
// fell back to the generic spec unnoticed: kit-coverage looked at the default data only. The 预备干员 (char_600–607) are
// generic by design (kits/README.md: a 预备干员 stand-in or pick fights with the generic kit).
// File-level setGameData: run this file in its own `node --test` process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { skillSpecSource } from '../../server/sim/content/index.js';
import { kitCoverage } from '../../tools/kit-coverage.mjs';
import { diySlotIds, diySlot, diyPool, lockedSelection, checkDiyPick } from '../../shared/diy.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
const DIRS = ['data', 'data/versions/act2autochess-v2_1', 'data/versions/act1autochess', 'data/versions/act1autochess-v1_1',
  'data/versions/act3autochess-v3_1', 'data/versions/act3autochess-v3_1_1'];
/** 预备干员 (先锋 … 特种): no kit of their own, the generic spec by design. */
const PROTOTYPE = /^char_60[0-7]_c/;
const authored = (s) => s === 'skills' || s === 'kit';

after(() => { setGameData(null); resetData(); });

for (const dir of DIRS) {
  test(`${dir}: every selectable skill of the shop chess, the 自选 picks and the 补位 stand-ins is hand-authored`, () => {
    const data = loadData(path.join(ROOT, dir), { log: QUIET });
    setGameData(data);
    const ds = new DataSource(data);
    const missing = [];
    for (const r of kitCoverage({ ds }).chess) {
      for (const s of r.skills) if (!s.covered) missing.push(`shop ${r.chessId} ${r.name} S${s.index + 1} ${s.name} (${s.normal}/${s.elite})`);
    }
    const tiers = new Set();
    for (const slot of diySlotIds(data)) {
      const s = diySlot(slot, data);
      if (!s || tiers.has(s.tier)) continue;
      tiers.add(s.tier);
      for (const charId of diyPool(s.tier, { data })) {
        if (PROTOTYPE.test(charId)) continue;
        const locked = lockedSelection(data, s.tier, charId);
        for (const slotId of [s.baseId, s.goldenId]) {
          for (const p of locked ? [locked] : [0, 1, 2].map((k) => ({ skillIndex: k, uniEquipId: null }))) {
            const chk = checkDiyPick(slotId, { charId, ...p }, data);
            if (!chk.ok) continue;
            const def = ds.getChess(slotId, { diy: chk.pick });
            const src = def ? skillSpecSource(def) : 'no def';
            if (!authored(src)) missing.push(`自选 ${slotId} ${charId} S${chk.pick.skillIndex + 1} (${src})`);
          }
        }
      }
    }
    for (const id of ds.chessIds()) {
      const r = ds.rawChess(id);
      if (!r?.backup?.charId || r.chessType !== 'NORMAL' || r.visible === false || PROTOTYPE.test(r.backup.charId)) continue;
      const def = ds.getChess(id, { standIn: true });
      if (!def || !def.standInFor) continue;
      const src = skillSpecSource(def);
      if (!authored(src)) missing.push(`补位 ${id} → ${r.backup.charId} (${src})`);
    }
    setGameData(null);
    assert.deepEqual(missing, [], `${dir}: skills on the generic spec`);
  });
}
