// public/js/render/app/tune.js — camera, drag and highlight tunables of the field view.

const CAMERA_MS = 750;

/** Camera pan to / from the enemy preview pen (configBlackBoard move_time 0.25). */
export const PEN_CAMERA_MS = 250;

/**
 * The quick zoom between the shop camera and the shop-collapsed prep camera (收起/展开, 准备就绪, and the temporary
 * deploy fold of public issue #602): shorter than the ordinary camera flight — the board should be big to aim on the
 * moment a piece is picked up. [ASSUMED] the duration: no source gives the official timing, tuned to feel snappy
 * without a visible cut (the pen's pan is 250 ms, a generic flight 750 ms).
 */
export const FOLD_CAMERA_MS = 350;

/** Recovery of a lost 3D board context: delays of the rebuild attempts (ms) and how soon a new loss counts as failure. */
const BOARD3D_RETRY_MS = [1200, 4000, 12000];

const BOARD3D_STABLE_MS = 10000;

/** Highlight groups that show a unit's range: never drawn on bench / temp pads (they are not part of any battle). */
const RANGE_GROUPS = new Set(['facing', 'range', 'rangeStand', 'select', 'sel', 'selRange']);

/**
 * The round leader's hit tiles, lit beside an operator's range preview in the Final Assault / Hidden Core prep (see the
 * header; community report #12 "boss受击范围可以像官方原版那样用红色"). [ASSUMED] the red and its strength: the players' request,
 * no source shows the official colour; the range preview stays orange.
 */
export const LEADER_HIT_STYLE = Object.freeze({ group: 'leaderHit', color: 0xff3b30, fill: 0.3, line: 0.95 });

/** atk projectile kinds whose first id is the previous bounce target (sim ai.js), not the attacker. */
const CHAIN_KINDS = new Set(['chain', 'chainHeal']);

const DROP_PENDING_MS = 1300;

/**
 * A dragged unit over no legal target is held with its drawn feet this many tiles below the pointer — the pointer on its
 * body, the model under the finger / mouse (user playtest #4 item 1: as in v2.1; mouse and touch alike); over a legal
 * target it stands on that tile (render/drag.js dragStandTile). An item plate is centred on the pointer.
 */
export const DRAG_HOLD_TILES = 0.45;

/**
 * The round start's replay of the own board (view.replayDeploys, PR #416 by @Cromemadnd): ms between two pieces' Start
 * clips, in deployment order. The maintainer saw them come one after another in official play (2026-10-13); [ASSUMED] the
 * gap — the PR's 50 ms, no source gives the official one.
 */
export const DEPLOY_REPLAY_MS = 50;

/**
 * [ASSUMED] Step adaptive load level 0–3 from frame interval and per-pass render costs.
 * Mobile Low Power Mode locks `requestAnimationFrame` to 30 Hz (~33.3 ms) even on light scenes: `lowPower30Hz` only
 * exempts ~31–35.5 ms intervals when this frame's JS + Pixi + 3D work are all genuinely cheap (`workMs < 6`,
 * `renderMs < 3.5`, `boardMs < 3`) and the board's last actual 3D draw was not expensive on a busy field
 * (`!(busy && boardDrawMs >= 4)`), so GPU-fill-bound phones still upgrade `loadLevel` normally and never falsely downgrade.
 */
export function stepLoadState(st, {
  dtRaw, frameMs, workMs, renderMs = 0, boardMs = 0, boardDrawMs = boardMs, busy, hidden = false,
}) {
  if (!(dtRaw > 0) || dtRaw > 0.25 || hidden) return false;
  const cheapFrame = workMs < 6 && renderMs < 3.5 && boardMs < 3;
  const heavyBusyBoard = busy && boardDrawMs >= 4;
  const lowPower30Hz = frameMs >= 31 && frameMs <= 35.5 && cheapFrame && !heavyBusyBoard;
  if (!lowPower30Hz && frameMs > 19.5 && busy) { st.slowFor += dtRaw; st.fastFor = 0; }
  else if (frameMs < 17.6) { st.fastFor += dtRaw; st.slowFor = 0; }
  if (st.slowFor > 1 && st.loadLevel < 3) { st.loadLevel++; st.slowFor = 0; st.fastFor = 0; return true; }
  if (st.loadLevel > 0 && (st.fastFor > 6 * st.loadLevel || (!busy && st.fastFor > 2))) { st.loadLevel--; st.fastFor = 0; return true; }
  return false;
}

/** [ASSUMED] Crowd threshold above which Spine skeletons batch into ImpostorAtlas (tighter on coarse-pointer mobile GPUs). */
export function impostorCrowdBase(quality, loadLevel = 0, coarsePointer = false) {
  const top = coarsePointer
    ? (quality === 'low' ? 10 : quality === 'medium' ? 18 : 28)
    : (quality === 'low' ? 12 : quality === 'medium' ? 26 : 44);
  return top / (1 + loadLevel);
}

/**
 * [ASSUMED] Desktop / fine-pointer displays run uncapped (`0` = native VSync in Pixi Ticker, preserving 120/144/165 Hz
 * pacing in battle and prep) unless `loadLevel >= 2` steps down to 66 FPS. Coarse-pointer touch devices cap active
 * prep/drag at 126 FPS and step down to 66 FPS in battle, under elevated load (`loadLevel > 0`), or after 8 s idle prep.
 */
export function targetTickerFps({ mode, dragging = false, idleSec = 0, coarsePointer = false, loadLevel = 0 }) {
  if (!coarsePointer) return loadLevel >= 2 ? 66 : 0;
  if (mode === 'battle' || loadLevel > 0) return 66;
  if (!dragging && idleSec > 8) return 66;
  return 126;
}

export { CAMERA_MS, BOARD3D_RETRY_MS, BOARD3D_STABLE_MS, RANGE_GROUPS, CHAIN_KINDS, DROP_PENDING_MS };
