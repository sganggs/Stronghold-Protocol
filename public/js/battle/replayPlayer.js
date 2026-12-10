// WorkerSimHost-backed deterministic battle replay controller.
//
// Pure display replica: never sends b.progress / b.result or any network traffic.
// Backward timeline seeks rebuild from `entry.spec` and fast-forward in slices inside WorkerSimHost
// without storing per-frame snapshots or blocking the UI thread. Recorded `b.pool` and `b.end`
// inputs are re-applied at their exact recorded battle tickCount.

import { WorkerSimHost } from './simHost.js';
import { keepsState, EV_SLICE, ticksPerFrameCap } from './runner.js';
import { extractBattleOutcome, compareReplayOutcome } from './replayStore.js';

const TICK = 1 / 30;
const SEEK_SLICE = 300; // <= simWorkerRuntime's 600-tick RPC cap
const MAX_PLAY_TICKS = 600;

/**
 * Create a battle replay player.
 * @param {{
 *   createHost?: () => any,
 *   resolveContent: (cs: string | null) => Promise<{ cs: string, data: any, scripts?: any[] }>,
 *   now?: () => number,
 *   raf?: (fn: (ts: number) => void) => number,
 *   caf?: (id: number) => void,
 * }} deps
 */
export function createReplayPlayer({
  createHost = () => new WorkerSimHost(),
  resolveContent,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  raf = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(() => fn(now()), 16)),
  caf = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id)),
} = {}) {
  const listeners = new Map();
  let host = null;
  let loadedCs = null;
  let entry = null;
  let inputs = [];
  let inputIdx = 0;
  let playing = false;
  let speed = 1;
  let seeking = false;
  let disposed = false;
  let loadSeq = 0;
  let frameId = null;
  let playStartWall = 0;
  let playStartTick = 0;
  let stepping = false;
  let finishedReported = false;
  let outcomeReport = null;
  let knownDuration = null;

  function on(ev, fn) {
    if (!listeners.has(ev)) listeners.set(ev, new Set());
    listeners.get(ev).add(fn);
    return () => listeners.get(ev)?.delete(fn);
  }
  function emit(ev, payload) {
    const set = listeners.get(ev);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch { /* ignore listener errors */ }
    }
  }

  function currentTick() {
    return host?.battle?.tickCount || 0;
  }
  function currentTime() {
    return Number(host?.battle?.time) || 0;
  }
  function isFinished() {
    return !!host?.battle?.finished;
  }

  function publishState() {
    emit('state', {
      playing,
      speed,
      seeking,
      tick: currentTick(),
      time: currentTime(),
      finished: isFinished(),
      duration: knownDuration ?? entry?.expected?.duration ?? null,
      outcome: outcomeReport,
      battleId: entry?.battleId || null,
    });
  }

  function emitFieldMeta() {
    if (!host?.battle || !entry) return;
    const rawMeta = typeof host.battle.fieldMeta === 'function' ? host.battle.fieldMeta() : { units: [] };
    emit('field', {
      ...rawMeta,
      fieldId: entry.fieldId || entry.spec?.fieldId || entry.battleId,
      battleId: entry.battleId,
      kind: entry.kind || entry.spec?.kind || 'normal',
      speed,
      local: true,
    });
  }

  function collectStateEvents(pkt, out) {
    if (!pkt) return;
    if (Array.isArray(pkt.slices)) {
      for (const s of pkt.slices) {
        const ev = (s.ev || []).filter(keepsState);
        if (ev.length) out.push({ gt: s.gt, ev });
      }
    }
    const ev = (pkt.ev || []).filter(keepsState);
    if (ev.length) out.push({ gt: currentTime(), ev });
  }

  function drainHostEvents(h = host) {
    try { h?.battle?.drainEvents?.(); } catch { /* ignore */ }
  }

  function emitPacket(pkt, { catchup = false } = {}) {
    if (!pkt || !entry) return;
    const fieldId = entry.fieldId || entry.spec?.fieldId || entry.battleId;
    if (Array.isArray(pkt.slices)) {
      for (const s of pkt.slices) {
        const ev = catchup ? (s.ev || []).filter(keepsState) : (s.ev || []);
        if (ev.length) emit('ev', { fieldId, gt: s.gt, ev });
      }
    }
    const ev = catchup ? (pkt.ev || []).filter(keepsState) : (pkt.ev || []);
    if (ev.length) emit('ev', { fieldId, gt: currentTime(), ev });
    if (pkt.snap) emit('snap', { ...pkt.snap, fieldId });
    drainHostEvents();
  }

  function checkFinished() {
    if (!host?.battle?.finished || finishedReported || !entry) return;
    finishedReported = true;
    playing = false;
    stopLoop();
    let compact = null;
    try {
      compact = host.compactResult({
        bossLike: ['boss', 'hidden'].includes(entry.kind || entry.spec?.kind),
        battleId: entry.battleId,
      });
    } catch { /* ignore */ }
    const actual = extractBattleOutcome(compact, host.battle);
    const verification = compareReplayOutcome(entry.expected, actual);
    outcomeReport = { expected: entry.expected, actual, verification };
    emit('finish', { battleId: entry.battleId, ...outcomeReport });
    publishState();
  }

  async function applyDueInputs(upToTick, seq, { emitFrame = true } = {}) {
    while (inputIdx < inputs.length && inputs[inputIdx].tick <= upToTick) {
      if (disposed || seq !== loadSeq || !host || host.stopped) return;
      const inp = inputs[inputIdx++];
      if (inp.t === 'pool') {
        await host.syncPool(inp.hp, inp.acked);
      } else if (inp.t === 'end') {
        const pkt = await host.forceEnd(inp.reason);
        if (disposed || seq !== loadSeq) return;
        if (pkt && emitFrame) emitPacket(pkt, { catchup: false });
        else drainHostEvents();
        if (host.battle?.finished) {
          if (emitFrame) checkFinished();
          return;
        }
      }
    }
  }

  async function ensureHostFor(cs) {
    const wantCs = cs || 'vanilla';
    if (host && !host.stopped && loadedCs === wantCs) return host;
    if (host) {
      try { host.stop(); } catch { /* ignore */ }
      host = null;
      loadedCs = null;
    }
    const content = await resolveContent(cs || null);
    if (disposed) return null;
    const h = createHost();
    await h.load(content.cs || wantCs, { ...content, cs: content.cs || wantCs });
    if (disposed) {
      try { h.stop(); } catch { /* ignore */ }
      return null;
    }
    host = h;
    loadedCs = wantCs;
    return host;
  }

  function stopLoop() {
    if (frameId != null) {
      caf(frameId);
      frameId = null;
    }
  }

  function resetClockAnchor() {
    playStartWall = now();
    playStartTick = currentTick();
  }

  function scheduleLoop() {
    if (disposed || !playing || seeking || isFinished() || frameId != null) return;
    frameId = raf(tickFrame);
  }

  async function tickFrame() {
    frameId = null;
    if (disposed || !playing || seeking || !host || !entry || isFinished()) return;
    if (stepping) {
      scheduleLoop();
      return;
    }
    const seq = loadSeq;
    const elapsedSec = Math.max(0, (now() - playStartWall) / 1000);
    const desiredTick = playStartTick + Math.floor((elapsedSec * speed) / TICK);
    const delta = desiredTick - currentTick();
    // If tab was backgrounded for a long time, re-anchor instead of jumping huge gaps uncontrollably.
    if (delta > 30 * 5) {
      resetClockAnchor();
      scheduleLoop();
      return;
    }
    const want = Math.min(ticksPerFrameCap(speed), delta);
    if (want <= 0) {
      scheduleLoop();
      return;
    }
    stepping = true;
    try {
      let rem = want;
      while (rem > 0 && !isFinished() && !disposed && seq === loadSeq) {
        await applyDueInputs(currentTick(), seq);
        if (disposed || seq !== loadSeq || isFinished()) break;
        let n = rem;
        if (inputIdx < inputs.length && inputs[inputIdx].tick > currentTick()) {
          n = Math.min(n, inputs[inputIdx].tick - currentTick());
        }
        n = Math.min(n, MAX_PLAY_TICKS);
        if (n <= 0) break;
        const pkt = await host.step(n);
        if (disposed || seq !== loadSeq) break;
        emitPacket(pkt, { catchup: false });
        rem -= n;
        await applyDueInputs(currentTick(), seq);
      }
      if (isFinished()) checkFinished();
      else publishState();
    } catch (err) {
      playing = false;
      emit('error', err);
      publishState();
    } finally {
      stepping = false;
      if (playing && !seeking && !isFinished() && !disposed && seq === loadSeq) {
        scheduleLoop();
      }
    }
  }

  /** Load a battle entry and start at tick 0 (paused or playing). */
  async function loadBattle(battleEntry, { autoPlay = true, probeDuration = true } = {}) {
    const seq = ++loadSeq;
    stopLoop();
    playing = false;
    seeking = true;
    finishedReported = false;
    outcomeReport = null;
    entry = battleEntry;
    inputs = Array.isArray(battleEntry?.inputs)
      ? [...battleEntry.inputs].sort((a, b) => a.tick - b.tick)
      : [];
    inputIdx = 0;
    knownDuration = Number.isFinite(Number(battleEntry?.expected?.duration)) && Number(battleEntry.expected.duration) > 0
      ? Number(battleEntry.expected.duration)
      : null;
    publishState();

    let h;
    try {
      h = await ensureHostFor(battleEntry?.spec?.cs || null);
    } catch (err) {
      seeking = false;
      publishState();
      throw err;
    }
    if (!h || disposed || seq !== loadSeq) return null;

    // For legacy/imported replays without recorded duration, probe exact total duration in WorkerSimHost once.
    if (probeDuration && knownDuration == null) {
      await h.start(battleEntry.spec);
      drainHostEvents(h);
      if (disposed || seq !== loadSeq) return null;
      let pIdx = 0;
      const maxProbeTicks = 30 * 300;
      while (!h.battle?.finished && (h.battle?.tickCount || 0) < maxProbeTicks && !disposed && seq === loadSeq) {
        while (pIdx < inputs.length && inputs[pIdx].tick <= (h.battle?.tickCount || 0)) {
          const inp = inputs[pIdx++];
          if (inp.t === 'pool') await h.syncPool(inp.hp, inp.acked);
          else if (inp.t === 'end') { await h.forceEnd(inp.reason); drainHostEvents(h); break; }
        }
        if (h.battle?.finished || disposed || seq !== loadSeq) break;
        const cur = h.battle?.tickCount || 0;
        let stepN = Math.min(SEEK_SLICE, maxProbeTicks - cur);
        if (pIdx < inputs.length && inputs[pIdx].tick > cur) {
          stepN = Math.min(stepN, inputs[pIdx].tick - cur);
        }
        if (stepN <= 0) break;
        await h.step(stepN);
        drainHostEvents(h);
      }
      if (disposed || seq !== loadSeq) return null;
      knownDuration = Math.max(1, Number(h.battle?.time) || 0);
    }

    await h.start(battleEntry.spec);
    drainHostEvents(h);
    if (disposed || seq !== loadSeq) return null;

    emitFieldMeta();
    const initSnap = typeof h.battle?.snapshot === 'function' ? h.battle.snapshot() : null;
    if (initSnap) emit('snap', { ...initSnap, fieldId: entry.fieldId || entry.spec?.fieldId || entry.battleId });
    await applyDueInputs(0, seq);
    if (disposed || seq !== loadSeq) return null;

    seeking = false;
    if (isFinished()) {
      checkFinished();
    } else if (autoPlay) {
      playing = true;
      resetClockAnchor();
      publishState();
      scheduleLoop();
    } else {
      publishState();
    }
    return h;
  }

  /**
   * Seek to a target battle time (seconds) or tick.
   * Backward seeks rebuild from `entry.spec` inside WorkerSimHost and fast-forward in slices.
   */
  async function seekToTick(targetTick) {
    if (!entry || !host || disposed) return;
    const clamped = Math.max(0, Math.trunc(targetTick));
    const wasPlaying = playing;
    const seq = ++loadSeq;
    stopLoop();
    playing = false;
    seeking = true;
    publishState();

    try {
      const backward = clamped < currentTick() || finishedReported;
      const heldEvents = [];
      if (backward) {
        finishedReported = false;
        outcomeReport = null;
        inputIdx = 0;
        await host.start(entry.spec);
        drainHostEvents();
        if (disposed || seq !== loadSeq) return;
        await applyDueInputs(0, seq, { emitFrame: false });
      }

      while (!isFinished() && currentTick() < clamped && !disposed && seq === loadSeq) {
        await applyDueInputs(currentTick(), seq, { emitFrame: false });
        if (disposed || seq !== loadSeq || isFinished()) break;
        let nextTarget = clamped;
        if (inputIdx < inputs.length && inputs[inputIdx].tick > currentTick() && inputs[inputIdx].tick < nextTarget) {
          nextTarget = inputs[inputIdx].tick;
        }
        const n = Math.min(SEEK_SLICE, nextTarget - currentTick());
        if (n <= 0) break;
        const pkt = await host.step(n, { slice: EV_SLICE });
        if (disposed || seq !== loadSeq) return;
        collectStateEvents(pkt, heldEvents);
        drainHostEvents();
        await applyDueInputs(currentTick(), seq, { emitFrame: false });
      }

      if (disposed || seq !== loadSeq) return;
      const fieldId = entry.fieldId || entry.spec?.fieldId || entry.battleId;
      // Reset the renderer's interpolation buffer cleanly on every seek (no stale snapshots),
      // then flush only state-bearing events and a single fresh snapshot at the target tick.
      emitFieldMeta();
      for (const batch of heldEvents) emit('ev', { fieldId, gt: batch.gt, ev: batch.ev });
      const snap = typeof host.battle?.snapshot === 'function' ? host.battle.snapshot() : null;
      if (snap) emit('snap', { ...snap, fieldId });
      seeking = false;
      if (isFinished()) {
        checkFinished();
      } else {
        playing = wasPlaying;
        if (playing) resetClockAnchor();
        publishState();
        if (playing) scheduleLoop();
      }
    } catch (err) {
      seeking = false;
      playing = false;
      emit('error', err);
      publishState();
    }
  }

  /** Fast-forward to battle end and return the final outcome verification (useful in tests & quick verify). */
  async function runToEnd(maxTicks = 30 * 600) {
    if (!entry || !host || disposed) return null;
    await seekToTick(maxTicks);
    return outcomeReport;
  }

  function play() {
    if (!entry || !host || seeking || isFinished() || disposed) return;
    playing = true;
    resetClockAnchor();
    publishState();
    scheduleLoop();
  }

  function pause() {
    playing = false;
    stopLoop();
    publishState();
  }

  function togglePlay() {
    if (isFinished()) {
      seekToTick(0).then(() => { if (!disposed) play(); });
      return;
    }
    if (playing) pause(); else play();
  }

  function setSpeed(nextSpeed) {
    const s = Number(nextSpeed);
    if (!Number.isFinite(s) || s <= 0) return;
    speed = Math.min(8, Math.max(0.25, s));
    if (playing) resetClockAnchor();
    publishState();
  }

  function unitStats(unitId) {
    if (!host || host.stopped) return null;
    return host.unitStats(unitId);
  }

  function ownerOps(ownerId) {
    if (!host || host.stopped) return [];
    return host.ownerOps(ownerId);
  }

  function playerBonds(playerId) {
    if (!host || host.stopped || !playerId) return null;
    const live = host.battle?.getPlayer?.(playerId)?.bonds || null;
    const temp = host.tempLayersSnapshot?.()?.[playerId] || null;
    return { live, temp };
  }

  function dispose() {
    disposed = true;
    ++loadSeq;
    playing = false;
    stopLoop();
    if (host) {
      try { host.stop(); } catch { /* ignore */ }
      host = null;
    }
    listeners.clear();
  }

  return {
    on,
    loadBattle,
    seekToTick,
    seekToTime: (sec) => seekToTick(Math.round(Math.max(0, Number(sec) || 0) / TICK)),
    runToEnd,
    play,
    pause,
    togglePlay,
    setSpeed,
    unitStats,
    ownerOps,
    playerBonds,
    dispose,
    get state() {
      return {
        playing,
        speed,
        seeking,
        tick: currentTick(),
        time: currentTime(),
        finished: isFinished(),
        duration: knownDuration ?? entry?.expected?.duration ?? null,
        outcome: outcomeReport,
        battleId: entry?.battleId || null,
      };
    },
  };
}
