// Battle replay store, untrusted import validation, quota pruning, version/content-set checks,
// and Node end-to-end recording + replay parity (including 2-player boss battle with b.pool and b.end).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';

import { createBattleRunner } from '../../public/js/battle/runner.js';
import { InPageSimHost, WorkerSimHost } from '../../public/js/battle/simHost.js';
import { WORKER_LOAD_MS } from '../helpers/simHostFixture.js';
import {
  REPLAY_KIND,
  REPLAY_VERSION,
  SHARE_PREFIX_GZIP,
  SHARE_PREFIX_RAW,
  MAX_REPLAY_BYTES,
  MAX_BATTLES_PER_MATCH,
  MAX_INPUTS_PER_BATTLE,
  MAX_UNITS_PER_PLAYER,
  MAX_SPAWNS_PER_BATTLE,
  MAX_ROUTES_PER_BATTLE,
  createReplayRecorder,
  createReplayStorage,
  sanitizeSpec,
  sanitizeReplayPackage,
  anonymizeReplay,
  serializeReplayFile,
  encodeReplayShareCode,
  parseReplayInput,
  checkReplayCompatibility,
  compareReplayOutcome,
} from '../../public/js/battle/replayStore.js';
import { createReplayPlayer } from '../../public/js/battle/replayPlayer.js';
import { createStore, initialState } from '../../public/js/store.js';
import { recordId } from '../../public/js/ui/stats.js';
import * as specMod from '../../server/sim/spec.js';
import { DataSource } from '../../server/sim/simdata.js';
import { validateC2S } from '../../shared/protocol.js';
import { PHASE } from '../../shared/constants.js';
import { DATA, makeMatch } from '../match/harness.js';

const DS = new DataSource(DATA, null);

function fakeNet() {
  const handlers = new Map();
  return {
    sent: [],
    on(t, fn) {
      if (!handlers.has(t)) handlers.set(t, new Set());
      handlers.get(t).add(fn);
      return () => handlers.get(t).delete(fn);
    },
    emit(t, msg) { for (const fn of handlers.get(t) || []) fn({ t, ...msg }); },
    send(t, fields) {
      const msg = { ...fields, t };
      assert.equal(validateC2S(msg), null, `invalid ${t}`);
      this.sent.push(msg);
      return true;
    },
    request(t, fields) {
      const msg = { ...fields, t, rid: 1 };
      assert.equal(validateC2S(msg), null, `invalid ${t}`);
      this.sent.push(msg);
      return Promise.resolve({ t: 'ok' });
    },
  };
}

function makeRunnerRig() {
  let t = 1000;
  const frames = [];
  const net = fakeNet();
  const store = createStore(initialState);
  const runner = createBattleRunner({
    net,
    store,
    doc: { hidden: false, addEventListener() {} },
    now: () => t,
    raf: (fn) => { frames.push(fn); return frames.length; },
    caf: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    loadSim: async () => ({ spec: specMod, ds: DS }),
    logger: { error() {}, warn() {}, info() {}, debug() {} },
  });
  return {
    runner,
    net,
    store,
    advance(ms, step = 1000 / 60) {
      const end = t + ms;
      while (t < end) {
        t = Math.min(end, t + step);
        const q = frames.splice(0);
        for (const fn of q) fn(t);
      }
    },
    async settle() {
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setImmediate(r));
        const q = frames.splice(0);
        for (const fn of q) fn(t);
      }
    },
  };
}

function sampleSpec(overrides = {}) {
  return {
    stageId: 'act1autochess_m01',
    round: 2,
    kind: 'normal',
    seed: 12345,
    players: [
      { playerId: 'p_0', name: '博士甲', seat: 0, bandId: 'band_amiya' },
      { playerId: 'p_1', name: '博士乙', seat: 1, bandId: 'band_sarkazb' },
    ],
    ...overrides,
  };
}

function sampleReplay(overrides = {}) {
  return {
    kind: REPLAY_KIND,
    v: REPLAY_VERSION,
    id: 'rep_test_1',
    appVersion: '0.4.2',
    version: 'act2autochess',
    cs: null,
    mode: 'coop',
    difficulty: 'NORMAL',
    stageId: 'act1autochess_m01',
    roundsPassed: 2,
    victory: true,
    recordedAt: 1_700_000_000_000,
    selfId: 'p_0',
    players: [
      { playerId: 'p_0', name: '博士甲', seat: 0, bandId: 'band_amiya', isBot: false },
      { playerId: 'p_1', name: '博士乙', seat: 1, bandId: 'band_sarkazb', isBot: false },
    ],
    battles: [
      {
        battleId: 'b_2',
        fieldId: 'f_2',
        round: 2,
        kind: 'normal',
        speed: 2,
        players: [
          { playerId: 'p_0', name: '博士甲', seat: 0, bandId: 'band_amiya', isBot: false },
          { playerId: 'p_1', name: '博士乙', seat: 1, bandId: 'band_sarkazb', isBot: false },
        ],
        spec: sampleSpec(),
        inputs: [{ tick: 30, t: 'pool', hp: 50000, acked: 1200 }],
        expected: { leaked: 0, killed: 12, bossDamage: null, duration: 25.5 },
      },
    ],
    ...overrides,
  };
}

/** Minimal in-memory IndexedDB fake for quota pruning & silent-fail tests. */
function fakeIdb() {
  const map = new Map();
  const makeReq = (fn) => {
    const req = {};
    queueMicrotask(() => {
      try { req.result = fn(); req.onsuccess?.(); } catch (e) { req.error = e; req.onerror?.(); }
    });
    return req;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore() {},
    transaction(_name, _mode) {
      const tx = {};
      const os = {
        getAll: () => makeReq(() => [...map.values()]),
        get: (id) => makeReq(() => map.get(id)),
        put: (val) => { map.set(val.id, val); },
        delete: (id) => { map.delete(id); },
        clear: () => { map.clear(); },
      };
      queueMicrotask(() => tx.oncomplete?.());
      return Object.assign(tx, { objectStore: () => os });
    },
  };
  return {
    map,
    open: () => makeReq(() => db),
  };
}

describe('replayStore format round-trip, privacy, and validation', () => {
  it('round-trips JSON and share codes (both gzip SPREP1 and raw SPREP0 fallback) and anonymizes teammates by default', async () => {
    const src = sampleReplay({ token: 'secret-tok', roomCode: 'ABCD', serverUrl: 'wss://example.com' });
    src.battles[0].spec.players[0].contentInfo = { round: 2, funds: 98765 };

    const json = serializeReplayFile(src);
    assert.ok(!json.includes('secret-tok'));
    assert.ok(!json.includes('ABCD'));
    assert.ok(!json.includes('wss://example.com'));
    assert.ok(!json.includes('98765'));

    const parsedJson = await parseReplayInput(json);
    assert.equal(parsedJson.id, src.id);
    assert.equal(parsedJson.players[0].name, 'P1', 'self anonymized to seat name by default');
    assert.equal(parsedJson.players[1].name, 'P2', 'teammate anonymized to seat name by default');
    assert.equal(parsedJson.battles[0].inputs.length, 1);

    const kept = anonymizeReplay(src, { keepPlayerNames: true });
    assert.equal(kept.players[0].name, '博士甲');
    assert.equal(kept.players[1].name, '博士乙');

    const gzCode = await encodeReplayShareCode(src, { compress: true });
    assert.ok(gzCode.startsWith(SHARE_PREFIX_GZIP) || gzCode.startsWith(SHARE_PREFIX_RAW));
    const fromGz = await parseReplayInput(gzCode);
    assert.equal(fromGz.battles[0].battleId, 'b_2');

    const rawCode = await encodeReplayShareCode(src, { compress: false });
    assert.ok(rawCode.startsWith(SHARE_PREFIX_RAW));
    const fromRaw = await parseReplayInput(rawCode);
    assert.equal(fromRaw.battles[0].battleId, 'b_2');
  });

  it('rejects malformed, newer-version, and oversized untrusted replay files', async () => {
    await assert.rejects(() => parseReplayInput('not-json'), { code: 'replay-invalid' });
    await assert.rejects(() => parseReplayInput(JSON.stringify({ kind: 'wrong', v: 1, battles: [] })), { code: 'replay-invalid' });
    await assert.rejects(() => parseReplayInput(JSON.stringify({ kind: REPLAY_KIND, v: 99, battles: [{}] })), { code: 'replay-unsupported-version' });
    await assert.rejects(() => parseReplayInput(JSON.stringify({ kind: REPLAY_KIND, v: 1, battles: [{ spec: {} }] })), { code: 'replay-invalid' });
    assert.throws(() => sanitizeReplayPackage(null), { code: 'replay-invalid' });

    const huge = 'x'.repeat(MAX_REPLAY_BYTES + 64);
    await assert.rejects(() => parseReplayInput(huge), { code: 'replay-too-large' });
  });

  it('detects appVersion mismatch, missing content sets, and outcome diffs', () => {
    const rep = sampleReplay({ appVersion: '0.4.1', cs: 'mod_pack_abc' });
    const compat = checkReplayCompatibility(rep, { currentAppVersion: '0.4.2', vanillaCs: 'vanilla_1', availableCs: ['other_cs'] });
    assert.equal(compat.appVersionMismatch, true);
    assert.equal(compat.recordedAppVersion, '0.4.1');
    assert.equal(compat.missingContentSet, 'mod_pack_abc');

    const okCompat = checkReplayCompatibility(sampleReplay({ appVersion: '0.4.2', cs: 'vanilla_1' }), { currentAppVersion: '0.4.2', vanillaCs: 'vanilla_1' });
    assert.equal(okCompat.appVersionMismatch, false);
    assert.equal(okCompat.missingContentSet, null);

    const diff = compareReplayOutcome({ leaked: 0, killed: 10, bossDamage: 5000 }, { leaked: 1, killed: 9, bossDamage: 4800 });
    assert.equal(diff.ok, false);
    assert.equal(diff.diffs.length, 3);
  });

  it('prunes oldest replays when exceeding total quota and fails silently without IndexedDB', async () => {
    const privateStore = createReplayStorage({ idb: () => null, store: createStore({ ready: false, ids: [], metas: [] }) });
    assert.equal(await privateStore.save(sampleReplay()), false);
    assert.equal(await privateStore.load('rep_test_1'), null);

    const idb = fakeIdb();
    const idxStore = createStore({ ready: false, ids: [], metas: [] });
    const storage = createReplayStorage({ idb: () => idb, maxCount: 2, maxTotalBytes: 1024 * 1024, store: idxStore });
    await storage.save(sampleReplay({ id: 'r1', recordedAt: 100 }));
    await storage.save(sampleReplay({ id: 'r2', recordedAt: 200 }));
    await storage.save(sampleReplay({ id: 'r3', recordedAt: 300 }));
    assert.deepEqual(idxStore.get().ids, ['r3', 'r2'], 'oldest replay r1 evicted');
    assert.equal(await storage.load('r1'), null);
    assert.ok(await storage.load('r2'));
  });
});

describe('Node end-to-end recording and replay parity (including 2-player boss b.pool & b.end)', () => {
  it('records a real 2-player boss battle with b.pool and b.end via BattleRunner and replays identically', async () => {
    // Advance a real coop match with 2 players to the boss phase (round 8) to obtain an authentic boss b.start spec.
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', humans: 1, bots: 1, seed: 7305, captureFrames: false, clientCombat: true, clients: false });
    h.autoHumans();
    h.m.start();
    h.run(() => h.m.phase === PHASE.BOSS || h.m.phase === PHASE.RESULT, { maxSteps: 12e6 });
    const startMsg = h.lastTo('p_0', 'b.start');
    const pubSnap = h.m.publicView();
    h.m.dispose();

    assert.ok(startMsg && startMsg.spec, 'captured real b.start spec');
    assert.equal(startMsg.spec.kind, 'boss', 'reached 2-player boss battle');

    const rig = makeRunnerRig();
    const recorder = createReplayRecorder(rig.runner, {
      getState: () => ({ pub: pubSnap, myId: 'p_0' }),
    });

    rig.net.emit('b.start', startMsg);
    await rig.settle();

    // Advance partway, inject a real b.pool shared-HP sync from the server, advance more, then b.end forced.
    rig.advance(1500);
    await rig.settle();
    const poolHp = Math.max(1000, Math.round((startMsg.spec.bossPool?.hp || 100000) * 0.4));
    rig.net.emit('b.pool', { hp: poolHp, acked: { [startMsg.fieldId]: 250 } });
    await rig.settle();

    rig.advance(1500);
    await rig.settle();
    rig.net.emit('b.end', { battleId: startMsg.battleId, reason: 'forced' });
    await rig.settle();

    const fakeRes = {
      seed: 7305,
      durationMs: 123456,
      modeId: 'mode_multi_normal',
      players: pubSnap.players,
      mode: 'coop',
      difficulty: 'NORMAL',
      roundsPassed: pubSnap.round,
      victory: false,
    };
    const pkg = recorder.finalize(fakeRes, { pub: pubSnap, selfId: 'p_0', version: 'act3autochess@V3_1_1' });
    recorder.dispose();

    assert.ok(pkg && pkg.battles.length === 1);
    assert.equal(pkg.id, recordId(fakeRes, 'p_0'), 'replay id matches ui/stats.js recordId(res, myId)');
    assert.equal(pkg.version, 'act3autochess@V3_1_1', 'preserves official game version');
    const recorded = pkg.battles[0];
    assert.ok(recorded.inputs.some((i) => i.t === 'pool' && i.hp === poolHp), 'recorded b.pool with exact tick');
    assert.ok(recorded.inputs.some((i) => i.t === 'end' && i.reason === 'forced'), 'recorded b.end with exact tick');
    assert.ok(recorded.expected, 'recorded expected original outcome');

    // Serialize through file round-trip and replay using createReplayPlayer.
    const wire = serializeReplayFile(pkg);
    const loadedPkg = await parseReplayInput(wire);

    const player = createReplayPlayer({
      createHost: () => new InPageSimHost({ loadSim: async () => ({ spec: specMod, ds: DS }) }),
      resolveContent: async () => ({ cs: 'vanilla', data: DATA }),
    });
    await player.loadBattle(loadedPkg.battles[0], { autoPlay: false });
    const report = await player.runToEnd();
    assert.ok(report && report.verification.ok, `replay outcome matched original: ${JSON.stringify(report)}`);

    // Seek backward to tick 15 and re-run to end: must still produce identical outcome.
    await player.seekToTick(15);
    const reportAfterSeek = await player.runToEnd();
    assert.ok(reportAfterSeek && reportAfterSeek.verification.ok, `post-seek outcome matched: ${JSON.stringify(reportAfterSeek)}`);
    player.dispose();
  });

  it('rejects corrupted BattleSpec internal structures on import instead of dropping players', async () => {
    const valid = sampleReplay();
    const badSpecs = [
      // Null / primitive player entries
      { ...valid.battles[0].spec, players: [null] },
      { ...valid.battles[0].spec, players: ['p1'] },
      // Missing playerId
      { ...valid.battles[0].spec, players: [{ name: 'NoId', units: [] }] },
      // Non-array units or corrupted unit entry
      { ...valid.battles[0].spec, players: [{ playerId: 'p1', units: 'bad' }] },
      { ...valid.battles[0].spec, players: [{ playerId: 'p1', units: [{ row: 1, col: 2 }] }] },
      { ...valid.battles[0].spec, players: [{ playerId: 'p1', units: [{ chessId: 'c1', row: 'NaN', col: 1 }] }] },
      // Non-object bonds
      { ...valid.battles[0].spec, players: [{ playerId: 'p1', units: [], bonds: [] }] },
      // Corrupted spawns / routes / boss
      { ...valid.battles[0].spec, spawns: [{ time: 1 }] },
      { ...valid.battles[0].spec, routes: ['bad-route'] },
      { ...valid.battles[0].spec, boss: { poolMax: 0 } },
    ];
    for (const badSpec of badSpecs) {
      const payload = { ...valid, battles: [{ ...valid.battles[0], spec: badSpec }] };
      await assert.rejects(
        () => parseReplayInput(JSON.stringify(payload)),
        (err) => err && err.code === 'replay-invalid',
        `should reject bad spec: ${JSON.stringify(badSpec)}`,
      );
    }
    // A package containing one valid battle and one corrupted battle must also be rejected as a whole.
    const mixed = {
      ...valid,
      battles: [
        valid.battles[0],
        { ...valid.battles[0], battleId: 'b_bad', spec: { ...valid.battles[0].spec, players: [null] } },
      ],
    };
    await assert.rejects(
      () => parseReplayInput(JSON.stringify(mixed)),
      (err) => err && err.code === 'replay-invalid',
    );
  });

  it('isolates consecutive matches in the same room while keeping reconnect and duplicate m.result safe', () => {
    const listeners = new Map();
    const fakeRunner = {
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      },
      emit(ev, data) {
        for (const fn of listeners.get(ev) || []) fn(data);
      },
    };
    let curState = {
      room: { code: 'ROOM42' },
      pub: { seed: 1001, round: 1, players: [{ playerId: 'p_0', seat: 0, name: 'A' }] },
      myId: 'p_0',
    };
    const recorder = createReplayRecorder(fakeRunner, { getState: () => curState });
    const baseSpec = sampleReplay().battles[0].spec;

    // Match 1: round 1 + mid-match reconnect (same room & seed, re-sent b.start) + round 2.
    fakeRunner.emit('replay:start', { battleId: 'm1_r1', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 1 } });
    // Reconnect re-sends m1_r1, then continues to m1_r2: must NOT wipe m1_r1.
    fakeRunner.emit('replay:start', { battleId: 'm1_r1', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 1 } });
    curState = { ...curState, pub: { ...curState.pub, round: 2 } };
    fakeRunner.emit('replay:start', { battleId: 'm1_r2', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 2 } });

    const res1 = { seed: 1001, durationMs: 50000, modeId: 'mode_multi_normal', players: curState.pub.players, mode: 'coop', difficulty: 'NORMAL', roundsPassed: 2, victory: true };
    const pkg1 = recorder.finalize(res1, { pub: curState.pub, selfId: 'p_0' });
    assert.equal(pkg1.battles.length, 2);
    assert.deepEqual(pkg1.battles.map((b) => b.battleId), ['m1_r1', 'm1_r2']);

    // Duplicate / re-sent m.result for Match 1 returns the exact same package idempotently.
    const pkg1Dup = recorder.finalize(res1, { pub: curState.pub, selfId: 'p_0' });
    assert.equal(pkg1Dup, pkg1);

    // Match 2 in the SAME room (ROOM42) with new seed: must NOT contain Match 1's battles.
    curState = {
      room: { code: 'ROOM42' },
      pub: { seed: 2002, round: 1, players: [{ playerId: 'p_0', seat: 0, name: 'A' }] },
      myId: 'p_0',
    };
    fakeRunner.emit('replay:start', { battleId: 'm2_r1', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 1 } });
    const res2 = { seed: 2002, durationMs: 40000, modeId: 'mode_multi_normal', players: curState.pub.players, mode: 'coop', difficulty: 'NORMAL', roundsPassed: 1, victory: false };
    const pkg2 = recorder.finalize(res2, { pub: curState.pub, selfId: 'p_0' });
    assert.equal(pkg2.battles.length, 1);
    assert.deepEqual(pkg2.battles.map((b) => b.battleId), ['m2_r1']);
    recorder.dispose();
  });

  it('records actual Worker effective tick when b.pool and b.end arrive while step(15) is in flight', async (t) => {
    // Build a real 2-player boss battle spec from a live Match.
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', humans: 1, bots: 1, seed: 7305, captureFrames: false, clientCombat: true, clients: false });
    h.autoHumans();
    h.m.start();
    h.run(() => h.m.phase === PHASE.BOSS || h.m.phase === PHASE.RESULT, { maxSteps: 12e6 });
    const startMsg = h.lastTo('p_0', 'b.start');
    const pubSnap = h.m.publicView();
    h.m.dispose();
    assert.ok(startMsg && startMsg.spec && startMsg.spec.kind === 'boss', 'captured real 2-player boss BattleSpec');

    // Wire BattleRunner with a REAL Node WorkerSimHost (simWorkerNode.mjs).
    const cs = 'a'.repeat(64);
    const set = { cs, data: DATA };
    const net = fakeNet();
    const store = createStore(initialState);
    store.patch('me', { playerId: 'p_0' });
    store.patch('match', { public: { ...pubSnap, phase: 'COMBAT', paused: false } });
    let nowMs = 1000;
    const createdHosts = [];
    const runner = createBattleRunner({
      net,
      store,
      doc: { hidden: false, addEventListener() {} },
      now: () => nowMs,
      raf: () => 1,
      caf: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      logger: { error() {}, warn() {}, info() {}, debug() {} },
      contentFor: async () => set,
      simContent: () => set,
      vanillaCs: () => 'b'.repeat(64),
      createHost: () => {
        const host = new WorkerSimHost({
          loadTimeoutMs: WORKER_LOAD_MS,
          workerFactory: () => {
            const w = new Worker(new URL('../helpers/simWorkerNode.mjs', import.meta.url));
            const port = { postMessage: (msg) => w.postMessage(msg), terminate: () => w.terminate() };
            w.on('message', (data) => port.onmessage?.({ data }));
            w.on('error', (err) => port.onerror?.(err));
            return port;
          },
        });
        createdHosts.push(host);
        return host;
      },
    });
    t.after(() => {
      runner.dispose();
      for (const host of createdHosts) host.stop();
    });

    const recorder = createReplayRecorder(runner, {
      getState: () => ({ pub: pubSnap, room: { code: 'W1' }, myId: 'p_0' }),
    });
    t.after(() => recorder.dispose());

    // Start boss battle in the real Worker at tick 0 with speed 4 (ticksPerFrameCap(4) = 16).
    const bossSpec = { ...startMsg.spec, cs };
    await runner.onStart({ ...startMsg, speed: 4, elapsed: 0, spec: bossSpec });
    assert.equal(recorder.battleCount, 1, 'Worker boss battle started');

    // Trigger a 15-tick step (125ms at 4x speed = 15 ticks) WITHOUT awaiting its Worker response,
    // and immediately emit b.pool and b.end while step(15) is still in flight!
    // Worker processes FIFO: step(15) -> syncPool -> forceEnd, so effective tick MUST be 15, NOT 0.
    nowMs += 125;
    runner._frame();
    const poolHp = Math.max(1000, Math.round((bossSpec.boss?.poolHp || 100000) * 0.4));
    net.emit('b.pool', { hp: poolHp, acked: { [startMsg.fieldId]: 123 } });
    net.emit('b.end', { battleId: startMsg.battleId, reason: 'forced' });

    // Wait for Worker FIFO queue (step(15) -> syncPool -> forceEnd) to settle.
    for (let i = 0; i < 200; i++) {
      await new Promise((r) => setTimeout(r, 15));
      if (runner.state().finished) break;
    }

    const fakeRes = {
      seed: 7305,
      durationMs: 500,
      modeId: 'mode_multi_normal',
      players: pubSnap.players,
      mode: 'coop',
      difficulty: 'NORMAL',
      roundsPassed: pubSnap.round,
      victory: false,
    };
    const pkg = recorder.finalize(fakeRes, { pub: pubSnap, selfId: 'p_0', version: 'act3autochess@V3_1_1' });
    assert.ok(pkg && pkg.battles.length === 1);
    const recorded = pkg.battles[0];
    const poolEv = recorded.inputs.find((i) => i.t === 'pool');
    const endEv = recorded.inputs.find((i) => i.t === 'end');
    assert.ok(poolEv, 'recorded b.pool');
    assert.ok(endEv, 'recorded b.end');
    assert.equal(poolEv.tick, 15, 'b.pool recorded actual Worker effective tick 15, not cached 0');
    assert.equal(endEv.tick, 15, 'b.end recorded actual Worker effective tick 15, not cached 0');

    // Verify replaying the recorded package reproduces the exact outcome.
    const player = createReplayPlayer({
      createHost: () => new InPageSimHost({ loadSim: async () => ({ spec: specMod, ds: DS }) }),
      resolveContent: async () => ({ cs: 'vanilla', data: DATA }),
    });
    await player.loadBattle(recorded, { autoPlay: false });
    const report = await player.runToEnd();
    assert.ok(report && report.verification.ok, `Worker replay outcome matched: ${JSON.stringify(report)}`);
    player.dispose();
  });

  it('drains WorkerSimHost events across probe, seek, and forceEnd, emits final frame, and flags missing expected', async (t) => {
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', humans: 1, bots: 1, seed: 7305, captureFrames: false, clientCombat: true, clients: false });
    h.autoHumans();
    h.m.start();
    h.run(() => h.m.phase === PHASE.BOSS || h.m.phase === PHASE.RESULT, { maxSteps: 12e6 });
    const startMsg = h.lastTo('p_0', 'b.start');
    h.m.dispose();
    assert.ok(startMsg && startMsg.spec);

    const cs = 'c'.repeat(64);
    const createdHosts = [];
    const player = createReplayPlayer({
      createHost: () => {
        const host = new WorkerSimHost({
          loadTimeoutMs: WORKER_LOAD_MS,
          workerFactory: () => {
            const w = new Worker(new URL('../helpers/simWorkerNode.mjs', import.meta.url));
            const port = { postMessage: (msg) => w.postMessage(msg), terminate: () => w.terminate() };
            w.on('message', (data) => port.onmessage?.({ data }));
            w.on('error', (err) => port.onerror?.(err));
            return port;
          },
        });
        createdHosts.push(host);
        return host;
      },
      resolveContent: async () => ({ cs, data: DATA }),
    });
    t.after(() => {
      player.dispose();
      for (const host of createdHosts) host.stop();
    });

    const snaps = [];
    player.on('snap', (s) => snaps.push(s));
    const entryNoExpected = {
      battleId: startMsg.battleId,
      fieldId: startMsg.fieldId,
      round: startMsg.spec.round || 1,
      kind: 'boss',
      speed: 2,
      players: [],
      spec: { ...startMsg.spec, cs },
      inputs: [{ tick: 20, t: 'end', reason: 'forced' }],
      expected: null,
    };

    // probeDuration runs because expected is null; WorkerSimHost.events must stay drained (0).
    await player.loadBattle(entryNoExpected, { autoPlay: false, probeDuration: true });
    assert.equal(createdHosts.length, 1);
    assert.equal(createdHosts[0].events.length, 0, 'WorkerSimHost events drained after probe & start');

    const snapsBefore = snaps.length;
    const report = await player.runToEnd();
    assert.equal(createdHosts[0].events.length, 0, 'WorkerSimHost events drained after seek & forceEnd');
    assert.equal(snaps.length - snapsBefore, 1, 'seek-to-end emits exactly one final snapshot without duplicate');
    assert.equal(report.verification.ok, false, 'missing expected must not be reported as ok');
    assert.equal(report.verification.missingExpected, true);
    assert.deepEqual(compareReplayOutcome(null, { leaked: 0, killed: 1, bossDamage: 0 }), {
      ok: false,
      missingExpected: true,
      diffs: [],
    });
  });

  it('still records replay:end with Worker tick if runner.clear() runs while forceEnd RPC is in flight', async (t) => {
    const h = makeMatch({ mode: 'coop', difficulty: 'NORMAL', humans: 1, bots: 1, seed: 7305, captureFrames: false, clientCombat: true, clients: false });
    h.autoHumans();
    h.m.start();
    h.run(() => h.m.phase === PHASE.BOSS || h.m.phase === PHASE.RESULT, { maxSteps: 12e6 });
    const startMsg = h.lastTo('p_0', 'b.start');
    const pubSnap = h.m.publicView();
    h.m.dispose();
    assert.ok(startMsg && startMsg.spec);

    const cs = 'd'.repeat(64);
    const set = { cs, data: DATA };
    const net = fakeNet();
    const store = createStore(initialState);
    store.patch('me', { playerId: 'p_0' });
    store.patch('match', { public: { ...pubSnap, phase: 'COMBAT', paused: false } });
    let nowMs = 1000;
    const createdHosts = [];
    const runner = createBattleRunner({
      net,
      store,
      doc: { hidden: false, addEventListener() {} },
      now: () => nowMs,
      raf: () => 1,
      caf: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      logger: { error() {}, warn() {}, info() {}, debug() {} },
      contentFor: async () => set,
      simContent: () => set,
      vanillaCs: () => 'e'.repeat(64),
      createHost: () => {
        const host = new WorkerSimHost({
          loadTimeoutMs: WORKER_LOAD_MS,
          workerFactory: () => {
            const w = new Worker(new URL('../helpers/simWorkerNode.mjs', import.meta.url));
            const port = { postMessage: (msg) => w.postMessage(msg), terminate: () => w.terminate() };
            w.on('message', (data) => port.onmessage?.({ data }));
            w.on('error', (err) => port.onerror?.(err));
            return port;
          },
        });
        createdHosts.push(host);
        return host;
      },
    });
    t.after(() => {
      runner.dispose();
      for (const host of createdHosts) host.stop();
    });

    const recordedEnds = [];
    const recordedFinishes = [];
    runner.on('replay:end', (ev) => recordedEnds.push(ev));
    runner.on('replay:finish', (ev) => recordedFinishes.push(ev));
    const recorder = createReplayRecorder(runner, {
      getState: () => ({ pub: pubSnap, room: { code: 'W2' }, myId: 'p_0' }),
    });
    t.after(() => recorder.dispose());
    await runner.onStart({ ...startMsg, speed: 4, elapsed: 0, spec: { ...startMsg.spec, cs } });

    // Queue step(15) + b.end, then immediately clear() (simulating phase flip to prep/result before RPC settles).
    nowMs += 125;
    runner._frame();
    net.emit('b.end', { battleId: startMsg.battleId, reason: 'timeout' });
    runner.clear({ keepMetrics: true });

    for (let i = 0; i < 200 && (!recordedEnds.length || !recordedFinishes.length); i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(recordedEnds.length, 1, 'replay:end must still fire even after runner.clear()');
    assert.equal(recordedEnds[0].tick, 15);
    assert.equal(recordedEnds[0].reason, 'timeout');
    assert.equal(recordedFinishes.length, 1, 'replay:finish must still fire when clear() races forceEnd');
    assert.ok(recordedFinishes[0].result, 'replay:finish carries compact result from forceEnd packet');
    const pkg = recorder.finalize({
      seed: 7305, durationMs: 500, modeId: 'mode_multi_normal', players: pubSnap.players,
      mode: 'coop', difficulty: 'NORMAL', roundsPassed: pubSnap.round, victory: false,
    }, { pub: pubSnap, selfId: 'p_0' });
    assert.ok(pkg.battles[0].expected, 'recorder preserved expected outcome despite clear() race');
  });

  it('isolates consecutive matches in the same room via battleId prefix even when pub lacks matchId and seed', () => {
    const listeners = new Map();
    const fakeRunner = {
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
        return () => listeners.get(ev)?.delete(fn);
      },
      emit(ev, data) { for (const fn of listeners.get(ev) || []) fn(data); },
    };
    const pubWithoutSeed = { round: 1, players: [{ playerId: 'p_0', seat: 0, name: 'A' }] };
    const recorder = createReplayRecorder(fakeRunner, {
      getState: () => ({ room: { code: 'ROOM99' }, pub: pubWithoutSeed, myId: 'p_0' }),
    });
    const baseSpec = sampleReplay().battles[0].spec;
    // Match 1 (prefix 1111-1), two rounds, NO m.result yet before Match 2 starts in same room (prefix 2222-2).
    fakeRunner.emit('replay:start', { battleId: '1111-1.1.1', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 1 } });
    fakeRunner.emit('replay:start', { battleId: '1111-1.2.2', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 2 } });
    assert.equal(recorder.battleCount, 2);
    fakeRunner.emit('replay:start', { battleId: '2222-2.1.1', fieldId: 'f1', kind: 'normal', speed: 2, spec: { ...baseSpec, round: 1 } });
    assert.equal(recorder.battleCount, 1, 'new battleId prefix cleared previous unfinished match');
    recorder.dispose();
  });

  it('strips only contentInfo.funds and rejects truncated battles, bad inputs, or oversized spec arrays', async () => {
    const valid = sampleReplay();
    const specWithInfo = {
      ...valid.battles[0].spec,
      players: [{
        ...valid.battles[0].spec.players[0],
        contentInfo: { round: 5, funds: 42, shopLevel: 4 },
      }],
    };
    const cleaned = sanitizeSpec(specWithInfo);
    assert.ok(cleaned);
    assert.equal(Object.hasOwn(cleaned.players[0].contentInfo, 'funds'), false);
    assert.equal(cleaned.players[0].contentInfo.round, 5);
    assert.equal(cleaned.players[0].contentInfo.shopLevel, 4);

    // Reject too many battles (no silent truncation).
    const tooManyBattles = {
      ...valid,
      battles: Array.from({ length: MAX_BATTLES_PER_MATCH + 1 }, (_, i) => ({ ...valid.battles[0], battleId: `b_${i}` })),
    };
    assert.throws(() => sanitizeReplayPackage(tooManyBattles), (err) => err?.code === 'replay-invalid');

    // Reject too many inputs or invalid input entries (no silent drop).
    const tooManyInputs = {
      ...valid,
      battles: [{
        ...valid.battles[0],
        inputs: Array.from({ length: MAX_INPUTS_PER_BATTLE + 1 }, (_, i) => ({ tick: i, t: 'pool', hp: 100 })),
      }],
    };
    assert.throws(() => sanitizeReplayPackage(tooManyInputs), (err) => err?.code === 'replay-invalid');

    const badInputEntry = {
      ...valid,
      battles: [{ ...valid.battles[0], inputs: [{ tick: 1, t: 'unknown' }] }],
    };
    assert.throws(() => sanitizeReplayPackage(badInputEntry), (err) => err?.code === 'replay-invalid');

    // Reject oversized units / spawns / routes arrays.
    const tooManyUnits = {
      ...valid.battles[0].spec,
      players: [{
        playerId: 'p1',
        units: Array.from({ length: MAX_UNITS_PER_PLAYER + 1 }, (_, i) => ({ chessId: `c_${i}`, row: 0, col: 0 })),
      }],
    };
    assert.equal(sanitizeSpec(tooManyUnits), null);

    const tooManySpawns = {
      ...valid.battles[0].spec,
      spawns: Array.from({ length: MAX_SPAWNS_PER_BATTLE + 1 }, (_, i) => ({ enemyKey: `e_${i}`, time: 0 })),
    };
    assert.equal(sanitizeSpec(tooManySpawns), null);

    const tooManyRoutes = {
      ...valid.battles[0].spec,
      routes: Array.from({ length: MAX_ROUTES_PER_BATTLE + 1 }, () => ({ motion: 'WALK' })),
    };
    assert.equal(sanitizeSpec(tooManyRoutes), null);

    // Uncompressed SPREP0 share code for Safari 15 round-trips cleanly.
    const rawCode = await encodeReplayShareCode(valid, { compress: false });
    assert.ok(rawCode.startsWith(SHARE_PREFIX_RAW));
    const parsedRaw = await parseReplayInput(rawCode);
    assert.equal(parsedRaw.battles.length, valid.battles.length);
  });
});
