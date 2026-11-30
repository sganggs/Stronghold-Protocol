// The sideways decks of the official card screens: 干员调配's 卡片视图 (screens/loadout.js DeckView, the official 物资调配处)
// and the official 自选编队 picker (screens/diyDeck.js, §37.405). Both scroll sideways in two rows of cards whose size
// follows the deck's height; the hooks live here because screens/loadout.js imports the 自选编队 screens, so neither may
// import the other.

import { useLayoutEffect, useRef } from '../../vendor/hooks.module.js';

/**
 * Mouse drag scrolls the sideways deck (a desktop has no swipe): past a few pixels the press becomes a drag and the click
 * that ends it is swallowed, so a card is not picked by letting go. Touch and pen keep the browser's own scrolling.
 */
export function useDragScroll() {
  const drag = useRef(null), swallow = useRef(false);
  const end = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    e.currentTarget.classList.remove('is-dragging');
    swallow.current = true;
    setTimeout(() => { swallow.current = false; }, 0);
  };
  return {
    onPointerDown: (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target?.closest?.('select, input, textarea, .lo-op__quick--cult')) return;
      drag.current = { id: e.pointerId, x: e.clientX, left: e.currentTarget.scrollLeft, moved: false };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x;
      if (!d.moved) {
        if (Math.abs(dx) < 6) return;
        d.moved = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        e.currentTarget.classList.add('is-dragging');
      }
      e.currentTarget.scrollLeft = d.left - dx;
    },
    onPointerUp: end,
    onPointerCancel: end,
    onClickCapture: (e) => { if (swallow.current) { swallow.current = false; e.stopPropagation(); e.preventDefault(); } },
  };
}

/**
 * The cards' size follows the deck's height — two rows fill it, as on the official screen: `--card-h` (px) is set on the
 * deck whenever its box changes (no redraw); the stylesheet derives every card measure from it (css/screens/loadout.css).
 * @param {{ current: HTMLElement | null }} ref
 */
export function useCardSize(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      const cs = getComputedStyle(el);
      const gap = parseFloat(cs.getPropertyValue('--deck-gap')) || 0;
      const h = (el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - gap) / 2;
      if (h > 0) el.style.setProperty('--card-h', `${Math.floor(h)}px`);
    };
    fit();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
}

/** A vertical wheel scrolls the deck sideways (not over a select or the 潜能 · 练度 column, which keep their own). */
export function deckWheel(e) {
  const el = e.currentTarget;
  if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  if (e.target?.closest?.('select, .lo-op__quick--cult')) return;
  el.scrollLeft += e.deltaY;
  e.preventDefault();
}
