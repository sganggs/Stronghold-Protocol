import { APP_VERSION } from '../../../shared/constants.js';
import { retryRead } from './loadRetry.js';

// Cache code only. The room's data, caps and scripts are installed later, in their own realm.
let pending;
let generation = 0;
let stage = 'idle', retries = 0;
export const engineStatus = () => ({ stage, retries });
// Display-only consumers may reuse a room's load, but must never start one (e.g. a studio preview).
export const currentEngineLoad = () => pending;
export function preloadEngine(verifiedUrl = null) {
  return pending ??= loadEngine(verifiedUrl, generation++).then(engine => {
    stage = 'ready';
    return engine;
  }, err => { stage = 'failed'; pending = null; throw err; });
}

async function loadEngine(verifiedUrl, cycle) {
  const page = typeof document !== 'undefined';
  // Browsers remember failed imports for the lifetime of the realm. A new module
  // identity is required even after a whole preload cycle failed.
  const fresh = (url, attempt) => cycle || attempt
    ? `${url.split('?')[0]}?retry=${page ? 'p' : 'w'}${cycle}-${attempt}` : url;
  // The plugin Worker has connect-src 'none'. Its parent supplies the content-addressed
  // URL it already checked. A rehearsal Worker can import the descriptor itself.
  stage = 'descriptor';
  retries = 0;
  const info = !page && verifiedUrl ? { url: verifiedUrl, app: APP_VERSION }
    : await retryRead(attempt => {
      if (attempt) retries++;
      return import(fresh('/sim/engine-info.js', attempt));
    });
  if (info.app !== APP_VERSION || !/^\/sim\/engine-[a-f0-9]{64}\.js(?:\?retry=p\d+-\d+)?$/.test(info.url)) {
    throw new Error('simulation bundle version mismatch');
  }
  if (page && !/^sha256-[A-Za-z0-9+/]{43}=$/.test(info.integrity)) throw new Error('missing simulation integrity');
  stage = 'bundle';
  const engine = await retryRead(async (attempt, signal) => {
    if (attempt) retries++;
    const url = fresh(info.url, attempt);
    // Pin all attempts to the same digest. import() reuses the verified module map entry.
    if (page) await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const done = () => {
        script.remove();
        signal.removeEventListener('abort', failed);
        script.onload = script.onerror = null;
      };
      const failed = () => { done(); reject(new Error('simulation bundle failed to load or verify')); };
      script.type = 'module';
      script.fetchPriority = 'high';
      script.integrity = info.integrity;
      script.src = url;
      script.onload = () => { done(); resolve(); };
      script.onerror = failed;
      signal.addEventListener('abort', failed);
      document.head.append(script);
    });
    return import(url);
  });
  if (typeof engine.spec?.createBattleFromSpec !== 'function' || typeof engine.simdata?.DataSource !== 'function'
      || typeof engine.simdata?.setSimData !== 'function' || typeof engine.support?.setGameData !== 'function'
      || typeof engine.RehearsalRun !== 'function') throw new Error('incomplete simulation bundle');
  return engine;
}
