// 选择自编 — CUSTOM_CHECK, after the strategy draft on a season that has diyBringLimits (规程: 0–2 per tier).
// The roster itself stays the lobby's 自选编队. This screen only chooses which of those slots enter the match.
// The server supplies the banned slots. An empty selection is valid and brings no custom operators.

import { useState } from '../../vendor/hooks.module.js';
import { html, Button, Icon, TierChip } from '../ui/components.js';
import { useGameData, Img, OperatorImage, BondGlyph } from '../ui/gameComponents.js';
import { profMarkUrl } from '../ui/assetUrls.js';
import { StepHeader, ExitModal } from '../ui/matchChrome.js';
import { actions } from '../ui/gameActions.js';
import { sortedPlayers, phaseTotalSeconds, pregameStepCount, pregameStepIndex } from '../ui/gameLogic.js';
import { useStore } from '../store.js';
import { data } from '../data.js';
import { slotRecord } from '../ui/diyModel.js';
import { moduleRecord } from '../ui/loadoutModel.js';
import { ModuleGlyph, SkillIcon } from './loadoutSections.js';
import { diyBringCap } from '../../../shared/diyBring.js';
import { diySlot, diySlotIds } from '../../../shared/diy.js';
import { t } from '../../../shared/i18n.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');

const bundle = () => ({ chess: data.get('chess'), backups: data.get('backups') });

/**
 * Why a grey card cannot be brought: every bond of it is greyed (server gamedata bondsExclude, §37.200) — its core
 * bond(s) when it has no add-on, its add-ons when it has no core, else all of them.
 */
function greyReason(rec) {
  const bonds = Array.isArray(rec?.bonds) ? rec.bonds : [];
  const table = data.get('bonds') || {};
  const core = bonds.filter((b) => table[b]?.isCore).length;
  if (!core) return t('附加盟约均已禁用');
  return core === bonds.length ? t('核心盟约已禁用') : t('所属盟约均已禁用');
}

/** 选择自编 screen. */
export function DiyCheckScreen() {
  const pub = useStore((s) => s.match.public);
  const priv = useStore((s) => s.match.private);
  const myId = useStore((s) => s.me.playerId);
  const solo = useStore((s) => s.room?.mode === 'solo') || String(pub?.modeId || '').includes('single');
  const gd = useGameData();
  const [exit, setExit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState([]);
  if (!pub) return null;

  const roster = priv?.diy && typeof priv.diy === 'object' ? priv.diy : {};
  const banned = new Set(Array.isArray(priv?.diyBanned) ? priv.diyBanned : []);
  const limits = pub.diyCheck?.limits || null;
  const pack = bundle();
  const order = diySlotIds(pack);
  const tierOf = (id) => diySlot(id, pack)?.tier ?? null;
  const picks = pub.diyCheck?.picks;
  const inMap = !!(picks && Object.hasOwn(picks, myId));
  const mine = inMap ? picks[myId] : undefined;
  const confirmed = Array.isArray(mine) ? mine : null;
  const shown = confirmed ?? picked;
  const canEdit = inMap && confirmed == null && !busy;
  const selected = new Set(shown);

  /** @type {Map<number, string[]>} */
  const groups = new Map(Object.keys(limits || {}).map((tier) => [Number(tier), []]));
  for (const id of order) {
    if (!roster[id]) continue;
    const tier = tierOf(id);
    if (tier == null) continue;
    if (!groups.has(tier)) groups.set(tier, []);
    groups.get(tier).push(id);
  }

  const caps = limits ? Object.values(limits).filter((v) => Number.isInteger(v)) : [];
  const commonCap = caps.length && caps.every((c) => c === caps[0]) ? caps[0] : null;

  const toggle = (id) => {
    if (!canEdit || banned.has(id)) return;
    if (picked.includes(id)) { setPicked(picked.filter((x) => x !== id)); return; }
    const tier = tierOf(id);
    const cap = diyBringCap(limits, tier);
    const count = picked.filter((x) => tierOf(x) === tier).length;
    if (cap != null && count >= cap) return;
    setPicked([...picked, id]);
  };

  const confirm = async () => {
    if (!canEdit) return;
    setBusy(true);
    await actions.diyBring(picked);
    setBusy(false);
  };

  const players = sortedPlayers(pub);
  const readyN = players.filter((p) => Array.isArray(picks?.[p.playerId])).length;
  const assets = data.get('assets');

  return html`<div class="screen brief diy-check" data-testid="diy-check">
    <div class="brief__bg" aria-hidden="true"></div>
    <${StepHeader} step=${pregameStepIndex(gd.config, 'CUSTOM_CHECK')} of=${pregameStepCount(gd.config)} title=${t('选择自编')} micro="SQUAD // CUSTOM CHECK" pub=${pub}
      total=${phaseTotalSeconds(pub, gd.config)} onExit=${() => setExit(true)} />
    <main class="brief__main diy-check__body">
      <div class="diy-check__roster">
      ${commonCap != null && order.some((id) => roster[id]) ? html`<p class="diy-check__lead">${t('每阶至多带入 {n} 名，未选择的干员不会进入本次模拟', { n: commonCap })}</p>` : null}
      ${groups.size === 0 ? html`<p class="diy-check__empty">${t('尚未编入自选干员')}</p>` : Array.from(groups, ([tier, ids]) => {
        const cap = diyBringCap(limits, tier);
        const got = ids.filter((id) => selected.has(id)).length;
        return html`<section key=${tier} class="diy-check__tier" data-tier=${tier}>
          <h2 class="diy-check__tierhead"><${TierChip} tier=${tier} size="lg" />
            ${cap != null ? html`<span class="num diy-check__count"><b>${got}</b>/${cap}</span>` : null}</h2>
          ${ids.length ? html`<div class="diy-check__grid">
            ${ids.map((id) => {
              const pick = roster[id];
              const rec = slotRecord(id, pick, pack, { elite: true });
              const unit = data.get('backups')?.units?.[pick.charId];
              const on = selected.has(id);
              const grey = banned.has(id);
              const name = rec?.name || unit?.name || pick.charId;
              const moduleId = rec?.module?.id;
              return html`<button key=${id} type="button" class=${cx('diy-check__card', on && 'is-on', grey && 'is-banned')}
                data-testid="diy-check-card" data-slot=${id} title=${grey ? greyReason(rec) : name} disabled=${!canEdit || grey || (!on && cap != null && got >= cap)}
                aria-pressed=${on ? 'true' : 'false'}
                onClick=${() => toggle(id)}>
                <span class="diy-check__portrait">
                  <${OperatorImage} class="diy-check__art" avatarClass="diy-check__art is-avatar" portrait avatarFallback
                    chess=${rec || { charId: pick.charId, assets: unit?.assets }} />
                  <${Img} class="diy-check__profession" src=${profMarkUrl(assets, rec?.profession || unit?.profession)} />
                  ${on ? html`<span class="diy-check__picked" aria-hidden="true"><${Icon} name="check" /></span>` : null}
                  ${rec?.skill ? html`<span class="diy-check__build" aria-hidden="true">
                    <span title=${rec.skill.name}><${SkillIcon} m=${assets} rec=${rec.skill} index=${rec.skill.index} size="q" /></span>
                    <span title=${rec.module?.name || t('不装备模组')}><${ModuleGlyph} m=${assets} rec=${moduleRecord(rec, moduleId)} id=${moduleId} size="q" /></span>
                  </span>` : null}
                </span>
                <span class="diy-check__name">${name}</span>
                <span class="diy-check__bonds">${(rec?.bonds || []).map((b) => html`<${BondGlyph} key=${b} bondId=${b} />`)}</span>
                ${grey ? html`<small class="diy-check__why">${t('本局禁用')}</small>` : null}
              </button>`;
            })}
          </div>` : html`<p class="diy-check__empty">${t('尚未编入自选干员')}</p>`}
        </section>`;
      })}</div>
    </main>
    <footer class="brief__foot diy-check__footer">
      ${inMap && !confirmed && !pub.diyCheck?.untimed ? html`<p class="diy-check__hint">${t('超时未确认，本局不带入自选')}</p>` : null}
      <div class="brief-ready">
        <span class="brief-ready__txt">${t('已就绪')}<b class="num">${readyN}</b><span class="num">/${players.length}</span></span>
        <span class="brief-ready__pips">${players.map((p) => html`<i key=${p.playerId} class=${cx(Array.isArray(picks?.[p.playerId]) && 'on', p.playerId === myId && 'me')} title=${p.name}></i>`)}</span>
      </div>
      <${Button} variant="primary" size="xl" class="brief-go" data-testid="diy-check-confirm" icon=${confirmed ? 'check' : inMap ? 'play' : 'eye'}
        active=${!!confirmed} loading=${busy} disabled=${!canEdit}
        onClick=${confirm}>${confirmed ? t('已就绪') : inMap ? t('确认编队') : t('观战中')}<//>
    </footer>
    <${ExitModal} open=${exit} onClose=${() => setExit(false)} solo=${solo} />
  </div>`;
}
