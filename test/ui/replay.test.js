// Battle replay store, untrusted import validation, quota pruning, version/content-set checks,
// and Node end-to-end recording + replay parity (including 2-player boss battle with b.pool and b.end).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createBattleRunner } from '../../public/js/battle/runner.js';
import { InPageSimHost } from '../../public/js/battle/simHost.js';
import {
  REPLAY_KIND,
  REPLAY_VERSION,
  SHARE_PREFIX_GZIP,
  SHARE_PREFIX_RAW,
  MAX_REPLAY_BYTES,
  createReplayRecorder,
  createReplayStorage,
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
    src.battles[0].spec.scripts = ['alert(1)'];

    const json = serializeReplayFile(src);
    assert.ok(!json.includes('secret-tok'));
    assert.ok(!json.includes('ABCD'));
    assert.ok(!json.includes('wss://example.com'));
    assert.ok(!json.includes('alert(1)'));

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
});
