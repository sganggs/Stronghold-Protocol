import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, checkInvariants } from '../helpers/battleHarness.js';
import { getVersionData } from '../../server/data.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import { battleProgress, compactResult } from '../../server/sim/spec.js';
import { validateClientResult } from '../../server/match/fields.js';
import { planUnite, uniteSurvivors } from '../../server/match/unite.js';
import { makeMatch } from '../match/harness.js';

const version = 'act3autochess@V3_1';
const raw = getVersionData(version);
const wait = { motion: 'WALK', start: [10, 7], end: [9, 2], steps: [{ t: 'wait', s: 999 }] };
const cases = [
  ['enemy_1222_dpvt', 'enemy_1220_dzoms', 1],
  ['enemy_1222_dpvt_2', 'enemy_1220_dzoms_2', 1],
  ['enemy_1223_dmech', 'enemy_1220_dzoms', 1],
  ['enemy_1223_dmech_2', 'enemy_1220_dzoms_2', 1],
  ['enemy_1225_dkmage', 'enemy_1221_dzomg', 1],
  ['enemy_1225_dkmage_2', 'enemy_1221_dzomg_2', 1],
  ['enemy_1226_dklord', 'enemy_1221_dzomg', 1],
  ['enemy_1226_dklord_2', 'enemy_1221_dzomg_2', 1],
  ['enemy_1361_dthrow', 'enemy_1220_dzoms', 1],
  ['enemy_1361_dthrow_2', 'enemy_1220_dzoms_2', 1],
  ['enemy_1362_dfat', 'enemy_1221_dzomg', 0],
  ['enemy_1362_dfat_2', 'enemy_1221_dzomg_2', 0],
];
function field(autoFinish = true) {
  return makeBattle({ content: 'generic', extraContent: [enemiesMod], defs: { enemies: raw.enemies },
    autoFinish, timeLimit: 30 });
}
function spawn(h, key, opts = {}) {
  return h.spawn(key, { pos: [10, 7], route: wait, ...opts });
}

for (const [key, childKey, delay] of cases) {
  test(`${raw.enemies[key].name}: death replacement works even for the last, silenced enemy`, () => {
    const h = field();
    const parent = spawn(h, key, { mods: { hpMul: 2, bountyId: 'no-copy', bountyCoins: 50 }, sourcePlayerId: 'source-player' });
    h.step();
    const owner = parent.ownerId;
    h.b.applyStatus(parent, 'silence', { duration: 5, force: true });
    h.b.kill(parent, null);
    if (delay > 0) {
      h.run(delay - 0.1);
      assert.equal(h.b.finished, false, 'pending enemy replacement must hold the battle open');
      assert.equal(h.enemies().filter(e => e.defId === childKey).length, 0, 'respect the data delay');
      h.run(0.2);
    } else h.step();
    const children = h.enemies().filter(e => e.defId === childKey);
    assert.equal(children.length, 1);
    const child = children[0];
    assert.equal(h.b.finished, false, 'the replacement itself must still be defeated');
    assert.equal(child.ownerId, owner);
    assert.equal(child.sourcePlayerId, 'source-player');
    assert.equal(child.mods.bountyId, undefined, 'never inherit bounty rewards');
    assert.equal(child.mods.bountyCoins, undefined);
    assert.equal(child.s.maxHp, raw.enemies[childKey].stats.maxHp * 2);
    assert.equal(h.b.total, 0, 'runtime summons do not extend the wave denominator');
    h.b.kill(child, null);
    h.step();
    assert.equal(h.b.finished, true, 'the hold must end after spawning and defeating the replacement');
    assert.equal(h.b.result().reason, 'cleared');
    assert.equal(h.b.errorCount, 0);
    checkInvariants(h.b);
  });
}

function leakReplacement(data, kind, parentKey, count = 1) {
  const route = { motion: 'WALK', start: [9, 3], end: [9, 2], steps: [] };
  const sourcePlayerId = kind === 'unite' ? 'p_1' : 'p_0';
  const players = [{ playerId: 'p_0', seat: 0, side: 'L', colOffset: 0, units: [], bonds: {} }];
  const spec = { kind, round: 1, timeLimit: 12, spawns: [{ enemyKey: parentKey, route, sourcePlayerId }], players };
  const h = makeBattle({
    kind, content: 'generic', extraContent: [enemiesMod], defs: { enemies: data.enemies },
    enemies: [{ key: parentKey, route, sourcePlayerId }], players, timeLimit: spec.timeLimit, autoFinish: true,
  });
  h.step();
  h.b.kill(h.enemies().find(e => e.defId === parentKey), null);
  h.runToEnd(spec.timeLimit);
  assert.equal(h.eventsOf('leak').length, count, 'all children walk into the goal');
  assert.equal(h.b.errorCount, 0);
  return { b: h.b, result: h.result(), spec };
}

for (const rulesVersion of [version, 'act3autochess@V3_1_1']) {
  const data = getVersionData(rulesVersion);

  test(`${rulesVersion}: Sarkaz death replacements cost 1 LP on the normal field`, () => {
    const match = makeMatch({ version: rulesVersion, data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
    try {
      match.toPrep(1, { band: 'band_amiya' });
      const m = match.m, player = m.players.get('p_0');
      for (const [parentKey, childKey] of cases) {
        const { b, result, spec } = leakReplacement(data, 'normal', parentKey);
        const row = result.perPlayer.p_0;
        const [leak] = row.leaked;
        assert.deepEqual([result.total, result.resolved, row.leaked.length], [1, 1, 1], parentKey);
        assert.deepEqual([leak.enemyKey, leak.lpr, leak.counted, row.perfect], [childKey, 1, true, false], parentKey);
        assert.equal(battleProgress(b).leaks, 1, parentKey);

        const checked = validateClientResult(spec, compactResult(result), { gd: m.gd });
        assert.equal(checked.ok, true, checked.reason);
        assert.equal(checked.result.perPlayer.p_0.leaked[0].counted, true);
      }

      const { result, spec } = leakReplacement(data, 'normal', cases[0][0]);
      const checked = validateClientResult(spec, compactResult(result), { gd: m.gd });
      assert.equal(checked.ok, true, checked.reason);
      m.lastResults.set('p_0', checked.result.perPlayer.p_0);
      m.lastResults.set('p_1', { total: 1, killed: 1, leaked: [], perfect: true });
      const plan = planUnite(m, m.lastResults);
      assert.equal(plan?.leaked[0]?.enemyKey, cases[0][1], 'a normal-field child can enter 联防');
      const before = player.lp;
      m.settle(null, null);
      assert.equal(player.lp, before - 1, 'the leaker pays if the child is not intercepted');
    } finally { match.m.dispose(); }
  });

  test(`${rulesVersion}: a Sarkaz child born inside 联防 is exempt from LP loss`, () => {
    const { result, spec } = leakReplacement(data, 'unite', cases[0][0]);
    const [leak] = result.perPlayer.p_0.leaked;
    assert.equal(leak.uniteRuntime, true);
    assert.deepEqual([...uniteSurvivors({ notReentered: new Map() }, result)], []);
    const match = makeMatch({ version: rulesVersion, data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
    try {
      const checked = validateClientResult(spec, compactResult(result), { gd: match.m.gd });
      assert.equal(checked.ok, true, checked.reason);
      assert.equal(checked.result.perPlayer.p_0.leaked[0].uniteRuntime, true);
    } finally { match.m.dispose(); }
  });

  test(`${rulesVersion}: sand-beast and rock-spider death spawns cost 1 LP each on the normal field`, () => {
    const match = makeMatch({ version: rulesVersion, data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
    try {
      match.toPrep(1, { band: 'band_amiya' });
      const m = match.m;
      for (const [parent, count] of [['enemy_1131_sbeast', 2], ['enemy_1132_sarchn', 3], ['enemy_1133_harchn', 4]]) {
        for (const [suffix, child] of [['', 'enemy_1137_plasm'], ['_2', 'enemy_1138_tumor']]) {
          const key = parent + suffix;
          const { b, result, spec } = leakReplacement(data, 'normal', key, count);
          assert.deepEqual([result.total, result.resolved, battleProgress(b).leaks], [1, 1, count], key);
          const checked = validateClientResult(spec, compactResult(result), { gd: m.gd });
          assert.equal(checked.ok, true, checked.reason);
          const row = checked.result.perPlayer.p_0;
          assert.equal(row.perfect, false, key);
          assert.deepEqual(row.leaked.map(l => [l.enemyKey, l.lpr, l.counted]), Array.from({ length: count }, () => [child, 1, true]), key);
          m.lastResults.set('p_0', row);
          m.lastResults.set('p_1', { total: 1, killed: 1, leaked: [], perfect: true });
          const plan = planUnite(m, m.lastResults);
          assert.deepEqual(plan?.leaked.map(l => [l.enemyKey, l.sourcePlayerId]), Array.from({ length: count }, () => [child, 'p_0']), key);
        }
      }
      const player = m.players.get('p_0');
      const before = player.lp;
      m.settle(null, null);
      assert.equal(player.lp, before - 4, 'four surviving children cost four LP without interception');
    } finally { match.m.dispose(); }
  });

  test(`${rulesVersion}: rock-spider death spawns born inside 联防 are exempt from LP loss`, () => {
    const { result, spec } = leakReplacement(data, 'unite', 'enemy_1133_harchn_2', 4);
    const match = makeMatch({ version: rulesVersion, data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
    try {
      const checked = validateClientResult(spec, compactResult(result), { gd: match.m.gd });
      assert.equal(checked.ok, true, checked.reason);
      assert.deepEqual(checked.result.perPlayer.p_0.leaked.map(l => [l.counted, l.uniteRuntime]), Array.from({ length: 4 }, () => [true, true]));
      assert.deepEqual([...uniteSurvivors({ notReentered: new Map() }, checked.result)], []);
    } finally { match.m.dispose(); }
  });

  test(`${rulesVersion}: the giant rock spider's periodic summon counts as a leak`, () => {
    for (const [key, childKey] of [['enemy_1133_harchn', 'enemy_1137_plasm'], ['enemy_1133_harchn_2', 'enemy_1138_tumor']]) {
      const h = makeBattle({ content: 'generic', extraContent: [enemiesMod], defs: { enemies: data.enemies }, timeLimit: 30 });
      const parent = spawn(h, key);
      assert.equal(h.runUntil(() => h.enemies().some(e => e.defId === childKey), 6), true, key);
      assert.equal(parent.alive, true, 'the child comes from SummonToken');
      const child = h.enemies().find(e => e.defId === childKey);
      assert.deepEqual([child.counted, child.inTotal], [true, false], key);
      h.b.leak(child);
      assert.equal(h.eventsOf('leak').length, 1, key);
      assert.equal(battleProgress(h.b).leaks, 1, key);
      assert.equal(h.b.errorCount, 0, key);
    }
  });
}

test('Sarkaz death summons do not fire when the parent leaks', () => {
  for (const [key, childKey] of cases) {
    const h = field(false), parent = spawn(h, key);
    h.step();
    h.b.leak(parent);
    h.run(1.2);
    assert.equal(h.enemies().filter(e => e.defId === childKey).length, 0, key);
    assert.equal(h.b.errorCount, 0);
  }
});

test('Sarkaz bone defender leaves both stationary, uncounted Blood Ambers', () => {
  const h = field(), parent = spawn(h, 'enemy_1363_spnshd_2');
  h.step();
  h.b.kill(parent, null);
  h.step();
  const kids = h.enemies().filter(e => e.defId === 'enemy_1367_dseed');
  assert.equal(kids.length, 2);
  assert.equal(h.b.finished, false);
  const positions = kids.map(e => [e.y, e.x]);
  h.run(0.4);
  assert.deepEqual(kids.map(e => [e.y, e.x]), positions);
  assert.ok(kids.every(e => e.counted === false));
  for (const e of kids) h.b.kill(e, null);
  h.step();
  assert.equal(h.b.finished, true);
  assert.equal(h.b.errorCount, 0);
});

test('death replacement continues the remaining route instead of restarting at the entrance', () => {
  const h = field(false);
  const parent = spawn(h, 'enemy_1222_dpvt', { route: {
    motion: 'WALK', start: [10, 7], end: [10, 2], steps: [{ t: 'move', p: [10, 5] }],
  } });
  h.run(0.5);
  const x = parent.x;
  assert.ok(x < 7);
  h.b.kill(parent, null);
  h.run(1.1);
  const child = h.enemies().find(e => e.defId === 'enemy_1220_dzoms');
  assert.ok(child);
  assert.equal(child.spawnX, x);
  assert.deepEqual(child.route.legs.filter(l => l.t === 'move').map(l => [l.r, l.c]), [[10, 5], [10, 2]]);
  assert.ok(child.x <= x, 'the child follows the original goal');
  assert.equal(h.b.errorCount, 0);
});

test('a time limit inside the Sarkaz replacement wait times out without spawning or listing the child', () => {
  const key = 'enemy_1222_dpvt';
  const childKey = 'enemy_1220_dzoms';
  const h = makeBattle({ content: 'generic', extraContent: [enemiesMod], defs: { enemies: raw.enemies },
    autoFinish: true, timeLimit: 0.5 });
  spawn(h, key);
  h.step();
  const parent = h.enemies().find(e => e.defId === key);
  assert.ok(parent);
  assert.ok(h.b.time > 0 && h.b.time < 0.5);
  h.b.kill(parent, null);
  h.b.runToEnd();
  const res = h.b.result();
  assert.equal(res.reason, 'timeout');
  assert.equal(h.enemies().filter(e => e.defId === childKey).length, 0);
  assert.ok((res.unspawned || []).every(u => u.enemyKey !== childKey));
  assert.equal(h.b.errorCount, 0);
});

test('shared delayed replacement also holds the last rock spider until all four children spawn', () => {
  for (const key of ['enemy_1133_harchn', 'enemy_1133_harchn_2']) {
    const h = field(), parent = spawn(h, key);
    h.step();
    h.b.kill(parent, null);
    h.run(0.1);
    assert.equal(h.b.finished, false, key);
    h.run(0.2);
    const childKey = raw.enemies[key].talents.bbStr['deathrattle.enemy_key'];
    const kids = h.enemies().filter(e => e.defId === childKey);
    assert.equal(kids.length, 4, key);
    assert.ok(kids.every(e => e.counted && !e.inTotal), 'the children count for settlement and stay outside the wave counter');
    for (const e of kids) h.b.kill(e, null);
    h.step();
    assert.equal(h.b.finished, true);
    assert.equal(h.b.errorCount, 0);
  }
});

// These children walk to the normal goal without increasing the stage's scheduled enemy count.
for (const rulesVersion of [version, 'act3autochess@V3_1_1']) {
  const data = getVersionData(rulesVersion);
  for (const kind of ['normal', 'unite']) {
    test(`${rulesVersion}: ${kind} walking parasite, breeder, split and periodic children use their target value`, () => {
      const match = makeMatch({ version: rulesVersion, data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
      try {
        match.toPrep(1, { band: 'band_amiya' });
        const m = match.m;
        const src = kind === 'unite' ? 'p_1' : 'p_0';
        const players = [{ playerId: 'p_0', seat: 0, side: 'L', colOffset: 0, units: [], bonds: {} }];
        const cases = [
          ['enemy_9030_acpara', 'parasite'],
          ...['', '_2'].flatMap(suffix => [
            ...[0.1, 0.4, 0.9].map(r => ['enemy_1437_dsfull' + suffix, 'breeder', r]),
            ['enemy_1436_dsdivi' + suffix, 'split'],
            ['enemy_1133_harchn' + suffix, 'periodic'],
          ]),
        ];
        for (const [key, trigger, roll] of cases) {
          const route = { motion: 'WALK', start: [9, trigger === 'periodic' ? 10 : 3], end: [9, 2], steps: [] };
          const keys = trigger === 'parasite' ? [key, 'enemy_1000_gopro_2'] : [key];
          const spawns = keys.map(enemyKey => ({ enemyKey, route, sourcePlayerId: src }));
          const spec = { kind, round: 1, timeLimit: 30, spawns, players };
          const h = makeBattle({
            kind, content: 'generic', extraContent: [enemiesMod], defs: { enemies: data.enemies },
            enemies: spawns.map(s => ({ ...s, key: s.enemyKey })), players, autoFinish: true, timeLimit: spec.timeLimit,
          });
          h.step();
          const parent = h.enemies().find(e => e.defId === key);
          if (trigger === 'parasite') {
            h.b.kill(h.enemies().find(e => e !== parent), null);
            h.b.kill(parent, null);
          } else if (trigger === 'breeder') {
            h.b.rng = () => roll;
            h.b.kill(parent, null);
          } else if (trigger === 'split') {
            h.b.dealDamage(null, parent, { amount: parent.s.maxHp * 0.6, type: 'true' });
            h.run(1.9);   // it splits as its 1.833 s clip ends
          } else {
            assert.ok(h.runUntil(() => h.enemies().some(e => e !== parent), 6), key);
            h.b.leak(parent);
          }
          const child = h.enemies().find(e => e !== parent && e.alive);
          assert.ok(child, key);
          assert.deepEqual([child.counted, child.inTotal, child.lpr], [true, false, 1], key);
          h.runToEnd(spec.timeLimit);
          const result = h.result();
          const count = trigger === 'split' || trigger === 'periodic' ? 2 : 1;
          assert.deepEqual([result.total, result.resolved, battleProgress(h.b).leaks], [keys.length, keys.length, count], key);
          assert.equal(h.b.errorCount, 0);
          const checked = validateClientResult(spec, compactResult(result), { gd: m.gd });
          assert.equal(checked.ok, true, `${key}: ${checked.reason}`);
          const row = checked.result.perPlayer.p_0;
          assert.equal(row.perfect, false, key);
          assert.equal(row.leaked.length, count, key);
          assert.ok(row.leaked.every(l => l.counted && l.lpr === 1), key);
          if (kind === 'unite') {
            assert.equal(row.leaked.filter(l => l.uniteRuntime).length, 1, key);
            assert.equal(uniteSurvivors({ notReentered: new Map() }, checked.result).get(src) || 0, count - 1, key);
          } else {
            m.lastResults.set('p_0', row);
            m.lastResults.set('p_1', { total: 1, killed: 1, leaked: [], perfect: true });
            const plan = planUnite(m, m.lastResults);
            assert.equal(plan?.leaked.length, count, key);
            const player = m.players.get('p_0');
            const before = player.lp;
            m.settle(null, null);
            assert.equal(player.lp, before - count, key);
            player.lp = before;
          }
        }
      } finally { match.m.dispose(); }
    });
  }
}

test('a giant rock spider can create more 联防 children than its deathrattle count', () => {
  const data = getVersionData('act3autochess@V3_1_1');
  const key = 'enemy_1133_harchn';
  const sourcePlayerId = 'p_1';
  const players = [{ playerId: 'p_0', seat: 0, side: 'L', colOffset: 0, units: [], bonds: {} }];
  const spec = { kind: 'unite', round: 1, timeLimit: 40, spawns: [{ enemyKey: key, route: wait, sourcePlayerId }], players };
  const h = makeBattle({ kind: 'unite', content: 'generic', extraContent: [enemiesMod], defs: { enemies: data.enemies },
    enemies: [{ key, route: wait, sourcePlayerId }], players, timeLimit: spec.timeLimit, autoFinish: true });
  h.run(31);   // casts 6 s apart: 5 s of cooldown from the end of each 1 s clip
  const children = h.enemies().filter(e => e.defId !== key && e.alive);
  assert.equal(children.length, 5);
  for (const child of children) h.b.leak(child);
  h.b.leak(h.enemies().find(e => e.defId === key));
  h.runToEnd(spec.timeLimit);
  const match = makeMatch({ version: 'act3autochess@V3_1_1', data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
  try {
    const checked = validateClientResult(spec, compactResult(h.result()), { gd: match.m.gd });
    assert.equal(checked.ok, true, checked.reason);
    assert.equal(checked.result.perPlayer.p_0.leaked.filter(l => l.uniteRuntime).length, 5);
    assert.equal(uniteSurvivors({ notReentered: new Map() }, checked.result).get(sourcePlayerId), 1);
  } finally { match.m.dispose(); }
});

// review of PR #1086: the 集养者's own key stays out of the content-spawn set — a scheduled body and its one split copy
// must leak counted (LP) and no more than one copy per body may be reported, as for any scheduled key
for (const rulesVersion of [version, 'act3autochess@V3_1_1']) {
  test(`${rulesVersion}: the result audit refuses an uncounted or extra 集养者 split leak on a normal field`, () => {
    const data = getVersionData(rulesVersion);
    const match = makeMatch({ version: rulesVersion, data, mode: 'coop', humans: 2, fake: true, instant: false }).start();
    try {
      match.toPrep(1, { band: 'band_amiya' });
      const gd = match.m.gd;
      for (const key of ['enemy_1436_dsdivi', 'enemy_1436_dsdivi_2']) {
        const route = { motion: 'WALK', start: [9, 3], end: [9, 2], steps: [] };
        const players = [{ playerId: 'p_0', seat: 0, side: 'L', colOffset: 0, units: [], bonds: {} }];
        const spawns = [{ enemyKey: key, route, sourcePlayerId: 'p_0' }];
        const spec = { kind: 'normal', round: 1, timeLimit: 30, spawns, players };
        const h = makeBattle({
          kind: 'normal', content: 'generic', extraContent: [enemiesMod], defs: { enemies: data.enemies },
          enemies: spawns.map(s => ({ ...s, key: s.enemyKey })), players, autoFinish: true, timeLimit: spec.timeLimit,
        });
        h.step();
        const parent = h.enemies().find(e => e.defId === key);
        h.b.dealDamage(null, parent, { amount: parent.s.maxHp * 0.6, type: 'true' });
        h.runToEnd(spec.timeLimit);
        const honest = compactResult(h.result());
        const ok = validateClientResult(spec, honest, { gd });
        assert.equal(ok.ok, true, `${key}: ${ok.reason}`);
        assert.equal(ok.result.perPlayer.p_0.leaked.length, 2, key);
        const forge = (fn) => {
          const r = JSON.parse(JSON.stringify(honest));
          fn(r.perPlayer.p_0);
          return validateClientResult(spec, r, { gd });
        };
        const uncounted = forge((p) => { for (const l of p.leaked) l.counted = false; p.perfect = true; });
        assert.equal(uncounted.ok, false, `${key}: an uncounted body and copy settle as a perfect round`);
        assert.match(String(uncounted.reason), /uncounted leak/, key);
        const extra = forge((p) => { p.leaked.push({ ...p.leaked[0] }); });
        assert.equal(extra.ok, false, `${key}: a second copy of one body`);
        assert.match(String(extra.reason), /leak multiset/, key);
      }
    } finally { match.m.dispose(); }
  });
}
