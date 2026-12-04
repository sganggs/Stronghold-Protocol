// render/vfx/boardTrap.js — a theme's shop trap standing on the board (DESIGN §37.456): “全能的”可露希尔's TV
// (activity_table skinDataDict.ac_s_closur.skinTrapId = trap_2000_acclsr). The theme pack carries it (tools/local-extract/
// skin_trap.py: `trap/trap.json`, the prefab descriptor, meshes and textures in the FX format); this module plays it with
// the official effects player (render/vfx/effect.js) on its own OfficialFx, on the real clock in both phases.
//
//   const trap = new BoardTrapFx(ofx, { groups: () => localGroups, themeId: () => settings.uiTheme })
//   trap.update(board3d, mode, dt)     every frame: loads the active theme's trap, stands it on its tile of the visible
//                                      player board, drives its Animator (AnimatorMachine) and steps the effects
//   trap.tile() → { row, col } | null  where it stands (hit testing)
//   trap.click() / trap.cheer()        the official click / cheer triggers of the current phase
//   trap.clear()
//
// The official Animator (trap.json `machine`): begin → rest_loop while `Bool_rest`, else battle_begin → battle_loop;
// rest_loop → rest_long / rest_cheer / rest_click and battle_loop → battle_cheer / battle_click on their triggers, each back
// to its loop when it ends. Nothing in the controller leads from one phase's loop to the other's; the client switches
// it: [ASSUMED] the trap plays begin once when it first stands on a board, a battle enters battle_begin, a preparation
// re-enters rest_loop (the owner's screenshots of 2026-12-04 show the TV in rest_loop at the round's preparation).
// [ASSUMED] rest_long every REST_LONG_EVERY seconds of rest_loop; rest_cheer when a round ends without life lost (the
// renderer calls cheer() on the theme cue AUTOCHESS_REST_NO_HP_LOSS). Blend times (m_TransitionDuration) are cut, not cross-faded.
//
// Where it stands (the owner's screenshots, two 规程 maps, iPad): on the dark platform left of the field of the player's
// own board, beside the second road row — TRAP_ROW, two tiles left of the field's end in that row. Its
// `left` facing group (the screen towards the camera, the robot perched on its back right). Boss fields, the 联防 board
// and the pens show no trap [ASSUMED].

import { boardToUnity } from './math.js';
import { officialAssetUrl, officialThemeById } from '../../../../shared/uiTheme.js';

export const TRAP_FORMAT = 'sp-board-trap';
/** The source id of the trap's files in its OfficialFx library. */
export const TRAP_SOURCE = 'board-trap';
/** [ASSUMED] Seconds of rest_loop between two rest_long. */
export const REST_LONG_EVERY = 12;
/** The board row of the trap on a composed 19 × 21 stage (rows 7–12 = the player's block: hand 7, equipment 8, road 9–12). */
export const TRAP_ROW = 11;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The official AnimatorController as a small state machine (trap.json `machine`, skin_trap.py machine_of).
 * Unity's rules kept: triggers stay set until a transition consumes them; a transition with an exit time fires when the
 * state's normalized time reaches it (a looping state: when that fraction of a cycle passes), one without when its
 * conditions hold; the first matching transition in the state's order wins.
 */
export class AnimatorMachine {
  /** @param {any} machine */
  constructor(machine) {
    this.states = new Map();
    for (const s of Array.isArray(machine?.states) ? machine.states : []) if (s && typeof s.name === 'string') this.states.set(s.name, s);
    this.types = new Map();
    this.values = new Map();
    for (const p of Array.isArray(machine?.params) ? machine.params : []) {
      if (!p || typeof p.name !== 'string') continue;
      this.types.set(p.name, p.type);
      this.values.set(p.name, p.type === 'trigger' ? false : p.default ?? null);
    }
    this.state = this.states.has(machine?.defaultState) ? machine.defaultState : this.states.keys().next().value ?? null;
    this.t = 0;
    this.entered = 1;         // counts state entries (a re-entry of the same state restarts its clip too)
  }

  /** A bool / float / int parameter. */
  set(name, value) { if (this.types.has(name) && this.types.get(name) !== 'trigger') this.values.set(name, value); }

  /** Set a trigger (until a transition consumes it). */
  trigger(name) { if (this.types.get(name) === 'trigger') this.values.set(name, true); }

  /** Jump to a state (the client's own switches between the phases' loops). */
  play(state) {
    if (!this.states.has(state)) return false;
    this.state = state;
    this.t = 0;
    this.entered++;
    return true;
  }

  /** The clip name of a state (its own name when the controller left the motion unnamed). */
  clipOf(state = this.state) {
    const s = this.states.get(state);
    return s ? s.clipName || s.name : null;
  }

  _holds(c) {
    const v = this.values.get(c.param);
    switch (c.mode) {
      case 'if': return v === true;
      case 'ifNot': return v === false || v == null;
      case 'greater': return Number(v) > c.threshold;
      case 'less': return Number(v) < c.threshold;
      case 'equals': return Number(v) === c.threshold;
      case 'notEqual': return Number(v) !== c.threshold;
      default: return false;
    }
  }

  /**
   * Advance `dt` seconds. `lengthOf(clip)` → the clip's seconds, `loops(clip)` → whether it loops. Returns the state
   * entered this step, or null.
   */
  update(dt, lengthOf, loops) {
    const st = this.states.get(this.state);
    if (!st) return null;
    const clip = this.clipOf();
    const len = Math.max(1e-3, Number(lengthOf(clip)) || 1e-3);
    const loop = !!loops(clip);
    const prev = this.t / len;
    this.t += Math.max(0, dt) * (Number(st.speed) || 1);
    const now = this.t / len;
    for (const tr of Array.isArray(st.transitions) ? st.transitions : []) {
      if (!tr || !this.states.has(tr.to)) continue;
      const conds = Array.isArray(tr.conditions) ? tr.conditions : [];
      if (!conds.every((c) => this._holds(c))) continue;
      if (tr.hasExitTime && !reached(prev, now, Number(tr.exitTime) || 0, loop)) continue;
      for (const c of conds) if (this.types.get(c.param) === 'trigger') this.values.set(c.param, false);
      this.state = tr.to;
      this.t = 0;
      this.entered++;
      return tr.to;
    }
    return null;
  }
}

/** Whether normalized time moving prev → now reaches `exit` (a looping state: the fraction `exit % 1` of any cycle). */
export function reached(prev, now, exit, loop) {
  if (!loop || exit > 1) return now >= exit;
  const e = exit >= 1 ? 1 : exit;
  if (now - prev >= 1) return true;
  const a = prev - Math.floor(prev), b = now - Math.floor(now);
  const wrapped = Math.floor(now) > Math.floor(prev);
  if (e >= 1) return wrapped;
  return wrapped ? a < e || b >= e : a < e && b >= e;
}

/** The trap's tile on a board's grid (`board.board.grid`: rows of { drawn, glyph, h, … }), or null. */
export function trapTile(grid, row = TRAP_ROW) {
  const cells = Array.isArray(grid?.[row]) ? grid[row] : null;
  if (!cells) return null;
  // the first tile of the row that is drawn and not the forbidden platform ('#') is the field's left end
  let first = -1;
  for (let c = 0; c < cells.length; c++) if (cells[c]?.drawn && cells[c].glyph !== '#') { first = c; break; }
  if (first <= 0) return null;
  // two tiles left of the field's end, on the platform (the screenshots: one tile clear of the field's edge, the spawn
  // gate of row 9 at the field's end). A 规程 piece leaves that platform undrawn (the grid outside the piece is void) while
  // the official scene shows it, so the glyph decides, not `drawn`; the nearer platform tile when the row has only one
  for (const c of [first - 2, first - 1]) if (c >= 0 && cells[c]?.glyph === '#') return { row, col: c };
  return null;
}

/** The facing group and its Animator of a trap document. */
function facing(doc, side = 'left') {
  const v = doc?.variants?.[side];
  return isObj(v) && Number.isInteger(v.node) && Number.isInteger(v.animator) ? v : null;
}

/** The source of a trap document's files: URLs from the theme group (server or imported pack). */
export function trapSource(doc, group, entries) {
  const url = (rel) => (typeof rel === 'string' ? officialAssetUrl(group, entries?.[rel]) : null);
  const prefab = url(doc?.prefab);
  if (!prefab || typeof doc?.key !== 'string') return null;
  const meshes = {}, textures = {};
  for (const [key, rel] of Object.entries(isObj(doc.meshes) ? doc.meshes : {})) { const u = url(rel); if (u) meshes[key] = u; }
  for (const [key, meta] of Object.entries(isObj(doc.textures) ? doc.textures : {})) {
    const u = url(meta?.file);
    if (!u) continue;
    const half = url(meta?.half);
    textures[key] = { url: u, half: half || undefined, info: meta };
  }
  return { prefabs: { [doc.key.toLowerCase()]: prefab }, meshes, textures };
}

export class BoardTrapFx {
  /**
   * @param {any} ofx an OfficialFx of its own (its library holds the trap's source)
   * @param {{ groups: () => any, themeId: () => string | null | undefined, fetch?: typeof fetch }} opts
   */
  constructor(ofx, opts) {
    this.ofx = ofx;
    this.opts = opts;
    this.fetch = opts.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.docKey = '';         // `${group}|${trap.json url}` of the loaded / loading document
    this.doc = null;
    this.loading = null;
    this.handle = null;
    this.placeKey = '';
    this.at = null;           // { row, col }
    this.machine = null;
    this.mode = null;
    this.restT = 0;
    this.begun = false;
  }

  /** The theme group that has a trap, and its trap.json entry, or null. */
  _themeTrap() {
    const theme = officialThemeById(this.opts.themeId?.() || '');
    const group = theme?.group;
    const entries = group ? this.opts.groups?.()?.[group] : null;
    const url = entries ? officialAssetUrl(group, entries['trap/trap.json']) : null;
    return url ? { group, entries, url } : null;
  }

  _load(found) {
    const key = found ? `${found.group}|${found.url}` : '';
    if (key === this.docKey) return;
    this.clear();
    this.docKey = key;
    if (!found || !this.fetch) return;
    const p = this.loading = this.fetch(found.url).then((r) => (r.ok ? r.json() : null)).then((doc) => {
      if (this.loading !== p || !doc || doc.format !== TRAP_FORMAT || !facing(doc)) return;
      const src = trapSource(doc, found.group, found.entries);
      if (!src) return;
      this.ofx.lib.addSource(TRAP_SOURCE, src);
      this.doc = doc;
    }).catch(() => {}).finally(() => { if (this.loading === p) this.loading = null; });
  }

  /** Where the trap stands now, or null. */
  tile() { return this.handle && this.at ? { ...this.at } : null; }

  click() { this.machine?.trigger(this.mode === 'battle' ? 'battle_click' : 'rest_click'); }

  /**
   * The cheer of a round won without losing life. Its cue (AUTOCHESS_REST_NO_HP_LOSS) fires as the preparation begins —
   * before this player's next update() has seen the phase change — so it is always rest_cheer (R1 review: reading the
   * stale phase set battle_cheer, which then fired 1.5 s into the next battle).
   */
  cheer() { this.machine?.trigger('rest_cheer'); }

  /** @param {any} board the 3D board (null on the 2D fallback) @param {'prep'|'battle'|string} mode @param {number} dt */
  update(board, mode, dt) {
    this._load(this._themeTrap());
    const doc = this.doc;
    const piece = board?.stage?.scenePiece?.group || '';
    // the player's own board: a 盟约 stage, or the 规程 arena's player block (sub_01) — not a boss field / 联防 / pen
    const own = !!board && (!board.stage?.arena || /sub_01$/.test(piece));
    const at = own && doc && this.ofx.active ? trapTile(board.board?.grid) : null;
    const key = at ? `${board.stageKey}|${board.areaKey}|${at.row},${at.col}|${this.ofx.tier}` : '';
    if (key !== this.placeKey) {
      this._kill();
      this.placeKey = key;
      if (at) {
        const h = Number(board.board.grid[at.row][at.col]?.h) || 0;
        this.handle = this.ofx.spawn(doc.key, { pos: boardToUnity(at.col, at.row, h), groundZ: -h }, { loop: true, seed: 2000 });
        this.at = this.handle ? at : null;
        if (this.handle) {
          this.machine = new AnimatorMachine(doc.machine);
          // begin once a match: a later return of the trap (another board, a tier change) starts in its phase's loop
          if (this.begun) this.machine.play(mode === 'battle' ? 'battle_loop' : 'rest_loop');
          this.begun = true;
          this.applied = null;
          this.mode = null;
        }
      }
    }
    const fx = this.handle?.effect;
    if (fx && this.machine) {
      const v = facing(doc);
      if (!this.hid) {
        const other = facing(doc, 'right');
        if (other) fx.hideNode(other.node);
        this.hid = true;
      }
      const battle = mode === 'battle';
      this.machine.set('Bool_rest', !battle);
      if (this.mode != null && this.mode !== mode) {
        // the phases' loops have no transition between them: the client switches (see the header). The other phase's
        // triggers are dropped, so a leftover never fires a phase late; this phase's stay (a cheer set this frame).
        for (const name of battle ? ['rest_long', 'rest_cheer', 'rest_click'] : ['battle_cheer', 'battle_click']) this.machine.values.set(name, false);
        if (battle && this.machine.state !== 'begin') this.machine.play('battle_begin');
        if (!battle && this.machine.state !== 'begin') this.machine.play('rest_loop');
      }
      this.mode = mode;
      const clips = fx.def.clips;
      const lengthOf = (name) => clips[v.clips?.[name]]?.length || 1;
      const loops = (name) => !!clips[v.clips?.[name]]?.loop;
      if (this.machine.state === 'rest_loop') {
        this.restT += dt;
        if (this.restT >= REST_LONG_EVERY) { this.restT = 0; this.machine.trigger('rest_long'); }
      } else this.restT = 0;
      this.machine.update(dt, lengthOf, loops);
      if (this.applied !== this.machine.entered) {
        const ci = v.clips?.[this.machine.clipOf()];
        if (Number.isInteger(ci)) fx.playClip(v.animator, ci);
        this.applied = this.machine.entered;
      }
    }
    if (this.ofx.active) this.ofx.update(dt);
  }

  _kill() {
    this.handle?.kill();
    this.handle = null;
    this.at = null;
    this.machine = null;
    this.restT = 0;
    this.hid = false;
    this.applied = null;
  }

  clear() {
    this._kill();
    this.placeKey = '';
    this.loading = null;
    this.doc = null;
    this.docKey = '';
    this.ofx.lib?.removeSource?.(TRAP_SOURCE);
    this.ofx.clear?.();
  }
}
