// What an open overlay covers is not drawn, and the motion under an overlay holds (DESIGN §37.413).
//
// A phone or tablet gives the page a fixed budget of GPU tile memory (Chrome on Android: at most 256 MB, less under
// memory pressure — and the same megabytes for a tablet's 2.3× the pixels of a phone). A layer that gets no tiles stays
// blank or flickers while everything in the DOM is right: the S.W.E.E.P. report first (§37.395), then 设置, 更换主题,
// 效果预览 and 协议数据库 on a tablet (owner, 2026-12-01). Each of them was drawn on top of a lobby that kept all of its
// layers — 规程's turning sun rays alone were a 170vmax square. Every overlay registers here: components.js useModalFocus
// for every Modal and the theme screen, 干员调配 / 统计数据 / 玩法说明 directly (useCover).
// - kind 'full' (it paints the whole viewport): everything else under .app-root that it covers — the route's screen,
//   the app backdrop, the overlays under it — gets `data-covered` (css/theme.css: visibility hidden; no paint, no tiles,
//   layout and state kept, so closing the overlay shows them as they were).
// - kind 'dim' (a veil the screen shows through): the screen stays, but while any overlay is open every endless CSS
//   animation outside the overlays is held (`data-held`: animation none — a paused animation keeps its GPU layer, a
//   removed one lets the layers under it merge back; the frame it was at stays, its transform and opacity kept inline unless
//   a script owns them) and resumes at the time it was held once the last overlay closes.
// - While any overlay is open, .app-root's children are watched: a route screen mounted under it (the room closed under
//   统计数据) is covered and held at once. useModalFocus reads the focus before it registers and gives it back after.
//   JS loops listen (onCoverChange; ui/allianceScene.js) and hold too.
// The toasts, the connection banner, the trusted-plugin banner, the floating version vote and the tooltip layer stay above
// any overlay.
import { useLayoutEffect, useRef } from '../../vendor/hooks.module.js';

/** Elements that are never covered: they stay above every overlay (the tooltip layer serves the overlays too). */
export const COVER_KEEP = '.toast-host, .conn-banner, .trusted-banner, .vervote--float, .tooltip, [data-cover-keep]';

/** @typedef {'full'|'dim'} CoverKind */
/** @type {{ kind: CoverKind, el: any, ref?: { current: any } }[]} open overlays, the newest last */
const stack = [];
/** @type {Set<any>} elements set data-covered by the last apply */
const covered = new Set();
/** @type {Map<any, { name: string, pseudo: string|null, time: number|null }[]>} held animations, by element */
const held = new Map();
/** @type {Map<any, { transform: string|null, opacity: string|null }>} what hold() wrote inline on an element (null: left alone) */
const frozen = new Map();
/** @type {MutationObserver|null} watches .app-root's children while an overlay is open (a new route screen under it) */
let watcher = null;
let queued = false;
const listeners = new Set();
let state = { overlay: false, full: false };

/**
 * What a stack of overlays covers (pure; exported for the tests): the elements under `root` to hide for the topmost
 * 'full' overlay — at every level from that overlay up to `root`, the siblings of its ancestor line — except the ones
 * holding an overlay above it (a dialog over the theme screen) and the ones matching `keep`.
 * @param {{ kind: CoverKind, el: any }[]} entries open overlays, the newest last @param {any} root @param {string} [keep]
 * @returns {Set<any>}
 */
export function coverTargets(entries, root, keep = COVER_KEEP) {
  const out = new Set();
  if (!root) return out;
  let top = -1;
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i].kind === 'full') { top = i; break; }
  if (top < 0) return out;
  const above = entries.slice(top).map((e) => e.el);
  const kept = (s) => above.some((a) => s === a || s.contains(a)) || (typeof s.matches === 'function' && s.matches(keep));
  for (let node = entries[top].el; node && node !== root; node = node.parentElement) {
    const parent = node.parentElement;
    if (!parent) return new Set(); // not under root (a node already taken out): nothing to cover
    for (const s of parent.children) if (s !== node && !kept(s)) out.add(s);
    if (parent === root) return out;
  }
  return out;
}

/** Whether every animation of `el` (its pseudo-elements included) is endless: holding it must not replay an entrance. */
function onlyEndless(el) {
  const own = el.getAnimations({ subtree: true }).filter((a) => a.effect?.target === el);
  return own.length > 0 && own.every((a) => a.effect?.getTiming?.().iterations === Infinity);
}

function hold(doc, overlays) {
  const all = typeof doc.getAnimations === 'function' ? doc.getAnimations() : [];
  for (const a of all) {
    if (typeof CSSAnimation === 'undefined' || !(a instanceof CSSAnimation)) continue;
    const el = a.effect?.target;
    if (!el || held.has(el) || a.effect.getTiming?.().iterations !== Infinity) continue;
    if (overlays.some((o) => o.contains(el)) || el.closest?.(COVER_KEEP)) continue;
    if (!onlyEndless(el)) continue;
    held.set(el, el.getAnimations({ subtree: true }).filter((x) => x.effect?.target === el)
      .map((x) => ({ name: /** @type {any} */ (x).animationName, pseudo: x.effect.pseudoElement || null, time: x.currentTime })));
  }
  for (const el of held.keys()) {
    if (frozen.has(el)) continue;
    // the frame it is at stays on screen (no jump back to the start behind the veil): the animated transform and opacity
    // are read before the animation goes and kept inline while it is held — unless the element has an inline value of
    // its own (a prefab node that script poses): that one is the script's, it is left alone
    const cs = getComputedStyle(el);
    const wrote = { transform: null, opacity: null };
    if (!el.style.transform && cs.transform && cs.transform !== 'none') el.style.transform = wrote.transform = cs.transform;
    if (!el.style.opacity) el.style.opacity = wrote.opacity = cs.opacity;
    frozen.set(el, wrote);
    el.setAttribute('data-held', '');
  }
}

function release() {
  const list = [...held];
  held.clear();
  for (const [el] of list) {
    el.removeAttribute('data-held');
    // only what hold() wrote, and only while it is still there (a script may have posed the element since)
    const wrote = frozen.get(el);
    if (wrote?.transform != null && el.style.transform === wrote.transform) el.style.transform = '';
    if (wrote?.opacity != null && el.style.opacity === wrote.opacity) el.style.opacity = '';
  }
  frozen.clear();
  // the animations start over once the attribute goes: each is put back at the time it was held
  for (const [el, times] of list) {
    if (!el.isConnected) continue;
    for (const a of el.getAnimations({ subtree: true })) {
      if (a.effect?.target !== el) continue;
      const h = times.find((x) => x.name === /** @type {any} */ (a).animationName && x.pseudo === (a.effect.pseudoElement || null));
      if (h && h.time != null) try { a.currentTime = h.time; } catch { /* a detached timeline */ }
    }
  }
}

/** The element an overlay's ref stands for: its Modal veil when it is inside one, else the element itself. */
function resolve(ref) {
  const box = ref?.current;
  return box?.closest?.('.modal') || box || null;
}

/** While an overlay is open, a child added to or removed from .app-root (the route changed under it: the room closed
 *  under 统计数据, a match began under 干员调配) is covered and held too. */
function watch(root, on) {
  if (!on || !root || typeof MutationObserver !== 'function') {
    watcher?.disconnect();
    watcher = null;
    return;
  }
  if (watcher) return;
  watcher = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; if (stack.length) apply(); });
  });
  watcher.observe(root, { childList: true });
}

function apply() {
  if (typeof document === 'undefined') return;
  for (const e of stack) if (e.ref) e.el = resolve(e.ref);
  const live = stack.filter((e) => e.el?.isConnected);
  const root = document.querySelector('.app-root');
  watch(root, stack.length > 0);
  const next = coverTargets(live, root);
  for (const el of covered) if (!next.has(el)) el.removeAttribute('data-covered');
  for (const el of next) if (!covered.has(el)) el.setAttribute('data-covered', '');
  covered.clear();
  for (const el of next) covered.add(el);
  if (live.length) hold(document, live.map((e) => e.el));
  else if (held.size) release();
  const s = { overlay: live.length > 0, full: live.some((e) => e.kind === 'full') };
  document.documentElement.toggleAttribute('data-overlay', s.overlay);
  if (s.overlay === state.overlay && s.full === state.full) return;
  state = s;
  for (const fn of [...listeners]) {
    try { fn(s); } catch (err) { console.warn('[cover] listener failed', err); }
  }
}

/**
 * Register an open overlay. Returns the function that unregisters it.
 * @param {CoverKind} kind @param {any} target the element that covers the screen, or a ref to it (read again at every
 *   change: the element may be replaced while the overlay is open; a ref inside a Modal stands for its veil)
 */
export function openCover(kind, target) {
  const isRef = !!target && typeof target === 'object' && 'current' in target && !(typeof target.nodeType === 'number');
  const entry = isRef ? { kind, el: null, ref: target } : { kind, el: target };
  stack.push(entry);
  apply();
  return () => {
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    apply();
  };
}

/** Apply again when a registered overlay's element was replaced (useCover and useModalFocus run it after every render). */
export function refreshCover() {
  if (stack.some((e) => e.ref && e.el !== resolve(e.ref))) apply();
}

/** Whether any overlay is open (`overlay`) and whether one covers the whole screen (`full`). */
export function coverState() { return state; }

/** Call `fn(state)` whenever coverState() changes. Returns the unsubscribe function. */
export function onCoverChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * The overlay at `ref` (its Modal veil when it is inside one) covers the screen while `open`; the element is read again
 * after every render (统计数据 swaps its root between the statistics and a replay).
 * @param {boolean} open @param {CoverKind} kind @param {{ current: any }} ref
 */
export function useCover(open, kind, ref) {
  const live = useRef(false);
  useLayoutEffect(() => {
    if (!open) return undefined;
    live.current = true;
    const close = openCover(kind, ref);
    return () => { live.current = false; close(); };
  }, [open, kind]);
  useLayoutEffect(() => { if (live.current) refreshCover(); });
}
