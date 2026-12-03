// One test, one file: node:test runs tests in a file concurrently, and these swap the process data singleton.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSIONS, DEFAULT_VERSION } from '../../shared/versions.js';
import { getData, getVersionData, setData } from '../../server/data.js';
import { DataSource, setSimData } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { buildConsoleScenario, consoleOptions, freshScenario } from '../../server/studio/console.js';
import { newScenario, modeRound } from '../../shared/studio/scenario.js';
import { createBattleFromSpec } from '../../server/sim/spec.js';
import { checkInvariants } from '../helpers/battleHarness.js';

const QUIET = Object.freeze({ warn() {}, error() {}, info() {} });
const TICKS = 300;

function run(spec, ds, label) {
  const b = createBattleFromSpec(spec, ds, { quiet: true });
  b.start();
  for (let i = 0; i < TICKS; i++) b.step();
  assert.deepEqual(b.errors, [], label);
  checkInvariants(b);
  return b;
}

test('every official version: options, normal and boss specs step on that version\'s data', { timeout: 180000 }, () => {
  const root = getData({ log: QUIET });
  const sets = VERSIONS.map((v) => ({ v, data: getVersionData(v.id, { log: QUIET }) }));
  try {
    for (const { v, data } of sets) {
      setData(data); setSimData(data); setGameData(data);
      const ds = new DataSource(data);
      const options = consoleOptions(data, v.id, null, v.id !== DEFAULT_VERSION);
      assert.ok(data.stages[options.scenario.stageId], `${v.id} stage`);
      assert.ok(data.config.modes[options.scenario.modeId], `${v.id} mode`);
      assert.equal(options.scenario.version, v.id === DEFAULT_VERSION ? undefined : v.id);
      for (const card of options.choices) assert.ok(Object.hasOwn(data.effects, card.effectId), `${v.id} ${card.effectId}`);
      for (const card of options.bounties) assert.ok(Object.hasOwn(data.effects, card.effectId), `${v.id} bounty ${card.effectId}`);

      const normal = freshScenario(data, v.id, v.id !== DEFAULT_VERSION);
      const builtN = buildConsoleScenario(normal, data);
      const marker = data.config?.version?.id;
      assert.equal(builtN.spec.version, marker && marker !== DEFAULT_VERSION ? marker : undefined, v.id);
      assert.equal(builtN.spec.stageId, normal.stageId);
      assert.equal(builtN.spec.modeId, normal.modeId);
      run(builtN.spec, ds, `${v.id} normal`);

      const boss = { ...normal, kind: 'boss', round: modeRound(data.config, normal.modeId, 'boss') };
      const builtB = buildConsoleScenario(boss, data);
      assert.ok(builtB.spec.bossId && data.bosses[builtB.spec.bossId] && !data.bosses[builtB.spec.bossId].hidden, `${v.id} boss`);
      assert.equal(data.waves[builtB.spec.waveId].bossId, builtB.spec.bossId);
      run(builtB.spec, ds, `${v.id} boss`);

      const skilled = Object.entries(data.bands).find(([, b]) => Array.isArray(b.skills) && b.skills.length);
      if (skilled) {
        const [bandId, band] = skilled;
        const chessId = Object.keys(data.chess).find((id) => data.chess[id] && !data.chess[id].isDiy);
        const s = freshScenario(data, v.id, true);
        s.players[0].bandId = bandId;
        s.players[0].commandEffectId = band.skills[0].effectId;
        s.players[0].bench = [{ uid: 7, kind: 'chess', chessId, dir: 'RIGHT', items: [] }];
        const { spec } = buildConsoleScenario(s, data);
        assert.equal(spec.players[0].commandEffectId, band.skills[0].effectId, v.id);
        assert.equal(typeof spec.players[0].bondEffectOverrides, 'object');
        assert.equal(spec.players[0].bench.length, 1);
        assert.equal(spec.players[0].bench[0].idx, 0);
        assert.equal(spec.players[0].bench[0].chessId, chessId);
        assert.deepEqual(spec.players[0].contentInfo.handPieces[0], {
          slot: 0, id: chessId, bonds: spec.players[0].bench[0].bonds, uid: 7,
          position: data.chess[chessId].position ? String(data.chess[chessId].position).toUpperCase() : null,
        });
        const wrong = structuredClone(s);
        wrong.players[0].commandEffectId = 'not_a_skill_of_this_band';
        assert.throws(() => buildConsoleScenario(wrong, data), (e) => e.code === 'PLUGIN_STUDIO_CONSOLE_SCENARIO' && e.params.path === 'commandEffectId');
      } else {
        const [bandId] = Object.entries(data.bands)[0];
        const s = freshScenario(data, v.id, v.id !== DEFAULT_VERSION);
        s.players[0].bandId = bandId;
        const { spec } = buildConsoleScenario(s, data);
        assert.equal(spec.players[0].commandEffectId, undefined, v.id);
        assert.equal(spec.players[0].bench, undefined, v.id);
      }
    }
    setData(root); setSimData(root); setGameData(root);
    const old = buildConsoleScenario(newScenario(), root);
    assert.equal(old.spec.version, undefined);
    assert.equal(old.spec.stageId, 'act1autochess_m01');
    assert.equal(old.spec.modeId, 'mode_single_normal');
    const named = buildConsoleScenario({ ...newScenario(), version: DEFAULT_VERSION }, root);
    assert.equal(named.spec.version, undefined);
    assert.equal(named.spec.modeId, 'mode_single_normal');
  } finally {
    setData(root); setSimData(root); setGameData(root);
  }
});
