// The test bench's official version. The page reuses the room's loader (content.js loadVersionSet) and the
// same data store. The default version is the server's /data/ files; every other version is that version's set.
import { data } from '../../../js/data.js';
import { loadVersionSet } from '../../../js/content.js';
import { loadBrowserSim } from '../../../js/battle/runner.js';
import { t } from '../../../../shared/i18n.js';
import { DEFAULT_VERSION } from '../../../../shared/versions.js';

const FILES = ['assets', 'stages', 'chess', 'tokens', 'enemies', 'items', 'bonds', 'bands', 'backups', 'config', 'waves', 'bosses', 'effects'];

/** The version set the page is showing, or null for the root data. */
let held = null;
let simKey = '';
let simGen = 0;
/** @type {{ gen: number, promise: Promise<any> } | null} */
let simReady = null;
let tail = Promise.resolve();
let showGen = 0;
let showTail = Promise.resolve();

/**
 * Point the page's data store at `id`. The default version drops back to /data/. Another version needs the
 * `cs` the options payload carried (the server's version service). Without it the files are not fetched.
 * Loads run one at a time, so one download cannot overwrite a newer one. The latest call returns true.
 * An older call returns false; its caller leaves the scenario alone.
 * @param {string} id @param {{ versions?: { id: string, cs?: string | null }[] } | null} options
 * @returns {Promise<boolean>}
 */
export function showConsoleVersion(id, options) {
  const gen = ++showGen;
  const run = showTail.then(() => applyConsoleVersion(id, options, gen));
  showTail = run.then(() => {}, () => {});
  return run;
}

/**
 * @param {string} id @param {{ versions?: { id: string, cs?: string | null }[] } | null} options @param {number} gen
 * @returns {Promise<boolean>}
 */
async function applyConsoleVersion(id, options, gen) {
  if (gen !== showGen) return false;
  try {
    if (!id || id === DEFAULT_VERSION) {
      data.setContent(null);
      held = null;
      await data.loadAll(...FILES);
    } else {
      const entry = (options?.versions || []).find((v) => v.id === id);
      if (!entry?.cs) {
        const err = new Error(t('这个版本的客户端数据还没有准备好。'));
        err.code = 'CONSOLE_VERSION_DATA';
        throw err;
      }
      const set = await loadVersionSet(entry.cs, id);
      if (gen !== showGen) return false;
      const i18n = set.index?.i18n && typeof set.index.i18n === 'object' ? set.index.i18n : {};
      const overlay = async (lang) => {
        const f = i18n[lang];
        if (!f || typeof f.url !== 'string') return null;
        try {
          const res = await fetch(f.url, { cache: 'no-cache' });
          return res.ok ? await res.json() : null;
        } catch { return null; }
      };
      data.setContent({ id: set.cs, values: set.values, overlay, langs: Object.keys(i18n) });
      const values = {};
      for (const [name, value] of set.values) values[name] = value;
      held = { version: id, cs: set.cs, data: values, bounds: set.bounds };
    }
  } catch (e) {
    if (gen !== showGen) return false;
    throw e;
  }
  return gen === showGen;
}

/** Drop the cached browser sim when the version changes. The same version keeps the module it already loaded. */
export function prepareConsoleSim(key) {
  const next = key || DEFAULT_VERSION;
  if (simKey === next && simReady) return;
  simKey = next;
  simGen += 1;
  simReady = null;
}

/** Load the browser sim for the version on screen. Calls for one version share one load; a switch waits its turn. */
export function loadConsoleSim() {
  if (simReady && simReady.gen === simGen) return simReady.promise;
  const gen = simGen;
  const args = !held || held.version === DEFAULT_VERSION
    ? { reuse: (name) => data.getRaw(name), reuseOwner: () => data.contentId() }
    : { data: held.data, cs: held.cs, bounds: held.bounds };
  const promise = tail.then(async () => {
    if (gen !== simGen) return null;
    return loadBrowserSim(args);
  });
  tail = promise.then(() => {}, () => {});
  simReady = { gen, promise };
  return promise;
}
