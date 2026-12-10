// Battle replay viewer screen (pure frontend, WorkerSimHost-backed).
// Reuses existing FieldView (mountFieldView), DetailPanel (unitStats), and stats.js version switching.

import { useCallback, useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { APP_VERSION, DIFFICULTY_NAMES } from '../../../shared/constants.js';
import { t, N_ } from '../../../shared/i18n.js';
import { html, Button, Icon, MicroLabel, Modal, Spinner } from '../ui/components.js';
import { BondStrip } from '../ui/bondStrip.js';
import { DetailPanel, resolveDetail } from '../ui/detailPanel.js';
import { mountFieldView } from '../ui/fieldHost.js';
import { useCover } from '../ui/cover.js';
import { data, useData } from '../data.js';
import { contentFor, simContent } from '../content.js';
import { store, useStore } from '../store.js';
import { SIM_DATA_FILES } from '../battle/simLoader.js';
import { createReplayPlayer } from '../battle/replayPlayer.js';
import {
  checkReplayCompatibility,
  serializeReplayFile,
  encodeReplayShareCode,
} from '../battle/replayStore.js';
import { toast, toastError } from '../ui/toasts.js';
import { copyText } from '../ui/clipboard.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');
const SPEEDS = [0.5, 1, 2, 4];
const KIND_LABELS = {
  normal: N_('普通作战'),
  unite: N_('联防作战'),
  boss: N_('最终攻势'),
  hidden: N_('隐秘核心'),
};

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function formatOutcomeDiffs(diffs) {
  return diffs.map((d) => {
    const label = d.field === 'leaked' ? t('漏怪')
      : d.field === 'killed' ? t('击杀')
        : t('首领伤害');
    return `${label} ${d.expected} → ${d.actual}`;
  }).join(' · ');
}

function downloadJson(filename, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch { /* ignore */ }
}

/** Resolve simulation data for WorkerSimHost from verified content sets or loaded page data. */
async function resolveBrowserReplayContent(cs, { vanillaCs = null } = {}) {
  if (cs && (!vanillaCs || cs !== vanillaCs)) {
    const found = await contentFor(cs);
    if (found && found.data) return found;
    const active = simContent();
    if (active && active.data && active.cs === cs) return active;
    const err = new Error(t('此回放需要内容集「{cs}」，本地未加载该内容集', { cs }));
    err.code = 'replay-missing-cs';
    err.cs = cs;
    throw err;
  }
  const active = simContent();
  if (active && active.data && cs && active.cs === cs) {
    return { ...active, cs: active.cs || 'version' };
  }
  const moddedConflict = () => {
    const err = new Error(t('当前页面已加载插件内容集，请先离开插件同盟后再观看官方原版回放。'));
    err.code = 'replay-modded-conflict';
    return err;
  };
  if (data.contentId() !== null) throw moddedConflict();
  await Promise.all(SIM_DATA_FILES.map((n) => data.load(n)));
  // a content set (a lobby preview, a room's plugins) may have mounted while the files loaded: its files are the
  // store's now, and getRaw would hand them to the worker as the official ones (review of PR #1068)
  if (data.contentId() !== null) throw moddedConflict();
  const rawData = {};
  for (const n of SIM_DATA_FILES) {
    rawData[n] = data.getRaw(n) || data.get(n) || null;
  }
  return { cs: cs || 'vanilla', data: rawData };
}

/**
 * Full-screen battle replay viewer overlay.
 * @param {{ replay: any, onBack: () => void, onDelete?: (() => void) | null }} props
 */
export function BattleReplayView({ replay, onBack, onDelete = null }) {
  const ready = useData('config', 'chess', 'enemies', 'tokens', 'stages', 'bonds', 'items', 'garrisons', 'bands', 'assets', 'backups');
  const hostRef = useRef(null);
  const boxRef = useRef(null);
  const viewRef = useRef(null);
  const playerRef = useRef(null);
  const fieldMetaRef = useRef(null);
  const snapMapRef = useRef(new Map());

  const [battleIdx, setBattleIdx] = useState(0);
  const [pState, setPState] = useState({ playing: false, speed: 1, seeking: false, tick: 0, time: 0, finished: false, duration: null, outcome: null });
  const [viewReady, setViewReady] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [missingCs, setMissingCs] = useState(null);
  const [camLayer, setCamLayer] = useState('ALL');
  const [detailTarget, setDetailTarget] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [keepNames, setKeepNames] = useState(false);
  const [busyExport, setBusyExport] = useState(false);
  const [dragTime, setDragTime] = useState(null);
  const dragTimeRef = useRef(null);
  const [dismissedBanners, setDismissedBanners] = useState({});
  const dismissBanner = (key) => setDismissedBanners((prev) => ({ ...prev, [key]: true }));

  useCover(true, 'full', boxRef);

  const battles = Array.isArray(replay?.battles) ? replay.battles : [];
  const activeEntry = battles[battleIdx] || battles[0] || null;
  const vanillaCs = useStore((s) => s.content?.vanilla || null);
  const activeSim = simContent();
  const compat = useMemo(() => checkReplayCompatibility(replay, {
    currentAppVersion: APP_VERSION,
    vanillaCs,
    availableCs: activeSim?.cs ? [activeSim.cs] : [],
  }), [replay, vanillaCs, activeSim?.cs]);

  // Group battles by round for Dropdown 1 (回合) and Dropdown 2 (视角).
  const roundGroups = useMemo(() => {
    const byRound = new Map();
    for (let i = 0; i < battles.length; i++) {
      const b = battles[i];
      const r = Number.isInteger(b?.round) ? b.round : 1;
      if (!byRound.has(r)) byRound.set(r, []);
      byRound.get(r).push({ index: i, battle: b });
    }
    return [...byRound.entries()].sort((a, b) => a[0] - b[0]).map(([round, items]) => {
      const hasHidden = items.some((x) => x.battle.kind === 'hidden');
      const hasBoss = items.some((x) => x.battle.kind === 'boss');
      const suffix = hasHidden ? ` · ${t('隐秘核心')}` : hasBoss ? ` · ${t('最终攻势')}` : '';
      return { round, label: `${t('第 {n} 回合', { n: round })}${suffix}`, items };
    });
  }, [battles]);

  const currentRound = activeEntry ? (Number.isInteger(activeEntry.round) ? activeEntry.round : 1) : (roundGroups[0]?.round ?? 1);
  const currentRoundItems = useMemo(
    () => roundGroups.find((g) => g.round === currentRound)?.items || [],
    [roundGroups, currentRound],
  );

  const perspectiveLabel = useCallback((b) => {
    const names = (Array.isArray(b.players) && b.players.length
      ? b.players.map((p) => p?.name || p?.playerId)
      : [])
      .filter(Boolean);
    const who = names.length ? names.join(' / ') : (b.fieldId || b.battleId);
    if (b.kind === 'unite') return `${t('联防')} · ${who}`;
    if (b.kind === 'boss') return `${t('最终攻势')} · ${who}`;
    if (b.kind === 'hidden') return `${t('隐秘核心')} · ${who}`;
    return who;
  }, []);

  const onSelectRound = (nextRound) => {
    const group = roundGroups.find((g) => g.round === nextRound);
    if (!group || !group.items.length) return;
    const curIds = (activeEntry?.players || []).map((p) => p.playerId).filter(Boolean);
    const primaryPid = curIds.length === 1 ? curIds[0] : (replay?.selfId || curIds[0] || null);
    const match = (primaryPid && group.items.find((x) => x.battle.kind === 'normal' && x.battle.players?.some((p) => p.playerId === primaryPid)))
      || (primaryPid && group.items.find((x) => x.battle.players?.some((p) => p.playerId === primaryPid)))
      || group.items[0];
    setBattleIdx(match.index);
  };

  // Mount FieldView once data is ready.
  useEffect(() => {
    if (!ready || !hostRef.current) return undefined;
    let dead = false;
    let mounted = null;
    mountFieldView(hostRef.current, { primary: false }).then((v) => {
      if (dead) { try { v?.destroy?.(); } catch { /* ignore */ } return; }
      mounted = v;
      viewRef.current = v;
      setViewReady(true);
    }, (err) => {
      if (!dead) setLoadError(err?.message || t('无法初始化战场视图'));
    });
    return () => {
      dead = true;
      setViewReady(false);
      viewRef.current = null;
      if (mounted) { try { mounted.destroy?.(); } catch { /* ignore */ } }
    };
  }, [ready]);

  // Bind piece click to open classic DetailPanel with live unitStats from WorkerSimHost.
  useEffect(() => {
    const v = viewRef.current;
    if (!viewReady || !v) return undefined;
    const off = v.on('pieceClick', (e) => {
      if (!e || (e.unitId == null && !e.unit)) return;
      const metaUnit = !e.unit && e.unitId != null
        ? (fieldMetaRef.current?.units || []).find((u) => u && u.id === e.unitId) || null
        : null;
      setDetailTarget({ kind: 'unit', unit: e.unit || metaUnit, unitId: e.unitId ?? metaUnit?.id ?? null, uid: e.uid });
    });
    return () => { try { off?.(); } catch { /* ignore */ } };
  }, [viewReady]);

  // Create WorkerSimHost-backed replay player.
  useEffect(() => {
    if (!viewReady) return undefined;
    const player = createReplayPlayer({
      resolveContent: (cs) => resolveBrowserReplayContent(cs, { vanillaCs: store.get().content?.vanilla || null }),
    });
    playerRef.current = player;

    const offs = [
      player.on('state', (st) => {
        setPState(st);
        viewRef.current?.raw?.setLocalFeed?.({ on: true, speed: st.speed });
      }),
      player.on('field', (meta) => {
        fieldMetaRef.current = meta;
        snapMapRef.current = new Map();
        const v = viewRef.current;
        if (!v) return;
        const stages = data.get('stages') || {};
        const stage = stages[meta.stageId] || null;
        if (stage) v.setStage(stage);
        v.enterBattle(meta);
        v.raw?.setLocalFeed?.({ on: true, speed: meta.speed || 1 });
        const kind = meta.kind === 'hidden' ? 'boss' : (meta.kind || 'normal');
        v.setCamera(kind, { rect: meta.rect, side: 'L' });
        setCamLayer('ALL');
      }),
      player.on('snap', (snap) => {
        if (Array.isArray(snap?.units)) {
          snapMapRef.current = new Map(snap.units.filter(Array.isArray).map((u) => [u[0], u]));
        }
        viewRef.current?.pushSnapshot?.(snap);
      }),
      player.on('ev', (ev) => {
        viewRef.current?.pushEvents?.(ev);
      }),
      player.on('error', (err) => {
        setLoadError(err?.message || t('回放模拟出错'));
      }),
    ];

    return () => {
      for (const off of offs) { try { off?.(); } catch { /* ignore */ } }
      player.dispose();
      playerRef.current = null;
    };
  }, [viewReady]);

  // Load selected battle entry.
  useEffect(() => {
    const player = playerRef.current;
    if (!viewReady || !player || !activeEntry) return;
    setLoadError(null);
    setMissingCs(null);
    setDetailTarget(null);
    dragTimeRef.current = null;
    setDragTime(null);
    player.loadBattle(activeEntry, { autoPlay: true }).catch((err) => {
      if (err?.code === 'replay-missing-cs') {
        setMissingCs(err.cs || activeEntry?.spec?.cs || replay?.cs || null);
      } else {
        setLoadError(err?.message || t('无法载入该回合回放'));
      }
    });
  }, [viewReady, activeEntry, replay?.cs]);

  // Keyboard shortcuts: Space (play/pause), ArrowLeft (-3s), ArrowRight (+3s), Escape (close modal/detail/exit).
  useEffect(() => {
    const onKey = (e) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (exportOpen) setExportOpen(false);
        else if (detailTarget) setDetailTarget(null);
        else onBack();
      } else if (e.key === ' ') {
        e.preventDefault();
        playerRef.current?.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        playerRef.current?.seekToTick((playerRef.current?.state?.tick || 0) - 90);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        playerRef.current?.seekToTick((playerRef.current?.state?.tick || 0) + 90);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [exportOpen, detailTarget, onBack]);

  const applyCameraLayer = useCallback((layer) => {
    const v = viewRef.current;
    const meta = fieldMetaRef.current;
    if (!v || !meta) return;
    setCamLayer(layer);
    const kind = meta.kind === 'hidden' ? 'boss' : (meta.kind || 'normal');
    if (layer === 'L' || layer === 'R') {
      v.setCamera(kind, { rect: meta.rect, side: layer, half: true });
    } else {
      v.setCamera(kind, { rect: meta.rect, side: 'L' });
    }
  }, []);

  const doDownloadJson = () => {
    try {
      const json = serializeReplayFile(replay, { keepTeammateNames: keepNames });
      const clean = (s) => String(s || '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-|-$/g, '');
      const verPart = clean(replay.version || replay.appVersion);
      const appPart = replay.version && replay.appVersion ? `v${clean(replay.appVersion)}` : '';
      const dt = new Date(replay.recordedAt || Date.now());
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}_${pad(dt.getHours())}${pad(dt.getMinutes())}`;
      const name = ['stronghold-replay', verPart, appPart, stamp].filter(Boolean).join('-');
      downloadJson(`${name}.json`, json);
      toast(t('已导出回放文件'), 'success');
      setExportOpen(false);
    } catch (err) {
      toastError(err);
    }
  };

  const doCopyCode = async ({ compress = true } = {}) => {
    setBusyExport(true);
    try {
      const code = await encodeReplayShareCode(replay, { keepTeammateNames: keepNames, compress });
      await copyText(code);
      toast(compress ? t('已复制回放分享码') : t('已复制兼容分享码（未压缩）'), 'success');
      setExportOpen(false);
    } catch (err) {
      toastError(err);
    } finally {
      setBusyExport(false);
    }
  };

  const resolvedDetail = useMemo(() => {
    if (!detailTarget || !ready) return null;
    return resolveDetail(detailTarget, null, { priv: null });
  }, [detailTarget, ready]);

  const isSharedField = activeEntry && (activeEntry.kind === 'boss' || activeEntry.kind === 'hidden' || activeEntry.kind === 'unite');
  const specPlayers = Array.isArray(activeEntry?.spec?.players) ? activeEntry.spec.players : [];
  const bondOwnerPlayer = useMemo(() => {
    if (!specPlayers.length) return null;
    if (isSharedField && camLayer === 'R' && specPlayers.length > 1) return specPlayers[1];
    if (isSharedField && camLayer === 'L') return specPlayers[0];
    return specPlayers.find((p) => p.playerId === replay?.selfId) || specPlayers[0];
  }, [specPlayers, isSharedField, camLayer, replay?.selfId]);

  const stripBonds = useMemo(() => {
    if (!bondOwnerPlayer || !ready) return [];
    const pid = bondOwnerPlayer.playerId;
    const liveInfo = playerRef.current?.playerBonds?.(pid) || null;
    const rawBonds = liveInfo?.live || bondOwnerPlayer.bonds || {};
    const temp = liveInfo?.temp || {};
    return Object.entries(rawBonds)
      .filter(([, b]) => b && typeof b === 'object')
      .map(([bondId, b]) => ({
        bondId,
        count: b.count ?? 0,
        tier: b.tier ?? 0,
        active: !!b.active,
        layers: b.layers ?? 0,
        tempLayers: temp[bondId] || 0,
        harmony: b.harmony || 0,
      }));
  }, [bondOwnerPlayer, ready, pState.tick, activeEntry]);

  const bondOwnerLabel = useMemo(() => {
    if (!bondOwnerPlayer || bondOwnerPlayer.playerId === replay?.selfId) return null;
    const p = activeEntry?.players?.find((x) => x.playerId === bondOwnerPlayer.playerId);
    return p?.name || bondOwnerPlayer.name || null;
  }, [bondOwnerPlayer, activeEntry, replay?.selfId]);

  const baseDuration = pState.duration || activeEntry?.expected?.duration || Math.max(30, pState.time + 5);
  const maxDuration = Math.max(1, Math.ceil(Math.max(baseDuration, pState.time)));
  const shownTime = dragTime != null
    ? dragTime
    : (pState.finished ? maxDuration : Math.min(maxDuration, Math.floor(pState.time)));
  const diffLabel = DIFFICULTY_NAMES[replay?.difficulty] ? t(DIFFICULTY_NAMES[replay.difficulty]) : (replay?.difficulty || '');
  const outcomeMismatch = pState.outcome?.verification && !pState.outcome.verification.ok;
  const blockedCs = missingCs || compat.missingContentSet || null;

  return html`<div class="rp" ref=${boxRef} role="dialog" aria-modal="true" aria-label=${t('战斗回放')} data-testid="battle-replay">
    <div class="rp__stage" ref=${hostRef} onContextMenu=${(e) => e.preventDefault()}></div>

    ${(!ready || !viewReady) ? html`<div class="rp__loading"><${Spinner} size="md" /></div>` : null}

    <header class="rp-top">
      <div class="rp-top__left">
        <${Button} variant="ghost" size="sm" icon="chevronLeft" data-testid="replay-back" onClick=${onBack}>${t('退出回放')}<//>
        <div class="rp-top__info">
          <${MicroLabel} tone="mint">COMBAT REPLAY${diffLabel ? ` // ${diffLabel}` : ''}<//>
          <strong>${activeEntry ? `${t('第 {n} 回合', { n: activeEntry.round })} · ${t(KIND_LABELS[activeEntry.kind] || KIND_LABELS.normal)}` : t('战斗回放')}</strong>
        </div>
      </div>

      <div class="rp-pickers">
        <label class="rp-select-wrap">
          <span>${t('回合')}</span>
          <select class="rp-select" data-testid="replay-round-select" aria-label=${t('回合选择')}
            value=${String(currentRound)} onChange=${(e) => onSelectRound(Number(e.currentTarget.value))}>
            ${roundGroups.map((g) => html`<option key=${g.round} value=${String(g.round)}>${g.label}</option>`)}
          </select>
        </label>

        ${currentRoundItems.length > 1 ? html`<label class="rp-select-wrap">
          <span>${t('视角')}</span>
          <select class="rp-select" data-testid="replay-view-select" aria-label=${t('视角')}
            value=${String(battleIdx)} onChange=${(e) => setBattleIdx(Number(e.currentTarget.value))}>
            ${currentRoundItems.map((it) => html`<option key=${it.battle.battleId} value=${String(it.index)}>${perspectiveLabel(it.battle)}</option>`)}
          </select>
        </label>` : null}
      </div>

      <div class="rp-top__right">
        ${isSharedField ? html`<div class="rp-cam">
          ${[['ALL', t('全景')], ['L', t('左')], ['R', t('右')]].map(([k, lbl]) => html`<button key=${k} type="button"
            class=${cx('rp-speed', camLayer === k && 'is-on')} onClick=${() => applyCameraLayer(k)}>${lbl}</button>`)}
        </div>` : null}
        <${Button} variant="secondary" size="sm" icon="link" data-testid="replay-export" onClick=${() => setExportOpen(true)}>${t('分享录像')}<//>
        ${onDelete ? html`<${Button} variant="ghost" size="sm" data-testid="replay-delete" onClick=${onDelete}>${t('删除')}<//>` : null}
      </div>
    </header>

    ${ready && stripBonds.length ? html`<div class="rp-bonds" data-testid="replay-bonds">
      <${BondStrip} bonds=${stripBonds} owner=${bondOwnerLabel} onOpen=${() => {}} />
    </div>` : null}

    <div class="rp-banners">
      ${compat.appVersionMismatch && !dismissedBanners.ver ? html`<div class="rp-banner is-warn" role="status" data-testid="replay-version-warn">
        <${Icon} name="warn" />
        <span>${t('此回放由 {version} 录制，结果可能与原局不同', { version: compat.recordedAppVersion })}</span>
        <button type="button" class="rp-banner__close" aria-label=${t('关闭')} onClick=${() => dismissBanner('ver')}>×</button>
      </div>` : null}
      ${blockedCs ? html`<div class="rp-banner is-err" role="alert" data-testid="replay-missing-cs" title=${blockedCs}>
        <${Icon} name="warn" />
        <span>${t('此回放需要内容集「{cs}」，本地未加载该内容集，已停止模拟', { cs: blockedCs })}</span>
      </div>` : null}
      ${outcomeMismatch && !dismissedBanners.out ? html`<div class="rp-banner is-warn" role="status" data-testid="replay-outcome-mismatch">
        <${Icon} name="warn" />
        <span>${(pState.outcome.verification.missingExpected || pState.outcome.verification.missingActual)
          ? t('此回放缺少原局结算数据，无法校验是否与原局一致')
          : t('回放结果与原局不一致：{diffs}', { diffs: formatOutcomeDiffs(pState.outcome.verification.diffs) })}</span>
        <button type="button" class="rp-banner__close" aria-label=${t('关闭')} onClick=${() => dismissBanner('out')}>×</button>
      </div>` : null}
      ${loadError ? html`<div class="rp-banner is-err" role="alert">
        <${Icon} name="warn" />
        <span>${loadError}</span>
      </div>` : null}
    </div>

    ${resolvedDetail ? html`<${DetailPanel}
      detail=${resolvedDetail}
      side="left"
      editable=${false}
      onClose=${() => setDetailTarget(null)}
      live=${() => {
        const uid = resolvedDetail?.unitId ?? detailTarget?.unitId ?? null;
        const e = uid != null ? playerRef.current?.unitStats(uid) : null;
        return e ? { ...e, src: 'battle' } : null;
      }}
    />` : null}

    <footer class="rp-controls" data-testid="replay-controls">
      <div class="rp-controls__btns">
        <${Button} variant="primary" size="sm" icon=${pState.playing ? 'close' : 'play'} data-testid="replay-play"
          onClick=${() => playerRef.current?.togglePlay()}>${pState.playing ? t('暂停') : t('播放')}<//>
        <${Button} variant="ghost" size="sm" data-testid="replay-back-3s" disabled=${pState.seeking}
          onClick=${() => playerRef.current?.seekToTick((playerRef.current?.state?.tick || 0) - 90)}>-3s<//>
        <${Button} variant="ghost" size="sm" data-testid="replay-fwd-3s" disabled=${pState.seeking}
          onClick=${() => playerRef.current?.seekToTick((playerRef.current?.state?.tick || 0) + 90)}>+3s<//>
      </div>

      <div class="rp-timeline">
        <span class="rp-timeline__t num">${fmtTime(shownTime)}</span>
        <input
          type="range"
          class="rp-timeline__range"
          min=${0}
          max=${maxDuration}
          step=${1}
          value=${shownTime}
          disabled=${pState.seeking}
          aria-label=${t('回放进度')}
          onInput=${(e) => {
            const v = Number(e.currentTarget.value);
            dragTimeRef.current = v;
            setDragTime(v);
          }}
          onChange=${(e) => {
            const v = dragTimeRef.current != null ? dragTimeRef.current : Number(e.currentTarget.value);
            dragTimeRef.current = null;
            setDragTime(null);
            playerRef.current?.seekToTime(v);
          }}
        />
        <span class="rp-timeline__t num">${fmtTime(maxDuration)}</span>
        ${pState.seeking ? html`<span class="rp-seeking">${t('快进中…')}</span>` : null}
      </div>

      <div class="rp-speeds" role="group" aria-label=${t('倍速')}>
        ${SPEEDS.map((s) => html`<button key=${s} type="button"
          class=${cx('rp-speed', pState.speed === s && 'is-on')}
          onClick=${() => playerRef.current?.setSpeed(s)}>${s}x</button>`)}
      </div>
    </footer>

    <${Modal} open=${exportOpen} onClose=${() => setExportOpen(false)} title=${t('导出与分享回放')} micro="EXPORT REPLAY">
      <div class="rp-export">
        <p class="rp-export__note">${t('导出的回放不包含会话令牌、房间号与服务器地址。')}</p>
        <label class="rp-export__opt">
          <input type="checkbox" checked=${keepNames} onChange=${(e) => setKeepNames(e.currentTarget.checked)} />
          <span>${t('保留玩家昵称（默认替换为座位名 P1 / P2 …）')}</span>
        </label>
        <div class="rp-export__acts">
          <${Button} variant="primary" size="sm" onClick=${doDownloadJson} disabled=${busyExport}>${t('下载 JSON 文件')}<//>
          <${Button} variant="secondary" size="sm" onClick=${() => doCopyCode({ compress: true })} disabled=${busyExport}>${t('复制分享码')}<//>
          <${Button} variant="ghost" size="sm" onClick=${() => doCopyCode({ compress: false })} disabled=${busyExport}>${t('复制兼容码 (SPREP0)')}<//>
        </div>
      </div>
    <//>
  </div>`;
}

export { store };
