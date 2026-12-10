// ui/gameLogic/settings.js — settings defaults and sanitising. Re-exported from ../gameLogic.js.

import { VOICE_LANGS, sanitizeVoiceOverrides } from '../../voicePrefs.js';
export { VOICE_LANGS } from '../../voicePrefs.js';

import { BUILTIN_ID } from '../../../../shared/uiTheme.js';
import { clamp, isObj } from './shared.js';
import { DEFAULT_HOTKEYS, sanitizeHotkeys } from './shortcuts.js';


// ---- settings ------------------------------------------------------------------------------------------------------

/**
 * The operator voice dubs (settings 语音语言): 'cn' 中文 (`audio.voice`, the default), 'jp' 日本語 (`audio.voiceJp`),
 * 'en' English (`audio.voiceEn`) and 'kr' 한국어 (`audio.voiceKr`), each falling back to the Chinese line it lacks
 * (public/js/audio.js voiceLine). Not tied to the interface language. `voiceNative` is the 本土语言 switch: an
 * operator who has `audio.voiceNative` speaks that dub unless their own override says otherwise.
 */


/**
 * The steps of 设置 →「文字大小」 (textSize): the interface text root `--t` of css/theme.css — 'sm' is the design's own
 * sizes (`--t: 1rem`), the others lift the phone's 40 px root by a floor and grow the desktop gently. Text only: the
 * layout root `1rem` (and with it the field camera, the detail card's side and the DOM fallback board) never moves.
 */
export const TEXT_SIZES = Object.freeze(['sm', 'md', 'lg', 'xl']);

/** keys: the in-match shortcuts' key map (ui/gameLogic/shortcuts.js; settings → 快捷键). voiceLang: VOICE_LANGS.
 *  voiceNative: the 本土语言 switch (default off). textSize: TEXT_SIZES (css/theme.css `--t`, applied by ui/settings.js
 *  applyTextSize). ammoEnergyCount: 设置「显示弹药与能量数量」 — the rounds left / the magazine under an ammo skill's
 *  bar and a 秘术师's stored attack energies as stored/cap (render/units.js). One switch for the old 「弹药数量」
 *  (`ammoCount`, PR #552) and 「秘术师能量」 (`mysticEnergy`, PR #636); off by default: the official HUD has neither
 *  number. A profile that still has either old key `true` migrates to on; those keys are not written back.
 *  [ASSUMED] a stored boolean `ammoEnergyCount` wins over the old keys, so turning the merged switch off stays off.
 *  bondTimers: selected-unit timed bond readouts (#746), off by default. [ASSUMED] Convenience HUD absent from
 *  the official game; maintainer approved 2026-10-18. Stored with the other preferences in sp.pref.settings.
 *  combatMetrics: 设置「作战统计」 (PR #618), off by default: the official HUD has no such panel.
 *  watchDuringBattle: 设置「作战中查看队友」 (PR #971), off by default: while the own battle still runs, a teammate row
 *  may open that field (or the other boss group) — a second simulation in this page (battle/observe.js observeTarget).
 *  After the own battle, watching needs no switch. A pure client preference (never sent).
 *  prepDeployFold: 设置「部署时收起商店」 — picking up a piece on the own prep board folds the shop and zooms
 *  (GitHub #602, PR #646). Default on (the 0.3.0 behaviour). Off: the pickup changes neither the shop's fold nor the
 *  camera. #692 adds 'partial': keep the shop at 70%, with halfway camera offsets. [ASSUMED] this middle level.
 *  [ASSUMED] the label; only an explicit false turns it off (a missing or junk value stays on).
 *  officialFx: 设置「官方特效」 (0.3.0, render/vfx): 'auto' (完整 on a desktop, 精简 on a touch device — render/vfx/tier.js),
 *  'off', 'lite' (精简), 'full' (完整); only shown when effects were extracted from the local client.
 *  otherSkins: 设置「显示其他玩家的皮肤」 (docs/SKINS.md), ON by default — draw the appearance another player chose instead
 *  of the operator's own model. A pure client preference (never sent): off, only this player's own pieces wear a skin.
 *  uiTheme: 设置「界面主题」 (docs/THEMES.md). Empty is the built-in 卫戍协议终端. A stored id is this browser's
 *  pack only — never sent, and it does not change a match.
 *  shopSkillIcon: 设置 → 外观「卡面技能图标展示」 — the 干员调配 skill badge on an operator card, in the DOM bar and the
 *  canvas shop's overlay alike. Off by default: the official cards have no skill icon (the owner, 2026-11-29). It
 *  replaces `shopMarkSkill` (on by default, so most stored profiles hold `true`): that key is dropped, not migrated.
 *  shopMarkStandIn / shopMarkProgress: 设置 → 外观「卡面标记」 (the canvas shop's DOM overlay): 替补 / 自选, and the
 *  可晋升 + owned-copy pips together. On by default; only an explicit false hides a group. The DOM shop bar keeps its
 *  own marks for these two (2026-11-22).
 *  shopFoldRewardHint: 设置 → 操作「折叠商店时保留奖励按钮」 — the canvas shop keeps its reward pill on the folded
 *  tab while an offer is pending (the DOM bar's reminder pill has no canvas counterpart). Off by default: folding
 *  means "show me the board", so refresh/freeze and the reward pill all fold away unless the player asks otherwise.
 *  classicUi: 设置 → 外观「经典界面」 (§37.398, the owner 2026-11-30): the remake's earlier screens the official-look
 *  restorations replaced — 规程's lobby keeps the 独立模拟 / 同盟模拟 cards at the bottom right, 选择模拟协议 with the
 *  numbered cells and the plate named 干员调配 (screens/lobby.js), and 干员调配 opens on its list by default. Off by
 *  default: the official look. Only an explicit true turns it on.
 */
export const DEFAULT_SETTINGS = Object.freeze({ bgm: 0.6, sfx: 0.8, voice: 0.8, voiceLang: 'cn', voiceNative: false, voiceOverrides: Object.freeze({}), muted: false, damageNumbers: true, officialDamageNumbers: false, ammoEnergyCount: false, fullscreenWakeLock: false, bondTimers: false, combatMetrics: false, watchDuringBattle: false, autoSaveReplay: true, prepDeployFold: true, quality: 'high', officialFx: 'auto', otherSkins: true, textSize: 'sm', uiTheme: '', themeMotion: true, themeOwnUi: true, arknightsCursor: false, keys: DEFAULT_HOTKEYS, shopSkillIcon: false, shopMarkStandIn: true, shopMarkProgress: true, shopFoldRewardHint: false, classicUi: false });
const QUALITIES = ['high', 'medium', 'low'];
/** The values of 设置「官方特效」 (render/vfx/tier.js OFFICIAL_FX). Display order in the dialog is low / medium / high. */
export const OFFICIAL_FX_MODES = Object.freeze(['auto', 'off', 'lite', 'full']);

/**
 * The merged 显示弹药与能量数量 switch. A stored boolean wins. Otherwise on when either retired key was the boolean
 * true (`ammoCount` PR #552, `mysticEnergy` PR #636). Junk and a missing key stay off.
 * [ASSUMED] the new boolean wins, so a leftover old key cannot turn the switch back on.
 * @param {Record<string, any>} r
 */
function ammoEnergyCountOf(r) {
  if (typeof r.ammoEnergyCount === 'boolean') return r.ammoEnergyCount;
  return r.ammoCount === true || r.mysticEnergy === true;
}

/**
 * Sanitize persisted settings. Retired keys `ammoCount` and `mysticEnergy` are read here and never returned.
 * @param {any} raw
 * @returns {{ bgm: number, sfx: number, voice: number, voiceLang: 'cn'|'jp'|'en'|'kr', voiceNative: boolean, voiceOverrides: Record<string, string>, muted: boolean, damageNumbers: boolean, officialDamageNumbers: boolean, ammoEnergyCount: boolean, fullscreenWakeLock: boolean, bondTimers: boolean, combatMetrics: boolean, prepDeployFold: boolean, quality: 'high'|'medium'|'low', officialFx: 'auto'|'off'|'lite'|'full', otherSkins: boolean,
 *   watchDuringBattle: boolean, arknightsCursor: boolean, textSize: 'sm'|'md'|'lg'|'xl', uiTheme: string, themeMotion: boolean, themeOwnUi: boolean, classicUi: boolean, keys: Record<'buy'|'refresh'|'freeze'|'levelUp'|'retreat'|'sell'|'ready', string> }}
 */
const THEME_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** Empty, the built-in id, or a pack id. Anything else is the built-in look. */
function uiThemeOf(raw) {
  if (raw == null || raw === '' || raw === BUILTIN_ID) return '';
  return typeof raw === 'string' && THEME_ID.test(raw) ? raw : '';
}

export function sanitizeSettings(raw) {
  const r = isObj(raw) ? raw : {};
  const vol = (v, d) => (Number.isFinite(v) ? clamp(Math.round(v * 100) / 100, 0, 1) : d);
  return {
    bgm: vol(r.bgm, DEFAULT_SETTINGS.bgm),
    sfx: vol(r.sfx, DEFAULT_SETTINGS.sfx),
    voice: vol(r.voice, DEFAULT_SETTINGS.voice),
    voiceLang: VOICE_LANGS.includes(r.voiceLang) ? r.voiceLang : DEFAULT_SETTINGS.voiceLang,
    voiceNative: r.voiceNative === true,
    voiceOverrides: sanitizeVoiceOverrides(r.voiceOverrides),
    muted: typeof r.muted === 'boolean' ? r.muted : DEFAULT_SETTINGS.muted,
    damageNumbers: typeof r.damageNumbers === 'boolean' ? r.damageNumbers : DEFAULT_SETTINGS.damageNumbers,
    officialDamageNumbers: typeof r.officialDamageNumbers === 'boolean' ? r.officialDamageNumbers : false,
    ammoEnergyCount: ammoEnergyCountOf(r),
    bondTimers: r.bondTimers === true,
    combatMetrics: typeof r.combatMetrics === 'boolean' ? r.combatMetrics : DEFAULT_SETTINGS.combatMetrics,
    watchDuringBattle: r.watchDuringBattle === true,
    autoSaveReplay: r.autoSaveReplay !== false,
    prepDeployFold: r.prepDeployFold === 'partial' ? 'partial' : typeof r.prepDeployFold === 'boolean' ? r.prepDeployFold : true,
    fullscreenWakeLock: typeof r.fullscreenWakeLock === 'boolean' ? r.fullscreenWakeLock : DEFAULT_SETTINGS.fullscreenWakeLock,
    quality: QUALITIES.includes(r.quality) ? r.quality : DEFAULT_SETTINGS.quality,
    officialFx: OFFICIAL_FX_MODES.includes(r.officialFx) ? r.officialFx : DEFAULT_SETTINGS.officialFx,
    otherSkins: r.otherSkins !== false,
    textSize: TEXT_SIZES.includes(r.textSize) ? r.textSize : DEFAULT_SETTINGS.textSize,
    arknightsCursor: r.arknightsCursor === true,
    uiTheme: uiThemeOf(r.uiTheme),
    // 主题动画: the official packs' looping tweens and clips (ui/prefab); off draws them still
    themeMotion: r.themeMotion !== false,
    // 自制界面跟随主题 (§37.455): derived colours and own_* pictures inside a match. Off keeps explicit tokens only.
    themeOwnUi: r.themeOwnUi !== false,
    // 卡面标记 (the canvas shop's DOM overlay): on unless the player switches a group off
    shopSkillIcon: r.shopSkillIcon === true,
    shopMarkStandIn: r.shopMarkStandIn !== false,
    shopMarkProgress: r.shopMarkProgress !== false,
    // 折叠商店时保留奖励按钮: off unless explicitly asked for (folding hides the whole shop by default)
    shopFoldRewardHint: r.shopFoldRewardHint === true,
    // 经典界面: the earlier remake screens only when the player asks for them (the official look is the default)
    classicUi: r.classicUi === true,
    keys: sanitizeHotkeys(r.keys),
  };
}
