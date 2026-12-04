// Our own in-match interface (§37.455): the elements this remake made, which an official theme does not name.
// A pack's theme.json entry for a slot wins. These sprites are the fallback for an official pack that omits the slot.
// [ASSUMED] No official counterpart exists for these elements. The sprite and slice choices below are ours;
// they get tuned from screenshots (round 101: the light btn_cancel / cancel_bg plates hid the corner icons, so those
// buttons take the outline frames; the emote button keeps its own official sprite). A third-party pack gets no row
// here: it sets the slots itself.
//
// File resolution matches ui/regHud.js groupUrl (installed and imported official packs), without its 48px floor. A
// missing file or a placeholder is no picture for that slot. There is no fallback onto another theme.

import { acceptThemeValue } from '../../../shared/plugins/theme.js';
import { officialAssetUrl, officialThemeById, ownUiTint, ownUiTokens } from '../../../shared/uiTheme.js';

export const OWN_UI_SLOTS = Object.freeze([
  'own_dialog', 'own_panel', 'own_team_row', 'own_avatar_frame', 'own_side_button', 'own_menu_button',
]);

/**
 * [ASSUMED] Official sprite + slice for a slot the pack's theme.json does not name.
 * `icon` is `--sp-own-side-icon` (the effect glyph). Absent means the CSS default, 86%.
 * `around` (own_avatar_frame): the official geometry around the portrait in its own units — `unit` the portrait's size, `out`
 * how far the frame reaches past it [top, right, bottom, left]; the slice widths are in the same units (one sprite pixel each).
 * `close` (own_dialog): the centre of a ✕ the sprite draws, in sprite units from its top-right corner — every closable dialog
 * of the match puts its close button there (Modal `.modal__x`, ui-theme.css), so the drawn ✕ closes.
 * @type {Readonly<Record<string, Readonly<Record<string, { sprite: string, slice?: readonly number[], icon?: string, around?: { unit: number, out: readonly number[] }, close?: { right: number, top: number } }>>>>}
 */
export const OWN_UI_SPRITES = Object.freeze({
  ac_s_closur: Object.freeze({
    // its top-right corner draws a ✕ (pixels 457–469 × 7–19 of 479 × 180): the dialog's close button sits on it (§37.457)
    own_dialog: Object.freeze({ sprite: 'sprites/window_main_frame.webp', slice: Object.freeze([38, 62, 16, 124]), close: Object.freeze({ right: 16, top: 13 }) }),
    own_panel: Object.freeze({ sprite: 'sprites/rest_window_back.webp', slice: Object.freeze([12, 8, 4, 8]) }),
    own_team_row: Object.freeze({ sprite: 'sprites/player_bg.webp' }),
    // the official player frame of 可露希尔's 首领伤害 ranking (panel_boss_damage boss_damage_rank_2/3 cross_frame: sliced
    // [26, 0, 15, 0], 80.65 × 83 around a ~70-unit avatar, 3.5 up — its bottom on the avatar's, the title bar half above);
    // the round-101 first choice, avatar_desc, is a corner tick, not a frame (the owner: 「头像框感觉有点丑」)
    own_avatar_frame: Object.freeze({ sprite: 'sprites/img_player_damage_frame02.webp', slice: Object.freeze([26, 0, 15, 0]), around: Object.freeze({ unit: 70, out: Object.freeze([13.4, 5.3, 0, 5.3]) }) }),
    own_side_button: Object.freeze({ sprite: 'sprites/frame_highlv_tv.webp', icon: '58%' }),
    own_menu_button: Object.freeze({ sprite: 'sprites/tip_bg.webp' }),
  }),
  ac_n_iron: Object.freeze({
    own_dialog: Object.freeze({ sprite: 'sprites/frame_outline.webp', slice: Object.freeze([8, 8, 8, 8]) }),
    // the thin outline with a see-through middle: frame2_normal's pale fill hid the pale DP icon and the switch arrows
    own_panel: Object.freeze({ sprite: 'sprites/frame_outline.webp', slice: Object.freeze([8, 8, 8, 8]) }),
    own_team_row: Object.freeze({ sprite: 'sprites/player_bg.webp' }),
    own_avatar_frame: Object.freeze({ sprite: 'sprites/frame1_normal.webp', slice: Object.freeze([8, 8, 8, 8]) }),
    own_side_button: Object.freeze({ sprite: 'sprites/frame2_normal.webp', slice: Object.freeze([6, 6, 6, 6]) }),
    own_menu_button: Object.freeze({ sprite: 'sprites/frame2_normal.webp', slice: Object.freeze([6, 6, 6, 6]) }),
  }),
  ac_n_initial: Object.freeze({
    // its teal outline: bg_all (the round result's glow box) drew its inner glow line across the dialog's content
    own_dialog: Object.freeze({ sprite: 'sprites/check_frame.webp', slice: Object.freeze([8, 8, 8, 8]) }),
    own_panel: Object.freeze({ sprite: 'sprites/frame.webp', slice: Object.freeze([10, 10, 10, 10]) }),
    own_team_row: Object.freeze({ sprite: 'sprites/player_bg.webp' }),
    own_avatar_frame: Object.freeze({ sprite: 'sprites/frame_glow.webp', slice: Object.freeze([12, 12, 12, 12]) }),
    own_side_button: Object.freeze({ sprite: 'sprites/frame_glow.webp', slice: Object.freeze([12, 12, 12, 12]) }),
    own_menu_button: Object.freeze({ sprite: 'sprites/frame_glow.webp', slice: Object.freeze([12, 12, 12, 12]) }),
  }),
});

/** [ASSUMED] iron's bg_close.webp is a 32×25 dump tip, not a plate (ui/regHud.js PLACEHOLDER_SPRITES). */
const PLACEHOLDER_SPRITES = Object.freeze({
  'themes/ac_n_iron': Object.freeze(['sprites/bg_close.webp']),
});

function placeholder(group, name) {
  const list = PLACEHOLDER_SPRITES[group];
  return !!list && list.includes(name);
}

/**
 * The served URL of one sprite in one group (ui/regHud.js groupUrl without its size floor: these frames, pills and
 * plates are small on purpose — frame_highlv_tv is 42×40, tip_bg 48×33). No other theme is tried.
 */
function groupUrl(groups, group, name) {
  if (!group || !name || placeholder(group, name)) return '';
  const entry = groups && groups[group] ? groups[group][name] : null;
  if (!entry) return '';
  return officialAssetUrl(group, entry) || '';
}

/**
 * Official default pictures for slots the pack did not name. Only files this group actually has.
 * @param {Record<string, Record<string, { path?: string, w?: number, h?: number }>> | null | undefined} groups
 * @param {string | null | undefined} themeId
 * @param {ReadonlySet<string>} namedSlots slots the pack's own images already set
 * @returns {Record<string, { url: string, slice: number[] | null, icon: string | null, around: { unit: number, out: number[] } | null }>}
 */
export function resolveOwnUiSprites(groups, themeId, namedSlots) {
  const theme = officialThemeById(themeId);
  const table = theme ? OWN_UI_SPRITES[theme.id] : null;
  /** @type {Record<string, { url: string, slice: number[] | null, icon: string | null, around: { unit: number, out: number[] } | null, close: { right: number, top: number } | null }>} */
  const out = {};
  if (!theme || !table) return out;
  const named = namedSlots || new Set();
  for (const slot of OWN_UI_SLOTS) {
    if (named.has(slot)) continue;
    const row = table[slot];
    if (!row) continue;
    const url = groupUrl(groups, theme.group, row.sprite);
    if (!url) continue;
    out[slot] = {
      url,
      slice: row.slice ? [...row.slice] : null,
      icon: row.icon || null,
      around: row.around ? { unit: row.around.unit, out: [...row.around.out] } : null,
      close: row.close ? { right: row.close.right, top: row.close.top } : null,
    };
  }
  return out;
}

/** The default --mint-400 (theme.css): the lit bond centre's backing colour under the tint filter (bond.css). */
const BASE_LIGHT = '#59f4ca';

export { ownUiTint };

/**
 * The derived-palette rule. Tokens the pack sets explicitly are left out (they already apply on `<html>`).
 * Empty when the pack has no usable skin colours, or every derived token was set explicitly.
 * @param {Record<string, string> | null | undefined} colors
 * @param {Record<string, string> | null | undefined} explicitTokens
 */
export function ownUiCssText(colors, explicitTokens) {
  const derived = ownUiTokens(colors);
  const skip = new Set();
  if (explicitTokens && typeof explicitTokens === 'object') {
    for (const key of Object.keys(explicitTokens)) {
      if (acceptThemeValue(key, explicitTokens[key])) skip.add(key);
    }
  }
  const body = [];
  const tint = ownUiTint(colors);
  // the filter also shifts the lit centre's backing colour, so that colour is the untinted default under it (bond.css)
  if (tint !== 'none') body.push(`--sp-own-tint: ${tint}`, `--sp-own-tint-base: ${BASE_LIGHT}`);
  for (const name of Object.keys(derived)) {
    if (skip.has(name)) continue;
    body.push(`${name}: ${derived[name]}`);
  }
  if (!body.length) return '';
  return `html[data-sp-match] { ${body.join('; ')}; }`;
}
