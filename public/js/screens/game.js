import { AiTakeoverPanel } from '../ui/aiTakeover.js';
// Game screen — every in-match screen, dispatched by m.public.phase (DESIGN §10):
//   INFO_CHECK → Briefing (screens/briefing.js), BAND_DRAFT → Band draft (screens/bandDraft.js),
//   CUSTOM_CHECK → 选择自编 (screens/diyCheck.js),
//   RESULT / m.result → the settlement flow (screens/settle.js), everything else → MatchScreen below.
//
// MatchScreen = full-screen field view (render engine per DESIGN §9, DOM fallback when it can't load)
// with the DOM HUD layered on top: top bar, bond strip + popup, team panel (click = g.watch), effects,
// shop bar (prep), merge-reward and 机变 overlays, detail panel, enemy / match-info drawer, combat HUD
// (DP, "作战结束，等待队友完成作战" + teammates' progress, observing pill, 联防 / 最终攻势 ‹ › camera halves),
// phase banners — the round plate at 回合开始 and the 联防 plate (ui/matchPopups.js) —, the round's result box at SETTLE (官方「作战结束」 + 「完美作战！」 / 「生命值减少 −N」 and the BATTLEOVER sound;
// GitHub #235, PR #112), ticker, emote wheel + bubbles,
// settings, exit flow. Drag & drop from the view: pieceDrop on a board tile (also the piece's own tile) opens the
// direction wheel (ui/facingWheel.js, research 09 §1.2) and its release sends g.move {uid, to, dir} (g.art {…, dir}
// for 画卷); pieceDrop on a bench slot → g.move; items → g.equip (confirm when replacing) / g.art. Equipment
// released over an operator's sprite equips that operator even when the tile under the pointer is the one behind
// it; a refused drop toasts the reason (gameLogic dropFailureReason / canPlace). Tapping an own piece selects it:
// its underframe (ui/underframe.js: 撤退 / 出售 +N / 销毁), its rotated range tiles and its detail card; right-click /
// long-press opens the detail card only. There is no drag-to-sell. The own board is drawn and checked with the
// player's stage overrides (terrain 机变 cards: gameLogic stageOverrides / effectiveStage); in a boss round's prep the
// legality reads the player's half of the boss field (gameLogic deployFieldOf, user playtest #5 item 7).
// Shortcuts: R refresh, F freeze, D level-up, Space ready, Esc closes the topmost popup.
// The UI never mutates match state locally; it re-renders from m.public / m.private / m.field pushes.
// Official versions (DESIGN §35.23): a match of another version waits (正在载入模拟数据…) until the page shows that
// version's checked data (content.js — a spectator joining a running match, a reload or a resume would otherwise draw
// the frames with the lobby's data, whose chess ids name other operators); the settlement screen shows the room's
// version vote (ui/versionVote.js), so a doctor still reading the result can vote.
// Client-side combat (DESIGN §14, m.public.combatMode 'client'): battles are simulated in this browser by
// battle/runner.js, which publishes the battle's field meta into store.match.field and feeds the view the same b.snap /
// b.ev frames the server used to stream. Observing rules live in battle/observe.js: a teammate row → 前往查看 → a
// display replica while the own battle keeps running, 返回战场 goes back. Boss / hidden fields support the other group;
// 联防 / 最终攻势 / 隐秘核心 use ‹ › to switch the visible field between its halves and 全景.
// Enemy preview pen (research 09 §2 / §6.2 item 3): in 休整期 the next round's enemies stand in the pen at the top right
// of the prep view (render/app.js: the prep camera shows it, the battle cameras do not — the maintainer's decision of
// 2026-10-15); the right HUD 🔍▶▶ pans the camera to the pen (view.setCamera('pen')); the left button turns into 🔍◀◀
// and returns to the camera in use before (the grey right button, Esc or any camera change of the game flow return
// too). The shop bar folds away while the pen is shown and comes back as it was. Tapping an enemy in the pen (view
// pieceClick with `enemyKey` / a `preview` enemy unit) opens its detail card; the old enemy list lives on as the 敌方情报
// tab of the 本局信息 dialog (left 🔍).
// Every camera request of this screen goes through setCam (it remembers the camera the pen returns to);
// `.gm[data-camera]` mirrors the current camera kind (E2E / styling). Folding the shop bar (收起) on the own prep board
// flies the camera to the official shop-collapsed framing and unfolding back to the shop camera (public issue #5:
// gameLogic prepCameraFor / foldCamera — never over the pen, a teammate's board or a battle; deferred while a piece is
// dragged or its direction is chosen). A deploy is the other way round (GitHub #602, PR #646 by @Euqorab): picking up a
// piece on the own prep board, and a legal drop's direction wheel, fold the shop bar for as long as they last and zoom
// to that framing at once (gameLogic deployFoldsShop) while 设置「部署时收起商店」 is on (the default). Off, the pickup
// changes neither the shop's fold nor the camera. Turning it off mid-drag gives both back on that frame
// (gameLogic deployZoomStep / prepDeployCamera). Opening 敌方情报 while the piece is still held does not spend
// that frame: the zoom stays owed until the pen closes (deployZoomRemember). [ASSUMED] The player's own fold
// state comes back after. The fold flights take FOLD_CAMERA_MS (render/app/tune.js), not the generic camera flight.
// Equipment dropped on an operator whose two slots are used opens the equip-replace dialog (ui/equipReplace.js): the
// player picks the equipped item to destroy → g.equip {itemUid, targetUid, replaceUid}; 取消 sends nothing. 销毁 is only
// offered for loose items (equipped ones are locked, ui/facing.js itemDestroyable).
// Solo battles (ui/matchStatus.js pauseAvailable): the bottom-right pause button / Space send g.pause {on}; m.public.paused
// shows the paused overlay (继续作战 / 放弃模拟) and freezes the HUD clocks. Boss rounds: the top bar shows the level's
// 120 s countdown and the red DOT overtime warning (m.public.overtimeAt).
// User playtest #3: the own LP drops live while the own battle's enemies enter the blue gate (item 2: the runner's
// state().leaks → ui/hud.js liveLp → top bar + own team row; teammates' rows from m.public players[].pendingLp; in 联防 a
// leaker's enemies still standing — runner state().uniteLeft / m.public players[].uniteLeft, the ×N tag — user
// playtest #6 item 7); while the temp overflow row (临时整备区) holds pieces it is framed and labelled on the board
// (ui/underframe.js TempRowNotice) and 准备就绪 / Space say why they are refused (item 3).
// User playtest #4: the detail card shows live stats (item 7) — in battle the local sim's unit (battle/runner.js
// unitStats), in prep an own board unit's start-of-battle stats (g.unitStats → m.unitStats); 机变 cards take two taps
// (item 2, ui/choiceOverlay.js).
// Merges (user playtest #6 follow-up, PRTS 卫戍协议/帮助 "若消耗已部署至作战区的干员，则发送至作战区对应位置"): a shop /
// reward card armed for a purchase that completes a merge lights, in gold, the board tile its elite will take (the
// deployed copy that deploys first, gameLogic.mergeTarget — none when no copy is deployed: the elite goes to the hand);
// the elite then appears there with the promotion cue (render/app.js setPrep → fx.promote).
// Round start (PR #416 by @Cromemadnd; the maintainer's confirmation from official play, 2026-10-13): in 回合开始 the own
// board's pieces replay their Start clip and landing sound one after another in deployment order, once per round and on
// the own board only (gameLogic roundStartReplay → render/app.js replayDeploys); a purchase and a move onto or across the
// board play it too ([ASSUMED], the PR author's account: render/app.js setPrep).
// The bond strip, its popup and a unit card's bond chips follow the player on screen (DESIGN §20.15, ui/watchBonds.js):
// a scouted / watched / auto-observed teammate's field → that teammate's bonds (m.public players[].bonds, tagged
// "👁 name"); 联防 / 最终攻势 → the player on the ‹ › half (全景: yours when you fight there, else the teammate picked
// with 前往查看 — `watchWho` — or the field's first player, never the viewer's own); in battle with the live layers of
// the battle on screen (battle/runner.js state().bondLayers). Picking a teammate on such a field (a 联防 leaker, an
// eliminated spectator) frames their half and keeps the ‹ › pill (with 返回战场); a bond popup opened from the strip
// or from 本局信息 closes when the strip changes hands.
// Spectator seats (community report #26, a remake feature): a spectator has no m.private and plays like an ELIMINATED
// player — no shop, no ready, no emotes (▸ [ASSUMED] off), the server auto-observes the first field of every battle, a
// team row → 前往查看 any player; in 休整期 / 机变 / round start it is shown the first player's board by itself (once per
// phase). Its pill reads 观战中, never "你已被淘汰"; its exit only leaves the seat (ui/matchChrome.js ExitModal).

import { useCallback, useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { PHASE, GEO } from '../../../shared/constants.js';
import { ruleOption } from '../../../shared/plugins/rules.js';
import { html, Spinner, PhaseBanner, ResultDialog, Icon, Button, confirmDialog, closeAllDialogs, useTicker } from '../ui/components.js';
import { useGameData, GIcon } from '../ui/gameComponents.js';
import { useFieldView } from '../ui/fieldHost.js';
import { TopBar, PauseButton, liveLp, ownLeaks, uniteRemaining, tempInfo, tempReadyReason } from '../ui/hud.js';
import { BondStrip, BondPopup } from '../ui/bondStrip.js';
import { TeamPanel, flyOpsFor, flyOpChessId, mergeFlyOps, bondPopupNav } from '../ui/teamPanel.js';
import { ShopBar } from '../ui/shopBar.js';
import { regLook } from '../ui/regHud.js';
import { ShopCanvas, shopMountKey, shopStill, shopHotkeyBuyIndex } from '../ui/shop/ShopCanvas.js';
import { shopWebglGate, shopCapability } from '../ui/shop/gate.js';
import { failShopCanvasFonts, preloadShopRuntime, prepareShopRuntimePreload } from '../ui/shop/host.js';
import { uninstallThemeFontFaces } from '../ui/prefab/shopDocs.js';
import { useLang } from '../ui/lang.js';
import { selectedBondTimers } from '../ui/bondTimers.js';
import { DetailPanel, resolveDetail } from '../ui/detailPanel.js';
import { RewardOverlay } from '../ui/rewardOverlay.js';
import { FinalAssaultPlate, HiddenCorePlate, EndPlate, preloadBossPlateArt, bossPlateArtReady, finalPlateRows, endPlateOf } from '../ui/bossPlates.js';
import { DownedPlate, downedDue, preloadDownedArt, downedArtReady } from '../ui/downedPlate.js';
import { OfferOverlay, offerBlocksPrep } from '../ui/offerOverlay.js';
import { ChoiceOverlay, spMarks } from '../ui/choiceOverlay.js';
import { EnemyDrawer } from '../ui/enemyDrawer.js';
import { MatchBondDialog, matchInfoModel, regulationCoreAbsent } from '../ui/matchInfo.js';
import { Ticker } from '../ui/ticker.js';
import { RoomChat, chatRoomCode } from '../ui/roomChat.js';
import { EmoteWheel } from '../ui/emotes.js';
import { BandCommand, CommandDraft } from '../ui/bandCommand.js';
import { EffectsList } from '../ui/effectsList.js';
import { CombatHud } from '../ui/combatHud.js';
import { LeaderRank, loadLeaderRankHidden, saveLeaderRankHidden, useLeaderRankSpot } from '../ui/leaderRank.js';
import { CombatMetricsPanel } from '../ui/combatMetrics.js';
import { SettingsModal, settingsStore, useSettings } from '../ui/settings.js';
import { ExitModal, AwayOverlay, awayStore } from '../ui/matchChrome.js';
import { RoundPopup, PhasePopup, phasePopupOf, roundsToBoss, preloadPopupArt } from '../ui/matchPopups.js';
import { usePrefabPack } from '../ui/prefab/view.js';
import { avatarBadgePack, hasAvatarBadges } from '../ui/avatarBadges.js';
import { RegRoundResult, RegHelpBattle, RegYourTurn, packBanners } from '../ui/prefab/banners.js';
import { countdownFoot } from '../ui/prefab/hud.js';
import { openGuide } from '../ui/guide.js';
import { actions, onRefreshBusy } from '../ui/gameActions.js';
import { isHealingRange, rangeStyle } from '../ui/rangeStyle.js';
import { FacingWheel, RangeStripes, holdPiece, setPieceDir, syncPieceDirs, showRange, useTileScreen } from '../ui/facingWheel.js';
import { Underframe, underframeRect, TempRowNotice } from '../ui/underframe.js';
import { StandInTags } from './game/standInTags.js';
import { needsFacing, facingIntent, previewGrid, previewRecord, pieceDir, underframeActions, retreatSlot, itemDestroyable, rangeTiles } from '../ui/facing.js';
import { EquipReplaceDialog, replaceRequest, replaceIntent } from '../ui/equipReplace.js';
import { pauseAvailable, isPaused, frozenNow } from '../ui/matchStatus.js';
import { pieceTile } from '../render/drag.js';
import { FOLD_CAMERA_MS } from '../render/app/tune.js';
import {
  phaseMode, phaseBanner, isCombatPhase, showDeadPill, isBossPhase, bondLayersFrozen, placementContext, canPlace, boardTargets, dropIntent,
  battleOverSfx, uniteResultBox, battleResultBox, ownRoundLoss,
  snapHud, activeBubbles, shortcutFor, shortcutBlocked, prepShortcutsSuspended, closesOnFieldPress, phaseTotalSeconds, homeFieldId, ownFieldId, normalizeSp, normalizePersonalChoice, sortedPlayers,
  terrainInfo, deviceInfo, deviceTipAt, noteDeviceUnits, deviceUnitsForEntry,
  countdownState, shopBlockReason, stageOverrides, effectiveStage, watchTarget, dropFailureReason,
  previewEnemyKey, prepCamera, prepCameraFor, deployFoldsShop, deployZoomStep, deployZoomRemember, prepDeployCamera, deployFieldOf, fieldTile, panelSide, panelSlots, bondPopupPlace, PHONE_PANEL_QUERY, PHONE_PANEL_K, unitLoadout, deployedRecord, hoverPickFresh,
  mergeTarget, mergeProgress, modeOffBonds, readyFundsPrompt, readyCommandPrompt, readyOverflowPrompt, readyPrompt, readyShopFold, ownerBandId, ownDiyRecord, ownStandIn, roundStartReplay, heldDraftPub,
} from '../ui/gameLogic.js';
import { toast } from '../ui/toasts.js';
import { LoadoutButton } from './loadout.js';
import { BriefingScreen } from './briefing.js';
import { BandDraftScreen } from './bandDraft.js';
import { DiyCheckScreen } from './diyCheck.js';
import { ResultScreen } from './settle.js';
import { ProtocolBoot, preloadBootArt, bootArtReady, BOOT_LEAVE_MS } from '../ui/protocolBoot.js';
import { RegulationBoot, regBootFamily, BOOT_LOADING_MS, BOOT_FLY_MS } from '../ui/regulationBoot.js';
import { net } from '../net.js';
import { store, useStore, shallowEqual, serverNow, isSpectating } from '../store.js';
import { battleRunner } from '../battle/runner.js';
import '../ui/pluginFrame.js';
import { isClientCombat, observeTarget, teammateProgress, cameraLayers, layerCamera, loneHalf, sidesOf, resumedWatch, followedScout } from '../battle/observe.js';
import { screenStrip, playerBonds, playerLayer, detailBondOwner, toggleBond, popupView } from '../ui/watchBonds.js';
import { data, getMode } from '../data.js';
import { audio, resultSpeakerOf, resultVoiceSlot } from '../audio.js';
import { ownerSkin } from '../ui/skins.js';
import { useDocClass, FullscreenButton, reducedMotion } from '../ui/device.js';
import { TurnPopup, preloadTurnPopupArt, turnPopupArtReady, TURN_CUE_WAIT_MS, TURN_CUE_PLATE_WAIT_MS } from '../ui/turnPopup.js';
import { spTurnCueKey } from '../ui/gameLogic/phases.js';
// MatchEnded, PausedOverlay, the highlight styles and keepEarly live in ./game/*.js.
import { HUD_HZ_MS, MERGE_HL, SEL_RANGE, cx } from './game/marks.js';
import { keepEarly, audioEarly } from './game/early.js';
import { MatchEnded, PausedOverlay } from './game/overlays.js';
import { inspectRange } from './game/range.js';
import { t, tParts } from '../../../shared/i18n.js';
import { buyVoiceTrigger, themeViewSnap } from '../../../shared/uiTheme.js';
import { noteThemeBuy, noteThemeView, themePack } from '../uiTheme.js';
import { contentSet } from '../content.js';
import { DEFAULT_VERSION, roomPluginCs, shownVersion, versionContentStatus } from '../versions.js';
import { VersionVote } from '../ui/versionVote.js';
import { TestConsole } from '../ui/testConsole.js';

// 作战统计 is opt-in (settings `combatMetrics`, default off). The runner does not import the settings store;
// this screen pushes the switch. Outside a browser battleRunner is null, so this is a no-op.
if (battleRunner) {
  const applyCombatMetrics = (s) => battleRunner.setCombatMetrics(s?.combatMetrics === true);
  applyCombatMetrics(settingsStore.get());
  settingsStore.subscribe(applyCombatMetrics);
}

/**
 * The pre-game's end inside the official BATTLE_CHECK (activity_table autoChessData.enterStepList: BATTLE_CHECK, 协议启动,
 * time 3 → data/config.json timers.battleCheck 3; the maintainer's decision of 2026-10-21): once the draft is over the
 * draft screen stays DRAFT_HOLD_MS on 已选定策略 / 策略选择完成 · 正在进入模拟…, then 协议启动！ shows at least
 * BOOT_MIN_MS — together the 3 s the server spends in BATTLE_CHECK, so 协议启动！ starts to leave as 回合开始 begins and
 * the round-1 plate plays inside 回合开始's 2 s. BOOT_MIN_MS is its own animation (ui/protocolBoot.js, css/screens/
 * protocol-boot.css: 正在连接… is in by 2.1 s) and a beat to read it. [ASSUMED] the split (PR #643 holds 1.6 s on the
 * draft and 3 s on 协议启动！, read off the footage, where the event's client presumably also loads the battle behind 协议启动！ —
 * 7:43–7:51 — which this client does not need; that overran the 3 s by ~2 s). The overrun left: 协议启动！'s 350 ms fade
 * (BOOT_LEAVE_MS) runs over the start of 回合开始, while the round-1 plate comes in under it.
 */
export const DRAFT_HOLD_MS = 700;
export const BOOT_MIN_MS = 2300;

/** Router for the in-match screens. */
export function GameScreen() {
  const pub = useStore((s) => s.match.public);
  const hasResult = useStore((s) => !!s.match.result);
  const ended = useStore((s) => !!s.room && !s.room.inMatch && !!s.match.public);
  const away = useStore((s) => s.away, Object.is, awayStore);
  const autoplay = useStore((s) => !!(Array.isArray(s.match.public?.players) && s.match.public.players.find((p) => p && p.playerId === s.me.playerId)?.autoplay));
  const gd = useGameData();
  // another official version: its checked data on the page first (see the header) — its own set, or the room's set with
  // gameplay plugins built on it (§37.210)
  const version = useStore((s) => { const v = shownVersion(s); return v !== DEFAULT_VERSION ? v : null; });
  const roomCs = useStore(roomPluginCs);
  const versionState = useStore((c) => versionContentStatus(c, version, roomCs), Object.is, contentSet);
  const versionReady = !version || versionState === 'ready';
  const voteRoom = useStore((s) => (s.room?.versionVote && !s.room.inMatch ? s.room : null));
  // 协议启动！'s official sprites (ui/protocolBoot.js), fetched while the briefing and the band draft run
  useEffect(() => { if (gd.ready) preloadBootArt(); }, [gd.ready]);
  // 已选定策略 (PR #643, the event's draft end, video 7:36–7:44): once the draft is over the screen stays DRAFT_HOLD_MS on
  // 策略选择完成 · 正在进入模拟… with the pick, from the last draft snapshot (m.public.draft is gone after BAND_DRAFT),
  // then 协议启动！ — both inside BATTLE_CHECK's official 3 s (see DRAFT_HOLD_MS). The hold is only into 协议启动, not
  // into 选择自编. Decided while rendering, so the match screen mounts once; none with reduced motion or into a result.
  const liveMode = pub ? phaseMode(pub.phase) : null;
  const lastDraft = useRef(null);
  const hold = useRef(null);                             // { until, pub } while the draft screen is held
  const [, endHold] = useState(0);
  if (liveMode === 'draft' && pub?.draft) { lastDraft.current = pub; hold.current = null; }
  else if (lastDraft.current && pub) {
    if (liveMode === 'boot' && !reducedMotion()) hold.current = { until: Date.now() + DRAFT_HOLD_MS, pub: heldDraftPub(lastDraft.current, pub) };
    lastDraft.current = null;
  }
  const held = hold.current && hold.current.until > Date.now() && liveMode !== 'result' ? hold.current.pub : null;
  useEffect(() => {
    if (!held) return undefined;
    const id = setTimeout(() => { hold.current = null; endHold((n) => n + 1); }, Math.max(0, hold.current.until - Date.now()));
    return () => clearTimeout(id);
  }, [held]);
  // Derived palette and own_* frames apply only inside a match, including briefing, draft and the result (§37.455).
  // Dialogs mount outside .gm, so the attribute is on <html>, not on the screen root.
  useEffect(() => {
    const el = globalThis.document?.documentElement;
    if (!el) return undefined;
    el.dataset.spMatch = '1';
    return () => { delete el.dataset.spMatch; };
  }, []);
  if (!pub || !gd.ready || !versionReady) {
    return html`<div class="screen gload">
      <${Spinner} size="lg" label=${pub ? 'LOADING DATA' : 'ENTERING SIMULATION'} />
      <p class="t-lo">${versionState === 'failed' && version ? t('版本数据未能通过校验，请刷新页面重试') : pub ? t('正在载入模拟数据…') : t('正在进入模拟…')}</p>
    </div>`;
  }
  const mode = phaseMode(pub.phase);
  let body;
  if (hasResult || mode === 'result') body = html`<${ResultScreen} />`;
  else if (mode === 'briefing') body = html`<${BriefingScreen} />`;
  else if (mode === 'diy') body = html`<${DiyCheckScreen} />`;
  else if (mode === 'draft' || held) body = html`<${BandDraftScreen} held=${held} />`;
  else body = html`<${MatchScreen} />`;
  return html`${body}
    ${voteRoom && (hasResult || mode === 'result') ? html`<${VersionVote} room=${voteRoom} class="vervote--float" />` : null}
    ${(away || autoplay) && !hasResult && mode !== 'result' && !ended ? html`<${AwayOverlay} />` : null}
    ${ended && !hasResult && mode !== 'result' ? html`<${MatchEnded} />` : null}
    ${!hasResult && mode !== 'result' ? html`<${TestConsole} />` : null}`;
}

// ---- match screen ----------------------------------------------------------------------------------------

/** A card of a unit of the battle on screen: a unit's, or a crate's / turret's (a device card with its `unitId`, #228). */
const inBattleCard = (d) => d?.kind === 'unit' || (d?.kind === 'device' && d.device?.unitId != null);

// Theme plate art of a phase banner (docs/THEMES.md). 联防 is PhasePopup (`data-banner="coop"`), not this map.
const THEME_PLATE = Object.freeze({ [PHASE.BATTLE_CHECK]: 'gameStart' });

function MatchScreen() {
  const lang = useLang(); // a language switch remounts the shop host (canvas text + localized data)
  useDocClass('sp-in-match');
  useEffect(() => { preloadPopupArt(); }, []);
  const pub = useStore((s) => s.match.public);
  const priv = useStore((s) => s.match.private);
  const field = useStore((s) => s.match.field);
  // 「同盟盟约速查」的干员名单：战场不在屏上的队友从 g.peek / m.peek 取
  const peek = useStore((s) => s.match.peek);
  const myId = useStore((s) => s.me.playerId);
  const conn = useStore((s) => s.connection, shallowEqual);
  const emotes = useStore((s) => s.emotes);
  const roomSolo = useStore((s) => s.room?.mode === 'solo');
  const roomSeats = useStore((s) => s.room?.seats ?? null);
  const spectator = useStore((s) => isSpectating(s.room, s.me.playerId));
  const playerSettings = useSettings();
  const metricsSetting = playerSettings.combatMetrics === true;
  // the installed official theme's pack (乌萨斯齐心团 / 可露希尔), every version: its bond rings and avatar badges (§37.205:
  // the discs stayed mint in 盟约, the owner 2026-11-14 「官方用不同的主题局内盟约层数的圆形图标颜色也是不一样的」), and since
  // §37.206 its round, result and 联防 banners too (ui/prefab/banners.js) — the 规程 themes in full on 盟约
  const themePf = usePrefabPack(data.get('local')?.groups, playerSettings.uiTheme);
  const pfPack = themePf;
  // the 规程 look (its shop, layout and bond row under the top bar): 规程, or a theme with the 规程 interface (regLook)
  const regView = regLook(data.get('config'), data.get('local')?.groups, playerSettings.uiTheme);
  const pfBanners = packBanners(pfPack);
  const pfStill = playerSettings.themeMotion === false;
  const pfSpine = pfPack ? themePack(playerSettings.uiTheme)?.character || null : null;
  // 完美连胜 / 领袖伤害 on the team panel's avatars (ui/avatarBadges.js, every version): the theme's own avatar prefabs,
  // else ac_n_initial's (loaded only when the theme has none); neither installed → the CSS stand-ins
  const badgeBase = usePrefabPack(hasAvatarBadges(themePf) ? null : data.get('local')?.groups, 'ac_n_initial', { includeDefault: true });
  const badgePack = avatarBadgePack(themePf, badgeBase);
  const teamBadges = useMemo(() => ({ pack: badgePack, still: pfStill }), [badgePack, pfStill]);
  // the pack's bond_icon_view_item rings (img_active / img_inactive, 75 units on a 58-unit disc) behind the bond discs
  const pfBondOn = themePf?.doc?.prefabs?.['bondicon/bond_icon_view_item'] ? themePf.sprite('bg_active') : '';
  const pfBondOff = pfBondOn ? themePf.sprite('bg_inactive') : '';
  const pfBondRings = pfBondOn && pfBondOff ? { '--pf-bond-on': `url("${pfBondOn}")`, '--pf-bond-off': `url("${pfBondOff}")` } : null;
  // the strategy column starts under the pack's countdown and the ready face on it (ui/prefab/hud.js countdownFoot), and
  // the DP counter under it moves down as far: 可露希尔's TV covered the strategy commands; the hand-made clock keeps both
  const cdFoot = useMemo(() => countdownFoot(themePf), [themePf]);
  const cdFootStyle = cdFoot > 0 ? { '--gm-cd-foot': `${cdFoot}rem` } : null;
  // gameplay plugins (DESIGN §32.6): the HUD corner's MOD mark — re-rendered only when the room's content changes
  const modRoom = useStore((s) => (s.room?.content?.vanilla === false ? s.room : null), (a, b) => (a?.content ?? null) === (b?.content ?? null));
  // the room's spectator seats for the top bar's 观战席 capsule (ui/hud.js SpectatorPill; GitHub #120): room.state keeps coming
  // during the match, the list is replaced only when a seat changes — shallowEqual keeps an unrelated push from re-rendering
  const specFacts = useStore((s) => ({
    list: Array.isArray(s.room?.spectators) ? s.room.spectators : null,
    isHost: !!s.room && s.room.hostId === s.me.playerId,
  }), shallowEqual);
  const gd = useGameData();

  const hostRef = useRef(null);
  const barRef = useRef(null);
  const hudElRef = useRef(null);                         // .gm__hud (inside the safe-area insets: the panels' frame)
  const { view, kind: viewKind } = useFieldView(hostRef);

  const [watching, setWatching] = useState(null);        // fieldId the player chose to watch (null = home)
  const [watchWho, setWatchWho] = useState(null);        // { fieldId, playerId }: the teammate picked with 前往查看
  const [drawer, setDrawer] = useState(null);            // 'enemies' | 'info' | null
  const [bondOpen, setBondOpen] = useState(null);        // { id, ownerId, from }: the bond popup and whose bond it shows
  const [bondsCollapsed, setBondsCollapsed] = useState(false);
  const [detail, setDetail] = useState(null);            // detail target
  // every shop / reward card opened by a tap is a new tap — `tap` in the target: two cards of one operator (the pool
  // deals duplicates) carry the same chess id and no piece, and each must say its 选中干员 (detailPanel selectVoiceKey)
  const cardTap = useRef(0);
  const [collapsed, setCollapsed] = useState(false);
  // GitHub #501: a g.refresh is still waiting for its reply — the shop's 刷新 action is single-flighted
  // (gameActions.js drops the second intent and the R hotkey). The canvas shop drops the click without painting
  // the button as locked; the DOM ShopBar fallback still disables it and says 正在刷新… (ui/shopBar.js).
  const [refreshBusy, setRefreshBusy] = useState(false);
  useEffect(() => onRefreshBusy(setRefreshBusy), []);
  const [rewardMin, setRewardMin] = useState(false);
  // 作战统计 (battle/metrics.js): a client-only local damage/healing panel — never uploaded to the server.
  // Off unless the setting is on. A gameplay-plugin room (modRoom: content.vanilla === false) is simulated in a
  // Worker, which has no damaged/heal data, so the button stays hidden. The hud.right ui-slot is not this gate.
  const [metricsOpen, setMetricsOpen] = useState(false);
  const showMetrics = metricsSetting && !modRoom && !spectator;
  useEffect(() => { if (!showMetrics) setMetricsOpen(false); }, [showMetrics]);
  const chatRoom = useStore(chatRoomCode);
  const [emoteOpen, setEmoteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [drag, setDrag] = useState(null);                // { uid, kind, id } while dragging a piece
  const [facing, setFacing] = useState(null);            // direction step: { uid, piece, row, col, grid, name }
  const [sel, setSel] = useState(null);                  // tapped own piece: { uid }
  const [selBusy, setSelBusy] = useState(false);
  const pieceActionBusy = useRef(false);
  const buyPending = useRef(new Set());
  const [holdSeq, setHoldSeq] = useState(0);             // bumped when a held piece is released (re-apply the prep state)
  const [hud, setHud] = useState(null);
  const [banner, setBanner] = useState(null);            // a phase's banner (PhaseBanner) or plate (ui/matchPopups.js PhasePopup: `plate`)
  const [roundPop, setRoundPop] = useState(null);        // the round-start plate (RoundPopup)
  // 协议启动！ (ui/protocolBoot.js): { key, at } while it shows — from the first frame when the screen opens in BATTLE_CHECK
  // (after the held draft screen), so the board never shows before it
  const [boot, setBoot] = useState(() => (pub?.phase === PHASE.BATTLE_CHECK && bootArtReady() ? { key: `${pub.phase}:${pub.round}`, at: Date.now() } : null));
  const [resultBox, setResultBox] = useState(null);      // the round's result box (ResultDialog), shown at SETTLE
  const [bossPlate, setBossPlate] = useState(null);      // ui/bossPlates.js: { kind: 'final'|'core'|'end', … , key }
  const [readyBusy, setReadyBusy] = useState(false);
  const [spBusy, setSpBusy] = useState(null);
  const [personalBusy, setPersonalBusy] = useState(null); // { choiceId, idx }: an older request cannot clear a newer pick
  const [layer, setLayer] = useState('ALL');             // 联防 / 最终攻势 camera: 'L' | 'ALL' | 'R'
  const [pen, setPen] = useState(false);                 // the camera shows the enemy preview pen (research 09 §2)
  const [camKind, setCamKind] = useState('prep');        // kind of the last camera request (data-camera)
  const [replace, setReplace] = useState(null);          // equip-replace dialog: { request, resolve }
  const [pauseBusy, setPauseBusy] = useState(false);
  // the leader ranking (ui/leaderRank.js, every version since §37.149). Shown whenever m.public carries leaderTop —
  // spectators included.
  // The 隐藏 choice is this browser's, remembered across reloads.
  const [leaderHidden, setLeaderHidden] = useState(() => loadLeaderRankHidden());
  const toggleLeaderRank = () => setLeaderHidden((v) => {
    const next = !v;
    saveLeaderRankHidden(next);
    return next;
  });
  const [armedCard, setArmedCard] = useState(null);     // the shop bar's armed card { kind, id } (merge tile cue)
  // Stage B: ac_s_closur ships the WebGL shop; a theme whose official group carries prefabs.json/card.json/
  // shop.json mounts it automatically. Other themes keep the existing ShopBar; any preload failure falls back
  // to it for the rest of the match. No rollout flag (rollback = switch theme).
  const [webglShop, setWebglShop] = useState({ status: 'idle', runtime: null });
  // The theme group lives in the local art manifest (data/local-assets.json), which arrives after this screen mounts
  // and is replaced when an official theme is imported. Subscribe to it, so the capability is re-read when the
  // manifest lands instead of waiting for whatever re-render happens to come next (a version push, a settings change).
  const [shopWebglGroups, setShopWebglGroups] = useState(() => data.get('local')?.groups || null);
  useEffect(() => {
    const read = () => setShopWebglGroups(data.get('local')?.groups || null);
    read();
    return data.subscribe((name) => { if (name === 'local') read(); });
  }, []);
  const shopWebglCapable = shopCapability(shopWebglGroups, playerSettings.uiTheme).ok;
  const cc = isClientCombat(pub);
  const battleState = useStore((s) => s.match.battle, shallowEqual); // local battle runner (client-side combat)

  const phase = pub?.phase;
  // the ranking leaves a tall right column alone (可露希尔's TV countdown, the overtime warning under it: §37.201)
  const leaderSpot = useLeaderRankSpot(isBossPhase(phase) && Array.isArray(pub?.leaderTop));
  const mode = phaseMode(phase);
  const combat = isCombatPhase(phase);
  const solo = roomSolo || String(pub?.modeId || '').includes('single');
  const players = sortedPlayers(pub);
  const meP = players.find((p) => p.playerId === myId) || null;
  // a spectator seat watches like an eliminated player (it has no m.private and no row in m.public)
  const alive = spectator ? false : priv ? priv.alive !== false : meP?.alive !== false;
  // 协议已失效 (ui/downedPlate.js): once, when the player's own `alive` — as read from real data, never a reload's empty
  // first view — turns false while a teammate is still in; 继续观战 closes it, 离开模拟 opens the exit dialog
  const [downed, setDowned] = useState(false);
  const wasAlive = useRef(undefined);
  useEffect(() => { preloadDownedArt(); }, []);
  useEffect(() => {
    if (!spectator && !priv && !meP) return;
    const was = wasAlive.current;
    wasAlive.current = alive;
    if (downedArtReady() && downedDue({ was, alive, spectator, pub, myId })) setDowned(true);
  }, [alive, !!(priv || meP)]);
  const home = homeFieldId(pub, myId);
  const watchingOther = !!watching && watching !== home && watching !== ownFieldId(myId);
  // Both the sidebar and 本局信息 follow the watched player in prep and combat; shared fields have no single owner.
  const fieldMembers = pub?.fields?.find(f => f.fieldId === field?.fieldId)?.players;
  const scoutPid = watchingOther && field ? (field.fieldId?.startsWith('n:') ? field.fieldId.slice(2)
    : fieldMembers?.length === 1 ? fieldMembers[0] : null) : null;
  const scoutBandId = scoutPid ? ownerBandId(pub, scoutPid) : null;
  const scoutBandOwner = scoutPid ? (players.find((p) => p.playerId === scoutPid)?.name || null) : null;
  const viewedEffects = watchingOther && field ? (field.effects ?? null) : priv?.effects;
  const personalChoice = !spectator && alive ? normalizePersonalChoice(pub, priv, myId) : null;
  const hasPersonalChoice = !!personalChoice;
  const roomRules = useStore((s) => s.room?.content?.rules ?? null);
  const morphMode = ruleOption(roomRules, 'morphPairing');
  const unequipAllow = ruleOption(roomRules, 'unequip') === 'allow';
  const prepLoadoutOpen = ruleOption(roomRules, 'prepLoadout') === 'prep';
  const hasOffers = !!pub?.offers?.length;
  const editable = !offerBlocksPrep(pub?.offers) && phase === PHASE.PREP && !!priv && alive && !priv.ready && !watchingOther && !hasPersonalChoice;
  // the phases that can draw a shop (showShop mounts the canvas in them; the preload below is seat-gated, not phase-gated)
  const shopPhase = phase === PHASE.PREP || phase === PHASE.SP_DRAFT || phase === PHASE.ROUND_START;
  const showShop = !!priv && alive && shopPhase && !watchingOther;
  // A seat that can own a shop at all: a spectator has no m.private and an eliminated seat has no shop to draw.
  // The preload is gated on this (a spectator / an eliminated seat must not install the theme's faces), not on the
  // current turn: the runtime is cached, so a ready shop survives combat instead of flipping back to the DOM bar.
  const seatHasShop = !!priv && alive;
  // which shop renders here: the gate is fail-closed (official theme/pack capability, preloaded runtime);
  // stand-ins and DIY are resolved by the card model, a spectator has no shop to draw.
  const webglShopOn = shopWebglGate({
    themeId: playerSettings.uiTheme,
    groups: shopWebglGroups,
    runtime: webglShop.status,
  });
  // The WebGL runtime (and the theme's @font-face sheet it installs) is preloaded only for a seat that can own a
  // shop, and the sheet is dropped when that seat loses it: a later mount installs it again (ui/shop/host.js
  // createShopHost), so nothing here has to know whether a canvas is currently mounted. The phase gate belongs to
  // showShop (the mount), not here: gating the load on it would show the DOM bar at the first prep of the match.
  useEffect(() => {
    // A seat without a shop must not install the theme's faces: preloadShopRuntime installs them before any host
    // exists, and a host that never mounts has no dispose to remove them. Leaving the seat or the match ends here.
    // No WebGL2 is the same dead end, reached before the runtime (and its font faces) load: the mount would
    // throw "WebGL2 is not available" and the sheet would have nothing to remove it.
    const plan = prepareShopRuntimePreload({ capable: shopWebglCapable, seatHasShop });
    if (plan.action !== 'load') {
      if (plan.action === 'skip') {
        setWebglShop((prev) => (prev.status === 'idle' ? prev : { status: 'idle', runtime: null }));
      } else {
        setWebglShop({ status: 'failed', runtime: null });
      }
      return undefined;
    }
    let dead = false;
    setWebglShop((prev) => (prev.status === 'loading' || prev.status === 'ready' ? prev : { status: 'loading', runtime: null }));
    preloadShopRuntime()
      .then((runtime) => {
        if (dead) {
          // A load that finishes after its seat lost the shop was made to install the theme's faces on the way
          // (preloadShopRuntime does it before it resolves). Nothing owns them now: a pending load means no canvas
          // of that runtime is mounted, and a later mount installs them again.
          uninstallThemeFontFaces();
          return;
        }
        // The same runtime (a cached load, e.g. a theme switched back) must not re-render this screen.
        setWebglShop((prev) => (prev.status === 'ready' && prev.runtime === runtime ? prev : { status: 'ready', runtime }));
      })
      .catch((err) => {
        if (dead) return;
        // The preload installs faces before it rejects. This seat is not mounting a host that would remove them.
        failShopCanvasFonts();
        setWebglShop({ status: 'failed', runtime: null });
        console.warn('[shop-webgl] preload failed; keeping the DOM shop bar', err);
      });
    return () => {
      dead = true;
      // The preload installs the theme faces before a host exists; a host that never mounted cannot remove them,
      // and a mount installs them again, so the sheet goes with the preload (idempotent: a host dispose is too).
      uninstallThemeFontFaces();
    };
  }, [shopWebglCapable, seatHasShop, playerSettings.uiTheme]);
  const layersDisabled = bondLayersFrozen(phase, data.get('config'));
  const sp = phase === PHASE.SP_DRAFT ? normalizeSp(pub?.sp, players) : null;
  const total = phaseTotalSeconds(pub, gd.config, myId);
  // solo pause: offered in the own battle; while m.public.paused every HUD clock stops at the pause moment
  const paused = isPaused(pub);
  const pauseSeenRef = useRef(null);
  if (!paused) pauseSeenRef.current = null;
  else if (pauseSeenRef.current == null) pauseSeenRef.current = serverNow();
  const frozenAt = paused ? frozenNow(pub, serverNow(), pauseSeenRef.current) : null;
  // live LP (user playtest #3 item 2): the own normal battle's counted leaks — the local runner's count (authoritative
  // or display replica) and the server's m.public players[].pendingLp, whichever is further (both only grow during a
  // round; a display replica stands still while the player watches a teammate's field, the server's count then moves
  // on) — cost min(lpCapPerRound, n) at settlement; shown at once until the settled m.private lands (ui/hud.js liveLp
  // keeps the base between renders); 联防 (user playtest #6 item 7): a leaker's enemies still standing on the 联防 field —
  // the local replica's count while it runs, else m.public players[].uniteLeft (ui/hud.js uniteRemaining) — replace it;
  // the teammates' rows take the same local counts (`uniteLocal`, ui/teamPanel.js rowLp)
  const lpBaseRef = useRef(null);
  const localLeaks = battleState && battleState.leaks ? battleState.leaks[ownFieldId(myId)] : undefined;
  const uniteLocal = phase === PHASE.UNITE && battleState && battleState.uniteLeft ? battleState.uniteLeft : null;
  const leaker = phase === PHASE.UNITE && Array.isArray(pub?.unite?.leakers) && pub.unite.leakers.includes(myId);
  const localLeft = leaker && uniteLocal ? (uniteLocal[myId] ?? 0) : undefined;
  const liveLpNow = liveLp(lpBaseRef.current, {
    phase, round: pub?.round, lp: priv?.lp, statsLeaks: priv?.stats?.leaks, alive,
    leaks: ownLeaks(localLeaks, meP?.pendingLp), cap: gd.config?.lpCapPerRound,
    uniteLeft: leaker ? uniteRemaining(localLeft, meP?.uniteLeft) : null,
  });
  lpBaseRef.current = liveLpNow.base;
  // what this round's battle cost me, kept while it runs for the result box and the 战斗结束 sound at SETTLE (GitHub
  // #235, PR #112 by @Convey123): by then the settlement has landed (Match.flush sends m.private before the SETTLE
  // m.public) and the live count reads 0. A per-round MAXIMUM — leaks only grow within a round, and a frame that lands
  // after the settlement must not wipe a real count — and only for a player in the round (a spectator seat or an
  // eliminated player fights nothing and gets no box, ui/gameLogic/phases.js battleResultBox). `unite`: a 联防 ran.
  const roundLossRef = useRef(null);
  if (isCombatPhase(phase) && alive) {
    const prev = roundLossRef.current;
    const same = !!prev && prev.round === pub?.round;
    const leaks = ownLeaks(localLeaks, meP?.pendingLp);
    roundLossRef.current = {
      round: pub?.round,
      leaks: same ? Math.max(prev.leaks, leaks) : leaks,
      cap: gd.config?.lpCapPerRound,
      unite: phase === PHASE.UNITE || (same && prev.unite),
    };
  }

  // latest values for event handlers bound once
  const live = useRef({});
  // the field the own pieces are deployed on: the own board, or the player's half of the boss field in a boss round's
  // prep (user playtest #5 item 7: legality and the legal-tile highlights read THOSE tiles, like the server)
  const deployField = deployFieldOf(pub, myId);
  // the own pieces' records: a DIY slot the player filled is its 自选 operator (0.2.0, m.private.diy — position, range,
  // name; gameLogic/diy.js), every other chess its data record
  const ownChess = (id) => { const c = gd.chess(id); return ownDiyRecord(c, live.current.priv, { chess: data.get('chess'), backups: data.get('backups') }) || c; };
  // what the own pieces show (names and art of the facing wheel, the underframe, the equip-replace dialog): a chess the
  // player does not own is its stand-in (0.2.0 补位 — the owner's recall of the official mode, 2026-10-06); rules keep
  // ownChess (the composed record carries the chess's identity anyway)
  const ownShown = (id) => { const c = ownChess(id); return ownStandIn(c, live.current.priv, data.get('backups')) || c; };
  // `data.locale()`: getChess reads the localized record. Without it a language switch mid-match keeps this context,
  // and anything that memoizes on it keeps the previous language's placement (GitHub #676).
  const placeCtx = useMemo(() => placementContext({
    priv, stage: gd.stage(pub?.stageId), editable, field: deployField, config: data.get('config'),
    getChess: (id) => { const c = gd.chess(id); return ownDiyRecord(c, priv, { chess: data.get('chess'), backups: data.get('backups') }) || c; },
    getToken: gd.token, getItem: gd.item, getEffect: gd.effect, backups: gd.backups, morphMode,
  }), [priv, pub?.stageId, editable, gd.ready, deployField, data.locale(), morphMode]);
  live.current = { pub, priv, field, view, editable, hasPersonalChoice, placeCtx, watching, watchWho, watchingOther, home, myId, alive, spectator, detail, drawer, bondOpen, emoteOpen, settingsOpen, exitOpen, drag, facing, sel, selBusy, pen, collapsedNow: collapsed, rewardMin, canvasShop: webglShopOn.on, localDone: false, canPause: false, paused };

  // ---- camera: every request goes through setCam, which remembers it for the pen's way back -----------------------
  // the own prep board: the normal board, or — in the prep of a boss round — the player's half of the boss field
  // (research 09 §1.2: the right-hand player's board mirrored; gameLogic prepCamera). The DOM fallback view keeps the
  // own board's layout there (every coordinate the UI handles is a board coordinate either way) and draws the tiles of
  // that half (ui/fallbackField.js: the legal fence tiles are floor, not the normal field's walls; user playtest #5 item 7).
  const prepCam = prepCamera(pub, myId);
  const prepCamKey = `${prepCam.kind}:${prepCam.opts.side}`;
  const prepCamSeen = useRef(prepCamKey);                // the prep camera last requested
  const camRef = useRef({ kind: 'prep', opts: { rect: { ...GEO.NORMAL_RECT }, side: 'L' } });
  // the previous frame applied the deploy zoom, so turning 设置「部署时收起商店」 off mid-drag can give it back.
  // It stays set when that release returns null only because the enemy pen is open (deployZoomRemember). [ASSUMED]
  const deployZoomedRef = useRef(false);
  const penRef = useRef({ on: false, collapsed: false });
  // shopFolded (the own prep board's folded-shop camera state) is derived with the prep-view flags below (showPrep).
  // 准备就绪 folds the shop bar, cancelling it unfolds the bar again (GitHub #138; gameLogic readyShopFold): the board is set,
  // the fight is what to look at — the board camera follows the fold like a hand-made one (the effect below). Inside the pen
  // the bar is folded for itself: the state it returns to is the one that changes.
  const readySeen = useRef(null);
  useEffect(() => {
    const cur = phase === PHASE.PREP && priv && alive && !watchingOther ? { round: pub?.round, ready: !!priv.ready } : null;
    const change = readyShopFold(readySeen.current, cur);
    readySeen.current = cur;
    if (!change) return;
    if (penRef.current.on) penRef.current.collapsed = change === 'fold';
    else setCollapsed(change === 'fold');
  }, [phase, pub?.round, priv?.ready, !!priv, alive, watchingOther]);
  const cancelFacingRef = useRef(() => {});
  const setCam = useCallback((kind, opts) => {
    // remembered without its flight time: the pen's way back (togglePen) repeats the framing, and a fold zoom's
    // FOLD_CAMERA_MS would replace the pen's own 0.25 s return (render/app.js PEN_CAMERA_MS)
    const { ms: _ms, instant: _instant, ...framing } = opts || {};
    camRef.current = { kind, opts: framing };
    setCamKind(kind);
    if (penRef.current.on) { penRef.current.on = false; setPen(false); setCollapsed(penRef.current.collapsed); }
    view?.setCamera(kind, opts);
  }, [view]);
  // 休整期 only; never while a piece is being placed (the wheel sits on a tile of the board camera)
  const penAvail = phase === PHASE.PREP && !!view && viewKind !== 'loading';
  /** Pan to the enemy preview pen (on) or back to the camera in use before (off). */
  const togglePen = useCallback((on) => {
    const P = penRef.current;
    if (!view || on === P.on) return;
    if (on) {
      const L = live.current;
      if (L.pub?.phase !== PHASE.PREP) return;
      if (L.facing) return;
      P.on = true;
      P.collapsed = L.collapsedNow;
      setPen(true);
      setSel(null);
      setDrawer(null);                                   // the pen replaces the list
      setBondOpen(null);                                 // the bond strip hides: its popup must not float over the pen
      setDetail((d) => (d?.kind === 'enemy' ? d : null)); // a shop card / unit card belongs to the board view
      setCollapsed(true);
      view.setCamera('pen', { side: camRef.current.opts?.side || 'L' });
      audio.sfx('click', { volume: 0.5 });
    } else {
      P.on = false;
      setPen(false);
      setCollapsed(P.collapsed);
      const c = camRef.current;
      view.setCamera(c.kind, c.opts);
      audio.sfx('back', { volume: 0.5 });
    }
  }, [view]);
  const togglePenRef = useRef(togglePen);
  togglePenRef.current = togglePen;

  // the stage as the own board looks: terrain 机变 cards open / reclassify tiles and remove crates (stageOverrides)
  const baseStage = gd.ready ? gd.stage(pub?.stageId) : null;
  const overrides = stageOverrides(priv, gd.effect);
  const overridesKey = JSON.stringify(overrides);
  const ownStage = useMemo(() => effectiveStage(baseStage, overrides), [baseStage, overridesKey]);

  // ---- field view wiring ---------------------------------------------------------------------------------
  const lastFieldRef = useRef(null);
  const viewModeRef = useRef(null);
  const snapUnitsRef = useRef(new Map());
  const bondTimerSnapRef = useRef(null);
  // the shown battle's device units (crates / “双眼皮” turrets: UnitInfo by id) — the meta's `units` plus the 'spawn' events,
  // for the tap on a device (gameLogic.deviceTipAt); the renderer's pick skips devices, a tap on one lands in tileClick
  const deviceUnitsRef = useRef(new Map());
  const hudRef = useRef(null);
  // b.ev / b.snap that arrive before the UI entered their field (the battle's first ticks race the m.public /
  // m.field re-render): kept per fieldId and replayed on enter so no unit's 'spawn' UnitInfo is ever lost.
  const evBufRef = useRef(new Map());   // fieldId → ev tuples since that field's m.field
  const snapBufRef = useRef(new Map()); // fieldId → latest snapshot
  // a new m.field for the field already on screen (a resync, or the runner re-showing it after a hidden-tab backlog
  // overflowed): its frames are buffered like a new field's until the enter effect re-enters it — enterBattle resets
  // the view, so a 'spawn' or form fx pushed in between used to be lost (placeholder views, the old model)
  const reentryRef = useRef(null);

  // prep rendering (own board) vs battle rendering (m.field). The field object present when prep starts is stale
  // (last round's battle): combat only enters an m.field pushed after that (a new object), and every new m.field
  // push (watch switch, reconnect) re-enters the battle view.
  const showPrep = (mode === 'prep' || mode === 'boot') && !watchingOther;

  // public issue #602: while a piece is picked up on the own prep board — a deploy / equip / reposition drag, or the
  // direction wheel a legal drop opens — the official client folds the shop and zooms to the shop-collapsed prep
  // camera (the same framing as 收起, left_prepare_camera_param), then gives the player's own shop state back. It is
  // derived from the interaction state only: `collapsed` (the 收起/展开 state) is never set by it.
  // 设置「部署时收起商店」 (default on). Off: a pickup changes neither the shop fold nor the camera.
  // Only an explicit false disables it. [ASSUMED] the label 「部署时收起商店」.
  const deployFold = deployFoldsShop({
    ownPrep: !!view && viewModeRef.current === 'prep' && showPrep, editable, pen, drag: !!drag, facing: !!facing,
    enabled: playerSettings.prepDeployFold !== false,
  });
  // the shop bar is shown folded (收起; the pen folds it for itself: the player's own state is the one it returns to) —
  // the own prep board then takes the official shop-collapsed camera (public issue #5, gameLogic prepCameraFor);
  // a deploy interaction folds it for the interaction's duration (public issue #602).
  const shopFolded = showShop && (pen ? penRef.current.collapsed : (collapsed || deployFold));
  // the shop bar / board layout's displayed fold: the player's 收起 state, temporarily folded while deploying.
  const deployPartial = deployFold && playerSettings.prepDeployFold === 'partial' && !collapsed;
  const barCollapsed = collapsed || (deployFold && !deployPartial);

  // own board (prep, or a battle field the player fights on) → the stage with the player's overrides; a teammate's
  // board → the plain stage (their overrides are not known here)
  const shownField = showPrep ? null : field;
  const shownMembers = shownField ? ((Array.isArray(pub?.fields) ? pub.fields : []).find((f) => f && f.fieldId === shownField.fieldId)?.players
    || (Array.isArray(shownField.players) ? shownField.players : null)) : null;
  const ownView = showPrep || (shownField ? (shownMembers ? shownMembers.includes(myId) : shownField.fieldId === ownFieldId(myId)) : !watchingOther);
  // every field is fought on the round's battlefield — 联防 too, its terrain, crates and water included (0.2.1, the
  // owner's decision of 2026-10-07; 0.2.0 drew the escaped levels' empty road there and restored the board on leaving)
  useEffect(() => {
    if (!view) return;
    const st = ownView ? ownStage : baseStage;
    if (st) view.setStage(st);
  }, [view, ownView, ownStage, baseStage]);
  // the stage behind the board ON SCREEN — the own one (机变 overrides applied) or, while watching a teammate, the plain
  // one — and how a tapped BOARD tile maps to it (GitHub issue #184: tileClick → gameLogic.terrainInfo). Everywhere but a
  // boss-prep board the two spaces are the same: a 最终攻势 / 隐秘核心 battle renders the stage's own rows (GEO.BOSS_RECT),
  // 联防 / normal rects are stage rows; the boss PREP draws the player's half (stage rows 2–5) as board rows 9–12
  // (render/prepfield.js toDisp), which is exactly gameLogic.fieldTile.
  live.current.terrainStage = ownView ? ownStage : baseStage;
  live.current.terrainTile = showPrep && (deployField === 'bossL' || deployField === 'bossR')
    ? (row, col) => fieldTile(deployField, row, col)
    : (row, col) => [row, col];
  // a battle on screen (not the prep board, not a scouted prep board): its crates and turrets are device UNITS, found by
  // unit; everything else answers by the stage's own device entries (gameLogic.deviceTipAt / deviceInfo, #228)
  live.current.deviceBattle = !!shownField && !shownField.prep;
  const staleFieldRef = useRef(null);
  const enteredFieldRef = useRef(null);
  const enteredViewRef = useRef(null);
  const pressSel = useRef(null);                         // the selected piece when the current field press began
  useEffect(() => {
    if (showPrep) audio.stopFieldSounds();
    return () => audio.stopFieldSounds(); // battle exit or game-screen unmount, including while the renderer loads
  }, [showPrep]);
  useEffect(() => {
    // Read before a view change clears the refs. A later refresh of this same field (g.watch / reshow replaces the
    // field object) must still know which battle the device units already noted belong to.
    const previousFieldId = lastFieldRef.current;
    const previousDevices = deviceUnitsRef.current;
    if (enteredViewRef.current !== view) {
      // A replacement engine has no field, even when the match's m.field object did not change. While it loads,
      // buffer frames instead of sending them to a null/destroyed view; its subscription below asks for fresh meta.
      enteredViewRef.current = view;
      enteredFieldRef.current = null;
      lastFieldRef.current = null;
      viewModeRef.current = null;
      reentryRef.current = null;
    }
    if (!view) return;
    if (showPrep) {
      if (field?.prep) staleFieldRef.current = field; // a prep scouting board is never a battle to enter
      if (viewModeRef.current !== 'prep') {
        audio.stopBondCue('battle');
        // the battle we just left (or whatever was stored before mount) must not be re-entered next combat;
        // an m.field that arrives during prep (the upcoming battle) is a new object and will be entered
        staleFieldRef.current = field;
        const pc = prepCameraFor(pub, myId, shopFolded);
        setCam(pc.kind, pc.opts);
        prepCamSeen.current = prepCamKey;
        viewModeRef.current = 'prep';
        lastFieldRef.current = null;
        enteredFieldRef.current = null;
        reentryRef.current = null;
        setHud(null);
      }
      if (priv) {
        view.setPrep(priv, { editable, canPlace: (uid, target) => canPlace(live.current.placeCtx, uid, target).ok });
        // stored facings (m.private board `dir`); the piece in the direction step shows the wheel's preview instead
        syncPieceDirs(view, priv, live.current.facing?.uid ?? null);
      }
      return;
    }
    const wanted = combat || mode === 'settle' || watchingOther;
    if (!wanted || !field || !field.fieldId || field === staleFieldRef.current || field === enteredFieldRef.current) return;
    if (watchingOther && !combat && field.fieldId !== watching) return; // an older push while switching
    if (lastFieldRef.current && lastFieldRef.current !== field.fieldId) setDetail((d) => (inBattleCard(d) ? null : d));
    enteredFieldRef.current = field;
    lastFieldRef.current = field.fieldId;
    reentryRef.current = null;
    viewModeRef.current = 'battle';
    snapUnitsRef.current = new Map();
    bondTimerSnapRef.current = null;
    const early = evBufRef.current.get(field.fieldId);
    evBufRef.current.delete(field.fieldId);
    // Crates and turrets are absent from a start-of-battle meta and arrive once, as spawn events. Re-entering the
    // same field from a refresh that repeats that meta (the subscription below asks for one) must not drop them.
    const noted = noteDeviceUnits(new Map(), { units: field.units, events: early });
    deviceUnitsRef.current = deviceUnitsForEntry(previousDevices, noted, previousFieldId != null && previousFieldId === field.fieldId);
    // The renderer clears its unit metadata on entry too. Restore known devices there as well as in the card lookup;
    // otherwise their next HP tuple becomes an unknown enemy whose pieceClick consumes the device's tileClick.
    const units = Array.isArray(field.units) ? [...field.units] : [];
    const ids = new Set(units.map((u) => u?.id));
    for (const [id, info] of deviceUnitsRef.current) if (!ids.has(id)) units.push(info);
    view.enterBattle({ ...field, units });
    const earlySnap = snapBufRef.current.get(field.fieldId);
    snapBufRef.current.delete(field.fieldId);
    // a scouted prep board frames like the own prep with the shop folded (the bench row included, app.js camRect);
    // 'prep' expands the rect's top to the hand row
    const kind = field.prep ? 'prep' : (field.kind === 'hidden' ? 'boss' : field.kind || 'normal');
    const pf = (Array.isArray(pub?.fields) ? pub.fields : []).find((f) => f && f.fieldId === field.fieldId);
    const members = Array.isArray(pf?.players) ? pf.players : Array.isArray(field.players) ? field.players : [];
    const sides = field.sides && typeof field.sides === 'object' ? field.sides : null;
    // a scouted board of a boss round's prep (Match.prepFieldMeta: the boss-field rows, `side` = the scouted player's
    // half) is framed by the boss-field prep camera of that half — the leader standing at its spawn (item 55)
    const side = field.prep && (field.side === 'L' || field.side === 'R') ? field.side
      : sides && sides[myId] ? sides[myId] : members.length > 1 && members.indexOf(myId) === 1 ? 'R' : 'L';
    // local simulation (client-side combat) feeds a frame per animation frame: no network jitter buffer
    view.raw?.setLocalFeed?.({ on: !!field.local, speed: field.speed });
    // a lone 联防 helper starts on its own half with the ‹ › pill on that half (全景 stays one press away)
    const helperHalf = field.prep ? null : loneHalf(field);
    setLayer(helperHalf || 'ALL');
    // a lone player's boss field (solo modes, the odd player of a co-op Final Assault: the `_s` templates route every
    // enemy to the left objective) is framed on its own half like the ‹ › half view; pairs start on 全景
    const lone = kind === 'boss' && members.length === 1;
    setCam(kind, helperHalf ? layerCamera(field, helperHalf, side)
      : lone ? { rect: field.rect, side, half: true } : { rect: field.rect, side, ...(field.prep ? { shop: false } : {}) });
    audio.setFieldUnits(field.units);
    if (early && early.length) {
      // replay state-bearing events only (a burst of stale hit sparks / damage numbers would look wrong)
      view.pushEvents(early);
      audio.handleBattleEvents(audioEarly(early));   // (the 'spawn' tuples only: the sound would replay every old death, deploy and cast)
    }
    if (!earlySnap && (field.prep || !combat) && Array.isArray(field.units)) {
      // prep scouting: no battle snapshots follow. A later m.field for this board (the teammate moved) re-enters
      // above and places the units again, including an empty board (GitHub #87).
      view.pushSnapshot({
        fieldId: field.fieldId, gt: 0,
        units: field.units.filter((u) => u && u.id != null).map((u) => [u.id, Number(u.x) || 0, Number(u.y) || 0, u.maxHp || 1, u.maxHp || 1, 0, 0, 0, 0]),
      });
    }
    if (earlySnap) {
      bondTimerSnapRef.current = earlySnap;
      view.pushSnapshot(earlySnap);
      if (Array.isArray(earlySnap.units)) {
        snapUnitsRef.current = new Map(earlySnap.units.filter(Array.isArray).map((t) => [t[0], t]));
      }
      hudRef.current = snapHud(earlySnap);
      setHud(hudRef.current);
    }
  }, [view, showPrep, priv, editable, field, combat, mode, watchingOther, watching, holdSeq]);

  // A finished field has a cosmetic tail; a paused/stalled field retains its combat pose.
  useEffect(() => {
    if (!view || showPrep || !field?.fieldId || field.prep) return;
    const pf = pub?.fields?.find((f) => f.fieldId === field.fieldId);
    const done = field.local ? battleState?.fieldId === field.fieldId && battleState.done : pf?.live === false;
    if (done || field.live === false) view.finishBattle?.();
  }, [view, showPrep, field, battleState?.fieldId, battleState?.done, pub?.fields]);

  // the round start (PR #416 by @Cromemadnd; the maintainer's confirmation from official play, 2026-10-13): the own board's
  // pieces replay their Start clip and landing sound one after another in deployment order — once per round, in 回合开始, on
  // the own board only (gameLogic roundStartReplay). After the wiring effect above, so the view already holds this state's
  // pieces; the round counts as replayed only once the view took the sequence (a view still loading or a board not built
  // yet is asked again on the next render of the phase), and a reconnect or a re-render of the round plays nothing more.
  const replayedRef = useRef(null);
  useEffect(() => {
    const plan = roundStartReplay({ phase, round: pub?.round, replayed: replayedRef.current, ownBoard: showPrep && alive && !spectator, board: priv?.board });
    if (plan && view && view.replayDeploys?.(plan.uids) > 0) replayedRef.current = plan.round;
  }, [view, phase, pub?.round, priv, showPrep, alive, spectator]);

  // battle frames straight from the socket (server-run combat, 20 Hz) or from the local simulation (client-side combat,
  // battle/runner.js, every animation frame) — never through the store. Frames go to the view as received: the game
  // time travels as `gt` and the render engine reads it (render/interp.js frameTime).
  useEffect(() => {
    let last = 0;
    let pending = null;
    const flush = () => { pending = null; last = performance.now(); setHud(hudRef.current); };
    const onFieldMeta = (msg) => {
      if (!msg || typeof msg.fieldId !== 'string') return;
      evBufRef.current.set(msg.fieldId, []);
      snapBufRef.current.delete(msg.fieldId);
      if (msg.fieldId === lastFieldRef.current) {
        reentryRef.current = msg.fieldId;
        bondTimerSnapRef.current = null;
      }
    };
    // the field the view shows now (null while a re-entry of it is pending: its frames are buffered)
    const shownId = () => (reentryRef.current && reentryRef.current === lastFieldRef.current ? null : lastFieldRef.current);
    const onSnap = (snap) => {
      const cur = shownId();
      if (!snap || typeof snap !== 'object') return;
      if (!cur || (snap.fieldId && snap.fieldId !== cur)) {
        if (typeof snap.fieldId === 'string') snapBufRef.current.set(snap.fieldId, snap);
        return;
      }
      bondTimerSnapRef.current = snap;
      view?.pushSnapshot(snap);
      if (Array.isArray(snap.units)) {
        const mp = new Map();
        for (const t of snap.units) if (Array.isArray(t)) mp.set(t[0], t);
        snapUnitsRef.current = mp;
      }
      hudRef.current = snapHud(snap);
      const dt = performance.now() - last;
      if (dt >= HUD_HZ_MS) flush();
      else if (!pending) pending = setTimeout(flush, HUD_HZ_MS - dt);
    };
    const onEv = (msg) => {
      const cur = shownId();
      if (!msg || !Array.isArray(msg.ev)) return;
      if (!cur || (msg.fieldId && msg.fieldId !== cur)) {
        if (typeof msg.fieldId !== 'string') return;
        const buf = evBufRef.current.get(msg.fieldId) || [];
        // only state-bearing tuples are replayed later (see the enter effect)
        for (const e of msg.ev) if (keepEarly(e)) buf.push(e);
        if (buf.length > 1500) buf.splice(0, buf.length - 1500);
        evBufRef.current.set(msg.fieldId, buf);
        if (evBufRef.current.size > 8) evBufRef.current.delete(evBufRef.current.keys().next().value);
        return;
      }
      view?.pushEvents(msg);
      noteDeviceUnits(deviceUnitsRef.current, { events: msg.ev });
      audio.handleBattleEvents(msg.ev);
    };
    // 干员语音 (结算): the own battle's result just came in — the operator's line depends on how it went
    // (完美作战 ⇒ 3星结束行动, 绝境 / 终极 ⇒ 完成高难行动, 有漏怪 ⇒ 非3星结束行动, 一个没杀 ⇒ 行动失败)
    const onResult = (msg) => {
      try {
        if (!msg || !msg.result) return;
        const st = store.get();
        const pid = st.me?.playerId;
        const mine = (pid && msg.result.perPlayer && msg.result.perPlayer[pid]) || null;
        const diff = st.match?.public?.difficulty;
        // the speaker comes from THIS battle's own field (`mine.unitsEnd`), not from the field on screen: watching a
        // teammate used to make THEIR operator say the viewer's line (review on #73). unitsEnd names chess ids: the
        // record the own piece shows gives the operator whose voice bank speaks — a 补位 piece's stand-in (its own
        // voice, like its 选中 line) and a filled 自选 slot's operator (ownShown), else the chess record's charId
        const who = resultSpeakerOf(mine, Math.random, (id) => ownShown(id)?.assets?.voice ?? ownShown(id)?.charId ?? null);
        if (!who) return;
        const charId = who.charId;
        // …in the outfit this seat's piece wears (#733): this seat's public choice for the operator that record shows
        const body = ownShown(who.defId)?.charId || charId;
        const skinKey = ownerSkin(body, { ownerId: pid, myId: pid, players: st.match?.public?.players || [] });
        audio.voice(charId, resultVoiceSlot({
          perfect: !!(mine?.perfect),
          leaked: Array.isArray(mine?.leaked) ? mine.leaked.length : 0,
          killed: mine?.killed ?? msg.result.killed,
          total: mine?.total ?? msg.result.total,
          hard: diff === 'HARD' || diff === 'ABYSS',
        }), skinKey ? { skinKey, skinCharId: body } : {});
      } catch { /* ignore */ }
    };
    const offs = [net.on('m.field', onFieldMeta), net.on('b.snap', onSnap), net.on('b.ev', onEv)];
    if (battleRunner) offs.push(battleRunner.on('field', onFieldMeta), battleRunner.on('snap', onSnap), battleRunner.on('ev', onEv), battleRunner.on('result', onResult));
    // Metadata must include enemies/tokens spawned before this renderer existed, not only events buffered during
    // loading. Subscribe first so the reshow's metadata and snapshot take the ordinary buffered re-entry path.
    if (view && !showPrep && field?.fieldId) {
      if (field.local) battleRunner?.reshow();
      else if (combat || watchingOther) {
        const who = watchWho?.fieldId === field.fieldId ? watchWho.playerId : null;
        net.request('g.watch', { fieldId: field.fieldId, ...(who ? { playerId: who } : {}) }).catch(() => {});
      }
    }
    return () => { for (const off of offs) { try { off(); } catch { /* ignore */ } } clearTimeout(pending); };
  }, [view]);

  // the prep board moves while prep is shown (a boss round's prep begins, or a teammate left and the pairs changed):
  // the next camera of the own board (the direction wheel sits on a board tile — it closes first)
  useEffect(() => {
    if (prepCamSeen.current === prepCamKey) return;
    prepCamSeen.current = prepCamKey;
    if (!view || viewModeRef.current !== 'prep' || !showPrep) return;
    if (live.current.facing) cancelFacingRef.current();
    setSel(null);
    const pc = prepCameraFor(pub, myId, shopFolded);
    setCam(pc.kind, pc.opts);
  }, [view, prepCamKey, showPrep]);

  // the shop bar folded (收起) or unfolded on the own prep board (public issue #5: the board did not grow, while the
  // battle and scouting views had no bar to make room for): the official shop-collapsed camera or the shop camera
  // again, flown like any camera change. Never over the pen or a teammate's board or in battle; a hand-made fold is
  // deferred while a piece is dragged or its direction is chosen (the drop target and the wheel sit on tiles of the
  // camera in use) and this effect runs again when that ends (gameLogic foldCamera). Picking reads the camera of
  // every frame (render/pick.js). A deploy interaction is the opposite (public issue #602, gameLogic
  // deployFoldsShop) while 设置「部署时收起商店」 is on: it zooms to the shop-collapsed camera as soon as the piece is
  // picked up, for the drag and the wheel's whole duration, and restores the player's own shop state when it ends.
  // Turning the setting off mid-drag releases that zoom on this one frame even while the piece is still held
  // (deployZoomedRef); later frames of the same drag do not, so a hand-made 收起 still waits. Opening 敌方情报
  // during the held drag makes that release frame return null; the zoom stays owed until the pen closes
  // (deployZoomRemember). [ASSUMED] no official source settles that order.
  useEffect(() => {
    const step = deployZoomStep(deployZoomedRef.current, deployFold);
    const next = prepDeployCamera({
      pub, myId, deployFold, partial: deployPartial, releaseDeploy: step.release, folded: shopFolded,
      ownPrep: !!view && viewModeRef.current === 'prep' && showPrep,
      pen, busy: !!drag || !!facing, current: camRef.current,
    });
    // a null release because the pen is open stays owed; a null only because the camera already
    // matches the player's fold spends it. [ASSUMED]
    deployZoomedRef.current = deployZoomRemember(step, { next, pen });
    // the fold zoom and the restore fly with the short FOLD_CAMERA_MS, not a generic camera flight
    if (next) setCam(next.kind, { ...next.opts, ms: FOLD_CAMERA_MS });
  }, [view, deployFold, deployPartial, shopFolded, showPrep, pen, !!drag, !!facing, prepCamKey]);

  // 联防 / 最终攻势: the ‹ › pill moves the camera between the field's halves and 全景 (research 09 §3.1)
  useEffect(() => {
    if (!view || !field || !field.local || !isCombatPhase(phase)) return;
    if (!cameraLayers(field, pub, myId).length) return;
    const kind = field.kind === 'hidden' ? 'boss' : field.kind;
    setCam(kind, layerCamera(field, layer, sidesOf(field)[myId] || 'L'));
  }, [layer]);

  // 前往查看 of a teammate on a two-half shared field (a 联防 leaker / an eliminated spectator tapping a helper or a pair
  // player): the camera goes to that player's half, so the ‹ › pill reads "👁 name" like the strip's tag (DESIGN §20.15;
  // official observing targets a player, research 09 §3.1). Once per pick and per field entered (entering resets 全景).
  const whoAppliedRef = useRef({ who: null, field: null });
  useEffect(() => {
    const who = watchWho;
    if (!view || !who || !field || field.fieldId !== who.fieldId || !field.local || !isCombatPhase(phase)) return;
    const A = whoAppliedRef.current;
    if (A.who === who && A.field === field) return;
    whoAppliedRef.current = { who, field };
    const k = playerLayer(field, pub, myId, who.playerId);
    if (!k) return;
    setLayer(k);
    // the camera directly too: when the layer state already equals k the [layer] effect would not run
    setCam(field.kind === 'hidden' ? 'boss' : field.kind, layerCamera(field, k, sidesOf(field)[myId] || 'L'));
  }, [view, watchWho, field, phase]);

  // graceful degradation: without WebGL / the render engine the DOM view takes over — say so once per match
  const fallbackNotified = useRef(false);
  useEffect(() => {
    if (viewKind !== 'fallback' || fallbackNotified.current) return;
    let asked = null;
    try { asked = new URLSearchParams(globalThis.location?.search || '').get('render'); } catch { asked = null; }
    if (asked === 'fallback' || globalThis.__SP_RENDER__ === 'fallback') return;
    fallbackNotified.current = true;
    toast(t('渲染器暂时未能加载，已切换为简化视图（功能不受影响，可刷新重试）'), 'info', { ttl: 5000 });
  }, [viewKind]);

  // phase changes: banners, sounds, resets
  const phaseKey = `${phase}:${pub?.round}`;
  const prevPhase = useRef(null);
  const resultSeq = useRef(0);                           // re-keys the result box (ResultDialog) at every SETTLE
  useEffect(() => {
    const prev = prevPhase.current;
    prevPhase.current = phase;
    if (prev === phase) return;
    const b = phaseBanner(phase, pub, { alive, spectator });
    // BATTLE_CHECK: the official 协议启动！ screen once its sprites are in (ui/protocolBoot.js); 最终攻势 / 隐秘核心已解锁
    // open with the official plates once their art is in (ui/bossPlates.js); else 回合开始 has the round plate
    // (回合 NN · 获得 +N; 观战中 under it for a watcher, from the banner), 联防 a plate with the banner's words
    // (ui/matchPopups.js); the other phases keep the banner. The screen and the plates replace a banner still on screen
    // from a phase shorter than it (everyone ready at once; the dev mock opening at PREP)
    const plate = phasePopupOf(phase, b);
    if (phase === PHASE.BATTLE_CHECK && bootArtReady()) { setBanner(null); setBoot((b) => (b && b.key === phaseKey ? b : { key: phaseKey, at: Date.now() })); }
    else if (phase === PHASE.FINAL_ASSAULT && bossPlateArtReady()) { setBanner(null); setBossPlate({ kind: 'final', ...finalPlateRows(pub), key: phaseKey }); }
    else if (phase === PHASE.HIDDEN_CORE && bossPlateArtReady()) { setBanner(null); setBossPlate({ kind: 'core', key: phaseKey }); }
    else if (phase === PHASE.ROUND_START && b && pub?.round > 0) {
      setBanner(null);
      setRoundPop({ round: pub.round, left: roundsToBoss(pub), sub: b.sub, watching: spectator || !alive, key: phaseKey });
    } else if (plate) setBanner({ ...plate, plate: true, phase, key: phaseKey });
    else if (b) setBanner({ ...b, key: phaseKey, banner: THEME_PLATE[phase] || null });
    else setBanner(null);
    if (phase === PHASE.ROUND_START) audio.sfx('roundStart');
    else if (phase === PHASE.PREP) audio.sfx('rest', { volume: 0.7 });
    else if (phase === PHASE.COMBAT) audio.sfx('battleStart');
    else if (phase === PHASE.UNITE) audio.sfx('defenceUnite');
    else if (phase === PHASE.FINAL_ASSAULT) audio.sfx(solo ? 'bossRoundSingle' : 'bossRoundTeam');
    else if (phase === PHASE.HIDDEN_CORE) audio.sfx('bossRoundSecret');
    else if (phase === PHASE.SP_DRAFT) audio.sfx('draft');
    else if (phase === PHASE.SETTLE) {
      // the official 战斗结束 sound and result box (GitHub #235, PR #112 by @Convey123; ui/gameLogic/phases.js): the LP this
      // round cost ME — after a 联防 the authority's own charge (m.public.uniteResult.losses: a leaker pays for the
      // survivors, not for its own battle's leaks), else the own battle's as kept while it ran (roundLossRef)
      const kept = roundLossRef.current;
      roundLossRef.current = null;
      const cost = kept && kept.round === pub?.round ? kept : null;
      const sfx = battleOverSfx(cost, pub?.uniteResult?.losses?.[myId]);
      if (sfx) audio.sfx(sfx);
      const box = uniteResultBox(pub?.uniteResult, myId) || battleResultBox(cost);
      resultSeq.current += 1;
      // the charge the red box names (the 规程 pack's round_result writes it in its own tag): the 联防's, else the own battle's
      const unitedLoss = Number(pub?.uniteResult?.losses?.[myId]);
      const loss = Number.isFinite(unitedLoss) ? Math.max(0, Math.trunc(unitedLoss)) : ownRoundLoss(cost);
      if (box) setResultBox({ ...box, perfect: box.tone === 'mint', loss, key: `result:${pub?.round}:${resultSeq.current}` });
    }
    // the server resets every watcher to its own field on phase changes — but an eliminated player / spectator seat
    // keeps the prep board it follows from 回合开始 through 机变 and 休整期 (Match._followScout re-points it only at the
    // round start): resetting here would fly the camera home and back at every prep phase (item 56)
    const keepScout = (phase === PHASE.SP_DRAFT || phase === PHASE.PREP) && (!alive || spectator)
      && typeof live.current.watching === 'string' && live.current.watching.startsWith('n:');
    if (!keepScout) {
      setWatching(null);
      setWatchWho(null);
    }
    // the pen is a 休整期 view: leaving prep returns the camera (the next setCam would, too)
    if (phase !== PHASE.PREP && penRef.current.on) togglePenRef.current(false);
    // a battle unit's panel (live HP of a unit of the fight that just ended) never outlives its battle
    if (!isCombatPhase(phase) && phase !== PHASE.SETTLE) setDetail((d) => (inBattleCard(d) ? null : d));
    if (isCombatPhase(phase)) { setCollapsed(false); setDrag(null); view?.highlightTiles(null, null); }
    setSel(null);
    if (phase !== PHASE.PREP) setRewardMin(false);
    setSpBusy(null);
  }, [phaseKey]);
  // 协议启动！ fades once BATTLE_CHECK is over (ProtocolBoot `leaving`) — not before BOOT_MIN_MS, so its animation plays
  // whole after the held draft screen (normally both end together, see DRAFT_HOLD_MS) — then goes; the round plate
  // comes in as it starts to leave, with the HUD's entry (hudIn, below) — over a top bar already coming in —, inside
  // 回合开始's 2 s
  const bootDone = !!boot && phase !== PHASE.BATTLE_CHECK;
  const [bootLeaving, setBootLeaving] = useState(false);
  // 规程: the official loading screen (OPERATION / the mode code / its name) between 协议启动！ and the board, BOOT_LOADING_MS
  // (ui/regulationBoot.js) — the round plate and the HUD entry wait for the fade, as they wait for 协议启动！ itself;
  // 协议启动！ itself stays BOOT_FLY_MS longer (its map fly-through), which the loading screen gives back
  const regBoot = regBootFamily(data.get('config'));
  const [bootLoading, setBootLoading] = useState(false);
  useEffect(() => {
    if (!bootDone) return undefined;
    let out = 0;
    let load = 0;
    const leave = () => {
      setBootLeaving(true);
      out = setTimeout(() => { setBoot(null); setBootLeaving(false); setBootLoading(false); }, BOOT_LEAVE_MS);
    };
    const id = setTimeout(() => {
      if (regBoot) { setBootLoading(true); load = setTimeout(leave, BOOT_LOADING_MS); } else leave();
    }, Math.max(0, (boot.at || 0) + BOOT_MIN_MS + (regBoot ? BOOT_FLY_MS : 0) - Date.now()));
    return () => { clearTimeout(id); clearTimeout(out); clearTimeout(load); };
  }, [bootDone]);
  // 进场 (PR #827; the maintainer's decision of 2026-10-21): the HUD waits hidden only while 协议启动！ is on screen and
  // comes in as soon as it starts to leave (ProtocolBoot `leaving`), so the first round's 回合开始 kettles and plate play
  // over a visible top bar — the event's top bar is up from the end of 协议启动 (video 7:51) through the round-1 kettles
  // (7:55–7:58) and plate (7:57–8:01). It waits for 协议启动！ alone, never for the plate. A plugin window over
  // BATTLE_CHECK hides 协议启动！ (`boot && !hasOffers` below), so the HUD is not held behind that veil either. Without
  // the art pack (no `boot`) or with reduced motion the HUD is simply there. [ASSUMED] the entry motion itself — its
  // order and its ~1.2 s (css/screens/game.css 进场) — read off the footage by the PR's author, and starting it as the
  // fade starts rather than when it ends. The HUD comes in once per 协议启动！ (`hudCame`, its boot.key): when a plugin
  // window over BATTLE_CHECK closes, 协议启动！ shows again for its fade, and the HUD that came in behind the window
  // stays (l2 review nit: it used to hide and play the whole entry a second time).
  const bootShown = !!boot && !hasOffers && !bootLeaving;
  const hudCame = useRef(null);
  const [hudIn, setHudIn] = useState(() => (bootShown && !reducedMotion() ? 'wait' : null)); // null | 'wait' | 'enter'
  useEffect(() => {
    if (bootShown) { if (!reducedMotion() && hudCame.current !== boot.key) setHudIn('wait'); return; }
    if (boot) hudCame.current = boot.key;
    setHudIn((s) => (s === 'wait' ? 'enter' : s));
  }, [bootShown]);
  useEffect(() => {
    if (hudIn !== 'enter') return undefined;
    const id = setTimeout(() => setHudIn(null), 1200);
    return () => clearTimeout(id);
  }, [hudIn]);

  // what the round start paid (the round plate's 获得 +N): the funds this round's ROUND_START shows against the funds the
  // phase before it opened with — nothing is bought in SETTLE / BATTLE_CHECK, so that is the balance before the income,
  // whichever of m.public (the phase) and m.private (the funds) arrives first. null until both are known (a reload).
  const fundsRef = useRef({ key: null, open: null, base: null, round: null, now: null });
  {
    const f = fundsRef.current;
    const v = Number.isFinite(priv?.funds) ? priv.funds : null;
    if (f.key !== phaseKey) {
      if (phase === PHASE.ROUND_START) { f.round = pub?.round ?? null; f.base = f.open; f.now = null; }
      f.key = phaseKey;
      f.open = v;
    }
    if (phase === PHASE.ROUND_START && v != null) f.now = v;
  }
  const roundGain = (() => {
    const f = fundsRef.current;
    return roundPop && f.round === roundPop.round && f.base != null && f.now != null ? Math.max(0, f.now - f.base) : null;
  })();

  // the run's end in the server's last pause before RESULT (ui/bossPlates.js endPlateOf: the hidden round over, the team
  // fallen in the 最终攻势 or eliminated at a settlement — 模拟中断 then takes the result box's place); never delays RESULT
  useEffect(() => { preloadBossPlateArt(); }, []);
  const endKind = bossPlateArtReady() ? endPlateOf(phase, pub) : null;
  useEffect(() => {
    if (!endKind) return;
    setResultBox(null);
    setBossPlate({ kind: 'end', end: endKind, key: `end:${phaseKey}` });
  }, [endKind, phaseKey]);

  useEffect(() => {
    setPersonalBusy((b) => b?.choiceId === personalChoice?.id ? b : null);
    if (!personalChoice) return;
    setSel(null);
    setDetail(null);
    setArmedCard(null);
    setDrag(null);
    view?.highlightTiles(null, null);
    cancelFacingRef.current();
  }, [personalChoice?.id, view]);

  // a reload / reconnect while watching a teammate's battle after the own one (client-side combat): the server resends
  // the watched field, the fresh screen adopts it as watched once per battle — the observing pill, 返回战场 and the own
  // row work again, and the bond strip's "👁 name" matches the HUD (battle/observe.js resumedWatch)
  const seenBattleRef = useRef(null);
  useEffect(() => {
    const r = resumedWatch(battleState, { pub, myId, alive, watching, seen: seenBattleRef.current });
    seenBattleRef.current = r.seen;
    if (r.fieldId) setWatching(r.fieldId);
  }, [battleState?.battleId, battleState?.loading, !!pub]);

  // timer ticks (≤ 10 s) while the player still has something to do
  const cd = countdownState(pub?.deadline, serverNow(), total);
  useTicker(cd.remain != null && cd.remain <= 10 ? 1000 : 0);
  const lastTick = useRef(null);
  useEffect(() => {
    if (cd.remain == null || cd.remain > 10 || cd.remain === lastTick.current) return;
    lastTick.current = cd.remain;
    const busyPrep = phase === PHASE.PREP && priv && !priv.ready && alive;
    const myPick = sp && (solo || sp.turnPid === myId) && !sp.pickOf.has(myId);
    if ((busyPrep || myPick) && cd.remain > 0) audio.sfx('timer', { volume: 0.6 });
  });

  // Interface-theme voice (docs/THEMES.md). The snapshot is compared by value; an unchanged view adds no line.
  // The effect reads the view from this render, the one that changed the key.
  const themeViewRef = useRef(null);
  themeViewRef.current = {
    phase,
    round: pub?.round,
    bossRound: pub?.bossRound,
    hiddenRound: pub?.hiddenRound,
    lp: Number.isFinite(priv?.lp) ? priv.lp : null,
    shopLevel: priv?.shop?.level,
    frozen: priv?.shop?.frozen === true,
    countdownWarn: !!(cd.warn && cd.remain > 0),
    bonds: priv?.bonds,
    rewardOffer: priv?.shop?.rewardOffer,
  };
  const themeSnapKey = JSON.stringify(themeViewSnap(themeViewRef.current));
  useEffect(() => { noteThemeView(themeViewRef.current); }, [themeSnapKey]);

  // One owner for both shared-draft turn cues: the current human turn gets one cue, with the renderer chosen when its
  // cue actually plays. Solo, spectators, eliminated seats and already-picked seats stay silent. The local
  // draft serial distinguishes repeated drafts with identical cards in one mounted match; pickedCount distinguishes
  // sequential turns. The seen set prevents a stale / returned turn from replaying after it has already been consumed.
  const cueDraftRef = useRef({ signature: null, serial: 0, active: false });
  if (!pub) cueDraftRef.current = { signature: null, serial: 0, active: false };
  else if (sp) {
    const signature = JSON.stringify([pub.round ?? null, sp.family, pub.sp?.eventId ?? null,
      sp.order, sp.cards.map((c) => [c.id ?? null, c.effectId ?? null, c.itemId ?? null, c.enemyKey ?? null])]);
    if (!cueDraftRef.current.active || cueDraftRef.current.signature !== signature) {
      cueDraftRef.current = { signature, serial: cueDraftRef.current.serial + 1, active: true };
    }
  } else if (cueDraftRef.current.active) cueDraftRef.current = { ...cueDraftRef.current, signature: null, active: false };
  const turnCueKey = spTurnCueKey(pub, sp, { myId, solo, alive, spectator, draftToken: cueDraftRef.current.serial });
  const cueSeenRef = useRef(new Set());
  const cueStartRef = useRef(null);
  if (!pub) { cueSeenRef.current.clear(); cueStartRef.current = null; }
  if (!turnCueKey) cueStartRef.current = null;
  else if (cueStartRef.current?.key !== turnCueKey) {
    if (cueSeenRef.current.has(turnCueKey)) cueStartRef.current = null;
    else {
      cueSeenRef.current.add(turnCueKey);
      cueStartRef.current = { key: turnCueKey };
    }
  }
  const turnCue = cueStartRef.current?.key === turnCueKey ? cueStartRef.current : null;
  const currentTurnCueRef = useRef(null);
  currentTurnCueRef.current = turnCue?.key ?? null;
  const turnRendererRef = useRef(null);
  turnRendererRef.current = {
    renderer: pfBanners.yourTurn ? 'theme' : 'generic', pack: pfPack, spine: pfSpine, still: pfStill || reducedMotion(),
  };
  useEffect(() => () => { currentTurnCueRef.current = null; }, []);
  const startedTurnCueRef = useRef(null);
  const [turnVisual, setTurnVisual] = useState(null);
  useEffect(() => { preloadTurnPopupArt(); }, []);
  const overlayKey = hasOffers ? '' : roundPop ? `r:${roundPop.key}` : banner ? `b:${banner.key}` : '';
  useEffect(() => {
    if (!turnCue || startedTurnCueRef.current === turnCue.key) {
      if (!turnCue) setTurnVisual(null);
      return undefined;
    }
    const play = () => {
      if (currentTurnCueRef.current !== turnCue.key || startedTurnCueRef.current === turnCue.key) return;
      startedTurnCueRef.current = turnCue.key;
      const visual = { ...turnCue, ...turnRendererRef.current };
      audio.sfx('yourTurn', { isCurrent: () => currentTurnCueRef.current === turnCue.key });
      if (visual.renderer === 'theme' || (turnPopupArtReady() && !reducedMotion())) setTurnVisual(visual);
    };
    if (!overlayKey) { play(); return undefined; }
    const id = setTimeout(play, overlayKey.startsWith('r:') ? TURN_CUE_PLATE_WAIT_MS : TURN_CUE_WAIT_MS);
    return () => clearTimeout(id);
  }, [turnCue?.key, overlayKey]);

  // promotion (merge reward offered) and bond activation cues; a special refresh's offer (凯瑟琳 定向投放 …) plays the
  // shop's refresh sound instead of the promotion cue
  const offerCue = priv?.shop?.rewardOffer ? (priv.shop.rewardOffer.source === 'special' ? 'refresh' : 'merge') : null;
  useEffect(() => { if (offerCue) audio.sfx(offerCue); }, [offerCue]);
  // a shop / reward card armed for a purchase that completes a merge lights the tile its elite will take (the deployed
  // copy that deploys first — PRTS 卫戍协议/帮助 "若消耗已部署至作战区的干员，则发送至作战区对应位置", gameLogic.mergeTarget)
  const mergeAt = armedCard?.kind === 'chess' && editable && showPrep ? mergeTarget(priv, armedCard.id, gd.chess) : null;
  const mergeAtKey = mergeAt ? `${mergeAt.row},${mergeAt.col}` : '';
  useEffect(() => {
    if (!view) return;
    try { view.highlightTiles(mergeAt ? [[mergeAt.row, mergeAt.col]] : [], MERGE_HL); } catch { /* cosmetic */ }
  }, [view, mergeAtKey]);
  const activeBonds = (priv?.bonds || []).filter((b) => b && b.active).length;
  const prevActive = useRef(activeBonds);
  useEffect(() => {
    // a layer gain of the same update already started the cue (audio.bondCueRecent): keep it, don't restart it
    if (activeBonds > prevActive.current && phase === PHASE.PREP && !audio.bondCueRecent('prep')) audio.sfx('bondUp', { volume: 0.7, scope: 'prep' });
    prevActive.current = activeBonds;
  }, [activeBonds]);

  // emote bubbles (and a sound for teammates' emotes)
  const bubbleMs = (gd.config?.timers?.chatBubble ?? 3) * 1000;
  const bubbles = activeBubbles(emotes, Date.now(), bubbleMs);
  useTicker(bubbles.size ? 500 : 0); // re-render only while a bubble is showing (to expire it)
  const lastEmote = useRef(emotes.length ? emotes[emotes.length - 1].seq : 0);
  useEffect(() => {
    const e = emotes[emotes.length - 1];
    if (e && e.seq > lastEmote.current) { lastEmote.current = e.seq; if (e.playerId !== myId) audio.sfx('emote', { volume: 0.6 }); }
  }, [emotes]);

  // ---- actions ----------------------------------------------------------------------------------------------
  const buy = useCallback(async (i) => {
    // Clicks and hotkeys share this guard while the same slot's purchase is awaiting a reply.
    if (buyPending.current.has(i)) return false;
    const slot = live.current.priv?.shop?.slots?.[i];
    let tier = 1;
    let owned = 0;
    if (slot?.kind === 'chess' && slot.id) {
      const chess = data.lookup('chess', slot.id);
      tier = Number(chess?.tier);
      owned = mergeProgress(live.current.priv, slot.id, (id) => data.lookup('chess', id)).copies;
    }
    buyPending.current.add(i);
    try {
      const ok = await actions.buy(i);
      if (ok && slot?.kind === 'chess') noteThemeBuy({ trigger: buyVoiceTrigger({ tier, ownedCopies: owned }) });
      return ok;
    } finally { buyPending.current.delete(i); }
  }, []);
  const removeSpectator = useCallback((playerId) => actions.removeSpectator(playerId), []);
  // 准备 with funds left asks first: the prep's end wipes them (community report #4; not 坎诺特, not at 0 funds, not
  // under AI 托管 — gameLogic.readyFundsPrompt). The button and ready shortcut both come here.
  // A usable drag command not used this round asks too, in the same box (gameLogic.readyCommandPrompt, §37.201); its
  // 「本局不再提醒」 box mutes that reason for the rest of this match (this screen's life: a new match mounts it anew).
  const askingReady = useRef(false);
  const commandAskMuted = useRef(false);
  const toggleReady = useCallback(async (r) => {
    const L = live.current;
    const me = Array.isArray(L.pub?.players) ? L.pub.players.find((p) => p && p.playerId === L.myId) : null;
    const autoplay = !!me?.autoplay;
    const funds = r ? readyFundsPrompt(L.priv, { keptBands: data.get('config')?.economy?.leftoverFundsKeptByBands, autoplay }) : null;
    const command = r && !commandAskMuted.current ? readyCommandPrompt(L.priv, { autoplay }) : null;
    const overflow = readyOverflowPrompt(L.priv, { config: data.get('config'), ready: r });
    const ask = readyPrompt(funds, command, overflow);
    if (ask) {
      if (askingReady.current) return;
      askingReady.current = true;
      const mute = { on: false };
      const ok = await confirmDialog({ ...ask, text: html`<div class="ready-ask">
        ${ask.lines.map((line, i) => html`<p key=${i} class="modal__text">${line}</p>`)}
        ${ask.mutable ? html`<label class="ready-ask__mute"><input type="checkbox" data-testid="ready-ask-mute"
          onChange=${(e) => { mute.on = !!e.currentTarget.checked; }} />${t('本局不再提醒未使用的指令')}</label>` : null}
      </div>` });
      askingReady.current = false;
      if (mute.on) commandAskMuted.current = true;
      const now = live.current;
      if (!ok || now.pub?.phase !== PHASE.PREP || now.priv?.ready) return;
    }
    setReadyBusy(true);
    await actions.ready(r);
    setReadyBusy(false);
  }, []);
  // the prep ended (timer) while the question was open: drop it — the funds are gone either way
  useEffect(() => { if (phase !== PHASE.PREP && askingReady.current) closeAllDialogs(); }, [phase]);

  /** 出售 (operators, underframe +N) / 销毁 (items and Arts, confirmed: they cannot be sold). */
  const sellPiece = useCallback(async (piece) => {
    if (!piece) return false;
    const closeIt = () => { setDetail((d) => (d?.kind === 'piece' && d.uid === piece.uid ? null : d)); setSel((x) => (x && x.uid === piece.uid ? null : x)); };
    if (piece.kind === 'item') {
      // an equipped item is locked (the server refuses g.destroy): replacing it is the equip-replace dialog's job
      if (!itemDestroyable(live.current.placeCtx, piece.uid)) { toast(t('已配发的装备无法销毁'), 'warn'); audio.sfx('error', { volume: 0.5 }); return false; }
      const it = data.lookup('items', piece.id);
      const ok = await confirmDialog({ title: t('销毁道具'), text: t('道具无法出售。确定要销毁「{name}」吗？', { name: it?.name || t('道具') }), okText: t('销毁'), danger: true });
      if (ok && await actions.destroy(piece.uid)) { closeIt(); return true; }
      return false;
    }
    if (await actions.sell(piece.uid)) { closeIt(); return true; }
    return false;
  }, []);

  // A refused target (an eliminated teammate or a missing field) restores the eye icon / switcher label
  // to what is actually on screen.
  // `playerId`: the teammate picked (a team row) — a shared field shows two players, the strip follows the picked one
  // (DESIGN §20.15); null for a field picked as such (the legacy switcher).
  const requestWatch = useCallback(async (fid, playerId = null) => {
    const prev = live.current.watching;
    const prevWho = live.current.watchWho;
    const who = playerId ? { fieldId: fid, playerId } : null;
    setWatching(fid);
    setWatchWho(who);
    const ok = await actions.watch(fid, playerId);
    if (!ok) {
      setWatching((w) => (w === fid ? prev : w));
      setWatchWho((w) => (w === who ? prevWho : w));
    }
    return ok;
  }, []);

  /** Back to the own field (返回战场 / the own row). */
  const backHome = useCallback(() => {
    const L = live.current;
    if (L.watching && L.watching !== L.home) {
      const target = isCombatPhase(L.pub?.phase) ? L.home : ownFieldId(L.myId);
      // client-side combat without an own field to go back to (a 联防 leaker, an eliminated player): the screen keeps
      // the field it shows — g.watch of a field that does not exist would only be refused (an error toast); an
      // eliminated player / spectator seat has no prep board of its own either
      const combatNow = isCombatPhase(L.pub?.phase);
      const exists = combatNow ? (!isClientCombat(L.pub) || (Array.isArray(L.pub?.fields) && L.pub.fields.some((f) => f && f.fieldId === target)))
        : (L.alive && !L.spectator);
      if (exists) actions.watch(target);
    }
    setWatching(null);
    setWatchWho(null);
  }, []);

  const watchPlayer = useCallback((p) => {
    const L = live.current;
    if (isClientCombat(L.pub)) {
      const observing = !!L.watching && L.watching !== L.home && L.watching !== ownFieldId(L.myId);
      const t = observeTarget(p, L.pub, L.myId, { observing, ownDone: !!L.localDone, liveWatch: !!L.liveWatch });
      if (t.back) { backHome(); return; }
      if (t.reason) { toast(t.reason, 'warn'); audio.sfx('error', { volume: 0.5 }); return; }
      if (t.fieldId) requestWatch(t.fieldId, p.playerId);
      return;
    }
    const self = p.playerId === L.myId;
    if (self) {
      // (an eliminated player / spectator seat has no prep board of its own to ask for: item 56)
      const combatNow = isCombatPhase(L.pub?.phase);
      if (L.watching && L.watching !== L.home && (combatNow || (L.alive && !L.spectator))) actions.watch(combatNow ? L.home : ownFieldId(L.myId));
      setWatching(null);
      setWatchWho(null);
      return;
    }
    const t = watchTarget(p, L.pub, L.myId);
    if (t.reason) { toast(t.reason, 'warn'); audio.sfx('error', { volume: 0.5 }); return; }
    requestWatch(t.fieldId, p.playerId);
  }, []);

  const watchField = useCallback((fid) => { requestWatch(fid); }, []);

  // an eliminated player or a spectator seat follows a player through every phase reset (community report of
  // 2026-10-06, item 56; the idea of PR #189): the server pushes that player's prep board (Match._followScout) — the one
  // it last watched, else the first player still in — and the screen adopts it like a 前往查看 tap, once per phase and
  // board (a 返回战场 this phase is not overridden; a row switches to another player, who is followed from then on).
  // Until 0.2.0 every round's reset dropped an eliminated player onto its own empty board (a spectator seat asked for
  // the first player itself).
  const followRef = useRef(null);
  useEffect(() => {
    const fid = followedScout({ field, watching, alive, spectator, myId });
    if (!fid || !pub) return;
    const key = `${phaseKey}:${fid}`;
    if (followRef.current === key) return;
    followRef.current = key;
    // the phase reset's render (watching null) ran the own-prep branch with this scout meta in `field` and marked it
    // stale: un-mark it, or the enter effect refuses it and the board stays blank until the player moves (PR #189)
    if (staleFieldRef.current === field) staleFieldRef.current = null;
    setWatching(fid);
    setWatchWho({ fieldId: fid, playerId: fid.slice(2) });
  }, [field, pub, watching, alive, spectator, phaseKey, myId]);

  // ---- view events (drag & drop, clicks) ----------------------------------------------------------------------
  useEffect(() => {
    if (!view) return undefined;
    let moveOff = null;
    // the drop target is the tile under the pointer (render/drag.js; an item dropped on a unit's tile equips that unit —
    // user playtest #4 item 1); `tile` = the last target tile (tileHover), `released` = the pointer went up (not a cancel)
    const ptr = { released: false, tile: null };
    const lookups = { getChess: ownChess, getToken: gd.token, getItem: gd.item, chessRecord: (rec) => deployedRecord(rec, live.current.priv, ownChess, gd.backups) };
    const runIntent = async (intent) => {
      const L = live.current;
      if (intent.confirmReplace) {
        // both slots used: the player picks the equipped item to destroy (cancel ⇒ nothing is sent)
        const request = replaceRequest(L.placeCtx, intent, ownShown, gd.item);
        if (request) {
          const uid = await openReplaceRef.current(request);
          if (!Number.isInteger(uid)) { audio.sfx('back', { volume: 0.5 }); return; }
          const r = replaceIntent(intent, uid);
          await actions.equip(r.fields.itemUid, r.fields.targetUid, r.fields.replaceUid);
          return;
        }
      }
      const f = intent.fields;
      if (intent.t === 'g.move') await actions.move(f.uid, f.to);
      else if (intent.t === 'g.equip') await actions.equip(f.itemUid, f.targetUid);
      else if (intent.t === 'g.art') await actions.art(f.itemUid, f.row, f.col);
    };
    const refuse = (reason) => {
      audio.sfx('error', { volume: 0.5 });
      if (reason) toast(reason, 'warn');
    };
    const endDrag = () => {
      moveOff?.(); moveOff = null;
      setDrag(null);
      view.highlightTiles(null, null);
    };
    /** Open the direction wheel for a legal board drop (the piece stays on the tile meanwhile). */
    const openFacing = (entry, t) => {
      const piece = entry.piece;
      const rec = piece.kind === 'item' ? gd.item(piece.id) : piece.kind === 'token' ? gd.token(piece.id) : ownShown(piece.id);
      holdPiece(view, piece.uid, { row: t.row, col: t.col });
      setSel(null);
      setFacing({ uid: piece.uid, piece, row: t.row, col: t.col, grid: previewGrid(lookups, piece), healing: isHealingRange(previewRecord(lookups, piece)), name: rec?.name || '' });
      audio.sfx('pick', { volume: 0.5 });
    };
    const offs = [
      view.on('pieceDragStart', (e) => {
        const L = live.current;
        const entry = L.placeCtx?.pieces.get(e?.uid);
        if (!entry || !L.editable) return;
        audio.sfx('pick', { volume: 0.6 });
        setSel(null);
        // a new placement: a piece's detail card (right-click / long-press) would sit beside the wheel showing another unit
        setDetail((d) => (d?.kind === 'piece' ? null : d));
        setDrag({ uid: entry.piece.uid, kind: entry.piece.kind, id: entry.piece.id, area: entry.area });
        const { legal } = boardTargets(L.placeCtx, entry.piece.uid);
        view.highlightTiles(null, null);
        view.highlightTiles(legal, 'legal');
        ptr.released = false; ptr.tile = null;
        // capture phase: marked before the drag controller (canvas listener) ends the drag
        const onUp = () => { ptr.released = true; };
        window.addEventListener('pointerup', onUp, { passive: true, capture: true });
        moveOff = () => window.removeEventListener('pointerup', onUp, { capture: true });
      }),
      view.on('tileHover', (t) => { ptr.tile = t && typeof t === 'object' ? t : null; }),
      view.on('pieceDrop', async (e) => {
        endDrag();
        const L = live.current;
        if (!e || !L.editable) return;
        const entry = L.placeCtx?.pieces.get(e.uid);
        if (!entry) return;
        const t = e.target || {};
        if (t.area === 'outside') return; // no drag-to-sell (research 09 §5): the piece goes back
        const res = canPlace(L.placeCtx, e.uid, t);
        if (needsFacing(L.placeCtx, e.uid, t, res)) { openFacing(entry, t); return; }
        const intent = dropIntent(L.placeCtx, e.uid, t);
        if (!intent) {
          if (res.code && res.code !== 'ALREADY') refuse(res.reason);
          return;
        }
        await runIntent(intent);
      }),
      view.on('pieceDragEnd', (e) => {
        // a cancelled drag (no pieceDrop) must not leave the highlights behind; a release on a tile that takes nothing
        // (the drag controller found no legal target there) says why
        const released = ptr.released;
        const tile = ptr.tile;
        endDrag();
        const L = live.current;
        if (!e || e.dropped || !released || !L.editable) return;
        const src = L.placeCtx?.pieces.get(e.uid);
        if (!src) return;
        const onOwnSlot = !!tile && ((src.area === 'board' && tile.area === 'board' && tile.row === src.row && tile.col === src.col)
          || (src.area !== 'board' && tile.area === src.area && (tile.idx ?? tile.col) === src.idx));
        if (onOwnSlot) return; // put back where it was
        const reason = dropFailureReason(L.placeCtx, e.uid, tile);
        if (reason) refuse(reason);
      }),
      view.on('pieceClick', (e) => {
        if (!e) return;
        audio.sfx('click', { volume: 0.4 });
        // an enemy of the preview pen (research 09 §2.2 "Intel": tap it for its detail card)
        const penKey = previewEnemyKey(e);
        if (penKey) { setDetail({ kind: 'enemy', id: penKey }); return; }
        if (e.unitId != null || e.unit) { setDetail({ kind: 'unit', unit: e.unit || null, unitId: e.unitId, uid: e.uid, prepMapChar: e.prepMapChar === true }); return; }
        if (!Number.isInteger(e.uid)) return;
        setDetail({ kind: 'piece', uid: e.uid });
        // a tap selects an own piece (underframe + range); right-click / long-press only opens its detail card. A tap on
        // the piece that was selected when the press started deselects it.
        const L = live.current;
        if (e.detail || e.button === 2 || !L.editable || L.facing) return;
        const wasSel = pressSel.current === e.uid;
        pressSel.current = null;
        setSel(wasSel ? null : { uid: e.uid });
        if (wasSel) setDetail((d) => (d?.kind === 'piece' && d.uid === e.uid ? null : d));
      }),
      // Show the stage device on the tile first (GitHub #228). A prep cannon's primary click reports its body in
      // stage coordinates (including a row-6 mount outside the deployment grid). Otherwise show special terrain
      // from the displayed stage (GitHub #184). An ordinary tile says nothing, so the press keeps its other meanings.
      view.on('tileClick', (t) => {
        if (!t || !Number.isInteger(t.row) || !Number.isInteger(t.col)) return;
        const L = live.current;
        const [row, col] = t.stageTile ? [t.row, t.col] : L.terrainTile(t.row, t.col);
        const device = L.deviceBattle
          ? deviceTipAt(L.terrainStage, row, col, { units: [...deviceUnitsRef.current.values()], snap: snapUnitsRef.current })
          : deviceInfo(L.terrainStage, row, col);
        if (device) {
          audio.sfx('click', { volume: 0.4 });
          setSel(null);
          setDetail({ kind: 'device', device });
          return;
        }
        const info = terrainInfo(L.terrainStage, row, col);
        if (!info) return;
        audio.sfx('click', { volume: 0.4 });
        setSel(null);
        setDetail({ kind: 'terrain', terrain: info });
      }),
    ];
    return () => { moveOff?.(); for (const off of offs) { try { off?.(); } catch { /* ignore */ } } };
  }, [view]);

  // ---- equip-replace dialog (ui/equipReplace.js): one at a time; resolves the picked replaceUid or null (cancel) ----------
  const replaceRef = useRef(null);
  replaceRef.current = replace;
  const closeReplace = useCallback((uid) => {
    const cur = replaceRef.current;
    if (!cur) return;
    replaceRef.current = null;
    setReplace(null);
    try { cur.resolve(Number.isInteger(uid) ? uid : null); } catch { /* ignore */ }
  }, []);
  const openReplaceRef = useRef(null);
  openReplaceRef.current = (request) => new Promise((resolve) => {
    if (replaceRef.current) { try { replaceRef.current.resolve(null); } catch { /* ignore */ } }
    const next = { request, resolve };
    replaceRef.current = next;
    setSel(null);
    setReplace(next);
    audio.sfx('click', { volume: 0.5 });
  });
  // the dialog closes (nothing sent) when editing stops or its operator / item / equipped items changed meanwhile
  useEffect(() => {
    if (!replace) return;
    const r = replace.request;
    const target = placeCtx.pieces.get(r.targetUid)?.piece;
    const items = Array.isArray(target?.items) ? target.items : [];
    const still = editable && !!target && !!placeCtx.pieces.get(r.item.uid) && r.options.every((o) => items.some((x) => x && x.uid === o.uid));
    if (!still) closeReplace(null);
  }, [replace, placeCtx, editable]);
  useEffect(() => () => { const cur = replaceRef.current; replaceRef.current = null; try { cur?.resolve(null); } catch { /* ignore */ } }, []);

  // ---- solo pause (g.pause; m.public.paused) ---------------------------------------------------------------------------
  const togglePause = useCallback(async (on) => {
    setPauseBusy(true);
    await actions.pause(on);
    setPauseBusy(false);
  }, []);
  const togglePauseRef = useRef(togglePause);
  togglePauseRef.current = togglePause;

  // a press on the field deselects (a tap on a piece selects it again at release — see pieceClick)
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const onDown = () => {
      const L = live.current;
      pressSel.current = L.sel ? L.sel.uid : null;
      if (L.sel) setSel(null);
      // tapping elsewhere closes the selection and a card opened from the field — by a tap, a right-click or a long
      // press (a press on a piece re-opens its card at release, pieceClick)
      setDetail((d) => (closesOnFieldPress(d) ? null : d));
    };
    host.addEventListener('pointerdown', onDown, true);
    return () => host.removeEventListener('pointerdown', onDown, true);
  }, []);

  // Close the bond popup on an outside press. Bond-strip discs, detail-card chips, the 本局信息 chips and the
  // 「同盟盟约速查」 flyout's discs open/toggle it themselves, so leave those interactions to openBond.
  useEffect(() => {
    const screen = hudElRef.current?.parentElement;
    if (!screen) return undefined;
    const onDown = (e) => {
      if (!live.current.bondOpen || e.target?.closest?.('.bpop, .bpop-nav__arrow, .bslot, .dbond, .ibond, .team__fly-bonds .bond')) return;
      setBondOpen(null);
    };
    screen.addEventListener('pointerdown', onDown, true);
    return () => screen.removeEventListener('pointerdown', onDown, true);
  }, []);

  // Detail cards can also be opened from the shop, reward, or bond popup, so field-only
  // dismissal misses those cards when the next press lands elsewhere in the HUD.
  useEffect(() => {
    const screen = hudElRef.current?.parentElement;
    if (!screen) return undefined;
    const onDown = (e) => {
      if (!live.current.detail || e.target?.closest?.('.dpanel, .bpop, .bslot, .dbond')) return;
      if (e.target?.closest?.('.gm__field') && !closesOnFieldPress(live.current.detail)) return;
      setDetail(null);
    };
    screen.addEventListener('pointerdown', onDown, true);
    return () => screen.removeEventListener('pointerdown', onDown, true);
  }, []);

  // The underframe belongs to the selected field piece. Keep it while using its actions, detail
  // card or bond popup: clearing selection on pointerdown can move the card before the click.
  // Field presses handle selection separately; other HUD content still dismisses it (#792).
  useEffect(() => {
    const screen = hudElRef.current?.parentElement;
    if (!screen) return undefined;
    const onDown = (e) => {
      if (!live.current.sel || e.target?.closest?.('.uframe, .gm__field, .dpanel, .bpop')) return;
      setSel(null);
    };
    screen.addEventListener('pointerdown', onDown, true);
    return () => screen.removeEventListener('pointerdown', onDown, true);
  }, []);

  // ---- direction step (research 09 §1.2) and the selected piece's underframe ------------------------------------
  const heldRef = useRef(new Map());                     // uid → { row, col, t } committed placements awaiting m.private
  const releaseHold = useCallback((uid) => {
    heldRef.current.delete(uid);
    holdPiece(view, uid, null);
    setHoldSeq((n) => n + 1);                           // re-apply the prep state: the piece settles where the server says
  }, [view]);
  const cancelFacing = useCallback(() => {
    const f = live.current.facing;
    if (!f) return;
    setFacing(null);
    if (f.piece.kind !== 'item') setPieceDir(view, f.uid, pieceDir(f.piece));
    releaseHold(f.uid);
    audio.sfx('back', { volume: 0.5 });
  }, [view, releaseHold]);
  cancelFacingRef.current = cancelFacing;
  const previewFacing = useCallback((dir) => {
    const f = live.current.facing;
    if (!f || f.piece.kind === 'item') return;
    setPieceDir(view, f.uid, dir || pieceDir(f.piece));
  }, [view]);
  const commitFacing = useCallback(async (dir) => {
    const f = live.current.facing;
    if (!f) return;
    setFacing(null);
    const intent = facingIntent(f.piece, { row: f.row, col: f.col }, dir);
    heldRef.current.set(f.uid, { row: f.row, col: f.col, t: Date.now() });
    const ok = intent.t === 'g.art'
      ? await actions.art(intent.fields.itemUid, intent.fields.row, intent.fields.col, intent.fields.dir)
      : await actions.move(intent.fields.uid, intent.fields.to, intent.fields.dir);
    if (!ok) {
      if (f.piece.kind !== 'item') setPieceDir(view, f.uid, pieceDir(f.piece));
      releaseHold(f.uid);
      return;
    }
    // accepted: the piece stays on the tile until m.private shows it there (or a short grace passes)
    setTimeout(() => { if (heldRef.current.has(f.uid)) releaseHold(f.uid); }, 1500);
  }, [view, releaseHold]);
  // m.private caught up with a committed placement → stop holding it; a summon stack of several copies (凯瑟琳's 2
  // devices, user playtest #6) stays in the hand and one copy — another piece — lands on the tile: release it too
  useEffect(() => {
    const splitLanded = (e, h) => e.piece.kind === 'token' && [...placeCtx.pieces.values()].some((x) => x.area === 'board' && x.piece.kind === 'token'
      && x.piece.id === e.piece.id && x.piece.uid !== e.piece.uid && x.row === h.row && x.col === h.col);
    for (const [uid, h] of [...heldRef.current]) {
      const e = placeCtx.pieces.get(uid);
      if (!e || (e.area === 'board' && e.row === h.row && e.col === h.col) || (e.area !== 'board' && splitLanded(e, h))) releaseHold(uid);
    }
  }, [placeCtx]);
  // the wheel closes when editing stops (ready, phase end, observing) or its piece is gone (merged, sold)
  useEffect(() => {
    if (facing && (!editable || !placeCtx.pieces.get(facing.uid))) cancelFacing();
  }, [editable, placeCtx, facing]);
  // the selected piece: gone / not editable → deselect (its range tiles: the detail card's, cardRange below)
  const selEntry = sel ? placeCtx.pieces.get(sel.uid) || null : null;
  live.current.showPrep = showPrep;
  useEffect(() => { if (sel && (!selEntry || !editable || !showPrep)) setSel(null); }, [sel, selEntry, editable, showPrep]);
  // the selected piece's underframe on screen: the detail card docks on the side away from it (user playtest #2
  // item 8 — at some aspect ratios a bench unit's 出售 sat under the left card); the underframe is drawn above every
  // panel anyway (css z-index), this keeps it visible too
  const ufTile = selEntry && editable && showPrep ? pieceTile(selEntry) : null;
  const ufGeo = useTileScreen(view, ufTile ? ufTile.row : null, ufTile ? ufTile.col : null);
  // the gold tile of an armed merge card (mergeAt): the detail card the first tap opened docks away from it (QA 6b — at
  // 1920×1080 the left card covered half of a target tile in the leftmost legal column)
  const mergeGeo = useTileScreen(view, mergeAt ? mergeAt.row : null, mergeAt ? mergeAt.col : null);
  const retreatPiece = useCallback(async (uid) => {
    const L = live.current;
    if (pieceActionBusy.current || !underframeActions(L.placeCtx, uid)?.retreat) return;
    const to = uid != null ? retreatSlot(L.placeCtx, uid) : null;
    if (!to) { toast(t('整备区已满'), 'warn'); audio.sfx('error', { volume: 0.5 }); return; }
    pieceActionBusy.current = true;
    setSelBusy(true);
    try {
      if (await actions.move(uid, to)) {
        setSel((s) => s?.uid === uid ? null : s);
        setDetail((d) => (d?.kind === 'piece' && d.uid === uid ? null : d));
      }
    } finally {
      pieceActionBusy.current = false;
      setSelBusy(false);
    }
  }, []);
  const sellOwnPiece = useCallback(async (uid) => {
    const e = live.current.placeCtx.pieces.get(uid);
    if (!e || pieceActionBusy.current) return;
    pieceActionBusy.current = true;
    setSelBusy(true);
    try { await sellPiece(e.piece); }
    finally { pieceActionBusy.current = false; setSelBusy(false); }
  }, []);
  const retreatSel = useCallback(() => retreatPiece(live.current.sel?.uid), [retreatPiece]);
  const sellSel = useCallback(() => sellOwnPiece(live.current.sel?.uid), [sellOwnPiece]);

  // Resolve fresh field metadata even if a click carried its own info, so an open scout detail tracks item progress.
  const detailTarget = useMemo(() => {
    if (detail?.kind !== 'unit') return detail;
    const id = detail.unitId ?? detail.unit?.id;
    const u = (Array.isArray(field?.units) ? field.units : []).find((x) => x && x.id === id);
    return u ? { ...detail, unit: u } : detail;
  }, [detail, field]);
  const resolved = useMemo(() => resolveDetail(detailTarget, placeCtx.pieces, { priv, backups: gd.backups }), [detailTarget, placeCtx, gd.ready, data.locale()]);
  useEffect(() => { if (detail && !resolved && detail.kind === 'piece') setDetail(null); }, [resolved]);
  const snapHp = (() => {
    const id = resolved?.unitId;
    const t = id != null ? snapUnitsRef.current.get(id) : null;
    return t ? { hp: t[3], max: t[4] } : null;
  })();
  // a crate's / turret's card closes with it: destroyed (HP gone, or its tuple left the snapshots once the die animation
  // is over — before the first snapshot of a battle nothing is judged)
  useEffect(() => {
    const id = detail?.kind === 'device' ? detail.device?.unitId : null;
    const snap = snapUnitsRef.current;
    if (id != null && snap.size > 0 && !(snap.get(id)?.[3] > 0)) setDetail(null);
  }, [hud, detail]);

  // ---- live stats of the detail card (user playtest #4 item 7) ------------------------------------------------------
  // battle: the local sim's unit (battle/runner.js unitStats — a getter the panel re-reads 4× a second; any unit of the
  // battle on screen: own, a teammate's, an enemy). Prep: an own board unit's stats at the start of its next battle,
  // asked from the server (g.unitStats → m.unitStats; only the newest request's answer counts) whenever m.private or the
  // phase changes while such a card is open — the last answer stays on show until the next one lands
  const [unitStats, setUnitStats] = useState(null);      // m.unitStats: { seq, round, units: Map<uid, entry> }
  const statsSeqRef = useRef(0);
  useEffect(() => net.on('m.unitStats', (msg) => {
    if (!msg || msg.seq !== statsSeqRef.current || !Array.isArray(msg.units)) return;
    setUnitStats({ seq: msg.seq, round: msg.round, units: new Map(msg.units.filter((u) => u && Number.isInteger(u.uid)).map((u) => [u.uid, u])) });
  }), []);
  const prepStatsUid = (phase === PHASE.PREP || phase === PHASE.SP_DRAFT || phase === PHASE.ROUND_START) && showPrep && alive
    && !!resolved?.piece && (resolved.type === 'chess' || resolved.type === 'token') && placeCtx.pieces.get(resolved.piece.uid)?.area === 'board'
    ? resolved.piece.uid : null;
  useEffect(() => {
    if (prepStatsUid == null) return undefined;
    const t = setTimeout(() => {
      statsSeqRef.current = (statsSeqRef.current % 1e9) + 1;
      try { Promise.resolve(net.request('g.unitStats', { seq: statsSeqRef.current })).catch(() => {}); } catch { /* offline */ }
    }, 120);
    return () => clearTimeout(t);
  }, [prepStatsUid, priv, phase]);
  const liveStats = (() => {
    if (prepStatsUid != null) {
      const e = unitStats && unitStats.round === pub?.round ? unitStats.units.get(prepStatsUid) : null;
      return e ? { ...e, src: 'prep' } : null;
    }
    // a battle unit's card, or an own board piece's card left open into the battle (its unit found by uid)
    const id = resolved?.unitId;
    const pieceUid = id == null && Number.isInteger(resolved?.piece?.uid) ? resolved.piece.uid : null;
    if ((id == null && pieceUid == null) || !cc || !battleRunner || !field?.local || showPrep) return null;
    const fid = field.fieldId;
    return () => {
      const uid = id ?? battleRunner.unitIdOf(pieceUid, myId, fid);
      const e = uid != null ? battleRunner.unitStats(uid, fid) : null;
      return e ? { ...e, src: 'battle' } : null;
    };
  })();

  // One snapshot path for local/Worker/server fields, spectators and reconnects; no wall-clock countdown.
  const bondTimers = playerSettings.bondTimers && !showPrep && !field?.prep && field?.fieldId ? () => {
    const id = resolved?.unitId ?? (Number.isInteger(resolved?.piece?.uid)
      ? field.units?.find(u => u.uid === resolved.piece.uid && u.ownerId === myId)?.id : null);
    return selectedBondTimers(bondTimerSnapRef.current, field.fieldId, id);
  } : null;

  // ---- keyboard ---------------------------------------------------------------------------------------------
  useEffect(() => {
    // Q/X prefer the current selection; with none, hit-test the pointer again on keydown — but only on the camera
    // framing the pointer was tracked on (PR #1096): the shop-fold zoom (GitHub #5 / #602) keeps the client point
    // still while the board moves under it, so a stale hover would name the neighbouring operator.
    let pointer = null;
    const trackPointer = (e) => {
      pointer = e.pointerType === 'touch' ? null : {
        x: e.clientX, y: e.clientY, buttons: e.buttons,
        cam: live.current.view?.hoverCamera?.()?.params || null,
      };
    };
    const clearPointer = () => { pointer = null; };
    const leaveWindow = (e) => { if (!e.relatedTarget) clearPointer(); };
    const onKey = async (e) => {
      const act = shortcutFor(e, settingsStore.get().keys); // the player's key map (Settings > Shortcuts)
      const L = live.current;
      if (document.querySelector('.offerov[role="dialog"]')) return; // Only the visible dialog owns keyboard input.
      // dialogs / the guide / the theme screen (更换主题, §37.404) own the keyboard; behind the 本局信息 / 敌方情报 drawer
      // only Esc (closing it) acts
      if (shortcutBlocked(act, { modal: !!document.querySelector('.modal, .guide, .tscr'), drawer: !!L.drawer })) return;
      // Spectating, eliminated, watching another board, or AI 托管: prep shortcuts do nothing. Esc still closes,
      // except a pending 教鞭 choice, whose overlay keeps Escape. Solo pause is below and does not run for these seats.
      const suspended = prepShortcutsSuspended({
        spectator: L.spectator,
        alive: L.alive,
        watchingOther: L.watchingOther,
        away: awayStore.get().away === true,
        autoplay: Array.isArray(L.pub?.players) && L.pub.players.some((p) => p && p.playerId === L.myId && p.autoplay),
      });
      if (suspended) {
        if (act === 'escape' && L.hasPersonalChoice) return;
        if (act !== 'escape') {
          if (L.pub?.phase === PHASE.PREP) e.preventDefault();
          return;
        }
      }
      if (L.hasPersonalChoice) {
        if (act !== 'escape') e.preventDefault();
        if (act === 'ready') {
          audio.sfx('error', { volume: 0.5 });
          toast(shopBlockReason('ready', { config: data.get('config'), priv: L.priv, editable: true }), 'warn');
        }
        return; // ChoiceOverlay handles Escape without cancelling the server's pending choice.
      }
      if (act === 'escape') {
        if (L.emoteOpen) setEmoteOpen(false);
        else if (L.pen && !L.detail) togglePenRef.current(false);
        else if (L.bondOpen) setBondOpen(null);
        else if (L.detail) setDetail(null);
        else if (L.drawer) setDrawer(null);
        else return;
        e.preventDefault();
        return;
      }
      // the ready key (Space unless rebound) pauses / resumes a solo battle (Space: the official battle key)
      if (act === 'ready' && (L.canPause || L.paused)) {
        e.preventDefault();
        if (e.target instanceof HTMLElement && e.target.closest('button, [role="button"]')) e.target.blur();
        togglePauseRef.current(!L.paused);
        return;
      }
      if (L.pub?.phase !== PHASE.PREP || !L.priv) return;
      e.preventDefault(); // a focused HUD button must not also activate (Space, or any key bound) — see shortcutFor
      if (act === 'ready' && e.target instanceof HTMLElement && e.target.closest('button, [role="button"]')) e.target.blur();
      if (act === 'ready') {
        const refused = !L.priv.ready ? shopBlockReason('ready', { config: data.get('config'), priv: L.priv, editable: true }) : null;
        // the temp overflow row blocks it: say why (the button shows it too — user playtest #3 item 3)
        if (refused) { audio.sfx('error', { volume: 0.5 }); toast(tempReadyReason(L.priv) || refused, 'warn'); return; }
        toggleReady(!L.priv.ready);
        return;
      }
      if (!L.editable) return;
      if (act === 'buy') {
        if (L.drag || L.facing || !pointer || pointer.buttons) return;
        const card = document.elementFromPoint(pointer.x, pointer.y)?.closest(':is(.shopbar,[data-shop-webgl]) [data-shop-slot]');
        if (!card || !barRef.current?.contains(card)) return;
        // The canvas synthesises a pending offer's row, so its data-shop-slot is a display index, not a
        // priv.shop.slots index: the two-tap flow owns those cards until 稍后 (rewardMin) puts the normal row
        // back. The DOM bar draws the offer as RewardCards instead, which carry no data-shop-slot (shopBar.js
        // passes `free`), so its cards only exist on the normal, priv-indexed row — see shopHotkeyBuyIndex.
        const idx = shopHotkeyBuyIndex(L.priv, Number(card.dataset.shopSlot), { canvas: !!L.canvasShop, rewardMin: !!L.rewardMin, phase: L.pub?.phase });
        if (idx < 0) return;
        const reason = shopBlockReason('buy', { config: data.get('config'), priv: L.priv, editable: L.editable, slot: L.priv.shop?.slots?.[idx] });
        if (reason) { toast(reason, 'warn'); audio.sfx('error', { volume: 0.5 }); return; }
        await buy(idx);
        return;
      }
      if (act === 'retreat' || act === 'sell') {
        if (!L.showPrep || L.drag || L.facing || L.selBusy || L.pen || pointer?.buttons) return;
        let uid = L.sel ? L.sel.uid : null;
        if (uid == null && pointer) {
          // a hover tracked before a zoom / fold / resize is refused until the pointer moves again (PR #1096)
          const now = L.view?.hoverCamera?.();
          if (hoverPickFresh(pointer.cam, now?.params, now?.flight)) uid = L.view?.pieceAtClientPoint(pointer.x, pointer.y);
        }
        const target = Number.isInteger(uid) ? L.placeCtx.pieces.get(uid) : null;
        if (target?.piece.kind !== 'chess') return;
        const available = underframeActions(L.placeCtx, uid);
        if (act === 'retreat' && available?.retreat) await retreatPiece(uid);
        else if (act === 'sell' && available?.sell != null) await sellOwnPiece(uid);
        return;
      }
      // [ASSUMED] The canvas reward row is the project's own gate: while it occupies the shop, R/F must be
      // refused like the painted refresh/freeze buttons, not act on the ordinary row hidden behind it.
      if (L.canvasShop && L.pub?.phase === PHASE.PREP && L.priv?.shop?.rewardOffer
          && !L.rewardMin && (act === 'refresh' || act === 'freeze')) {
        toast(t('请先选择奖励'), 'warn');
        audio.sfx('error', { volume: 0.5 });
        return;
      }
      const reason = shopBlockReason(act, { config: data.get('config'), priv: L.priv, editable: L.editable });
      if (reason) { audio.sfx('error', { volume: 0.5 }); return; }
      if (act === 'refresh') actions.refresh();
      else if (act === 'freeze') actions.freeze();
      else if (act === 'levelUp') actions.levelUp();
    };
    for (const name of ['pointermove', 'pointerdown', 'pointerup']) window.addEventListener(name, trackPointer, true);
    window.addEventListener('pointerout', leaveWindow, true);
    window.addEventListener('blur', clearPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      for (const name of ['pointermove', 'pointerdown', 'pointerup']) window.removeEventListener(name, trackPointer, true);
      window.removeEventListener('pointerout', leaveWindow, true);
      window.removeEventListener('blur', clearPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // ---- render ---------------------------------------------------------------------------------------------------
  const readyCount = players.filter((p) => p.ready || p.status === 'ready').length;
  const aliveCount = players.filter((p) => p.alive !== false && p.status !== 'left').length;
  // the own battle is over: the server says so (status done) or — client-side combat — the local simulation just ended
  const localDone = cc && !!battleState && battleState.own && !battleState.watch && battleState.done && battleState.fieldId === ownFieldId(myId);
  // (client-side combat: only in 各自行动 — 联防 observers just watch the 联防 field, research 09 §3.1)
  const myDone = combat && (cc ? phase === PHASE.COMBAT && (meP?.status === 'done' || localDone) : meP?.status === 'done');
  live.current.localDone = localDone;
  live.current.liveWatch = playerSettings.watchDuringBattle === true;
  // the solo pause button: only while the own battle still runs (the server refuses it afterwards)
  const canPause = pauseAvailable(pub, { solo, alive, done: meP?.status === 'done' || localDone });
  live.current.canPause = canPause;
  // client-side combat: observing a teammate's battle (research 09 §3.1) and the 联防 / 最终攻势 camera halves
  // (an eliminated player auto-observes a teammate's normal field — research 09 "keep-watching" — without asking)
  const watchedFid = watchingOther ? watching : (cc && combat && !alive && battleState && battleState.watch && battleState.kind === 'normal' ? battleState.fieldId : null);
  // the ‹ › pill: on the 联防 / 最终攻势 field on screen — also one watched with 前往查看 (a leaker, an eliminated spectator)
  const layers = cc && combat && field && field.local && (!watchingOther || field.fieldId === watching) ? cameraLayers(field, pub, myId) : [];
  const progress = cc && phase === PHASE.COMBAT ? teammateProgress(pub, myId) : null;
  // the bond strip follows the player on screen (DESIGN §20.15, ui/watchBonds.js): a teammate's board / battle (前往查看,
  // an eliminated player's auto-observed field) → their bonds; a 联防 / 最终攻势 field → the player on the ‹ › half (全景:
  // yours when you fight there, else the teammate picked with 前往查看 / the field's first player); in battle with the
  // live layers of the battle on screen (the runner's bondLayers)
  const settleMode = mode === 'settle';
  const strip = screenStrip({
    pub, priv, myId, combat, settle: settleMode, watchingOther, watching, home,
    battleFieldId: cc ? (battleState?.fieldId || null) : (combat || settleMode ? lastFieldRef.current : null),
    field, layers, layer, who: watchWho, bondLayers: battleState?.bondLayers || null, bondTempLayers: battleState?.bondTempLayers || null,
  });
  const stripFid = strip.fieldId;
  const tempLayersSnapshot = (combat || settleMode) && battleState?.fieldId === stripFid ? battleState?.bondTempLayers : null;
  const liveLayers = (combat || settleMode) && battleState?.bondLayers ? battleState.bondLayers : null;
  // the observing pill names the player whose bonds the strip shows (the same teammate as the strip's "👁 name" tag)
  const observingName = cc && combat && watchedFid ? (!strip.self && stripFid === watchedFid ? strip.name : (players.find((p) => p.fieldId === watchedFid || ownFieldId(p.playerId) === watchedFid)?.name || t('队友'))) : null;
  const watchedP = watchingOther ? (players.find((p) => p.playerId !== myId && (watching === ownFieldId(p.playerId) || (watching === p.fieldId && String(watching).startsWith('n:')))) || null) : null;
  const watchedName = watchingOther ? (watchedP?.name || players.find((p) => watching === p.fieldId)?.name || t('队友')) : null;
  const stripBonds = strip.bonds;
  // a popup opened from the strip or from 本局信息 closes when the strip changes hands (another teammate scouted /
  // a ‹ › half / back to the own bonds); one opened from a card's chip keeps its unit owner
  const stripOwnerRef = useRef(strip.ownerId);
  useEffect(() => {
    if (stripOwnerRef.current === strip.ownerId) return;
    stripOwnerRef.current = strip.ownerId;
    setBondOpen((b) => (b && (b.from === 'strip' || b.from === 'info') ? null : b));
  }, [strip.ownerId]);
  // the popup shows the player it was opened for (ui/watchBonds.js popupView): their entry + live layers, their name,
  // and as members your pieces or their operators on the field on screen — under client-side combat the battle's own
  // (the runner's field meta is taken before they deploy); a battle sends no bench (a prep scout does: ownerBoard)
  const popOps = cc && battleRunner && field?.local && bondOpen && bondOpen.ownerId !== myId ? battleRunner.ownerOps(bondOpen.ownerId, field.fieldId) : null;
  const bondPop = popupView({ open: bondOpen, pub, priv, myId, field, units: popOps, live: liveLayers, temporary: tempLayersSnapshot });
  const openBond = (id, ownerId, from) => { setBondOpen((b) => toggleBond(b, id, ownerId, from)); audio.sfx('click', { volume: 0.4 }); };
  // ‹ › walk the list the popup was opened from: the strip's bonds, or (「同盟盟约速查」, `from: 'fly'`) that seat's flyout
  // row — a teammate's bond never steps into the strip's list (PR #922 review; teamPanel.js bondPopupNav)
  // the flyout's rows read the entries the popup reads (popupView above: playerBonds with the same live / temporary
  // layers), so a flyout disc draws what the card it opens shows (§37.347 review); an eliminated seat draws no row
  const flyBonds = Object.fromEntries((Array.isArray(pub?.players) ? pub.players : []).filter((p) => p && typeof p.playerId === 'string' && p.alive !== false)
    .map((p) => [p.playerId, playerBonds({ pub, priv, myId, ownerId: p.playerId, live: liveLayers, temporary: tempLayersSnapshot })]));
  const popupNav = bondPopupNav(bondOpen, { stripBonds, stripOwnerId: strip.ownerId, players: pub?.players, seatBonds: flyBonds });
  const popupBondIds = popupNav.ids;
  const switchBond = direction => {
    if (!bondOpen || popupBondIds.length < 2) return;
    const index = popupBondIds.indexOf(bondOpen.id);
    const id = popupBondIds[(index + direction + popupBondIds.length) % popupBondIds.length];
    openBond(id, popupNav.ownerId, bondOpen.from);
  };
  const bondNavigation = popupBondIds.length > 1;
  // 「同盟盟约速查」：按观众裁剪的干员名单。m.public 不携带 boardOps（PR #922 批注）：自己的座位取 m.private，
  // 屏上战场里的队友取该场的 units，其余来自 peek（g.peek / m.peek）——状态通道，与 g.watch 的战场流分离、
  // 常开、除自己外所有座位。屏上的战场优先（mergeFlyOps）。
  const flyOps = mergeFlyOps(flyOpsFor({ myId, priv, field, players: pub?.players, cc, runner: battleRunner }), peek);
  const watchingNow = combat ? (watching || field?.fieldId || home) : watching;
  const shopOpen = showShop && !barCollapsed;
  const ufShown = !!(selEntry && editable && !facing && !drag && showPrep && ufGeo);
  // the temp overflow row holds pieces (user playtest #3 item 3): framed and labelled on the own prep board
  const temp = tempInfo(priv);
  const equipHand = data.get('config')?.version?.rules?.equipHand === true;
  const tempNotice = (equipHand || temp.count > 0) && !!view && viewKind !== 'loading' && showPrep && alive && !pen && !sp;
  // the ready button shows why it is refused under it (ui/hud.js ReadyToggle): the effects column moves down a line
  const readyWhy = phase === PHASE.PREP && alive && !priv?.ready && (hasPersonalChoice || temp.count > 0);
  // the frame the panels are laid out in: the HUD layer (client px; inside the safe-area insets of a notched phone),
  // and the root font size (1rem)
  const panelFrame = () => {
    let rem = 100;
    try { rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 100; } catch { /* default */ }
    let b = null;
    try { b = hudElRef.current?.getBoundingClientRect() || null; } catch { b = null; }
    const vp = b && b.width > 0 && b.height > 0 ? { left: b.left, top: b.top, width: b.width, height: b.height }
      : { left: 0, top: 0, width: globalThis.innerWidth || 1920, height: globalThis.innerHeight || 1080 };
    // a landscape phone draws the card 1.3× (css/screens/game-panels.css): its slots are that much wider
    let k = 1;
    try { k = globalThis.matchMedia?.(PHONE_PANEL_QUERY)?.matches ? PHONE_PANEL_K : 1; } catch { /* default */ }
    return { rem, vp, k };
  };
  const dSide = (() => {
    if (ufShown) {
      const { rem, vp, k } = panelFrame();
      return panelSide(underframeRect(ufGeo, rem), panelSlots(vp, rem, { shopOpen, reg: regView, k }));
    }
    if (mergeGeo && resolved) {
      const { rem, vp, k } = panelFrame();
      const half = (mergeGeo.s > 0 ? mergeGeo.s : 64) * 1.05; // the tile diamond's box (underframeRect's)
      return panelSide({ left: mergeGeo.x - half, right: mergeGeo.x + half, top: mergeGeo.y - half, bottom: mergeGeo.y + half }, panelSlots(vp, rem, { shopOpen, reg: regView, k }));
    }
    return 'left';
  })();
  // the bond popup: next to the card, never over the selected unit's underframe when a place is free (bondPopupPlace)
  const bpPlace = (() => {
    if (!bondOpen) return 'left';
    if (bondOpen.from === 'strip' || bondOpen.from === 'fly') return 'center';
    const { rem, vp, k } = panelFrame();
    return bondPopupPlace(ufShown ? underframeRect(ufGeo, rem) : null, vp, rem, resolved ? dSide : null, k);
  })();
  // the player's own operators (and the shop / bond member cards) show the loadout's skill / module (DESIGN §16);
  // a teammate's unit (前往查看 in prep, 联防 / 最终攻势 fields, an observed battle) shows ITS owner's choice, carried by
  // the unit (UnitInfo skillIndex / moduleId: the sim's, or Match.prepFieldMeta's) — never the viewer's loadout
  const detailLoadout = (() => {
    if (!resolved || resolved.type !== 'chess') return null;
    if (detailTarget?.kind === 'unit') {
      const u = detailTarget.unit;
      const owner = u?.ownerId;
      if (resolved.piece || (owner != null && owner === myId)) return priv?.loadout ?? null;
      return unitLoadout(resolved.chess, u);
    }
    return priv?.loadout ?? null; // own pieces, shop / reward / bond-member cards
  })();
  // the open detail card's unit draws its attack range on the field (screens/game/range.js inspectRange, GitHub PR #281):
  // an own board piece or read-only prepared map character in prep; in battle or on a scouted board an ally
  // operator / summon on the field — the range it fights with now (the live stats' `range` and `dir`, the snapshot's
  // tile) — never an enemy, a dead unit or a bench unit (UnitInfo `area` hand / temp); drag, the wheel and the pen
  // draw their own
  const cardRange = !drag && !facing && !pen ? inspectRange({
    target: detailTarget, detail: resolved, pieces: placeCtx.pieces, showPrep, field,
    snapshot: snapUnitsRef.current.get(resolved?.unitId),
    live: typeof liveStats === 'function' ? liveStats() : liveStats,
    loadout: detailLoadout, getChess: gd.chess, backups: gd.backups,
  }) : null;
  const cardRangeKey = cardRange ? JSON.stringify(cardRange) : '';
  // Match the renderer's range clipping; the SVG uses the same BOARD-space tileScreen projection as deployment.
  const cardRangeTiles = cardRange ? rangeTiles(cardRange.grid, cardRange.row, cardRange.col, cardRange.dir)
    .filter(([row]) => row !== GEO.HAND_ROW && row !== GEO.TEMP_ROW) : [];
  useEffect(() => {
    if (!view) return undefined;
    showRange(view, cardRange?.grid, cardRange?.row, cardRange?.col, cardRange?.dir, rangeStyle(SEL_RANGE, cardRange?.healing));
    return () => showRange(view, null, 0, 0, null, SEL_RANGE);
  }, [view, cardRangeKey, showPrep, field]);
  // the card's bond chips — and the popup a chip opens: a battle / scouted unit's OWNER's bonds (yours, or that
  // teammate's — m.public + live and temporary layers, the same as the popup: the chip names the 规程 stage, which can
  // count layers, §37.341), your own piece's yours, a popup member card the popup's player; shop / reward cards read the
  // strip's (ui/watchBonds.js detailBondOwner)
  const detailOwner = detailBondOwner(detailTarget, { pub, myId, stripOwnerId: strip.ownerId });
  const detailBonds = detailOwner === strip.ownerId ? stripBonds : playerBonds({ pub, priv, myId, ownerId: detailOwner, live: liveLayers, temporary: tempLayersSnapshot });
  // bonds this mode never activates (标准: 10 of 23, 奥术 among them) — shown 本局禁用 on cards, chips and the popup.
  // A greyed regulation core uses another sentence (its operators cannot appear); covenant add-ons keep `off`.
  const offBonds = modeOffBonds(getMode(pub?.modeId));
  const bondInfo = bondPop ? matchInfoModel(pub, {
    bonds: data.list('bonds'), chess: (id) => data.lookup('chess', id), mode: getMode(pub?.modeId),
  }) : null;

  return html`<div class=${cx('screen', 'gm', `gm--${mode}`, regView && 'gm--reg', isBossPhase(phase) && 'is-boss', drag && 'is-dragging', barCollapsed && 'is-collapsed', deployPartial && 'is-deploy-partial', (sp || hasPersonalChoice || offerBlocksPrep(pub?.offers)) && 'has-sp', sp && 'has-spdraft', pen && 'is-pen', readyWhy && 'has-readywhy')}
      data-camera=${pen ? 'pen' : camKind}>
    <div class="gm__field" ref=${hostRef} onContextMenu=${(e) => e.preventDefault()}></div>
    ${viewKind === 'loading' ? html`<div class="gm__loading"><${Spinner} label="LOADING FIELD" /></div>` : null}
    <div class="gm__vignette" aria-hidden="true"></div>
    ${tempNotice ? html`<${TempRowNotice} equipHand=${equipHand} view=${view} count=${temp.count} items=${temp.items} label=${!drag && !facing}
      ready=${phase === PHASE.PREP && !!priv?.ready} />` : null}
    ${showPrep && view && viewKind !== 'loading' && priv && !pen ? html`<${StandInTags} view=${view} priv=${priv} getChess=${gd.chess} backups=${gd.backups} diyData=${{ chess: data.get('chess'), backups: data.get('backups') }} />` : null}

    <div class=${cx('gm__hud', hudIn && `is-${hudIn}`)} ref=${hudElRef} style=${cdFootStyle}>
      <${TopBar} pub=${pub} priv=${priv} conn=${conn} hud=${hud} total=${total} drawer=${drawer}
        onExit=${() => setExitOpen(true)} onDrawer=${(t) => setDrawer((d) => (d ? null : t))} onReady=${toggleReady}
        readyBusy=${readyBusy} readyCount=${readyCount} playerCount=${solo ? 1 : aliveCount}
        pen=${pen} penAvail=${penAvail} onPen=${togglePen} config=${gd.config} frozenAt=${frozenAt}
        live=${liveLpNow} spectator=${spectator}
        spectators=${specFacts.list} myId=${myId} isHost=${specFacts.isHost} onRemoveSpectator=${removeSpectator} room=${modRoom}
        held=${hudIn === 'wait'} />

      ${canPause || paused ? html`<div class="gm__pause"><${PauseButton} paused=${paused} busy=${pauseBusy} onToggle=${() => togglePause(!paused)} /></div>` : null}

      <div class=${cx('gm__bonds', pfBondRings && 'gm__bonds--pf')} style=${pfBondRings || null}>
        <button type="button" class="bonds-toggle" aria-expanded=${!bondsCollapsed} aria-controls="match-bond-strip"
          aria-label=${bondsCollapsed ? t('展开盟约') : t('收起盟约')} title=${bondsCollapsed ? t('展开盟约') : t('收起盟约')}
          onKeyDown=${(e) => {
            // Keep native Space activation here without also firing the global ready / pause shortcut.
            if (e.key === ' ') e.stopPropagation();
          }}
          onClick=${() => {
            if (!bondsCollapsed && bondOpen?.from === 'strip') setBondOpen(null);
            setBondsCollapsed(!bondsCollapsed);
          }}><${Icon} name=${bondsCollapsed ? 'chevronRight' : 'chevronLeft'} /></button>
        <div id="match-bond-strip" class="gm__bond-list" hidden=${bondsCollapsed}>
          <${BondStrip} bonds=${stripBonds} layersDisabled=${layersDisabled} openId=${bondPop && bondPop.ownerId === strip.ownerId ? bondPop.bondId : null}
            owner=${strip.name} onOpen=${(id) => openBond(id, strip.ownerId, 'strip')} />
        </div>
      </div>

      <${TeamPanel} pub=${pub} myId=${myId} watching=${watchingNow} bubbles=${bubbles} onWatch=${watchPlayer} cap=${gd.config?.lpCapPerRound ?? 10} uniteLocal=${uniteLocal}
        spMarks=${sp ? spMarks(sp, { solo }) : null}
        self=${Number.isFinite(priv?.lp) ? { lp: priv.lp, pending: liveLpNow.pending, unite: liveLpNow.unite, left: liveLpNow.left } : null}
        flyOps=${flyOps} seatBonds=${flyBonds} onBond=${(id, ownerId) => openBond(id, ownerId, 'fly')} layersDisabled=${layersDisabled}
        onFlyToggle=${actions.peek} online=${conn.status === 'online'}
        onOp=${(u, p) => {
          const id = flyOpChessId(u);
          if (id) setDetail({ kind: 'chess', id, foreign: p?.playerId !== myId, owner: p?.playerId ?? null, tap: ++cardTap.current });
        }}
        observe=${cc ? { canObserve: (p) => observeTarget(p, pub, myId, { observing: watchingOther, ownDone: localDone, liveWatch: playerSettings.watchDuringBattle === true }), observing: watchingOther, onBack: backHome } : null}
        badges=${teamBadges} />

      <div class="gm__effects"><${EffectsList} effects=${viewedEffects} command=${showPrep && priv?.command && !spectator ? html`<${BandCommand} command=${priv.command} priv=${priv} view=${view} editable=${editable} />` : null} /></div>

      ${watchingOther && !combat ? html`<div class="gm__watching" role="status">
        <${GIcon} name="eye" /><span>${tParts('正在查看 {name} 的阵地（只读）', { name: html`<b>${watchedName}</b>` })}</span>
        ${spectator ? null : html`<${Button} size="sm" variant="primary" icon="back" onClick=${() => watchPlayer({ playerId: myId })}>${t('返回自己')}<//>`}
      </div>` : null}

      ${showShop ? (webglShopOn.on
        ? html`<${ShopCanvas} key=${shopMountKey(lang)} lang=${lang} priv=${priv} editable=${editable} collapsed=${barCollapsed} refreshBusy=${refreshBusy} config=${data.get('config')}
          runtime=${webglShop.runtime} barRef=${barRef} offBonds=${offBonds} rewardMin=${rewardMin} phase=${phase} still=${shopStill(playerSettings, reducedMotion())}
          onBuy=${buy} onReward=${(i) => actions.reward(i)} onLevel=${() => actions.levelUp()} onRefresh=${() => actions.refresh()} onFreeze=${() => actions.freeze()}
          onRewardToggle=${() => setRewardMin((m) => !m)}
          onCollapse=${setCollapsed}
          onDetail=${(id, kind, hint) => setDetail({ kind: kind === 'item' ? 'item' : 'chess', id, hint: hint || null, tap: ++cardTap.current })}
          onDetailClose=${() => setDetail((d) => (d?.kind === 'chess' || d?.kind === 'item' ? null : d))}
          onRefuse=${(reason) => { toast(reason, 'warn'); audio.sfx('error', { volume: 0.5 }); }}
          onArm=${setArmedCard}
          onFail=${() => { failShopCanvasFonts(); setWebglShop({ status: 'failed', runtime: null }); }} />`
        : html`<${ShopBar} priv=${priv} editable=${editable} collapsed=${barCollapsed} refreshBusy=${refreshBusy} onCollapse=${setCollapsed}
          barRef=${barRef} offBonds=${offBonds}
          onBuy=${buy} onLevel=${() => actions.levelUp()} onRefresh=${() => actions.refresh()} onFreeze=${() => actions.freeze()}
          onDetail=${(id, kind, hint) => setDetail({ kind: kind === 'item' ? 'item' : 'chess', id, hint: hint || null, tap: ++cardTap.current })}
          onDetailClose=${() => setDetail((d) => (d?.kind === 'chess' || d?.kind === 'item' ? null : d))}
          onRefuse=${(reason) => { toast(reason, 'warn'); audio.sfx('error', { volume: 0.5 }); }}
          reward=${phase === PHASE.PREP && !rewardMin ? priv?.shop?.rewardOffer || null : null}
          onReward=${(i) => actions.reward(i)} onRewardLater=${() => setRewardMin(true)} onArm=${setArmedCard} />`) : null}

      ${phase === PHASE.PREP && priv?.shop?.rewardOffer && !webglShopOn.on
        // The DOM bar keeps the reminder pill for a pending rewardOffer; the canvas row is drawn by ShopCanvas.
        ? html`<${RewardOverlay} priv=${priv} minimized=${rewardMin || barCollapsed}
        onMinimize=${(m) => { setRewardMin(m); if (!m) setCollapsed(false); }} />`
        : null}

      ${combat || mode === 'settle' ? html`<${CombatHud} pub=${pub} myId=${myId} watching=${watchingNow} hud=${hud} myDone=${!!myDone && alive}
        spectating=${!alive} spectator=${spectator} onWatch=${watchField}
        client=${cc ? { progress, observing: observingName ? { name: observingName } : null, onBack: alive ? backHome : null, layers, layer, onLayer: setLayer } : null} />` : null}

      ${showDeadPill(alive, phase) ? (spectator
        ? html`<div class="gm__dead gm__dead--spectator" role="status"><${GIcon} name="eye" />${t('观战中 · 点击左侧成员头像切换查看')}</div>`
        : html`<div class="gm__dead" role="status"><${Icon} name="close" />${t('你已被淘汰 · 可继续观战队友')}</div>`) : null}

      <${Ticker} />

      ${isBossPhase(phase) && Array.isArray(pub?.leaderTop) ? html`<${LeaderRank} rows=${pub.leaderTop} players=${pub.players}
        maxHp=${pub.bossHp && pub.bossHp.max} hidden=${leaderHidden} onToggle=${toggleLeaderRank} spot=${leaderSpot} />` : null}

      <div class="ui-slot gm__ui-slot" data-ui-slot="hud.right" aria-label=${t('界面插件')} dangerouslySetInnerHTML=${{ __html: '' }}></div>

      <div class="gm__corner">
        <${AiTakeoverPanel} />
        ${showMetrics && metricsOpen ? html`<${CombatMetricsPanel} myId=${myId} onClose=${() => setMetricsOpen(false)} />` : null}
        ${chatRoom ? html`<${RoomChat} key=${chatRoom} open=${emoteOpen} onToggle=${setEmoteOpen} battle=${true} />`
          : spectator ? null : html`<${EmoteWheel} open=${emoteOpen} onToggle=${setEmoteOpen} onSend=${(id) => actions.emote(id)} disabled=${conn.status !== 'online'} />`}
        ${showMetrics ? html`<button type="button" class="gm__gear gm__metrics" aria-label=${t('作战统计')} title=${t('作战统计')} aria-expanded=${metricsOpen}
          aria-controls="combat-metrics-panel" onKeyDown=${(e) => { if (e.key === ' ') e.stopPropagation(); }} onClick=${() => {
            setMetricsOpen(!metricsOpen);
            setEmoteOpen(false);
            setDetail(null);
            setSel(null);
            setBondOpen(null);
          }}><${Icon} name="signal" /></button>` : null}
        ${prepLoadoutOpen && phase === PHASE.PREP && priv && !priv.ready && !spectator
          ? html`<${LoadoutButton} from="prep" size="sm" />` : null}
        <button type="button" class="gm__gear" aria-label=${t('设置')} title=${t('设置')} onClick=${() => setSettingsOpen(true)}><${GIcon} name="gear" /></button>
        <button type="button" class="gm__gear gm__guide" aria-label=${t('玩法说明')} title=${t('玩法说明')} onClick=${() => openGuide(0)}><${Icon} name="book" /></button>
        <${FullscreenButton} class="gm__gear gm__fs" />
      </div>

      ${drawer ? html`<${EnemyDrawer} tab=${drawer} onTab=${setDrawer} pub=${pub} priv=${priv} onClose=${() => setDrawer(null)}
        bandId=${scoutBandId} bandOwner=${scoutBandOwner} effects=${viewedEffects}
        onBond=${id => openBond(id, strip.ownerId, 'info')}
        onEnemy=${(k, n) => setDetail({ kind: 'enemy', id: k, count: n })} onChess=${(id) => setDetail({ kind: 'chess', id, foreign: true })} />` : null}

      ${bondPop ? html`<${bondOpen?.from === 'info' ? MatchBondDialog : BondPopup} bondId=${bondPop.bondId} entry=${bondPop.entry} priv=${bondPop.priv} banned=${pub?.bannedChess || []} owner=${bondPop.name} ownerId=${bondPop.ownerId}
        off=${offBonds.has(bondPop.bondId)} coreAbsent=${regulationCoreAbsent(bondInfo, bondPop.bondId)} morphMode=${morphMode}
        onPrevious=${bondNavigation ? () => switchBond(-1) : null} onNext=${bondNavigation ? () => switchBond(1) : null}
        place=${bpPlace} over=${!!resolved && bpPlace === dSide}
        onClose=${() => setBondOpen(null)} onMember=${(id, items, standInFor, diy) => {
          if (bondOpen?.from === 'info') { setBondOpen(null); setDrawer(null); }
          setDetail({ kind: 'chess', id, owner: bondPop.ownerId, items: items || null, standInFor: standInFor || null, diy: diy || null });
        }} />` : null}

      ${resolved ? html`<${DetailPanel} detail=${resolved} snapHp=${snapHp} onClose=${() => { setDetail(null); setSel(null); }}
        bonds=${detailBonds} offBonds=${offBonds} loadout=${detailLoadout} ops=${priv?.ops ?? null} side=${dSide} shopOpen=${shopOpen} live=${liveStats} bondTimers=${bondTimers} voice=${true}
        morphMode=${morphMode} unequipAllowed=${unequipAllow}
        onUnequip=${editable && unequipAllow ? (itemUid) => actions.unequip(itemUid) : null}
        onBond=${(id) => openBond(id, detailOwner, 'detail')} />` : null}

      ${selEntry && editable && !facing && !drag && showPrep ? html`<${Underframe} key=${sel.uid} view=${view} uid=${sel.uid}
        row=${pieceTile(selEntry)?.row} col=${pieceTile(selEntry)?.col} actions=${underframeActions(placeCtx, sel.uid)} busy=${selBusy}
        name=${(selEntry.piece.kind === 'item' ? gd.item(selEntry.piece.id) : selEntry.piece.kind === 'token' ? gd.token(selEntry.piece.id) : ownShown(selEntry.piece.id))?.name || ''}
        onRetreat=${retreatSel} onSell=${sellSel} onDestroy=${sellSel} />` : null}
    </div>

    ${showPrep && priv?.commandDraft && !spectator ? html`<${CommandDraft} key=${priv.commandDraft.id} draft=${priv.commandDraft} />` : null}
    ${hasOffers && !sp && !personalChoice ? html`<${OfferOverlay} pub=${pub} myId=${myId} readOnly=${spectator || !alive} onAction=${actions.offer} />` : null}
    ${sp ? html`<${ChoiceOverlay} pub=${pub} sp=${sp} myId=${myId} solo=${solo} busyIdx=${spBusy} total=${total}
      onPick=${async (i) => { setSpBusy(i); await actions.choice(i); setSpBusy(null); }} />` : null}
    ${personalChoice ? html`<${ChoiceOverlay} key=${personalChoice.id} pub=${pub} sp=${personalChoice} myId=${myId} solo=${solo} personal=${true}
      busyIdx=${personalBusy?.choiceId === personalChoice.id ? personalBusy.idx : null} total=${total}
      onPick=${async (i) => {
        const choiceId = personalChoice.id;
        setPersonalBusy({ choiceId, idx: i });
        await actions.choice(i, choiceId);
        setPersonalBusy((b) => b?.choiceId === choiceId ? null : b);
      }} />` : null}
    ${!hasOffers && turnCue && turnVisual?.key === turnCue.key
      ? (turnVisual.renderer === 'theme'
        ? html`<${RegYourTurn} key=${turnVisual.key} pack=${turnVisual.pack} still=${turnVisual.still} spine=${turnVisual.spine}
            onDone=${() => setTurnVisual((v) => v?.key === turnVisual.key ? null : v)} />`
        : html`<${TurnPopup} key=${turnVisual.key} onDone=${() => setTurnVisual((v) => v?.key === turnVisual.key ? null : v)} />`)
      : null}

    ${boot && !hasOffers ? (regBoot
      ? html`<${RegulationBoot} key=${boot.key} players=${players} myId=${myId} pub=${pub} seats=${roomSeats} leaving=${bootLeaving} loading=${bootLoading} />`
      : html`<${ProtocolBoot} key=${boot.key} players=${players} myId=${myId} leaving=${bootLeaving} />`) : null}
    ${roundPop && !hasOffers && (!boot || bootLeaving) && hudIn !== 'wait' ? html`<${RoundPopup} key=${roundPop.key} round=${roundPop.round} gain=${roundGain} left=${roundPop.left} sub=${roundPop.sub}
      watching=${roundPop.watching} onDone=${() => setRoundPop(null)} pf=${pfBanners.roundStart ? { pack: pfPack, still: pfStill, spine: pfSpine } : null} />` : null}
    ${!hasOffers && banner?.plate && !roundPop
      ? (pfBanners.helpBattle && banner.phase === 'UNITE'
        ? html`<${RegHelpBattle} key=${banner.key} pack=${pfPack} title=${banner.title} still=${pfStill} spine=${pfSpine} onDone=${() => setBanner(null)} />`
        : html`<${PhasePopup} key=${banner.key} tone=${banner.tone} faces=${banner.faces} title=${banner.title} sub=${banner.sub}
            chev=${banner.chev} duration=${banner.duration} onDone=${() => setBanner(null)} />`) : null}
    ${!hasOffers && banner && !banner.plate && !roundPop ? html`<${PhaseBanner} key=${banner.key} mode="overlay" title=${banner.title} sub=${banner.sub} micro=${banner.micro}
      tone=${banner.tone} banner=${banner.banner || undefined} duration=${banner.duration || 1500} onDone=${() => setBanner(null)} />` : null}

    ${resultBox
      ? (pfBanners.roundResult
        ? html`<${RegRoundResult} key=${resultBox.key} pack=${pfPack} kind=${resultBox.tone === 'mint' ? 'perfect' : resultBox.tone === 'red' ? 'miss' : 'done'}
            loss=${resultBox.loss ?? null} still=${pfStill} spine=${pfSpine} onDone=${() => setResultBox(null)} />`
        : html`<${ResultDialog} key=${resultBox.key} title=${resultBox.title} sub=${resultBox.sub} micro=${resultBox.micro}
            tone=${resultBox.tone} perfect=${resultBox.perfect} duration=${resultBox.duration} onDone=${() => setResultBox(null)} />`) : null}

    ${bossPlate?.kind === 'final' ? html`<${FinalAssaultPlate} key=${bossPlate.key} rows=${bossPlate.rows} total=${bossPlate.total} bossId=${pub?.bossId}
      myId=${myId} onDone=${() => setBossPlate(null)} />`
      : bossPlate?.kind === 'core' ? html`<${HiddenCorePlate} key=${bossPlate.key} bossId=${pub?.hiddenBossId} onDone=${() => setBossPlate(null)} />`
      : bossPlate?.kind === 'end' ? html`<${EndPlate} key=${bossPlate.key} kind=${bossPlate.end} bossId=${pub?.bossId} hiddenBossId=${pub?.hiddenBossId}
        onDone=${() => setBossPlate(null)} />` : null}

    ${cardRange && view ? html`<${RangeStripes} tiles=${cardRangeTiles} view=${view} healing=${cardRange.healing} underOnly=${true} />` : null}
    ${facing && view ? html`<${FacingWheel} key=${`${facing.uid}:${facing.row},${facing.col}`} view=${view} row=${facing.row} col=${facing.col}
      grid=${facing.grid} healing=${facing.healing} name=${facing.name} onPreview=${previewFacing} onCommit=${commitFacing} onCancel=${cancelFacing} />` : null}

    ${paused ? html`<${PausedOverlay} canResume=${solo} busy=${pauseBusy} onResume=${() => togglePause(false)} onExit=${() => setExitOpen(true)} />` : null}

    ${replace ? html`<${EquipReplaceDialog} request=${replace.request} getItem=${gd.item}
      onConfirm=${(uid) => closeReplace(uid)} onCancel=${() => closeReplace(null)} />` : null}

    <${SettingsModal} open=${settingsOpen} onClose=${() => setSettingsOpen(false)} />
    <${DownedPlate} open=${downed} onWatch=${() => setDowned(false)} onLeave=${() => { setDowned(false); setExitOpen(true); }} />
    <${ExitModal} open=${exitOpen} onClose=${() => setExitOpen(false)} solo=${solo} />
  </div>`;
}
