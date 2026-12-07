// public/js/deviceBudget.js — leaf low-memory device check shared by audio.js, assets.js and board3d/load.js
// without pulling lazy modules (assets.js) into main.js's startup import graph.

/**
 * [ASSUMED] Treat devices reporting `navigator.deviceMemory <= 4` (GiB) as low-memory; when `deviceMemory` is absent
 * (Safari / Firefox), fall back to coarse-pointer touch screens whose short CSS side is `<= 540 px` (phones, excluding
 * iPads / large tablets and >= 6–8 GB Android phones that report `deviceMemory`). Accepts a window or navigator object.
 */
export function isLowMemDevice(env = globalThis) {
  if (!env || typeof env !== 'object') return false;
  const nav = 'navigator' in env ? env.navigator : env;
  const mem = Number(nav?.deviceMemory);
  if (Number.isFinite(mem) && mem > 0) return mem <= 4;
  const mm = typeof env.matchMedia === 'function' ? env.matchMedia.bind(env)
    : (nav === globalThis.navigator && typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia.bind(globalThis) : null);
  const coarse = mm ? !!mm('(pointer: coarse)')?.matches : (Number(nav?.maxTouchPoints) > 0);
  if (!coarse) return false;
  const scr = 'screen' in env ? env.screen : (nav === globalThis.navigator ? globalThis.screen : null);
  const sw = Math.min(Number(scr?.width) || Infinity, Number(scr?.height) || Infinity);
  const vw = Math.min(Number(env.innerWidth) || Infinity, Number(env.innerHeight) || Infinity);
  const shortSide = Math.min(sw, vw);
  return Number.isFinite(shortSide) && shortSide <= 540;
}
