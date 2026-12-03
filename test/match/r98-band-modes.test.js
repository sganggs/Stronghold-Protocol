// GitHub #1048: 规程's strategy draft. 30 strategies carry `inactiveModeIds: ["mode_single_funny"]` — 极速模拟 does not offer
// them; the server refused them (「无效的目标」) while the wall listed all 61. And the default strategy of an automatic
// assignment (bandDraft.timeoutBandId) named 盟约's band_bldsk, which 规程 does not have — 华法琳 is band_takecare there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { allowedBands, timeoutBand } from '../../public/js/screens/bandDraft.js';

const REGULATION = ['act3autochess@V3_1', 'act3autochess@V3_1_1'];
const COVENANT = ['act2autochess', 'act2autochess@V2_1', 'act1autochess', 'act1autochess@V1_1'];
const list = (data) => Object.values(data.bands);

test('the wall lists what the server offers in every mode of every version (inactiveModeIds; GitHub #1048)', () => {
  for (const id of [...REGULATION, ...COVENANT]) {
    const data = getVersionData(id);
    for (const [modeId, mode] of Object.entries(data.config.modes)) {
      if (!['SINGLE', 'MULTI'].includes(mode.type)) continue;
      const gd = new GameData(data, modeId);
      assert.deepEqual(allowedBands(list(data), mode.type, modeId).map((b) => b.bandId), gd.bandIds(), `${id} ${modeId}`);
    }
  }
  for (const id of REGULATION) {
    const data = getVersionData(id);
    const off = list(data).filter((b) => b.inactiveModeIds?.includes('mode_single_funny')).map((b) => b.bandId);
    assert.equal(off.length, 30, `${id}: 30 strategies are not offered in 极速模拟`);
    const funny = allowedBands(list(data), 'SINGLE', 'mode_single_funny').map((b) => b.bandId);
    assert.equal(funny.length, list(data).length - 30);
    for (const b of off) assert.ok(!funny.includes(b), `${id}: ${b} not on the 极速模拟 wall`);
    const replay = list(data).find((b) => b.name === '复奏')?.bandId; // the issue's example
    assert.ok(replay && off.includes(replay), `${id}: 复奏 is one of them`);
    assert.ok(allowedBands(list(data), 'SINGLE', 'mode_single_20').some((b) => b.bandId === replay), `${id}: 复奏 offered at 规程等级20`);
    assert.ok(!funny.includes(replay), `${id}: 复奏 off in 极速模拟`);
  }
  // without a mode id (no room yet) nothing is filtered by it
  const data = getVersionData('act3autochess@V3_1_1');
  assert.equal(allowedBands(list(data), 'SINGLE').length, list(data).length);
});

test('the default strategy of an automatic assignment is 华法琳 in every version and offered in every mode', () => {
  for (const id of [...REGULATION, ...COVENANT]) {
    const data = getVersionData(id);
    const want = REGULATION.includes(id) ? 'band_takecare' : 'band_bldsk';
    assert.equal(data.config.bandDraft.timeoutBandId, want, `${id} config`);
    assert.equal(data.config.economy.defaultBandId, want, `${id} economy.defaultBandId (the bots' last fallback)`);
    assert.equal(data.config.economy.defaultStartLp, data.bands[want].totalHp, `${id}: its LP`);
    assert.equal(data.bands[want].iconId ?? 'icon_bldsk', 'icon_bldsk', `${id}: 华法琳's strategy`);
    for (const [modeId, mode] of Object.entries(data.config.modes)) {
      if (!['SINGLE', 'MULTI'].includes(mode.type)) continue;
      const gd = new GameData(data, modeId);
      assert.equal(gd.bandDraft.timeoutBandId, want, `${id} ${modeId}`);
      assert.ok(gd.bandAllowed(want), `${id} ${modeId}: offered`);
      // the client's tip names the same strategy
      assert.equal(timeoutBand(allowedBands(list(data), mode.type, modeId), new Map(), data.config.bandDraft.timeoutBandId), want);
    }
  }
});

test('a configured default the mode does not offer falls back to one it does (the default band, else its first)', () => {
  const data = getVersionData('act3autochess@V3_1_1');
  const off = list(data).find((b) => b.inactiveModeIds?.includes('mode_single_funny')).bandId;
  const withDraft = (timeoutBandId, defaultBandId = data.config.economy.defaultBandId) => ({ ...data, config: { ...data.config,
    bandDraft: { ...data.config.bandDraft, timeoutBandId }, economy: { ...data.config.economy, defaultBandId } } });
  const gd = (d, modeId) => new GameData(d, modeId);
  const first = gd(data, 'mode_single_funny').bandIds()[0];
  assert.equal(gd(withDraft('band_missing'), 'mode_single_funny').bandDraft.timeoutBandId, 'band_takecare', 'a missing band: the default band (华法琳)');
  assert.equal(gd(withDraft('band_missing', 'band_bldsk'), 'mode_single_funny').bandDraft.timeoutBandId, first,
    'the default band missing too (盟约\'s band_bldsk, as 规程\'s data named it before): the mode\'s first strategy');
  assert.equal(gd(withDraft(off), 'mode_single_funny').bandDraft.timeoutBandId, 'band_takecare', 'not offered here: the default band');
  assert.equal(gd(withDraft(off, off), 'mode_single_funny').bandDraft.timeoutBandId, first, 'neither offered here: the first one');
  assert.equal(gd(withDraft(off), 'mode_single_20').bandDraft.timeoutBandId, off, 'offered at 规程等级20: kept');
});
