// 规程's lobby pieces after the official screens (owner recording 2026-11-30, video 1: 0:00 the lobby, 2:58–3:16 the
// 个人模拟 / 联合模拟 switch and 请选择模拟难度, 4:44–4:54 the co-op picker): the difficulty glyphs, the holographic
// battlefield, the bottom-right switch and the four entry slabs. Presentational only — screens/lobby.js owns the state
// (RegulationProtocol, RegulationEntries) and css/screens/lobby.css the look (.rp-*, .reg-*). 设置「经典界面」 (classicUi)
// keeps the remake's earlier screens instead. Every [ASSUMED] below is eyeballed from that recording.
import { html } from './components.js';
import { useState } from '../../vendor/hooks.module.js';
import { data, localAsset } from '../data.js';
import { ProtocolScene } from './protocolScene.js';

/** The local-client group of the official outer-UI sprites (tools/local-extract: data/local-assets.json `ui/outer`). */
export const OUTER = 'ui/outer';

/**
 * The difficulty glyph of a mode (the rows of 请选择模拟难度 and its bottom bar): the official `modeIcon/*` sprites are
 * 21–35 px, far below the 1.2rem the screen shows them at, so these are drawn after them [ASSUMED: drawings after the
 * official glyphs] — 标准 a rook, 极速 a rook struck by a bolt, 险境 a tower over crossed swords, 绝境 a three-tower keep
 * over crossed swords, 终极 that keep with a warning sign. Filled with currentColor; the dark gaps between parts are a
 * stroke under the fill (`paint-order`), as the official glyphs separate them.
 * @param {{ kind: string, class?: string }} props kind: a mode's difficulty (FUNNY / FAST / NORMAL / HARD / ABYSS)
 */
export function RegModeGlyph({ kind, class: cls = '' }) {
  return html`<svg class=${`rp-glyph ${cls}`} viewBox="0 0 100 100" aria-hidden="true" focusable="false" data-glyph=${GLYPH_KIND[kind] || 'FUNNY'}>
    ${(GLYPHS[GLYPH_KIND[kind] || 'FUNNY'])()}
  </svg>`;
}

/** Which glyph a difficulty draws (入门协议's TRAINING has no row here: its rook stands in). */
const GLYPH_KIND = { FUNNY: 'FUNNY', TRAINING: 'FUNNY', FAST: 'FAST', NORMAL: 'NORMAL', HARD: 'HARD', ABYSS: 'ABYSS' };

/** The rook of 标准模拟 (crown with three merlons, neck, body, collar, bell, base). */
const ROOK = 'M36 6h7v6h4V6h6v6h4V6h7v14H36zM35 22h30l-4 6H39zM40 30h20l3 32H37zM33 64h34v6H33zM31 72h38l5 10H26zM22 84h56v9H22z';
/** A sword pointing up, its centre at 0,0: blade, guard, grip, pommel. */
const SWORD = 'M-5-38 0-50 5-38V20h-10zM-15 22h30v7h-30zM-3.5 29h7v12h-7zM-6.5 42h13v7h-13z';
/** The keep of 绝境 / 终极: a central tower, two side towers, the wall and its footing. */
const KEEP = 'M41 4h5v5h3V4h4v5h3V4h5v12H41zM39 16h22v30H39zM13 22h4v4h3v-4h4v4h3v-4h4v10H13zM69 22h4v4h3v-4h4v4h3v-4h4v10H69zM15 32h16v14H15zM69 32h16v14H69zM17 46h66v32H17zM10 80h80v10H10z';
const swords = () => html`<g class="rp-glyph__cut"><path d=${SWORD} transform="translate(49 60) rotate(-49)" /><path d=${SWORD} transform="translate(51 60) rotate(49)" /></g>`;

const GLYPHS = {
  FUNNY: () => html`<path d=${ROOK} />`,
  FAST: () => html`<path d=${ROOK} transform="translate(-9 0)" /><path class="rp-glyph__cut" d="M71 44h17L77 63h12L60 99l9-26H58z" />`,
  NORMAL: () => html`<path d="M40 4h6v5h3V4h3v5h3V4h6v12H40zM38 18h24l-3 5H41zM42 25h16l2 34H40z" />${swords()}`,
  HARD: () => html`<path d=${KEEP} />${swords()}`,
  ABYSS: () => html`<path d=${KEEP} />${swords()}<path class="rp-glyph__cut" d="M50 44 77 92H23z" /><path class="rp-glyph__ink" d="M47 58h6v17h-6zM47 79h6v6h-6z" />`,
};

/** The small crosshair pair before a row's name (two ringed crosses, one above the other). */
export function RegCrosshair() {
  return html`<svg class="rp-cross" viewBox="0 0 20 44" aria-hidden="true" focusable="false">
    <g fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="5" /><circle cx="10" cy="34" r="5" /></g>
    <path d="M10 1v18M1 10h18M10 25v18M1 34h18" stroke="currentColor" stroke-width="1.6" />
  </svg>`;
}

/**
 * 请选择模拟难度's mark beside the title: the official `mode_choice_icon` (four arrow tiles, one lit teal), else the same
 * drawn.
 */
export function ModeChoiceIcon() {
  const src = localAsset(OUTER, 'mode_choice_icon');
  if (src) return html`<img class="rp-title__icon" src=${src} alt="" draggable=${false} />`;
  return html`<svg class="rp-title__icon" viewBox="0 0 54 54" aria-hidden="true" focusable="false">
    <rect x="1" y="1" width="25" height="25" rx="4" fill="#8c8c8c" /><rect x="28" y="1" width="25" height="25" rx="4" fill="#2fcfa4" />
    <rect x="1" y="28" width="25" height="25" rx="4" fill="#8c8c8c" /><rect x="28" y="28" width="25" height="25" rx="4" fill="#8c8c8c" />
    <path d="M13 6v14M7 14l6 6 6-6M48 13H34M41 7l-6 6 6 6M6 41h14M14 35l6 6-6 6M41 48V34M35 41l6-6 6 6" fill="none" stroke="#1a1a1a" stroke-width="3" />
  </svg>`;
}

/**
 * The sprite set of a difficulty (`ui/outer/<set>_rhodes_island`, `<set>_chess_*` …): the official ones for 标准 / 险境 /
 * 绝境 / 终极 / 入门; 极速 has none and wears 标准's (the recording's 极速 field is 标准's gold-orange) [ASSUMED].
 */
export const HOLO_SET = Object.freeze({ FUNNY: 'funny', FAST: 'funny', NORMAL: 'normal', HARD: 'hard', ABYSS: 'abyss', TRAINING: 'training' });

/** Sprites are drawn at this scale of their pixel size in the 1300 × 800 view box (the ship spans ~635 of it). */
const HS = 1.47;

/**
 * Where the pieces lie, in the view box (1300 × 800, the recording's battlefield area at 1920 × 1282) [ASSUMED: every
 * position and the defenders' rows are eyeballed from 3:01–3:16 and 4:48–4:57].
 */
const HOLO = {
  ship: [335, 190],
  padBack: [105, 292], padFront: [662, 495],
  glowLeft: [10, 563], glowRight: [912, 262],
  card: [655, 158], text: [880, 598],
  crosses: [[195, 538], [588, 672], [1118, 458]],
};
/**
 * The defenders: rows on the squares, each `[x, y]` of its first foot, its count and the step to the next one. Fewer and
 * only the front rows at the lower difficulties, as the recording shows (标准 4 + 4, 终极 about 50) [ASSUMED: counts].
 */
const ROWS = {
  FUNNY: [[[318, 446], 4, [53, -27]], [[876, 636], 4, [53, -27]]],
  NORMAL: [[[262, 470], 7, [46, -23]], [[300, 430], 6, [46, -23]], [[790, 640], 7, [46, -23]], [[830, 600], 6, [46, -23]], [[242, 668], 2, [40, -10]]],
  HARD: [[[252, 474], 8, [44, -22]], [[290, 434], 7, [44, -22]], [[782, 650], 7, [44, -22]], [[822, 612], 7, [44, -22]], [[862, 574], 6, [44, -22]], [[238, 672], 4, [38, -10]]],
  ABYSS: [[[248, 476], 8, [44, -22]], [[286, 436], 8, [44, -22]], [[930, 402], 4, [42, -21]], [[960, 362], 3, [42, -21]],
    [[778, 652], 7, [44, -22]], [[818, 614], 7, [44, -22]], [[858, 576], 6, [44, -22]], [[226, 664], 5, [40, -10]], [[256, 700], 5, [40, -10]]],
};
/** The thorns (the enemies' wedges): sprite, place — none at 标准 / 极速, the official two at 险境, four at 绝境, five at 终极. */
const THORNS = {
  NORMAL: [['thorn_left', 150, 520], ['thorn_right', 958, 380]],
  HARD: [['thorn_1', 140, 430], ['thorn_3', 462, 300], ['thorn_2', 958, 360], ['thorn_4', 585, 612]],
  ABYSS: [['thorn_1', 140, 425], ['thorn_3', 462, 296], ['thorn_5', 952, 352], ['thorn_4', 585, 612], ['thorn_2', 300, 420]],
};

/** One sprite at its place, at HS times its pixel size; nothing when the local client lacks it. */
function Piece({ name, x, y, cls = '', style = undefined }) {
  const e = localEntry(name);
  if (!e) return null;
  return html`<image class=${cls} style=${style} href=${e.path} x=${x} y=${y} width=${e.w * HS} height=${e.h * HS} preserveAspectRatio="none" />`;
}
/** A sprite of the local client with its pixel size (data/local-assets.json); null without either. */
function localEntry(name) {
  const path = localAsset(OUTER, name);
  const e = path ? data.get('local')?.groups?.[OUTER]?.[name] : null;
  return e && e.w > 0 && e.h > 0 ? { path, w: e.w, h: e.h } : null;
}

/**
 * The holographic battlefield of 请选择模拟难度, in the selected row's colour: the official pieces of the event's
 * 选择模拟协议 scene — the Rhodes Island ship, the two squares (`chess_bottom`) and their glows, the defenders, the thorns,
 * the ID card and the floor text, all per difficulty — laid out as the recording shows them, on a drawn survey grid with
 * the cable from the top, scan lines and a slow flicker (css .rp-holo) [ASSUMED: the layout; the official screen renders
 * the same pieces]. Without the local client's sprites: the drawn scene of 盟约's 选择模拟协议 (ui/protocolScene.js, with
 * the art pack's ship picture) in the same colour.
 * @param {{ difficulty: string, fallbackArt?: string | null }} props
 */
export function RegHolo({ difficulty, fallbackArt = null }) {
  const set = HOLO_SET[difficulty] || 'funny';
  const ship = localEntry(`${set}_rhodes_island`);
  const [bad, setBad] = useState(null);
  if (!ship || bad === ship.path) {
    const d = difficulty === 'FAST' || difficulty === 'TRAINING' ? 'FUNNY' : difficulty;
    return html`<div class="rp-holo rp-holo--drawn" data-set=${set}><${ProtocolScene} difficulty=${d} art=${fallbackArt} /></div>`;
  }
  const rows = ROWS[difficulty] || ROWS.FUNNY;
  const single = set === 'funny' || set === 'training';
  const pawn = (i) => (single ? `${set}_chess` : `${set}_chess_0${i % 2 ? 3 : 2}`);
  const feet = [];
  rows.forEach(([[x0, y0], n, [dx, dy]], r) => { for (let i = 0; i < n; i++) feet.push({ x: x0 + i * dx, y: y0 + i * dy, k: `${r}:${i}`, i: i + r }); });
  // the defenders stand on the floor: far ones (higher on the screen) are drawn first
  feet.sort((a, b) => a.y - b.y || a.x - b.x);
  const pw = (single ? 33 : 29) * HS, ph = (single ? 64 : 57) * HS;
  const front = feet.filter((f) => f.y > 560), back = feet.filter((f) => f.y <= 560);
  const grid = [];
  for (let k = -12; k <= 20; k++) {
    grid.push(html`<line key=${`a${k}`} x1=${k * 64} y1="820" x2=${k * 64 + 1640} y2="0" />`);
    grid.push(html`<line key=${`b${k}`} x1=${k * 64 - 900} y1="0" x2=${k * 64 + 740} y2="820" />`);
  }
  const pawns = (list) => list.map((f) => html`<${Piece} key=${f.k} name=${pawn(f.i)} x=${f.x - pw / 2} y=${f.y - ph} cls="rp-holo__pawn" />`);
  return html`<div class="rp-holo" data-set=${set}>
    <svg class="rp-holo__svg" viewBox="0 0 1300 800" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
      <defs><clipPath id="rpHoloFloor"><path d="M-120 520 640 140 1420 520 640 900z" /></clipPath></defs>
      <g class="rp-holo__grid" clip-path="url(#rpHoloFloor)">${grid}</g>
      <${Piece} name=${`${set}_chess_bottom_left`} x=${HOLO.glowLeft[0]} y=${HOLO.glowLeft[1]} cls="rp-holo__glow" />
      <${Piece} name=${`${set}_chess_bottom_right`} x=${HOLO.glowRight[0]} y=${HOLO.glowRight[1]} cls="rp-holo__glow" />
      <${Piece} name=${`${set}_chess_bottom`} x=${HOLO.padBack[0]} y=${HOLO.padBack[1]} />
      <${Piece} name=${`${set}_chess_bottom`} x=${HOLO.padFront[0]} y=${HOLO.padFront[1]} />
      <${Piece} name=${`${set}_desc_text`} x=${HOLO.text[0]} y=${HOLO.text[1]} cls="rp-holo__text" />
      ${HOLO.crosses.map(([x, y], i) => html`<${Piece} key=${`x${i}`} name=${`${set}_cross`} x=${x} y=${y} />`)}
      <path class="rp-holo__cable" d="M532 -20C528 140 520 210 590 300S690 380 680 432" />
      <path class="rp-holo__pulse" pathLength="1000" d="M532 -20C528 140 520 210 590 300S690 380 680 432" />
      <g class="rp-holo__figs">${pawns(back)}</g>
      <image class="rp-holo__ship" href=${ship.path} x=${HOLO.ship[0]} y=${HOLO.ship[1]} width=${ship.w * HS} height=${ship.h * HS}
        preserveAspectRatio="none" onError=${() => setBad(ship.path)} />
      <g class="rp-holo__thorns">${(THORNS[difficulty] || []).map(([n, x, y], i) => html`<${Piece} key=${n} name=${`${set}_${n}`} x=${x} y=${y} cls="rp-holo__thorn" style=${`--i:${i}`} />`)}</g>
      <g class="rp-holo__figs">${pawns(front)}</g>
      <g class="rp-holo__card"><${Piece} name=${`${set}_id_card`} x=${HOLO.card[0]} y=${HOLO.card[1]} />
        <${Piece} name=${`${set}_link_line_2`} x=${HOLO.card[0] + 150} y=${HOLO.card[1] + 150} /></g>
    </svg>
  </div>`;
}

/** A small standing figure (the switch's 个人 / 联合 marks; the 独立模拟 slab's bracketed doctor). */
const figure = (x) => html`<g transform=${`translate(${x} 0)`}><rect x="-3.2" y="1" width="6.4" height="6" rx="1.4" /><path d="M-4.6 8.4h9.2v8.6h-2v7h-5.2v-7h-2z" /></g>`;

/**
 * The 个人模拟 | 联合模拟 switch above the two entries (2:58–3:00): a dark capsule, the chosen half a light pill with dark
 * text, a figure (one / four) before each name. A radio group: ←/→ move the choice. [ASSUMED: the sizes]
 * @param {{ value: 'solo' | 'coop', onChange: (v: 'solo' | 'coop') => void, labels: { solo: string, coop: string, group: string } }} props
 */
export function RegSimSwitch({ value, onChange, labels }) {
  const opts = [['solo', labels.solo, [0]], ['coop', labels.coop, [-12, -4, 4, 12]]];
  const onKey = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = value === 'solo' ? 'coop' : 'solo';
    onChange(next);
    e.currentTarget.parentElement?.querySelector(`[data-sim="${next}"]`)?.focus();
  };
  return html`<div class="reg-switch" role="radiogroup" aria-label=${labels.group} data-testid="reg-sim-switch" data-value=${value}>
    ${opts.map(([id, name, xs]) => html`<button key=${id} type="button" role="radio" class=${`reg-switch__opt${value === id ? ' is-on' : ''}`} data-sim=${id}
        aria-checked=${value === id ? 'true' : 'false'} tabIndex=${value === id ? 0 : -1} onClick=${() => onChange(id)} onKeyDown=${onKey}>
      <svg class="reg-switch__mark" viewBox="-16 0 32 25" aria-hidden="true" focusable="false">${xs.map(figure)}</svg>
      <span>${name}</span>
    </button>`)}
  </div>`;
}

/** The icons of the four slabs (drawn after the recording [ASSUMED]): 极速 a doctor and a bolt in a ring, 同盟 four
 *  diamonds in a ring, 独立 / 搜寻 a radar target with its arrow (搜寻's with the sweep's rays). */
const SLAB_ICONS = {
  fast: () => html`<circle class="reg-slab__ring" cx="32" cy="32" r="26" /><g class="reg-slab__ink" transform="translate(27 18) scale(1.15)">${figure(0)}</g>
    <path class="reg-slab__ink" d="M36 26h9l-6 9h7L31 50l4-12h-6z" />`,
  ally: () => html`<circle class="reg-slab__ring" cx="32" cy="32" r="26" />
    <g class="reg-slab__ink"><path d="M32 15l7 7-7 7-7-7zM20 27l7 7-7 7-7-7zM44 27l7 7-7 7-7-7zM32 39l7 7-7 7-7-7z" /></g>`,
  solo: () => html`<circle class="reg-slab__line" cx="32" cy="32" r="24" /><circle class="reg-slab__line reg-slab__line--thick" cx="32" cy="32" r="15" />
    <circle class="reg-slab__ink" cx="32" cy="32" r="8" /><path class="reg-slab__ink" d="M10 32l-8-5v10z" /><path class="reg-slab__line" d="M47 32h60" />
    <path class="reg-slab__ink" d="M47 32l9-5v10z" />`,
  search: () => html`<circle class="reg-slab__line" cx="32" cy="32" r="24" /><circle class="reg-slab__line reg-slab__line--thick" cx="32" cy="32" r="15" />
    <circle class="reg-slab__ink" cx="32" cy="32" r="8" /><path class="reg-slab__line" d="M40 32h90M38 38l40 30M36 41l18 40M38 26l70-22M30 42l-6 38M27 41L8 70" />
    <path class="reg-slab__ink" d="M88 32l10-5v10zM60 52l9 1-4 8z" />`,
};

/**
 * One entry slab at the bottom right (2:58–3:00): 极速模拟 / 同盟模拟 dark teal with a ringed icon and white text,
 * 独立模拟 / 搜寻队友 bright teal with a radar and dark text (`primary`); 独立模拟 carries the bracketed doctor and the
 * STRONGHOLD PROTOCOL line at its top. Keeps the `.mode-card` hook (data-mode solo / coop) of the classic entries.
 * @param {{ kind: 'fast' | 'solo' | 'ally' | 'search', name: string, primary?: boolean, mode?: string | null, title?: string, onClick: () => void }} props
 */
export function RegSlab({ kind, name, primary = false, mode = null, title = '', onClick }) {
  return html`<button type="button" class=${`reg-slab reg-slab--${kind}${primary ? ' is-primary' : ''}${mode ? ' mode-card' : ''}`} data-mode=${mode || undefined}
      data-slab=${kind} title=${title || undefined} onClick=${onClick}>
    <span class="reg-slab__deco" aria-hidden="true"></span>
    ${primary ? html`<span class="reg-slab__brand" aria-hidden="true">STRONGHOLD PROTOCOL</span>` : null}
    ${kind === 'solo' ? html`<svg class="reg-slab__doc" viewBox="-14 -2 28 30" aria-hidden="true" focusable="false"><path class="reg-slab__brk" d="M-9 0h-3v26h3M9 0h3v26h-3" />${figure(0)}</svg>` : null}
    <svg class="reg-slab__icon" viewBox=${primary ? '0 0 130 64' : '0 0 64 64'} aria-hidden="true" focusable="false">${SLAB_ICONS[kind]()}</svg>
    <span class="reg-slab__name">${name}</span>
  </button>`;
}
