// 规程's 「协议启动！」 and the loading screen after it, as the official 规程 pre-game shows them (recording BV1hmWL6fEmQ,
// 规程 co-op 终极, 1280 × 720 — the owner, 2026-11-30: 「照着录像把进入游戏的这整个流程都复刻一下」):
//   * 2:06.4–2:07.8 the map fly-through: the screen goes black, the stage's green holographic map rushes in as a bright
//     close-up, tilted, and the view pulls back over it into the ring while a green wash brings the rest in (css
//     rboot-fly / rboot-wash; BOOT_FLY_MS).
//   * 协议启动！: the stage as a green holographic map in a large ring in the middle; the doctors (avatar + name) top
//     left, the drawn special enemies (name + icon) top right; at the bottom the doctors' 名片干员 as battle chibis on the
//     left, facing the special enemies' display models and the leader on the right; 协议启动！ over a teal STRONGHOLD
//     PROTOCOL bar; 正在连接… bottom right.
//   * 2:25 the loading screen: the mode's official loading art (ui/loading loading_ac_*), OPERATION / the mode code
//     (AC-MP-4) / the mode name (终极模拟) in the middle, Loading… bottom right. The official client loads the battle there;
//     this one does not need to, so it shows for BOOT_LOADING_MS once 协议启动！ is over (screens/game.js), the round plate
//     and the HUD entry after it. [ASSUMED] the official's general game tip under the title is left out (no tip table here).
// The 盟约 versions keep the event's 协议启动！ (ui/protocolBoot.js). Styles: css/screens/protocol-boot.css (.pboot--reg).
import { html } from './components.js';
import { PlayerAvatar } from './gameComponents.js';
import { uiUrl, factionIconUrl } from './assetUrls.js';
import { cardOperators, cardContext, rosterOperators } from './seatArt.js';
import { entryCardAppearance, useEntryCardOptions } from './entryCardArt.js';
import { useEffect, useRef } from '../../vendor/hooks.module.js';
import { data } from '../data.js';
import { t } from '../../../shared/i18n.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');

/**
 * How much longer than BOOT_MIN_MS 规程's 协议启动！ stays (screens/game.js): its entrance starts with the map fly-through,
 * so it ends later (css/screens/protocol-boot.css, the rboot-* rules end by BOOT_MIN_MS + BOOT_FLY_MS). The loading screen
 * gives the time back (BOOT_LOADING_MS), so the boot still leaves 回合开始 the same 1.85 s after BATTLE_CHECK. [ASSUMED]
 */
export const BOOT_FLY_MS = 400;

/** How long the loading screen stays after 协议启动！ (screens/game.js keeps the boot mounted meanwhile). [ASSUMED] */
export const BOOT_LOADING_MS = 1100;

/** The 规程 pre-game (config.version.family), not a bond id. */
export function regBootFamily(config) {
  return config?.version?.family === 'regulation';
}

/**
 * The official loading art by the mode's difficulty, matched by colour [ASSUMED: the recording confirms 终极 = abyss; the
 * mode colours — 标准 #f6a329, 险境 #e85a1a, 绝境 #e73118, 终极 #ff0024 — follow the four arts' tints].
 */
export const LOADING_ART = Object.freeze({ TRAINING: 'prototype', FUNNY: 'prototype', NORMAL: 'core', FAST: 'core', HARD: 'hard', ABYSS: 'abyss' });

/** @param {any} mode a config mode record @returns {string} the ui asset key of its loading art */
export function loadingArtKey(mode) {
  return `loading/loading_ac_${LOADING_ART[mode?.difficulty] || 'prototype'}`;
}

/**
 * Who stands on the screen: each doctor's 名片干员 (the room's seat card — the pick, else the room screen's default from
 * the pool; a bot, which has no card, gets one from the pool by its id [ASSUMED: the official co-op has no bots]), the
 * drawn special enemies' official display models (factions.types[type].showEnemyId) and the leader (bosses[bossId].enemyKey).
 * @param {{ players: any[], seats?: any[] | null, pub: any, chess?: any, backups?: any, factions?: any, bosses?: any, roster?: any, portraits?: any, own?: any }} o
 * @returns {{ doctors: Array<{ playerId: any, name: string, charId: string | null, skinId: string | null }>, specials: Array<{ type: string, name: string, icon: string | null, enemyId: string | null }>, leader: string | null }}
 */
export function bootCast({ players, seats = null, pub, chess = null, backups = null, factions = null, bosses = null, roster = null, portraits = null, own = {} }) {
  const ctx = portraits || cardContext(cardOperators(Array.isArray(chess) ? chess : chess ? Object.values(chess) : [], backups), { extra: rosterOperators(roster) });
  const seatOf = (pid) => (Array.isArray(seats) ? seats.find((s) => s && s.playerId === pid) : null);
  // whose published outfits the cards wear: the room's seats when there are any, else the hook's list, else the match players
  // (an empty seats array is no list; it used to win over both — §37.493)
  const skinPlayers = Array.isArray(seats) && seats.length ? seats : (Array.isArray(own.players) && own.players.length ? own.players : players);
  const doctors = (Array.isArray(players) ? players : []).slice(0, 6).map((p) => {
    const seat = seatOf(p.playerId) || { playerId: p.playerId, isBot: !!p.isBot };
    const op = entryCardAppearance(seat, ctx, { ...own, players: skinPlayers });
    return { playerId: p.playerId, name: p.name || '', charId: op?.chess?.charId || null, skinId: op?.skinId || null };
  });
  const types = factions?.types || {};
  const specials = (Array.isArray(pub?.factions) ? pub.factions : []).map((type) => {
    const rec = types[type] || {};
    return { type, name: rec.name || type, icon: rec.icon || null, enemyId: rec.showEnemyId || null };
  });
  const boss = pub?.bossId && bosses ? bosses[pub.bossId] : null;
  return { doctors, specials, leader: boss?.enemyKey || null };
}

/**
 * The stage as the green holographic map: one cell per tile of `stage.rows`, bright for high ground, dimmer for the low
 * ground, nothing for the forbidden tiles; the grid is tilted like the recording's map (CSS).
 * @param {{ stage: any }} props
 */
export function HoloMap({ stage }) {
  const rows = Array.isArray(stage?.rows) ? stage.rows : [];
  const cols = rows.reduce((n, r) => Math.max(n, String(r).length), 0);
  if (!rows.length || !cols) return html`<div class="rboot__map is-empty" aria-hidden="true"></div>`;
  const tiles = stage.tiles || {};
  const cells = [];
  rows.forEach((row, r) => {
    for (let c = 0; c < cols; c += 1) {
      const tile = tiles[String(row)[c]];
      const kind = !tile || tile.tileKey === 'tile_forbidden' || tile.tileKey === 'tile_empty' ? 'x'
        : tile.height === 'HIGH' ? 'h' : 'l';
      cells.push(html`<i key=${`${r}:${c}`} class=${`rboot__cell is-${kind}`}></i>`);
    }
  });
  return html`<div class="rboot__map" aria-hidden="true" style=${`--cols:${cols};--rows:${rows.length}`}>${cells}</div>`;
}

/** Fit the complete doctor line with one model scale, keeping the natural proportions and the shared foot baseline. */
export function doctorModelLayout(bounds, width, height) {
  if (!bounds.length) return [];
  const span = width * 0.39;
  const gap = width * 0.006;
  const total = bounds.reduce((sum, b) => sum + b.width, 0);
  // [ASSUMED] 460 skeleton units is the approximate height of a standard standing operator; keep tall actors in the stage too.
  const scale = Math.min(height * 0.62 / Math.max(460, ...bounds.map(b => b.height)), (span - gap * (bounds.length - 1)) / total);
  const occupied = total * scale + gap * (bounds.length - 1);
  let edge = width * 0.025 + (span - occupied) / 2;
  return bounds.map(b => {
    const x = edge - b.x * scale;
    edge += b.width * scale + gap;
    return { x, y: height * 0.96, scale };
  });
}

function BootChibis({ players, seats, myId, right, leader }) {
  const { portraits, own } = useEntryCardOptions(players, seats, myId);
  const { doctors } = bootCast({ players, seats, pub: null, portraits, own });
  return html`<${ChibiLine} left=${doctors.filter(d => d.charId)} right=${right} leader=${leader} />`;
}

/**
 * The battle chibis in one transparent canvas: the doctors' 名片干员 on the left, the special enemies and the leader on the
 * right (the default facings: operators face right, enemies left — as on the recording). Loaded with the battle's own
 * Spine loader; a unit whose model is missing is simply left out. Disposed with the screen.
 * @param {{ left: Array<{charId: string, skinId: string | null}>, right: string[], leader: string | null }} props
 */
function ChibiLine({ left, right, leader }) {
  const host = useRef(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    let dead = false;
    let app = null;
    (async () => {
      try {
        const { spineEntry, loadSpineData } = await import('../assets.js');
        const { ensurePixi } = await import('../render/app/pixi.js');
        const P = await ensurePixi();
        if (dead || !P?.spine?.Spine) return;
        const m = data.get('assets');
        const local = data.get('local');
        const width = Math.max(1, el.clientWidth);
        const height = Math.max(1, el.clientHeight);
        app = new P.Application({ width, height, backgroundAlpha: 0, resolution: Math.min(globalThis.devicePixelRatio || 1, 2), autoDensity: true });
        const view = app.view;
        view.style.width = '100%'; view.style.height = '100%'; view.style.pointerEvents = 'none';
        view.setAttribute('aria-hidden', 'true');
        el.appendChild(view);
        const rightW = (0.22 * width) / Math.max(1, right.length);
        const loadActor = async (id, skinId = null) => {
          const entry = spineEntry(m, id, { local, skin: skinId });
          if (!entry) return null;
          let sd;
          try { sd = await loadSpineData(entry); } catch { return null; }
          if (dead || !sd || !app) return null;
          const actor = new P.spine.Spine(sd);
          const names = new Set((sd.animations || []).map((a) => a?.name));
          const idle = ['Idle', 'Default', 'Move_Loop', 'Relax'].find((n) => names.has(n)) || [...names][0];
          if (idle) actor.state.setAnimation(0, idle, true);
          actor.update?.(0);
          const b = actor.getLocalBounds();
          actor.visible = false;
          app.stage.addChild(actor);
          return { actor, b };
        };
        const doctors = Promise.all(left.map(d => loadActor(d.charId, d.skinId))).then(loaded => {
          if (dead || !app) return;
          const actors = loaded.filter(a => a && a.b.width > 0 && a.b.height > 0);
          const places = doctorModelLayout(actors.map(a => a.b), width, height);
          actors.forEach(({ actor }, i) => {
            const { x, y, scale } = places[i];
            actor.scale.set(scale);
            actor.position.set(x, y);
            actor.visible = true;
          });
        });
        const enemies = [
          ...right.map((id, i) => ({ id, x: width * 0.62 + rightW * (i + 0.5), h: 0.56, w: rightW })),
          ...(leader ? [{ id: leader, x: width * 0.92, h: 0.78, w: width * 0.15 }] : []),
        ];
        await Promise.all([doctors, ...enemies.map(async s => {
          const loaded = await loadActor(s.id);
          if (dead || !loaded) return;
          const { actor, b } = loaded;
          const k = Math.min(b.height > 0 ? (height * s.h) / b.height : 1, b.width > 0 ? (s.w * 0.96) / b.width : 1);
          actor.scale.set(k);
          actor.position.set(s.x, height * 0.96);
          actor.visible = true;
        })]);
      } catch { /* the screen stays without its chibis */ }
    })();
    return () => {
      dead = true;
      if (app) { try { app.destroy(true, { children: true, texture: false, baseTexture: false }); } catch { /* gone */ } app = null; }
    };
  }, [left.map(d => `${d.charId}:${d.skinId || ''}`).join(','), right.join(','), leader]);
  return html`<div class="rboot__chibis" ref=${host} aria-hidden="true"></div>`;
}

/** The loading screen after 协议启动！. @param {{ mode: any }} props */
function LoadingStage({ mode }) {
  const art = uiUrl(data.get('assets'), loadingArtKey(mode));
  return html`<div class="rload" data-testid="reg-loading" aria-label=${`OPERATION ${mode?.code || ''} ${mode?.name || ''}`}>
    ${art ? html`<img class="rload__art" src=${art} alt="" draggable="false" />` : null}
    <div class="rload__text">
      <span class="rload__op">OPERATION</span>
      <b class="rload__code">${mode?.code || ''}</b>
      <span class="rload__name">${mode?.name || ''}</span>
    </div>
    <span class="rload__loading">Loading<i class="pboot__dots"></i></span>
  </div>`;
}

/**
 * 规程 「协议启动！」; with `loading` the loading screen over it; `leaving` fades both out (screens/game.js).
 * @param {{ players: any[], myId: any, pub: any, seats?: any[] | null, leaving?: boolean, loading?: boolean }} props
 */
export function RegulationBoot({ players, myId, pub, seats = null, leaving = false, loading = false }) {
  const config = data.get('config');
  const mode = config?.modes?.[pub?.modeId] || null;
  const stage = pub?.stageId && data.lookup ? data.lookup('stages', pub.stageId) : null;
  const cast = bootCast({ players: [], pub, factions: data.get('factions'), bosses: data.get('bosses') });
  const m = data.get('assets');
  const list = (Array.isArray(players) ? players : []).slice(0, 6);
  return html`<div class=${cx('pboot', 'pboot--reg', leaving && 'is-leaving', loading && 'is-loading')} role="status" aria-live="polite"
      aria-label=${t('协议启动！')} data-testid="protocol-boot" data-banner="gameStart">
    <div class="pboot__stage">
      <div class="rboot">
        <i class="rboot__ring" aria-hidden="true"></i>
        <${HoloMap} stage=${stage} />
        <span class="rboot__tag rboot__tag--l" aria-hidden="true">STRONGHOLD PROTOCOL</span>
        <span class="rboot__tag rboot__tag--r" aria-hidden="true">STRONGHOLD PROTOCOL</span>
        <ul class="rboot__doctors">${list.map((p) => html`<li key=${p.playerId} class=${cx(p.playerId === myId && 'is-self')}>
          <span class="rboot__face"><${PlayerAvatar} player=${p} self=${p.playerId === myId} /></span><b>${p.name || ''}</b><i class="rboot__bars"></i></li>`)}</ul>
        <ul class="rboot__specials">${cast.specials.map((s) => {
          const icon = s.icon ? factionIconUrl(m, s.icon) : null;
          return html`<li key=${s.type}><b>${s.name}</b>${icon ? html`<img src=${icon} alt="" draggable="false" />` : html`<i></i>`}</li>`;
        })}</ul>
        <${BootChibis} players=${players} seats=${seats} myId=${myId} right=${cast.specials.map((s) => s.enemyId).filter(Boolean)} leader=${cast.leader} />
        <h2 class="rboot__title">${t('协议启动！')}</h2>
        <span class="rboot__sub">STRONGHOLD PROTOCOL</span>
        <span class="pboot__conn">${t('正在连接')}<i class="pboot__dots"></i></span>
      </div>
      ${loading ? html`<${LoadingStage} mode=${mode} />` : null}
    </div>
    <div class="pboot__veil" aria-hidden="true"></div>
  </div>`;
}
