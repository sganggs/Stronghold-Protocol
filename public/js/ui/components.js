// Design-system components (Preact + htm, no build step). Styles live in css/components.css.
//
// Exports: html (bound htm), Icon, Button, Panel, MicroLabel, Chevrons, HexBadge, TierChip,
// BondDisc + bondFrame, SevenSeg, Countdown, Modal, confirmDialog/alertDialog + DialogHost, Tooltip +
// TooltipLayer, ProgressBar, Tabs, Spinner, AvatarFrame, PhaseBanner, ResultDialog, PingPill, DifficultyTag,
// DifficultyIcon, TextField, UiHosts (mount once: dialogs + tooltips), useTicker, secondsLeft/hasDeadline,
// roman(), doctorNo().
//
// Look: research 06 §11–§12 — near-black green-grey panels, 1px lines, mint accents, bracket
// corners, hexagon badges, roman tier chips, bond discs in the official rings, 7-segment countdown
// (orange ≤10 s), chevron phase banners. Motion 150–250 ms. All sizes are rem (1rem = 100 design
// px at 1920×1080, see css/theme.css).

import { h, Fragment } from '../../vendor/preact.module.js';
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from '../../vendor/hooks.module.js';
import htm from '../../vendor/htm.module.js';
import { DIFFICULTY_NAMES, DIFFICULTY_COLORS } from '../../../shared/constants.js';
import { t } from '../../../shared/i18n.js';
import { serverNow } from '../store.js';
import { data, useData, localAsset } from '../data.js';
import { uiUrl } from './assetUrls.js';
import { bondPhased } from './gameLogic/bonds.js';
import { openCover, refreshCover } from './cover.js';

/**
 * h() for htm with its static-subtree cache switched off. htm keeps the vnode it built for a fully static subtree in
 * the template's op list and hands the SAME object out on every render; Preact mounts that shared vnode (it gets
 * its DOM node and parent chain written into it), so after the screen unmounts the module-level template cache
 * still points at the detached DOM, its listeners and the old component tree — whole stale screens pile up over a
 * session. `this[0] = 3` marks the element dynamic (htm's documented opt-out), so every render gets fresh vnodes.
 */
export function hFresh(type, props, ...children) {
  if (this && typeof this === 'object') this[0] = 3;
  return h(type, props, ...children);
}

/** Tagged-template JSX replacement bound to Preact's h() (no shared static vnodes, see hFresh). */
export const html = htm.bind(hFresh);
export { h, Fragment };

const cx = (...parts) => parts.flat().filter(Boolean).join(' ');

// ---- icons ---------------------------------------------------------------------------------------

/** 24×24 glyph paths (original, simple geometric shapes). `eo` = even-odd fill rule. */
export const ICONS = {
  pin: { d: 'M7 2h10v2h-1v6l4 4v2h-7v6h-2v-6H4v-2l4-4V4H7z' },
  message: { d: 'M3 3h18v14H9l-6 5zm2 2v12.2L8.2 15H19V5zm2 3h10v2H7zm0 4h7v2H7z', eo: true },
  check: { d: 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z' },
  close: { d: 'M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z' },
  exit: { d: 'M20 3H10v2h8v14h-8v2h10zM8.4 7.4 7 6l-6 6 6 6 1.4-1.4L4.8 13H15v-2H4.8z' },
  crown: { d: 'M3 7l4.6 4.2L12 4l4.4 7.2L21 7l-1.8 10H4.8zM5 19h14v2H5z' },
  robot: { d: 'M11 2h2v3h4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h4zM8.5 9.5a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zm7 0a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5zM9 15v1.6h6V15zM1 10h2v5H1zm20 0h2v5h-2z', eo: true },
  copy: { d: 'M8 3h11v13h-2V5H8zM5 7h10v14H5zm2 2v10h6V9z', eo: true },
  link: { d: 'M9 7H6.5a5 5 0 0 0 0 10H9v-2H6.5a3 3 0 0 1 0-6H9zm6 0h2.5a5 5 0 0 1 0 10H15v-2h2.5a3 3 0 0 0 0-6H15zM8 11h8v2H8z' },
  plus: { d: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z' },
  minus: { d: 'M4 11h16v2H4z' },
  user: { d: 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 7 0 0 1 16 0z' },
  users: { d: 'M9 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM2 20a7 6.5 0 0 1 14 0zM16.5 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm.9 8.1A6.5 6 0 0 1 22.5 20H18a8.6 8 0 0 0-2.4-6.1 6 6 0 0 1 1.8-.8z' },
  rook: { d: 'M5 3h3v2h2V3h4v2h2V3h3v5l-2 2v7l2 2v2H5v-2l2-2v-7L5 8z' },
  signal: { d: 'M2 17h3v4H2zm6-4h3v8H8zm6-4h3v12h-3zm6-4h3v16h-3z' },
  // 统计 (the stats page's entry): three columns on a baseline — apart from `signal`, the ping bars
  chart: { d: 'M4 12h4v7H4zm6-6h4v13h-4zm6 3h4v10h-4zM3 20h18v2H3z' },
  refresh: { d: 'M12 4a8 8 0 0 1 7.4 5H17v2h6V5h-2v2.3A10 10 0 0 0 2 12h2a8 8 0 0 1 8-8zm0 16a8 8 0 0 1-7.4-5H7v-2H1v6h2v-2.3A10 10 0 0 0 22 12h-2a8 8 0 0 1-8 8z' },
  snow: { d: 'M11 2h2v4.2l2.3-2.3 1.4 1.4-3.7 3.7v2h2l3.7-3.7 1.4 1.4-2.3 2.3H22v2h-4.2l2.3 2.3-1.4 1.4-3.7-3.7h-2v2l3.7 3.7-1.4 1.4-2.3-2.3V22h-2v-4.2l-2.3 2.3-1.4-1.4 3.7-3.7v-2H9l-3.7 3.7-1.4-1.4L6.2 13H2v-2h4.2L3.9 8.7l1.4-1.4L9 11h2V9L7.3 5.3l1.4-1.4L11 6.2z' },
  chevronRight: { d: 'M8.6 5 7.2 6.4 12.8 12l-5.6 5.6L8.6 19l7-7z' },
  chevronLeft: { d: 'M15.4 5l1.4 1.4-5.6 5.6 5.6 5.6-1.4 1.4-7-7z' },
  chevrons: { d: 'M5.6 5 4.2 6.4 9.8 12l-5.6 5.6L5.6 19l7-7zm7 0-1.4 1.4 5.6 5.6-5.6 5.6 1.4 1.4 7-7z' },
  hourglass: { d: 'M6 2h12v2h-1v3.5L13.5 12l3.5 4.5V20h1v2H6v-2h1v-3.5l3.5-4.5L7 7.5V4H6zm3 2v2.8l3 3.9 3-3.9V4zm0 16h6v-2.8l-3-3.9-3 3.9z', eo: true },
  dots: { d: 'M5 10.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zm7 0a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zm7 0a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4z' },
  key: { d: 'M14.5 3a6.5 6.5 0 1 1-2.6 12.5l-1.1 1.1H9v2H7v2H3v-3.6l5.5-5.5A6.5 6.5 0 0 1 14.5 3zm1.5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', eo: true },
  search: { d: 'M10 3a7 7 0 0 1 5.6 11.2l5.6 5.6-1.4 1.4-5.6-5.6A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', eo: true },
  info: { d: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1 8v7h2v-7zm0-3v2h2V7z', eo: true },
  warn: { d: 'M12 2 1 21h22zm-1 7v6h2V9zm0 7.5v2h2v-2z', eo: true },
  play: { d: 'M7 4v16l13-8z' },
  mic: { d: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21H8v2h8v-2h-3v-3.1A7 7 0 0 0 19 11z' },
  edit: { d: 'M3 17.2V21h3.8l11-11-3.8-3.8zM20.7 7.1a1 1 0 0 0 0-1.4l-2.4-2.4a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z' },
  sword: { d: 'M20 3h1v4L10.4 17.6l1.4 1.4-1.4 1.4-2.1-2.1-3.5 3.5-1.4-1.4 3.5-3.5L4.8 14.8l1.4-1.4 1.4 1.4L18 4z' },
  shield: { d: 'M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z' },
  wifiOff: { d: 'M2 17h3v4H2zm6-4h3v8H8zm6-4h3v12h-3zm6-4h3v16h-3zM2.4 1 23 21.6 21.6 23 1 2.4z' },
  expand: { d: 'M3 3h7v2H5v5H3zm11 0h7v7h-2V5h-5zM3 14h2v5h5v2H3zm16 0h2v7h-7v-2h5z' },
  collapse: { d: 'M8 3h2v7H3V8h5zm6 0h2v5h5v2h-7zM3 14h7v7H8v-5H3zm11 0h7v2h-5v5h-2z' },
  // 添加到桌面 (add to home screen): a house outline with a + inside
  homePlus: { d: 'M12 2 22 10.5V21H2V10.5zm0 2.6-8 6.8V19h16v-7.6zM11 10h2v2.5h2.5v2H13V17h-2v-2.5H8.5v-2H11z', eo: true },
  rotate: { d: 'M7 2h8a2 2 0 0 1 2 2v7h-2V4H7v16h4v2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm8 12h5a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zm0 2v4h5v-4z', eo: true },
  book: { d: 'M2 4h7.5A3.5 3.5 0 0 1 12 5.1 3.5 3.5 0 0 1 14.5 4H22v16h-7.5a1.5 1.5 0 0 0-1.5 1.5h-2A1.5 1.5 0 0 0 9.5 20H2zm2 2v12h5.5c.5 0 1 .1 1.5.3V7.5A1.5 1.5 0 0 0 9.5 6zm10.5 0A1.5 1.5 0 0 0 13 7.5v10.8c.5-.2 1-.3 1.5-.3H20V6z', eo: true },
  // 观战 (spectator seats; the same eye as gameComponents.js GIcon 'eye')
  eye: { d: 'M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z', eo: true },
  // 大厅背景与音乐 (ui/lobbyMedia.js): a framed picture (ridges and a sun) and a beamed pair of notes
  image: { d: 'M3 4h18v16H3zM5 6v9.6l4-4.6 3.5 4 2.5-3 4 4.4V6zM16 7.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z', eo: true },
  music: { d: 'M18 3h2v13h-2zM8 5.4h2V18H8zM8 5.4 20 3v3L8 8.4zM14 16a3 3 0 1 1 6 0 3 3 0 1 1-6 0zM4 18a3 3 0 1 1 6 0 3 3 0 1 1-6 0z' },
};

/**
 * Inline SVG icon.
 * @param {{ name: keyof typeof ICONS, size?: string, class?: string, title?: string }} props
 */
export function Icon({ name, size, class: cls, title }) {
  const ic = ICONS[name];
  if (!ic) return null;
  return html`<svg class=${cx('icon', cls)} viewBox="0 0 24 24" width=${size || '1em'} height=${size || '1em'}
    aria-hidden=${title ? undefined : 'true'} role=${title ? 'img' : undefined} focusable="false">
    ${title ? html`<title>${title}</title>` : null}
    <path d=${ic.d} fill-rule=${ic.eo ? 'evenodd' : undefined} />
  </svg>`;
}

// ---- small primitives ------------------------------------------------------------------------

/** Tiny uppercase techno label (e.g. "RHODES ISLAND // STRONGHOLD PROTOCOL"). */
export function MicroLabel({ children, class: cls, tone }) {
  return html`<span class=${cx('micro', tone && `micro--${tone}`, cls)}>${children}</span>`;
}

/**
 * Row of chevrons (»»») with an optional flowing animation.
 * @param {{ count?: number, dir?: 'right'|'left', tone?: string, animated?: boolean, class?: string }} props
 */
export function Chevrons({ count = 3, dir = 'right', tone = 'mint', animated = true, class: cls }) {
  const n = Math.max(1, Math.min(8, count | 0));
  return html`<span class=${cx('chevrons', `chevrons--${tone}`, dir === 'left' && 'chevrons--left', animated && 'is-animated', cls)} aria-hidden="true">
    ${Array.from({ length: n }, (_, i) => html`<svg key=${i} viewBox="0 0 12 20" style=${`--i:${dir === 'left' ? n - 1 - i : i}`}><path d="M0 0h5l7 10-7 10H0l7-10z" /></svg>`)}
  </span>`;
}

// ---- Button ------------------------------------------------------------------------------------

/**
 * Button. `loading` (a request in flight): disabled and dimmed, and after a short delay a thin bar sweeps along its
 * bottom edge (css .btn__busy) — never a spinning ring or a wait cursor, which read as "this text is still loading from
 * the server" (user playtest #3 item 9); the icon stays.
 * @param {{ variant?: 'primary'|'secondary'|'danger'|'amber'|'ice'|'ghost', size?: 'sm'|'md'|'lg'|'xl',
 *   icon?: string, iconRight?: string, loading?: boolean, disabled?: boolean, block?: boolean, square?: boolean,
 *   active?: boolean, onClick?: Function, type?: string, title?: string, class?: string, children?: any }} props
 */
export function Button({
  variant = 'secondary', size = 'md', icon, iconRight, loading = false, disabled = false, block = false,
  square = false, active = false, onClick, type = 'button', title, class: cls, children, ...rest
}) {
  const isDisabled = disabled || loading;
  return html`<button type=${type} title=${title}
    class=${cx('btn', `btn--${variant}`, `btn--${size}`, block && 'btn--block', square && 'btn--square',
      active && 'is-active', loading && 'is-loading', cls)}
    disabled=${isDisabled} aria-busy=${loading ? 'true' : undefined} aria-pressed=${active ? 'true' : undefined}
    onClick=${(e) => { if (!isDisabled && onClick) onClick(e); }} ...${rest}>
    ${icon ? html`<${Icon} name=${icon} class="btn__icon" />` : null}
    ${children != null && children !== false ? html`<span class="btn__label">${children}</span>` : null}
    ${iconRight ? html`<${Icon} name=${iconRight} class="btn__icon btn__icon--right" />` : null}
    ${loading ? html`<span class="btn__busy" aria-hidden="true"></span>` : null}
  </button>`;
}

// ---- Panel -------------------------------------------------------------------------------------

/**
 * Framed panel with bracket corners, optional header (title + micro label) and actions.
 * @param {{ title?: any, micro?: string, tone?: string, brackets?: boolean, glow?: boolean, pad?: boolean,
 *   actions?: any, class?: string, children?: any, as?: string }} props
 */
export function Panel({ title, micro, tone = 'mint', brackets = true, glow = false, pad = true, actions, class: cls, children, ...rest }) {
  return html`<section class=${cx('panel', `panel--${tone}`, brackets && 'brackets', glow && 'panel--glow', !pad && 'panel--flush', cls)} ...${rest}>
    ${title || micro || actions ? html`<header class="panel__head">
      <div class="panel__titles">
        ${micro ? html`<${MicroLabel}>${micro}<//>` : null}
        ${title ? html`<h2 class="panel__title">${title}</h2>` : null}
      </div>
      ${actions ? html`<div class="panel__actions">${actions}</div>` : null}
    </header>` : null}
    <div class="panel__body">${children}</div>
  </section>`;
}

// ---- badges & chips ----------------------------------------------------------------------------

/**
 * Hexagon badge (prices, costs, funds). Width grows with content.
 * @param {{ value?: any, tone?: 'gold'|'mint'|'red'|'amber'|'ice'|'dark'|'discount'|'premium', size?: 'sm'|'md'|'lg',
 *   icon?: string, class?: string, title?: string }} props
 */
export function HexBadge({ value, tone = 'gold', size = 'md', icon, class: cls, title, children }) {
  return html`<span class=${cx('hex', `hex--${tone}`, `hex--${size}`, cls)} title=${title}>
    <span class="hex__fill">
      ${icon ? html`<${Icon} name=${icon} class="hex__icon" />` : null}
      <span class="hex__value">${value ?? children}</span>
    </span>
  </span>`;
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
/** @param {number} n 1..10 @returns {string} roman numeral ('' when out of range) */
export const roman = (n) => ROMAN[n | 0] || '';

/**
 * Official tier chip sprite URL (web manifest `shopCard/img_chess_level_N`, else the local-client
 * `ui/battle/img_chess_level_N`), or null (CSS fallback).
 * @param {number} t 1..6
 */
export function tierChipUrl(t) {
  return uiUrl(data.get('assets'), `shopCard/img_chess_level_${t}`) || localAsset('ui/battle', `img_chess_level_${t}`);
}

/**
 * Roman tier chip (I–VI): the official octagon sprite, or a CSS octagon in the official tier colours.
 * Golden = elite (精锐) variant (gold glow).
 * @param {{ tier: number, golden?: boolean, size?: 'sm'|'md'|'lg', class?: string }} props
 */
export function TierChip({ tier, golden = false, size = 'md', class: cls, overlay = null, style = null }) {
  const n = Math.max(1, Math.min(6, Number(tier) | 0 || 1));
  const src = tierChipUrl(n);
  const [bad, setBad] = useState(null);
  const img = !!src && bad !== src;
  return html`<span class=${cx('tier', `tier--${n}`, `tier--${size}`, golden && 'tier--golden', img && 'tier--img', cls)} style=${style} aria-label=${t('{tier}阶', { tier: n })}>
    ${img ? html`<img src=${src} alt="" draggable=${false} onError=${() => setBad(src)} />` : roman(n)}
    ${overlay}
  </span>`;
}

/**
 * The official bond board sprite a disc draws (`bondBoardIcon/<key>`), and whether it is one of the 77-unit sprites with
 * the glow (1_1 and the full N_N; the others are 65 units).
 * An active bond (not disabled) draws a full, lit ring at every tier; the disc never shows the tier. Which ring depends on
 * the version (`phased`: gameLogic bondPhased):
 * - 规程 (phased): the unbroken 1_1. In the official screenshot (PR #923 comment, round 11) the strip's 灵巧 Ⅱ, 精准 Ⅰ,
 *   不屈 Ⅱ and 绝技 Ⅰ have the same centre and the same unbroken ring (§37.340); the numeral above it is the phase level
 *   (§37.341).
 * - the 盟约 periods: N_N, N = the bond's first threshold (1 → 1_1, so 调和 and 独行 too), split into N segments at every
 *   tier — 维多利亚 [3,6] at 7 members wears 3_3, 迅捷 [2] wears 2_2 (§37.342; recordings of all four periods, e.g.
 *   BV1yyC9BPEXV 1600 s, BV1X6wRzhEVU 840 s). No numeral there.
 * `split` overrides that choice for one disc: the bond popup's header disc passes true, so an active 规程 bond wears N_N
 * there too — in the same official 规程 screenshot the open 不屈 card ([2,3], 3 members) draws 2_2 while its strip disc is
 * unbroken (§37.342 review). The strip, the briefing and the banned groups keep the version's rule.
 * The segmented N_k rings are the member count toward activation (inactive progress: k of N members); disabled
 * (本局禁用) or no count → 1_0. Downward bonds exceeding maxCount use 1_0 instead. N is at most 4 (the sprites stop at 4_4; no official bond starts higher).
 * @param {{ active?: boolean, disabled?: boolean, members?: number, minCount?: number, maxCount?: number|null, phased?: boolean, split?: boolean }} [props]
 *   split: the lit ring is N_N by the first threshold (default: a 盟约 period, !phased)
 * @returns {{ key: string, lit: boolean, progress: boolean, filled: number, full: boolean }}
 */
export function bondFrame({ active = false, disabled = false, members = 0, minCount = 0, maxCount = null, phased = false, split = !phased } = {}) {
  const lit = !!active && !disabled;
  const progress = !active && !disabled && minCount > 0 && (maxCount == null || members <= maxCount);
  const n = Math.max(1, Math.min(4, minCount | 0 || 1));
  const filled = progress ? Math.max(0, Math.min(n, members | 0)) : 0;
  const key = lit ? (split ? `${n}_${n}` : '1_1') : progress ? `${n}_${Math.max(1, filled)}` : '1_0';
  return { key: `bondBoardIcon/${key}`, lit, progress, filled, full: lit || (progress && filled === n) };
}

// The CN asset pack's six partial overlays share the top-left origin of a 55x55 ring.
// Match their native dimensions so that packs containing complete board sprites still draw as supplied.
const CROPPED_BOND_ARCS = {
  'bondBoardIcon/2_1': [27, 55],
  'bondBoardIcon/3_1': [27, 40], 'bondBoardIcon/3_2': [51, 55],
  'bondBoardIcon/4_1': [27, 27], 'bondBoardIcon/4_2': [27, 55], 'bondBoardIcon/4_3': [55, 55],
};

/**
 * Bond disc: round glyph disc in the official ring (full once active, member progress before it: bondFrame), stack
 * count and name.
 * @param {{ name?: string, icon?: string, count?: number, layers?: number, members?: number, minCount?: number, maxCount?: number|null,
 *   tier?: number, active?: boolean, disabled?: boolean, layersDisabled?: boolean, size?: 'sm'|'md'|'lg',
 *   showName?: boolean, onClick?: Function, class?: string, title?: string, cross?: boolean, tag?: any, phased?: boolean,
 *   split?: boolean }} props
 *   minCount: the bond's first threshold (the progress segments, and the lit ring's in a 盟约 period); tier: the reached
 *   tier, kept on the element as data-tier (the ring does not show it; in 规程 the bond strip draws the official phase
 *   level above the disc: bondStrip BondStage, §37.341; the 盟约 periods draw no numeral, §37.342); cross: the red ✕
 *   corner (default: when disabled); tag: a corner mark drawn in its place, on the disc's box (the briefing's official
 *   阵容不完整 corner, ui/matchInfo.js BondLackTag); phased: the version's ring rule (default: the loaded config,
 *   gameLogic bondPhased); split: the lit ring N_N by the first threshold whatever the version (bondFrame; the bond
 *   popup's header disc)
 */
export function BondDisc({
  name = '', icon, count, layers, members = 0, minCount = 0, maxCount = null, tier = 0, active = false, disabled = false, layersDisabled = false,
  size = 'md', showName = true, onClick, class: cls, title, cross = disabled, tag = null, phased = bondPhased(data.get('config')),
  split = !phased,
}) {
  // Remember which URL failed (a per-URL flag can't race a reset effect).
  const [badSrc, setBadSrc] = useState(null);
  const imgOk = !!icon && badSrc !== icon;
  const { key, lit, progress, filled, full } = bondFrame({ active, disabled, members, minCount, maxCount, phased, split });
  const [badFrame, setBadFrame] = useState(null);
  const [croppedFrame, setCroppedFrame] = useState(null);
  const frameUrl = uiUrl(data.get('assets'), key);
  const frame = badFrame === frameUrl ? null : frameUrl;
  const arc = progress && !full ? CROPPED_BOND_ARCS[key] : null;
  const cropped = arc && frame && croppedFrame === frame;
  // The probe's size, from `load` or — for a picture already in the cache — from the ref: older WebKit can fire `load`
  // before the listener is attached (src is set first), so `complete` is checked when the node mounts (DESIGN §37.492).
  // Setting the same frame again is a no-op, so the ref called on each render does not loop.
  const measureArc = (img) => setCroppedFrame(img.naturalWidth === arc[0] && img.naturalHeight === arc[1] ? frame : null);
  let frameStyle = `--bond-frame: ${frame ? `url("${frame}")` : 'none'}; --bond-frame-size: calc(var(--disc) * ${full ? .815 / .52 : .688 / .52})`;
  if (cropped) {
    const track = uiUrl(data.get('assets'), 'bondBoardIcon/1_0');
    frameStyle += `; --bond-arc-size: ${100 * arc[0] / 65}% ${100 * arc[1] / 65}%; --bond-track: ${track ? `url("${track}")` : 'none'}`;
  }
  const stack = layers ?? count;
  const glyph = (name || '?').trim().charAt(0) || '?';
  const Tag = onClick ? 'button' : 'div';
  return html`<${Tag} type=${onClick ? 'button' : undefined}
      class=${cx('bond', 'is-sprite', !frame && 'is-frame-missing', cropped && 'has-cropped-arc', full && 'is-full', progress && !filled && 'is-empty-progress', `bond--${size}`, active && 'is-active', disabled && 'is-disabled', layersDisabled && 'is-frozen', onClick && 'is-clickable', cls)}
      style=${frameStyle} onClick=${onClick} title=${title || name} data-tier=${lit && tier > 0 ? tier : undefined}>
    <span class="bond__disc">
      ${frame ? html`<img key=${frame} src=${frame} alt="" hidden onError=${() => setBadFrame(frame)}
        ref=${arc ? (img) => { if (img && img.complete && img.naturalWidth) measureArc(img); } : undefined}
        onLoad=${arc ? ({ currentTarget: img }) => measureArc(img) : undefined} />` : null}
      <span class="bond__core">
        ${imgOk
          ? html`<img class="bond__icon" src=${icon} alt="" draggable=${false} onError=${() => setBadSrc(icon)} />`
          : html`<span class="bond__glyph">${glyph}</span>`}
      </span>
      ${stack != null ? html`<span class="bond__count">${stack}</span>` : null}
      ${cross ? html`<span class="bond__ban" aria-label=${t('禁用')}><${Icon} name="close" /></span>` : null}
      ${tag}
    </span>
    ${showName && name ? html`<span class="bond__name">${name}</span>` : null}
  <//>`;
}

// ---- seven-segment display & countdown ---------------------------------------------------------

const SEG_W = 56;
const SEG_H = 100;
const SEG_T = 12;
const SEG_GAP = 2.2;
const pts = (arr) => arr.map(([x, y]) => `${x},${y}`).join(' ');
function hSeg(y) {
  const t = SEG_T / 2;
  const x1 = t + SEG_GAP;
  const x2 = SEG_W - t - SEG_GAP;
  return pts([[x1, y], [x1 + t, y - t], [x2 - t, y - t], [x2, y], [x2 - t, y + t], [x1 + t, y + t]]);
}
function vSeg(x, y1, y2) {
  const t = SEG_T / 2;
  return pts([[x, y1], [x + t, y1 + t], [x + t, y2 - t], [x, y2], [x - t, y2 - t], [x - t, y1 + t]]);
}
const SEG_POLYS = (() => {
  const t = SEG_T / 2;
  const mid = SEG_H / 2;
  return {
    a: hSeg(t), g: hSeg(mid), d: hSeg(SEG_H - t),
    f: vSeg(t, t + SEG_GAP, mid - SEG_GAP), e: vSeg(t, mid + SEG_GAP, SEG_H - t - SEG_GAP),
    b: vSeg(SEG_W - t, t + SEG_GAP, mid - SEG_GAP), c: vSeg(SEG_W - t, mid + SEG_GAP, SEG_H - t - SEG_GAP),
  };
})();
const SEG_ORDER = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const DIGIT_SEGS = {
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
  '-': 'g', ' ': '', _: 'd', A: 'abcefg', b: 'cdefg', C: 'adef', d: 'bcdeg', E: 'adefg', F: 'aefg', H: 'bcefg', L: 'def', P: 'abefg', o: 'cdeg', r: 'eg', U: 'bcdef',
};

function SegChar({ ch }) {
  if (ch === ':') {
    return html`<svg class="seg__char seg__char--colon" viewBox="0 0 20 100" aria-hidden="true">
      <rect class="on" x="4" y="26" width="12" height="12" /><rect class="on" x="4" y="62" width="12" height="12" /></svg>`;
  }
  const on = DIGIT_SEGS[ch] ?? '';
  return html`<svg class="seg__char" viewBox=${`-4 -2 ${SEG_W + 8} ${SEG_H + 4}`} aria-hidden="true">
    <g transform="skewX(-7) translate(6 0)">
      ${SEG_ORDER.map((s) => html`<polygon key=${s} points=${SEG_POLYS[s]} class=${on.includes(s) ? 'on' : 'off'} />`)}
    </g></svg>`;
}

/**
 * Seven-segment text (digits, '-', ':' and a few letters).
 * @param {{ text: string|number, tone?: 'mint'|'orange'|'gold'|'red'|'ice', size?: string, class?: string, flicker?: boolean }} props
 *   size = CSS height (default via --seg-h)
 */
export function SevenSeg({ text, tone = 'mint', size, class: cls, flicker = false }) {
  const s = String(text ?? '');
  return html`<span class=${cx('seg', `seg--${tone}`, flicker && 'is-flicker', cls)} style=${size ? `--seg-h:${size}` : undefined}
      role="img" aria-label=${s}>
    ${[...s].map((ch, i) => html`<${SegChar} key=${i} ch=${ch} />`)}
  </span>`;
}

// Shared ticker so every live countdown re-renders from one interval per period.
const tickers = new Map(); // ms -> { subs:Set, id }
/**
 * Re-render the calling component every `ms` milliseconds (0/undefined = never).
 * @param {number} ms
 */
export function useTicker(ms) {
  const [, force] = useReducer((c) => c + 1, 0);
  useEffect(() => {
    if (!(ms > 0)) return undefined;
    let tk = tickers.get(ms);
    if (!tk) {
      tk = { subs: new Set(), id: null };
      tk.id = setInterval(() => { for (const fn of [...tk.subs]) fn(); }, ms);
      tickers.set(ms, tk);
    }
    tk.subs.add(force);
    return () => {
      tk.subs.delete(force);
      if (tk.subs.size === 0) { clearInterval(tk.id); tickers.delete(ms); }
    };
  }, [ms]);
}

/**
 * Whether a server deadline is set (servers send 0 / null for untimed phases).
 * @param {any} deadline
 * @returns {boolean}
 */
export const hasDeadline = (deadline) => Number.isFinite(deadline) && deadline > 0;

/**
 * Seconds left until a server deadline (ceil, ≥ 0), or null when there is no deadline (null / 0).
 * @param {number|null|undefined} deadline server epoch ms
 * @returns {number|null}
 */
export function secondsLeft(deadline) {
  if (!hasDeadline(deadline)) return null;
  return Math.max(0, Math.ceil((deadline - serverNow()) / 1000));
}

/**
 * 7-segment countdown with "COUNTDOWN" micro label and a 5-bar gauge; turns orange ≤ warnAt s.
 * Untimed (no `seconds` and no deadline — the server sends deadline 0 for every phase outside the battles of a solo
 * match, Match.soloUntimed): renders nothing at all. It used to draw a "--" placeholder with the COUNTDOWN label,
 * which reads as a timer (user playtest #4 item 3; css/screens/loadout.css keeps hiding the old placeholder).
 * @param {{ deadline?: number, seconds?: number, total?: number, warnAt?: number, label?: string,
 *   size?: 'sm'|'md'|'lg', gauge?: boolean, onExpire?: Function, class?: string }} props
 *   deadline: server epoch ms (live); seconds: static value (overrides deadline); total: seconds for the gauge.
 */
export function Countdown({ deadline, seconds, total, warnAt = 10, label = 'COUNTDOWN', size = 'md', gauge = true, onExpire, class: cls }) {
  const live = seconds == null && hasDeadline(deadline);
  useTicker(live ? 200 : 0);
  const remain = seconds != null && Number.isFinite(Number(seconds)) ? Math.max(0, Math.floor(Number(seconds))) : live ? secondsLeft(deadline) : null;
  const warn = remain != null && remain <= warnAt;
  const text = remain == null ? '--' : String(Math.min(999, remain)).padStart(2, '0');
  const bars = 5;
  const lit = remain == null ? 0 : Number.isFinite(total) && total > 0 ? Math.max(0, Math.min(bars, Math.ceil((remain / total) * bars))) : bars;

  const expiredFor = useRef(null);
  useEffect(() => {
    if (!onExpire || !live) return;
    if (remain === 0 && expiredFor.current !== deadline) {
      expiredFor.current = deadline;
      onExpire();
    }
  });

  // untimed phase: no timer on screen (hooks above run unconditionally, so the component may toggle freely)
  if (remain == null) return null;
  return html`<div class=${cx('countdown', `countdown--${size}`, warn && 'is-warn', cls)} role="timer" aria-label=${remain == null ? t('无倒计时') : t('剩余{remain}秒', { remain })}>
    <div class="countdown__main">
      <${SevenSeg} text=${text} tone=${warn ? 'orange' : 'mint'} flicker=${warn && remain > 0} />
      ${label ? html`<span class="countdown__label">${label}</span>` : null}
    </div>
    ${gauge ? html`<div class="countdown__gauge" aria-hidden="true">
      ${Array.from({ length: bars }, (_, i) => html`<i key=${i} class=${bars - i <= lit ? 'on' : ''}></i>`)}
    </div>` : null}
  </div>`;
}

// ---- Modal & dialogs ---------------------------------------------------------------------------

const modalStack = []; // open modals, topmost last: only the topmost handles keyboard focus / Escape

const NOT_TYPED = ['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image', 'hidden'];
/**
 * A control that takes typed text — focusing it on a touch screen opens the on-screen keyboard; a read-only one (an
 * export's text) does not. @param {Element|null} el
 */
export const textEntry = (el) => !!el && /** @type {any} */ (el).readOnly !== true
  && (/** @type {any} */ (el).isContentEditable === true || el.tagName === 'TEXTAREA'
    || (el.tagName === 'INPUT' && !NOT_TYPED.includes(String(el.getAttribute('type') || 'text').toLowerCase())));

/**
 * Share keyboard/focus ownership between Modal and custom cards using the same stack. The overlay also registers with
 * ui/cover.js: `cover` 'dim' (default: a veil the screen shows through — the endless animations under it hold) or
 * 'full' (it paints the whole screen — what it covers is not drawn), so the GPU tiles go to what is on top (§37.413).
 * @param {boolean} open @param {Function} onClose @param {{ current: any }} boxRef @param {{ cover?: 'full'|'dim' }} [opts]
 */
export function useModalFocus(open, onClose, boxRef, { cover = 'dim' } = {}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    if (!open) return undefined;
    const token = {};
    modalStack.push(token);
    // the focus is read before the overlay covers anything (a covered opener loses it), and given back only after
    // the overlay is gone (a covered opener cannot take it)
    const prevFocus = typeof document !== 'undefined' ? document.activeElement : null;
    const uncover = openCover(cover, boxRef);
    const box = boxRef.current;
    // The independent guide can open above SettingsModal (its z-index is higher than --z-modal).
    const topmost = () => modalStack[modalStack.length - 1] === token && !document.querySelector('.guide');
    const available = (el) => !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0
      && getComputedStyle(el).visibility !== 'hidden';
    const tabbable = () => [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex], summary')]
      .filter((el) => el.tabIndex >= 0 && available(el));
    // a text field never takes the focus by itself: on a phone or tablet that opens the on-screen keyboard over a dialog the
    // player came to read (the owner, 2026-12-03: 「移动端设备进设置会直接弹出输入法往搜索框输入」 — 设置's search box was
    // its first control). The dialog itself takes it then; Tab still reaches the field, and `data-autofocus` marks a field
    // that should take it (TextField `modalFocus`: a dialog whose purpose is typing).
    const focusFirst = () => {
      const el = tabbable()[0];
      (el && !textEntry(el) ? el : box).focus();
    };
    const onKey = (e) => {
      if (!topmost()) return;
      if (e.key === 'Escape' && closeRef.current) {
        e.stopPropagation();
        closeRef.current();
      } else if (e.key === 'Tab') {
        const els = tabbable();
        const first = els[0] || box, last = els[els.length - 1] || box;
        if (!els.includes(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    const onFocus = (e) => {
      if (topmost() && !box.contains(e.target)) focusFirst();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('focusin', onFocus);
    const autofocus = box.querySelector('[data-autofocus]');
    if (topmost()) {
      if (autofocus && available(autofocus)) autofocus.focus();
      else focusFirst();
    }
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('focusin', onFocus);
      const i = modalStack.indexOf(token);
      if (i >= 0) modalStack.splice(i, 1);
      uncover();
      prevFocus?.focus?.();
    };
  }, [open]);
  // the overlay's element may be replaced while it is open: the cover follows it
  useLayoutEffect(() => { if (open) refreshCover(); });
}

/**
 * Modal dialog (declarative). Esc / backdrop click call onClose.
 * @param {{ open: boolean, title?: any, micro?: string, tone?: string, onClose?: Function, actions?: any,
 *   width?: string, closeOnBackdrop?: boolean, class?: string, veilClass?: string, cover?: 'full'|'dim', children?: any }} props
 * `veilClass` styles the backdrop itself (e.g. a dialog that dims the field without blurring it). `cover` 'full' for a
 * dialog that fills the screen with an opaque veil (what it covers is not drawn, ui/cover.js), else 'dim'.
 */
export function Modal({ open, title, micro, tone = 'mint', onClose, actions, width, closeOnBackdrop = true, closeX = false, closeTestId, class: cls, veilClass, cover = 'dim', children }) {
  const boxRef = useRef(null);
  useModalFocus(open, onClose, boxRef, { cover });
  if (!open) return null;
  // `.modal__x`, the close in the box's top-right corner: shown when `closeX` (the dialog closes there and has no 关闭 in its
  // footer), and in a match whose theme frame draws its own ✕ there, on that ✕ for every closable dialog (ui-theme.css, §37.457)
  return html`<div class=${cx('modal', veilClass)} role="presentation"
      onMouseDown=${(e) => { if (closeOnBackdrop && e.target === e.currentTarget && onClose) onClose(); }}>
    <div ref=${boxRef} class=${cx('modal__box', 'brackets', `modal__box--${tone}`, closeX && onClose && 'has-x', cls)} role="dialog" aria-modal="true" tabindex="-1"
         style=${width ? `width:${width}` : undefined}>
      <div class="modal__stripe" aria-hidden="true"></div>
      ${onClose ? html`<button type="button" class="modal__x" aria-label=${t('关闭')} title=${t('关闭')} data-testid=${closeTestId || undefined}
        data-autofocus=${closeX ? '' : undefined} onClick=${() => onClose()}><${Icon} name="close" /></button>` : null}
      ${title || micro ? html`<header class="modal__head">
        ${micro ? html`<${MicroLabel}>${micro}<//>` : null}
        ${title ? html`<h2 class="modal__title">${title}</h2>` : null}
      </header>` : null}
      <div class="modal__body">${children}</div>
      ${actions ? html`<footer class="modal__actions">${actions}</footer>` : null}
    </div>
  </div>`;
}

let dialogSeq = 0;
let dialogs = [];
const dialogListeners = new Set();
const emitDialogs = () => { for (const fn of [...dialogListeners]) fn(); };

function openDialog(opts, kind) {
  return new Promise((resolve) => {
    dialogs = [...dialogs, { id: ++dialogSeq, kind, opts: opts || {}, resolve }];
    emitDialogs();
  });
}
function closeDialog(id, result) {
  const d = dialogs.find((x) => x.id === id);
  if (!d) return;
  dialogs = dialogs.filter((x) => x.id !== id);
  emitDialogs();
  try { d.resolve(result); } catch { /* ignore */ }
}

/**
 * Imperative confirm dialog (requires <UiHosts/> or <DialogHost/> mounted).
 * @param {{ title?: string, text?: any, okText?: string, cancelText?: string, tone?: string, danger?: boolean, micro?: string }} opts
 * @returns {Promise<boolean>}
 */
export const confirmDialog = (opts) => openDialog(opts, 'confirm');
/**
 * Imperative alert dialog.
 * @param {{ title?: string, text?: any, okText?: string, tone?: string, micro?: string }} opts
 * @returns {Promise<true>}
 */
export const alertDialog = (opts) => openDialog(opts, 'alert');

/**
 * Dismiss every queued imperative dialog (confirm → false, alert → true) — e.g. the server session was reset and the
 * screen they belonged to is gone.
 */
export function closeAllDialogs() {
  const all = dialogs;
  if (!all.length) return;
  dialogs = [];
  emitDialogs();
  for (const d of all) { try { d.resolve(d.kind !== 'confirm'); } catch { /* ignore */ } }
}

/** Renders queued imperative dialogs (one at a time). */
export function DialogHost() {
  const [, force] = useReducer((c) => c + 1, 0);
  useEffect(() => {
    dialogListeners.add(force);
    return () => dialogListeners.delete(force);
  }, []);
  const d = dialogs[0];
  if (!d) return null;
  const { title = t('确认'), text, okText = t('确认'), cancelText = t('取消'), tone, danger, micro = 'CONFIRMATION' } = d.opts;
  const isConfirm = d.kind === 'confirm';
  // Enter confirms unless a specific button has focus (then the native click decides).
  const onKey = (e) => {
    if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON') { e.preventDefault(); closeDialog(d.id, true); }
  };
  return html`<div onKeyDown=${onKey}>
    <${Modal} key=${d.id} open=${true} title=${title} micro=${micro} tone=${tone || (danger ? 'red' : 'mint')}
      onClose=${() => closeDialog(d.id, isConfirm ? false : true)}
      actions=${html`
        ${isConfirm ? html`<${Button} variant="secondary" onClick=${() => closeDialog(d.id, false)}>${cancelText}<//>` : null}
        <${Button} variant=${danger ? 'danger' : 'primary'} icon="check" data-autofocus onClick=${() => closeDialog(d.id, true)}>${okText}<//>`}>
      ${typeof text === 'string' ? html`<p class="modal__text">${text}</p>` : text}
    <//>
  </div>`;
}

// ---- Tooltip -----------------------------------------------------------------------------------

let tipState = null; // { id, content, aside, rect, placement, tipClass, bounds, avoid }
let tipSeq = 0;
const tipListeners = new Set();
const setTip = (s) => { tipState = s; for (const fn of [...tipListeners]) fn(); };

/** @typedef {{ left: number, top: number, right: number, bottom: number, width: number, height: number }} TipRect */

/**
 * Where the tooltip box goes (TooltipLayer; pure). Without `bounds` / `avoid` (every tooltip but the 特训敌人's): the
 * `placement` side of the anchor, flipped when it leaves the viewport, centred on the anchor and clamped into the
 * viewport (8 px margin) — the rule as it always was. With them (ui/matchEnemies.js): the area is the viewport narrowed
 * to `bounds` (a dialog's box) wherever the box still fits in it; a side is taken only when the box fits there, and only
 * when it covers none of `avoid` (the leader block's text) — else it slides sideways past what it covers while still
 * over the anchor, else the other side is tried; then the same in the whole viewport (out of the dialog rather than
 * over the leader); when no side is clean, the side that fits (or the roomier one) covering the least of `avoid`.
 * @param {TipRect} r the anchor's box
 * @param {{ width: number, height: number }} b the tooltip box's size
 * @param {{ placement?: 'top'|'bottom', vw: number, vh: number, m?: number, bounds?: TipRect|null, avoid?: TipRect[] }} o
 * @returns {{ top: number, left: number, place: 'top'|'bottom' }}
 */
export function placeTooltip(r, b, { placement = 'top', vw, vh, m = 8, bounds = null, avoid = [] }) {
  if (!bounds && !avoid.length) {
    let place = placement;
    let top = place === 'bottom' ? r.bottom + m : r.top - b.height - m;
    if (place === 'top' && top < m) { place = 'bottom'; top = r.bottom + m; }
    if (place === 'bottom' && top + b.height > vh - m) { place = 'top'; top = Math.max(m, r.top - b.height - m); }
    let left = r.left + r.width / 2 - b.width / 2;
    left = Math.max(m, Math.min(vw - b.width - m, left));
    top = Math.max(m, Math.min(vh - b.height - m, top));
    return { top: Math.round(top), left: Math.round(left), place };
  }
  const screen = { left: m, top: m, right: vw - m, bottom: vh - m };
  const area = { ...screen };
  if (bounds) {
    const l = Math.max(area.left, bounds.left + m), rr = Math.min(area.right, bounds.right - m);
    if (rr - l >= b.width) { area.left = l; area.right = rr; }
    const tp = Math.max(area.top, bounds.top + m), bt = Math.min(area.bottom, bounds.bottom - m);
    if (bt - tp >= b.height) { area.top = tp; area.bottom = bt; }
  }
  const hits = (x, y) => avoid.filter((a) => x < a.right && x + b.width > a.left && y < a.bottom && y + b.height > a.top);
  const covered = (x, y) => avoid.reduce((sum, a) => sum
    + Math.max(0, Math.min(x + b.width, a.right) - Math.max(x, a.left)) * Math.max(0, Math.min(y + b.height, a.bottom) - Math.max(y, a.top)), 0);
  const out = (top, left, place) => ({ top: Math.round(top), left: Math.round(left), place });
  const yOf = (place) => (place === 'top' ? r.top - b.height - m : r.bottom + m);
  const fitsIn = (A, place) => yOf(place) >= A.top - 0.5 && yOf(place) + b.height <= A.bottom + 0.5;
  const centreIn = (A) => Math.max(A.left, Math.min(A.right - b.width, r.left + r.width / 2 - b.width / 2));
  const sides = placement === 'bottom' ? ['bottom', 'top'] : ['top', 'bottom'];
  const clean = (A) => {
    for (const place of sides) {
      if (!fitsIn(A, place)) continue;
      const top = yOf(place);
      const x0 = centreIn(A);
      const hit = hits(x0, top);
      if (!hit.length) return out(top, x0, place);
      // past the right edge of what it covers, or before its left edge — still over the anchor
      for (const x of [Math.max(...hit.map((a) => a.right)) + m, Math.min(...hit.map((a) => a.left)) - m - b.width]) {
        if (x < A.left || x + b.width > A.right || x >= r.right || x + b.width <= r.left) continue;
        if (!hits(x, top).length) return out(top, x, place);
      }
    }
    return null;
  };
  const found = clean(area) || (bounds ? clean(screen) : null);
  if (found) return found;
  const open = sides.filter((place) => fitsIn(area, place));
  const tries = open.length ? open : [r.top - area.top >= area.bottom - r.bottom ? 'top' : 'bottom'];
  const x0 = centreIn(area);
  const best = tries.map((place) => ({ place, top: Math.max(area.top, Math.min(area.bottom - b.height, yOf(place))) }))
    .reduce((a, c) => (covered(x0, c.top) < covered(x0, a.top) ? c : a));
  return out(best.top, x0, best.place);
}

/**
 * Hover/focus tooltip around its children. Content renders in <TooltipLayer/> (fixed, viewport-clamped).
 * `aside`: a second section in the same clamped, scrollable box; stacked on narrow screens. `tipClass`: a class on the
 * tooltip box itself (`class` goes on the anchor around the children). Where it points (placeTooltip): by default the
 * whole anchor; `anchor` — a selector of the element inside it the box points at instead (a row's icon); `within` — a
 * selector of an ancestor whose box bounds it too (a dialog); `avoid(anchorEl)` — the elements it must not cover.
 * @param {{ text: any, aside?: any, placement?: 'top'|'bottom', delay?: number, block?: boolean, tap?: boolean, id?: string, class?: string, tipClass?: string,
 *   anchor?: string, within?: string, avoid?: (el: Element) => Iterable<Element>, children?: any }} props
 */
const TOUCH_TIP_MS = 450;

export function Tooltip({ text, aside = null, placement = 'top', delay = 120, block = false, tap = false, id, class: cls, tipClass = null,
  anchor = null, within = null, avoid = null, children }) {
  const ref = useRef(null);
  const idRef = useRef(0);
  const timer = useRef(null);
  const textRef = useRef(text);
  const asideRef = useRef(aside);
  const pressed = useRef(false); // pointer pressed inside: the focus that follows is not a keyboard focus
  textRef.current = text;
  asideRef.current = aside;
  if (!idRef.current) idRef.current = ++tipSeq;
  const show = (wait = delay) => {
    clearTimeout(timer.current);
    if (textRef.current == null || textRef.current === '') return;
    timer.current = setTimeout(() => {
      const el = ref.current;
      const content = textRef.current; // the text of the render current when the delay ends (a click may change it)
      if (!el || !el.isConnected || content == null || content === '') return;
      const at = (anchor && el.querySelector(anchor)) || el;
      const box = within ? el.closest(within) : null;
      let keepOff;
      try { keepOff = avoid ? [...avoid(el)].map((x) => x.getBoundingClientRect()).filter((x) => x.width > 0 && x.height > 0) : []; } catch { keepOff = []; }
      setTip({ id: idRef.current, tipId: id, tap, anchor: el, content, aside: asideRef.current, rect: at.getBoundingClientRect(), placement, tipClass,
        bounds: box ? box.getBoundingClientRect() : null, avoid: keepOff,
        hold: () => clearTimeout(timer.current), hide });
    }, wait);
  };
  const hide = () => {
    clearTimeout(timer.current);
    if (tipState?.id === idRef.current) setTip(null);
  };
  // A click hides the tooltip until the pointer leaves: the focus it gives the button must not bring it back
  // (with the text of the click's closure) over whatever the click opened. Keyboard focus still shows it.
  // Default touch behaviour: a tap never shows it (compatibility mouseenter is ignored); a long press
  // (≥ 450 ms) does. Ordinary tips expire after release; compound lists stay open for scrolling until dismissed.
  const touchAt = useRef(0);
  const longTimer = useRef(null);
  const onPointerDown = (e) => {
    pressed.current = true;
    if (tap) {
      clearTimeout(timer.current);
      if (e.pointerType !== 'mouse') touchAt.current = Date.now();
      return;
    }
    hide();
    clearTimeout(longTimer.current);
    if (e && e.pointerType && e.pointerType !== 'mouse') {
      touchAt.current = Date.now();
      longTimer.current = setTimeout(() => { pressed.current = false; show(); }, TOUCH_TIP_MS);
    }
  };
  const onPointerEnd = (e) => {
    if (tap) { pressed.current = false; return; }
    if (!e || e.pointerType === 'mouse') return;
    touchAt.current = Date.now();
    clearTimeout(longTimer.current);
    if (tipState?.id === idRef.current && !asideRef.current) { clearTimeout(timer.current); timer.current = setTimeout(hide, 1600); }
  };
  const onMouseEnter = () => { if (Date.now() - touchAt.current > 900) show(); };
  const onFocusIn = () => { if (!pressed.current && Date.now() - touchAt.current > 900) show(); };
  const onClick = tap ? (e) => {
    e.stopPropagation();
    pressed.current = false;
    if (tipState?.id === idRef.current) hide();
    else show(0);
  } : undefined;
  const onLeave = () => {
    pressed.current = false;
    if (Date.now() - touchAt.current > 900) {
      if (asideRef.current) { clearTimeout(timer.current); timer.current = setTimeout(hide, 250); }
      else hide();
    }
  };
  useEffect(() => () => { clearTimeout(longTimer.current); hide(); }, []);
  // Keep the visible tooltip's content fresh when `text` changes (and hide it when text goes away).
  useEffect(() => {
    if (tipState?.id !== idRef.current) return;
    if (text == null || text === '') setTip(null);
    else setTip({ ...tipState, content: text, aside: asideRef.current });
  }, [text, aside]);
  return html`<span ref=${ref} class=${cx('tt-anchor', block && 'tt-anchor--block', cls)}
      onMouseEnter=${onMouseEnter} onMouseLeave=${onLeave} onFocusIn=${onFocusIn} onFocusOut=${onLeave} onPointerDown=${onPointerDown}
      onPointerUp=${onPointerEnd} onPointerCancel=${onPointerEnd} onClick=${onClick} onContextMenu=${(e) => { if (Date.now() - touchAt.current < 900) e.preventDefault(); }}>
    ${children}
  </span>`;
}

/** Renders the active tooltip. Mount once (UiHosts does). */
export function TooltipLayer() {
  const [, force] = useReducer((c) => c + 1, 0);
  const boxRef = useRef(null);
  const [pos, setPos] = useState(null);
  useEffect(() => {
    tipListeners.add(force);
    const outside = (e) => {
      if ((tipState?.aside || tipState?.tap) && !e.target?.closest?.('.tooltip')
          && !(tipState.tap && tipState.anchor.contains(e.target))) tipState.hide?.();
    };
    const escape = (e) => {
      if (e.key !== 'Escape') return;
      if (tipState?.tap) { e.preventDefault(); e.stopPropagation(); }
      tipState?.hide?.();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', force);
    return () => { tipListeners.delete(force); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); window.removeEventListener('resize', force); };
  }, []);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!tipState || !el) { if (pos) setPos(null); return; }
    const b = el.getBoundingClientRect();
    const next = { ...placeTooltip(tipState.rect, b, { placement: tipState.placement, vw: window.innerWidth, vh: window.innerHeight,
      bounds: tipState.bounds, avoid: tipState.avoid || [] }), id: tipState.id };
    if (!pos || pos.top !== next.top || pos.left !== next.left || pos.id !== next.id || pos.place !== next.place) setPos(next);
  });
  if (!tipState) return null;
  const ready = pos && pos.id === tipState.id;
  const hasAside = tipState.aside != null && tipState.aside !== '';
  const off = 'top:-9999px;left:-9999px';
  return html`<div ref=${boxRef} id=${tipState.tipId} class=${cx('tooltip', tipState.tipClass, hasAside && 'tooltip--compound', ready && 'is-shown', ready && `tooltip--${pos.place}`)} role="tooltip"
    tabIndex=${hasAside ? 0 : undefined} onMouseEnter=${() => tipState?.hold?.()} onMouseLeave=${() => tipState?.hide?.()}
    onFocusIn=${() => tipState?.hold?.()} onPointerDown=${() => tipState?.hold?.()}
    onFocusOut=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) tipState?.hide?.(); }}
    style=${ready ? `top:${pos.top}px;left:${pos.left}px` : off}>
    ${hasAside ? html`<div class="tooltip__main">${tipState.content}</div><div class="tooltip--aside">${tipState.aside}</div>` : tipState.content}
  </div>`;
}

// ---- ProgressBar, Tabs, Spinner ----------------------------------------------------------------

/**
 * Progress bar.
 * @param {{ value: number, max?: number, tone?: 'mint'|'gold'|'amber'|'orange'|'red'|'ice', segments?: number,
 *   label?: any, showValue?: boolean, size?: 'sm'|'md'|'lg', class?: string }} props
 */
export function ProgressBar({ value, max = 100, tone = 'mint', segments = 0, label, showValue = false, size = 'md', class: cls }) {
  const m = Number.isFinite(max) && max > 0 ? max : 100;
  const v = Number.isFinite(value) ? Math.max(0, Math.min(m, value)) : 0;
  const pct = (v / m) * 100;
  return html`<div class=${cx('pbar', `pbar--${tone}`, `pbar--${size}`, cls)}>
    ${label != null || showValue ? html`<div class="pbar__meta">
      <span class="pbar__label">${label}</span>
      ${showValue ? html`<span class="pbar__value">${Math.round(v)}<small>/${Math.round(m)}</small></span>` : null}
    </div>` : null}
    <div class="pbar__track" role="progressbar" aria-valuemin="0" aria-valuemax=${m} aria-valuenow=${v}
         style=${segments > 1 ? `--segs:${segments}` : undefined}>
      <div class="pbar__fill" style=${`width:${pct}%`}></div>
      ${segments > 1 ? html`<div class="pbar__segs"></div>` : null}
    </div>
  </div>`;
}

/**
 * Tabs (controlled).
 * @param {{ items: {id: string, label: any, badge?: any, disabled?: boolean}[], value: string,
 *   onChange: (id: string) => void, size?: 'sm'|'md', class?: string }} props
 */
export function Tabs({ items = [], value, onChange, size = 'md', class: cls }) {
  const onKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const enabled = items.filter((i) => !i.disabled);
    const idx = enabled.findIndex((i) => i.id === value);
    if (idx < 0 || enabled.length === 0) return;
    const next = enabled[(idx + (e.key === 'ArrowRight' ? 1 : enabled.length - 1)) % enabled.length];
    onChange?.(next.id);
    e.preventDefault();
  };
  return html`<div class=${cx('tabs', `tabs--${size}`, cls)} role="tablist" onKeyDown=${onKey}>
    ${items.map((it) => html`<button key=${it.id} type="button" role="tab" aria-selected=${it.id === value ? 'true' : 'false'}
        tabIndex=${it.id === value ? 0 : -1} disabled=${it.disabled}
        class=${cx('tabs__tab', it.id === value && 'is-active')} onClick=${() => !it.disabled && onChange?.(it.id)}>
      <span>${it.label}</span>
      ${it.badge != null ? html`<span class="tabs__badge">${it.badge}</span>` : null}
    </button>`)}
  </div>`;
}

/**
 * Loading spinner (rotating hexagon).
 * @param {{ size?: 'sm'|'md'|'lg', label?: any, tone?: string, class?: string }} props
 */
export function Spinner({ size = 'md', label, tone = 'mint', class: cls }) {
  return html`<span class=${cx('spinner', `spinner--${size}`, `spinner--${tone}`, cls)} role="status">
    <svg viewBox="0 0 50 50" aria-hidden="true">
      <polygon class="spinner__track" points="25,3 44,14 44,36 25,47 6,36 6,14" />
      <polygon class="spinner__arc" points="25,3 44,14 44,36 25,47 6,36 6,14" />
    </svg>
    ${label ? html`<span class="spinner__label">${label}</span>` : html`<span class="sr-only">${t('加载中')}</span>`}
  </span>`;
}

// ---- Avatar frame ------------------------------------------------------------------------------

const SEAT_HUES = [162, 196, 38, 280];
/**
 * Square avatar frame with bracket corners. Falls back to a glyph (first letter / robot).
 * @param {{ name?: string, src?: string, size?: 'sm'|'md'|'lg'|'xl', seat?: number, host?: boolean, bot?: boolean,
 *   self?: boolean, ready?: boolean, offline?: boolean, dead?: boolean, empty?: boolean, class?: string }} props
 */
export function AvatarFrame({ name = '', src, size = 'md', seat = 0, host, bot, self, ready, offline, dead, empty, class: cls }) {
  const [badSrc, setBadSrc] = useState(null);
  const imgOk = !!src && badSrc !== src;
  const hue = SEAT_HUES[((seat | 0) % 4 + 4) % 4];
  const glyph = [...(name || '').trim()][0] || '?';
  return html`<div class=${cx('avatar', `avatar--${size}`, 'brackets', host && 'is-host', bot && 'is-bot', self && 'is-self',
      ready && 'is-ready', offline && 'is-offline', dead && 'is-dead', empty && 'is-empty', cls)} style=${`--seat-hue:${hue}`}>
    <div class="avatar__img">
      ${empty ? html`<${Icon} name="plus" class="avatar__empty" />`
        : imgOk ? html`<img src=${src} alt="" draggable=${false} onError=${() => setBadSrc(src)} />`
        : bot ? html`<${Icon} name="robot" class="avatar__bot" />`
        : html`<span class="avatar__glyph">${glyph}</span>`}
    </div>
    ${host ? html`<span class="avatar__badge avatar__badge--host" title=${t('创建者')}><${Icon} name="crown" /></span>` : null}
    ${self ? html`<span class="avatar__badge avatar__badge--self" title=${t('你')}><${Icon} name="user" /></span>` : null}
    ${bot && !empty ? html`<span class="avatar__tag">AI</span>` : null}
  </div>`;
}

// ---- PhaseBanner -------------------------------------------------------------------------------

/**
 * Chevron phase banner (full-width strip that wipes in horizontally).
 * @param {{ title: any, sub?: any, micro?: string, tone?: 'mint'|'orange'|'red'|'gold'|'ice', mode?: 'overlay'|'inline',
 *   duration?: number, onDone?: Function, class?: string, banner?: string|null }} props
 *   mode 'overlay' = fixed over the screen; duration (ms) > 0 auto-hides then calls onDone. Re-key to replay.
 *   `banner` is a theme plate id (docs/THEMES.md). Absent, the plate is the built-in art.
 */
export function PhaseBanner({ title, sub, micro, tone = 'mint', mode = 'inline', duration = 0, onDone, class: cls, banner = null }) {
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!(duration > 0)) return undefined;
    const t1 = setTimeout(() => setLeaving(true), duration);
    const t2 = setTimeout(() => { setGone(true); onDone?.(); }, duration + 260);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [duration]);
  if (gone) return null;
  return html`<div class=${cx('pbanner', `pbanner--${tone}`, `pbanner--${mode}`, leaving && 'is-leaving', cls)} role="status" aria-live="polite" data-banner=${banner || undefined}>
    <div class="pbanner__band">
      <${Chevrons} count=${4} tone=${tone} class="pbanner__chev pbanner__chev--l" />
      <div class="pbanner__text">
        ${micro ? html`<span class="pbanner__micro">${micro}</span>` : null}
        <span class="pbanner__title">${title}</span>
        ${sub ? html`<span class="pbanner__sub">${sub}</span>` : null}
      </div>
      <${Chevrons} count=${4} tone=${tone} dir="left" class="pbanner__chev pbanner__chev--r" />
    </div>
  </div>`;
}

/**
 * The round's result box (the official round result dialog, shown at settlement; GitHub #235, PR #112 by @Convey123):
 * a centred framed plate — tone-coloured frame and corner ticks, chevrons either side of the title — that opens, holds
 * `duration` ms and closes by itself. Purely presentational: ui/gameLogic/phases.js (roundResultBox / uniteResultBox /
 * battleResultBox) picks the words, screens/game.js the moment (SETTLE). `pointer-events: none`: it never takes a click.
 * @param {{ title: any, sub?: any, micro?: string, tone?: 'mint'|'orange'|'red', duration?: number, onDone?: Function, perfect?: boolean }} props
 *   duration (ms) > 0 auto-hides then calls onDone. Re-key to replay.
 *   `perfect` is the 完美作战 box (tone mint). A theme may paint a different picture there; the words stay.
 */
export function ResultDialog({ title, sub, micro, tone = 'mint', duration = 2800, onDone, perfect = false }) {
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!(duration > 0)) return undefined;
    const t1 = setTimeout(() => setLeaving(true), duration);
    const t2 = setTimeout(() => { setGone(true); onDone?.(); }, duration + 300);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [duration]);
  if (gone) return null;
  return html`<div class=${cx('rdialog', `rdialog--${tone}`, leaving && 'is-leaving')} role="status" aria-live="polite" data-banner="battleEnd" data-perfect=${perfect ? '1' : undefined}>
    <div class="rdialog__box">
      <span class="rdialog__tick rdialog__tick--tl"></span><span class="rdialog__tick rdialog__tick--tr"></span>
      <span class="rdialog__tick rdialog__tick--bl"></span><span class="rdialog__tick rdialog__tick--br"></span>
      ${micro ? html`<span class="rdialog__micro">${micro}</span>` : null}
      <div class="rdialog__row">
        <${Chevrons} count=${3} tone=${tone} class="rdialog__chev" />
        <span class="rdialog__title">${title}</span>
        <${Chevrons} count=${3} tone=${tone} dir="left" class="rdialog__chev" />
      </div>
      ${sub ? html`<span class="rdialog__sub">${sub}</span>` : null}
    </div>
  </div>`;
}

// ---- domain helpers ----------------------------------------------------------------------------

/**
 * Stable 4-digit "博士 #1234" tag for a player id (FNV-1a hash; ids themselves are opaque strings).
 * @param {any} id
 * @returns {string}
 */
export function doctorNo(id) {
  let h = 2166136261;
  for (const ch of String(id ?? '')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return String(h % 10000).padStart(4, '0');
}

/**
 * Latency pill ("58ms"), coloured by research 06 §3.4 tiers (<60 mint, <200 amber, else red).
 * @param {{ ms?: number|null, online?: boolean, class?: string }} props
 */
export function PingPill({ ms, online = true, class: cls }) {
  const ok = online && Number.isFinite(ms);
  const tier = !ok ? 'off' : ms < 60 ? 'low' : ms < 200 ? 'medium' : 'high';
  return html`<span class=${cx('ping', `ping--${tier}`, cls)} title=${ok ? t('当前延迟 {ms}ms', { ms }) : t('未连接')}>
    <${Icon} name=${ok ? 'signal' : 'wifiOff'} class="ping__icon" />
    <span class="ping__value">${ok ? Math.min(9999, Math.round(ms)) : '--'}</span><span class="ping__unit">ms</span>
  </span>`;
}

/**
 * Official difficulty glyph (data/assets.json `ui['modeIcon/mode_<difficulty>_icon']`: rook, rook +
 * swords, castle + swords, castle + warning) — the SVG rook while assets are missing or fail to load.
 * Rendered with class "icon" so it sizes like an <Icon/>.
 * @param {{ difficulty: string, class?: string }} props
 */
export function DifficultyIcon({ difficulty, class: cls }) {
  useData('assets');
  const [badSrc, setBadSrc] = useState(null);
  const ui = DIFFICULTY_NAMES[difficulty] ? data.get('assets')?.ui : null;
  const src = ui && typeof ui === 'object' ? ui[`modeIcon/mode_${String(difficulty).toLowerCase()}_icon`] : null;
  if (typeof src === 'string' && src && badSrc !== src) {
    return html`<img class=${cx('icon', 'dicon', cls)} src=${src} alt="" draggable=${false} onError=${() => setBadSrc(src)} />`;
  }
  return html`<${Icon} name="rook" class=${cls} />`;
}

/**
 * Difficulty tag: coloured glyph + name (标准/险境/绝境/终极模拟); `name` replaces the difficulty's name (a laddered mode's
 * own: 规程等级 n, 极速模拟).
 * @param {{ difficulty: string, size?: 'sm'|'md'|'lg', class?: string, code?: string, name?: string | null }} props
 */
export function DifficultyTag({ difficulty, size = 'md', class: cls, code, name: own = null }) {
  const name = own || (DIFFICULTY_NAMES[difficulty] ? t(DIFFICULTY_NAMES[difficulty]) : difficulty || '—');
  const color = DIFFICULTY_COLORS[difficulty] || 'var(--text-lo)';
  return html`<span class=${cx('dtag', `dtag--${size}`, cls)} style=${`--d-color:${color}`}>
    <${DifficultyIcon} difficulty=${difficulty} class="dtag__icon" />
    <span class="dtag__name">${name}</span>
    ${code ? html`<span class="dtag__code">${code}</span>` : null}
  </span>`;
}

let measureCanvas = null;

/**
 * Whether `text` fits an input's inner width in the input's own ::placeholder font (TextField `placeholderShort`); the
 * letter spacing is added per character, as a canvas measures without it. Where the pseudo-element's style cannot be
 * read the input's own font stands in; where nothing can be measured, it fits (the whole placeholder stays).
 * @param {HTMLInputElement} input
 * @param {string} text
 */
export function placeholderFits(input, text) {
  try {
    let st = null;
    try { st = getComputedStyle(input, '::placeholder'); } catch { st = null; }
    if (!st?.fontSize) st = getComputedStyle(input);
    measureCanvas ||= document.createElement('canvas');
    const ctx = measureCanvas.getContext('2d');
    if (!ctx) return true;
    ctx.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    const width = ctx.measureText(text).width + (parseFloat(st.letterSpacing) || 0) * [...text].length;
    const cs = getComputedStyle(input);
    return width <= input.clientWidth - parseFloat(cs.paddingLeft || '0') - parseFloat(cs.paddingRight || '0');
  } catch { return true; }
}

/**
 * Bracketed text input. `ariaLabel` names a field without a visible label; `modalFocus` marks the input as the one a
 * surrounding `Modal` focuses when it opens (`data-autofocus`); `placeholderShort` stands in for `placeholder` while the
 * whole one does not fit the field (placeholderFits — checked as the field resizes, e.g. a window or 文字大小 change
 * that moves a neighbour, and as web fonts arrive).
 * @param {{ label?: any, micro?: string, value: string, onInput: (v: string) => void, onEnter?: Function,
 *   placeholder?: string, placeholderShort?: string, maxLength?: number, transform?: (v: string) => string, autoFocus?: boolean,
 *   disabled?: boolean, size?: 'md'|'lg'|'code'|string, icon?: string, class?: string, inputRef?: any, name?: string,
 *   ariaLabel?: string, modalFocus?: boolean }} props
 */
export function TextField({ label, micro, value, onInput, onEnter, placeholder, placeholderShort, maxLength, transform, autoFocus, disabled, size = 'md', icon, class: cls, inputRef, name, hint, invalid, ariaLabel, modalFocus = false }) {
  const localRef = useRef(null);
  const ref = inputRef || localRef;
  const composing = useRef(false);
  useEffect(() => {
    if (autoFocus) setTimeout(() => ref.current?.focus(), 60);
  }, []);
  const [phShort, setPhShort] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!placeholderShort || !placeholder || !el) { setPhShort(false); return undefined; }
    let live = true;
    const check = () => { if (live) setPhShort(!placeholderFits(el, placeholder)); };
    check();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    const fonts = globalThis.document?.fonts;
    fonts?.addEventListener?.('loadingdone', check);
    return () => { live = false; ro?.disconnect(); fonts?.removeEventListener?.('loadingdone', check); };
  }, [placeholder, placeholderShort]);
  const handle = (e) => {
    let v = e.currentTarget.value;
    if (!composing.current && transform) {
      const t = transform(v);
      if (t !== v) { v = t; e.currentTarget.value = t; }
    }
    onInput?.(v);
  };
  const id = useMemo(() => `tf-${Math.random().toString(36).slice(2, 8)}`, []);
  return html`<label class=${cx('field', `field--${size}`, disabled && 'is-disabled', invalid && 'is-invalid', cls)} for=${id}>
    ${label || micro ? html`<span class="field__label">${label}${micro ? html`<span class="micro">${micro}</span>` : null}</span>` : null}
    <span class="field__box brackets">
      ${icon ? html`<${Icon} name=${icon} class="field__icon" />` : null}
      <input id=${id} ref=${ref} class="field__input" name=${name} value=${value} placeholder=${phShort && placeholderShort ? placeholderShort : placeholder}
        maxLength=${maxLength} disabled=${disabled} autocomplete="off" spellcheck=${false}
        aria-label=${ariaLabel} data-autofocus=${modalFocus ? '' : undefined}
        onInput=${handle}
        oncompositionstart=${() => { composing.current = true; }}
        oncompositionend=${(e) => { composing.current = false; handle(e); }}
        onKeyDown=${(e) => { if (e.key === 'Enter' && !e.isComposing && !composing.current) onEnter?.(e); }} />
    </span>
    ${hint ? html`<span class="field__hint">${hint}</span>` : null}
  </label>`;
}

/** Global overlay hosts for imperative dialogs and tooltips. Mount once near the root. */
export function UiHosts() {
  return html`<${Fragment}><${DialogHost} /><${TooltipLayer} /><//>`;
}
