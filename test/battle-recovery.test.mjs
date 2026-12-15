import assert from 'node:assert/strict';
import test from 'node:test';
import { createBattleRunner } from '../public/js/battle/runner.js';
import { loadBrowserSim } from '../public/js/battle/simLoader.js';
import { warmSimulationData } from '../public/js/battle/priority.js';
import { runtimeHealth, setSimulationSource } from '../public/js/diag.js';
import { validateC2S } from '../shared/protocol.js';
import { Match } from '../server/match/Match.js';
import { VirtualScheduler } from '../server/match/scheduler.js';
import { getData } from '../server/data.js';

const start = { battleId: 'test.1.n:p1', fieldId: 'n:p1', kind: 'normal', authoritative: true,
  spec: { players: [{ playerId: 'p1', units: [] }] } };

function client(t, options) {
  const sent = [];
  const post = (type, payload) => sent.push({ t: type, ...payload });
  const runner = createBattleRunner({ net: { request: post, send: post }, store: { patch() {} }, ...options });
  t.after(() => runner.dispose());
  return { runner, sent };
}

test('stalled startup: duplicate starts share the deadline, late success cannot resume authority', async t => {
  const load = Promise.withResolvers();
  let constructed = false;
  const { runner, sent } = client(t, {
    startTimeoutMs: 20, loadSim: () => load.promise, createHost() { constructed = true; },
  });
  await Promise.all([runner.onStart(start), runner.onStart(start)]);
  assert.deepEqual(sent, [{ t: 'b.unavailable', battleId: start.battleId, reason: 'timeout' }]);
  assert.equal(validateC2S(sent[0]), null);
  assert.equal(runner.state(), null);
  assert.equal(runner.diagnostics().failure, 'timeout');
  assert.equal(runner.diagnostics().handoff, 'requested');
  runner.onEnd({ battleId: 'old', reason: 'takeover' });
  assert.equal(runner.diagnostics().handoff, 'requested');
  runner.onEnd({ battleId: start.battleId, reason: 'takeover' });
  assert.equal(runner.diagnostics().handoff, 'confirmed');
  load.resolve({});
  await runner.ensureSim();
  assert.equal(constructed, false);
});

test('discarded, watched and already transferred battles cannot ask for takeover', async t => {
  for (const which of ['clear', 'watch', 'takeover']) {
    const load = Promise.withResolvers();
    const { runner, sent } = client(t, { loadSim: () => load.promise });
    const ready = runner.onStart({ ...start, watch: which === 'watch' });
    if (which === 'clear') runner.clear();
    if (which === 'takeover') runner.onEnd({ battleId: start.battleId, reason: 'takeover' });
    load.reject(new Error('offline'));
    await ready;
    assert.deepEqual(sent, [], which);
    assert.equal(runner.state(), null);
  }
});

test('construction and plugin failure report once, never as a battle result', async t => {
  for (const remote of [false, true]) {
    const { runner, sent } = client(t, {
      loadSim: async () => ({ remote }),
      createHost: (_, fail) => ({
        remote, stop() {}, async load() {},
        start() {
          const err = new Error('construction failed');
          if (remote) fail(err); // the Worker callback precedes its RPC rejection
          throw err;
        },
      }),
    });
    await runner.onStart(start);
    assert.deepEqual(sent, [{ t: 'b.unavailable', battleId: start.battleId, reason: remote ? 'worker' : 'start' }]);
  }
});

test('only the missing simulation table is retried; a delayed load catches up on the field clock', async t => {
  const data = getData();
  const calls = [];
  const sim = await loadBrowserSim({
    base: new URL('../server/sim/', import.meta.url).href,
    reuse: name => name === 'waves' ? null : data[name], reuseOwner: () => null,
    fetchFn: async url => {
      calls.push(url);
      if (calls.length === 1) throw new Error('connection interrupted');
      return { ok: true, json: async () => data.waves };
    },
  });
  assert.deepEqual(calls, ['/data/waves.json', '/data/waves.json']);
  assert.equal(sim.raw.waves, data.waves);
  const load = Promise.withResolvers();
  let now = 0;
  const { runner } = client(t, {
    loadSim: () => load.promise, now: () => now, raf: cb => setImmediate(cb), caf: clearImmediate,
  });
  const ready = runner.onStart({ ...start, speed: 2, spec: { ...start.spec,
    spawns: [{ key: 'enemy_1422_lrsldr', time: 10, route: 0 }] } });
  now = 200;
  runner.setPaused(true);
  now += 5000;
  runner.setPaused(false);
  now += 300;
  load.resolve(sim);
  await ready;
  assert.equal(runner.currentBattle()?.time, 1);
  setSimulationSource(() => runner.diagnostics());
  t.after(() => setSimulationSource(null));
  const view = { mode: 'battle', framesDrawn: 12, drawMs: 10, snapshotMs: 3200 };
  assert.equal(runtimeHealth(view).simulation.ticks, 30);
  assert.equal(runtimeHealth(view).rendering.status, 'noInput');
  assert.equal(runtimeHealth({ ...view, drawMs: 3500 }).rendering.status, 'stalled');
  assert.equal(runtimeHealth(view, true).rendering.status, 'hidden');
  now += 4000;
  assert.equal(runtimeHealth(view).simulation.status, 'stalled');
  runner.setPaused(true);
  assert.equal(runtimeHealth(view).simulation.status, 'paused');
  assert.equal(runtimeHealth(view).rendering.status, 'drawing');
  runner.clear();
  assert.equal(runtimeHealth(view).simulation.previous, true);
  assert.equal(runtimeHealth(view).simulation.ticks, 30);
});

test('a room change stops queued speculative reads and never mixes another content set into the simulation', async () => {
  const load = Promise.withResolvers();
  const pending = [];
  let owner = null;
  const cache = { contentId: () => owner, load(n) { pending.push(n); return load.promise; } };
  const warm = warmSimulationData(cache, () => true);
  assert.equal(pending.length, 4);
  const data = getData();
  const requested = [];
  const wave = Promise.withResolvers();
  const sim = loadBrowserSim({
    base: new URL('../server/sim/', import.meta.url).href,
    reuseOwner: cache.contentId,
    reuse(n) {
      if (n === 'waves') { wave.resolve(); return load.promise; }
      return data[n];
    },
    fetchFn: async url => {
      requested.push(url);
      return { ok: true, json: () => data.waves };
    },
  });
  await wave.promise;
  await new Promise(resolve => setImmediate(resolve));
  owner = 'another-set';
  load.resolve({ wrong: true });
  await warm;
  assert.equal(pending.length, 4);
  assert.equal((await sim).raw.waves, data.waves);
  assert.deepEqual(requested, ['/data/waves.json']);
});

test('only the live authority may return a field, once, without claiming an outcome', t => {
  const match = new Match({
    seats: ['p1', 'p2'].map((playerId, seat) => ({ playerId, name: playerId, seat, connected: true })),
    mode: 'coop', difficulty: 'NORMAL', clientCombat: true, data: getData(),
    scheduler: new VirtualScheduler({ instantCombat: false }), send() {}, broadcast() {}, onEnd() {},
  });
  t.after(() => match.dispose());
  const field = match._ccField({ fieldId: start.fieldId, kind: start.kind, players: ['p1'], opts: start.spec });
  match._launch([field]);
  const msg = { t: 'b.unavailable', battleId: field.battleId, reason: 'load' };
  assert.ok(validateC2S({ ...msg, reason: 'other' }));
  match.handle('p2', msg);
  match.handle('p1', { ...msg, battleId: 'previous' });
  assert.equal(field.mode, 'client');
  match.handle('p1', msg);
  match.handle('p1', msg);
  assert.equal(field.mode, 'server');
  assert.equal(field.resultSource, 'server');
  assert.equal(field.deadlineTimer, null);
  assert.equal(match.verifyStats.takeovers, 1);
  assert.equal(match.verifyStats.rejected, 0);
  assert.deepEqual(match.errors, []);
});
