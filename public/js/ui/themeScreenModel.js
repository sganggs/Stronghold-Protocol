// 「更换主题」 (§37.404): the pure pieces of the theme screen (screens/themeScreen.js) — the themes it lists and their
// order, what 效果预览 can play for a pack and the official scene of each effect, and the 卫戍语音 rows.
//
// Official rows (activity_table autoChessData, CN 79.2.0, the extractor's pin in tools/versions/act3autochess-v3_1.mjs):
//   * skinEffectPreviewDict: the nine effects in their sortId order, each with its title and icon (ui/outer common_<n>,
//     可露希尔's closur_<n>). The scene an effect plays is the theme bundle's effect_preview_config (the extractor keeps
//     it as layout.json `effectPreview`), the same for the three themes: which components show and their values —
//     EFFECT_SCENES copies them (round 12, LP 120 / 117 with −8 / −3, 0 / 3 / 2 of 5 enemies, the leader at 60 %,
//     获得 +99 at round 8, a 3 s countdown that turns at 1 s, streaks 3 and 13, leader damage levels 1–3, the goal
//     plate at 0.8).
//   * skinSoundPreviewDict: 乌萨斯齐心团's 19 voice rows (可露希尔 publishes none; its pack borrows them, layout.json
//     voiceAssumed): one title per trigger, numbered when the title has more than one line — the rule voiceRows applies
//     to every pack, so a custom pack's lines get the same names.
//   * skinDataDict sortId: the list order of the official themes.

import { t, tc, N_ } from '../../../shared/i18n.js';
import { BUILTIN_ID, OFFICIAL_THEMES, VOICE_TRIGGERS } from '../../../shared/uiTheme.js';

/**
 * The effects in the official order (sortId 1–9). `n` is the official effect number (effct_<skin>_<n>), `key` the
 * theme.json banners key of the same moment (docs/THEMES.md «Banners»).
 */
export const PREVIEW_EFFECTS = Object.freeze([
  Object.freeze({ n: 9, key: 'gameStart' }),
  Object.freeze({ n: 4, key: 'rest' }),
  Object.freeze({ n: 5, key: 'perfect' }),
  Object.freeze({ n: 1, key: 'coop' }),
  Object.freeze({ n: 2, key: 'effectChoose' }),
  Object.freeze({ n: 3, key: 'battleEnd' }),
  Object.freeze({ n: 7, key: 'perfectStreak' }),
  Object.freeze({ n: 6, key: 'finalAssault' }),
  Object.freeze({ n: 8, key: 'bossDamage' }),
]);

/** The official title of effect `n` (skinEffectPreviewDict title). @param {number} n */
export function effectTitle(n) {
  switch (n) {
    case 9: return t('模拟开始');
    case 4: return t('休整阶段');
    case 5: return tc('theme-effect', '完美作战');
    case 1: return t('联防阶段');
    case 2: return t('机变阶段');
    case 3: return t('作战结束');
    case 7: return t('完美连胜');
    case 6: return t('最终攻势');
    case 8: return t('领袖伤害');
    default: return '';
  }
}

/** The effect's icon in ui/outer: common_<n>, 可露希尔's own closur_<n> (skinEffectPreviewDict iconId). */
export function effectIcon(themeId, n) {
  return `${themeId === 'ac_s_closur' ? 'closur' : 'common'}_${n}`;
}

/**
 * The scene of each effect (effect_preview_config): the HUD's state and values (`hud`), the banner, the countdown, the
 * avatars' badges. `hud.status` is the top bar's mid screen (rest / battle / coop / boss); `killed` / `total` the
 * enemy counter, `pending` the −N beside the LP, `boss` the leader bar. `streak` / `damage`: per avatar (four), 0 = none,
 * a streak is [level, count].
 */
export const EFFECT_SCENES = Object.freeze({
  9: Object.freeze({ banner: 'gameStart', scale: 0.8 }),
  4: Object.freeze({ banner: 'roundStart', round: 8, gain: 99, hud: Object.freeze({ status: 'rest', round: 8, lp: 120, pending: 0 }) }),
  5: Object.freeze({ banner: 'perfect', hud: Object.freeze({ status: 'battle', round: 12, lp: 120, pending: 0, killed: 0, total: 5 }) }),
  1: Object.freeze({ banner: 'helpBattle', hud: Object.freeze({ status: 'coop', round: 12, lp: 120, pending: 8, killed: 3, total: 5 }) }),
  2: Object.freeze({ banner: 'yourTurn', countdown: Object.freeze({ from: 3, total: 3, warnAt: 1 }) }),
  3: Object.freeze({ banner: 'miss', loss: 3, hud: Object.freeze({ status: 'battle', round: 12, lp: 117, pending: 3, killed: 2, total: 5 }) }),
  7: Object.freeze({ streak: Object.freeze([0, 0, Object.freeze([1, 3]), Object.freeze([2, 13])]) }),
  6: Object.freeze({ hud: Object.freeze({ status: 'boss', round: 15, lp: 120, pending: 0, killed: 1, total: 1, boss: 0.6 }) }),
  8: Object.freeze({ damage: Object.freeze([0, 1, 2, 3]) }),
});

/** The match phase whose top bar mid screen a scene's `hud.status` is (ui/prefab/hud.js hudStatus). */
export const HUD_PHASE = Object.freeze({ rest: 'PREP', battle: 'COMBAT', coop: 'UNITE', boss: 'FINAL_ASSAULT' });

/**
 * 可露希尔's shop trap on the preview board (the TV and the floating card). The official effect preview
 * (ui/outer auto_chess_variant_skin_effect_preview_state) has an Image img_special_desc_trap_temp, inactive in the
 * prefab with no sprite (the page sets both at run time), and the 可露希尔 theme bundle carries
 * arts/effectpreview/special_desc_trap, the board trap (trap_2000_acclsr, a 3D model in the battle token package)
 * drawn as one 148 × 150 picture. The extractor exports it with the theme's other sprites; only 可露希尔's bundle has
 * that folder. Both rects are centre-anchored in panel_left_preview (Unity, y up): the map 973 × 522 at (0, −42), the
 * picture 148 × 150 at (−314.6, 60.5). It is drawn above the map and under the HUD, the avatars and the banners (the
 * picture comes right after img_preview_map; panel_preview_shell_container follows).
 */
export const PREVIEW_TRAP_FILE = 'sprites/special_desc_trap.webp';
const PREVIEW_MAP_RECT = Object.freeze({ x: 0, y: -42, w: 973, h: 522 });
const PREVIEW_TRAP_RECT = Object.freeze({ x: -314.6, y: 60.5, w: 148, h: 150 });

/**
 * A centre-anchored rect beside the map's (the same parent) as fractions of the map, from its top-left corner with
 * y down: `{ x, y, w, h }`, rounded to 4 places.
 * @param {{ x: number, y: number, w: number, h: number }} rect
 * @param {{ x: number, y: number, w: number, h: number }} [map]
 */
export function mapFraction(rect, map = PREVIEW_MAP_RECT) {
  const r = (v) => Math.round(v * 10000) / 10000;
  const left = rect.x - rect.w / 2 - (map.x - map.w / 2);
  const top = map.y + map.h / 2 - (rect.y + rect.h / 2);
  return { x: r(left / map.w), y: r(top / map.h), w: r(rect.w / map.w), h: r(rect.h / map.h) };
}

/** The trap picture's box on the board, fractions of the map (the CSS custom properties --trap-x/y/w/h). */
export const PREVIEW_TRAP_BOX = Object.freeze(mapFraction(PREVIEW_TRAP_RECT));

/** A controller's clip field anywhere under `prefab` (ui/prefab/banners.js scriptAnim): its clip name or null. */
function clipOf(prefab, field) {
  let hit = null;
  (function walk(n) {
    if (hit || !n) return;
    for (const s of n.scripts || []) {
      const a = s?.anims?.[field];
      if (a?.clip) { hit = a.clip; return; }
    }
    for (const c of n.children || []) walk(c);
  })(prefab);
  return hit;
}

/** Whether a status driver entry `name` exists under `prefab`. */
function hasStatus(prefab, name) {
  let hit = false;
  (function walk(n) {
    if (hit || !n) return;
    if (Array.isArray(n.status) && n.status.some((e) => e?.name === name)) { hit = true; return; }
    for (const c of n.children || []) walk(c);
  })(prefab);
  return hit;
}

/** The banner prefab and controller clip field each effect plays. */
const BANNER_CLIP = Object.freeze({
  gameStart: ['banner/game_start', '_showAnim'],
  rest: ['banner/round_start', '_inAnim'],
  perfect: ['banner/round_result', '_allPerfectAnim'],
  coop: ['banner/help_battle', '_showAnim'],
  effectChoose: ['banner/effect_choose_self_select', '_showAnim'],
  battleEnd: ['banner/round_result', '_missAnim'],
});

/**
 * The effects a pack can play: a banner whose prefab and clip it has, the leader bar (group_hud with its hud_boss
 * status and clip) and the avatar badges — from `badgePack`, the pack the match draws them with (the theme's own,
 * else ac_n_initial's: ui/avatarBadges.js avatarBadgePack). Official order.
 * @param {any} pack a prefab pack (ui/prefab/view.js makePack) or null
 * @param {any} [badgePack]
 * @returns {{ n: number, key: string }[]}
 */
export function packEffects(pack, badgePack = null) {
  const prefabs = pack?.doc?.prefabs || null;
  const clips = pack?.doc?.clips || {};
  if (!prefabs) return [];
  const badges = badgePack?.doc?.prefabs || {};
  return PREVIEW_EFFECTS.filter(({ key }) => {
    const need = BANNER_CLIP[key];
    if (need) {
      const clip = prefabs[need[0]] ? clipOf(prefabs[need[0]], need[1]) : null;
      return !!(clip && clips[clip]);
    }
    if (key === 'finalAssault') return !!prefabs.group_hud && hasStatus(prefabs.group_hud, 'hud_boss');
    if (key === 'perfectStreak') return !!badges['playeravatar/panel_win_streak'];
    if (key === 'bossDamage') return !!badges['playeravatar/panel_boss_damage'];
    return false;
  });
}

/**
 * A custom pack's 效果预览: the banner pictures it has (theme.json `banners`, docs/THEMES.md) — what such a pack
 * changes in a match, shown as they are. Official order; a key without a picture is left out.
 * @param {{ banners?: Record<string, { url?: string } | string> } | null} pack the library's runtime pack (uiTheme.js)
 * @returns {{ n: number, key: string, url: string }[]}
 */
export function bannerEffects(pack) {
  const out = [];
  for (const e of PREVIEW_EFFECTS) {
    const b = pack?.banners?.[e.key];
    const url = typeof b === 'string' ? b : b?.url;
    if (typeof url === 'string' && url) out.push({ n: e.n, key: e.key, url });
  }
  return out;
}

/** The 卫戍语音 trigger order (skinSoundPreviewDict sortId; shared/uiTheme.js VOICE_TRIGGERS lists them the same way). */
export const VOICE_ORDER = Object.freeze(Object.keys(VOICE_TRIGGERS));

/** The official title of a trigger's lines (skinSoundPreviewDict title without its number). @param {string} trigger */
export function voiceTitle(trigger) {
  switch (trigger) {
    case 'AUTOCHESS_GAME_START': return t('模拟开始');
    case 'AUTOCHESS_REST_NO_HP_LOSS': return tc('theme-effect', '完美作战');
    case 'AUTOCHESS_REST_HP_LOSS': return t('非完美作战');
    case 'AUTOCHESS_REST_BOSS': return t('领袖回合');
    case 'AUTOCHESS_REST_HIDDEN_BOSS': return t('隐秘回合');
    case 'AUTOCHESS_SAME_OPERATOR': return t('晋升机会');
    case 'AUTOCHESS_BUY_OPERATOR_LOW':
    case 'AUTOCHESS_BUY_OPERATOR_HIGH': return t('调度干员');
    case 'AUTOCHESS_SHOP_UPGRADE': return t('升级中心');
    case 'AUTOCHESS_COUNTDOWN': return t('倒计时');
    case 'AUTOCHESS_MERGE_TRIPLE': return t('晋升成功');
    case 'AUTOCHESS_ALLIANCE_LEVEL': return t('盟约叠加');
    case 'AUTOCHESS_FREEZE': return t('冻结');
    default: return trigger;
  }
}

/**
 * The 卫戍语音 rows of a pack's voice (trigger → line URLs): official trigger order, then any other trigger in the
 * pack's order; a title shared by several lines is numbered from 1 in that order (乌萨斯齐心团: 模拟开始1–3, 调度干员1
 * for the low buy and 调度干员2 for the high one, a single 领袖回合).
 * @param {Record<string, string[]> | null | undefined} voice
 * @returns {{ key: string, trigger: string, title: string, n: number | null, url: string }[]}
 */
export function voiceRows(voice) {
  if (!voice || typeof voice !== 'object') return [];
  const triggers = [...VOICE_ORDER.filter((k) => Object.hasOwn(voice, k)), ...Object.keys(voice).filter((k) => !VOICE_ORDER.includes(k))];
  const rows = [];
  for (const trigger of triggers) {
    const lines = Array.isArray(voice[trigger]) ? voice[trigger] : [];
    for (const url of lines) if (typeof url === 'string' && url) rows.push({ trigger, title: voiceTitle(trigger), url });
  }
  const total = new Map();
  for (const r of rows) total.set(r.title, (total.get(r.title) || 0) + 1);
  const seen = new Map();
  return rows.map((r, i) => {
    const k = (seen.get(r.title) || 0) + 1;
    seen.set(r.title, k);
    return { key: `${i}:${r.url}`, trigger: r.trigger, title: r.title, n: total.get(r.title) > 1 ? k : null, url: r.url };
  });
}

/** A row's shown name: the title, with its number when it has one (模拟开始1). @param {{ title: string, n: number | null }} row */
export function voiceRowName(row) {
  return row.n == null ? row.title : t('{title}{n}', { title: row.title, n: row.n });
}

/** The list order of the official themes (skinDataDict sortId); the built-in look first. */
const SORT = new Map([[BUILTIN_ID, 0], ...OFFICIAL_THEMES.map((row, i) => [row.id, i + 1])]);

/**
 * The themes the screen lists: the built-in 卫戍协议终端 first, then the cards of ui/themeSettings.js ThemeSection
 * (uiTheme.js themeCards: the installed official packs, then this browser's imports) with what the screen shows of
 * each. `art(id)` gives an official theme's pictures ({ thumb, preview, background }, from the local manifest), `pack(id)`
 * the library's runtime pack of an imported one (thumbnailUrl, previewUrl, voice), `time(id)` when it was saved.
 * Names and descriptions of the built-in and official rows are msgids (`i18n: true`).
 * @param {any[]} cards
 * @param {{ art?: (id: string) => { thumb?: string|null, preview?: string|null, background?: string|null } | null,
 *   pack?: (id: string) => any, time?: (id: string) => number }} [o]
 */
export function themeEntries(cards, { art = () => null, pack = () => null, time = () => 0 } = {}) {
  const builtinArt = art('ac_n_initial') || {};
  const out = [{
    id: BUILTIN_ID, name: N_('卫戍协议终端'), description: N_('一切模拟都从此开始。'), i18n: true, official: false, builtin: true,
    imported: false, thumb: builtinArt.thumb || null, preview: builtinArt.preview || null, background: builtinArt.background || null,
    sort: 0, time: 0,
  }];
  for (const card of Array.isArray(cards) ? cards : []) {
    if (!card || typeof card.id !== 'string' || !card.id || card.id === BUILTIN_ID) continue;
    const official = card.official === true;
    const live = pack(card.id) || null;
    const pics = official ? art(card.id) || {} : {};
    out.push({
      id: card.id,
      name: card.name || card.id,
      description: card.description || '',
      i18n: official,
      official,
      builtin: false,
      imported: !official || card.imported === true,
      author: official ? '' : card.author || '',
      version: official ? '' : card.version || '',
      thumb: pics.thumb || card.thumbnailUrl || live?.thumbnailUrl || null,
      preview: pics.preview || live?.previewUrl || null,
      background: pics.background || null,
      sort: SORT.has(card.id) ? SORT.get(card.id) : 10,
      time: official && !card.imported ? 0 : Number(time(card.id)) || 0,
    });
  }
  return out;
}

/**
 * 更新时间: the newest first (`desc`, the default: a pack imported here is newer than the built-in and official
 * themes, which keep their official order), or the exact reverse (`asc`). [ASSUMED] the official header's two arrows
 * toggle the direction; the three official themes share one release time.
 * @param {ReturnType<typeof themeEntries>} list @param {'desc'|'asc'} [dir]
 */
export function sortThemes(list, dir = 'desc') {
  const desc = [...list].sort((a, b) => (b.time - a.time) || (a.sort - b.sort));
  return dir === 'asc' ? desc.reverse() : desc;
}

/** The entry a screen opens on: the theme in use, else the first. @param {any[]} list @param {string} activeId */
export function openingEntry(list, activeId) {
  const id = activeId || BUILTIN_ID;
  return list.find((e) => e.id === id) || list[0] || null;
}
