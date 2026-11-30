// Lobby screen, laid out like the event's entry (PR #643 split 6, PR #812): the official entry backdrop (assets
// `entry/entry_bkg_01` / `entry_bkg_02`, a plain dark field without the art pack; their position, size and opacity in
// css/screens/lobby.css are eyeballed from the event video [ASSUMED]), the emblem in radar rings and the title in the
// middle, the 成就统计 card, the 密钥加入 tile and 作战提示 at the left, the light S.W.E.E.P.报告 (screens/sweep.js: 盟约 /
// 策略 / 敌方资料 and the enemy codex) and 干员调配 plates at the right, and the two entries at the bottom right:
//   - 独立模拟 → 选择模拟协议 (ProtocolSelect): the difficulty (标准/险境/绝境/终极) cards beside its official picture
//     (`modeChoice/*_rhodes_island`), then 开始独立模拟.
//   - 同盟模拟 (or 密钥加入) → 选择同盟方式 (AllianceSelect), as in the event's 联合模拟 (research 06 §3.2): 创建同盟 creates
//     the room at once — at the remembered difficulty (`sp.pref.lobby.difficulty`, 标准 at first) and with the remembered
//     「AI 队友最后选择」 (`sp.pref.lobby.aiPicksLast`, off at first; #995: sent right after through room.setAiPicksLast), which the host changes
//     in the room (screens/room.js: the difficulty pill opens this module's ProtocolSelect with 确认; the maintainer's
//     decision of 2026-10-21 — the event's own 选择模拟协议 before a co-op room belongs to 搜寻队友 (finding
//     teammates), which the remake dropped) — or join one with a 同盟密钥 (recent codes remembered) as a player
//     (加入同盟) or in one of its spectator seats (welcome.maxSpectators, else MAX_SPECTATORS; 观战: room.spectate, also while its match runs;
//     community report #26, a remake feature — the official room has none). The key field is the project's TextField (IME-safe Enter, the normalised
//     key written back, no length cap before normalizeCode: a long pasted invite link must reach it whole).
// The 成就统计 card is the lobby's statistics entry (the maintainer's decision of 2026-10-21: the top bar's 统计数据 chip
// is gone): it opens the 成就统计 window (screens/stats.js AchievementDialog), whose 查看完整统计 opens 统计数据. The
// 密钥加入 tile is a remake shortcut to 选择同盟方式 [ASSUMED: the event's hub has no such tile].
// Both dialogs are the project's Modal (focus trap, Esc, focus restored) styled to fill the screen. The top bar shows
// connection status + ping, and 大厅背景与音乐 (ui/lobbyMedia.js, PR #643 split 8): a lobby scene, the player's own
// picture / video over the official backdrop and own lobby music, kept in this browser only.
//
// Difficulty descriptions come from data/config.json `modes[modeId]` when present, else from the
// official act2autochess `modeDataDict` texts embedded below (desc + effectDescList), so the
// screen is complete before data is generated. Rounds: solo 标准 = 9, everything else 14 (+R15
// hidden core on 险境+), per research 00-INDEX §2. Battlefield pool (`modes[].stages`): 标准 always
// plays 战场#01, 险境 draws one of 8, 绝境 / 终极 one of 7 (m01 excluded).
// Official versions (DESIGN §35.23, M1; versions.js): with welcome.versions the top bar shows the version chip (ui/
// versionPicker.js VersionSwitch — this browser's choice, its data loaded and checked by content.js), the title names a
// version other than 第二期下半, 选择模拟协议 offers the difficulties of the version shown (its config's modes: 第一期 and
// 第二期上半 have no 终极; the remembered difficulty, when it is not offered, shows as the server's fallback — the highest
// offered below it — and stays remembered until the player picks one; the cards wait while the version loads), 创建同盟 /
// 独立模拟 create the room in that version (room.create `version`), and the 成就统计 card counts the records of its season.
// 规程 (§37.397–§37.399, the owner's recordings of 2026-11-30): outside 设置「经典界面」 (classicUi) its lobby wears the
// official screens — the 个人模拟 | 联合模拟 switch above 极速模拟 + 独立模拟 / 同盟模拟 + 搜寻队友 at the bottom right
// (RegulationEntries), the official 请选择模拟难度 for 极速模拟, 独立模拟 and 搜寻队友 and in a 规程 room
// (RegulationProtocol: the hologram battlefield, the free-scrolling list of 规程等级 20 → 1 or 终极 → 标准, the bottom
// bar), and the 干员调配 plate named 物资调配处. 搜寻队友 finds no strangers here (no player search): 开始搜寻 creates the co-op room and
// fills its empty seats with AI teammates (fillAiSeats) [ASSUMED: an owner decision to confirm]. With 经典界面 on, the
// 规程 lobby keeps the earlier screens described above (the two cards, 选择模拟协议 with its numbered cells, 干员调配).
// Texts go through t() (docs/I18N.md); the module-level tables hold msgids (N_) translated where they are shown, the
// config.json mode texts come localized from data.js.

import { TestMark } from '../ui/testConsole.js';
import { ResumeMatchButton } from '../ui/resumeMatch.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { DIFFICULTIES, DIFFICULTY_NAMES, DIFFICULTY_COLORS, ROOM_CODE_LEN, MAX_SEATS, spectatorSeatLimit, modeIdFor, ERR } from '../../../shared/constants.js';
import { html, confirmDialog, Button, Icon, MicroLabel, Modal, PingPill, Spinner, DifficultyIcon, TextField } from '../ui/components.js';
import { Sprite, Img } from '../ui/gameComponents.js';
import { uiUrl, medalIconUrl } from '../ui/assetUrls.js';
import { peekStatsRecords, trophyMedalOf, aggregateStats, recordsOfSeason } from '../ui/stats.js';
import { levelProgress, levelOf } from './settle.js';
import { OwnBackdrop, LobbyScene, LobbyMediaButton } from '../ui/lobbyMedia.js';
import { toast, toastError } from '../ui/toasts.js';
import { GuideButton, openGuide } from '../ui/guide.js';
import { RadarScene, CreateArt, JoinArt } from '../ui/allyArt.js';
import { ProtocolScene } from '../ui/protocolScene.js';
import { AchievementDialog, useStatsOpen } from './stats.js';
import { SweepReport } from './sweep.js';
import { Emblem } from './title.js';
import { AllianceBackdrop, useLobbyArt } from '../ui/allianceScene.js';
import { RegulationBackdrop, REGULATION, REGULATION_ART } from '../ui/regulationBackdrop.js';
import { SettingsButton, useSettings } from '../ui/settings.js';
import { ThemeEntry } from './themeScreen.js';
import { RegModeGlyph, RegCrosshair, ModeChoiceIcon, RegHolo, RegSimSwitch, RegSlab, OUTER } from '../ui/regulationLobby.js';
import { PwaInstallButton, detectFeatures, useMediaQuery, SHORT_SCREEN_QUERY } from '../ui/device.js';
import { LoadoutButton } from './loadout.js';
import { net, identity } from '../net.js';
import { store, useStore, shallowEqual, loadPref, savePref } from '../store.js';
import { data, getConfig, getMode, getStage, localAsset, useData } from '../data.js';
import { t, tc, N_ } from '../../../shared/i18n.js';
import { scriptOf } from '../../../shared/i18nPacks.js';
import { NoticesButton } from '../ui/notices.js';
import { LobbyPluginTag } from '../ui/pluginTag.js';
import { VersionSwitch } from '../ui/versionPicker.js';
import { activeLobbyPlugins, contentSet, lobbyPreview, retryContentSet } from '../content.js';
import { DEFAULT_VERSION, lobbyVersion, offeredDifficulties, fallbackDifficulty, ladderModes, ladderPick, seasonOf, soloTimedOf, soloTimeMsgid, versionContentStatus, versionLabel } from '../versions.js';

/** Official mode texts (activity_table act2autochess.modeDataDict), fallback when config.json is absent. */
export const MODE_TEXT = {
  single: {
    FUNNY: { code: 'AC-1', desc: N_('时长较短的模拟训练'), effects: [N_('可以快速完成作战'), N_('常规奖励')] },
    NORMAL: { code: 'AC-2', desc: N_('敌方攻击强度较高的模拟训练'), effects: [N_('可使用盟约数增加'), N_('大幅增加奖励')] },
    HARD: { code: 'AC-3', desc: N_('敌方攻击强度极高的模拟训练'), effects: [N_('作战环境困难'), N_('出现更加危险的敌人')] },
    ABYSS: { code: 'AC-4', desc: N_('敌方攻击强度到达极限的模拟训练'), effects: [N_('作战环境无比困难'), N_('出现极度危险的敌人')] },
  },
  multi: {
    FUNNY: { code: 'AC-1', desc: N_('敌方攻击强度较低的模拟训练'), effects: [N_('作战环境较为温和'), N_('常规奖励')] },
    NORMAL: { code: 'AC-2', desc: N_('敌方攻击强度较高的模拟训练'), effects: [N_('可使用盟约数增加'), N_('大幅增加奖励')] },
    HARD: { code: 'AC-3', desc: N_('敌方攻击强度极高的模拟训练'), effects: [N_('作战环境困难'), N_('出现更加危险的敌人')] },
    ABYSS: { code: 'AC-4', desc: N_('敌方攻击强度到达极限的模拟训练'), effects: [N_('作战环境无比困难'), N_('出现极度危险的敌人')] },
  },
};

/** Battlefield pool per difficulty when config.json is absent (the modes' `stages` lists; same for solo and co-op). */
export const STAGE_POOL = { FUNNY: ['act1autochess_m01'], NORMAL: 8, HARD: 7, ABYSS: 7 };

/**
 * Display name of a stage: stages.json when it is loaded, else derived from the id (act1 m0N → 战场#0N, act2 m0N → 战场#0(N+4)).
 * From the data name only its 战场#NN part (with a (上半) / (下半) mark) — 'Battlefield #NN (First Half)' in English.
 * @param {string} id e.g. 'act1autochess_m01'
 */
export function stageLabel(id) {
  const rec = getStage(id);
  if (rec && typeof rec.name === 'string' && rec.name) {
    const m = rec.name.match(/^(.*?#\d+(?:\s*[(（][^)）]*[)）])?)/);
    return m ? m[1] : rec.name.split(/\s+/)[0];
  }
  const m = String(id || '').match(/^act(\d)autochess_m(\d+)$/);
  return m ? t('战场#{no}', { no: String(Number(m[2]) + (m[1] === '2' ? 4 : 0)).padStart(2, '0') }) : '';
}

/**
 * The battlefield note of a difficulty (official wording): a single-stage pool is fixed ("战场固定为 战场#01"), a larger
 * one is drawn at random ("战场随机（共8张）").
 * @param {string[] | number | null | undefined} stages the mode's `stages` list (or a count)
 * @returns {string} '' when unknown
 */
export function stageNote(stages) {
  if (Array.isArray(stages)) {
    const ids = stages.filter((s) => typeof s === 'string' && s);
    if (ids.length === 1) { const name = stageLabel(ids[0]); return name ? t('战场固定为 {name}', { name }) : t('战场固定'); }
    return ids.length > 1 ? t('战场随机（共{n}张）', { n: ids.length }) : '';
  }
  return Number.isInteger(stages) && stages > 1 ? t('战场随机（共{stages}张）', { stages }) : '';
}

const MODE_CARDS = [
  {
    id: 'solo', name: N_('独立模拟'), en: 'SOLO SIMULATION', icon: 'user',
    desc: N_('独自调配资金与干员，以自己的节奏完成整场模拟。'),
    points: [N_('1 名博士'), N_('休整期与机变阶段不限时')],
  },
  {
    id: 'coop', name: N_('同盟模拟'), en: 'ALLIANCE SIMULATION', icon: 'users',
    desc: N_('与至多 {n} 名博士组成同盟，共享干员池，联防协作抵御敌潮。'), params: { n: MAX_SEATS - 1 },
    points: [N_('1–{n} 名博士 · 可由 AI 队友补位'), N_('联防阶段 · 最终攻势合并生命值')], pointParams: { n: MAX_SEATS },
    // the hub's line above the entry on a short screen, where the whole line is wider than the entry (§35.51)
    pointShort: N_('1–{n} 名博士'),
  },
];

/**
 * Text for a difficulty card, preferring data/config.json.
 * @param {'solo'|'coop'} roomMode
 * @param {string} difficulty
 * @returns {{ code: string, desc: string, effects: string[], rounds: number, hidden: boolean, stageNote: string }}
 */
export function difficultyInfo(roomMode, difficulty) {
  const fallback = MODE_TEXT[roomMode === 'solo' ? 'single' : 'multi'][difficulty] || { code: '', desc: '', effects: [] };
  // modeIdFor() lower-cases the difficulty: never call it with a value the server did not validate.
  const m = DIFFICULTIES.includes(difficulty) ? getMode(modeIdFor(roomMode, difficulty)) : null;
  const effects = Array.isArray(m?.effectDescList)
    ? m.effectDescList.map((e) => String(e).replace(/^[·•・･\s]+/, '')).filter(Boolean)
    : fallback.effects.map((e) => t(e));
  const rounds = Number.isFinite(m?.lastRound) ? m.lastRound : roomMode === 'solo' && difficulty === 'FUNNY' ? 9 : 14;
  return {
    code: typeof m?.code === 'string' ? m.code : fallback.code,
    desc: typeof m?.desc === 'string' ? m.desc : t(fallback.desc),
    effects,
    rounds,
    hidden: difficulty !== 'FUNNY',
    stageNote: stageNote(Array.isArray(m?.stages) && m.stages.length ? m.stages : STAGE_POOL[difficulty]),
  };
}

/**
 * Text for one official mode of a laddered room mode (规程's 极速模拟 / 规程等级 n: data/config.json `modes[modeId]`), in
 * difficultyInfo's shape plus its own name, colour and difficulty (FAST, 极速模拟's, shows as 标准 where a difficulty is needed).
 * @param {string} modeId
 * @returns {{ name: string, color: string, difficulty: string, code: string, desc: string, effects: string[], rounds: number, hidden: boolean, stageNote: string, offBonds: string[] }}
 */
export function modeInfo(modeId) {
  const m = getMode(modeId) || {};
  const difficulty = DIFFICULTIES.includes(m.difficulty) ? m.difficulty : 'FUNNY';
  // the rounds / battlefield fallbacks of the difficulty (its desc and effects are the mode's own below: a laddered solo's
  // mode_single_funny is 极速模拟, whose 「时长较短的模拟训练」 is no 规程等级's)
  const base = difficultyInfo('coop', difficulty);
  const off = Array.isArray(m.inactiveBondIds) ? m.inactiveBondIds : [];
  return {
    ...base,
    name: typeof m.name === 'string' ? m.name : modeId,
    color: typeof m.color === 'string' && /^#?[0-9a-f]{6}$/i.test(m.color) ? (m.color.startsWith('#') ? m.color : `#${m.color}`) : DIFFICULTY_COLORS[difficulty],
    difficulty,
    code: typeof m.code === 'string' ? m.code : '',
    // its own text (规程等级5 追加更多盟约, 9 追加更多敌人 …), else the difficulty's general one — never another mode's own,
    // which names that mode's unlocks (险境模拟: 「解锁时可开放至【规程等级3】」)
    desc: typeof m.desc === 'string' && m.desc ? m.desc : t(MODE_TEXT.multi[difficulty]?.desc || ''),
    effects: Array.isArray(m.effectDescList) ? m.effectDescList.map((e) => String(e).replace(/^[·•・･\s]+/, '')).filter(Boolean) : [],
    rounds: Number.isFinite(m.lastRound) ? m.lastRound : base.rounds,
    hidden: Number.isFinite(m.hiddenRound),
    stageNote: stageNote(Array.isArray(m.stages) ? m.stages : []),
    offBonds: off.map((id) => data.lookup('bonds', id)?.name || id),
  };
}

const CODE_RE = new RegExp(`^[A-Z0-9]{${ROOM_CODE_LEN}}$`);
/**
 * Normalise user input into a room code: accepts a pasted invite link (`…?room=ABCD`), keeps
 * upper-cased alphanumerics and clamps to the code length.
 * @param {string} v
 * @returns {string}
 */
export function normalizeCode(v) {
  let s = String(v ?? '');
  const m = s.match(/[?&]room=([A-Za-z0-9]+)/);
  if (m) s = m[1];
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LEN);
}

/**
 * A handler that Preact binds as `onClick=${fn}` receives the click EVENT as its first argument, and a default
 * parameter only applies to `undefined` — so `fn(c = code)` would normalise the event target into a nonsense code
 * (`String(el)` → `"[object HTMLElement]"` → "OBJE"). Only a string is ever a code; anything else falls back to the
 * input field. Returns null when neither yields a well-formed code.
 * @param {unknown} arg the argument a handler was called with
 * @param {string} field the current input-field value
 * @returns {string|null}
 */
export function codeArg(arg, field) {
  const k = normalizeCode(typeof arg === 'string' ? arg : field);
  return CODE_RE.test(k) ? k : null;
}

/**
 * Room code from a deep link query string (`?room=CODE`), or null when absent/malformed.
 * Accepts ROOM_CODE_LEN..ROOM_CODE_LEN+2 alphanumerics (the protocol's join limit).
 * @param {string} search e.g. location.search
 * @returns {string|null}
 */
export function parseRoomParam(search) {
  try {
    const raw = new URLSearchParams(search || '').get('room');
    if (!raw) return null;
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z0-9]+$/.test(code)) return null;
    return code.length >= ROOM_CODE_LEN && code.length <= ROOM_CODE_LEN + 2 ? code : null;
  } catch {
    return null;
  }
}

/** Recently joined/created co-op room codes (most recent first). */
export function recentRooms() {
  const list = loadPref('recentRooms', []);
  return Array.isArray(list) ? list.filter((c) => typeof c === 'string' && CODE_RE.test(c)).slice(0, 4) : [];
}

/** @param {string} code */
export function rememberRoom(code, test = false) {
  if (!CODE_RE.test(code)) return;
  const recent = [code, ...recentRooms().filter((c) => c !== code)].slice(0, 4);
  const marks = loadPref('recentTestRooms', []);
  savePref('recentTestRooms', recent.filter(c => c === code ? test : Array.isArray(marks) && marks.includes(c)));
  savePref('recentRooms', recent);
}

/**
 * This browser's 「AI 队友最后选择」 (#995, §37.334; default off): the host's last switch that the server took in a room
 * (screens/room.js), the default of the next co-op room this browser creates.
 */
export const AI_LAST_PREF = 'lobby.aiPicksLast';

/**
 * Applies the remembered 「AI 队友最后选择」 to the room 创建同盟 has just made (#995, §37.334): an "on" goes out through
 * the room's own room.setAiPicksLast, so the server stays the authority (host-only, co-op only) and room.create keeps
 * its keys; a new room is off already, so "off" sends nothing. Only after this browser created a co-op room — never on
 * joining, a host handover or a later match of the same room, so a value set in the current room is never overridden
 * and nobody else's room changes. A refusal leaves the room off without a toast: the switch in ⚙ 同盟设置 shows the
 * room's state and the host can still turn it on.
 * @param {string} mode the mode of the room just created
 * @param {(t: string, fields: object) => Promise<unknown>} request net.request
 * @param {(key: string, fallback: boolean) => unknown} [load] store.js loadPref
 * @returns {Promise<boolean>} whether the server took the remembered "on"
 */
export function sendRememberedAiLast(mode, request, load = loadPref) {
  if (mode === 'solo' || load(AI_LAST_PREF, false) !== true) return Promise.resolve(false);
  return request('room.setAiPicksLast', { on: true }).then(() => true, () => false);
}

export async function joinKnown(type, key) {
  try { return await net.request(type, { code: key }); } catch (err) {
    if (err?.code !== ERR.TEST_CONFIRM) throw err;
    const text = type === 'room.spectate'
      ? t('这是测试房间，不计入任何记录。确认观战？')
      : t('这是测试房间，不计入任何记录。确认加入？');
    if (await confirmDialog({ title: t('测试'), text })) {
      return net.request(type, { code: key, testAck: true });
    }
  }
}

const FALLBACK_TIPS = [
  N_('联合模拟在选择策略时可以进行一次跳过'),
  N_('调度中心即使冻结，依然可以主动刷新'),
  N_('两件同名装备可以合成一件更强力的装备'),
  N_('只有达成完美作战的队友可以进行联防'),
];
const TIP_ROTATE_MS = 5000; // matchingTipRotateInterval

/** Rotating tactical tips (config.json `tips`, weighted list of { tip, weight }). */
function TipsPanel() {
  const cfg = getConfig();
  const fallback = FALLBACK_TIPS.map((x) => t(x));
  const tips = Array.isArray(cfg?.tips)
    ? cfg.tips.map((x) => (typeof x === 'string' ? x : x?.tip)).filter((x) => typeof x === 'string' && x)
    : fallback;
  const list = tips.length ? tips : fallback;
  const [idx, setIdx] = useState(() => Math.floor(Math.random() * list.length));
  useEffect(() => {
    const id = setInterval(() => setIdx((i) => i + 1), TIP_ROTATE_MS);
    return () => clearInterval(id);
  }, []);
  const i = ((idx % list.length) + list.length) % list.length;
  return html`<div class="tips brackets">
    <div class="tips__head">
      <${Icon} name="info" />
      <span>${t('作战提示')}</span>
      <${MicroLabel}>TACTICAL TIPS<//>
      <span class="tips__pager">
        <span class="tips__idx num">${String(i + 1).padStart(2, '0')}<span class="t-dim">/${String(list.length).padStart(2, '0')}</span></span>
        <button type="button" class="tips__nav" onClick=${() => setIdx(i - 1 + list.length)} aria-label=${t('上一条')}><${Icon} name="chevronLeft" /></button>
        <button type="button" class="tips__nav" onClick=${() => setIdx(i + 1)} aria-label=${t('下一条')}><${Icon} name="chevronRight" /></button>
      </span>
    </div>
    <p key=${i} class="tips__text">${list[i]}</p>
  </div>`;
}

/** The hand-drawn ring of the 已选定 stamp (two loose strokes). */
function StampRing() {
  return html`<svg class="pcard__ring" viewBox="0 0 120 100" aria-hidden="true" focusable="false">
    <path pathLength="1" d="M18 62C6 34 34 8 70 10c34 2 48 30 38 54-10 24-46 32-72 22C20 80 10 66 16 50" />
    <path pathLength="1" d="M30 20c22-14 62-12 78 10 12 18 4 44-16 54" />
  </svg>`;
}

/** A difficulty's rounds (+ 隐秘核心) and battlefields: on its card's meta line, and in the brief when the cards show only their names. */
function DifficultyRounds({ info }) {
  return [
    html`<span key="r"><b class="num">${info.rounds}</b> ${tc('rounds', '回合')}${info.hidden ? html` ${t('+ 隐秘核心')}` : null}</span>`,
    info.stageNote ? html`<span key="s" class="pcard__stage"><${Icon} name="rook" />${info.stageNote}</span>` : null,
  ];
}

/**
 * One difficulty of 选择模拟协议: name, text, effects, then code / rounds / 隐秘核心 / battlefields; the selected one slides
 * out with a glow in the difficulty's colour and the 已选定 stamp. `disabled`: shown, not chosen (a room's other doctors).
 */
function DifficultyCard({ roomMode, difficulty, selected, onSelect, disabled = false }) {
  const info = difficultyInfo(roomMode, difficulty);
  return html`<button type="button" class=${`pcard diff-card${selected ? ' is-on is-selected' : ''}`} style=${`--d-color:${DIFFICULTY_COLORS[difficulty]}`}
      disabled=${disabled} onClick=${() => onSelect(difficulty)} aria-pressed=${selected ? 'true' : 'false'}>
    <span class="pcard__glow" aria-hidden="true"></span>
    <span class="pcard__head">
      <${DifficultyIcon} difficulty=${difficulty} class="pcard__glyph" />
      <span class="pcard__name">${t(DIFFICULTY_NAMES[difficulty])}</span>
    </span>
    <span class="pcard__desc">${info.desc}</span>
    <span class="pcard__effects">${info.effects.map((e) => html`<span key=${e}>${e}</span>`)}</span>
    <span class="pcard__meta">
      ${info.code ? html`<span class="num">${info.code}</span>` : null}
      <${DifficultyRounds} info=${info} />
    </span>
    <span class="pcard__stamp" aria-hidden="true"><${StampRing} /><span class="pcard__tick"><${Icon} name="check" /></span><span class="pcard__ok">${t('已选定')}</span></span>
  </button>`;
}

/**
 * A laddered room mode's choice (规程's solo, instead of the four difficulty cards): 极速模拟 — its modes outside the ladder —
 * as a card, then 规程等级 1–20 as numbered cells in rows by difficulty, each row named and coloured by its difficulty.
 * `disabled`: shown, not chosen (a room's other doctors).
 */
function LadderList({ ladder, modeId, onMode, disabled = false }) {
  const side = ladder.filter((m) => !DIFFICULTIES.includes(m.difficulty));
  const rows = DIFFICULTIES.map((d) => ({ d, modes: ladder.filter((m) => m.difficulty === d) })).filter((r) => r.modes.length);
  const num = (m) => /(\d+)$/.exec(m.name)?.[1] ?? m.code;
  return html`<div class="ladder" data-testid="proto-ladder">
    ${side.map((m) => { const info = modeInfo(m.id); return html`<button key=${m.id} type="button" class=${`pcard diff-card ladder__side${m.id === modeId ? ' is-on is-selected' : ''}`}
        style=${`--d-color:${info.color}`} disabled=${disabled} onClick=${() => onMode(m.id)} aria-pressed=${m.id === modeId ? 'true' : 'false'} data-mode=${m.id}>
      <span class="pcard__glow" aria-hidden="true"></span>
      <span class="pcard__head"><span class="pcard__name">${info.name}</span></span>
      <span class="pcard__desc">${info.desc}</span>
      <span class="pcard__meta">${info.code ? html`<span class="num">${info.code}</span>` : null}<${DifficultyRounds} info=${info} /></span>
      <span class="pcard__stamp" aria-hidden="true"><${StampRing} /><span class="pcard__tick"><${Icon} name="check" /></span><span class="pcard__ok">${t('已选定')}</span></span>
    </button>`; })}
    <div class="ladder__grid" role="group" aria-label=${t('规程等级')}>
      ${rows.map(({ d, modes }) => html`<div key=${d} class="ladder__row" style=${`--d-color:${DIFFICULTY_COLORS[d]}`}>
        <span class="ladder__tier"><${DifficultyIcon} difficulty=${d} />${t(DIFFICULTY_NAMES[d])}</span>
        <span class="ladder__cells">${modes.map((m) => html`<button key=${m.id} type="button" class=${`ladder__cell num${m.id === modeId ? ' is-on' : ''}`}
            disabled=${disabled} onClick=${() => onMode(m.id)} aria-pressed=${m.id === modeId ? 'true' : 'false'} title=${`${m.name} · ${m.code}`} data-mode=${m.id}>${num(m)}</button>`)}</span>
      </div>`)}
    </div>
  </div>`;
}

/**
 * How much 选择模拟协议's cards show on a screen taller than 520 px (§35.18's leftover there: at 大 / 特大, in a small
 * window or a long language the four cards ran under 开始独立模拟, 终极模拟 out of view, even at 小 in 16:9 by a few px):
 * the first level at which they fit their column — 'full' (the name, the description, the effects, the rounds), 'brief'
 * (the description only in the brief at the left, where the chosen difficulty's already is), 'names' (a line each, as on
 * a phone; the brief adds the chosen difficulty's effects and rounds). A list that still does not fit scrolls.
 * `overflows(level)` lays the cards out at that level and says whether they spill. [ASSUMED] the levels and their order
 */
export const CARD_FIT_LEVELS = ['full', 'brief', 'names'];
export function pickCardFit(overflows) {
  return CARD_FIT_LEVELS.find((level) => !overflows(level)) || CARD_FIT_LEVELS[CARD_FIT_LEVELS.length - 1];
}

/**
 * Sets 选择模拟协议's `data-fit` (pickCardFit; css/screens/lobby.css) before the screen paints: at every render (a new
 * difficulty, language or label), when the list's box changes (the window, 文字大小 through the header and the button) and
 * whenever a font finishes loading (a web font that arrives late — after a resize, say — makes the lines taller). A level
 * only changes what the cards show, never the list's box, so measuring cannot loop.
 */
function ProtoFit() {
  const ref = useRef(null);
  const fit = () => {
    const body = ref.current?.closest('.proto__body');
    const list = body?.querySelector('.proto-list');
    if (!list) return;
    body.dataset.fit = pickCardFit((level) => { body.dataset.fit = level; return list.scrollHeight > list.clientHeight + 1; });
  };
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    const list = ref.current?.closest('.proto__body')?.querySelector('.proto-list');
    if (!list) return undefined;
    let live = true;
    const refit = () => { if (live) fit(); };
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(refit) : null;
    ro?.observe(list);
    const fonts = document.fonts;
    fonts?.ready?.then(refit);
    fonts?.addEventListener?.('loadingdone', refit);
    return () => { live = false; ro?.disconnect(); fonts?.removeEventListener?.('loadingdone', refit); };
  }, []);
  return html`<i ref=${ref} class="proto__fit" hidden></i>`;
}

/**
 * One of the two entries at the bottom right of the hub (独立模拟 / 同盟模拟), with its line above it: opens its dialog.
 * `timePoint` (the solo card only): the version's time rule after 「1 名博士」. Absent, the markup is today's — the
 * co-op card's long/short pair, or the solo card's single line. `timeShort` replaces the phone line; absent, the phone
 * keeps points[0] (「1 名博士」).
 */
export function HubEntry({ card, onOpen, timePoint = null, timeShort = null }) {
  const line = timePoint
    ? html`<span class="hub-entry__long">${t(card.points[0], card.pointParams)} · ${t(timePoint)}</span><span class="hub-entry__short">${timeShort ? t(timeShort) : t(card.points[0], card.pointParams)}</span>`
    : card.pointShort
      ? html`<span class="hub-entry__long">${t(card.points[0], card.pointParams)}</span><span class="hub-entry__short">${t(card.pointShort, card.pointParams)}</span>`
      : t(card.points[0], card.pointParams);
  return html`<div class="hub-entry-wrap">
    <span class="hub-entry__group"><${Icon} name=${card.icon} />${line}</span>
    <button type="button" class=${`mode-card hub-entry hub-entry--${card.id}`} data-mode=${card.id} onClick=${() => onOpen(card.id)}
        title=${t(card.desc, card.params)}>
      <span class="hub-entry__icon" aria-hidden="true"><${Icon} name=${card.icon} /></span>
      <span class="hub-entry__en">${card.en}</span>
      <span class="hub-entry__name">${t(card.name)}</span>
      <span class="hub-entry__corner" aria-hidden="true"></span>
    </button>
  </div>`;
}

/** The official bottom-right switch's remembered half (`sp.pref.lobby.simKind`): 联合模拟 at first, as the recording opens. */
export const SIM_KIND_PREF = 'lobby.simKind';

/**
 * 规程's two entries at the bottom right after the official lobby (owner recording 2026-11-30, video 1 0:00 and
 * 2:58–3:00), outside 设置「经典界面」: the 个人模拟 | 联合模拟 switch (remembered in this browser, SIM_KIND_PREF) above two
 * slabs — 个人模拟: 极速模拟 (the picker with its one row) and 独立模拟 (the picker at the remembered 规程等级); 联合模拟:
 * 同盟模拟 (选择同盟方式, as today) and 搜寻队友 (the co-op picker; this remake searches for no players, so its 开始搜寻 creates
 * the room and fills the empty seats with AI teammates: fillAiSeats [ASSUMED]). `onOpen` gets 'fast' | 'solo' | 'ally' |
 * 'search'. ui/regulationLobby.js draws the switch and the slabs.
 * @param {{ sim: 'solo' | 'coop', onSim: (v: 'solo' | 'coop') => void, onOpen: (k: string) => void }} props
 */
export function RegulationEntries({ sim, onSim, onOpen }) {
  const solo = sim === 'solo';
  // (an alphabetic script sets the slabs' names smaller: 「Simulation」 is ~5.5em, the slab's name keeps ~4.3em)
  return html`<section class="hub-entries hub-entries--reg" aria-label=${t('模拟方式')} data-sim=${sim} data-script=${scriptOf(t('卫戍协议'))}>
    <${RegSimSwitch} value=${sim} onChange=${onSim} labels=${{ solo: tc('simKind', '个人模拟'), coop: tc('simKind', '联合模拟'), group: t('模拟方式') }} />
    <div class="reg-slabs" key=${sim}>
      ${solo ? html`<${RegSlab} kind="fast" name=${t('极速模拟')} onClick=${() => onOpen('fast')} />` : html`<${RegSlab} kind="ally" name=${t('同盟模拟')} mode="coop" onClick=${() => onOpen('ally')} />`}
      ${solo ? html`<${RegSlab} kind="solo" name=${t('独立模拟')} primary=${true} mode="solo" onClick=${() => onOpen('solo')} />`
        : html`<${RegSlab} kind="search" name=${t('搜寻队友')} primary=${true} onClick=${() => onOpen('search')} />`}
    </div>
  </section>`;
}

/**
 * The hub's top-left 成就统计 card (#643's, from the event video) — the lobby's statistics entry: a dusk scene with the
 * emblem, the trophy medal and count, and the label strip with the LV, all from this browser's records (ui/stats.js
 * peekStatsRecords, read only; no account). The LV is counted as the settlement counts it (screens/settle.js
 * levelProgress), the trophies as the window it opens counts them (ui/stats.js aggregateStats, the same number as its
 * 获得奖杯 and 统计数据's). Read again whenever 统计数据 closes (an import or 清空 there changes them). Opens the 成就统计
 * window (screens/stats.js AchievementDialog; its 查看完整统计 opens 统计数据).
 */
function AchievementCard({ onOpen }) {
  useData('config'); useData('assets');
  const cfg = data.get('config');
  const statsOpen = useStatsOpen();
  // the LV of the season shown (DESIGN §35.23: 第一期's records count toward 第一期's levels)
  const season = useStore((s) => seasonOf(lobbyVersion(s)));
  const { prog, trophies } = useMemo(() => {
    const records = recordsOfSeason(peekStatsRecords(), season);
    return { prog: levelProgress(records, { counted: false, rewards: cfg?.rewards }), trophies: aggregateStats(records).trophies };
  }, [cfg, statsOpen, season]);
  const lv = levelOf(prog.before, cfg?.rewards?.milestones);
  const medal = trophyMedalOf(trophies, cfg?.trophies?.medals);
  return html`<button type="button" class="hub-ach" onClick=${onOpen} title=${t('成就统计（本机记录）')}>
    <span class="hub-ach__scene" aria-hidden="true">
      <svg class="hub-ach__land" viewBox="0 0 320 110" preserveAspectRatio="none">
        <defs><linearGradient id="hubAchSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#2a2114" /><stop offset=".5" stop-color="#b8741c" /><stop offset="1" stop-color="#f0a636" /></linearGradient></defs>
        <rect width="320" height="110" fill="url(#hubAchSky)" />
        <path d="M0 110V80l28-12 22 9 34-27 27 18 30-13 41 23 27-11 31 17 33-21 47 25V110z" fill="#3a2a16" />
        <path d="M0 110V94l46-11 41 8 50-15 44 13 50-9 40 11 49-7V110z" fill="#18120b" />
        <path d="M262 110V70M262 80l-9-8M262 76l8-7M262 86l10-6" stroke="#18120b" stroke-width="2.5" fill="none" />
      </svg>
      <span class="hub-ach__mark"><${Emblem} /></span>
      <span class="hub-ach__rank">
        <${Img} src=${medal ? medalIconUrl(data.get('assets'), medal.iconId) : null} class="hub-ach__medal" fallback=${html`<${Icon} name="rook" />`} />
        <small><${Icon} name="crown" /><b class="num">${trophies}</b></small>
      </span>
    </span>
    <span class="hub-ach__label">
      <${AchBadge} class="hub-ach__badge" />
      <span>${t('成就统计')}</span><b class="hub-ach__lv num">LV.${lv.lv}</b>
    </span>
  </button>`;
}

/** The 成就统计 label's badge (original drawing). */
function AchBadge({ class: cls }) {
  return html`<svg class=${cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 3h14v12l-7 6-7-6zm4 5v2h2V8zm4 0v2h2V8zm-4.5 4.2a4.5 4.5 0 0 0 7 0l-1.3-1a3 3 0 0 1-4.4 0z" fill-rule="evenodd" /></svg>`;
}

/**
 * 成就统计 on short screens (≤ 520 px tall, a phone in landscape), where the left column with the card gives way: a plate
 * under S.W.E.E.P. and 干员调配 that opens the same window, so the lobby keeps its statistics entry there too [ASSUMED: a
 * remake layout for small screens; css/screens/lobby.css shows it only then].
 */
function AchievementPlate({ onOpen }) {
  return html`<button type="button" class="hub-plate hub-plate--ach" onClick=${onOpen} title=${t('成就统计（本机记录）')}>
    <span class="hub-plate__glyph"><${AchBadge} /></span>
    <span class="hub-plate__label">${t('成就统计')}</span>
  </button>`;
}

/** A tile of the hub's left column (密钥加入). */
function HubTile({ icon, label, en, onClick, class: cls = '' }) {
  return html`<button type="button" class=${`hub-tile ${cls}`} onClick=${onClick}>
    <span class="hub-tile__icon" aria-hidden="true"><${Icon} name=${icon} /></span>
    <span class="hub-tile__text"><span class="hub-tile__label">${label}</span><span class="hub-tile__en">${en}</span></span>
  </button>`;
}

/** Crossed blades in a hexagon: the S.W.E.E.P. plate's glyph (original drawing). */
function SweepGlyph() {
  return html`<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <path d="M16 2.5 27.7 9.2v13.6L16 29.5 4.3 22.8V9.2z" fill="none" stroke="currentColor" stroke-width="1.5" />
    <path d="M9 9l12.5 12.5M23 9 10.5 21.5" stroke="currentColor" stroke-width="2.2" />
    <path d="M19.2 23.8l4.6-4.6M8.2 19.2l4.6 4.6M21.6 21.6l2.2 2.2M10.4 21.6l-2.2 2.2" stroke="currentColor" stroke-width="1.8" />
  </svg>`;
}

/** S.W.E.E.P.报告: a light plate with bracket marks; opens the report (screens/sweep.js). */
function SweepPlate({ onClick }) {
  return html`<button type="button" class="hub-plate hub-plate--sweep lobby-sweep" onClick=${onClick} title=${t('S.W.E.E.P.报告：盟约、策略与敌方资料')}>
    <span class="hub-plate__glyph"><${SweepGlyph} /></span>
    <span class="hub-plate__label">${t('S.W.E.E.P.报告')}</span>
    <span class="hub-plate__tag">REPORT</span>
  </button>`;
}

/**
 * The event's lobby backdrop: its night map giving way to the dusk dunes on a 20 s cycle, as the recording of the
 * official event shows it (ui/allianceScene.js; still under reduced motion). Until those sprites have loaded — a
 * listed URL whose file fails never counts — the entry's glow (`entry/entry_bkg_01`) and Rhodes Island hologram
 * (`entry/entry_bkg_02`) over a dark field with a faint grid; without the art pack only the field and the grid.
 */
function HubBackdrop({ season = null }) {
  const alliance = useLobbyArt();
  return html`<div class="hub-bg" aria-hidden="true">
    ${season === REGULATION ? html`<${RegulationBackdrop} />` : alliance ? html`<${AllianceBackdrop} />` : html`
    <${Sprite} k="entry/entry_bkg_01" class="hub-bg__glow" />
    <${Sprite} k="entry/entry_bkg_02" class="hub-bg__ship" />
    <span class="hub-bg__grid"></span>`}
    <${LobbyScene} />
    <${OwnBackdrop} />
  </div>`;
}

/** The radar rings behind the emblem (original drawing; the sweep stops under 减少动态效果). */
function HubRadar() {
  return html`<div class="hub-radar" aria-hidden="true">
    <svg viewBox="-240 -240 480 480">
      <circle r="92" /><circle r="152" /><circle class="hub-radar__ticks" r="214" />
      <path d="M-236 0H-176M176 0H236M0 -236V-176M0 176V236" />
    </svg>
    <i class="hub-radar__sweep"></i>
  </div>`;
}

/**
 * 规程's emblem and title: the official raised-fist season logo in the radar (recoloured red), the glowing РЕГЛАМЕНТ
 * wordmark above and the official 「卫戍协议【规程】」 title lockup — in a Chinese script; elsewhere the title as text in the
 * same frame. Without the local-client art: the dot emblem and text.
 */
function RegulationTitle() {
  const version = useStore(lobbyVersion);
  const art = (name) => localAsset(REGULATION_ART, name);
  const chinese = scriptOf(t('卫戍协议')) !== 'alphabetic' && /^zh/i.test(document.documentElement.lang || 'zh');
  const [logo, word, lockup] = [art('entry_anim_season_logo') || art('entry_anim_season_logo_2'), art('entry_anim_season_logo_text_2'), art('common_title')];
  return html`<div class="hub-center hub-center--reg">
    <div class="hub-center__mark"><${HubRadar} />${logo ? html`<img class="hub-center__logo hub-center__fist" src=${logo} alt="" />` : html`<${Emblem} />`}</div>
    ${word ? html`<img class="hub-reg__word" src=${word} alt="РЕГЛАМЕНТ · STRONGHOLD PROTOCOL REGULATION" />` : html`<div class="hub-reg__wordtext" lang="ru">РЕГЛАМЕНТ</div>`}
    ${chinese && lockup ? html`<h1 class="hub-reg__lockup"><img src=${lockup} alt=${t('卫戍协议·规程')} /></h1>`
      : html`<h1 class="hub-center__title hub-reg__title"><span class="hub-reg__brk">[</span>${t('卫戍协议·规程')}<span class="hub-reg__brk">]</span></h1>`}
    <div class="hub-center__ver" data-testid="hub-version">· ${versionLabel(version)}</div>
  </div>`;
}

/** The emblem (official `entry/season_logo`, the title's dot emblem without the art pack) in its radar, and the title. */
function HubTitle({ season = null }) {
  if (season === REGULATION) return html`<${RegulationTitle} />`;
  // a title in an alphabetic script (English …) is set like the title screen's: no wordmark above it, ": " between
  const alphabetic = scriptOf(t('卫戍协议')) === 'alphabetic';
  // another official version (DESIGN §35.23): its name under the title
  const version = useStore(lobbyVersion);
  return html`<div class="hub-center">
    <div class="hub-center__mark"><${HubRadar} /><${Sprite} k="entry/season_logo" class="hub-center__logo" fallback=${html`<${Emblem} />`} /></div>
    ${alphabetic ? null : html`<div class="hub-center__en">STRONGHOLD PROTOCOL <b>ALLIANCE</b></div>`}
    <h1 class=${`hub-center__title${alphabetic ? ' hub-center__title--latin' : ''}`}>${t('卫戍协议')}<span>${alphabetic ? ': ' : '：'}</span><em>${t('盟约')}</em></h1>
    ${version !== DEFAULT_VERSION ? html`<div class="hub-center__ver" data-testid="hub-version">· ${versionLabel(version)}</div>` : null}
  </div>`;
}

/** File names of the official 选择模拟协议 pictures (assets `modeChoice/<name>_rhodes_island`). */
const PROTOCOL_ART = { FUNNY: 'funny', NORMAL: 'normal', HARD: 'hard', ABYSS: 'abyss' };

/** The selected difficulty's scene (ui/protocolScene.js): the official picture on the drawn grid, squares and cable. */
function ProtocolArt({ difficulty, season = null }) {
  useData('assets', 'local');
  // 规程: its season key art (the 乌萨斯 monument) where 盟约 shows Rhodes Island's 选择模拟协议 picture, when extracted
  const reg = season === REGULATION ? localAsset(REGULATION_ART, 'bg_season_on') : null;
  if (reg) return html`<div class="proto-reg-art" data-difficulty=${difficulty}><img src=${reg} alt="" /></div>`;
  return html`<${ProtocolScene} difficulty=${difficulty} art=${uiUrl(data.get('assets'), `modeChoice/${PROTOCOL_ART[difficulty]}_rhodes_island`)} />`;
}

/** The ‹ + dotted rook plate at the top left of the full-screen dialogs: back to the hub (or the dialog below). */
function BackPlate({ onClick, class: cls = '' }) {
  return html`<button type="button" class=${`proto-back ${cls}`} onClick=${onClick} title=${t('返回')} aria-label=${t('返回')}>
    <${Icon} name="chevronLeft" /><span class="proto-back__home"><${Icon} name="rook" /></span>
  </button>`;
}

/**
 * 选择模拟协议 (laid out after the event's second screen): full screen — the selected difficulty's official picture and
 * brief at the left, the four difficulty cards down the right (the chosen one slides out with the 已选定 stamp), the hint
 * and 开始独立模拟 below them (with the test-room box while the server runs in test mode). The project's Modal (focus
 * trap, Esc, focus restored) styled to fill the screen. The lobby opens it for 独立模拟 only (a co-op room is created
 * from 选择同盟方式 and its difficulty changed in the room); the room (screens/room.js) opens it with `action` / `hint`
 * replacing the button's label and the hint (the host's 确认), or `readOnly` — the cards shown, not chosen, and no
 * button (the other doctors: the host chooses). `official`: 规程 outside 设置「经典界面」 — the official 请选择模拟难度
 * instead (RegulationProtocol, the same props).
 */
export function ProtocolSelect(props) {
  if (props.official) return html`<${RegulationProtocol} ...${props} />`;
  return ClassicProtocol(props);
}

function ClassicProtocol({ roomMode, difficulty, onDifficulty, onClose, onCreate, busy, online, testMode, asTest, onTest, action = null, hint = null, readOnly = false,
  difficulties = DIFFICULTIES, loading = false, failed = false, soloTime = null, ladder = null, modeId = null, onMode = null, season = null }) {
  const card = MODE_CARDS.find((c) => c.id === roomMode) || MODE_CARDS[0];
  // a laddered room mode (规程's solo): the chosen official mode names, colours and describes the brief
  const mode = ladder && modeId ? modeInfo(modeId) : null;
  const info = mode || difficultyInfo(roomMode, difficulty);
  if (mode) difficulty = mode.difficulty;
  const label = action || (roomMode === 'solo' ? t('开始独立模拟') : t('创建同盟'));
  return html`<${Modal} open=${true} onClose=${onClose} class="proto" veilClass="proto-veil">
    <div class="proto__body" style=${`--d-color:${mode ? mode.color : DIFFICULTY_COLORS[difficulty]}`} data-difficulty=${difficulty} data-mode=${roomMode} data-season=${season}>
      <div class="proto__bg" aria-hidden="true"></div>
      <${ProtoFit} />
      <header class="proto-top">
        <${BackPlate} onClick=${onClose} class="proto__back" />
        <div class="proto-title">
          <h2 class="modal__title">${t('选择模拟协议')}</h2>
          <span class="proto-title__mode"><${Icon} name=${card.icon} />${t(card.name)}<i>${card.en}</i></span>
        </div>
      </header>
      <div class="proto-body">
        <section class="proto-stage">
          <div key=${difficulty} class="proto__pic"><${ProtocolArt} difficulty=${difficulty} season=${season} /></div>
          <div class="proto-brief">
            <span class="proto-brief__code num">${info.code}</span>
            <b class="proto-brief__name">${mode ? mode.name : t(DIFFICULTY_NAMES[difficulty])}</b>
            <p>${info.desc}</p>
            ${mode?.offBonds.length ? html`<p class="proto-brief__off" data-testid="proto-off-bonds">${t('本模式未载入的盟约：{names}', { names: mode.offBonds.join('、') })}</p>` : null}
            <div class="proto-brief__more" data-testid="proto-brief-more">
              <span class="proto-brief__effects">${info.effects.map((e) => html`<span key=${e}>${e}</span>`)}</span>
              <span class="proto-brief__meta"><${DifficultyRounds} info=${info} /></span>
            </div>
          </div>
        </section>
        <section class="proto-side">
          <div class="proto-list" role="group" aria-label=${t('模拟难度')} aria-busy=${loading ? 'true' : 'false'}>
            ${failed ? html`<p class="proto-list__wait is-failed" data-testid="proto-failed"><${Icon} name="warn" />${t('版本数据校验失败')}
                <${Button} size="sm" variant="secondary" data-testid="proto-retry" onClick=${retryContentSet}>${t('重试')}<//></p>`
              : loading ? html`<p class="proto-list__wait" data-testid="proto-loading"><${Spinner} size="sm" />${t('正在载入版本数据…')}</p>` : null}
            ${ladder ? html`<${LadderList} ladder=${ladder} modeId=${modeId} onMode=${onMode || (() => {})} disabled=${readOnly || loading} />`
              : difficulties.map((d) => html`<${DifficultyCard} key=${d} roomMode=${roomMode} difficulty=${d} selected=${difficulty === d} onSelect=${onDifficulty} disabled=${readOnly || loading} />`)}
          </div>
          ${readOnly ? html`<div class="proto-foot proto-foot--ro">
            <p class="proto-hint proto-hint--ro"><${Icon} name="info" />${hint || t('由创建者选择')}</p>
          </div>` : html`<div class="proto-foot create-box">
            ${soloTime && !readOnly ? html`<label class="create-box__test" data-testid="solo-unlimited">
              <input type="checkbox" role="switch" checked=${soloTime.on} onChange=${(e) => soloTime.onToggle(e.target.checked)} />
              <span>${t('不限时')}</span>
              <em class="t-dim">${t('关闭本局休整与机变的计时。官方为休整期每轮 300 秒、机变 150 秒。')}</em>
            </label>` : null}
            ${testMode ? html`<label class="create-box__test" data-testid="create-test">
              <input type="checkbox" checked=${asTest} onChange=${(e) => onTest(e.target.checked)} />
              <span>${t('测试房间')}</span>
              <em class="t-dim">${t('不计入战绩。房间会标明「测试」，只有房主能使用测试指令。')}</em>
            </label>` : null}
            <p class="proto-hint">
              ${online
                ? hint ?? (roomMode === 'solo' ? t('创建后即可开始模拟') : t('创建后可邀请好友或添加 AI 队友'))
                : html`<${Spinner} size="sm" label="CONNECTING" /> ${t('正在连接服务器…')}`}
            </p>
            <button type="button" class="proto-start" disabled=${!online || busy === 'create' || loading} aria-busy=${busy === 'create' ? 'true' : 'false'} onClick=${onCreate}>
              <span class="proto-start__mark" aria-hidden="true"><span class="proto-start__rook"><i>[</i><${Icon} name="rook" /><i>]</i></span><small>STRONGHOLD<br />PROTOCOL</small></span>
              <span class="proto-start__label">${busy === 'create' ? html`<${Spinner} size="sm" />` : null}${label}</span>
              <span class="proto-start__deco" aria-hidden="true"></span>
            </button>
          </div>`}
        </section>
      </div>
    </div>
  <//>`;
}

/**
 * The rows of 请选择模拟难度, top-down as the official list runs them: a laddered solo's 规程等级 n from the highest down
 * to 1, then its modes outside the ladder (极速模拟; the lobby's own 极速模拟 entry passes that row alone); a room mode
 * with one mode per difficulty (规程's co-op) its offered difficulties 终极 → 标准 — 入门协议 (`mode_training_2`, type
 * LOCAL, `inScope` false) is no room mode of this remake and has no row. Each row: `id` (the mode id, or the difficulty),
 * `name`, `color`, `difficulty` (its glyph and battlefield: 极速模拟 keeps its FAST), `code` and `info` (difficultyInfo's
 * shape, modeInfo's for a laddered mode).
 * @param {'solo' | 'coop'} roomMode @param {any[] | null} ladder @param {string[]} difficulties
 */
export function regRows(roomMode, ladder, difficulties) {
  if (ladder) {
    const levels = ladder.filter((m) => DIFFICULTIES.includes(m.difficulty)).sort((a, b) => (b.sortId ?? 0) - (a.sortId ?? 0));
    const side = ladder.filter((m) => !DIFFICULTIES.includes(m.difficulty));
    return [...levels, ...side].map((m) => {
      const info = modeInfo(m.id);
      return { id: m.id, name: info.name, color: info.color, difficulty: typeof m.difficulty === 'string' ? m.difficulty : info.difficulty, code: info.code, info };
    });
  }
  return DIFFICULTIES.filter((d) => difficulties.includes(d)).reverse().map((d) => {
    const info = difficultyInfo(roomMode, d);
    return { id: d, name: t(DIFFICULTY_NAMES[d]), color: DIFFICULTY_COLORS[d], difficulty: d, code: info.code, info };
  });
}

/**
 * Keeps 请选择模拟难度's chosen row in the middle of its list: at once when the dialog opens, smoothly after each choice
 * (at once under 减少动态效果). The list's spacers (css .rp-list::before / ::after) let the first and last rows reach the
 * middle, where the official list holds its 「当前选择」.
 */
function RegListFocus({ at }) {
  const ref = useRef(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const list = ref.current?.parentElement?.querySelector('.rp-list');
    const row = list?.querySelectorAll('.rp-row')[at];
    if (!list || !row) return;
    const top = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
    const still = first.current || !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    first.current = false;
    if (typeof list.scrollTo === 'function') list.scrollTo({ top, behavior: still ? 'auto' : 'smooth' });
    else list.scrollTop = top;
  }, [at]);
  return html`<i ref=${ref} class="rp-focus" hidden></i>`;
}

/** The official start plate's check box (drawn after the recording). */
const START_CHECK = html`<svg viewBox="0 0 40 44" aria-hidden="true" focusable="false"><rect x="3" y="3" width="34" height="32" rx="5" fill="none" stroke="currentColor" stroke-width="3.6" />
  <path d="M11 18l7 7 12-13" fill="none" stroke="currentColor" stroke-width="4.2" /><path d="M6 41h28" stroke="currentColor" stroke-width="3" /></svg>`;

/**
 * 请选择模拟难度 — 规程's difficulty picker after the official screen (owner recording 2026-11-30, video 1: 3:01–3:16 solo,
 * 4:44–4:57 co-op), for ProtocolSelect's `official`: the title and its mark at the top right; the battlefield hologram in
 * the selected row's colour at the left (ui/regulationLobby.js RegHolo); a free-scrolling list at the right, one row per
 * mode (its glyph, the crosshair pair and its name in its colour, its code under the name), the selected row a wide
 * banner in its colour with 「当前选择」 beside it and the rows above it — the harder ones — grey, as the recording draws
 * them; the bottom bar: the selected mode's glyph and name, this remake's facts of it (rounds and 隐秘核心, the
 * battlefields, its description and the bonds it leaves out; the official 认证获取效率 / 模拟强度 / 奖杯获取效率 are not
 * numbers of this remake and are left out) and the teal start plate (`confirm_btn_bg` when the local client has it). The
 * project's Modal (focus trap, Esc, focus restored); the rows are a radio group (↑ / ↓ / Home / End choose — the chosen
 * row has the focus when the dialog opens —, Tab reaches the plate). ProtocolSelect's props: `ladder` / `modeId` /
 * `onMode` for a laddered solo, else `difficulties` / `difficulty` / `onDifficulty`; the room's `action` / `hint` /
 * `readOnly`; `note`: the line above the plate (搜寻队友's AI teammates). [ASSUMED: every size and colour, eyeballed from
 * the recording]
 */
export function RegulationProtocol({ roomMode, difficulty, onDifficulty, onClose, onCreate, busy, online, testMode = false, asTest = false, onTest = () => {},
  action = null, hint = null, readOnly = false, difficulties = DIFFICULTIES, loading = false, failed = false, soloTime = null, ladder = null, modeId = null,
  onMode = null, season = null, note = null }) {
  const rows = regRows(roomMode, ladder, difficulties);
  const selId = ladder ? (rows.some((r) => r.id === modeId) ? modeId : rows[0]?.id ?? null) : difficulty;
  const at = Math.max(0, rows.findIndex((r) => r.id === selId));
  const sel = rows[at] || null;
  const info = sel?.info || difficultyInfo(roomMode, difficulty);
  const glyph = sel?.difficulty || difficulty;
  const color = sel?.color || DIFFICULTY_COLORS[difficulty] || DIFFICULTY_COLORS.FUNNY;
  const pick = (id) => { if (ladder) onMode?.(id); else onDifficulty?.(id); };
  const step = (e, i) => {
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    const next = rows[Math.min(rows.length - 1, Math.max(0, to))];
    if (!next || next.id === rows[i]?.id) return;
    pick(next.id);
    e.currentTarget.parentElement?.querySelector(`.rp-row[data-mode="${next.id}"]`)?.focus();
  };
  const label = action || (roomMode === 'solo' ? t('开始模拟') : t('开始搜寻'));
  const sceneD = DIFFICULTIES.includes(glyph) ? glyph : 'FUNNY';
  const goArt = localAsset(OUTER, 'confirm_btn_bg');
  const off = sel?.info?.offBonds || [];
  return html`<${Modal} open=${true} onClose=${onClose} class="proto proto--reg" veilClass="proto-veil">
    <div class="proto__body rp" style=${`--d-color:${color}`} data-difficulty=${glyph} data-mode=${roomMode} data-season=${season} data-look="official"
      data-script=${scriptOf(t('卫戍协议'))} data-testid="reg-picker">
      <div class="rp-bg" aria-hidden="true"><span class="rp-bg__mark">RHODES<br />ISLAND</span></div>
      <header class="proto-top rp-top">
        <${BackPlate} onClick=${onClose} class="proto__back" />
        <div class="rp-title"><h2 class="modal__title">${t('请选择模拟难度')}</h2><${ModeChoiceIcon} /></div>
      </header>
      <div class="rp-main">
        <section class="rp-stage" aria-hidden="true">
          <div key=${`${glyph}:${color}`} class="rp-stage__pic"><${RegHolo} difficulty=${glyph}
            fallbackArt=${uiUrl(data.get('assets'), `modeChoice/${PROTOCOL_ART[sceneD]}_rhodes_island`)} /></div>
        </section>
        <section class="rp-side">
          ${failed ? html`<p class="proto-list__wait rp-wait is-failed" data-testid="proto-failed"><${Icon} name="warn" />${t('版本数据校验失败')}
              <${Button} size="sm" variant="secondary" data-testid="proto-retry" onClick=${retryContentSet}>${t('重试')}<//></p>`
            : loading ? html`<p class="proto-list__wait rp-wait" data-testid="proto-loading"><${Spinner} size="sm" />${t('正在载入版本数据…')}</p>` : null}
          <div class="rp-list" role="radiogroup" aria-label=${t('模拟难度')} aria-busy=${loading ? 'true' : 'false'} data-testid="proto-list">
            ${rows.map((r, i) => html`<button key=${r.id} type="button" role="radio" class=${`rp-row${i === at ? ' is-on' : ''}${i < at ? ' is-above' : ''}`}
                style=${`--d-color:${r.color}`} data-mode=${r.id} data-difficulty=${r.difficulty} aria-checked=${i === at ? 'true' : 'false'}
                tabIndex=${i === at ? 0 : -1} disabled=${readOnly || loading} data-autofocus=${i === at ? '' : undefined}
                title=${r.code ? `${r.name} · ${r.code}` : r.name} onClick=${() => pick(r.id)} onKeyDown=${(e) => step(e, i)}>
              ${i === at ? html`<span class="rp-row__tag" aria-hidden="true">${t('当前选择')}</span>` : null}
              <span class="rp-row__icon"><${RegModeGlyph} kind=${r.difficulty} /></span>
              <${RegCrosshair} />
              <span class="rp-row__text"><span class="rp-row__name">${r.name}</span>${r.code ? html`<span class="rp-row__code num">${r.code}</span>` : null}</span>
            </button>`)}
          </div>
          <${RegListFocus} at=${at} />
        </section>
      </div>
      <footer class="rp-bar">
        <div class="rp-bar__mode">
          <span class="rp-bar__icon"><${RegModeGlyph} kind=${glyph} /></span>
          <b class="rp-bar__name">${sel ? sel.name : t(DIFFICULTY_NAMES[difficulty] || DIFFICULTY_NAMES.FUNNY)}</b>
        </div>
        <div class="rp-bar__info" data-testid="proto-brief-more">
          <div class="rp-bar__facts">
            <span class="rp-fact"><b class="rp-fact__num num">${info.rounds}</b><span class="rp-fact__k">${tc('rounds', '回合')}${info.hidden ? html`<em>${t('+ 隐秘核心')}</em>` : null}</span></span>
            ${info.stageNote ? html`<span class="rp-fact rp-fact--stage"><${Icon} name="rook" /><span class="rp-fact__k">${info.stageNote}</span></span>` : null}
          </div>
          ${info.desc ? html`<p class="rp-bar__desc">${info.desc}</p>` : null}
          ${off.length ? html`<p class="rp-bar__off" data-testid="proto-off-bonds" title=${t('本模式未载入的盟约：{names}', { names: off })}>${t('本模式未载入的盟约：{names}', { names: off })}</p>` : null}
        </div>
        ${readOnly ? html`<p class="proto-hint proto-hint--ro rp-bar__ro"><${Icon} name="info" />${hint || t('由创建者选择')}</p>` : html`<div class="rp-bar__go">
          ${soloTime ? html`<label class="create-box__test rp-bar__opt" data-testid="solo-unlimited">
            <input type="checkbox" role="switch" checked=${soloTime.on} onChange=${(e) => soloTime.onToggle(e.target.checked)} />
            <span>${t('不限时')}</span>
          </label>` : null}
          ${testMode ? html`<label class="create-box__test rp-bar__opt" data-testid="create-test" title=${t('不计入战绩。房间会标明「测试」，只有房主能使用测试指令。')}>
            <input type="checkbox" checked=${asTest} onChange=${(e) => onTest(e.target.checked)} />
            <span>${t('测试房间')}</span>
          </label>` : null}
          <p class="proto-hint rp-bar__note">${online ? (hint ?? note ?? '') : html`<${Spinner} size="sm" label="CONNECTING" /> ${t('正在连接服务器…')}`}</p>
          <button type="button" class="proto-start rp-start" disabled=${!online || busy === 'create' || loading} aria-busy=${busy === 'create' ? 'true' : 'false'}
              onClick=${onCreate} style=${goArt ? `--rp-go-art:url("${goArt}")` : undefined}>
            <span class="rp-start__check">${busy === 'create' ? html`<${Spinner} size="sm" />` : START_CHECK}</span>
            <span class="rp-start__label">${label}</span>
          </button>
        </div>`}
      </footer>
    </div>
  <//>`;
}

/**
 * 搜寻队友 in a remake without a player search (§37.398 [ASSUMED], an owner decision to confirm): once the server made the
 * co-op room, every empty seat takes an AI teammate through the room's own `room.addBot` (the host's 添加 AI 队友), until
 * the server answers ROOM_FULL — so the doctor lands in a room that is ready to start. Any other refusal is thrown for
 * the caller's toast; the seats already filled stay.
 * @param {(t: string, fields: object) => Promise<unknown>} request net.request
 * @param {number} [max] seats to fill at most (the host holds one of MAX_SEATS)
 * @returns {Promise<number>} the AI teammates added
 */
export async function fillAiSeats(request, max = MAX_SEATS - 1) {
  let added = 0;
  for (let i = 0; i < max; i++) {
    try { await request('room.addBot', {}); added += 1; } catch (err) {
      // full: done. The room moved on while the seats were being filled — the host started the match, or left / lost
      // the room — stop quietly: those were the doctor's own moves, not a failure to report (§37.401 review)
      if (FILL_STOPS.has(err?.code)) break;
      throw err;
    }
  }
  return added;
}
/** The room.addBot refusals that end fillAiSeats without a toast. */
const FILL_STOPS = new Set([ERR.ROOM_FULL, ERR.ROOM_STARTED, ERR.NOT_IN_ROOM, ERR.ROOM_NOT_FOUND]);

/**
 * 选择同盟方式 (laid out after the event's screen after 同盟模拟, research 06 §3.2): full screen — a radar at the left with
 * 玩法说明 under it, at the right the 创建同盟 card (creates the room at once at `difficulty`, the remembered one, which the
 * host changes in the room; the test-room box under it while the server runs in test mode; AI teammates are added in the
 * room) and the 加入同盟 card (the key field — the project's TextField — with 观战, the recent keys that only fill it,
 * 加入同盟). The project's Modal styled to fill the screen. `short`: the screen is at most 520 px tall (the lobby's
 * useMediaQuery(SHORT_SCREEN_QUERY)) — the key field, beside 观战 in a column about 300 px wide, is about 150 px there,
 * so its placeholder is the field's name alone (同盟密钥) instead of the whole 输入同盟密钥 / 粘贴邀请链接, which ran under
 * 观战 at 特大 in English and Japanese (§35.18's leftover); the line under the field still tells where a key comes from.
 * On a taller screen the field's name stands in too wherever the whole sentence does not fit the field (TextField
 * `placeholderShort`, by the field's width: English and Japanese at 特大 on every desktop, the default Chinese at 特大
 * in a 1024 px window — it ended in an ellipsis there).
 */
export function AllianceSelect({ onClose, onCreate, difficulty = 'FUNNY', code, onCode, codeOk, online, busy, onJoin, onSpectate, recent, marks, focusKey,
  testMode = false, asTest = false, onTest = () => {}, short = false, maxSpectators = null }) {
  // welcome.maxSpectators from the lobby (null: an old server, the default MAX_SPECTATORS)
  const spectatorCap = spectatorSeatLimit(maxSpectators);
  const diffName = DIFFICULTY_NAMES[difficulty] ? t(DIFFICULTY_NAMES[difficulty]) : '';
  return html`<${Modal} open=${true} onClose=${onClose} class="ally" veilClass="proto-veil">
    <div class="ally__body">
      <div class="proto__bg ally__bg" aria-hidden="true"></div>
      <header class="proto-top">
        <${BackPlate} onClick=${onClose} class="ally__back" />
        <div class="proto-title">
          <h2 class="modal__title">${t('选择同盟方式')}</h2>
          <span class="proto-title__mode ally__mode"><${Icon} name="users" />${t('同盟模拟')}<i>ALLIANCE SIMULATION</i></span>
        </div>
      </header>
      <div class="proto-body ally-body">
        <section class="ally-stage">
          <${RadarScene} />
          <button type="button" class="ally-guide" onClick=${() => openGuide(0)}><span class="ally-guide__icon"><${Icon} name="book" /></span>${t('玩法说明')}</button>
        </section>
        <section class="ally-side">
          <button type="button" class="ally-card ally-card--create ally-create" data-testid="alliance-create" data-difficulty=${difficulty}
              disabled=${!online || busy === 'create'} aria-busy=${busy === 'create' ? 'true' : 'false'} onClick=${() => onCreate()}>
            <span class="ally-card__art"><${CreateArt} /></span>
            <span class="ally-card__bar"><span class="ally-card__icon">${busy === 'create' ? html`<${Spinner} size="sm" />` : html`<${Icon} name="plus" />`}</span><span class="ally-card__name">${t('创建同盟')}</span>
              <small>${online ? t('难度：{name}（可在同盟内更改）', { name: diffName }) : t('正在连接服务器…')}</small></span>
          </button>
          ${testMode ? html`<label class="create-box__test ally-test" data-testid="create-test">
            <input type="checkbox" checked=${asTest} onChange=${(e) => onTest(e.target.checked)} />
            <span>${t('测试房间')}</span>
            <em class="t-dim">${t('不计入战绩。房间会标明「测试」，只有房主能使用测试指令。')}</em>
          </label>` : null}
          <div class="ally-card ally-card--join ally-join join-row">
            <span class="ally-card__art"><${JoinArt} /></span>
            <div class="ally-key">
              <${TextField} class="ally-key__field" size="key" icon="key" value=${code} transform=${normalizeCode} onInput=${onCode} onEnter=${() => onJoin()}
                placeholder=${short ? t('同盟密钥') : t('输入同盟密钥 / 粘贴邀请链接')} placeholderShort=${t('同盟密钥')} ariaLabel=${t('同盟密钥')}
                modalFocus=${!!focusKey} />
              <button type="button" class="ally-key__spec join-spectate" disabled=${!codeOk || !online || busy === 'spectate'} onClick=${() => onSpectate()}
                title=${t('以观战者身份进入：不占博士席位，只能观看（每个同盟最多 {MAX_SPECTATORS} 名，模拟进行中也可进入）', { MAX_SPECTATORS: spectatorCap })}>
                ${busy === 'spectate' ? html`<${Spinner} size="sm" />` : html`<${Icon} name="eye" />`}${t('观战')}</button>
            </div>
            <span class="ally-recent join-foot">
              ${recent.length ? html`<span class="t-lo">${t('最近的同盟')}</span>
                ${recent.map((c) => html`<button key=${c} type="button" class="code-chip num" title=${t('填入密钥（不会直接加入）')}
                  onClick=${() => onCode(c)}>${c}${Array.isArray(marks) && marks.includes(c) ? html` <${TestMark} />` : null}</button>`)}`
                : html`<span class="t-dim">${t('向同伴索取 {ROOM_CODE_LEN} 位同盟密钥，或直接打开邀请链接', { ROOM_CODE_LEN })}</span>`}
            </span>
            <button type="button" class="ally-card__bar ally-card__bar--join" disabled=${!codeOk || !online || busy === 'join'} onClick=${() => onJoin()}>
              <span class="ally-card__icon"><${Icon} name="users" /></span>${t('加入同盟')}${busy === 'join' ? html`<${Spinner} size="sm" />` : null}
            </button>
          </div>
        </section>
      </div>
    </div>
  <//>`;
}

/** Lobby screen component. */
export function LobbyScreen() {
  const conn = useStore((s) => s.connection, shallowEqual);
  useData('config', 'assets', 'local');
  const [difficulty, setDifficulty] = useState(() => {
    const d = loadPref('lobby.difficulty', 'FUNNY');
    return DIFFICULTIES.includes(d) ? d : 'FUNNY';
  });
  // 「不限时」 for the next timed solo (DESIGN §35.23.10; default off). The room's 模拟设置 is the authority once the
  // room exists; this pref is what the lobby card and the create message say before that.
  const [soloFree, setSoloFree] = useState(() => loadPref('lobby.soloUnlimited', false) === true);
  // a laddered version's solo mode (规程: 极速模拟 / 规程等级 n), remembered; the version's data decides what is shown
  const [ladderMode, setLadderMode] = useState(() => { const v = loadPref('lobby.ladderMode', null); return typeof v === 'string' ? v : null; });
  // the open dialogs: 选择同盟方式 (同盟模拟 / 密钥加入) and 选择模拟协议 (独立模拟); 规程's official 请选择模拟难度 (regOpen:
  // the entry that opened it — 'fast' 极速模拟, 'solo' 独立模拟, 'search' 搜寻队友)
  const [allyOpen, setAllyOpen] = useState(false);
  const [soloOpen, setSoloOpen] = useState(false);
  const [regOpen, setRegOpen] = useState(/** @type {null | 'fast' | 'solo' | 'search'} */ (null));
  // 规程's 个人模拟 | 联合模拟 switch (RegulationEntries), remembered in this browser
  const [sim, setSim] = useState(() => (loadPref(SIM_KIND_PREF, 'coop') === 'solo' ? 'solo' : 'coop'));
  // 设置「经典界面」: the remake's earlier 规程 screens (§37.398)
  const classicUi = useSettings().classicUi === true;
  const [code, setCode] = useState('');
  const [asTest, setAsTest] = useState(false);
  const testMode = useStore((s) => s.testMode === true);
  const [busy, setBusy] = useState(null);
  const [recent] = useState(recentRooms);
  const marks = loadPref('recentTestRooms', []);
  const [sweepOpen, setSweepOpen] = useState(false);
  const [achOpen, setAchOpen] = useState(false);
  const [coarse] = useState(() => detectFeatures().coarse);
  const shortScreen = useMediaQuery(SHORT_SCREEN_QUERY);
  const alive = useRef(true);
  const inFlight = useRef(false); // synchronous guard against double clicks (state updates are async)
  useEffect(() => () => { alive.current = false; }, []);

  const online = conn.status === 'online';
  const codeOk = CODE_RE.test(code);
  // official versions (DESIGN §35.23): the lobby's version, the difficulties it offers and the one shown — the remembered
  // one, or the server's fallback when the version lacks it (the pref is only overwritten when the player picks)
  const versions = useStore((s) => s.versions);
  const maxSpectators = useStore((s) => s.maxSpectators);
  const version = useStore(lobbyVersion);
  const preview = useStore((s) => s, Object.is, lobbyPreview);
  const previewCs = (!preview.version || preview.version === version) && preview.content?.vanilla === false ? preview.content.cs : null;
  const previewFailed = preview.status === 'failed' && (!preview.version || preview.version === version);
  const activeState = useStore((c) => (version !== DEFAULT_VERSION
    ? versionContentStatus(c, version, previewCs)
    : (previewCs ? (c.kind === 'plugins' && c.cs === previewCs ? c.status : 'loading') : 'ready')), Object.is, contentSet);
  const versionFailed = activeState === 'failed' || (previewFailed && !previewCs);
  const versionLoading = !versionFailed && activeState !== 'ready';
  const cfg = getConfig();
  // null while that version's data is not on screen: the card states no time rule and the dialog hides the switch
  const soloTimed = soloTimedOf(versionLoading ? null : cfg, version);
  const solo = offeredDifficulties(versionLoading ? null : cfg, 'solo');
  const coop = offeredDifficulties(versionLoading ? null : cfg, 'coop');
  const shownSolo = fallbackDifficulty(solo, difficulty);
  const shownCoop = fallbackDifficulty(coop, difficulty);
  const ladder = ladderModes(versionLoading ? null : cfg, 'solo');
  const shownMode = ladder ? ladderPick(ladder, ladderMode, shownSolo) : null;
  // the official entries split the ladder: 独立模拟 lists 规程等级 n (at the remembered one), 极速模拟 its own row alone
  const levels = ladder ? ladder.filter((m) => DIFFICULTIES.includes(m.difficulty)) : null;
  const quick = ladder ? ladder.filter((m) => !DIFFICULTIES.includes(m.difficulty)) : null;
  const levelMode = levels?.length ? ladderPick(levels, ladderMode, shownSolo) : null;
  const quickMode = quick?.[0]?.id ?? null;

  const openMode = (m) => { if (m === 'solo') setSoloOpen(true); else setAllyOpen(true); };
  const openReg = (k) => { if (k === 'ally') setAllyOpen(true); else setRegOpen(k); };
  const pickSim = (v) => { setSim(v); savePref(SIM_KIND_PREF, v); };
  const pickDifficulty = (d) => { setDifficulty(d); savePref('lobby.difficulty', d); };
  const pickMode = (id) => { setLadderMode(id); savePref('lobby.ladderMode', id); };
  const setSoloFreePref = (on) => { const next = on === true; setSoloFree(next); savePref('lobby.soloUnlimited', next); };

  const run = async (kind, fn) => {
    if (inFlight.current) return;
    if (!online) { toast(t('尚未连接到服务器，请稍候'), 'warn'); return; }
    inFlight.current = true;
    setBusy(kind);
    try { await fn(); } catch (err) { toastError(err); } finally {
      inFlight.current = false;
      if (alive.current) setBusy(null);
    }
  };
  // 独立模拟: at the difficulty picked on 选择模拟协议; 创建同盟: at the remembered one, changed in the room by the host
  // (`version`: the lobby's, only when welcome.versions is present — protocol §4; omitted when the server offers 第二期下半 alone);
  // once the server made a co-op room, the remembered 「AI 队友最后选择」 follows (sendRememberedAiLast, #995). `o.modeId`:
  // the official entries' own mode (极速模拟, or 独立模拟's 规程等级); `o.fill`: 搜寻队友 fills the empty seats with AI
  // teammates once the room exists (fillAiSeats, §37.398 [ASSUMED])
  const lobbyRoomPlugins = activeLobbyPlugins(versions ? version : DEFAULT_VERSION);
  const create = (mode, o = {}) => run('create', () => net.request('room.create', {
    mode, difficulty: mode === 'solo' ? shownSolo : shownCoop, ...(testMode && asTest ? { test: true } : {}), ...(versions ? { version } : {}),
    ...(mode === 'solo' && soloFree && soloTimed === true ? { soloUnlimited: true } : {}),
    ...(mode === 'solo' && (o.modeId || shownMode) ? { modeId: o.modeId || shownMode } : {}),
    ...(lobbyRoomPlugins !== undefined ? { plugins: lobbyRoomPlugins } : {}),
  }).then(() => sendRememberedAiLast(mode, (type, fields) => net.request(type, fields)))
    .then(() => (mode !== 'solo' && o.fill ? fillAiSeats((type, fields) => net.request(type, fields)) : 0)));
  const join = (c = code) => {
    // `onClick=${join}` hands the click EVENT as the first argument, and a default parameter only applies to
    // `undefined` — codeArg keeps an event target out of the key and falls back to the input field
    const k = codeArg(c, code);
    if (!k) { toast(t('同盟密钥为 {ROOM_CODE_LEN} 位字母或数字', { ROOM_CODE_LEN }), 'warn'); return; }
    run('join', () => joinKnown('room.join', k));
  };
  // a spectator seat: no player seat taken, nothing to do but watch (also a match already running)
  const spectate = (c = code) => {
    // same guard as join: `onClick=${spectate}` passes the click event, not a code
    const k = codeArg(c, code);
    if (!k) { toast(t('同盟密钥为 {ROOM_CODE_LEN} 位字母或数字', { ROOM_CODE_LEN }), 'warn'); return; }
    run('spectate', () => joinKnown('room.spectate', k).catch((err) => {
      // Clearer than the bare ERR_TEXT: the usual cause is a code that is not the host's (a remembered one from an
      // earlier room, or another machine's) — the server can only answer "no such room".
      if (err?.code === ERR.ROOM_NOT_FOUND) {
        toast(t('没有找到密钥 {k} 对应的同盟：请和房主核对密钥（同盟结束后密钥即失效）', { k }), 'warn');
        return;
      }
      if (err?.code === ERR.ALREADY) {
        toast(t('你已经是该同盟的博士：先离开同盟，才能以观战身份进入'), 'warn');
        return;
      }
      throw err;
    }));
  };
  const backToTitle = () => {
    identity.setEntered(false);
    store.set((s) => ({ session: { ...s.session, entered: false } }));
  };

  // the lobby wears the look of its version's season (规程: data-season="act3autochess", lobby.css); data-covered while the
  // full-screen S.W.E.E.P. report is open: the lobby under it is not drawn (css/screens/sweep.css, its GPU tiles).
  // `official`: 规程 outside 设置「经典界面」 — the official entries, 请选择模拟难度 and 物资调配处 (§37.397–§37.399)
  const season = seasonOf(version);
  const official = season === REGULATION && !classicUi;
  // the official picker belongs to 规程's official look: another version (or 经典界面) closes it
  useEffect(() => { if (!official) setRegOpen(null); }, [official]);
  const regSolo = regOpen === 'solo' || regOpen === 'fast';
  const regLadder = regOpen === 'fast' ? quick : regOpen === 'solo' ? levels : null;
  const regMode = regOpen === 'fast' ? quickMode : regOpen === 'solo' ? levelMode : null;
  return html`<div class="screen lobby-screen lobby-hub" data-season=${season} data-look=${official ? 'official' : undefined} data-covered=${sweepOpen ? 'sweep' : undefined}>
    <${HubBackdrop} season=${season} />
    <header class="topbar">
      <div class="topbar__left">
        <${Button} variant="ghost" size="sm" icon="chevronLeft" onClick=${backToTitle} title=${t('返回标题')}>${t('返回')}<//>
        <${PingPill} ms=${conn.ping} online=${online} />
        <span class="topbar__sep" aria-hidden="true"></span>
        <div class="topbar__tools">
          <${NoticesButton} />
          <${SettingsButton} class="lobby-settings" variant="secondary" square=${true} />
          <${GuideButton} class="lobby-guide" variant="secondary" square=${true} />
          <${LobbyMediaButton} />
          <${PwaInstallButton} class="lobby-pwa" square=${true} />
        </div>
      </div>
      <div class="topbar__right">
        <${LobbyPluginTag} />
        <${VersionSwitch} />
        <${ResumeMatchButton} />
      </div>
    </header>

    <main class="hub-stage">
      <${HubTitle} season=${season} />
      <aside class="hub-side">
        <${AchievementCard} onOpen=${() => setAchOpen(true)} />
        <${HubTile} icon="key" label=${t('密钥加入')} en="JOIN WITH KEY" class="hub-tile--key" onClick=${() => setAllyOpen(true)} />
        <${TipsPanel} />
      </aside>
      <aside class="hub-right">
        <${SweepPlate} onClick=${() => setSweepOpen(true)} />
        <${LoadoutButton} from="lobby" size="lg" class="hub-plate hub-plate--loadout lobby-loadout" label=${official ? t('物资调配处') : t('干员调配')} />
        <${AchievementPlate} onOpen=${() => setAchOpen(true)} />
      </aside>
      ${official ? html`<${ThemeEntry} />` : null}
      ${official ? html`<${RegulationEntries} sim=${sim} onSim=${pickSim} onOpen=${openReg} />` : html`<section class="hub-entries" aria-label=${t('模拟方式')}>
        ${MODE_CARDS.map((c) => {
          const timedCard = c.id === 'solo';
          const timePoint = timedCard ? soloTimeMsgid('card', { timed: soloTimed, unlimited: soloFree }) : '';
          const timeShort = timedCard ? soloTimeMsgid('short', { timed: soloTimed, unlimited: soloFree }) : '';
          return html`<${HubEntry} key=${c.id} card=${c} onOpen=${openMode} timePoint=${timePoint || null} timeShort=${timeShort || null} />`;
        })}
      </section>`}
    </main>

    ${allyOpen ? html`<${AllianceSelect} onClose=${() => setAllyOpen(false)} onCreate=${() => create('coop')} difficulty=${shownCoop}
      code=${code} onCode=${(v) => setCode(normalizeCode(v))} codeOk=${codeOk} online=${online} busy=${busy}
      onJoin=${join} onSpectate=${spectate} recent=${recent} marks=${marks} focusKey=${!coarse}
      testMode=${testMode} asTest=${asTest} onTest=${setAsTest} maxSpectators=${maxSpectators} short=${shortScreen} />` : null}
    ${soloOpen ? html`<${ProtocolSelect} roomMode="solo" difficulty=${shownSolo} onDifficulty=${pickDifficulty}
      onClose=${() => setSoloOpen(false)} onCreate=${() => create('solo')} busy=${busy} online=${online}
      testMode=${testMode} asTest=${asTest} onTest=${setAsTest} difficulties=${solo} loading=${versionLoading} failed=${versionFailed}
      soloTime=${soloTimed === true ? { on: soloFree, onToggle: setSoloFreePref } : null} ladder=${ladder} modeId=${shownMode} onMode=${pickMode} season=${season} />` : null}
    ${regOpen && official ? html`<${ProtocolSelect} official=${true} roomMode=${regSolo ? 'solo' : 'coop'} difficulty=${regSolo ? shownSolo : shownCoop}
      onDifficulty=${pickDifficulty} onClose=${() => setRegOpen(null)} busy=${busy} online=${online} testMode=${testMode} asTest=${asTest} onTest=${setAsTest}
      onCreate=${() => (regSolo ? create('solo', { modeId: regMode }) : create('coop', { fill: true }))}
      difficulties=${regSolo ? solo : coop} loading=${versionLoading} failed=${versionFailed}
      soloTime=${regSolo && soloTimed === true ? { on: soloFree, onToggle: setSoloFreePref } : null}
      ladder=${regSolo ? regLadder : null} modeId=${regMode} onMode=${regOpen === 'solo' ? pickMode : () => {}} season=${season}
      note=${regSolo ? null : t('*将以 AI 队友补满空位')} />` : null}
    ${sweepOpen ? html`<${SweepReport} onClose=${() => setSweepOpen(false)} />` : null}
    ${achOpen ? html`<${AchievementDialog} onClose=${() => setAchOpen(false)} />` : null}
  </div>`;
}
