// 自选编队 the official way (§37.405; the owner's recording of 规程, 2026-11-30, video 3 0:10–0:30). In 规程 outside 设置
// 「经典界面」 the 自选编队 tab of the 干员调配 overlay (screens/loadout.js) is the official 选择自选编队 — `DiyOverview`:
// the official title and line, a row per tier (V, VI) behind the official tier tag (pop_diy_level_N_tag_short), the tier's
// slots as the official cards (a filled slot: the tier badge, the levels, the portrait with the pick's skill and module,
// stars, name, bonds; an empty one: the official + card, pop_diy_item_add) — and a tier opens the official picker over the
// whole overlay — `DiyDeckPicker`: the white panel at the left (NO INFO until a card is touched, then that operator's
// details: screens/loadoutSections.js DeckPanelView, the 物资调配处's own panel), the orange banner 「自选编队 V — 可选择6名
// 干员加入作战编队 — 已选择 n/6」 with the 职业 filter, the tier's eligible operators (the classic picker's: prototypes
// included) as a sideways deck of cards — the ✕ select box at the top left (the tier badge once chosen, the chosen slot's
// number over the portrait), the NO INFO / level pill, the portrait with its skill and module, stars, name, bond discs, a
// prototype's corner —, 「清空选择」 and the official 确认. Ticking fills the tier's next free slot, unticking frees it, a
// full tier refuses with a toast; an owned operator's skill and module are chosen on the panel's 技能 / 分支+ tabs (choosing
// one for an operator not ticked yet ticks it with that choice, §37.411), its 潜能 / 练度 on 卫戍协议 (written at once, as
// everywhere). The rest is a DRAFT of the saved picks: 确认 writes each changed slot through the tab's setter
// (ui/diyModel.js setPick: the stored shape and the room.diy message stay the classic picker's); the back plate and Esc
// leave at once when nothing changed, else ask 「保存修改？」 (保存 / 不保存; Esc on that question is 不保存, §37.411).
// 盟约's versions and 经典界面 keep screens/diy.js DiyPanel.
// [ASSUMED]: sizes and colours eyeballed from the recording at 1920 × 1200; a tap on a card shows its details while its
// box picks it; the deck's order (the tier's saved picks first, then the classic list's); the prototype corner's colour;
// the 职业 filter as a popover of the roster's chips; the question on leaving with changes.
// The 物资调配处 too (the recording 0:50–1:25): in the same look each saved pick stands in the deck as its own card — the
// 物资调配处 card (screens/loadout.js DeckCard) with the official orange frame and operator_diy corner, at the end of its tier
// (按等阶) or in each of its bonds' groups (按盟约) — `diyDeckPicks`; a tier's open slots keep one official + card that opens
// the tier's picker (`DiyAddCard`); a pick's card opens the white panel for it (`DiyPickDetail`) with 「自选调整」 at its
// foot (detail_diy_bg / detail_diy_button), which opens the tier's picker on that pick. There a skill, a module or 潜能 /
// 练度 is written at once, as every card of the 物资调配处 writes the loadout; prototypes stay locked.
// Styles: css/screens/loadout.css (diy-ov*, diy-dk*, diy-dc*, lo-op--diypick, lo-op--diyadd, lo-ddfoot, lo-diyadj).

import { useEffect, useLayoutEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon, TierChip, confirmDialog } from '../ui/components.js';
import { OperatorImage, Img, PromotionIcon } from '../ui/gameComponents.js';
import { subProfIconUrl, bondIconUrl } from '../ui/assetUrls.js';
import { data, localAsset } from '../data.js';
import { t } from '../../../shared/i18n.js';
import { toast } from '../ui/toasts.js';
import { MODULE_NONE, PROF_NAME, chessOptions, opsOf } from '../ui/loadoutModel.js';
import { statsPreview } from '../ui/loadoutStats.js';
import { CultivationSection, cultivationView } from './cultivation.js';
import { diyData, rowChoices } from './diy.js';
import { tierSlotList, tierDeck, nextFreeSlot, clearTier, tierChanges, defaultPick, slotRecord, setPick, cleanPicks } from '../ui/diyModel.js';
import { SkillIcon, ModuleGlyph, ProfFilter, DeckPanelView, DeckPanelEmpty, DeckConfirm, PotMark } from './loadoutSections.js';
import { useDragScroll, useCardSize, deckWheel } from './deckScroll.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
const bondName = (id) => data.lookup('bonds', id)?.name || id;

/**
 * Whether the 自选编队 tab wears the official look: the data on screen is 规程's (config.version.family, as the 规程
 * briefing and boot decide) and 设置「经典界面」 is off. 盟约's versions and 经典界面 keep screens/diy.js DiyPanel.
 * @param {any} config getConfig() @param {boolean} classicUi
 */
export const diyOfficial = (config, classicUi) => !classicUi && config?.version?.family === 'regulation';

/**
 * The skill and module a card shows: a prototype's locked ones, else the pick's — the operator's default pick (its last skill,
 * its first module) for what the pick leaves out. `ch` is ui/diyModel.js pickChoices.
 * @param {any} ch @param {any} pick
 * @returns {{ skill: number|null, module: string|null }}
 */
export function cardKit(ch, pick) {
  if (!ch) return { skill: null, module: null };
  if (ch.proto) return { skill: ch.locked?.skillIndex ?? null, module: ch.locked?.uniEquipId ?? null };
  const def = { skill: ch.skills.length ? ch.skills[ch.skills.length - 1].index : null, module: ch.modules[0]?.uniEquipId ?? null };
  return { skill: pick?.skillIndex ?? def.skill, module: pick && pick.uniEquipId !== undefined ? pick.uniEquipId : def.module };
}

/**
 * One operator as an official 自选编队 card (hook-free; the 物资调配处 card's parts, `lo-op__*`): at the left the select box —
 * ✕, or the tier badge once chosen — and the vertical NO INFO pill (the normal / elite levels once chosen), the 潜能 mark
 * of an owned operator; the portrait with its branch icon, a prototype's corner, the chosen slot's number (`no`) and, at
 * its foot, the skill and module it fights with; the stars, the name and the bond discs under it. `onToggle` (the picker)
 * makes the box a button; `onTouch` answers a tap on the rest of the card.
 * @param {{ m: any, tier: number, opt: any, ch: any, pick: any, chosen?: boolean, no?: number|null, touched?: boolean,
 *   takenTier?: number|null, bad?: boolean, ops?: Record<string, any>, onTouch?: ((charId: string) => void)|null,
 *   onToggle?: ((charId: string) => void)|null, testId?: string|null }} props
 */
export function DiyCard({ m, tier, opt, ch, pick, chosen = false, no = null, touched = false, takenTier = null, bad = false, ops = {},
  onTouch = null, onToggle = null, testId = null }) {
  const u = opt.unit;
  const name = u?.name || opt.charId;
  const kit = cardKit(ch, pick);
  const sk = ch ? ch.skills.find((s) => s.index === kit.skill) || null : null;
  const skRec = sk ? sk.elite || sk.normal : null;
  const modRec = ch && kit.module ? ch.modules.find((x) => x.uniEquipId === kit.module)?.rec ?? null : null;
  const stars = Math.max(1, Math.min(6, Number(u?.rarity) || 6));
  const cv = opt.proto ? null : cultivationView(opt.charId, ops);
  const note = takenTier != null ? t('已在{tier}阶自选中', { tier: takenTier }) : null;
  const touch = () => onTouch?.(opt.charId);
  // a click on one of the card's buttons stops there: the tap re-renders the card at once (the box's ✕ becomes the tier
  // badge), so the face's own handler below would see a detached target outside any button and answer the tap a second
  // time — with the picker's tick on both, a tick and an untick (§37.440)
  const own = (fn) => (e) => { e?.stopPropagation?.(); fn(); };
  const boxLabel = chosen ? t('{name}：移出编队', { name }) : t('{name}：选入编队', { name });
  return html`<div role="listitem" data-char=${opt.charId} data-slot=${opt.slotId || null} data-testid=${testId}
      class=${cx('lo-op', `lo-op--t${tier}`, 'diy-dc', chosen && 'is-chosen', touched && 'is-sel', note && 'is-taken', bad && 'is-bad', opt.proto && 'is-proto')}>
    <div class="lo-op__card diy-dc__card" onClick=${(e) => { if (!e.target?.closest?.('button')) touch(); }}>
      <div class="lo-op__rail">
        ${onToggle ? html`<button type="button" class=${cx('diy-dc__box', chosen && 'is-on')} data-testid="diy-deck-box" aria-pressed=${chosen ? 'true' : 'false'}
            aria-label=${boxLabel} title=${note || boxLabel} disabled=${!!note || (!chosen && !opt.listed)} onClick=${own(() => onToggle(opt.charId))}>
            ${chosen ? html`<${TierChip} tier=${tier} size="sm" class="lo-op__tier" />` : html`<i class="diy-dc__x" aria-hidden="true"></i>`}</button>`
          : chosen ? html`<${TierChip} tier=${tier} size="sm" class="lo-op__tier" />` : html`<span class="diy-dc__box"><i class="diy-dc__x" aria-hidden="true"></i></span>`}
        ${chosen && ch ? html`<span class="lo-op__lv" title=${t('普通 / 精锐等级')}>
            <span class="lo-op__lvrow"><${PromotionIcon} m=${m} phase=${ch.normal?.status?.phase} class="lo-op__phase" /><b class="num">${ch.normal?.status?.level ?? '—'}</b></span>
            <span class="lo-op__lvrow is-elite"><${PromotionIcon} m=${m} phase=${ch.elite?.status?.phase} class="lo-op__phase" /><b class="num">${ch.elite?.status?.level ?? '—'}</b></span>
          </span>`
          : html`<span class="diy-dc__noinfo" aria-hidden="true">NO INFO</span>`}
        ${cv ? html`<${PotMark} cv=${cv} />` : null}
      </div>
      <button type="button" class="lo-op__pick diy-dc__pick" data-testid="diy-deck-card" aria-pressed=${touched ? 'true' : 'false'} title=${note || name} onClick=${own(touch)}>
        <span class="lo-op__art"><${OperatorImage} m=${m} chess=${u} portrait avatarFallback fallback=${html`<span class="lo-op__glyph">${[...name][0]}</span>`} /></span>
        <${Img} src=${subProfIconUrl(m, u)} class="lo-op__sub" />
        ${opt.proto ? html`<span class="diy-dc__proto" title=${t('原型')}><${Img} src=${localAsset('ui/outer', 'operator_rhodes')}
          fallback=${html`<i class="diy-dc__protocss"><${Icon} name="rook" /></i>`} /></span>` : null}
        ${no != null ? html`<b class="diy-dc__num num" aria-hidden="true">${no}</b>` : null}
        ${note ? html`<span class="diy-dc__taken">${note}</span>` : null}
        ${bad ? html`<span class="diy-dc__bad" title=${t('这项自选在当前版本不可用，开局时会被移除')}><${Icon} name="warn" /></span>` : null}
        <span class="lo-op__kit">
          <span class="lo-op__slot"><${SkillIcon} m=${m} rec=${skRec} index=${kit.skill} size="q" /></span>
          <span class="lo-op__slot"><${ModuleGlyph} m=${m} rec=${modRec} id=${kit.module ?? MODULE_NONE} size="q" /></span>
        </span>
      </button>
      <span class="lo-op__meta"><span class="lo-op__stars" aria-hidden="true">${'★'.repeat(stars)}</span><span class="lo-op__name">${name}</span></span>
      <span class="lo-op__bonds">${(opt.bonds || []).map((b) => html`<span key=${b} class="lo-op__bond" title=${bondName(b)}>
        <${Img} src=${bondIconUrl(m, b)} fallback=${html`<i class="lo-bond__dot"></i>`} /></span>`)}</span>
    </div>
  </div>`;
}

// ---- 选择自选编队 (the tab) ------------------------------------------------------------------------------------------------

/** The overview's line: the official one with the version's bring limits (config.diyBringLimits), else a plain one. */
function overviewLead(limits) {
  const caps = [limits?.[5] ?? limits?.['5'], limits?.[6] ?? limits?.['6']];
  if (caps.every((n) => Number.isInteger(n) && n > 0) && caps[0] === caps[1]) {
    return t('可额外编入自选干员。每次模拟开始时，可从中选择每等阶各{n}名，至多{total}名干员进入模拟。', { n: caps[0], total: caps[0] + caps[1] });
  }
  return t('可额外编入自选干员：持有的 6★ 干员或原型干员，只出现在你自己的商店里。');
}

/**
 * The official 选择自选编队 (the tab's view, hook-free): the title and line, a row per tier — the tier tag, then its slots —;
 * any slot or the tag opens that tier's picker (`onOpen(tier)`). `rowsRef` gets the rows' box (DiyOverview sizes the cards
 * from it, as the deck does); `inert` while the picker covers it.
 * @param {{ m: any, picks: Record<string, any>, legal: Record<string, any>, ops?: Record<string, any>,
 *   onOpen: (tier: number) => void, pluginControl?: any, rowsRef?: any, inert?: boolean }} props
 */
export function DiyOverviewView({ m, picks, legal, ops = {}, onOpen, pluginControl = null, rowsRef = null, inert = false }) {
  const D = diyData();
  const backups = D.backups;
  const tiers = [5, 6].filter((tier) => tierSlotList(tier, D).length);
  return html`<main class="diy diy-ov" data-testid="diy-overview" inert=${inert}>
    <header class="diy-ov__head">
      <h2 class="diy-ov__title"><${Img} src=${localAsset('ui/outer', 'diy_icon')} class="diy-ov__icon" fallback=${html`<${Icon} name="user" class="diy-ov__icon" />`} />${t('选择自选编队')}</h2>
      <p class="diy-ov__lead" title=${overviewLead(data.get('config')?.diyBringLimits)}>${overviewLead(data.get('config')?.diyBringLimits)}</p>
      ${pluginControl ? html`<div class="diy__plug">${pluginControl}</div>` : null}
    </header>
    <div class="diy-ov__rows" ref=${rowsRef}>
      ${tiers.map((tier) => html`<section key=${tier} class=${cx('diy-ov__row', `lo-op--t${tier}`)} data-tier=${tier} data-testid="diy-ov-row"
          aria-label=${t('{tier}阶 自选', { tier })}>
        <button type="button" class="diy-ov__tag" onClick=${() => onOpen(tier)} aria-label=${t('{tier}阶 自选', { tier })} title=${t('{tier}阶 自选', { tier })}>
          <${Img} src=${localAsset('ui/outer', `pop_diy_level_${tier}_tag_short`)} class="diy-ov__tagart"
            fallback=${html`<span class="diy-ov__tagcss"><small>NO.</small><b>${ROMAN[tier]}</b></span>`} />
        </button>
        <div class="diy-ov__slots" role="list">
          ${tierSlotList(tier, D).map((s) => {
            const pick = picks?.[s.slotId] || null;
            const unit = pick ? backups?.units?.[pick.charId] : null;
            const label = t('{slot}：选择干员', { slot: t('{tier}阶 自选', { tier }) });
            if (!unit) {
              return html`<div key=${s.slotId} role="listitem" class="diy-ov__cell"><button type="button" class=${cx('diy-ov__add', pick && 'is-bad')} data-slot=${s.slotId}
                  data-testid="diy-ov-slot" aria-label=${label} title=${pick ? t('这项自选在当前版本不可用，开局时会被移除') : label} onClick=${() => onOpen(tier)}>
                <${Img} src=${localAsset('ui/outer', 'pop_diy_item_add')} class="diy-ov__addart" fallback=${html`<span class="diy-ov__addcss">
                  <span class="diy-dc__box"><i class="diy-dc__x"></i></span><span class="diy-ov__plus"><${Icon} name="plus" /></span></span>`} />
                ${pick ? html`<span class="diy-dc__bad"><${Icon} name="warn" /></span>` : null}
              </button></div>`;
            }
            const opt = { charId: pick.charId, unit, bonds: backups?.diy?.operators?.[pick.charId]?.bonds ?? [], proto: !!backups?.diy?.prototypes?.[tier]?.includes(pick.charId), slotId: s.slotId };
            return html`<${DiyCard} key=${s.slotId} m=${m} tier=${tier} opt=${opt} ch=${rowChoices(pick.charId, s.slotId, D)} pick=${pick} chosen=${true}
              bad=${!legal?.[s.slotId]} ops=${ops} onTouch=${() => onOpen(tier)} testId="diy-ov-slot" />`;
          })}
        </div>
      </section>`)}
    </div>
  </main>`;
}

/** The tab (sizes the cards from the rows' height). @param {Parameters<typeof DiyOverviewView>[0]} props */
export function DiyOverview(props) {
  const rowsRef = useRef(null);
  useCardSize(rowsRef);
  return DiyOverviewView({ ...props, rowsRef });
}

// ---- the tier picker --------------------------------------------------------------------------------------------------

/**
 * The official 自选编队 picker of one tier, over the whole overlay. The state (the draft, the touched card, the 职业 filter
 * and its popover, the panel's tab and 初始 / 精锐) lives here; DiyDeckPickerView draws it. Esc closes the popover, else the
 * picker (its draft dropped) — the overlay's own Esc skips while it is open (screens/loadout.js), a dialog over it takes
 * Esc first. A layout effect, as the classic picker's: the listener comes with the picker's own commit.
 * `touch`: the operator the panel opens on (the 物资调配处's 「自选调整」), else NO INFO.
 * @param {{ m: any, tier: number, picks: Record<string, any>, kitted: string[]|null, ops?: Record<string, any>,
 *   onOps?: Function|null, onSet: (slotId: string, pick: any) => void, onClose: () => void, touch?: string|null }} props
 */
export function DiyDeckPicker(props) {
  const [draft, setDraft] = useState(() => cleanPicks(props.picks));
  const [touched, setTouched] = useState(props.touch ?? null);
  const [prof, setProf] = useState(null);
  const [menu, setMenu] = useState(false);
  const [tab, setTab] = useState('skill');
  const [level, setLevel] = useState('elite');
  const kept = useRef(new Map());
  const deckRef = useRef(null);
  const bodyRef = useRef(null);
  const dragScroll = useDragScroll();
  useCardSize(deckRef);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [touched, tab]);
  // opened on a pick (the 物资调配处's 「自选调整」): its card comes into view
  useLayoutEffect(() => {
    const id = props.touch;
    const el = id ? [...(deckRef.current?.querySelectorAll('.diy-dc[data-char]') || [])].find((x) => x.dataset.char === id) : null;
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, []);
  // 返回 and Esc with unconfirmed changes ask first (保存 / 不保存) — they used to drop the picks silently, which read as
  // 「选择的干员没法保存」 (the owner, 2026-11-30); with nothing changed they leave at once. 确认 saves without asking.
  const live = useRef({});
  live.current = { draft, picks: props.picks, tier: props.tier, onSet: props.onSet, onClose: props.onClose };
  const asking = useRef(false);
  const back = async () => {
    if (asking.current) return;
    const { draft: now, picks, tier, onSet, onClose } = live.current;
    const changes = tierChanges(picks, now, tier, diyData());
    if (!changes.length) { onClose(); return; }
    asking.current = true;
    let save;
    try {
      save = await confirmDialog({ title: t('保存修改？'), text: t('这一阶的自选干员有未确认的修改。'), okText: t('保存'), cancelText: t('不保存') });
    } finally { asking.current = false; }
    if (save) for (const [slotId, pick] of changes) onSet(slotId, pick);
    onClose();
  };
  const ui = useRef({});
  ui.current = { menu, setMenu, onBack: back };
  useLayoutEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (ui.current.menu) ui.current.setMenu(false);
      else ui.current.onBack();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // the 职业 popover closes on a press outside it
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e) => { if (!e.target?.closest?.('.diy-dk__pop, .diy-dk__prof')) setMenu(false); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [menu]);
  return DiyDeckPickerView({ ...props, draft, touched, prof, menu, tab, level, deckRef, bodyRef, dragScroll, kept: kept.current,
    onDraft: setDraft, onTouch: setTouched, onProf: setProf, onMenu: setMenu, onTab: setTab, onLevel: setLevel, onBack: back });
}

/**
 * The picker's view (no hooks: the tests draw it). `draft` the picks being made (both tiers; only this tier's slots change),
 * `touched` the operator whose details the panel shows (null: NO INFO), `prof` the 职业 filter, `menu` its popover open,
 * `kept` charId → the pick an unticked operator had (ticking it again restores its skill and module), `notify` the toast.
 */
export function DiyDeckPickerView({ m, tier, picks, kitted, ops = {}, onOps = null, onSet, onClose, onBack = null, draft, touched = null, prof = null, menu = false,
  tab = 'skill', level = 'elite', deckRef = null, bodyRef = null, dragScroll = {}, kept = new Map(),
  onDraft, onTouch, onProf = () => {}, onMenu = () => {}, onTab = () => {}, onLevel = () => {}, notify = toast }) {
  const leave = onBack || onClose;
  const D = diyData();
  const slots = tierSlotList(tier, D);
  const first = slots[0]?.slotId || null;
  const deck = tierDeck(tier, picks, draft, D, kitted);
  const list = deck.filter((o) => !prof || o.unit?.profession === prof);
  const slotNo = new Map(slots.map((s, i) => [s.slotId, i + 1]));
  const tierOfSlot = new Map([5, 6].flatMap((tr) => tierSlotList(tr, D).map((s) => [s.slotId, tr])));
  const nChosen = slots.filter((s) => draft[s.slotId]).length;
  const changes = tierChanges(picks, draft, tier, D);
  // a tap anywhere on a card ticks or unticks it, as its box does, and the panel shows it (the owner, 2026-12-03: 「点的不是
  // 干员等级的数字标……没法选择上」, 「取消选择也是的，要点角标才能取消」 — until then the card only showed its details); a card
  // another tier holds, or one this version cannot use, only shows them
  const toggle = (charId) => {
    onTouch(charId);
    const o = deck.find((x) => x.charId === charId);
    if (!o) return;
    if (o.slotId) { kept.set(charId, draft[o.slotId]); onDraft(setPick(draft, o.slotId, null)); return; }
    if (o.taken || !o.listed) return;
    const slotId = nextFreeSlot(draft, tier, D);
    if (!slotId) { notify(t('{tier}阶已选满 {n} 名干员，请先取消一名', { tier, n: slots.length }), 'warn'); return; }
    onDraft(setPick(draft, slotId, kept.get(charId) || defaultPick(charId, slotId, D)));
  };
  // the touched operator: its slot's pick when chosen, else a preview (its last pick here, or its default) at the tier's
  // first slot — every slot of a tier gives the same forms
  const cur = touched ? deck.find((o) => o.charId === touched) || null : null;
  const curSlot = cur?.slotId || first;
  const curPick = !cur ? null : cur.slotId ? draft[cur.slotId] : kept.get(cur.charId) || (first ? defaultPick(cur.charId, first, D) : null);
  const ch = cur && curSlot ? rowChoices(cur.charId, curSlot, D) : null;
  const potential = cur && !cur.proto ? opsOf(ops, cur.charId).potential : null;
  const base = curPick && curSlot ? slotRecord(curSlot, curPick, D, { potential }) : null;
  const golden = curPick && curSlot ? slotRecord(curSlot, curPick, D, { elite: true, potential }) : null;
  const kit = cardKit(ch, curPick);
  const editable = !!cur?.slotId && !!ch && !ch.proto;
  // an owned operator not ticked yet: choosing its skill or module ticks it with that choice (the owner, 2026-11-30: the
  // skills of an unticked card were locked behind a note — 「干员技能没法选择」)
  const tickable = !!cur && !cur.slotId && !!ch && !ch.proto && cur.listed && !cur.taken;
  const { skillOptions, moduleOptions } = pickOptionsOf(ch, base, golden, kit);
  const elite = level === 'elite' && !!golden;
  const entries = base ? { [base.baseId || base.chessId]: { skill: kit.skill, module: kit.module || 'none' } } : {};
  const pv = base ? statsPreview(base, golden, entries, elite ? 'elite' : 'normal', (id) => (id === golden?.chessId ? golden : base), ch?.proto ? null : ops) : null;
  const edit = (patch) => {
    if (editable) { onDraft(setPick(draft, cur.slotId, { ...draft[cur.slotId], ...patch })); return; }
    if (!tickable) return;
    const slotId = nextFreeSlot(draft, tier, D);
    if (!slotId) { notify(t('{tier}阶已选满 {n} 名干员，请先取消一名', { tier, n: slots.length }), 'warn'); return; }
    onDraft(setPick(draft, slotId, { ...(kept.get(cur.charId) || defaultPick(cur.charId, slotId, D)), ...patch }));
  };
  const lockNote = !cur || !ch ? null : ch.proto ? t('原型干员的技能与补位时一致，不可更改') : !cur.slotId && !tickable ? t('勾选干员后可调整技能与模组') : null;
  const confirm = () => { for (const [slotId, pick] of changes) onSet(slotId, pick); onClose(); };
  const closeTitle = t('返回 (Esc)');
  return html`<section class=${cx('diy-dk', `lo-op--t${tier}`)} role="dialog" aria-modal="true" aria-label=${t('{tier}阶 自选', { tier })}
      data-testid="diy-deck-picker" data-tier=${tier}>
    <div class="diy-dk__side">
      ${cur && base ? DeckPanelView({ m, chess: base, golden, pv, level: elite ? 'elite' : 'normal', onLevel, tab, onTab, bodyRef, onClose: leave,
        closeLabel: t('返回'), closeTitle, closeTestId: 'diy-deck-back', class: 'diy-dpanel',
        skillOptions, skill: kit.skill, onSkill: (i) => edit({ skillIndex: i }),
        moduleOptions, module: kit.module ?? MODULE_NONE, onModule: (id) => edit({ uniEquipId: id === MODULE_NONE ? null : id }),
        potential, locked: !(editable || tickable), voice: cur.charId, skinChar: cur.charId,
        cultivation: ch?.proto ? html`<p class="lo-locknote"><${Icon} name="info" />${t('原型干员没有潜能与练度')}</p>`
          : onOps ? html`<${CultivationSection} charId=${cur.charId} ops=${ops} onSet=${onOps} />` : null,
        notes: lockNote && tab !== 'garrison' ? html`<p class="lo-locknote" data-testid="diy-deck-locknote"><${Icon} name="info" />${lockNote}</p>` : null })
        : html`<${DeckPanelEmpty} onClose=${leave} closeTitle=${closeTitle} closeTestId="diy-deck-back" />`}
    </div>
    <div class="diy-dk__main">
      <header class="diy-dk__banner">
        <div class="diy-dk__title">
          <span class="diy-dk__name"><b>${t('自选编队')}</b><${TierChip} tier=${tier} size="sm" class="diy-dk__tier" /></span>
          <span class="diy-dk__sub">${t('可选择{n}名干员加入作战编队', { n: slots.length })}</span>
        </div>
        <div class="diy-dk__count">
          <span class="diy-dk__countk">${t('已选择')}</span>
          <b class="diy-dk__countv num" data-testid="diy-deck-count">${nChosen}/${slots.length}</b>
        </div>
        <${Img} src=${localAsset('ui/outer', 'diy_icon')} class="diy-dk__icon" fallback=${null} />
        <div class="diy-dk__profwrap">
          <button type="button" class=${cx('diy-dk__prof', (menu || prof) && 'is-on')} aria-expanded=${menu ? 'true' : 'false'} data-testid="diy-deck-prof"
              title=${prof ? t(PROF_NAME[prof] || '') : t('职业')} onClick=${() => onMenu(!menu)}>
            <span>${prof ? t(PROF_NAME[prof] || '') : t('职业')}</span><i class="diy-dk__lines" aria-hidden="true"></i></button>
          ${menu ? html`<div class="lo-pop diy-dk__pop"><${ProfFilter} m=${m} prof=${prof} onProf=${onProf} /></div>` : null}
        </div>
      </header>
      <div class="lo-deck diy-dk__deck" ref=${deckRef} onWheel=${deckWheel} ...${dragScroll} role="list" aria-label=${t('可选干员')} data-testid="diy-deck">
        ${kitted == null ? html`<p class="lo-empty t-dim">${t('连接服务器后才能选择自选干员')}</p>`
          : !list.length ? html`<p class="lo-empty t-dim">${t('没有符合条件的干员')}</p>`
          : html`<div class="lo-tgrid">${list.map((o) => html`<${DiyCard} key=${o.charId} m=${m} tier=${tier} opt=${o}
              ch=${rowChoices(o.charId, o.slotId || first, D)} pick=${o.slotId ? draft[o.slotId] : kept.get(o.charId) || null}
              chosen=${!!o.slotId} no=${o.slotId ? slotNo.get(o.slotId) : null} touched=${o.charId === touched}
              takenTier=${o.taken ? tierOfSlot.get(o.taken) ?? null : null} bad=${!o.listed} ops=${ops} onTouch=${toggle} onToggle=${toggle} />`)}</div>`}
      </div>
      <footer class="diy-dk__foot">
        <button type="button" class="diy-dk__clear" data-testid="diy-deck-clear" disabled=${!nChosen} onClick=${() => onDraft(clearTier(draft, tier, D))}>
          <span class="diy-dk__clearbox"><i class="diy-dc__x" aria-hidden="true"></i></span><span>${t('清空选择')}</span></button>
        <${DeckConfirm} onConfirm=${confirm} testId="diy-deck-confirm" />
      </footer>
    </div>
  </section>`;
}

// ---- the 物资调配处: a saved pick as its own card, a tier's open slots, the pick's panel ------------------------------------

/** The choices a pick's panel and card offer: a prototype's locked skill / module only; else every skill, 不装备 + the DIY modules. */
function pickOptionsOf(ch, base, golden, kit) {
  if (!ch || !base) return { skillOptions: [], moduleOptions: [] };
  // the 默认 badge is suppressed: on a slot record `isDefault` marks the CURRENT pick (the classic picker's rule)
  const skillOptions = (ch.proto ? ch.skills.filter((s) => s.index === kit.skill) : chessOptions(base, golden).skillOptions).map((s) => ({ ...s, isDefault: false }));
  const moduleOptions = ch.proto ? [{ id: kit.module ?? MODULE_NONE, rec: ch.modules.find((x) => x.uniEquipId === kit.module)?.rec ?? null }]
    : [{ id: MODULE_NONE, rec: null }, ...ch.modules.map((x) => ({ id: x.uniEquipId, rec: x.rec }))];
  return { skillOptions, moduleOptions };
}

/**
 * The saved picks as the 物资调配处's cards, in slot order: each with its slot and tier, the composed normal / elite records
 * (ui/diyModel.js slotRecord: what screens/loadout.js DeckCard draws), its bonds (the operator's, as the card shows them),
 * the options (pickOptionsOf) and the skill / module it fights with (cardKit). `picks` is the legal roster (what the server
 * keeps: sanitizeDiyPicks), so a pick the data or the kit list no longer allows is left to the 自选编队 tab's warning.
 * @param {Record<string, any>} picks @param {any} D `{ chess, backups }`
 */
export function diyDeckPicks(picks, D) {
  const out = [];
  for (const tier of [5, 6]) {
    for (const s of tierSlotList(tier, D)) {
      const pick = picks?.[s.slotId];
      if (!pick) continue;
      const ch = rowChoices(pick.charId, s.slotId, D);
      const chess = slotRecord(s.slotId, pick, D);
      const golden = slotRecord(s.slotId, pick, D, { elite: true });
      if (!ch || !chess) continue;
      const kit = cardKit(ch, pick);
      out.push({ slotId: s.slotId, tier, pick, charId: pick.charId, chess, golden, bonds: chess.bonds || [], proto: !!ch.proto,
        opt: pickOptionsOf(ch, chess, golden, kit), choice: kit });
    }
  }
  return out;
}

/**
 * A tier's open 自选 slots in the 物资调配处 deck: ONE official + card (pop_diy_item_add: the ✕ box, NO INFO, the 自选 mark)
 * with how many slots are open; it opens the tier's picker (`onOpen(tier)`).
 * @param {{ tier: number, open: number, onOpen: (tier: number) => void }} props
 */
export function DiyAddCard({ tier, open, onOpen }) {
  const label = t('{tier}阶 还有 {n} 个自选名额', { tier, n: open });
  return html`<button type="button" class=${cx('lo-op', 'lo-op--diyadd', `lo-op--t${tier}`)} data-diy-tier=${tier} data-testid="loadout-diy-add"
      onClick=${() => onOpen(tier)} aria-label=${label} title=${label}>
    <${Img} src=${localAsset('ui/outer', 'pop_diy_item_add')} class="lo-diyadd__art" fallback=${html`<span class="diy-ov__addcss">
      <span class="diy-dc__box"><i class="diy-dc__x"></i></span><span class="diy-ov__plus"><${Icon} name="plus" /></span></span>`} />
    <span class="lo-diyadd__n"><${Icon} name="user" /><b class="num">${open}</b></span>
  </button>`;
}

/**
 * The white panel of a saved pick, opened from its card in the 物资调配处 (the recording 1:13–1:25): the operator's details
 * as for any card, its skill and module written at once (`onSet`, the tab's setter: ui/diyModel.js setPick → room.diy;
 * a prototype's stay locked), its 潜能 / 练度, and at the foot the official 「自选调整」 (detail_diy_bg behind the
 * detail_diy_button plate) — `onAdjust(slotId)` opens the tier's picker on this pick.
 * @param {{ m: any, slotId: string, pick: any, ops?: Record<string, any>, onOps?: Function|null,
 *   onSet: (slotId: string, pick: any) => void, onAdjust: (slotId: string) => void, onClose: () => void,
 *   level?: 'normal'|'elite', onLevel: (level: 'normal'|'elite') => void }} props
 */
export function DiyPickDetail({ m, slotId, pick, ops = {}, onOps = null, onSet, onAdjust, onClose, level = 'elite', onLevel }) {
  const [tab, setTab] = useState('skill');
  const bodyRef = useRef(null);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [slotId, tab]);
  const D = diyData();
  const ch = pick ? rowChoices(pick.charId, slotId, D) : null;
  const proto = !!ch?.proto;
  const potential = pick && !proto ? opsOf(ops, pick.charId).potential : null;
  const base = pick ? slotRecord(slotId, pick, D, { potential }) : null;
  const golden = pick ? slotRecord(slotId, pick, D, { elite: true, potential }) : null;
  if (!ch || !base) return null;
  const kit = cardKit(ch, pick);
  const { skillOptions, moduleOptions } = pickOptionsOf(ch, base, golden, kit);
  const elite = level === 'elite' && !!golden;
  const entries = { [base.baseId || base.chessId]: { skill: kit.skill, module: kit.module || 'none' } };
  const pv = statsPreview(base, golden, entries, elite ? 'elite' : 'normal', (id) => (id === golden?.chessId ? golden : base), proto ? null : ops);
  const edit = (patch) => { if (!proto) onSet(slotId, { ...pick, ...patch }); };
  return DeckPanelView({ m, chess: base, golden, pv, level: elite ? 'elite' : 'normal', onLevel, tab, onTab: setTab, bodyRef, onClose, class: 'lo-ddetail--diy',
    skillOptions, skill: kit.skill, onSkill: (i) => edit({ skillIndex: i }),
    moduleOptions, module: kit.module ?? MODULE_NONE, onModule: (id) => edit({ uniEquipId: id === MODULE_NONE ? null : id }),
    potential, locked: proto, voice: pick.charId, skinChar: pick.charId,
    cultivation: proto ? html`<p class="lo-locknote"><${Icon} name="info" />${t('原型干员没有潜能与练度')}</p>`
      : onOps ? html`<${CultivationSection} charId=${pick.charId} ops=${ops} onSet=${onOps} />` : null,
    notes: proto && tab !== 'garrison' ? html`<p class="lo-locknote"><${Icon} name="info" />${t('原型干员的技能与补位时一致，不可更改')}</p>` : null,
    foot: html`<div class="lo-ddfoot">
      <${Img} src=${localAsset('ui/outer', 'detail_diy_bg')} class="lo-ddfoot__bg" fallback=${html`<i class="lo-ddfoot__bg lo-ddfoot__bg--css"></i>`} />
      <button type="button" class="lo-diyadj" data-testid="loadout-diy-adjust" onClick=${() => onAdjust(slotId)}>
        <${Img} src=${localAsset('ui/outer', 'detail_diy_button')} class="lo-diyadj__plate" fallback=${html`<i class="lo-diyadj__plate lo-diyadj__plate--css"></i>`} />
        <span class="lo-diyadj__l">${t('自选调整')}</span>
      </button>
    </div>` });
}
