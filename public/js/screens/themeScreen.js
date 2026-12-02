// 「更换主题」 (§37.404): the official 规程 theme screen, after the owner's recording of 2026-11-30 (video 1, 3:25–4:44).
// A full-screen overlay over any route (<ThemeScreenHost/>, mounted once by main.js), opened from the 规程 lobby's
// bottom-left 更换主题 (ThemeEntry; outside 设置「经典界面」) and from 设置 → 界面主题 (ui/themeSettings.js).
//   * Browse: the chosen theme's preview picture (the pack's preview.webp, the official skin_pre_*: a match in that
//     theme with its HUD and shop) at the left; down the right the installed themes as their thumbnails (更新时间 on top
//     flips the order) — the white select frame on the chosen one, the official applied mark on the one in use; along the
//     bottom its name and description, 卫戍语音 (a theme with voice lines), 效果预览 and 设置主题 / 已设置, which applies
//     it as 设置 → 界面主题's 使用 does (uiTheme.js applyThemeChoice). Under the list, 导入主题包 (not in the official
//     screen; the owner's request of 2026-11-30): a theme pack .zip imported as 设置 → 界面主题 imports it (uiTheme.js
//     importThemeZip — stored on this device only, and in use at once), then chosen in the list. The paid official
//     可露希尔 theme is never shipped: it is such a pack, imported by its owner.
//   * 效果预览: the official board (variant_skin_effect_preview_map) and down the right the effects the pack has, each
//     with its official icon; a tap plays that effect's official scene (ui/themeScreenModel.js EFFECT_SCENES) with the
//     match's own renderer and the pack's own clips — the top bar band in the scene's state (RegHudBand), the round
//     start (RoundPopup on the pack's round_start), the round result, the 联防 plate, 轮到你选 with
//     the 机变 countdown, the avatar badges and the goal plate (RegGameStart). 设置「主题动画」 off or the system's reduced
//     motion draws them still, as in a match. A custom pack shows the banner pictures it has; one without any says so.
//   * 卫戍语音: the theme's background art and its lines (official titles, ui/themeScreenModel.js voiceRows) in the
//     player's 语音语言 (Chinese where the theme has no such dub, as a match speaks them); a tap plays the line at the
//     干员语音 volume (uiTheme.js playThemeVoiceLine), another tap stops it.
// The back plate (and Esc) goes back from a sub-view, then closes. Styles: css/screens/theme.css.

import { useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon, useModalFocus } from '../ui/components.js';
import { Img, PlayerAvatar } from '../ui/gameComponents.js';
import { data, useData, localAsset } from '../data.js';
import { createStore, useStore, selectRoute } from '../store.js';
import { settingsStore } from '../ui/settingsStore.js';
import { useDocClass } from '../ui/device.js';
import { t } from '../../../shared/i18n.js';
import {
  BUILTIN_ID, THEME_VOICE_DUBS, derivedVoiceLangs, officialAssetUrl, officialThemeById, themeRelPath, themeVoiceIn,
} from '../../../shared/uiTheme.js';
import { applyThemeChoice, bootUiThemes, importThemeZip, playThemeVoiceLine, prepareTheme, themeCards, themePack } from '../uiTheme.js';
import { packFailText } from '../ui/themeImport.js';
import { packJson, usePrefabPack } from '../ui/prefab/view.js';
import { RegGameStart, RegHelpBattle, RegRoundResult, RegYourTurn } from '../ui/prefab/banners.js';
import { OFFICIAL_SCALE, RegCountdown, RegHudBand } from '../ui/prefab/hud.js';
import { RoundPopup } from '../ui/matchPopups.js';
import { BossDamageBadge, WinStreakBadge, avatarBadgePack, hasAvatarBadges } from '../ui/avatarBadges.js';
import {
  EFFECT_SCENES, HUD_PHASE, PREVIEW_TRAP_BOX, PREVIEW_TRAP_FILE, bannerEffects, effectIcon, effectTitle, openingEntry,
  packEffects, sortThemes, themeEntries, voiceRowName, voiceRows,
} from '../ui/themeScreenModel.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');

const screenStore = createStore({ open: false });

/** Open the theme screen (the lobby's 更换主题, 设置 → 界面主题). */
export function openThemeScreen() {
  data.load('local');
  data.load('assets');
  screenStore.set({ open: true });
}
export const closeThemeScreen = () => screenStore.set({ open: false });
/** Whether the theme screen is open. */
export const useThemeScreenOpen = () => useStore((s) => s.open, Object.is, screenStore);

/** Mounted once by main.js: the screen while it is open. */
export function ThemeScreenHost() {
  const open = useThemeScreenOpen();
  return open ? html`<${ThemeScreen} />` : null;
}

const outer = (name) => localAsset('ui/outer', name);

/** prefers-reduced-motion right now. */
function reducedMotion() {
  try { return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

/** An official theme's pictures in the local manifest (an imported official pack's group included: blob URLs). */
function officialArt(groups, id) {
  const row = officialThemeById(id);
  const g = row ? groups?.[row.group] : null;
  if (!g) return null;
  const url = (f) => officialAssetUrl(row.group, g[f]) || null;
  return { thumb: url('thumb.webp'), preview: url('preview.webp'), background: url('background.webp') };
}

/** The preview board's picture of an official theme's shop trap (special_desc_trap: 可露希尔 only), or null. */
function previewTrapUrl(groups, id) {
  const row = id ? officialThemeById(id) : null;
  const g = row ? groups?.[row.group] : null;
  return g ? officialAssetUrl(row.group, g[PREVIEW_TRAP_FILE]) || null : null;
}

/** The trap picture's box: CSS custom properties, fractions of the map (theme.css .tscr-fx__trap). */
const TRAP_STYLE = Object.freeze({
  '--trap-x': String(PREVIEW_TRAP_BOX.x), '--trap-y': String(PREVIEW_TRAP_BOX.y),
  '--trap-w': String(PREVIEW_TRAP_BOX.w), '--trap-h': String(PREVIEW_TRAP_BOX.h),
});

/** Whether an entry has voice lines: the library's pack (an import), else the official group's voice files. */
function hasVoice(entry, groups) {
  if (!entry || entry.builtin) return false;
  const live = themePack(entry.id);
  if (live?.voice && Object.keys(live.voice).length) return true;
  const row = officialThemeById(entry.id);
  const g = row ? groups?.[row.group] : null;
  return !!g && Object.keys(g).some((k) => /^voice\/[^/]+\.(mp3|ogg)$/i.test(k));
}

/**
 * The voice of an entry in the player's 语音语言 `lang`, trigger → line URLs (shared/uiTheme.js themeVoiceIn: the dub's
 * line, else the Chinese one): the library's pack (an import, or an official pack already loaded), else the official
 * group's theme.json `voice` / `voiceLangs` resolved through the local manifest (no line is fetched before a tap). A group
 * extracted before theme.json listed its dubs has them as listed voice/<dub>/ files beside voice/ (derivedVoiceLangs).
 * @param {any} entry @param {Record<string, any> | null | undefined} groups @param {string} lang
 */
async function themeVoice(entry, groups, lang) {
  const live = themePack(entry.id);
  if (live?.voice && Object.keys(live.voice).length) return themeVoiceIn(live.voice, live.voiceLangs, lang);
  const row = officialThemeById(entry.id);
  const g = row ? groups?.[row.group] : null;
  const themeUrl = g ? officialAssetUrl(row.group, g['theme.json']) : null;
  if (!themeUrl) return {};
  const doc = await packJson(themeUrl);
  const urlOf = (p) => officialAssetUrl(row.group, g[themeRelPath(p) || '']);
  /** trigger → paths as trigger → URLs (a line the group does not list is left out) */
  const urls = (lines) => {
    /** @type {Record<string, string[]>} */
    const out = {};
    for (const [trigger, paths] of Object.entries(lines && typeof lines === 'object' ? lines : {})) {
      const got = (Array.isArray(paths) ? paths : []).map(urlOf).filter(Boolean);
      if (got.length) out[trigger] = got;
    }
    return out;
  };
  const listed = doc?.voiceLangs && typeof doc.voiceLangs === 'object' && Object.keys(doc.voiceLangs).length
    ? doc.voiceLangs : derivedVoiceLangs(doc?.voice, (p) => !!urlOf(p));
  /** @type {Record<string, Record<string, string[]>>} */
  const langs = {};
  for (const dub of THEME_VOICE_DUBS) if (listed[dub]) langs[dub] = urls(listed[dub]);
  return themeVoiceIn(urls(doc?.voice), langs, lang);
}

const entryName = (e) => (e.i18n ? t(e.name) : e.name);
const entryDesc = (e) => (e.i18n ? (e.description ? t(e.description) : '') : e.description);

function ThemeScreen() {
  useData('local', 'assets');
  const settings = useStore((s) => s, Object.is, settingsStore);
  const activeId = settings.uiTheme || BUILTIN_ID;
  const still = settings.themeMotion === false;
  const [cards, setCards] = useState(() => themeCards());
  const [order, setOrder] = useState(/** @type {'desc'|'asc'} */ ('desc'));
  const [view, setView] = useState(/** @type {'browse'|'effects'|'voice'} */ ('browse'));
  const [chosenId, setChosenId] = useState(activeId);
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);
  // the last 导入主题包: { ok, text } (a status line in the bar)
  const [note, setNote] = useState(/** @type {{ ok: boolean, text: string }|null} */ (null));
  const boxRef = useRef(null);
  const zipRef = useRef(null);
  useDocClass('sp-theme-open');

  useEffect(() => {
    let live = true;
    bootUiThemes().then(() => { if (live) setCards(themeCards()); }, () => {});
    return () => { live = false; };
  }, []);

  const groups = data.get('local')?.groups || null;
  const entries = useMemo(() => sortThemes(themeEntries(cards, {
    art: (id) => officialArt(groups, id),
    pack: (id) => themePack(id),
    time: (id) => Number(themePack(id)?.rev) || 0,
  }), order), [cards, groups, order]);
  const chosen = entries.find((e) => e.id === chosenId) || openingEntry(entries, activeId);
  const back = () => { if (view !== 'browse') setView('browse'); else closeThemeScreen(); };
  useModalFocus(true, back, boxRef, { cover: 'full' }); // the lobby / room under it is not drawn (ui/cover.js)
  // another screen taking over (the host starting the match from the room, a match ending) closes it, as 统计数据
  const route = useStore(selectRoute);
  const openedOn = useRef(route);
  useEffect(() => { if (route !== openedOn.current) closeThemeScreen(); }, [route]);
  // focus follows the view: its first control, and back on the button that opened it
  const shownView = useRef(view);
  useEffect(() => {
    const from = shownView.current;
    shownView.current = view;
    if (from === view) return undefined;
    const id = requestAnimationFrame(() => {
      const box = boxRef.current;
      if (!box) return;
      const target = view === 'effects' ? box.querySelector('.tscr-fx__btn')
        : view === 'voice' ? box.querySelector('.tscr-vo__row')
        : box.querySelector(from === 'voice' ? '[data-testid="theme-voice"]' : '[data-testid="theme-effects"]');
      (target || box.querySelector('.tscr__back'))?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [view]);

  const onZip = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || busy) return;
    setBusy(true);
    try {
      const result = await importThemeZip(file);
      const next = themeCards();
      setCards(next);
      if (result?.ok) {
        const card = next.find((c) => c.id === result.id);
        setChosenId(result.id);
        setBroken(false);
        setNote({ ok: true, text: t('已导入主题「{name}」', { name: card ? (card.official ? t(card.name) : card.name) : result.id }) });
      } else {
        setNote({ ok: false, text: result?.code === 'official-installed' ? t('这台服务器已经带有这个官方主题，直接在列表中选用即可。') : packFailText(result?.code) });
      }
    } catch {
      setNote({ ok: false, text: packFailText(undefined) });
    } finally { setBusy(false); }
  };

  const apply = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const done = await applyThemeChoice(chosen.id === BUILTIN_ID ? '' : chosen.id);
      setBroken(!done.ok && done.broken);
      setCards(themeCards());
    } finally { setBusy(false); }
  };

  return html`<div class="tscr" ref=${boxRef} role="dialog" aria-modal="true" aria-label=${t('更换主题')} tabindex="-1"
      data-testid="theme-screen" data-view=${view}>
    <div class="tscr__bg" aria-hidden="true"></div>
    <button type="button" class="tscr__back" onClick=${back} title=${t('返回')} aria-label=${t('返回')} data-testid="theme-screen-back">
      <${Icon} name="chevronLeft" />
    </button>
    ${chosen && view === 'browse' ? html`<${ThemeBrowse} entries=${entries} chosen=${chosen} activeId=${activeId} order=${order}
      onOrder=${() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))} onChoose=${(id) => { setChosenId(id); setBroken(false); setNote(null); }}
      voice=${hasVoice(chosen, groups)} busy=${busy} broken=${broken} note=${note} onApply=${apply}
      onImport=${() => zipRef.current?.click()} onEffects=${() => setView('effects')} onVoice=${() => setView('voice')} />` : null}
    ${chosen && view === 'effects' ? html`<${ThemeEffects} key=${chosen.id} entry=${chosen} groups=${groups} still=${still} />` : null}
    ${chosen && view === 'voice' ? html`<${ThemeVoice} key=${chosen.id} entry=${chosen} groups=${groups} lang=${settings.voiceLang}
      quiet=${settings.muted === true || !(Number(settings.voice) > 0)} />` : null}
    <input ref=${zipRef} type="file" accept=".zip,application/zip" class="theme-file" tabindex="-1" aria-hidden="true"
      data-testid="theme-screen-import-zip" onChange=${onZip} />
  </div>`;
}

/** A theme's thumbnail or, without one, its first character on the card. */
function Thumb({ entry }) {
  return entry.thumb
    ? html`<img class="tscr__thumb" src=${entry.thumb} alt="" draggable=${false} />`
    : html`<span class="tscr__thumb tscr__thumb--none" aria-hidden="true">${[...(entryName(entry) || '?')][0]}</span>`;
}

function ThemeBrowse({ entries, chosen, activeId, order, onOrder, onChoose, voice, busy, broken, note = null, onApply, onImport, onEffects, onVoice }) {
  const listRef = useRef(null);
  const applied = chosen.id === activeId;
  // ↑ / ↓ / Home / End move the choice along the list (a radio group: only the chosen card is in the Tab order)
  const onKey = (e) => {
    const i = entries.findIndex((x) => x.id === chosen.id);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? entries.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    const next = entries[Math.max(0, Math.min(entries.length - 1, to))];
    if (!next) return;
    onChoose(next.id);
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-theme-id="${CSS.escape(next.id)}"]`)?.focus());
  };
  useEffect(() => {
    listRef.current?.querySelector('.tscr__item.is-chosen')?.scrollIntoView?.({ block: 'nearest' });
  }, [chosen.id]);
  return html`
    <section class="tscr__stage" aria-label=${t('主题预览')}>
      ${chosen.preview
        ? html`<img key=${chosen.id} class="tscr__preview" src=${chosen.preview} alt=${t('主题预览')} draggable=${false} />`
        : html`<div key=${chosen.id} class="tscr__preview tscr__preview--none"><span>${entryName(chosen)}</span></div>`}
    </section>
    <aside class="tscr__side">
      <button type="button" class=${cx('tscr__sort', `is-${order}`)} onClick=${onOrder} data-testid="theme-sort"
          aria-label=${order === 'desc' ? t('更新时间：最新的在前') : t('更新时间：最早的在前')}>
        <span class="tscr__sortname">${t('更新时间')}</span>
        <span class="tscr__arrows" aria-hidden="true"><i class="tscr__arrow tscr__arrow--down"></i><i class="tscr__arrow tscr__arrow--up"></i></span>
      </button>
      <div class="tscr__list" ref=${listRef} role="radiogroup" aria-label=${t('更换主题')} onKeyDown=${onKey}>
        ${entries.map((e) => {
          const on = e.id === chosen.id;
          // the chosen card takes the focus when the screen opens (useModalFocus's data-autofocus)
          return html`<button key=${e.id} type="button" role="radio" aria-checked=${on ? 'true' : 'false'} tabindex=${on ? 0 : -1}
              data-autofocus=${on ? 'true' : undefined}
              class=${cx('tscr__item', on && 'is-chosen', e.id === activeId && 'is-applied')} data-theme-id=${e.id}
              data-official=${e.official || e.builtin ? '1' : '0'} onClick=${() => onChoose(e.id)}>
            <${Thumb} entry=${e} />
            <span class="tscr__itemname">${entryName(e)}</span>
            ${e.id === activeId ? html`<span class="tscr__applied" title=${t('使用中')}>
              <${Img} src=${outer('variant_skin_applied_icon')} class="tscr__appliedimg" fallback=${html`<${Icon} name="check" class="tscr__appliedico" />`} />
              <span class="tscr__sr">${t('使用中')}</span>
            </span>` : null}
          </button>`;
        })}
      </div>
      <button type="button" class="tscr__import" onClick=${onImport} disabled=${busy} data-testid="theme-screen-import"
          title=${t('主题包只保存在这台设备的浏览器里，不会上传，其他玩家看不到，也不改变对局。')}>
        <${Icon} name="plus" /><span>${t('导入主题包')}</span>
      </button>
    </aside>
    <footer class="tscr__bar">
      <div class="tscr__info">
        <h2 class="tscr__name">${entryName(chosen)}</h2>
        <p class="tscr__desc">${entryDesc(chosen) || (chosen.author ? t('作者 {author} · {version}', { author: chosen.author, version: chosen.version || t('无') }) : '')}</p>
        ${broken ? html`<p class="tscr__note" role="status">${t('这个主题已损坏，已回到卫戍协议终端。')}</p>` : null}
        ${note ? html`<p class=${cx('tscr__note', note.ok && 'is-ok')} role="status" data-testid="theme-screen-import-note">${note.text}</p>` : null}
      </div>
      <div class="tscr__acts">
        ${voice ? html`<button type="button" class="tscr__small" onClick=${onVoice} data-testid="theme-voice">
          <${Img} src=${outer('variant_skin_voice_icon')} class="tscr__smallico" fallback=${html`<${Icon} name="mic" class="tscr__smallico" />`} />
          <span>${t('卫戍语音')}</span>
        </button>` : null}
        <button type="button" class="tscr__small" onClick=${onEffects} data-testid="theme-effects">
          <${Img} src=${outer('variant_skin_effect_icon')} class="tscr__smallico" fallback=${html`<${Icon} name="search" class="tscr__smallico" />`} />
          <span>${t('效果预览')}</span>
        </button>
        <button type="button" class=${cx('tscr__apply', applied && 'is-applied', outer('variant_skin_btn_confirm') && 'has-art')} disabled=${applied || busy}
            onClick=${onApply} data-testid="theme-apply"
            style=${outer('variant_skin_btn_confirm') ? { '--tscr-btn': `url("${outer(applied ? 'variant_skin_btn_selected' : 'variant_skin_btn_confirm')}")` } : null}>
          <span class="tscr__applyico" aria-hidden="true"><${Icon} name="check" /></span>
          <span class="tscr__applytxt">${applied ? t('已设置') : t('设置主题')}</span>
        </button>
      </div>
    </footer>`;
}

// ---- 效果预览 ----------------------------------------------------------------------------------------------------------

/** The four mock doctors of the avatar effects (their strategy icons, as the team panel shows a player). [ASSUMED] */
const MOCK_DOCTORS = Object.freeze(['band_amiya', 'band_kirara', 'band_pepe', 'band_ermengard']);

/**
 * The top bar of a scene, in its settled state: effect_preview_config sets the HUD's values without its animations
 * (triggerLoseHpAnim / triggerLostEnemyAnim false), so the mid screen shows at once and only its own loops run.
 */
function PreviewHud({ pack, hud, still }) {
  return html`<div class="tscr-fx__hud" role="status" aria-label=${t('第 {round} 回合，生命值 {lp}', { round: hud.round, lp: hud.lp })}>
    <${RegHudBand} pack=${pack} phase=${HUD_PHASE[hud.status]} round=${String(hud.round)} lp=${hud.lp} pending=${hud.pending || 0}
      hud=${hud.total != null ? { killed: hud.killed, total: hud.total } : null} miss=${null}
      boss=${hud.boss != null ? { hp: Math.round(hud.boss * 100), max: 100 } : null} still=${still} />
  </div>`;
}

/** 机变's countdown: from `from` seconds down to 0, the last-seconds colour at `warnAt`. */
function PreviewCountdown({ pack, cd, still }) {
  const [remain, setRemain] = useState(cd.from);
  useEffect(() => {
    if (remain <= 0) return undefined;
    const id = setTimeout(() => setRemain((r) => Math.max(0, r - 1)), 1000);
    return () => clearTimeout(id);
  }, [remain]);
  const key = pack?.doc?.prefabs?.panel_countdown_effect_choose ? 'panel_countdown_effect_choose' : 'panel_countdown';
  return html`<div class="tscr-fx__clock pfclock" role="timer" aria-label=${t('剩余{remain}秒', { remain })}>
    <${RegCountdown} pack=${pack} remain=${remain} total=${cd.total} warnAt=${cd.warnAt} still=${still} prefabKey=${key} />
  </div>`;
}

/** The avatar column with the scene's badges (the team panel's markup: ui/teamPanel.js). */
function PreviewTeam({ pack, streak = null, damage = null, still }) {
  return html`<div class="tscr-fx__team" aria-hidden="true">
    ${MOCK_DOCTORS.map((bandId, i) => {
      const s = streak?.[i] || null;
      const d = damage?.[i] || 0;
      return html`<span key=${bandId} class="tscr-fx__av">
        <${PlayerAvatar} player=${{ playerId: `p${i}`, name: '', seat: i, bandId }} />
        ${d > 0 ? html`<${BossDamageBadge} pack=${pack} level=${d} still=${still} />` : null}
        ${s ? html`<${WinStreakBadge} pack=${pack} level=${s[0]} streak=${s[1]} still=${still} />` : null}
      </span>`;
    })}
  </div>`;
}

/** The banner of a scene, played once; `onDone` when it has left. */
function PreviewBanner({ scene, pack, spine, still, onDone }) {
  const pf = { pack, still, spine };
  switch (scene.banner) {
    case 'gameStart':
      return html`<${RegGameStart} pack=${pack} still=${still} spine=${spine} scale=${OFFICIAL_SCALE * (scene.scale || 1)} onDone=${onDone} />`;
    case 'roundStart':
      return html`<${RoundPopup} round=${scene.round} gain=${scene.gain} left=${null} pf=${pf} onDone=${onDone} />`;
    case 'perfect':
      return html`<${RegRoundResult} pack=${pack} kind="perfect" still=${still} spine=${spine} onDone=${onDone} />`;
    case 'miss':
      return html`<${RegRoundResult} pack=${pack} kind="miss" loss=${scene.loss} still=${still} spine=${spine} onDone=${onDone} />`;
    case 'helpBattle':
      return html`<${RegHelpBattle} pack=${pack} title=${t('联防阶段')} still=${still} spine=${spine} onDone=${onDone} />`;
    case 'yourTurn':
      return html`<${RegYourTurn} pack=${pack} still=${still} spine=${spine} onDone=${onDone} />`;
    default:
      return null;
  }
}

function ThemeEffects({ entry, groups, still }) {
  // 卫戍协议终端 (the built-in look and the official-texture card) plays ac_n_initial's pack: the official default
  // theme's own clips [ASSUMED]; a custom pack has no prefabs
  const packId = entry.builtin ? 'ac_n_initial' : entry.official ? entry.id : null;
  const pack = usePrefabPack(groups, packId, { includeDefault: true });
  const badgeBase = usePrefabPack(pack && !hasAvatarBadges(pack) ? groups : null, 'ac_n_initial', { includeDefault: true });
  const badgePack = avatarBadgePack(pack, badgeBase);
  const official = pack ? packEffects(pack, badgePack) : [];
  const pictures = packId ? [] : bannerEffects(themePack(entry.id));
  const list = pack ? official : pictures;
  const [spine, setSpine] = useState(null);
  const [play, setPlay] = useState(/** @type {{ n: number, seq: number } | null} */ (null));
  const [bannerSeq, setBannerSeq] = useState(-1);
  const seq = useRef(0);
  const listRef = useRef(null);
  useEffect(() => {
    if (!packId) return undefined;
    let live = true;
    // the window of 可露希尔's banners shows the theme's UI Spine (the match's pfSpine: the loaded pack's character)
    prepareTheme(packId).then((r) => { if (live && r?.ok) setSpine(themePack(packId)?.character || null); }, () => {});
    return () => { live = false; };
  }, [packId]);
  // the effects arrive with the pack: the first one takes the focus unless it is already in the list
  useEffect(() => {
    if (!list.length || listRef.current?.contains(document.activeElement)) return;
    listRef.current?.querySelector('.tscr-fx__btn')?.focus();
  }, [list.length]);
  const start = (n, el = null) => {
    seq.current += 1;
    setPlay({ n, seq: seq.current });
    setBannerSeq(seq.current);
    // the list scrolls the tapped effect fully into view, as the official one does
    el?.scrollIntoView?.({ block: 'nearest', behavior: still || reducedMotion() ? 'auto' : 'smooth' });
  };
  const scene = play && pack ? EFFECT_SCENES[play.n] : null;
  const picture = play && !pack ? pictures.find((p) => p.n === play.n) || null : null;
  const iconTheme = entry.builtin ? 'ac_n_initial' : entry.id;
  const waiting = !!packId && !pack && !!groups?.[officialThemeById(packId)?.group || '']?.['prefabs.json'];
  // 可露希尔's shop trap stands on the board through every effect, under the HUD and the banners (PREVIEW_TRAP_FILE)
  const trap = previewTrapUrl(groups, packId);
  return html`
    <section class="tscr-fx__stage" aria-label=${t('效果预览')} data-testid="theme-effect-stage">
      <${Img} src=${outer('variant_skin_effect_preview_map')} class="tscr-fx__map" fallback=${html`<i class="tscr-fx__map tscr-fx__map--none"></i>`} />
      ${trap ? html`<img class="tscr-fx__trap" src=${trap} alt="" draggable=${false} style=${TRAP_STYLE} data-testid="theme-effect-trap" />` : null}
      ${scene?.hud ? html`<${PreviewHud} key=${`hud${play.seq}`} pack=${pack} hud=${scene.hud} still=${still} />` : null}
      ${scene?.countdown ? html`<${PreviewCountdown} key=${`cd${play.seq}`} pack=${pack} cd=${scene.countdown} still=${still} />` : null}
      ${scene?.streak || scene?.damage ? html`<${PreviewTeam} key=${`team${play.seq}`} pack=${badgePack} streak=${scene.streak || null}
        damage=${scene.damage || null} still=${still} />` : null}
      ${scene?.banner && bannerSeq === play.seq ? html`<${PreviewBanner} key=${`b${play.seq}`} scene=${scene} pack=${pack} spine=${spine} still=${still}
        onDone=${() => setBannerSeq((s) => (s === play.seq ? -1 : s))} />` : null}
      ${picture ? html`<img key=${`pic${play.seq}`} class=${cx('tscr-fx__pic', still && 'is-still')} src=${picture.url} alt=${effectTitle(picture.n)} />` : null}
      ${!list.length && !waiting ? html`<p class="tscr-fx__none" role="status">${t('这个主题没有可以预览的效果。')}</p>` : null}
    </section>
    <aside class="tscr-fx__side">
      <${Img} src=${outer('variant_skin_effect_list_desc')} class="tscr-fx__head" fallback=${html`<span class="tscr-fx__head tscr-fx__head--none">STRONGHOLD PROTOCOL</span>`} />
      <div class="tscr-fx__list" ref=${listRef} role="group" aria-label=${t('效果预览')}>
        ${list.map((e) => html`<button key=${e.n} type="button" class=${cx('tscr-fx__btn', play?.n === e.n && 'is-on')} data-effect=${e.n}
            aria-pressed=${play?.n === e.n ? 'true' : 'false'} onClick=${(ev) => start(e.n, ev.currentTarget)}>
          <${Img} src=${outer(effectIcon(iconTheme, e.n))} class="tscr-fx__ico" fallback=${html`<i class="tscr-fx__ico tscr-fx__ico--none"></i>`} />
          <span class="tscr-fx__name">${effectTitle(e.n)}</span>
        </button>`)}
      </div>
    </aside>
    ${play ? html`<span class="tscr-fx__now" data-testid="theme-effect-now">${effectTitle(play.n)}</span>` : null}`;
}

// ---- 卫戍语音 ----------------------------------------------------------------------------------------------------------

function ThemeVoice({ entry, groups, quiet, lang }) {
  const [rows, setRows] = useState(/** @type {ReturnType<typeof voiceRows> | null} */ (null));
  const [playing, setPlaying] = useState(/** @type {string | null} */ (null));
  const stop = useRef(/** @type {(() => void) | null} */ (null));
  useEffect(() => {
    let live = true;
    themeVoice(entry, groups, lang).then((v) => { if (live) setRows(voiceRows(v)); }, () => { if (live) setRows([]); });
    return () => { live = false; stop.current?.(); };
  }, [entry.id, lang]);
  const listRef = useRef(null);
  useEffect(() => {
    if (!rows?.length || listRef.current?.contains(document.activeElement)) return;
    listRef.current?.querySelector('.tscr-vo__row')?.focus();
  }, [rows]);
  const toggle = (row) => {
    if (playing === row.key) { stop.current?.(); return; }
    setPlaying(row.key);
    stop.current = playThemeVoiceLine(row.url, () => setPlaying((k) => (k === row.key ? null : k)));
  };
  const art = entry.background || entry.preview || null;
  const playingArt = outer('variant_skin_audio_voice_item_playing');
  const normalArt = outer('variant_skin_audio_voice_item_normal');
  return html`
    <section class="tscr-vo__stage" aria-hidden="true">
      ${art ? html`<img class="tscr-vo__art" src=${art} alt="" draggable=${false} />` : null}
    </section>
    <aside class="tscr-vo__side">
      ${quiet ? html`<p class="tscr-vo__quiet" role="status">${t('干员语音已静音：在设置 → 声音里调高「干员语音」后才能听到。')}</p>` : null}
      <div class="tscr-vo__list" ref=${listRef} role="group" aria-label=${t('卫戍语音')}>
        ${rows == null ? html`<p class="tscr-vo__wait">${t('加载中')}</p>` : null}
        ${rows?.map((row) => {
          const on = playing === row.key;
          const bg = on ? playingArt : normalArt;
          return html`<button key=${row.key} type="button" class=${cx('tscr-vo__row', on && 'is-playing', bg && 'has-art')} aria-pressed=${on ? 'true' : 'false'}
              onClick=${() => toggle(row)} style=${bg ? { '--tscr-row': `url("${bg}")` } : null}>
            <span class="tscr-vo__ico" aria-hidden="true">${on ? html`<i class="tscr-vo__stop"></i>` : html`<${Icon} name="play" />`}</span>
            <span class="tscr-vo__name">${voiceRowName(row)}</span>
          </button>`;
        })}
      </div>
    </aside>`;
}

// ---- the lobby entry -----------------------------------------------------------------------------------------------

/** 更换主题's glyph: a wrench crossed with a screwdriver, as the official lobby's entry. [ASSUMED] drawn after the recording. */
function ToolsGlyph() {
  return html`<svg class="theme-entry__glyph" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path d="M30.6 6.4a9 9 0 0 0-8.3 11.9L7.5 33.1a3.6 3.6 0 0 0 5.1 5.1l14.8-14.8A9 9 0 0 0 39.3 15l-5.6 5.6-5.6-1.5-1.5-5.6 5.6-5.6a9 9 0 0 0-1.6-1.5z" />
    <path d="M9.2 7.6l3.9-1.8 5.4 5.4-1.2 1.2 13.7 13.7 1.6-.5 7.4 7.4a3.3 3.3 0 0 1-4.7 4.7l-7.4-7.4.5-1.6-13.7-13.7-1.2 1.2-5.4-5.4z" />
  </svg>`;
}

/** The 规程 lobby's bottom-left 更换主题 (screens/lobby.js, outside 设置「经典界面」). */
export function ThemeEntry() {
  return html`<button type="button" class="theme-entry" onClick=${openThemeScreen} data-testid="theme-screen-open" title=${t('更换主题')}>
    <span class="theme-entry__box"><i class="theme-entry__brk" aria-hidden="true"></i><${ToolsGlyph} /><i class="theme-entry__brk theme-entry__brk--r" aria-hidden="true"></i></span>
    <span class="theme-entry__label">${t('更换主题')}</span>
  </button>`;
}
