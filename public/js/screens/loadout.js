// 干员调配 (Operator loadout, DESIGN §16): choose the equipped skill of every chess and the module of its elite before a
// match (official rule: "开始游戏前无法调整干员的等级，但可调整其所携带的技能和模组"). A full-screen overlay opened
// from the lobby, the room and the briefing (INFO_CHECK) — `openLoadout(from)` / <LoadoutButton/>; <LoadoutHost/> is
// mounted once by main.js. Styles: css/screens/loadout.css (official preset sprites from the local-client art when
// present: operator_preset, image_skill_select_outline, skill_select_deco, icon_equip_non; the module type icons of
// groups.module — lettered tiles without them).
//
// Left: the 112 visible chess as one list (tier / class / bond filters, search, 仅看已调整) — a row per operator, its columns
// aligned (0.2.2; the quick choices of PR #301 by @farridge, laid out as one list instead of three columns of cards — the
// owner's decision of 2026-10-08): portrait, name and bonds, the skills and the elite's modules to tap (不装备 first), the
// 潜能 and 练度 selects (screens/cultivation.js) — a click anywhere else in the row picks the operator too (the controls act
// on their own). Right: the selected chess — its 潜能 / 练度,
// its 特质 (the in-match card's block, PR #301), skills (icon, name, 默认,
// SP recovery, 初始 / 消耗 SP, duration, description at 普通 Lv.4 or 精锐 Lv.7), 局内数值 (the stats, 攻击范围, 特性 and
// 天赋 the chosen variant — 精锐 first, 普通 on the toggle — fights with under the chosen skill and module: the detail
// card's own block and pure functions, GitHub issue #64) and the elite's modules (不装备 / X / Y … with the stat bonus,
// the trait upgrade and the talent changes), 恢复默认; 全部恢复默认 in the top bar. The detail's 普通 / 精锐 skill toggle is one
// preview for the skills, the 特质 and the rows' skill details (display only: never stored).
// The loadout lives in ui/loadoutSync.js (localStorage + room.loadout); the model is ui/loadoutModel.js.
// The second tab, 干员持有 (0.2.0 补位, screens/ownership.js): which NORMAL chess the player owns — a chess marked 未持有 is
// deployed as its official stand-in (room.ownership; ui/ownershipModel.js) — with its own 导出 / 导入 / 全部持有.
// The third tab, 自选编队 (0.2.0 DIY, screens/diy.js): the operators of the four DIY slots (room.diy; ui/diyModel.js) —
// with its own 导出 / 导入 / 全部清空.
// Keyboard: Esc closes, ←/→ move through the (filtered) roster when focus is not in the search field (干员调配 tab).
// 卡片视图 (PR #643 split item 5 / PR #811; the DEFAULT since the owner's decision of 2026-11-30 — the list stays one tap
// away, 筛选 → 显示方式, and the 经典界面 setting makes the list the default again): the 干员调配 tab laid out after the
// official 物资调配处, restored from the owner's recording of 规程 (2026-11-30): the roster as cards scrolling sideways
// in two rows, grouped 按等阶 (a tall tier tag before each tier) or 按盟约 (the bond's emblem before each bond; an operator
// stands in each of its bonds) by the official toggle at the top right; an index at the right (收起 / ALL / the tiers or
// the bonds) that shows one tier or bond; at the top left 干员持有 and 自选编队 in the official 选配助战 / 自选编队 blocks;
// each card the official way (tier, levels and 潜能 at its left, the portrait with the equipped skill and module, stars,
// name and bonds under it, the skills to tap at its right); the official 确认 at the bottom right while the detail or
// 快速配置 (modules, or 潜能 · 练度 beside every card) is open. The 甄选干员 cards (自选编队) close tiers 5 and 6. A card
// opens the same Detail as the list, in a drawer over the left of the deck; Esc peels back one layer at a time on this
// tab (a popover, 快速配置, the drawer, then the overlay), and leaving the tab closes them. The view, its order and the
// folded index are kept in this browser (loadPref 'loadout.view' / 'loadout.group' / 'loadout.indexFolded').
// Sources: the owner's recording (layout, the card's parts, the toggle, the index, the two blocks, 确认); the local
// client's ui/outer sprites (btn_topmenu_back, toggle_bond / toggle_level, operator_preset, potential_bg, icon_equip_non,
// assist_btn, diy_btn, operator_diy) and the official shopLevelSprite/shop_level_tag_1..6 (data/assets.json)
// as the tier tag, with CSS fallbacks for each. [ASSUMED] (css/screens/loadout.css): sizes and colours eyeballed from
// the recording at 1920 × 1200, the bond marker's panel, the index filtering (not scrolling), what the bookmark marks
// (已调整), the 潜能 number, the ONE combined 甄选干员 card per tier showing filled / total (the official data lists two
// slots in tiers 5 and 6, charChessDiySlotIdList), and the 转场 timings.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon, MicroLabel, Button, TierChip, TextField, Countdown, Spinner, confirmDialog, hasDeadline, Modal, Fragment } from '../ui/components.js';
import { ComboBox } from '../ui/comboBox.js';
import { OperatorImage, Img, UnitThumb, PromotionIcon, RichText } from '../ui/gameComponents.js';
import { profGlyphUrl, subProfIconUrl, bondIconUrl, uiUrl } from '../ui/assetUrls.js';
import { GarrisonBlock, chessStatsBlock } from '../ui/detailPanel.js';
import { data, useData, localAsset, DATA_FILES } from '../data.js';
import { useStore, loadPref, savePref } from '../store.js';
import { PHASE } from '../../../shared/constants.js';
import { ruleOption } from '../../../shared/plugins/rules.js';
import {
  MODULE_NONE, PROF_NAME, rosterOf, filterRoster, recordsOf, chessOptions, effectiveChoice, setChoice, resetChoice,
  changedCount, skillLabel, moduleBadge, quickSkillTags, serializeExport, parseImport, LOADOUT_IMPORT_MAX_BYTES,
  setOps, resetOps,
} from '../ui/loadoutModel.js';
import { loadoutStore, openLoadout, closeLoadout, setEntries, setOpsMap, applyLoadoutEntries, setNotOwned, applyOwnershipImport, setDiyPicks, applyDiyImport, importedEntries, importedNotOwned } from '../ui/loadoutSync.js';
import { OperatorVoice } from '../ui/operatorVoice.js';
// 皮肤 (docs/SKINS.md): a self-contained section — everything it does lives in ui/skinPicker.js, so this screen keeps
// one import and one line in its detail body
import { SkinSection } from '../ui/skinPicker.js';
import { CultivationSelects, CultivationSection, cultivationView, potentialEditable } from './cultivation.js';
import { cultivationCharIds } from '../../../shared/protocol.js';
import { setOwned, notOwnedCount, serializeOwnership, parseOwnershipImport, OWNERSHIP_IMPORT_MAX_BYTES } from '../ui/ownershipModel.js';
import { OwnershipPanel, useOwnershipRoster } from './ownership.js';
import { DiyPanel, diyData } from './diy.js';
// the roster's detail sections and their pieces live in screens/loadoutSections.js (the 自选编队 picker draws the same
// ones); re-exported here, where the tests and the screen have always imported them from
import { ModuleGlyph, ModuleInfo, SkillOption, SkillIcon, SkillSection, ModuleSection, ProfFilter, rowControlHit } from './loadoutSections.js';
export { ModuleGlyph, ModuleInfo, SkillOption };
import { LoadoutStats, statsPreview } from '../ui/loadoutStats.js';
export { LoadoutStats, statsPreview } from '../ui/loadoutStats.js';
import { diyCount, sanitizeDiyPicks, setPick, serializeDiy, parseDiyImport, DIY_IMPORT_MAX_BYTES, diySlotList, slotRecord } from '../ui/diyModel.js';
import { t, tParts, N_ } from '../../../shared/i18n.js';
import { copyText } from '../ui/clipboard.js';
import { toast } from '../ui/toasts.js';
import { settingsStore } from '../ui/settingsStore.js';
import { LobbyPluginTag } from '../ui/pluginTag.js';

export { openLoadout, closeLoadout };

const cx = (...p) => p.flat().filter(Boolean).join(' ');
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];

// ---- export / import (干员调配 presets) -----------------------------------------------------------------------------
//
// The payload is the versioned envelope of ui/loadoutModel.js (exportPayload / parseImport): a downloaded file and a
// pasted string are the SAME object, so 导出 and 导入 both funnel through applyLoadoutEntries
// (sanitise → persist → room.loadout). The dialog is a shared Modal rendered next to the overlay, not inside it.

/** Save `text` as a download. Silent no-op when the browser refuses downloads — 复制 stays available. */
function downloadText(filename, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch { /* ignore */ }
}

/** Read a picked file as text (`File.text()`, with a FileReader fallback for older Safari). */
function readFileText(file) {
  if (typeof file?.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result ?? ''));
    fr.onerror = () => reject(fr.error || new Error('read failed'));
    fr.readAsText(file);
  });
}

/** `stronghold-loadout-20261003-1245.json` (`stronghold-ownership-…` for the 干员持有 list, `stronghold-diy-…` for 自选编队) */
function exportFilename(now = new Date(), what = 'loadout') {
  const p = (n) => String(n).padStart(2, '0');
  return `stronghold-${what}-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}




// ---- roster rows -----------------------------------------------------------------------------------------------------
//
// One list, one row per operator, its columns aligned (the head row names them): the quick choices of PR #301 (by
// @farridge) without its three columns of cards. Every row is the same few columns — tap a skill, a module, a 潜能 / 练度 —
// so the eye runs down a column; the portrait and name open the detail (on a phone it slides over; a quick choice keeps
// the list). Hook-free (the tests draw it).

/** One skill to tap: its icon, the equipped one ringed; the label / tooltip says slot, name, SP and duration (quickSkillTags). */
function QuickSkill({ m, opt, on, elite, onPick }) {
  const rec = elite ? opt.elite || opt.normal : opt.normal || opt.elite;
  const tags = quickSkillTags(rec);
  const label = `${skillLabel(opt.index)} · ${rec?.name || t('未知技能')} · ${tags.sp} · ${t('初始')} ${tags.init ?? '—'} / ${t('消耗')} ${tags.cost ?? '—'} · ${t('持续')} ${tags.duration}`;
  return html`<button type="button" class=${cx('lo-q', 'lo-q--skill', on && 'is-on')} data-skill=${opt.index} aria-pressed=${on ? 'true' : 'false'}
      aria-label=${label} title=${label} onClick=${() => onPick(opt.index)}>
    <${SkillIcon} m=${m} rec=${rec} index=${opt.index} on=${on} size="q" />
  </button>`;
}

/** One module to tap (不装备 first): the type icon with its letter in the corner; the elite's equipped one ringed. */
function QuickModule({ m, opt, on, onPick }) {
  const label = opt.id === MODULE_NONE ? t('不装备模组') : `${opt.rec?.typeName || ''} · ${opt.rec?.name || opt.id}`;
  return html`<button type="button" class=${cx('lo-q', 'lo-q--mod', on && 'is-on')} data-module=${opt.id} aria-pressed=${on ? 'true' : 'false'}
      aria-label=${label} title=${label} onClick=${() => onPick(opt.id)}>
    <${ModuleGlyph} m=${m} rec=${opt.rec} id=${opt.id} size="q" />
    ${opt.id !== MODULE_NONE ? html`<b class="lo-q__type num" aria-hidden="true">${moduleBadge(opt.rec, opt.id)}</b>` : null}
  </button>`;
}

/** The list's column heads (the rows share its grid). */
export function RosterHead() {
  return html`<div class="lo-list__head" aria-hidden="true">
    <span class="lo-list__h lo-list__h--op">${t('干员')}</span>
    <span class="lo-list__h lo-list__h--skills">${t('技能')}</span>
    <span class="lo-list__h lo-list__h--mods" title=${t('模组仅在精锐形态生效')}>${t('模组')}<small>${t('精锐')}</small></span>
    <span class="lo-list__h lo-list__h--cult">${t('潜能')} · ${t('练度')}</span>
  </div>`;
}

/**
 * One operator's row (`.lo-card`, like the cards before it): the portrait / name / bonds of `.lo-card__pick`, three skill
 * slots (an empty one when the chess has two skills), the elite's modules, the 潜能 / 练度 selects. That button and any
 * other click on the row pick the operator (selects it, opens the detail); a control inside the row acts on its own
 * instead (onRowClick). `level` 'elite': the skills' details at 精锐 Lv.7 (the shared preview). A chess marked not owned
 * (干员持有) shows the 「替补」 tag: its stand-in fights with a fixed skill and no 潜能 / 练度, the choices here apply once it
 * is owned again.
 */
export function RosterRow({ m, chess, golden, entries, ops = {}, selected, onPick, onChange, onOps, level = 'normal', notOwned = false }) {
  const choice = effectiveChoice(entries, chess, golden);
  const opt = chessOptions(chess, golden);
  const cv = cultivationView(chess.charId, ops);
  const changed = choice.changed || cv.changed;
  const modules = [...opt.moduleOptions].sort((a, b) => Number(b.id === MODULE_NONE) - Number(a.id === MODULE_NONE));
  const elite = level === 'elite' && !!golden;
  const slots = [0, 1, 2].map((i) => opt.skillOptions[i] || null);
  const standInNote = notOwned ? t('未持有（干员持有）：由替补干员上场，替补干员没有潜能与练度') : null;
  // The row itself picks the operator (as the portrait / name button does). A click on one of the row's own controls
  // keeps that control's action instead: a skill / module button has already selected the row (quickChange) and a phone
  // must stay on the list (PR #301), a 潜能 / 练度 select opens its own list rather than the detail. `rowControlHit`
  // (screens/loadoutSections.js) anchors that guard to the row itself.
  const onRowClick = (e) => { if (!rowControlHit(e)) onPick(chess.chessId); };
  return html`<div role="listitem" data-chess=${chess.chessId} data-variant=${elite ? 'elite' : 'normal'}
      class=${cx('lo-card', `lo-card--t${chess.tier}`, selected && 'is-sel', changed && 'is-changed', notOwned && 'is-standin')}
      onClick=${onRowClick}>
    <button type="button" class="lo-card__pick" aria-pressed=${selected ? 'true' : 'false'} title=${chess.name} onClick=${() => onPick(chess.chessId)}>
      <span class="lo-card__art">
        <${OperatorImage} m=${m} chess=${chess} fallback=${html`<span class="lo-card__glyph">${[...(chess.name || '?')][0]}</span>`} />
        <${TierChip} tier=${chess.tier} size="sm" class="lo-card__tier" />
      </span>
      <span class="lo-card__id">
        <span class="lo-card__name">${chess.name}</span>
        <span class="lo-card__bonds">${(chess.bonds || []).map((b) => html`<${Img} key=${b} src=${bondIconUrl(m, b)} class="lo-card__bond"
          alt=${data.lookup('bonds', b)?.name || b} fallback=${html`<i class="lo-bond__dot" title=${data.lookup('bonds', b)?.name || b}></i>`} />`)}</span>
        ${notOwned ? html`<span class="lo-card__sub" title=${t('未持有（干员持有）：由替补干员上场')}>${t('替补')}</span>` : null}
      </span>
    </button>
    ${changed ? html`<span class="lo-card__flag" aria-label=${t('已调整')}></span>` : null}
    <div class="lo-card__skills lo-quick" role="group" aria-label=${t('选择技能')}>
      ${slots.map((sk, i) => (sk ? html`<${QuickSkill} key=${sk.index} m=${m} opt=${sk} elite=${elite} on=${sk.index === choice.skill}
        onPick=${(skill) => onChange(chess.chessId, { skill })} />` : html`<span key=${`e${i}`} class="lo-q lo-q--empty" aria-hidden="true"></span>`))}
    </div>
    <div class="lo-card__mods lo-quick" role="group" aria-label=${t('选择模组')} title=${t('模组仅在精锐形态生效')}>
      ${golden ? modules.map((mo) => html`<${QuickModule} key=${mo.id} m=${m} opt=${mo} on=${mo.id === choice.module}
        onPick=${(module) => onChange(chess.chessId, { module })} />`) : null}
    </div>
    <${CultivationSelects} charId=${chess.charId} ops=${ops} onSet=${onOps} note=${standInNote} />
  </div>`;
}

// ---- detail --------------------------------------------------------------------------------------------------------------

/** The same attribute records and rich-text renderer as the in-match card, including literal trigger markers. */
export function LoadoutGarrisons({ chess, m }) {
  const records = (chess?.garrisonIds || []).map((id) => data.lookup('garrisons', id)).filter(Boolean);
  return records.length ? html`<section class="lo-garrisons" data-variant=${chess.isGolden ? 'elite' : 'normal'}>
    ${records.map((garrison) => html`<${GarrisonBlock} key=${garrison.garrisonId} garrison=${garrison} m=${m} />`)}
  </section>` : null;
}


/** The name of a chess's 补位 stand-in (data/backups.json), or null. */
const standInName = (chess) => data.get('backups')?.units?.[chess?.backup?.charId]?.name ?? null;


function Detail({ m, chess, golden, entries, ops = {}, onChange, onOps, onReset, locked, level = 'normal', onLevel, notOwned = false }) {
  const [statLevel, setStatLevel] = useState('elite'); // 局内数值: the 精锐 shows the chosen module's effect
  const setLevel = onLevel;
  const bodyRef = useRef(null);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [chess?.chessId]);
  if (!chess) return html`<aside class="lo-detail lo-detail--empty"><p class="t-dim">${t('没有符合条件的干员')}</p></aside>`;
  const opt = chessOptions(chess, golden);
  const choice = effectiveChoice(entries, chess, golden);
  const cv = cultivationView(chess.charId, ops);
  const changed = choice.changed || cv.changed;
  return html`<aside class="lo-detail" aria-label=${t('{name} 调配', { name: chess.name })}>
    <div class="lo-dhead">
      <div class=${cx('lo-dhead__art', `lo-dhead__art--t${chess.tier}`)}>
        <${OperatorImage} m=${m} chess=${golden || chess} portrait fallback=${html`<${UnitThumb} kind="chess" id=${chess.chessId} size="lg" />`} />
      </div>
      <div class="lo-dhead__info">
        <div class="lo-dhead__chips"><${TierChip} tier=${chess.tier} size="md" />
          ${changed ? html`<span class="lo-badge lo-badge--changed">${t('已调整')}</span>` : html`<span class="lo-badge lo-badge--plain">${t('默认配置')}</span>`}</div>
        <h2 class="lo-dhead__name">${chess.name}</h2>
        <span class="lo-dhead__en">${chess.appellation || ''}</span>
        <span class="lo-dhead__class">
          <${Img} src=${profGlyphUrl(m, chess.profession)} class="lo-dhead__prof lo-profglyph" />${t(PROF_NAME[chess.profession] || '')}
          <i class="lo-sep"></i><${Img} src=${subProfIconUrl(m, chess)} class="lo-dhead__prof" />${chess.subProfessionName || ''}
        </span>
        <span class="lo-dhead__bonds">${(chess.bonds || []).map((b) => html`<span key=${b} class="lo-bond">
          <${Img} src=${bondIconUrl(m, b)} class="lo-bond__icon" fallback=${html`<i class="lo-bond__dot"></i>`} />${data.lookup('bonds', b)?.name || b}</span>`)}</span>
      </div>
      <${Button} variant="ghost" size="sm" icon="refresh" class="lo-dhead__reset" disabled=${!changed} onClick=${onReset}>${t('恢复默认')}<//>
    </div>
    <div class="lo-detail__body" ref=${bodyRef}>
      <${OperatorVoice} charId=${chess.assets?.voice || chess.charId} />
      ${/* 外观 (docs/SKINS.md) sits directly under the operator's name, before 潜能与练度 and above the 技能 /
           局内数值 / 模组 sections: a skill and a module usually keep their default and the two selects are a one-off,
           while the appearance is what a player opens the panel to change. The section itself lives in ui/skinPicker.js
           (one line here, so upstream rewriting this panel costs one line rather than a conflict). Whether it exists
           is a GLOBAL question — any operator of the manifest wearing something — so an install without a cosmetic
           layer keeps the panel's shape, while a loaded plugin gives every operator the section (one 默认 tile when
           it has no skin). */ null}
      <${SkinSection} charId=${chess.charId} />
      <${CultivationSection} charId=${chess.charId} ops=${ops} onSet=${onOps} standIn=${notOwned} />
      <${LoadoutGarrisons} chess=${level === 'elite' && golden ? golden : chess} m=${m} />
      <${SkillSection} m=${m} chess=${chess} golden=${golden} skillOptions=${opt.skillOptions} skill=${choice.skill} level=${level}
        onLevel=${setLevel} onPick=${(i) => onChange({ skill: i })} />
      <${LoadoutStats} base=${chess} golden=${golden} entries=${entries} ops=${ops} level=${statLevel} onLevel=${setStatLevel} />
      <${ModuleSection} m=${m} golden=${golden} moduleOptions=${opt.moduleOptions} module=${choice.module}
        onPick=${(id) => onChange({ module: id })} potential=${cv.potentialOn ? cv.potential : null} />
      ${notOwned ? html`<p class="lo-locknote lo-locknote--standin" data-testid="loadout-standin-note"><${Icon} name="info" />${standInName(chess) ? t('干员持有中标记为未持有：此棋子由替补干员 {name} 上场，技能与模组固定（补位干员技能不可更改）；这里的调配在改回「持有」后生效', { name: standInName(chess) })
        : t('干员持有中标记为未持有：此棋子由替补干员上场，技能与模组固定（补位干员技能不可更改）；这里的调配在改回「持有」后生效')}</p>` : null}
      ${locked ? html`<p class="lo-locknote"><${Icon} name="info" />${t('本局的调配已锁定，修改将在下一局生效')}</p>` : null}
    </div>
  </aside>`;
}

/**
 * The card view's detail, laid out after the official 物资调配处 panel (the owner's recording of 规程, 2026-11-30): the
 * white sheet — the official dark plate to fold it, the name under its English appellation, the tier, the class and
 * branch icons, 初始 / 精锐 (ONE toggle for the stats, the skills' numbers and the 特性 / 天赋 shown: the list's skill
 * preview level), 攻击范围 and the stats; then the 卫戍协议 / 技能 / 分支+ tabs — 卫戍协议: the operator's 卫戍协议 trait,
 * its 特性 / 天赋 and its bonds (emblem, name, effect) as on the official tab, then the remake's own sections (潜能与练度,
 * the voice, 外观); 技能: the official 「技能在战斗遇敌时自动触发」 and the skills to choose; 分支+: 「模组在局内晋级为精锐后
 * 生效」 and the modules. The same sections and handlers as the list's Detail, which the list keeps. [ASSUMED]: the default
 * tab (技能, where a choice is made), where the remake's own sections go, 恢复默认 at the top right (the official panel has
 * none).
 */
export function DeckDetail({ m, chess, golden, entries, ops = {}, onChange, onOps, onReset, level = 'normal', onLevel, notOwned = false, onClose }) {
  const [tab, setTab] = useState('skill');
  const bodyRef = useRef(null);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [chess?.chessId, tab]);
  if (!chess) return null;
  const opt = chessOptions(chess, golden);
  const choice = effectiveChoice(entries, chess, golden);
  const cv = cultivationView(chess.charId, ops);
  const changed = choice.changed || cv.changed;
  const elite = level === 'elite' && !!golden;
  const pv = statsPreview(chess, golden, entries, elite ? 'elite' : 'normal', (id) => data.lookup('chess', id), ops);
  const bonds = (chess.bonds || []).map((b) => data.lookup('bonds', b)).filter(Boolean);
  const form = (k, rec, label) => html`<button type="button" role="tab" aria-selected=${(k === 'elite') === elite ? 'true' : 'false'} data-form=${k}
      class=${cx('lo-ddform__side', (k === 'elite') === elite && 'is-on')} disabled=${k === 'elite' && !golden} onClick=${() => onLevel(k)}>
    <span class="lo-ddform__k">${label}</span>
    <span class="lo-ddform__lv"><${PromotionIcon} m=${m} phase=${rec?.status?.phase} class="lo-ddform__phase" /><small>LV.</small><b class="num">${rec?.status?.level ?? '—'}</b></span>
  </button>`;
  const standIn = standInName(chess);
  return html`<aside class="lo-detail lo-ddetail" aria-label=${t('{name} 调配', { name: chess.name })}>
    <div class="lo-ddhead">
      <div class="lo-ddhead__top">
        <button type="button" class="lo-ddback" data-testid="loadout-drawer-close" onClick=${onClose} aria-label=${t('收起')} title=${t('收起 (Esc)')}>
          <${Img} src=${localAsset('ui/outer', 'btn_topmenu_back')} class="lo-ddback__plate" fallback=${html`<${Icon} name="chevronLeft" />`} /></button>
        <button type="button" class="lo-ddreset" disabled=${!changed} onClick=${onReset} title=${t('恢复默认')}><${Icon} name="refresh" /><span>${t('恢复默认')}</span></button>
      </div>
      <div class="lo-ddhead__id">
        <span class="lo-ddhead__names"><span class="lo-ddhead__en">${chess.appellation || ''}</span><h2 class="lo-ddhead__name">${chess.name}</h2></span>
        <span class="lo-ddhead__tier"><${TierChip} tier=${chess.tier} size="sm" /><span>${t('{tier}阶', { tier: chess.tier })}</span></span>
        <span class="lo-ddhead__cls" title=${`${t(PROF_NAME[chess.profession] || '')} · ${chess.subProfessionName || ''}`}>
          <span class="lo-ddhead__prof"><${Img} src=${profGlyphUrl(m, chess.profession)} class="lo-profglyph" /></span>
          <span class="lo-ddhead__sub"><${Img} src=${subProfIconUrl(m, chess)} /></span>
        </span>
      </div>
      <div class="lo-ddform" role="tablist" aria-label=${t('数值版本')}>${form('normal', chess, t('初始'))}${form('elite', golden, t('精锐'))}</div>
      ${pv ? html`<div class="lo-ddstats">${chessStatsBlock({ rec: pv.record, chess: pv.chess })}</div>` : null}
    </div>
    <div class="lo-ddtabs" role="tablist" aria-label=${t('干员详情')}>
      ${[['garrison', t('卫戍协议')], ['skill', t('技能')], ['module', t('分支')]].map(([k, l]) => html`<button key=${k} type="button" role="tab"
        aria-selected=${tab === k ? 'true' : 'false'} data-tab=${k} class=${cx('lo-ddtab', tab === k && 'is-on')} onClick=${() => setTab(k)}>${l}${k === 'module' ? html`<i class="lo-ddtab__plus" aria-hidden="true">+</i>` : null}</button>`)}
    </div>
    <div class="lo-detail__body lo-ddbody" ref=${bodyRef}>
      ${tab === 'garrison' ? html`
        <${LoadoutGarrisons} chess=${elite ? golden : chess} m=${m} />
        ${pv && (pv.trait || pv.talents.length) ? html`<div class="lo-minfo lo-minfo--kit">
          ${pv.trait ? html`<div class="lo-minfo__row"><span class="lo-minfo__k">${t('特性')}</span><${RichText} class="lo-minfo__v" text=${pv.trait} /></div>` : null}
          ${pv.talents.map((tal, i) => html`<div key=${i} class="lo-minfo__row"><span class="lo-minfo__k">${t('天赋')}</span>
            <span class="lo-minfo__v"><b class="lo-minfo__tname">${tal.name}</b><${RichText} text=${tal.descRaw || tal.desc || ''} /></span></div>`)}
        </div>` : null}
        ${bonds.length ? html`<section class="lo-ddbonds"><h3 class="lo-ddbonds__h">${t('盟约')}</h3>
          ${bonds.map((b) => html`<div key=${b.bondId} class="lo-ddbond">
            <span class="lo-ddbond__id"><span class="lo-ddbond__icon"><${Img} src=${bondIconUrl(m, b.bondId)} fallback=${html`<i class="lo-bond__dot"></i>`} /></span><b>${b.name}</b></span>
            <${RichText} class="lo-ddbond__desc" text=${b.descRaw || b.desc || ''} />
          </div>`)}
        </section>` : null}
        <${CultivationSection} charId=${chess.charId} ops=${ops} onSet=${onOps} standIn=${notOwned} />
        <${OperatorVoice} charId=${chess.assets?.voice || chess.charId} />
        <${SkinSection} charId=${chess.charId} />`
      : tab === 'skill' ? html`<div class="lo-ddpane lo-ddpane--skill">
        <p class="lo-ddnote">${t('技能在战斗遇敌时自动触发')}</p>
        <${SkillSection} m=${m} chess=${chess} golden=${golden} skillOptions=${opt.skillOptions} skill=${choice.skill} level=${elite ? 'elite' : 'normal'}
          onLevel=${onLevel} onPick=${(i) => onChange({ skill: i })} />
      </div>`
      : html`<div class="lo-ddpane lo-ddpane--module">
        <p class="lo-ddnote">${t('模组在局内晋级为精锐后生效')}</p>
        ${golden ? html`<${ModuleSection} m=${m} golden=${golden} moduleOptions=${opt.moduleOptions} module=${choice.module}
          onPick=${(id) => onChange({ module: id })} potential=${cv.potentialOn ? cv.potential : null} />` : html`<p class="lo-ddempty">${t('无精锐')}</p>`}
      </div>`}
      ${notOwned ? html`<p class="lo-locknote lo-locknote--standin" data-testid="loadout-standin-note"><${Icon} name="info" />${standIn ? t('干员持有中标记为未持有：此棋子由替补干员 {name} 上场，技能与模组固定（补位干员技能不可更改）；这里的调配在改回「持有」后生效', { name: standIn })
        : t('干员持有中标记为未持有：此棋子由替补干员上场，技能与模组固定（补位干员技能不可更改）；这里的调配在改回「持有」后生效')}</p>` : null}
    </div>
  </aside>`;
}

// ---- filters -------------------------------------------------------------------------------------------------------------

/** The roster's filters; `onDeck` (the list view): a button at the end that switches to the 卡片视图. */
function Filters({ m, filters, onFilters, bonds, onDeck = null }) {
  const set = (patch) => onFilters({ ...filters, ...patch });
  return html`<div class="lo-filters">
    <div class="lo-frow">
      <div class="lo-chips" role="group" aria-label=${t('阶级')}>
        <button type="button" class=${cx('lo-chip', !filters.tier && 'is-on')} onClick=${() => set({ tier: null })}>${t('全部')}</button>
        ${[1, 2, 3, 4, 5, 6].map((tier) => html`<button key=${tier} type="button" class=${cx('lo-chip', 'lo-chip--tier', `lo-chip--t${tier}`, filters.tier === tier && 'is-on')}
          aria-pressed=${filters.tier === tier ? 'true' : 'false'} title=${t('{tier}阶', { tier })} onClick=${() => set({ tier: filters.tier === tier ? null : tier })}><span class="num">${ROMAN[tier]}</span></button>`)}
      </div>
      <${TextField} size="sm" icon="search" value=${filters.query} placeholder=${t('搜索干员 / 职业 / 盟约')} class="lo-search"
        onInput=${(v) => set({ query: String(v).slice(0, 24) })} />
    </div>
    <div class="lo-frow">
      <${ProfFilter} m=${m} prof=${filters.prof} onProf=${(prof) => set({ prof })} />
      <label class="lo-select">
        <span class="lo-select__k">${t('盟约')}</span>
        <${ComboBox} label=${t('按盟约筛选')} value=${filters.bond || ''}
          options=${[{ value: '', label: t('全部盟约') }, ...bonds.map((b) => ({ value: b.bondId, label: b.name }))]}
          onChange=${(e) => set({ bond: e.currentTarget.value || null })} />
      </label>
      <button type="button" class=${cx('lo-toggle', filters.changedOnly && 'is-on')} aria-pressed=${filters.changedOnly ? 'true' : 'false'}
        onClick=${() => set({ changedOnly: !filters.changedOnly })}><i class="lo-toggle__box"><${Icon} name="check" /></i>${t('仅看已调整')}</button>
      ${onDeck ? html`<button type="button" class="lo-tbtn lo-viewbtn" data-testid="loadout-view-deck" onClick=${onDeck}
        title=${t('切换为卡片视图（物资调配处）')}><${Icon} name="expand" /><span class="lo-tbtn__l">${t('卡片视图')}</span></button>` : null}
    </div>
  </div>`;
}

// ---- 卡片视图 (物资调配处) ------------------------------------------------------------------------------------------------
//
// The default view of the 干员调配 tab (see the header). DeckCard / TierMark / BondMark / DeckIndex / GroupToggle /
// DeckChips / DeckConfirm / DeckHelp are hook-free (the tests draw them).

const VIEW_PREF = 'loadout.view';
const GROUP_PREF = 'loadout.group';
const INDEX_PREF = 'loadout.indexFolded';
/**
 * The view: this browser's own choice ('list' | 'deck', kept by the in-screen switch), else the default of the 经典界面
 * setting — the cards (the official 物资调配处, the owner's decision of 2026-11-30), the list under 经典界面 (changing that
 * setting clears the stored choice, ui/settings.js, so its default applies).
 * @param {boolean} [classic] the 经典界面 setting
 */
export const loadoutViewPref = (classic = settingsStore.get()?.classicUi === true) => {
  const v = loadPref(VIEW_PREF, null);
  return v === 'list' || v === 'deck' ? v : classic ? 'list' : 'deck';
};
/** The deck's order, kept in this browser: 'tier' (按等阶, how the official screen opens) or 'bond' (按盟约). */
export const loadoutGroupPref = () => (loadPref(GROUP_PREF, 'tier') === 'bond' ? 'bond' : 'tier');
const DECK_TIERS = [1, 2, 3, 4, 5, 6];

/** 潜能: the official potential_bg mark at the foot of the rail, with the level while 潜能 is editable [ASSUMED: the number]. */
function PotMark({ cv }) {
  return html`<span class="lo-op__pot" title=${cv.potentialOn ? t('潜能 {n}', { n: cv.potential }) : t('潜能')}>
    <${Img} src=${localAsset('ui/outer', 'potential_bg')} class="lo-op__potimg" fallback=${html`<i class="lo-op__potcss"></i>`} />
    ${cv.potentialOn ? html`<b class="lo-op__potn num">${cv.potential}</b>` : null}
  </span>`;
}

/**
 * One operator card, laid out after the official 物资调配处 (the owner's recording of 规程, 2026-11-30): at the left the
 * tier, the normal / elite levels in their pill and the 潜能 mark; the half-body portrait with its branch icon, the
 * official bookmark (operator_preset) once the operator is 已调整 [ASSUMED: what the bookmark marks] and, at its foot, the
 * equipped skill and module; the rarity stars, the name and the bonds under it; at the right the operator's skills (up
 * to three, the equipped one outlined — a tap equips it, the list's handler) with the official empty slot after the last.
 * A 替补 ribbon when marked not owned. `quick` ('module' | 'cult') adds a column of quick choices beside the card. The
 * portrait is an OperatorImage, so the owner's picture-only outfit shows here as everywhere else (docs/SKINS.md B6).
 */
export function DeckCard({ m, chess, golden, entries, ops = {}, selected = false, quick = null, onPick, onChange, onOps, notOwned = false }) {
  const choice = effectiveChoice(entries, chess, golden);
  const opt = chessOptions(chess, golden);
  const cv = cultivationView(chess.charId, ops);
  const changed = choice.changed || cv.changed;
  const sk = opt.skillOptions.find((s) => s.index === choice.skill) || opt.skillOptions[0] || null;
  const skRec = sk ? (golden ? sk.elite || sk.normal : sk.normal || sk.elite) : null;
  const mod = golden ? opt.moduleOptions.find((x) => x.id === choice.module) || null : null;
  const modules = [...opt.moduleOptions].sort((a, b) => Number(b.id === MODULE_NONE) - Number(a.id === MODULE_NONE));
  const stars = Math.max(1, Math.min(6, (Number(chess.rarity) || 0) + 1));
  const standInNote = notOwned ? t('未持有（干员持有）：由替补干员上场，替补干员没有潜能与练度') : null;
  return html`<div role="listitem" data-chess=${chess.chessId}
      class=${cx('lo-op', `lo-op--t${chess.tier}`, selected && 'is-sel', changed && 'is-changed', notOwned && 'is-standin', quick && 'is-quick')}>
    <div class="lo-op__card" onClick=${(e) => { if (!e.target.closest?.('button, select, input')) onPick(chess.chessId); }}>
      <div class="lo-op__rail">
        <${TierChip} tier=${chess.tier} size="sm" class="lo-op__tier" />
        <span class="lo-op__lv" title=${t('普通 / 精锐等级')}>
          <span class="lo-op__lvrow"><${PromotionIcon} m=${m} phase=${chess.status?.phase} class="lo-op__phase" /><b class="num">${chess.status?.level ?? '—'}</b></span>
          ${golden ? html`<span class="lo-op__lvrow is-elite"><${PromotionIcon} m=${m} phase=${golden.status?.phase} class="lo-op__phase" /><b class="num">${golden.status?.level ?? '—'}</b></span>` : null}
        </span>
        <${PotMark} cv=${cv} />
      </div>
      <button type="button" class="lo-op__pick" aria-pressed=${selected ? 'true' : 'false'} title=${chess.name} onClick=${() => onPick(chess.chessId)}>
        <span class="lo-op__art">
          <${OperatorImage} m=${m} chess=${chess} portrait avatarFallback fallback=${html`<span class="lo-op__glyph">${[...(chess.name || '?')][0]}</span>`} />
        </span>
        <${Img} src=${subProfIconUrl(m, chess)} class="lo-op__sub" />
        ${changed ? html`<span class="lo-op__mark" title=${t('已调整')} aria-label=${t('已调整')}><${Img} src=${localAsset('ui/outer', 'operator_preset')} fallback=${html`<i class="lo-op__markcss"></i>`} /></span>` : null}
        ${notOwned ? html`<span class="lo-op__ribbon" title=${t('未持有（干员持有）：由替补干员上场')}>${t('替补')}</span>` : null}
        <span class="lo-op__kit">
          <span class="lo-op__slot"><${SkillIcon} m=${m} rec=${skRec} index=${choice.skill} size="q" /></span>
          <span class="lo-op__slot">${golden ? html`<${ModuleGlyph} m=${m} rec=${mod?.rec} id=${choice.module} size="q" />` : null}</span>
        </span>
      </button>
      <span class="lo-op__meta"><span class="lo-op__stars" aria-hidden="true">${'★'.repeat(stars)}</span><span class="lo-op__name">${chess.name}</span></span>
      <span class="lo-op__bonds">${(chess.bonds || []).map((b) => html`<span key=${b} class="lo-op__bond" title=${data.lookup('bonds', b)?.name || b}>
        <${Img} src=${bondIconUrl(m, b)} fallback=${html`<i class="lo-bond__dot"></i>`} /></span>`)}</span>
      <span class="lo-op__skills lo-quick" role="group" aria-label=${t('选择技能')}>
        ${[0, 1, 2].map((i) => opt.skillOptions[i] || null).map((s, i) => (s ? html`<${QuickSkill} key=${s.index} m=${m} opt=${s} elite=${!!golden}
          on=${s.index === choice.skill} onPick=${(skill) => onChange(chess.chessId, { skill })} />`
          : html`<span key=${`e${i}`} class="lo-q lo-q--empty" aria-hidden="true"><${Img} src=${localAsset('ui/outer', 'icon_equip_non')} fallback=${html`<i></i>`} /></span>`))}
      </span>
    </div>
    ${quick === 'module' ? html`<div class="lo-op__quick lo-quick" role="group" aria-label=${t('选择模组')} title=${t('模组仅在精锐形态生效')}>
        ${golden ? modules.map((mo) => html`<${QuickModule} key=${mo.id} m=${m} opt=${mo} on=${mo.id === choice.module}
          onPick=${(module) => onChange(chess.chessId, { module })} />`) : html`<span class="lo-op__none">${t('无精锐')}</span>`}
      </div>`
      : quick === 'cult' ? html`<div class="lo-op__quick lo-op__quick--cult"><${CultivationSelects} charId=${chess.charId} ops=${ops} onSet=${onOps} note=${standInNote} /></div>` : null}
  </div>`;
}

/**
 * A tier group's tall marker: the official shopLevelSprite/shop_level_tag_N (it carries 'NO.', the numeral and the
 * event's own vertical line) or, without that art, the CSS marker (NO. and the Roman numeral); the group's count below.
 */
export function TierMark({ m, tier, count }) {
  return html`<div class=${cx('lo-tmark', `tier--${tier}`)} aria-hidden="true">
    <${Img} src=${uiUrl(m, `shopLevelSprite/shop_level_tag_${tier}`)} class="lo-tmark__art"
      fallback=${html`<span class="lo-tmark__css"><span class="lo-tmark__no">NO.</span><b class="lo-tmark__n">${ROMAN[tier]}</b></span>`} />
    <span class="lo-tmark__cnt num">${count}</span>
  </div>`;
}

/**
 * A bond group's tall marker on the 按盟约 deck: the bond's emblem at the top of a dark panel and its name, the count
 * below. The official screen draws the emblem on the tier tag's panel (the owner's recording); this panel is drawn here
 * [ASSUMED: its gradient and sizes].
 */
export function BondMark({ m, bond, count }) {
  return html`<div class="lo-tmark lo-bmark" aria-hidden="true">
    <span class="lo-bmark__panel">
      <${Img} src=${bondIconUrl(m, bond.bondId)} class="lo-bmark__icon" fallback=${html`<i class="lo-bond__dot"></i>`} />
      <span class="lo-bmark__name">${bond.name}</span>
    </span>
    <span class="lo-tmark__cnt num">${count}</span>
  </div>`;
}

/** The 甄选干员 card closing tiers 5 and 6: the 自选编队 slots of that tier, filled / total; opens the 自选编队 tab. */
function DiyDeckCard({ m, tier, slots, picks, onOpen }) {
  const mine = slots.filter((s) => s.tier === tier);
  if (!mine.length) return null;
  const D = diyData();
  const recs = mine.map((s) => (picks?.[s.slotId] ? slotRecord(s.slotId, picks[s.slotId], D) : null)).filter(Boolean);
  return html`<button type="button" class=${cx('lo-op', 'lo-op--diy', `lo-op--t${tier}`)} data-diy-tier=${tier} onClick=${onOpen}
      title=${t('{tier}阶 自选名额：持有的 6★ 干员或原型干员', { tier })}>
    <${Img} src=${localAsset('ui/outer', 'operator_diy')} class="lo-diy__corner" fallback=${html`<i></i>`} />
    <span class="lo-diy__frame">
      ${recs.length ? html`<span class="lo-diy__faces">${recs.map((r, i) => html`<${OperatorImage} key=${i} m=${m} chess=${r} class="lo-diy__face" fallback=${html`<span class="lo-diy__face">${[...(r.name || '?')][0]}</span>`} />`)}</span>`
        : html`<${Icon} name="user" class="lo-diy__glyph" />`}
    </span>
    <span class="lo-diy__label">${t('甄选干员')}</span>
    <span class="lo-diy__n num"><b>${recs.length}</b>/${mine.length}</span>
  </button>`;
}

/**
 * Mouse drag scrolls the sideways deck (a desktop has no swipe): past a few pixels the press becomes a drag and the click
 * that ends it is swallowed, so a card is not picked by letting go. Touch and pen keep the browser's own scrolling.
 */
function useDragScroll() {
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
 * deck whenever its box changes (no redraw); css/screens/loadout.css derives every card measure from it.
 * @param {{ current: HTMLElement | null }} ref
 */
function useCardSize(ref) {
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

/**
 * The deck's groups: by tier (one per tier present; a tier with a 自选 slot even when empty, unless filtering) or by bond
 * (one per bond with a member in `list`, in the bonds' order — core bonds first; an operator stands in the group of each
 * of its bonds, as on the official 按盟约 screen).
 * @param {any[]} list the filtered roster @param {'tier'|'bond'} group @param {any[]} [bonds] the bonds, in order
 * @param {{ tier: number }[]} [diySlots] @param {boolean} [filtered] a filter other than the index's tier is on (no empty 自选
 *   tier then) @param {number|null} [tierOnly] the index's tier: that group alone (its 甄选干员 card stays, §37.401 review)
 * @returns {{ key: string, tier?: number, bond?: any, items: any[] }[]}
 */
export function deckGroups(list, group, bonds = [], diySlots = [], filtered = false, tierOnly = null) {
  if (group === 'bond') {
    return bonds.map((b) => ({ key: `b:${b.bondId}`, bond: b, items: list.filter((c) => (c.bonds || []).includes(b.bondId)) }))
      .filter((g) => g.items.length);
  }
  return (tierOnly ? [tierOnly] : DECK_TIERS).map((tier) => ({ key: `t:${tier}`, tier, items: list.filter((c) => c.tier === tier) }))
    .filter((g) => g.items.length || (!filtered && diySlots.some((s) => s.tier === g.tier)));
}

/**
 * The deck: its groups (a tall marker — the tier tag or the bond's emblem —, then the cards flowing in two rows), the 甄选
 * card closing tiers 5 / 6 (按等阶, not while filtering). A vertical wheel scrolls it sideways.
 */
function DeckView({ m, groups, getChess, st, selId, quick, onPick, onChange, onOps, onDiy, diySlots, diyPicks, deckRef, drawer, filtered }) {
  const dragScroll = useDragScroll();
  useCardSize(deckRef);
  const onWheel = (e) => {
    const el = e.currentTarget;
    if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    if (e.target?.closest?.('select, .lo-op__quick--cult')) return;
    el.scrollLeft += e.deltaY;
    e.preventDefault();
  };
  if (!groups.length) return html`<div class="lo-deck lo-deck--empty" ref=${deckRef}><p class="lo-empty t-dim">${t('没有符合条件的干员')}</p></div>`;
  return html`<div class=${cx('lo-deck', drawer && 'has-drawer', quick && 'is-quick')} ref=${deckRef} onWheel=${onWheel} ...${dragScroll}
      role="list" aria-label=${t('干员列表')} data-testid="loadout-deck">
    ${groups.map((g) => html`<section key=${g.key} class=${cx('lo-tgroup', g.tier && `lo-tgroup--t${g.tier}`, g.bond && 'lo-tgroup--bond')}
        data-tier=${g.tier || null} data-bond=${g.bond?.bondId || null}>
      ${g.bond ? html`<${BondMark} m=${m} bond=${g.bond} count=${g.items.length} />` : html`<${TierMark} m=${m} tier=${g.tier} count=${g.items.length} />`}
      <div class="lo-tgrid">
        ${g.items.map((c) => html`<${DeckCard} key=${c.chessId} m=${m} chess=${c} golden=${c.goldenId ? getChess(c.goldenId) : null}
          entries=${st.entries} ops=${st.ops} selected=${c.chessId === selId} quick=${quick} onPick=${onPick} onChange=${onChange} onOps=${onOps}
          notOwned=${(st.notOwned || []).includes(c.chessId)} />`)}
        ${!filtered && g.tier ? html`<${DiyDeckCard} m=${m} tier=${g.tier} slots=${diySlots} picks=${diyPicks} onOpen=${onDiy} />` : null}
      </div>
    </section>`)}
  </div>`;
}

/**
 * The deck's index at the right, after the official screen's column: 收起 folds it to a tab; ALL clears the filter of the
 * deck's order; an entry shows only its tier (按等阶: the official shop_level_icon) or bond (按盟约: its emblem), again
 * shows all; the open 自选 slots badge tiers 5 / 6. [ASSUMED] that an entry filters rather than scrolls (ALL is the lit
 * entry on the official screen).
 * @param {{ m: any, group: 'tier'|'bond', bonds: any[], counts: Record<string, number>, active: string|null,
 *   onPick: (key: string|null) => void, folded: boolean, onFold: (folded: boolean) => void, diyOpen?: Record<number, number> }} props
 */
export function DeckIndex({ m, group, bonds, counts, active, onPick, folded, onFold, diyOpen = {} }) {
  if (folded) {
    return html`<button type="button" class="lo-idx lo-idx--folded" data-testid="loadout-index-unfold" onClick=${() => onFold(false)}
      title=${t('展开')}><${Icon} name="chevronLeft" /><span>${t('展开')}</span></button>`;
  }
  const items = group === 'bond'
    ? bonds.map((b) => ({ key: `b:${b.bondId}`, label: b.name, tier: 0,
      icon: html`<${Img} src=${bondIconUrl(m, b.bondId)} class="lo-idx__bond" fallback=${html`<i class="lo-bond__dot"></i>`} />` }))
    : DECK_TIERS.map((tier) => ({ key: `t:${tier}`, label: t('{tier}阶', { tier }), tier,
      icon: html`<span class=${cx('lo-idx__roman', `lo-op--t${tier}`)} aria-hidden="true">${ROMAN[tier]}</span>` }));
  return html`<nav class=${cx('lo-idx', `lo-idx--${group}`)} aria-label=${group === 'bond' ? t('按盟约筛选') : t('按阶级筛选')} data-testid="loadout-index">
    <button type="button" class="lo-idx__fold" data-testid="loadout-index-fold" onClick=${() => onFold(true)}>${t('收起')}<${Icon} name="chevronRight" /></button>
    <button type="button" class=${cx('lo-idx__item', 'lo-idx__all', !active && 'is-on')} aria-pressed=${active ? 'false' : 'true'} data-key="all" onClick=${() => onPick(null)}>ALL</button>
    <div class="lo-idx__list">
      ${items.map((it) => html`<button key=${it.key} type="button" class=${cx('lo-idx__item', active === it.key && 'is-on')} data-key=${it.key}
          aria-pressed=${active === it.key ? 'true' : 'false'} disabled=${!counts[it.key] && active !== it.key} onClick=${() => onPick(active === it.key ? null : it.key)}>
        ${it.icon}<span class="lo-idx__label">${it.label}</span>
        ${it.tier && diyOpen[it.tier] ? html`<span class="lo-idx__diy" title=${t('{tier}阶 还有 {n} 个自选名额', { tier: it.tier, n: diyOpen[it.tier] })}><${Icon} name="user" /><b class="num">${diyOpen[it.tier]}</b></span>` : null}
      </button>`)}
    </div>
  </nav>`;
}

/** 按盟约 / 按等阶, the official toggle (its sprites toggle_bond, toggle_level; the lit side a white pill with its name). */
export function GroupToggle({ group, onGroup }) {
  const side = (k, sprite, label, icon) => html`<button type="button" role="tab" aria-selected=${group === k ? 'true' : 'false'} data-group=${k}
      class=${cx('lo-gtog__side', group === k && 'is-on')} aria-label=${label} title=${label} onClick=${() => onGroup(k)}>
    <${Img} src=${localAsset('ui/outer', sprite)} class="lo-gtog__icon" fallback=${html`<${Icon} name=${icon} class="lo-gtog__icon" />`} />
    ${group === k ? html`<span class="lo-gtog__label">${label}</span>` : null}
  </button>`;
  return html`<div class="lo-gtog" role="tablist" aria-label=${t('排列方式')} data-testid="loadout-group">
    ${side('bond', 'toggle_bond', t('按盟约'), 'link')}${side('tier', 'toggle_level', t('按等阶'), 'rook')}
  </div>`;
}

/**
 * The two blocks at the top left, after the official 选配助战 / 自选编队: 干员持有 (teal — the remake's stand-in list takes
 * the place of the official support picks) with the operators owned / all, and 自选编队 (orange, the official diy_btn)
 * with the slots filled / all; each opens its tab.
 */
export function DeckChips({ owned, total, nDiy, nSlots, onOwnership, onDiy }) {
  return html`<div class="lo-chips2">
    <button type="button" class="lo-chip2 lo-chip2--own" data-testid="loadout-ownership" onClick=${onOwnership} title=${t('标记未持有的干员：由官方指定的替补干员上场')}>
      <span class="lo-chip2__txt"><span class="lo-chip2__k">${t('干员持有')}</span><b class="lo-chip2__v num">${owned}/${total}</b></span>
      <span class="lo-chip2__icon"><${Img} src=${localAsset('ui/outer', 'assist_btn')} fallback=${html`<${Icon} name="users" />`} /></span>
    </button>
    <button type="button" class="lo-chip2 lo-chip2--diy" data-testid="loadout-diy" onClick=${onDiy} title=${t('5阶、6阶的自选名额：持有的 6★ 干员或原型干员')}>
      <${Img} src=${localAsset('ui/outer', 'diy_btn')} class="lo-chip2__plate" fallback=${html`<span class="lo-chip2__icon lo-chip2__icon--css"><${Icon} name="user" /></span>`} />
      <span class="lo-chip2__txt"><span class="lo-chip2__k">${t('自选编队')}</span><b class="lo-chip2__v num">${nDiy}/${nSlots}</b></span>
    </button>
  </div>`;
}

/** The official 确认 at the bottom right of the deck: closes the open detail, or 快速配置 (every change is kept as made). */
export function DeckConfirm({ quick, onConfirm }) {
  return html`<button type="button" class="lo-confirm" data-testid=${quick ? 'loadout-quick-done' : 'loadout-confirm'} onClick=${onConfirm}>
    <span class="lo-confirm__box"><${Icon} name="check" /></span><span class="lo-confirm__l">${quick ? t('确认配置') : t('确认')}</span>
  </button>`;
}

/**
 * The ⓘ sheet: how the card view works (msgids, translated where shown). Titled 「卡片视图说明」: these are the remake's
 * own tips, so they do not borrow 调度手册, the name of the official tutorial chapter (玩法说明 → 调度手册, ui/guide.js).
 */
const DECK_HELP = Object.freeze([
  [N_('卡片视图'), N_('干员按阶级或盟约横向排列（右上角切换「按等阶 / 按盟约」），右侧索引只看一个阶级或盟约，ALL 显示全部；点干员卡在左侧打开详情（与列表视图相同）。←/→ 切换干员，Esc 逐层收起。')],
  [N_('技能'), N_('卡片右侧是干员的技能，点一下即装备，带框的是当前技能。')],
  [N_('快速配置'), N_('在每张卡旁直接切换模组，或潜能·练度；改动即时保存，点「确认配置」收起。')],
  [N_('干员持有'), N_('标记未持有的干员，开局时由官方替补干员上场；局外设置，下一局生效。')],
  [N_('甄选干员'), N_('5阶、6阶末尾的卡片即自选编队：持有的 6★ 干员或原型干员，只进入你自己的商店。')],
  [N_('筛选与导入导出'), N_('「筛选」按阶级、职业、盟约、名字查找，或切换回列表视图（设置中的「经典界面」以列表为默认）；「更多」里导出 / 导入调配、全部恢复默认。')],
]);
export function DeckHelp({ onClose }) {
  return html`<${Modal} open=${true} onClose=${onClose} title=${t('卡片视图说明')} micro="CARD VIEW"
      actions=${html`<${Button} variant="primary" onClick=${onClose}>${t('知道了')}<//>`}>
    <dl class="lo-help">${DECK_HELP.map(([k, v]) => html`<${Fragment} key=${k}><dt>${t(k)}</dt><dd>${t(v)}</dd><//>`)}</dl>
  <//>`;
}

// ---- screen -------------------------------------------------------------------------------------------------------------

const SYNC_TEXT = {
  idle: ['', ''], pending: [N_('保存中…'), 'is-busy'], sending: [N_('同步中…'), 'is-busy'], synced: [N_('已同步'), 'is-ok'],
  locked: [N_('本局已锁定 · 下一局生效'), 'is-warn'], error: [N_('同步失败'), 'is-bad'],
};
/** The 干员持有 tab's status line: the setting never applies to a running match. */
const OWN_SYNC_TEXT = { ...SYNC_TEXT, locked: [N_('下一局生效'), 'is-warn'] };
/** The 自选编队 tab's status line (msgids, translated where shown): out of match, like 干员持有. */
const DIY_SYNC_TEXT = { ...OWN_SYNC_TEXT };

/**
 * The game-data files a tab cannot work without — its roster and its import's sanitiser: chess.json, plus backups.json
 * for 自选编队 (its slots and the picks' forms) — that did not load. useData counts a file that never arrived (a 404, a
 * blocked request, bad JSON: status 'missing') as settled like a loaded one, so the tab drew an empty roster and an
 * import sanitised every entry away (GitHub #173). Empty while the files load and once they have.
 * @param {string} tab 'loadout' | 'ownership' | 'diy'
 * @param {(name: string) => string} [status] the data store's status (data.status)
 * @returns {string[]} data file names
 */
export function missingGameData(tab, status = data.status) {
  return (tab === 'diy' ? ['chess', 'backups'] : ['chess']).filter((name) => status(name) === 'missing');
}

/**
 * Why an import of `kind` cannot run now, as its toast — the files still loading, or the game data missing — or null.
 * Either way nothing is applied: sanitised against absent data, the 干员持有 / 自选编队 imports stored an empty list over
 * the saved one (GitHub #173).
 * @param {string} kind the dialog's tab @param {boolean} ready the screen's files are settled
 * @param {(name: string) => string} [status]
 * @returns {{ text: string, tone: 'warn'|'error' } | null}
 */
export function importRefusal(kind, ready, status = data.status) {
  if (!ready) return { text: t('干员数据仍在载入，请稍候再导入'), tone: 'warn' };
  if (missingGameData(kind, status).length) return { text: t('导入失败：游戏数据没有载入，未做任何改动。请刷新页面；仍不行时，请检查广告拦截插件和网络'), tone: 'error' };
  return null;
}

/**
 * A loadout payload that carries `ops` (including empty `ops`) replaces 潜能 / 练度. 自选 operators are in that list
 * and only backups.json names them, so the refusal is the 自选编队 one: chess.json and backups.json both loaded.
 * Null when the payload has no `ops` (an older file leaves the current 练度 alone) or that data is ready (GitHub #538).
 * @param {Record<string, any> | null | undefined} ops
 * @param {boolean} ready
 * @param {(name: string) => string} [status]
 * @returns {{ text: string, tone: 'warn'|'error' } | null}
 */
export function loadoutOpsImportRefusal(ops, ready, status = data.status) {
  if (ops == null) return null;
  return importRefusal('diy', ready, status);
}

/** In place of a tab whose game data did not load (missingGameData): which files, and what to try (GitHub #173). */
export function DataMissing({ files }) {
  const urls = files.map((name) => `/data/${DATA_FILES[name] || `${name}.json`}`);
  return html`<div class="lo-loading lo-missing" role="alert" data-testid="loadout-data-missing">
    <${Icon} name="warn" />
    <b>${t('游戏数据没有载入')}</b>
    <p>${t('{files} 没有下载成功，这一页无法显示；已保存的设置不受影响。请刷新页面；仍不行时，请检查广告拦截插件和网络。', { files: urls })}</p>
  </div>`;
}

/**
 * The copy of an operator's card nearest the deck's visible middle (right of an open drawer): 按盟约 shows an operator in
 * each of its bonds, one data-chess per copy, and scrolling to the first copy jumped the deck to the leftmost bond
 * (§37.401 review). The only copy otherwise.
 * @param {HTMLElement | null} deck @param {string | null} id @param {number} [inset] the drawer's width, when open
 */
function nearestCard(deck, id, inset = 0) {
  if (!deck || !id) return null;
  const copies = [...deck.querySelectorAll('[data-chess]')].filter((el) => el.dataset.chess === id);
  if (copies.length < 2) return copies[0] || null;
  const r = deck.getBoundingClientRect();
  const mid = r.left + inset + (r.width - inset) / 2;
  let best = null, bestD = Infinity;
  for (const el of copies) {
    const b = el.getBoundingClientRect();
    const dist = Math.abs(b.left + b.width / 2 - mid);
    if (dist < bestD) { best = el; bestD = dist; }
  }
  return best;
}

/** The overlay screen. */
function LoadoutScreen({ st }) {
  const ready = useData('chess', 'bonds', 'assets', 'local', 'backups', 'garrisons', 'effects');
  const phase = useStore((s) => s.match?.public?.phase || null);
  const inMatch = useStore((s) => !!s.room?.inMatch);
  // co-op briefing (INFO_CHECK, 25 s): the overlay covers the briefing's own countdown, so it shows the time left — the
  // match locks the loadout when it runs out (review fix: edits were silently only for the next match)
  const infoDeadline = useStore((s) => (s.match?.public?.phase === PHASE.INFO_CHECK ? s.match.public.deadline : 0));
  const m = data.get('assets');
  const getChess = (id) => data.lookup('chess', id);
  const getBond = (id) => data.lookup('bonds', id);
  const roster = useMemo(() => rosterOf(data.list('chess')), [ready, data.locale(), data.contentId()]); // names follow a language switch; the list follows the room's content and a version switch (§35.36, §35.23)
  const bonds = useMemo(() => {
    const used = new Set(roster.flatMap((c) => c.bonds || []));
    return (data.list('bonds') || []).filter((b) => b && used.has(b.bondId))
      // core bonds first, then the official order (identifier, as the S.W.E.E.P. 盟约报告 and the official 按盟约 index:
      // 炎, 萨尔贡, 维多利亚, 谢拉格, 阿戈尔 …)
      .sort((a, b) => (b.isCore ? 1 : 0) - (a.isCore ? 1 : 0) || (a.identifier ?? 99) - (b.identifier ?? 99) || (a.bondOrder ?? 0) - (b.bondOrder ?? 0)
        || String(a.name).localeCompare(String(b.name), 'zh'));
  }, [ready, roster]);
  const list = filterRoster(roster, st.filters, st.entries, getChess, getBond, st.ops, potentialEditable);
  const selId = st.sel && roster.some((c) => c.chessId === st.sel) ? st.sel : list[0]?.chessId || roster[0]?.chessId || null;
  const { base, golden } = selId ? recordsOf(selId, getChess) : { base: null, golden: null };
  const nChanged = changedCount(st.entries, getChess, st.ops, roster, potentialEditable);
  const rules = useStore((s) => s.room?.content?.rules ?? null);
  const seatReady = useStore((s) => !!s.match?.private?.ready);
  // prepLoadout 'prep': the panel stays editable in 休整期 until this seat presses 准备
  const prepOpen = phase === PHASE.PREP && ruleOption(rules, 'prepLoadout') === 'prep' && !seatReady;
  const locked = ((inMatch && phase && phase !== PHASE.INFO_CHECK && phase !== PHASE.LOBBY) && !prepOpen) || st.sync === 'locked';
  const gridRef = useRef(null);
  const fileRef = useRef(null);                            // hidden <input type=file> of the 导入 dialog
  const [narrowDetail, setNarrowDetail] = useState(false); // phones: the detail slides over the roster
  // the detail's 普通 / 精锐 skill toggle: one preview for its skills, its 特质 and the rows' skill details (display only)
  // (the card view opens it on 精锐, as the official panel does [ASSUMED]; the list on 普通 as before)
  const [previewLevel, setPreviewLevel] = useState(() => (loadoutViewPref() === 'deck' ? 'elite' : 'normal'));
  const [io, setIo] = useState(null);                      // 导出 / 导入 dialog: { mode, text } | null
  // 卡片视图: the view, its order (按等阶 / 按盟约), the index folded, 快速配置, the detail drawer, the 筛选 / 更多 popovers, ⓘ
  const [view, setViewState] = useState(() => loadoutViewPref());
  const [group, setGroupState] = useState(loadoutGroupPref);
  const [folded, setFoldedState] = useState(() => loadPref(INDEX_PREF, false) === true);
  const [quick, setQuick] = useState(null);                // null | 'module' | 'cult' (the skills are on every card)
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(null);                  // null | 'filter' | 'more'
  const setView = (v) => { setViewState(v); savePref(VIEW_PREF, v); setDrawer(false); setQuick(null); setMenu(null); };
  // switching the order drops the index entry of the order it leaves (a tier picked on 按等阶 left ALL lit on 按盟约 over
  // one tier's cards — §37.401 review) and starts the new groups at the left
  const setGroup = (g) => {
    setGroupState(g); savePref(GROUP_PREF, g);
    const f = loadoutStore.get().filters || {};
    const leaving = g === 'bond' ? 'tier' : 'bond';
    if (f[leaving]) loadoutStore.set({ filters: { ...f, [leaving]: null } });
    if (deckRef.current) deckRef.current.scrollLeft = 0;
  };
  const setFolded = (f) => { setFoldedState(f); savePref(INDEX_PREF, f); };
  const [help, setHelp] = useState(false);
  const deckRef = useRef(null);
  const ui = useRef({});
  ui.current = { drawer, menu, quick, setDrawer, setMenu, setQuick };
  const diySlots = ready ? diySlotList(diyData()) : [];

  const tab = st.tab === 'ownership' || st.tab === 'diy' ? st.tab : 'loadout';
  // a bond the data on screen does not have (the filter outlived a version switch) is dropped: the deck was empty and the
  // index had no lit entry (§37.401 review)
  useEffect(() => {
    const f = loadoutStore.get().filters;
    if (ready && bonds.length && f?.bond && !bonds.some((b) => b.bondId === f.bond)) loadoutStore.set({ filters: { ...f, bond: null } });
  }, [bonds]);
  // leaving 干员调配 (干员持有, the 甄选干员 card, or openLoadout naming a tab) closes the card view's layers: hidden, they
  // used to swallow the first Esc there and came back stale on return (PR #811 review)
  useEffect(() => { if (tab !== 'loadout') { setDrawer(false); setQuick(null); setMenu(null); } }, [tab]);
  const lost = ready ? missingGameData(tab) : [];
  const ownRoster = useOwnershipRoster(ready);
  const nNotOwned = notOwnedCount(st.notOwned, ownRoster);
  // 自选编队 (0.2.0 DIY): the stored picks, those the server would keep (the kit list of the last welcome)
  const nDiy = diyCount(st.diy);
  const diyLegal = ready ? sanitizeDiyPicks(st.diy, diyData(), st.diyKitted || []) : {};
  const setDiySlot = (slotId, pick) => setDiyPicks(setPick(loadoutStore.get().diy, slotId, pick));
  const clearDiy = async () => {
    if (!nDiy) return;
    const ok = await confirmDialog({ title: t('全部清空'), text: t('清空全部 {n} 个自选名额？', { n: nDiy }), okText: t('全部清空') });
    if (ok) setDiyPicks({});
  };
  const setTab = (t) => loadoutStore.set({ tab: t });
  const toggleOwned = (id, owned) => setNotOwned(setOwned(st.notOwned, id, owned), { base: st.notOwned });
  const ownAll = async () => {
    if (!nNotOwned) return;
    const ok = await confirmDialog({ title: t('全部持有'), text: t('将 {nNotOwned} 名未持有的干员恢复为持有（由本人上场）？', { nNotOwned }), okText: t('全部持有') });
    if (ok) setNotOwned([]);
  };
  // the cards: a card opens the drawer, the open card again closes it
  // (the list's phone 'detail over the list' state stays off here: 筛选 → 列表 would reopen the detail)
  const pick = (id) => {
    if (view === 'deck' && drawer && loadoutStore.get().sel === id) { setDrawer(false); return; }
    loadoutStore.set({ sel: id });
    if (view === 'deck') setDrawer(true); else setNarrowDetail(true);
  };
  // a row's quick choice (PR #301): the same setChoice / setEntries path; the row becomes the selection, a phone stays on the list
  // (the edit is made on the view this render drew, with this render's records: written back through that view's map —
  // a click that lands while another version's data replaces it is re-based, never filed under another operator,
  // DESIGN §35.23)
  const quickChange = (id, patch) => {
    const recs = recordsOf(id, getChess);
    setEntries(setChoice(st.entries, recs.base, recs.golden, patch), { base: st.entries });
    loadoutStore.set({ sel: id });
  };
  const change = (patch) => { if (base) setEntries(setChoice(st.entries, base, golden, patch), { base: st.entries }); };
  // 0.2.2: an operator's 潜能 / 练度 (by charId: its normal, elite and 自选 forms share them)
  const setOpsOf = (charId, patch) => setOpsMap(setOps(loadoutStore.get().ops, charId, patch));
  const resetOne = () => {
    if (!base) return;
    setOpsMap(resetOps(loadoutStore.get().ops, base.charId));
    setEntries(resetChoice(st.entries, base.chessId), { base: st.entries });
  };
  const resetAll = async () => {
    if (!nChanged) return;
    const ok = await confirmDialog({ title: t('全部恢复默认'), text: t('将 {nChanged} 名干员的技能、模组、潜能与练度恢复为默认配置？', { nChanged }), okText: t('恢复默认'), danger: true });
    if (!ok) return;
    // the roster's operators only: a 自选 pick's settings belong to the 自选编队 tab
    const rosterChars = new Set(roster.map((c) => c.charId));
    const keep = {};
    for (const [id, e] of Object.entries(loadoutStore.get().ops || {})) if (!rosterChars.has(id)) keep[id] = e;
    setOpsMap(keep);
    setEntries({});
  };

  // 导出 / 导入 the loadout (or, on the 干员持有 tab, the not-owned list) as the versioned payload (a downloaded file,
  // the clipboard, or the textarea); `io.kind` says which
  const ioText = io?.text ?? '';
  const ioOwn = io?.kind === 'ownership';
  const ioDiy = io?.kind === 'diy';
  const openExport = () => setIo(tab === 'ownership'
    // (by operator, every version's — DESIGN §35.23; a v1 store still migrating exports what it has)
    ? { mode: 'export', kind: 'ownership', text: serializeOwnership(loadoutStore.get().notOwnedChars || []) }
    : tab === 'diy' ? { mode: 'export', kind: 'diy', text: serializeDiy(loadoutStore.get().diy, { version: loadoutStore.get().diyVersion }) }
      : { mode: 'export', kind: 'loadout', text: serializeExport(loadoutStore.get().byChar || {}, { ops: loadoutStore.get().ops }) });
  const openImport = () => setIo({ mode: 'import', kind: tab, text: '' });
  const ioCopy = async () => {
    const ok = await copyText(ioText);
    toast(ok ? t('已复制到剪贴板') : t('复制失败，请在文本框中手动全选复制'), ok ? 'success' : 'warn');
  };
  const ioDownload = () => downloadText(exportFilename(new Date(), ioOwn ? 'ownership' : ioDiy ? 'diy' : 'loadout'), ioText);
  const ioPick = () => fileRef.current?.click();
  const ioFile = async (e) => {
    const f = e.currentTarget.files && e.currentTarget.files[0];
    e.currentTarget.value = ''; // picking the same file twice must fire again
    if (!f) return;
    // refuse a huge pick before reading it into memory (a real payload is a few KB)
    if (ioDiy && f.size > DIY_IMPORT_MAX_BYTES) { toast(t('文件过大，请选择「导出」下载的自选编队文件'), 'error'); return; }
    if (f.size > (ioOwn ? OWNERSHIP_IMPORT_MAX_BYTES : LOADOUT_IMPORT_MAX_BYTES)) { toast(ioOwn ? t('文件过大，请选择「导出」下载的干员持有文件') : t('文件过大，请选择「导出」下载的调配文件'), 'error'); return; }
    try { setIo({ ...io, mode: 'import', text: await readFileText(f) }); } catch { toast(t('读取文件失败'), 'error'); }
  };
  const ioApply = () => {
    // an import before chess.json is loaded, or when it never arrived, would sanitise every entry away — refuse instead
    // of wiping the loadout
    const refused = importRefusal(io.kind, ready);
    if (refused) { toast(refused.text, refused.tone); return; }
    if (ioDiy) {
      const r = parseDiyImport(ioText);
      if (!r.ok) { toast(t('导入失败：{error}', { error: t(r.error, r.params) }), 'error'); return; }
      const { applied, dropped } = applyDiyImport(r.picks, diyData(), loadoutStore.get().diyKitted || []);
      setIo(null);
      toast(applied ? t('已导入 {n} 个自选名额', { n: applied }) + (dropped ? t('（另有 {n} 项不可用，未导入）', { n: dropped }) : '') : t('已导入：全部名额为空'), dropped ? 'warn' : 'success');
      return;
    }
    if (ioOwn) {
      const r = parseOwnershipImport(ioText);
      if (!r.ok) { toast(t('导入失败：{error}', { error: r.error }), 'error'); return; }
      const { applied, dropped } = applyOwnershipImport(importedNotOwned(r), getChess);
      setIo(null);
      toast(applied ? (dropped ? t('已导入：{applied} 名干员未持有（另有 {dropped} 项无效，未导入）', { applied, dropped }) : t('已导入：{applied} 名干员未持有', { applied }))
        : t('已导入：全部持有'), dropped ? 'warn' : 'success');
      return;
    }
    const res = parseImport(ioText);
    if (!res.ok) { toast(t('导入失败：{error}', { error: res.error }), 'error'); return; }
    // ops replaces 潜能 / 练度, including 自选 operators that only backups.json names. Missing data used to drop
    // them and still save, clearing a 练度 the file did not mean to erase (GitHub #538).
    const opsRefused = loadoutOpsImportRefusal(res.ops, ready);
    if (opsRefused) { toast(opsRefused.text, opsRefused.tone); return; }
    // 0.2.2: a payload with `ops` replaces the 潜能 / 练度 too (an older export leaves them alone)
    const opIds = res.ops ? cultivationCharIds(data.get('chess'), data.get('backups')) : null;
    // (v2 by operator, v1 by 第二期下半's chess ids: as entries of the data on screen — DESIGN §35.23)
    const r = applyLoadoutEntries(importedEntries(res), getChess, res.ops ? { ops: res.ops, isOperator: (id) => opIds.has(id) } : {});
    const { applied, dropped } = r;
    const nOps = r.ops ?? 0;
    // nothing survived sanitising (unknown chess, or every choice already the default): keep the current loadout
    if (!applied && !nOps) { toast(t('导入失败：这份数据在当前版本没有可用的调配，未做任何改动'), 'error'); return; }
    setIo(null);
    toast(!applied ? t('已导入 {n} 名干员的潜能与练度', { n: nOps })
      : dropped ? t('已导入 {applied} 名干员（另有 {dropped} 项未导入）', { applied, dropped })
        : t('已导入 {applied} 名干员的调配', { applied }), dropped ? 'warn' : 'success');
  };

  // Esc closes; ←/→ browse the filtered roster (not while typing in the search field)
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.modal')) return; // a confirm dialog handles its own keys
      if (e.key === 'Escape' && document.querySelector('.diy-pick')) return; // the 自选 picker's Esc closes only the picker (diy.js)
      const typing = e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation();
        // the card view peels back one layer at a time on its tab: a popover, 快速配置, the drawer, then the overlay
        // (on 干员持有 / 自选编队 none of them is drawn, so the first Esc closes the overlay, as in the list)
        const u = ui.current;
        const onDeckTab = loadoutStore.get().tab !== 'ownership' && loadoutStore.get().tab !== 'diy';
        if (onDeckTab && u.menu) { u.setMenu(null); return; }
        if (onDeckTab && u.quick) { u.setQuick(null); return; }
        if (onDeckTab && u.drawer) { u.setDrawer(false); return; }
        closeLoadout(); return;
      }
      if (typing) return;
      // (a row's quick choices: ←/→ stay with the focused group, PR #301)
      if (e.target?.closest?.('.lo-quick') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) return;
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && loadoutStore.get().tab !== 'ownership' && loadoutStore.get().tab !== 'diy') {
        const ids = filterRoster(rosterOf(data.list('chess')), loadoutStore.get().filters, loadoutStore.get().entries, getChess, getBond, loadoutStore.get().ops, potentialEditable).map((c) => c.chessId);
        if (!ids.length) return;
        const cur = Math.max(0, ids.indexOf(loadoutStore.get().sel));
        const next = ids[(cur + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
        loadoutStore.set({ sel: next });
        e.preventDefault();
      }
      // swallow single-key game shortcuts (R / F / D / Space …) while the overlay is open
      if (e.key.length === 1 || e.key === ' ') { e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const drawerW = useRef(0);   // the open drawer's width (the deck makes room and scrolls by it)
  // keep the selected card in view (the list scrolls down, the deck sideways)
  useEffect(() => {
    const el = view === 'deck' ? nearestCard(deckRef.current, selId, drawer ? drawerW.current : 0) : gridRef.current?.querySelector(`[data-chess="${selId}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selId]);
  // the drawer: the deck makes room on its left (.has-drawer) and scrolls by the same width, so nothing jumps; the
  // selected card then comes into view beside the drawer (scroll-padding-left)
  const wasDrawer = useRef(false);
  useLayoutEffect(() => {
    const d = deckRef.current;
    const open = view === 'deck' && drawer && !!base;
    if (d && open !== wasDrawer.current) {
      if (open) drawerW.current = d.parentElement?.querySelector('.lo-drawer')?.offsetWidth || 0;
      d.scrollLeft += open ? drawerW.current : -drawerW.current;
    }
    wasDrawer.current = open;
    if (d && open) {
      const el = nearestCard(d, selId, drawerW.current);
      el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      // a group still sliding in (the 转场, also after 按盟约 / 按等阶 or an index entry) moves the card after this: bring it
      // beside the drawer again once it lands, or it ends under the drawer's edge
      const running = el?.closest?.('.lo-tgroup')?.getAnimations?.().filter((a) => a.playState === 'running') || [];
      if (running.length) {
        Promise.all(running.map((a) => a.finished)).then(() => { if (el.isConnected) el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }).catch(() => {});
      }
    }
  }, [drawer, selId, view]);
  // a popover closes on a press outside it
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e) => { if (!e.target?.closest?.('.lo-pop, .lo-popbtn')) setMenu(null); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [menu]);
  const nFilters = ['tier', 'prof', 'bond', 'changedOnly'].filter((k) => !!st.filters?.[k]).length + (String(st.filters?.query || '').trim() ? 1 : 0);
  const diyOpen = Object.fromEntries(DECK_TIERS.map((tier) => [tier, diySlots.filter((s) => s.tier === tier && !diyLegal[s.slotId]).length]));
  // the index filters the dimension of the deck's order (按等阶: the tier, 按盟约: the bond), the other filters stay; its
  // entries count the roster with that one dimension open, so every tier / bond that has operators stays reachable
  const dim = group === 'bond' ? 'bond' : 'tier';
  // the 甄选干员 cards (tiers 5 / 6) give way to any filter but the index's own tier (§37.401 review: picking 5阶 hid them)
  const diyFiltered = nFilters - (st.filters?.tier ? 1 : 0) > 0;
  const idxActive = st.filters?.[dim] ? `${dim === 'bond' ? 'b' : 't'}:${st.filters[dim]}` : null;
  const idxCounts = {};
  if (view === 'deck' && tab === 'loadout') {
    for (const c of filterRoster(roster, { ...st.filters, [dim]: null }, st.entries, getChess, getBond, st.ops, potentialEditable)) {
      idxCounts[`t:${c.tier}`] = (idxCounts[`t:${c.tier}`] || 0) + 1;
      for (const b of c.bonds || []) idxCounts[`b:${b}`] = (idxCounts[`b:${b}`] || 0) + 1;
    }
    if (dim === 'tier' && !diyFiltered) for (const s of diySlots) idxCounts[`t:${s.tier}`] = (idxCounts[`t:${s.tier}`] || 0) + 1;
  }
  const pickIndex = (key) => {
    const v = key == null ? null : dim === 'bond' ? key.slice(2) : Number(key.slice(2));
    loadoutStore.set({ filters: { ...st.filters, [dim]: v } });
    if (deckRef.current) deckRef.current.scrollLeft = 0;
  };
  const groups = view === 'deck' && tab === 'loadout' ? deckGroups(list, group, bonds, diySlots, diyFiltered, group === 'tier' ? st.filters?.tier || null : null) : [];
  const clearFilters = () => loadoutStore.set({ filters: { ...st.filters, tier: null, prof: null, bond: null, query: '', changedOnly: false } });

  const [syncText, syncCls] = tab === 'ownership' ? OWN_SYNC_TEXT[st.ownSync] || OWN_SYNC_TEXT.idle
    : tab === 'diy' ? DIY_SYNC_TEXT[st.diySync] || DIY_SYNC_TEXT.idle : SYNC_TEXT[st.sync] || SYNC_TEXT.idle;
  const fromText = st.from === 'briefing' ? t('确认本局信息阶段结束前可调整本局配置') : t('开始模拟前可调整干员携带的技能与模组，以及潜能与练度；干员的局内等级不可调整');
  // 干员持有 is out of match: a running match keeps the list its seat had at its start
  const ownLocked = inMatch && !!phase && phase !== PHASE.LOBBY;
  const ownText = ownLocked ? t('干员持有是局外设置：本局按开局时的设置进行，修改将在下一局生效')
    : t('局外设置，下一局生效 · 联机时只影响你自己的棋子 · 默认全部持有');
  const diyText = ownLocked ? t('自选编队是局外设置：本局按开局时的设置进行，修改将在下一局生效')
    : t('局外设置，下一局生效 · 联机时只进入你自己的商店');

  const deck = view === 'deck';
  const lockedText = t('本局的调配已锁定（确认本局信息后无法修改），修改将在下一局生效');
  // the card view says a locked loadout once: the chip after 干员持有 / 自选编队 at the top left, which every width and
  // 快速配置 keep on screen — not again in a note, the sync chip or the drawer's detail (§35.18's leftover: three times on
  // a wide screen). Its top bar carries no other note (the official screen has none; ⓘ explains the view).
  const deckNote = quick === 'cult' ? t('潜能与练度按干员保存，普通、精锐形态与自选共用') : quick ? t('快速编辑：展示干员精锐形态的技能与模组，改动即时保存') : null;
  const deckIdx = deck && tab === 'loadout' && ready && !lost.length;
  const loadoutDetail = html`<${Detail} m=${m} chess=${base} golden=${golden} entries=${st.entries} ops=${st.ops} onChange=${change} onOps=${setOpsOf} onReset=${resetOne} locked=${locked && !deck}
    level=${golden ? previewLevel : 'normal'} onLevel=${setPreviewLevel}
    notOwned=${!!base && (st.notOwned || []).includes(base.chessId)} />`;

  return html`<${Fragment}>
  <div class=${cx('lo', deck && 'lo--deck', deckIdx && (folded ? 'has-idx-folded' : 'has-idx'), deck && drawer && base && 'has-drawer')} role="dialog" aria-modal="true" aria-label=${t('干员调配')}>
    <div class="lo__bg" aria-hidden="true"></div>
    <header class=${cx('lo-top', deck && 'lo-top--deck', deck && tab === 'loadout' && 'lo-top--official')}>
      <div class="lo-top__left">
        ${deck && tab !== 'loadout'
          ? html`<${Button} variant="ghost" size="md" icon="chevronLeft" class="lo-back" onClick=${() => setTab('loadout')} title=${t('返回干员调配')}>${t('干员调配')}<//>`
          : deck && tab === 'loadout' ? html`<button type="button" class="lo-back lo-back--plate" data-testid="loadout-back" onClick=${closeLoadout} aria-label=${t('返回')} title=${t('返回 (Esc)')}>
            <${Img} src=${localAsset('ui/outer', 'btn_topmenu_back')} class="lo-back__plate" fallback=${html`<${Icon} name="chevronLeft" />`} /></button>`
          : html`<${Button} variant="ghost" size="md" icon="chevronLeft" class="lo-back" onClick=${closeLoadout} aria-label=${t('返回')} title=${t('返回 (Esc)')}>${t('返回')}<//>`}
        ${deck ? html`<button type="button" class="lo-info" data-testid="loadout-help" onClick=${() => setHelp(true)} aria-label=${t('卡片视图说明')} title=${t('卡片视图说明')}><${Icon} name="info" /></button>` : null}
        ${deck && tab === 'loadout' ? html`<${DeckChips} owned=${ownRoster.length - nNotOwned} total=${ownRoster.length} nDiy=${nDiy} nSlots=${diySlots.length || 4}
          onOwnership=${() => { setMenu(null); setTab('ownership'); }} onDiy=${() => { setMenu(null); setTab('diy'); }} />
          ${locked ? html`<span class="lo-lockchip" role="status" data-testid="loadout-deck-locked" title=${lockedText}><${Icon} name="info" /><span>${t('本局已锁定 · 下一局生效')}</span></span>` : null}` : null}
      </div>
      ${deck ? (tab === 'loadout' ? (deckNote ? html`<div class="lo-top__center">
          <${MicroLabel} tone="mint">QUICK ASSEMBLE<//>
          <p class="lo-top__note" title=${deckNote}>${deckNote}</p>
        </div>` : null)
        : html`<div class="lo-top__center">
          <${MicroLabel} tone="mint">${tab === 'ownership' ? 'OPERATOR ROSTER' : 'SELF-SELECT SQUAD'}<//>
          <h2 class="lo-top__title">${tab === 'ownership' ? t('干员持有') : t('自选编队')}</h2>
        </div>`) : html`<div class="lo-top__center">
        <${MicroLabel} tone="mint">${tab === 'ownership' ? 'OPERATOR ROSTER' : tab === 'diy' ? 'SELF-SELECT SQUAD' : 'OPERATOR LOADOUT'}<//>
        <div class="lo-tabs" role="tablist" aria-label=${t('干员调配 / 干员持有 / 自选编队')}>
          <button type="button" role="tab" aria-selected=${tab === 'loadout' ? 'true' : 'false'} data-tab="loadout" class=${cx('lo-tab', tab === 'loadout' && 'is-on')} onClick=${() => setTab('loadout')}>
            <${Img} src=${localAsset('ui/outer', 'operator_preset')} class="lo-top__icon" fallback=${html`<${Icon} name="edit" class="lo-top__icon" />`} />${t('干员调配')}</button>
          <button type="button" role="tab" aria-selected=${tab === 'ownership' ? 'true' : 'false'} data-tab="ownership" class=${cx('lo-tab', tab === 'ownership' && 'is-on')} onClick=${() => setTab('ownership')}
            title=${t('标记未持有的干员：由官方指定的替补干员上场')}>${t('干员持有')}${nNotOwned ? html`<span class="lo-tab__n num" aria-label=${t('{nNotOwned} 名未持有', { nNotOwned })}>${nNotOwned}</span>` : null}</button>
          <button type="button" role="tab" aria-selected=${tab === 'diy' ? 'true' : 'false'} data-tab="diy" class=${cx('lo-tab', tab === 'diy' && 'is-on')} onClick=${() => setTab('diy')}
            title=${t('5阶、6阶的自选名额：持有的 6★ 干员或原型干员')}>${t('自选编队')}${nDiy ? html`<span class="lo-tab__n num" aria-label=${t('{n} 个自选名额已选择', { n: nDiy })}>${nDiy}</span>` : null}</button>
        </div>
      </div>`}
      ${tab === 'diy' ? html`<div class="lo-top__right">
        ${syncText ? html`<span class=${cx('lo-sync', syncCls)} role="status" data-testid="diy-sync">${t(syncText)}</span>` : null}
        <span class="lo-count">${t('已选')} <b class="num">${nDiy}</b><span class="num t-dim">/${diySlots.length || 4}</span></span>
        <${Button} variant="ghost" size="sm" data-testid="diy-export" disabled=${!nDiy} onClick=${openExport} title=${t('导出自选编队（可复制或下载）')}>${t('导出')}<//>
        <${Button} variant="ghost" size="sm" data-testid="diy-import" disabled=${!ready} onClick=${openImport} title=${t('导入自选编队（粘贴或选择文件）')}>${t('导入')}<//>
        <${Button} variant="secondary" size="sm" icon="refresh" data-testid="diy-reset" disabled=${!nDiy} onClick=${clearDiy}>${t('全部清空')}<//>
      </div>` : tab === 'ownership' ? html`<div class="lo-top__right">
        ${syncText ? html`<span class=${cx('lo-sync', syncCls)} role="status" data-testid="ownership-sync">${t(syncText)}</span>` : null}
        <span class="lo-count">${t('未持有')} <b class="num">${nNotOwned}</b><span class="num t-dim">/${ownRoster.length}</span></span>
        <${Button} variant="ghost" size="sm" data-testid="ownership-export" disabled=${!nNotOwned} onClick=${openExport} title=${t('导出干员持有（可复制或下载）')}>${t('导出')}<//>
        <${Button} variant="ghost" size="sm" data-testid="ownership-import" disabled=${!ready} onClick=${openImport} title=${t('导入干员持有（粘贴或选择文件）')}>${t('导入')}<//>
        <${Button} variant="secondary" size="sm" icon="refresh" data-testid="ownership-reset" disabled=${!nNotOwned} onClick=${ownAll}>${t('全部持有')}<//>
      </div>` : deck ? html`<div class="lo-top__right">
        ${inMatch && hasDeadline(infoDeadline) ? html`<${Countdown} deadline=${infoDeadline} size="sm" gauge=${false} label=${t('调配截止')} class="lo-deadline" />` : null}
        ${quick ? html`<span class="lo-qbar__k">${t('快速编辑')}</span>
          <div class="lo-qseg" role="tablist" aria-label=${t('快速编辑')}>
            ${[['module', t('模组')], ['cult', `${t('潜能')} · ${t('练度')}`]].map(([k, l]) => html`<button key=${k} type="button" role="tab"
              data-quick=${k} aria-selected=${quick === k ? 'true' : 'false'} class=${cx(quick === k && 'is-on')} onClick=${() => setQuick(k)}>${l}</button>`)}
          </div>`
        : html`${syncText && st.sync !== 'locked' ? html`<span class=${cx('lo-sync', syncCls)} role="status">${t(syncText)}</span>` : null}
          <span class="lo-count">${t('已调整')} <b class="num">${nChanged}</b><span class="num t-dim">/${roster.length}</span></span>
          <div class="lo-popwrap">
            <button type="button" class=${cx('lo-tbtn', 'lo-popbtn', (menu === 'filter' || nFilters) && 'is-on')} aria-expanded=${menu === 'filter' ? 'true' : 'false'}
                data-testid="loadout-filter" onClick=${() => setMenu(menu === 'filter' ? null : 'filter')} title=${t('筛选干员 · 切换列表视图')}>
              <${Icon} name="search" /><span class="lo-tbtn__l">${t('筛选')}</span>${nFilters ? html`<b class="lo-tbtn__n num">${nFilters}</b>` : null}</button>
            ${menu === 'filter' ? html`<div class="lo-pop lo-pop--filter">
              <${Filters} m=${m} filters=${st.filters} bonds=${bonds} onFilters=${(filters) => loadoutStore.set({ filters })} />
              <div class="lo-pop__row">
                <span class="lo-pop__k">${t('显示方式')}</span>
                <div class="lo-seg" role="tablist">
                  <button type="button" role="tab" aria-selected="true" class="is-on">${t('卡片')}</button>
                  <button type="button" role="tab" aria-selected="false" data-testid="loadout-view-list" onClick=${() => setView('list')}>${t('列表')}</button>
                </div>
                ${nFilters ? html`<button type="button" class="lo-tbtn" onClick=${clearFilters}>${t('清除筛选')}</button>` : null}
              </div>
            </div>` : null}
          </div>
          <div class="lo-popwrap">
            <button type="button" class=${cx('lo-tbtn', 'lo-popbtn', menu === 'more' && 'is-on')} aria-expanded=${menu === 'more' ? 'true' : 'false'} aria-label=${t('更多')}
              data-testid="loadout-more" title=${t('导出 / 导入 / 全部恢复默认')} onClick=${() => setMenu(menu === 'more' ? null : 'more')}><${Icon} name="dots" /></button>
            ${menu === 'more' ? html`<div class="lo-pop lo-pop--menu" role="menu">
              <button type="button" role="menuitem" data-testid="loadout-export" disabled=${!nChanged && !Object.keys(st.ops || {}).length}
                onClick=${() => { setMenu(null); openExport(); }}><${Icon} name="copy" />${t('导出调配')}</button>
              <button type="button" role="menuitem" data-testid="loadout-import" disabled=${!ready} onClick=${() => { setMenu(null); openImport(); }}><${Icon} name="link" />${t('导入调配')}</button>
              <button type="button" role="menuitem" class="is-danger" disabled=${!nChanged} onClick=${() => { setMenu(null); resetAll(); }}><${Icon} name="refresh" />${t('全部恢复默认')}</button>
            </div>` : null}
          </div>
          <button type="button" class="lo-quickbtn" data-testid="loadout-quick" disabled=${!ready || !!lost.length}
              onClick=${() => { setMenu(null); setQuick('module'); }} title=${t('在每张卡旁直接切换技能、模组、潜能与练度')}>
            <span class="lo-quickbtn__txt"><span>${t('快速配置')}</span><small>QUICK ASSEMBLE</small></span>
            <span class="lo-quickbtn__icon"><${Icon} name="edit" /></span>
          </button>
          <${GroupToggle} group=${group} onGroup=${setGroup} />`}
      </div>` : html`<div class="lo-top__right">
        ${inMatch && hasDeadline(infoDeadline) ? html`<${Countdown} deadline=${infoDeadline} size="sm" gauge=${false} label=${t('调配截止')} class="lo-deadline" />` : null}
        ${syncText ? html`<span class=${cx('lo-sync', syncCls)} role="status">${t(syncText)}</span>` : null}
        <span class="lo-count">${t('已调整')} <b class="num">${nChanged}</b><span class="num t-dim">/${roster.length}</span></span>
        <${Button} variant="ghost" size="sm" data-testid="loadout-export" disabled=${!nChanged && !Object.keys(st.ops || {}).length} onClick=${openExport} title=${t('导出当前调配（可复制或下载）')}>${t('导出')}<//>
        <${Button} variant="ghost" size="sm" data-testid="loadout-import" disabled=${!ready} onClick=${openImport} title=${t('导入调配（粘贴或选择文件）')}>${t('导入')}<//>
        <${Button} variant="secondary" size="sm" icon="refresh" disabled=${!nChanged} onClick=${resetAll}>${t('全部恢复默认')}<//>
      </div>`}
    </header>
    ${tab === 'diy'
      ? html`<p class=${cx('lo-note', ownLocked && 'is-locked')}><${Icon} name="info" />${diyText}</p>`
      : tab === 'ownership'
      ? html`<p class=${cx('lo-note', ownLocked && 'is-locked')}><${Icon} name="info" />${ownText}</p>`
      : deck ? null
      : html`<p class=${cx('lo-note', locked && 'is-locked')}><${Icon} name="info" />${locked ? lockedText : fromText}</p>`}
    ${!ready ? html`<div class="lo-loading"><${Spinner} size="sm" />${t('正在载入干员数据（打开页面后仅载入一次）…')}</div>`
      : lost.length ? html`<${DataMissing} files=${lost} />` : tab === 'diy'
      ? html`<${DiyPanel} m=${m} picks=${st.diy || {}} legal=${diyLegal} kitted=${st.diyKitted} onSet=${setDiySlot} ops=${st.ops} onOps=${setOpsOf}
        pluginControl=${st.from === 'lobby' ? html`<${LobbyPluginTag} testId="diy-plugin-tag" onOpenDiy=${false} />` : null} />`
      : tab === 'ownership'
      ? html`<${OwnershipPanel} m=${m} roster=${ownRoster} notOwned=${st.notOwned} onToggle=${toggleOwned} />`
      : deck ? html`<main class="lo-deckwrap">
        <${DeckView} m=${m} groups=${groups} getChess=${getChess} st=${st} selId=${selId} quick=${quick} onPick=${pick} onChange=${quickChange} onOps=${setOpsOf}
          onDiy=${() => setTab('diy')} diySlots=${diySlots} diyPicks=${diyLegal} deckRef=${deckRef} drawer=${drawer && !!base} filtered=${diyFiltered} />
        ${drawer && base ? html`<div class="lo-drawer" data-testid="loadout-drawer">
          <${DeckDetail} m=${m} chess=${base} golden=${golden} entries=${st.entries} ops=${st.ops} onChange=${change} onOps=${setOpsOf} onReset=${resetOne}
            level=${golden ? previewLevel : 'normal'} onLevel=${setPreviewLevel} notOwned=${(st.notOwned || []).includes(base.chessId)} onClose=${() => setDrawer(false)} />
        </div>` : null}
        ${quick || (drawer && base) ? html`<${DeckConfirm} quick=${!!quick} onConfirm=${() => (quick ? setQuick(null) : setDrawer(false))} />` : null}
      </main>
      <${DeckIndex} m=${m} group=${group} bonds=${bonds} counts=${idxCounts} active=${idxActive} onPick=${pickIndex}
        folded=${folded} onFold=${setFolded} diyOpen=${dim === 'tier' ? diyOpen : {}} />`
      : html`<main class=${cx('lo-body', narrowDetail && 'is-detail')}>
      <section class="lo-roster">
        <${Filters} m=${m} filters=${st.filters} bonds=${bonds} onFilters=${(filters) => loadoutStore.set({ filters })} onDeck=${() => setView('deck')} />
        <div class="lo-list" ref=${gridRef}>
          <${RosterHead} />
          <div class="lo-list__rows" role="list" aria-label=${t('干员列表')}>
            ${list.length ? list.map((c) => html`<${RosterRow} key=${c.chessId} m=${m} chess=${c} golden=${c.goldenId ? getChess(c.goldenId) : null}
              entries=${st.entries} ops=${st.ops} selected=${c.chessId === selId} onPick=${pick} onChange=${quickChange} onOps=${setOpsOf}
              level=${previewLevel} notOwned=${(st.notOwned || []).includes(c.chessId)} />`) : html`<p class="lo-empty t-dim">${t('没有符合条件的干员')}</p>`}
          </div>
        </div>
      </section>
      <div class="lo-detail-wrap">
        <button type="button" class="lo-detail-back tapx" onClick=${() => setNarrowDetail(false)}><${Icon} name="chevronLeft" />${t('干员列表')}</button>
        ${loadoutDetail}
      </div>
    </main>`}
  </div>
  ${help ? html`<${DeckHelp} onClose=${() => setHelp(false)} />` : null}
  ${io ? html`<${Modal} open=${true} onClose=${() => setIo(null)}
      title=${ioDiy ? (io.mode === 'export' ? t('导出自选编队') : t('导入自选编队'))
        : io.mode === 'export' ? (ioOwn ? t('导出干员持有') : t('导出干员调配')) : (ioOwn ? t('导入干员持有') : t('导入干员调配'))}
      micro=${ioOwn ? 'OPERATOR ROSTER' : ioDiy ? 'SELF-SELECT SQUAD' : 'OPERATOR LOADOUT'}
      actions=${io.mode === 'export'
        ? html`<${Button} variant="ghost" onClick=${() => setIo(null)}>${t('关闭')}<//>
            <${Button} variant="secondary" icon="copy" data-testid="loadout-io-copy" onClick=${ioCopy}>${t('复制')}<//>
            <${Button} variant="primary" data-testid="loadout-io-download" onClick=${ioDownload}>${t('下载文件')}<//>`
        : html`<${Button} variant="ghost" onClick=${() => setIo(null)}>${t('取消')}<//>
            <${Button} variant="secondary" data-testid="loadout-io-pick" onClick=${ioPick}>${t('选择文件')}<//>
            <${Button} variant="primary" icon="check" data-testid="loadout-io-apply" disabled=${!ioText.trim() || !ready} onClick=${ioApply}>${t('导入')}<//>`}>
      <p class="lo-io__hint">${ioDiy
        ? (io.mode === 'export'
          ? t('共 {n} 个自选名额已选择。复制或下载这份数据，即可在别的设备或浏览器上导入。', { n: nDiy })
          : t('把导出的自选编队数据粘贴到下方，或点「选择文件」。导入会覆盖当前的自选编队。'))
        : ioOwn
        ? (io.mode === 'export'
          ? html`${tParts('共 {n} 名干员未持有。复制或下载这份数据，即可在别的设备或浏览器上导入。', { n: html`<b class="num">${nNotOwned}</b>`, count: nNotOwned })}`
          : html`${tParts('把导出的干员持有数据粘贴到下方，或点「选择文件」。导入会{overwrite}当前的干员持有设置。', { overwrite: html`<strong>${t('覆盖')}</strong>` })}`)
        : io.mode === 'export'
          ? html`${tParts('共 {n} 名干员已调整。复制或下载这份数据，即可在别的设备或浏览器上导入。', { n: html`<b class="num">${nChanged}</b>`, count: nChanged })}`
          : html`${t('把导出的内容粘贴到下方，或点「选择文件」。')}${nChanged ? html`${tParts('导入会{overwrite}当前的 {nChanged} 名干员调配。', { overwrite: html`<strong>${t('覆盖')}</strong>`, nChanged })}` : null}`}</p>
      <textarea class="lo-io__text" data-testid="loadout-io-text" spellcheck=${false} readOnly=${io.mode === 'export'} value=${ioText}
        placeholder=${io.mode === 'export' ? '' : ioDiy ? t('在此粘贴导出的自选编队内容…') : ioOwn ? t('在此粘贴导出的干员持有内容…') : t('在此粘贴导出的调配内容…')}
        onInput=${(e) => setIo({ ...io, text: e.currentTarget.value })}></textarea>
      <input type="file" accept=".json,application/json,text/plain" class="lo-io__file" ref=${fileRef} onChange=${ioFile} />
    <//>` : null}
<//>`;
}

/**
 * Whether the overlay must close because its context moved on: opened from the briefing and the match left INFO_CHECK
 * (the strategy draft needs the player), or opened from the lobby / room and a match started (its briefing takes over).
 * @param {{ open: boolean, from: string|null }} st @param {string|null} phase @param {boolean} inMatch @param {boolean} wasInMatch
 * @param {boolean} [ready] this seat has pressed 准备 (closes a panel opened from prep)
 */
export function shouldAutoClose(st, phase, inMatch, wasInMatch, ready = false) {
  if (!st || !st.open) return false;
  if (st.from === 'briefing') return !!phase && phase !== PHASE.INFO_CHECK;
  if (st.from === 'prep') return phase !== PHASE.PREP || !!ready;
  return inMatch && !wasInMatch;
}

/** Mounted once (main.js): renders the overlay while open. */
export function LoadoutHost() {
  const st = useStore((s) => s, Object.is, loadoutStore);
  const phase = useStore((s) => s.match?.public?.phase || null);
  const inMatch = useStore((s) => !!s.room?.inMatch);
  const ready = useStore((s) => !!s.match?.private?.ready);
  const wasInMatch = useRef(inMatch);
  useEffect(() => {
    if (shouldAutoClose(st, phase, inMatch, wasInMatch.current, ready)) closeLoadout();
    wasInMatch.current = inMatch;
  }, [phase, inMatch, st.open, ready]);
  useEffect(() => {
    if (st.open) document.documentElement.classList.add('sp-loadout-open');
    else document.documentElement.classList.remove('sp-loadout-open');
  }, [st.open]);
  if (!st.open) return null;
  return html`<${LoadoutScreen} st=${st} />`;
}

/**
 * The entry button's badge: the same number as the screen's 已调整 N (a stored entry of a chess the data no longer offers
 * never applies) once chess.json is loaded; before that the stored entries (the badge alone must not trigger the 1.6 MB
 * download). Review fix: it counted stale entries the screen does not. With `ops` (0.2.2) the operators whose 潜能 / 练度
 * differ count too (before chess.json: the stored entries plus the stored settings, an operator possibly twice).
 * @param {Record<string, any>} entries @param {((id: string) => any) | null} getChess null while chess.json is not loaded
 * @param {Record<string, any>|null} [ops] @param {any[]|null} [roster] rosterOf(…) of the loaded data
 */
export function badgeCount(entries, getChess, ops = null, roster = null) {
  return getChess ? changedCount(entries, getChess, ops, roster, potentialEditable) : Object.keys(entries || {}).length + Object.keys(ops || {}).length;
}

/**
 * Entry button (lobby / room / briefing).
 * @param {{ from: 'lobby'|'room'|'briefing'|'prep', size?: string, variant?: string, class?: string, label?: string }} props
 */
export function LoadoutButton({ from, size = 'md', variant = 'secondary', class: cls, label = t('干员调配') }) {
  useData('local'); // the official preset icon (re-render once the local-art manifest arrives)
  const entries = useStore((s) => s.entries, Object.is, loadoutStore);
  const ops = useStore((s) => s.ops, Object.is, loadoutStore);
  const notOwned = useStore((s) => s.notOwned, Object.is, loadoutStore);
  const diy = useStore((s) => s.diy, Object.is, loadoutStore);
  const chessReady = data.status('chess') === 'ready';
  const n = badgeCount(entries, chessReady ? (id) => data.lookup('chess', id) : null, ops, chessReady ? rosterOf(data.list('chess')) : null);
  // 0.2.0 补位: how many operators the player marked as not owned (the 干员持有 tab) — easy to forget between sessions
  const off = Array.isArray(notOwned) ? notOwned.length : 0;
  // 0.2.0 自选编队: how many DIY slots the player filled
  const nDiy = diyCount(diy);
  return html`<button type="button" class=${cx('btn', `btn--${variant}`, `btn--${size}`, 'lo-entry', cls)} data-testid="loadout-open"
      onClick=${() => openLoadout(from)} title=${t('调整干员携带的技能与模组 · 干员持有')}>
    <${Img} src=${localAsset('ui/outer', 'operator_preset')} class="lo-entry__icon" fallback=${html`<${Icon} name="edit" class="btn__icon" />`} />
    <span class="btn__label">${label}</span>
    ${n ? html`<span class="lo-entry__n num" aria-label=${t('{n} 名干员已调整', { n })}>${n}</span>` : null}
    ${off ? html`<span class="lo-entry__own" aria-label=${t('{off} 名干员未持有，由替补干员上场', { off })} title=${t('{off} 名干员未持有（由替补干员上场）', { off })}>${t('替补')} <b class="num">${off}</b></span>` : null}
    ${nDiy ? html`<span class="lo-entry__own lo-entry__diy" aria-label=${t('{n} 个自选名额已选择', { n: nDiy })} title=${t('{n} 个自选名额已选择', { n: nDiy })}>${t('自选')} <b class="num">${nDiy}</b></span>` : null}
  </button>`;
}
