// Only the live page owns this queue. Code and tables use the same promises as a match; art stays
// encoded in a per-client cache and is never added to the player's permanent download index.
import { assetDownload, assetUrls, selectVoiceAssets } from './assetDownload.js';
import { assetImport } from './assetPack.js';
import { IMPORTED_ASSET_PATH, listImportedPaths, storageEstimate } from './assetCache.js';
import { voiceDownloadStore } from './voiceDownloads.js';
import { preloadEngine } from './battle/engine.js';
import { warmSimulationData } from './battle/priority.js';
import { ensurePixi } from './render/app/pixi.js';
import { loadFxList } from './render/vfx/available.js';
import { isDefaultVersion, shownVersion } from './versions.js';
import { selectRoute } from './store.js';

// Walk the served manifests lazily. A page can enter a match after only a handful of files.
async function* orderedArt(assets, local, data) {
  const groups = local?.groups || {};
  const { audio, ...visual } = assets || {};
  const intro = Object.entries(visual.ui || {}).filter(([name]) =>
    /^(battleReady\/|settle\/common_logo|roundStartDialog\/round_emoji_head)/.test(name));
  yield* assetUrls([intro.map(([, url]) => url), groups['map/common'], groups['map/autochess'], groups.projectiles]);
  // Select from the currently checked version, not hard-coded wave or operator IDs.
  const waves = data.getRaw('waves');
  for (const mode of Object.values(data.getRaw('config')?.modes || {})) {
    const first = waves?.[mode.rounds?.[1]?.template];
    for (const spawn of first?.spawns || []) yield* assetUrls(visual.enemies?.[spawn.key]);
  }
  for (const piece of Object.values(data.getRaw('chess') || {})) {
    if (piece.tier !== 1 || piece.isGolden || piece.isHidden) continue;
    const char = visual.chars?.[piece.charId];
    yield* assetUrls([char?.avatar, char?.spine?.front]);
  }
  yield* assetUrls([visual.prof, visual.bonds, visual.items, groups['ui/battle'], groups['ui/common'],
    visual.ui, visual.fonts]);
  // The optional effects list can itself exceed a megabyte. Don't put it ahead of the opening field.
  const fx = await loadFxList(url => fetch(url, { priority: 'low' }));
  yield* assetUrls([visual, fx, local]);
  yield* assetUrls(selectVoiceAssets({ audio }, voiceDownloadStore.get()).audio);
}

async function sessionCacheName(worker) {
  const { port1, port2 } = new MessageChannel();
  const name = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('worker timeout')), 3000);
    port1.onmessage = event => { clearTimeout(timer); resolve(event.data); };
    worker.postMessage('sp-session-open', [port2]);
  }).finally(() => port1.close());
  if (typeof name !== 'string' || !name.startsWith('sp-session-art-v1-')) throw new Error('unknown cache');
  return name;
}

// Do not populate the persistent HTTP cache as a side effect of warming a tab. A cache-only
// probe can still save a download when the player has already seen the file in another match.
async function readArt(url, signal) {
  const opts = { mode: 'same-origin', priority: 'low', signal };
  if (IMPORTED_ASSET_PATH.test(url)) {
    try {
      const hit = await fetch(url, { ...opts, cache: 'only-if-cached', redirect: 'error' });
      await hit.body?.cancel();
      if (hit.status === 200 && !/text\/html/i.test(hit.headers.get('content-type'))) return null;
    } catch { /* a cache miss rejects in Chromium */ }
  }
  const response = await fetch(url, { ...opts, cache: 'no-store', redirect: 'error' });
  if (response.status !== 200 || /text\/html/i.test(response.headers.get('content-type'))
      || response.headers.get('content-length') === '0') {
    await response.body?.cancel();
    throw new Error('missing art');
  }
  return response;
}

export function installSessionPreload({ net, store, data, contentSet, gameFiles }) {
  const stats = { status: 'waiting', cached: 0, bytes: 0, failed: 0 };
  const connection = navigator.connection;
  let worker;
  try { worker = navigator.serviceWorker; } catch { /* storage disabled */ }
  let stopped = false, busy = false, timer, request, cache, urls, pending, imported;
  let coreReady = false, tablesReady = false, budget, consecutiveFailures = 0;
  const seen = new Set();

  function allowed() {
    if (stopped || net.status !== 'online' || !net.seal?.active || !net.seal.stats.framesIn) return false;
    const state = store.get();
    if (state.room?.inMatch || selectRoute(state) === 'game' || state.ui.restoring || document.hidden) return false;
    if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType)) return false;
    return contentSet.get().status !== 'loading'
      && !['preparing', 'downloading'].includes(assetDownload.get().phase)
      && !['reading', 'importing'].includes(assetImport.get().phase);
  }

  // A non-default version or a plugin has its own verified data loader. Never replace its tables.
  function defaultData() {
    const state = store.get();
    return isDefaultVersion(shownVersion(state)) && state.room?.content?.vanilla !== false && data.contentId() === null;
  }

  async function warmCore() {
    stats.status = 'core';
    const current = () => allowed() && defaultData();
    await Promise.all([preloadEngine().catch(() => stats.failed++),
      current() && warmSimulationData(data, current, 2)]);
    if (!allowed()) return;
    if (defaultData()) {
      for (const name of gameFiles) {
        if (!current()) return;
        await data.load(name);
      }
      tablesReady = true;
    }
    if (!allowed()) return;
    await ensurePixi().catch(() => stats.failed++);
    coreReady = true;
  }

  async function prepareArt() {
    stats.status = 'manifest';
    const space = await storageEstimate();
    // Leave room for imports, settings and other tabs. No storage permission or persistence prompt.
    budget = space?.quota ? Math.max(0, (space.quota - space.usage) / 4) : 128 * 1024 * 1024;
    if (!allowed()) return;
    const name = await sessionCacheName(worker.controller);
    if (!allowed()) return;
    cache = await caches.open(name);
    if (!allowed()) return;
    const [assets, local] = await Promise.all([data.load('assets'), data.load('local')]);
    urls = orderedArt(assets, local, data);
  }

  function finish(status) {
    stopped = true;
    stats.status = status;
    urls = imported = null;
    seen.clear();
  }

  async function nextFile() {
    if (!coreReady || (!tablesReady && defaultData())) await warmCore();
    if (!allowed()) return;
    if (!worker || !globalThis.caches) return finish('unavailable');
    if (!worker.controller) { stats.status = 'waiting-worker'; return; }
    if (!urls) await prepareArt();
    if (!allowed()) return;
    if (stats.bytes >= budget) return finish('storage-limit');
    if (!imported) imported = await listImportedPaths();
    if (!allowed()) return;
    if (pending && imported.has(pending)) pending = null;
    stats.status = 'art';
    // Yield even when a complete local pack matches tens of thousands of entries.
    for (let i = 0; !pending && i < 128 && allowed(); i++) {
      const { value, done } = await urls.next();
      if (done) return finish('complete');
      const path = new URL(value, location.origin).pathname;
      if (seen.has(path)) continue;
      seen.add(path);
      if (/^\/(?:assets|fonts|media)\/[^/]/.test(path) && !imported?.has(path)) pending = path;
    }
    if (!pending || !allowed()) return;
    request = new AbortController();
    const timeout = setTimeout(() => request.abort('timeout'), 30_000);
    try {
      const response = await readArt(pending, request.signal);
      if (!response) { pending = null; return; }
      const size = Number(response.headers.get('content-length'));
      if (size > budget - stats.bytes) {
        await response.body?.cancel();
        return finish('storage-limit');
      }
      // Cache.put is atomic: a truncated or aborted body is never served as a hit.
      await cache.put(pending, response);
      consecutiveFailures = 0;
      stats.cached++;
      stats.bytes += size || 65536;
      pending = null;
    } catch (err) {
      if (err?.name === 'QuotaExceededError') return finish('storage-limit');
      if (!request.signal.aborted || request.signal.reason === 'timeout') {
        stats.failed++;
        pending = null;
        consecutiveFailures++;
      }
    } finally {
      clearTimeout(timeout);
      request = null;
    }
  }

  async function run() {
    timer = null;
    if (!allowed()) return;
    busy = true;
    const start = performance.now(), bytes = stats.bytes;
    try { await nextFile(); } catch { finish('unavailable'); }
    finally { busy = false; }
    // One low-priority stream. Leave at least as much idle time as the last transfer took,
    // and pace larger files even on a fast link. Foreground reads never wait on this timer.
    if (allowed() && stats.status !== 'waiting-worker') {
      const backoff = consecutiveFailures ? Math.min(30_000, 250 * 2 ** Math.min(7, consecutiveFailures - 1)) : 0;
      const delay = Math.max(50, backoff, Math.min(3000, performance.now() - start), (stats.bytes - bytes) / 512);
      timer = setTimeout(run, delay);
    }
  }

  function sync() {
    if (stopped) return;
    if (!allowed()) {
      clearTimeout(timer);
      timer = null;
      request?.abort();
      if (stats.status !== 'waiting') stats.status = 'paused';
    } else if (!busy && !timer) timer = setTimeout(run, 0);
  }

  net.on('sealed', sync);
  store.subscribe((s, prev) => {
    if (s.connection.status !== prev.connection.status || s.ui.restoring !== prev.ui.restoring
        || s.room?.inMatch !== prev.room?.inMatch || selectRoute(s) !== selectRoute(prev)) sync();
  });
  contentSet.subscribe(sync);
  for (const transfer of [assetDownload, assetImport]) transfer.subscribe(() => { imported = null; sync(); });
  document.addEventListener('visibilitychange', sync);
  connection?.addEventListener('change', sync);
  worker?.addEventListener('controllerchange', sync);
  window.addEventListener('pagehide', () => {
    stopped = true;
    clearTimeout(timer);
    request?.abort();
    worker?.controller?.postMessage('sp-session-close');
  }, { once: true });
  return () => ({ ...stats });
}
