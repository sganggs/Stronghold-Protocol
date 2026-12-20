// Bottom shop bar (research 06 §11.2 / D3): LEVEL card (upgrade price hex, 升级), 3–5 operator cards
// (tier chip, price hex with discount/markup colours, portrait, bonds — a bond the mode never activates struck through,
// 本局禁用 — class, frozen overlay, sold state,
// merge progress), the item card, the funds card with ✕ 收起; above it 剩余可放置角色, 冻结/解冻 and 刷新.
// Buying and upgrading take two taps (research 09 §5 / §6.5, official `EventOnFirstClick` → `EventOnConfirm` /
// `EventOnUpgrade`): the first tap selects a card — it lifts and enlarges, its detail opens and it shows 确认购买
// (无法购买 + the reason when it cannot be bought) — and a second tap on the same card buys it; the LEVEL card's first
// tap arms 确认升级 and the second upgrades (已满级 at level 6). A tap anywhere else, a shop change or the end of the
// editable phase disarms. A tap anywhere on a card is the card's tap — its 确认购买 strip included (it takes no
// pointer): there is no ⓘ corner (the official cards have none; user playtest #6 item 10 — on phones its invisible
// 44 px touch area covered the card's bottom-right quarter, half the strip, and a second tap there only re-opened the
// detail); a card that cannot be bought right now (the bar is not editable: ready, round start) opens its detail. The
// D / R / F keys stay one-press shortcuts — a 刷新 whose request is still on the wire dims the button and swallows
// further taps and the R key until the reply lands (GitHub #501; the single-flight lives in ui/gameActions.js
// onRefreshBusy, ui/shopBar.js only draws it). There is no drag-to-sell zone: selling is the 出售 +N button of a tapped
// unit's underframe (ui/underframe.js). After a promotion the shop's cards — operators and the equipment slot alike
// (GitHub #617) — are replaced by the 晋升奖励 cards (3 free operators, pick 1 — also two taps) until picked or put off
// (稍后 → the normal shop again + rewardOverlay.js pill);
// a special refresh (凯瑟琳 定向投放's 3 items, 娜仁图亚, 寻呼模块, 信标, 松果) takes the same place under its own name, an
// item slot drawn as an item card (player report #6 after 0.1.0).
// Every operator card shows the skill it will fight with — the player's 干员调配 loadout (m.private.loadout, DESIGN
// §16): the skill icon above the name, mint-framed with 已调配 in its title when it is not the default skill (and the
// module type of an elite card, with its official type icon when the local-client art has it). A chess the player does
// not own (0.2.0 补位, m.private.standIns) shows its stand-in — portrait, name, class and its backup skill, the one that
// fights — with the chess's bonds, tier and price and a small ice 「替补」 mark (the owner's recall of the official mode,
// 2026-10-06; the replaced operator's name is in the mark's title and on the detail card the first tap opens). A 自选
// piece (0.2.0, m.private.diy — a DIY slot the player filled, only ever in its own shop) shows the operator — name,
// portrait, class, the bonds of its factions, the pick's skill and module — with a mint 「自选」 badge.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon, HexBadge, TierChip, Tooltip, MicroLabel, Fragment } from './components.js';
import { OperatorImage, Img, BondGlyph, CoinGlyph, GIcon, RichText } from './gameComponents.js';
import { priceTone, mergeProgress, mergeHint, shopBlockReason, chessLoadout, offerHeader, briefingBondTip, ownStandIn, standInLoadout, standInLabel, standInTip, standInForText, ownDiyRecord, diyGetter } from './gameLogic.js';
import { itemIconUrl, profIconUrl, profMarkUrl, uiUrl, skillIconUrl, skillRecordIconUrl, moduleTypeIconUrl } from './assetUrls.js';
import { data, localAsset } from '../data.js';
import { hotkeyLabelOf, useSettings } from './settings.js';
import { settingsStore } from './settingsStore.js';
import { themePack } from '../uiTheme.js';
import { mountThemeCharacter } from './themeCharacter.js';
import { themeCharacterKey } from '../../../shared/uiTheme.js';
import { regLook, regulationCharacter, regChromeUrls, regChromeStyle, regChromeTheme, regUpgradeModel, regShopCardFaceModel, regShopEmptyCardModel, regShopBackdropModel, regTierViImageStyle, prefabCssRotation } from './regHud.js';
import { usePrefabPack } from './prefab/view.js';
import { t } from '../../../shared/i18n.js';
import { itemText } from './showTags.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');

function PriceHex({ slot, free, poor = false }) {
  const tone = priceTone(slot);
  const price = Number(slot?.price) || 0;
  if (free || price === 0) return html`<span class="scard__free">FREE</span>`;
  // like the original (img_bg_price_not_enough) the price turns grey while the funds don't cover it
  return html`<${HexBadge} value=${price} tone=${poor ? 'dark' : tone} size="md" class=${cx('scard__price', poor && 'is-poor')}
    title=${poor ? t('资金不足') : tone === 'discount' ? t('折扣价（原价 {basePrice}）', { basePrice: slot.basePrice }) : tone === 'premium' ? t('加价（原价 {basePrice}）', { basePrice: slot.basePrice }) : t('价格')} />`;
}

/**
 * Regulation cost: the official cost — a dark hexagon with a gold rim and gold digits (the 规程 recordings), as 升级 and
 * 刷新 show it — at the card prefab's root_cost (css game-reghud.css: the top centre, right of centre in 乌萨斯齐心团 and
 * 可露希尔). Grey while the funds do not cover it, mint for a discount, red for a markup.
 */
function regCost(slot, free, poor, style = null) {
  const tone = priceTone(slot);
  const price = Number(slot?.price) || 0;
  if (free || price === 0) return html`<span class="scard__cost scard__cost--free" style=${style}>FREE</span>`;
  const title = poor ? t('资金不足')
    : tone === 'discount' ? t('折扣价（原价 {basePrice}）', { basePrice: slot.basePrice })
      : tone === 'premium' ? t('加价（原价 {basePrice}）', { basePrice: slot.basePrice })
        : t('价格');
  return html`<${HexBadge} value=${price} tone=${poor ? 'dark' : tone} size="sm" title=${title}
    class=${cx('scard__cost', poor && 'is-poor', tone === 'discount' && 'is-discount', tone === 'premium' && 'is-premium')} style=${style} />`;
}

function regCardTierView(face, facePack, still, { unitRemX = 0.01, unitRemY = 0.01 } = {}) {
  if (!face?.tierBox || !face?.tierBadge) return null;
  const overlay = face.vi ? html`<i class="tier__prefab-vi" aria-hidden="true" style=${{
    ...face.vi.style,
    ...regTierViImageStyle(face, facePack, { unitRemX, unitRemY, still }),
    transform: `rotate(${prefabCssRotation(face.vi.node.rot)}deg)`,
    transformOrigin: `${(face.vi.box.pivot?.[0] ?? 0.5) * 100}% ${(1 - (face.vi.box.pivot?.[1] ?? 0.5)) * 100}%`,
  }} />` : null;
  return {
    boxStyle: face.tierBox.style,
    badgeStyle: {
      ...face.tierBadge.style,
      position: 'absolute',
      '--tier-h': `${face.tierBadge.height / 100}rem`,
    },
    chipClass: face.vi ? 'tier--prefab-vi' : '',
    overlay,
  };
}

function regBondLine(bonds, offBonds, style = null, maskGlyph = false) {
  return html`<span class="scard__bonds" style=${style}>
    ${bonds.slice(0, 3).map((b) => {
      const bondName = data.lookup('bonds', b)?.name || b;
      const off = !!(offBonds && offBonds.has(b));
      return html`<span key=${b} class=${cx('scard__bond', off && 'is-off')} title=${off ? briefingBondTip(bondName, 'off') : undefined}><${BondGlyph} bondId=${b} mask=${maskGlyph} /><span>${bondName}</span></span>`;
    })}
  </span>`;
}

/** Data lookups (merge progress / target, the loadout; shopBlockReason ignores them — a full hand refuses every purchase). */
const LOOKUPS = { getChess: (id) => data.lookup('chess', id), getItem: (id) => data.lookup('items', id) };

/** Existing cards own their kind; layout describes only empty positions. Keep the original buy indices. */
export function splitShopSlots(slots, layout = null) {
  const chess = [], item = [];
  slots.forEach((s, i) => {
    const kind = s?.kind === 'item' || s?.kind === 'chess' ? s.kind
      : layout && i >= layout.chess && i < layout.chess + layout.item ? 'item' : 'chess';
    (kind === 'item' ? item : chess).push({ s, i });
  });
  return { chess, item };
}

/**
 * Where a merge-completing buy sends the elite (DESIGN §20.11), null when the card completes no merge: the 可晋升 tag's
 * title, and a line of the detail card the first tap opens — a touch screen never shows a title (QA 6b).
 */
// mergeHint lives in ui/gameLogic/shop.js (gameLogic.js re-exports it); this alias keeps the old import path.
export { mergeHint };

/**
 * Whether a shop card shows its frost: its own slot's `frozen` (m.private shop.slots[i].frozen) — the 冻结 toggle copies onto
 * every unsold slot, 梓兰's 猎头顾问 freezes ONE copied card with every active refresh while the toggle stays off
 * (GitHub #354: the bar drew only the toggle, so the frozen card showed no frost), and 风丸's 纸片替身 puts an unfrozen card
 * into a frozen shop (GitHub #1107: the toggle drew frost on a card the round start then cleared) — or, only for a frame
 * without per-slot flags, the toggle. The 冻结 button and the bar's frame keep following the toggle alone.
 */
export const slotFrozen = (slot, toggle = false) => (typeof slot?.frozen === 'boolean' ? slot.frozen : !!slot && !!toggle);

/** The armed (first-tapped) card's confirm strip: 确认购买, or 无法购买 + why. A free reward pick reads the same
 * 确认购买: the official client's first tap says so for every shop card (docs/research/09-ux-official.md "Buy"),
 * so neither the DOM bar nor the canvas branches on `free` for the text. */
function ArmedTag({ reason }) {
  if (reason) return html`<span class="scard__confirm is-no" role="status"><b>${t('无法购买')}</b><small>${reason}</small></span>`;
  return html`<span class="scard__confirm" role="status"><b>${t('确认购买')}</b><small>${t('再次点击')}</small></span>`;
}

/**
 * Operator card (shop and merge reward). `armed`: first tap done (second tap = `onBuy(idx)`).
 * @param {{ slot:any, idx:number, priv:any, frozen?:boolean, reason?:string|null, free?:boolean, armed?:boolean,
 *   onTap?:(idx:number)=>void, onBuy:Function, onDetail:Function }} props
 */
export function ChessCard({ slot, idx, priv, frozen = false, reason = null, free = false, armed = false, still = false, faceModel = null, facePack = null, onTap = null, onBuy, onDetail, offBonds = null, reg = false, backing = null }) {
  const c0 = data.lookup('chess', slot.id);
  // 0.2.0 自选编队: a DIY slot the player filled is its operator (shared/diy.js, the pick of m.private.diy)
  const diyData = { chess: data.get('chess'), backups: data.get('backups') };
  const dr = c0 ? ownDiyRecord(c0, priv, diyData) : null;
  // 0.2.0 补位: the player's not-owned chess shows its stand-in (art, name, class, its backup skill); the composed record
  // keeps the chess's identity — tier, bonds, price (a DIY slot is never droppable: one or the other)
  const si = c0 && !dr ? ownStandIn(c0, priv, data.get('backups')) : null;
  const c = dr || si || c0;
  const m = data.get('assets');
  // 设置 → 外观「卡面技能图标展示」 (shopSkillIcon, default off): the official cards carry no skill icon (the owner,
  // 2026-11-29); the badge shows the 干员调配 skill only for a player who asks for it
  // read, not subscribed: ChessCard is also called as a plain function; ShopBar's useSettings() re-renders it on a change
  const skillIcon = settingsStore.get().shopSkillIcon === true;
  const tier = c?.tier ?? 1;
  const prog = mergeProgress(priv, slot.id, (id) => data.lookup('chess', id));
  // The same resolver as the pips: the merge need (upgradeNum) lives on the chess record, so the tag would otherwise
  // fall back to three copies and miss an operator that merges at two (风丸, chess_char_2_11_a).
  const hint = mergeHint(priv, slot.id, (id) => data.lookup('chess', id));
  const willMerge = !!hint;
  // §37.201: an operator the player already holds (≥ 1 copy on the board, the bench or the temp row) — the official card's
  // repeated-operator effect (autochess_shop_card_item _repeatedFxNode), in 盟约 and 规程 alike (the owner, 2026-11-14)
  const repeat = prog.copies > 0 && reason !== t('已售出');
  const outline = repeat ? localAsset('ui/battle', 'frame_outline') : null;
  const repeatFx = repeat ? html`<span class="scard__repeatglow" aria-hidden="true"></span><span class=${cx('scard__repeat', outline && 'has-art')}
    aria-hidden="true" style=${outline ? `--repeat-art:url("${outline}")` : null}></span>` : null;
  const bonds = Array.isArray(c?.bonds) ? c.bonds : [];
  const face = reg ? faceModel : null;
  const tierView = regCardTierView(face, facePack, still);
  const disabled = !!reason;
  const lo = si ? standInLoadout(si, LOOKUPS.getChess, data.get('backups')) : c ? chessLoadout(c, priv?.loadout, dr ? diyGetter(LOOKUPS.getChess, priv, diyData) : LOOKUPS.getChess, { ops: priv?.ops ?? null, effects: data.get('effects') }) : null;
  const tap = () => { if (onTap) onTap(idx); else if (!disabled) onBuy(idx); else onDetail(slot.id, 'chess', hint); };
  const name = `${c?.name || t('干员')}${si ? t('（{note}）', { note: standInForText(c0.name) }) : ''}`;
  if (reg) {
    const button = html`<button type="button" class=${cx('scard', 'scard--reg', `scard--t${tier}`, frozen && 'is-frozen', disabled && 'is-disabled', willMerge && 'is-merge', armed && 'is-armed', si && 'is-standin', repeat && 'is-repeat')}
      style=${face?.backing?.style} data-shop-slot=${free ? undefined : idx} aria-keyshortcuts=${free ? undefined : hotkeyLabelOf('buy')}
      title=${free || reason ? undefined : t('购买鼠标指向的商品 · {key}', { key: hotkeyLabelOf('buy') })}
      onClick=${tap} onContextMenu=${(e) => { e.preventDefault(); onDetail(slot.id, 'chess', hint); }}
      aria-label=${`${t('{name}，价格 {price}', { name, price: slot.price })}${armed ? (disabled ? t('，无法购买') : t('，再次点击确认')) : ''}`} aria-pressed=${onTap ? String(!!armed) : undefined}>
      <span class="scard__tierbox" style=${tierView?.boxStyle}>
        <${TierChip} tier=${tier} size="md" class=${tierView?.chipClass} style=${tierView?.badgeStyle} overlay=${tierView?.overlay} />
      </span>
      ${face?.layers.map((layer, i) => html`<span key=${`${layer.node.name}:${i}`} class=${cx('scard__prefab-layer', `scard__prefab-layer--${layer.node.name}`)} style=${layer.style} aria-hidden="true"><i style=${layer.image}></i></span>`)}
      ${regCost(slot, free, reason === t('资金不足'), face?.cost?.style)}
      <${OperatorImage} m=${m} chess=${c} portrait ownerId=${priv?.playerId} class="scard__art" />
      ${prog.copies > 0 ? html`<span class="scard__pips" title=${t('已拥有 {copies}/{need}', { copies: prog.copies, need: prog.need })}>
        ${Array.from({ length: prog.need }, (_, i) => html`<i key=${i} class=${i < prog.copies ? 'on' : ''}></i>`)}
      </span>` : null}
      ${si ? html`<span class="scard__standin" data-standin=${si.charId} data-for=${c0.chessId} title=${standInTip(si, c0.name)}>${standInLabel(si)}</span>` : null}
      ${dr ? html`<span class="scard__diy" data-diy=${dr.charId} title=${t('自选编队：{name}（只在你的商店出现）', { name: dr.name })}>${t('自选')}</span>` : null}
      ${skillIcon && lo?.skill ? html`<${SkillBadge} chess=${c} lo=${lo} standIn=${!!si} />` : null}
      ${face ? html`<span class="scard__namebar" style=${face.namebar}>
        <span class="scard__plate">
          <${Img} src=${profMarkUrl(m, c?.profession)} class="scard__prof" fallback=${html`<span class="scard__prof is-pending" aria-hidden="true"></span>`}
            style=${face.profession.style} />
          <span class="scard__name" style=${{ ...face.name.style, color: face.name.color, fontSize: `${face.name.fontSize}rem` }}><span class="scard__nametxt">${c?.name || slot.id}</span></span>
        </span>
      </span>` : html`<span class="scard__namebar"><span class="scard__plate">
        <${Img} src=${profMarkUrl(m, c?.profession)} class="scard__prof" fallback=${html`<span class="scard__prof is-pending" aria-hidden="true"></span>`} />
        <span class="scard__name">${c?.name || slot.id}</span>
      </span></span>`}
      ${face?.bonds ? regBondLine(bonds, offBonds, face.bonds, true) : regBondLine(bonds, offBonds)}
      ${repeatFx}
      ${willMerge ? html`<span class="scard__mergetag" title=${hint}>${t('可晋升')}</span>` : null}
      ${frozen ? html`<span class="scard__ice" aria-hidden="true"><${Icon} name="snow" /></span>` : null}
      ${armed ? html`<${ArmedTag} reason=${reason} />` : null}
    </button>`;
    return reason && reason !== t('已售出') && !armed ? html`<${Tooltip} text=${reason} block=${true} class="scard-wrap">${button}<//>` : button;
  }
  const card = html`<button type="button" class=${cx('scard', `scard--t${tier}`, frozen && 'is-frozen', disabled && 'is-disabled', willMerge && 'is-merge', armed && 'is-armed', si && 'is-standin', repeat && 'is-repeat', backing && 'has-backing')}
      style=${backing?.style} data-shop-slot=${free ? undefined : idx} aria-keyshortcuts=${free ? undefined : hotkeyLabelOf('buy')}
      title=${free || reason ? undefined : t('购买鼠标指向的商品 · {key}', { key: hotkeyLabelOf('buy') })}
      onClick=${tap} onContextMenu=${(e) => { e.preventDefault(); onDetail(slot.id, 'chess', hint); }}
      aria-label=${`${t('{name}，价格 {price}', { name, price: slot.price })}${armed ? (disabled ? t('，无法购买') : t('，再次点击确认')) : ''}`} aria-pressed=${onTap ? String(!!armed) : undefined}>
    <span class="scard__bg" aria-hidden="true"></span>
    <span class="scard__water" aria-hidden="true">${bonds[0] ? html`<${BondGlyph} bondId=${bonds[0]} />` : null}</span>
    <${OperatorImage} m=${m} chess=${c} portrait ownerId=${priv?.playerId} class="scard__art" />
    <span class="scard__top">
      <${TierChip} tier=${tier} size="md" />
      <${PriceHex} slot=${slot} free=${free} poor=${reason === t('资金不足')} />
      ${prog.copies > 0 ? html`<span class="scard__pips" title=${t('已拥有 {copies}/{need}', { copies: prog.copies, need: prog.need })}>
        ${Array.from({ length: prog.need }, (_, i) => html`<i key=${i} class=${i < prog.copies ? 'on' : ''}></i>`)}
      </span>` : null}
    </span>
    ${si ? html`<span class="scard__standin" data-standin=${si.charId} data-for=${c0.chessId} title=${standInTip(si, c0.name)}>${standInLabel(si)}</span>` : null}
    ${dr ? html`<span class="scard__diy" data-diy=${dr.charId} title=${t('自选编队：{name}（只在你的商店出现）', { name: dr.name })}>${t('自选')}</span>` : null}
    <span class="scard__body">
      ${skillIcon && lo?.skill ? html`<${SkillBadge} chess=${c} lo=${lo} standIn=${!!si} />` : null}
      <span class="scard__name">${c?.name || slot.id}</span>
      <span class="scard__bonds">
        ${bonds.slice(0, 3).map((b) => {
          const name = data.lookup('bonds', b)?.name || b;
          const off = !!(offBonds && offBonds.has(b)); // a bond this mode never activates (gameLogic modeOffBonds)
          return html`<span key=${b} class=${cx('scard__bond', off && 'is-off')} title=${off ? briefingBondTip(name, 'off') : undefined}><${BondGlyph} bondId=${b} /><span>${name}</span></span>`;
        })}
      </span>
      <span class="scard__class">
        <${Img} src=${profIconUrl(m, c?.profession)} class="scard__prof" />
        <span>${c?.subProfessionName || ''}</span>
      </span>
    </span>
    ${repeatFx}
    ${willMerge ? html`<span class="scard__mergetag" title=${hint}>${t('可晋升')}</span>` : null}
    ${frozen ? html`<span class="scard__ice" aria-hidden="true"><${Icon} name="snow" /></span>` : null}
    ${armed ? html`<${ArmedTag} reason=${reason} />` : null}
  </button>`;
  return reason && reason !== t('已售出') && !armed ? html`<${Tooltip} text=${reason} block=${true} class="scard-wrap">${card}<//>` : card;
}

/** The loadout's skill (icon; name + 已调配 in the tooltip) and an elite's module type, on an operator card. */
function SkillBadge({ chess, lo, standIn = false }) {
  const m = data.get('assets');
  const custom = !lo.defaultSkill && !standIn;
  // a chosen skill without an icon in the manifest: its slot letter (S1–S3) instead of the blank skill sprite
  const src = custom ? skillRecordIconUrl(m, lo.skill, { empty: false }) : skillIconUrl(m, chess);
  const slot = Number.isInteger(lo.skill.index) ? `S${lo.skill.index + 1}` : null;
  const mod = lo.module && !lo.module.none ? lo.module : null;
  const tip = `${slot ? t('技能 {slot}：{name}', { slot, name: lo.skill.name || '' }) : t('技能：{name}', { name: lo.skill.name || '' })}${custom ? t('（已调配）') : ''}${mod ? t(' · 模组：{name}', { name: mod.name }) : lo.module?.none ? t(' · 未装备模组') : ''}`;
  return html`<span class=${cx('scard__skill', custom && 'is-custom')} title=${tip} aria-label=${tip} data-skill=${lo.skill.skillId || ''}>
    <${Img} src=${src} fallback=${slot ? html`<span class="scard__sglyph num">${slot}</span>` : html`<${GIcon} name="bolt" />`} />
    ${mod && mod.typeName ? html`<span class="scard__mod" data-type=${mod.typeName}><${Img} src=${moduleTypeIconUrl(data.get('local'), mod.typeName)} class="scard__modicon" />${mod.typeName}</span>` : null}
  </span>`;
}

/**
 * Item card (the bar's item slot): the same two taps as an operator card.
 * @param {{ slot:any, idx:number, frozen?:boolean, reason?:string|null, armed?:boolean, onTap?:(idx:number)=>void,
 *   onBuy:Function, onDetail:Function }} props
 */
export function ItemCard({ slot, idx, frozen = false, reason = null, free = false, armed = false, still = false, faceModel = null, facePack = null, onTap = null, onBuy, onDetail, reg = false, backing = null }) {
  const it = data.lookup('items', slot.id);
  const m = data.get('assets');
  const disabled = !!reason;
  const tap = () => { if (onTap) onTap(idx); else if (!disabled) onBuy(idx); else onDetail(slot.id, 'item'); };
  const tier = it?.tier ?? 1;
  if (reg) {
    const face = faceModel;
    const tierView = regCardTierView(face, facePack, still);
      const button = html`<button type="button" class=${cx('scard', 'scard--item', 'scard--reg', `scard--t${tier}`, frozen && 'is-frozen', disabled && 'is-disabled', armed && 'is-armed')}
      style=${face?.backing?.style} data-shop-slot=${free ? undefined : idx} aria-keyshortcuts=${free ? undefined : hotkeyLabelOf('buy')}
      title=${free || reason ? undefined : t('购买鼠标指向的商品 · {key}', { key: hotkeyLabelOf('buy') })}
      onClick=${tap} onContextMenu=${(e) => { e.preventDefault(); onDetail(slot.id, 'item'); }}
      aria-label=${`${t('{name}，价格 {price}', { name: it?.name || t('装备'), price: slot.price })}${armed ? (disabled ? t('，无法购买') : t('，再次点击确认')) : ''}`}
      aria-pressed=${onTap ? String(!!armed) : undefined}>
      <span class="scard__tierbox" style=${tierView?.boxStyle}><${TierChip} tier=${tier} size="md" class=${tierView?.chipClass} style=${tierView?.badgeStyle} overlay=${tierView?.overlay} /></span>
      ${face?.item?.watermark ? html`<span class="scard__prefab-layer scard__prefab-layer--deco_item" style=${face.item.watermark.style} aria-hidden="true"><i style=${face.item.watermark.image}></i></span>` : null}
      ${face?.layers.map((layer, i) => html`<span key=${`${layer.node.name}:${i}`} class=${cx('scard__prefab-layer', `scard__prefab-layer--${layer.node.name}`)} style=${layer.style} aria-hidden="true"><i style=${layer.image}></i></span>`)}
      ${regCost(slot, free, reason === t('资金不足'), face?.cost?.style)}
      <span class="scard__itemart" style=${face?.item?.icon}>
        <${Img} src=${itemIconUrl(m, it)} fallback=${html`<${GIcon} name="bolt" />`} />
      </span>
      ${face?.item ? html`<span class="scard__namebar" style=${face.item.namebar}>
        <span class="scard__name" style=${{ ...face.item.name, color: face.item.nameColor, fontSize: `${face.item.nameFontSize}rem` }}><span class="scard__nametxt">${it?.name || slot.id}</span></span>
      </span>` : html`<span class="scard__namebar"><span class="scard__name">${it?.name || slot.id}</span></span>`}
      ${frozen ? html`<span class="scard__ice" aria-hidden="true"><${Icon} name="snow" /></span>` : null}
      ${armed ? html`<${ArmedTag} reason=${reason} />` : null}
    </button>`;
    return reason && reason !== t('已售出') && !armed ? html`<${Tooltip} text=${reason} block=${true} class="scard-wrap">${button}<//>` : button;
  }
  const card = html`<button type="button" class=${cx('scard', 'scard--item', frozen && 'is-frozen', disabled && 'is-disabled', armed && 'is-armed', backing && 'has-backing')}
      style=${backing?.style} data-shop-slot=${free ? undefined : idx} aria-keyshortcuts=${free ? undefined : hotkeyLabelOf('buy')}
      title=${free || reason ? undefined : t('购买鼠标指向的商品 · {key}', { key: hotkeyLabelOf('buy') })}
      onClick=${tap} onContextMenu=${(e) => { e.preventDefault(); onDetail(slot.id, 'item'); }}
      aria-label=${`${t('{name}，价格 {price}', { name: it?.name || t('装备'), price: slot.price })}${armed ? (disabled ? t('，无法购买') : t('，再次点击确认')) : ''}`}
      aria-pressed=${onTap ? String(!!armed) : undefined}>
    <span class="scard__bg" aria-hidden="true"></span>
    <span class="scard__top">
      <${TierChip} tier=${it?.tier ?? 1} size="md" />
      <${PriceHex} slot=${slot} free=${free} poor=${reason === t('资金不足')} />
    </span>
    <span class="scard__itemart"><${Img} src=${itemIconUrl(m, it)} fallback=${html`<${GIcon} name="bolt" />`} /></span>
    <span class="scard__body">
      <span class="scard__name">${it?.name || slot.id}</span>
      <span class="scard__idesc"><${RichText} text=${itemText(it)} /></span>
    </span>
    ${frozen ? html`<span class="scard__ice" aria-hidden="true"><${Icon} name="snow" /></span>` : null}
    ${armed ? html`<${ArmedTag} reason=${reason} />` : null}
  </button>`;
  return reason && reason !== t('已售出') && !armed ? html`<${Tooltip} text=${reason} block=${true} class="scard-wrap">${card}<//>` : card;
}

/**
 * The official pack's empty card on a slot without a card (§37.236, ui/regHud.js regShopEmptyCardModel): the prefab's
 * state_empty image, positioned on the official card's box. A 规程 card is that box; a 盟约 card is narrower, so the box
 * keeps its proportions there, as wide as the card and centred (§37.238). `scard--vacant` marks the shop's slots without a
 * card (bought, or not filled yet; not the reward row's 已选择): a theme's `shop_card_empty` picture replaces both
 * (ui-theme.css).
 * @param {{ face: any, reg?: boolean }} props
 */
function EmptyArt({ face, reg = false }) {
  if (!face) return null;
  const art = html`<span class="scard__prefab-layer scard__prefab-layer--state_empty" style=${face.style} aria-hidden="true"><i style=${face.image}></i></span>`;
  return reg || !face.card ? art : html`<span class="scard__emptybox" style=${{ aspectRatio: `${face.card.w} / ${face.card.h}` }} aria-hidden="true">${art}</span>`;
}

/** A bought card's slot. With the official empty card (§37.236; on 盟约 cards too, §37.238) the slot shows it as the
 * official shop does; the card prefab has no other state for a slot without a card, so SOLD OUT / 已招募 stay only where no
 * official pack is installed (the lite package). */
export function SoldCard({ item = false, reg = false, face = null }) {
  const art = face;
  return html`<div class=${cx('scard', 'scard--sold', 'scard--vacant', reg && 'scard--reg', item && 'scard--item', art && 'has-empty-art')} aria-label=${t('已售出')}>
    <${EmptyArt} face=${art} reg=${reg} />
    <span class="scard__soldtxt"><${MicroLabel}>SOLD OUT</${MicroLabel}><span>${item ? t('已购买') : t('已招募')}</span></span>
  </div>`;
}

/**
 * A slot with no card in it: the one a 调度中心 upgrade has just opened (a `null` slot — server/match/player/economy.js
 * _openLevelSlots; GitHub #332 / PR #333: the official shop shows the new slot, empty, until the next refresh or round
 * start fills it). Never 已招募 / SOLD OUT: nothing was bought there.
 */
export function EmptyCard({ item = false, reg = false, face = null }) {
  // `scard--sold` too: the same inert frame (no hover lift, not a buyable card for every `:not(.scard--sold)` rule); `scard--empty` only restyles it
  const art = face;
  return html`<div class=${cx('scard', 'scard--sold', 'scard--empty', 'scard--vacant', reg && 'scard--reg', item && 'scard--item', art && 'has-empty-art')} role="img" aria-label=${t('空栏位：刷新或下回合开始时补满')}
    title=${t('空栏位：刷新或下回合开始时补满')}><${EmptyArt} face=${art} reg=${reg} /></div>`;
}

/**
 * The official shop background (§37.238, ui/regHud.js regShopBackdropModel): the face pack's full-width bottom shadow and
 * its corner decorations, a sibling before the shop in the HUD (the deploy fold's scale on the shop leaves it whole),
 * behind every HUD control, out to the screen's edges. A theme's `shop_shadow` picture replaces the shadow (ui-theme.css),
 * so the element stays when no official pack is installed.
 * @param {{ model: any }} props
 */
export function ShopBackdrop({ model }) {
  return html`<div class=${cx('shopbg', model?.theme && `shopbg--${model.theme}`)} aria-hidden="true">
    ${(model?.layers || []).map((layer) => html`<span key=${layer.name} class=${`shopbg__layer shopbg__layer--${layer.name}`} style=${layer.style}><i style=${layer.image}></i></span>`)}
  </div>`;
}

function levelTitle(reason, armed, price) {
  return reason || (armed ? t('再次点击确认升级（{price} 资金）', { price }) : t('升级调度中心（{price} 资金） · {key}', { price, key: hotkeyLabelOf('levelUp') }));
}

function LevelCard({ shop, reason, armed = false, onTap }) {
  const lv = shop?.level ?? 1;
  const lvMark = lv >= 1 && lv <= 6 ? `lvcard--${lv}` : '';
  const max = lv >= (shop?.maxLevel ?? 6);
  const price = shop?.upgradePrice ?? 0;
  // A theme's shop_level_N sprite carries 「LEVEL」 and the numeral; with it the frame below is only for screen readers
  return html`<button type="button" class=${cx('lvcard', lvMark, max && 'is-max', reason && 'is-disabled', armed && 'is-armed')} onClick=${() => onTap()}
      title=${levelTitle(reason, armed, price)} aria-disabled=${reason ? 'true' : 'false'}
      aria-pressed=${String(!!armed)}>
    ${!max ? html`<${HexBadge} value=${price} tone=${reason && reason !== t('调度中心已达最高等级') ? 'dark' : 'gold'} size="md" class="lvcard__price" />` : null}
    <span class="lvcard__plate" aria-hidden="true"></span>
    <span class="lvcard__frame">
      <span class="lvcard__micro">LEVEL</span>
      <b class="lvcard__num num">${lv}</b>
    </span>
    <span class="lvcard__label">${max ? t('已满级') : armed ? t('确认升级') : t('升级')}</span>
    <kbd class="lvcard__key">${hotkeyLabelOf('levelUp')}</kbd>
  </button>`;
}

/**
 * 规程 升级: the drawn pack's group_upgrade (ui/regHud.js regUpgradeModel) in its normal / disable / max state, the
 * double-check layers after the first tap; the price hex is the prefab's root_cost on the top edge. The parts sit in a
 * 1.12×1.9rem stage that a phone scales down with the cards.
 */
function RegLevelCard({ shop, reason, armed = false, onTap, themeId }) {
  const lv = shop?.level ?? 1;
  const max = lv >= (shop?.maxLevel ?? 6);
  const price = shop?.upgradePrice ?? 0;
  const model = regUpgradeModel(data.get('local')?.groups, themeId, { level: lv, state: max ? 'max' : reason ? 'disable' : 'normal', armed });
  const label = max ? t('已满级') : armed ? t('确认升级') : t('升级');
  return html`<button type="button" class=${cx('lvcard', 'lvcard--reg', 'lvcard--up', max && 'is-max', reason && 'is-disabled', armed && 'is-armed')} data-up=${model.theme} data-lv=${lv}
      style=${{ '--up-cost': model.cost }} onClick=${() => onTap()}
      title=${levelTitle(reason, armed, price)} aria-disabled=${reason ? 'true' : 'false'} aria-pressed=${String(!!armed)}>
    <span class="rup">
      ${model.parts.map((p, i) => (p.kind === 'tip' ? html`<span key=${`t${i}`} class="lvcard__label rup__tip" style=${p.style}>${label}</span>`
        : p.kind === 'num' && p.text != null ? html`<b key=${`n${i}`} class="rup__num" aria-hidden="true" style=${p.style}>${p.text}</b>`
          : p.kind === 'text' ? html`<span key=${`x${i}`} class="rup__txt" aria-hidden="true" style=${p.style}>${p.text}</span>`
            : html`<i key=${`l${i}`} class=${p.kind === 'num' ? 'rup__l rup__nimg' : 'rup__l'} aria-hidden="true" style=${p.style}></i>`))}
      ${!max ? html`<${HexBadge} value=${price} tone=${reason ? 'dark' : 'gold'} size="sm" class="lvcard__price" />` : null}
    </span>
    <span class="lvcard__frame rup__sr"><span class="lvcard__micro">LEVEL</span> <b class="lvcard__num num">${lv}</b></span>
  </button>`;
}

/** Key of an armed shop card: kind + slot index + the id it showed (a reroll / sale changes it ⇒ disarm). */
export const armKey = (kind, idx, slot) => `${kind}:${idx}:${slot?.id ?? ''}`;

/**
 * The slot an armed key names (`c` / `i` shop slots, `r` reward slots), or null (a level card, nothing armed, a stale key).
 * @param {string|null} key
 * @param {any[]} slots the shop's slots
 * @param {any[]|null} rewardSlots the shown reward offer's slots
 */
export function armedSlotOf(key, slots, rewardSlots = null) {
  const m = typeof key === 'string' ? /^([cir]):(\d+):(.*)$/.exec(key) : null;
  if (!m) return null;
  const list = m[1] === 'r' ? rewardSlots : slots;
  const s = Array.isArray(list) ? list[Number(m[2])] : null;
  return s && !s.sold && s.id === m[3] ? s : null;
}

/**
 * Two-tap state of the bar (first tap arms, second confirms). Disarms on a tap outside the shop / detail panel, on
 * Escape, when the armed card changes or disappears, and when the bar stops being editable.
 * @param {{ editable: boolean, keys: Set<string> }} o the keys that are currently valid
 */
export function useTwoTap({ editable, keys }) {
  const [armed, setArmed] = useState(null);
  const valid = armed == null || (editable && keys.has(armed));
  useEffect(() => { if (!valid) setArmed(null); }, [valid]);
  useEffect(() => {
    if (armed == null) return undefined;
    const onDown = (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.scard, .lvcard, .dpanel, .modal')) return;
      setArmed(null);
    };
    const onKey = (e) => { if (e.key === 'Escape') setArmed(null); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey); };
  }, [armed]);
  return [valid ? armed : null, setArmed];
}

/**
 * A free pick-one offer in place of the bar's operator cards (pick 1 — g.reward idx — or put it off: 稍后选择 → the
 * normal shop + a reminder pill): the promotion reward (research 00 §3: 3 free operators of tier min(level+1, 6)) and
 * the special refreshes of strategies, items and 特质 — e.g. 凯瑟琳 【定向投放】 "在调度中心刷新随机3件装备，可以选择并获得
 * 其中1件". Each slot is drawn by its kind: an item slot is an item card (icon, name, tier, description, FREE) — player
 * report #6 after 0.1.0, the items used to be drawn as nameless operator cards — and the header names the offer
 * (gameLogic.offerHeader: 晋升奖励 / the strategy's effect name …; "之后还有 N 项" while more offers wait behind it).
 * The offer keeps the shop row's slots (community report 「三合一等给的自选商店卡片会被抬高」): `fronts` empty slots, then
 * the cards in the last operator slots, as the canvas shop (ShopCanvas.shopRewardRow) and the official shop draw them,
 * and the header in the equipment slot's place, a card's size — the cards keep the shop cards' place and size.
 * @param {{ fronts?: number, frontFace?: any }} props  frontFace: the face pack's empty card (EmptyArt), as on the shop's
 *   own empty slots
 */
export function RewardCards({ offer, priv, editable, onPick, onDetail, onLater, armed, onTap, offBonds = null, reg = false, faceModels = null, facePack = null, still = false, backing = null,
  fronts = 0, frontFace = null }) {
  const head = offerHeader(offer);
  const lead = Math.max(0, fronts | 0);
  return html`<${Fragment}>
    ${lead ? html`<div class="shopbar__rwfronts" aria-hidden="true">${Array.from({ length: lead }, (_, i) => html`<${RewardFront} key=${`f${i}`} reg=${reg} face=${frontFace} />`)}</div>` : null}
    <div class=${cx('shopbar__reward', head.items && 'is-items')} role="group" aria-label=${head.title}>
      <div class="rwtag">
        <${Icon} name=${head.icon} class="rwtag__icon" />
        <b class="rwtag__title">${head.title}</b>
        <span class="rwtag__micro">${head.micro}</span>
        <span class="rwtag__sub">${head.sub}</span>
        ${head.more ? html`<span class="rwtag__sub rwtag__more">${head.more}</span>` : null}
        <button type="button" class="rwtag__later" onClick=${onLater} title=${t('稍后选择（回合结束后消失）')}><${Icon} name="minus" />${t('稍后')}</button>
      </div>
      <div class="shopbar__rwcards">
        ${offer.slots.map((s, i) => {
          if (!s || s.sold) return html`<div key=${`rw${i}`} class=${cx('scard', 'scard--sold', reg && 'scard--reg', s && s.kind === 'item' && 'scard--item')}><span class="scard__soldtxt"><span>${t('已选择')}</span></span></div>`;
          const kind = s.kind === 'item' ? 'item' : 'chess';
          const reason = shopBlockReason('reward', { config: data.get('config'), priv, editable, slot: s, ...LOOKUPS });
          const tier = Math.max(1, Math.min(6, Number((kind === 'item' ? LOOKUPS.getItem(s.id) : LOOKUPS.getChess(s.id))?.tier) || 1));
          const props = { slot: { ...s, price: 0 }, idx: i, free: true, reason, reg, faceModel: reg ? faceModels?.[kind]?.[tier - 1] : null, facePack, still, backing: reg ? null : backing,
            armed: armed === armKey('r', i, s), onBuy: onPick, onDetail,
            onTap: (idx) => onTap('r', idx, s, kind, reason, onPick) };
          return kind === 'item' ? html`<${ItemCard} key=${`rw${i}:${s.id}`} ...${props} />` : html`<${ChessCard} key=${`rw${i}:${s.id}`} priv=${priv} offBonds=${offBonds} ...${props} />`;
        })}
      </div>
    </div>
  <//>`;
}

/**
 * An empty operator slot in front of the reward cards: the face pack's empty card, as the shop's own empty slots and the
 * canvas's reward row show it; a bare inert frame without a pack (the lite package). Decoration (its row is aria-hidden):
 * no label, no tap.
 * @param {{ reg?: boolean, face?: any }} props
 */
function RewardFront({ reg = false, face = null }) {
  return html`<div class=${cx('scard', 'scard--sold', 'scard--empty', 'scard--vacant', 'scard--rwfront', reg && 'scard--reg', face && 'has-empty-art')}>
    <${EmptyArt} face=${face} reg=${reg} />
  </div>`;
}

/**
 * How many empty slots go in front of a reward offer's cards: the shop row's operator slots and its equipment slot (the
 * lone empty one included, as ShopBar draws it) less the offer's cards and the header's slot. A longer offer (a 6-card
 * 精锐版一次性促销券) grows the row, as on the canvas.
 * @param {number} chessSlots @param {number} itemCards @param {number} offerSlots
 */
export function rewardFronts(chessSlots, itemCards, offerSlots) {
  return Math.max(0, (chessSlots | 0) + (itemCards | 0) - (offerSlots | 0) - 1);
}

/**
 * The bar.
 * @param {{ priv:any, editable:boolean, collapsed:boolean, refreshBusy?:boolean, onCollapse:(c:boolean)=>void,
 *   onBuy:(i:number)=>void, onLevel:Function, onRefresh:Function, onFreeze:Function, onDetail:(id:string, kind?:string, hint?:string|null)=>void,
 *   onDetailClose?: () => void, onRefuse?: (reason: string) => void, barRef:any,
 *   reward?: any, onReward?: (idx:number)=>void, onRewardLater?: Function, offBonds?: Set<string>|null }} props — offBonds:
 *   the bonds this mode never activates (gameLogic modeOffBonds), struck through on the operator cards
 */
/** Official theme character, drawn inside the funds card. No `character` keeps today's box. */
function FundsChar({ character }) {
  const hostRef = useRef(null);
  const key = themeCharacterKey(character);
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !key) return undefined;
    return mountThemeCharacter(host, character);
  }, [key]);
  if (!key) return null;
  const kind = character?.imageUrl ? 'image' : 'spine';
  return html`<div class="funds__char funds__char--${kind}" ref=${hostRef} aria-hidden="true"></div>`;
}

/**
 * 规程: the shop cluster grows leftwards with its slots. Its scale (css --reg-k-max, 1.3) shrinks so the cluster never
 * runs under the bottom-left corner buttons (.gm__corner): five operator slots, the equipment slot, the level box and
 * the character card are wider than 1.3× allows at 16:9. Every screen size works the same way (the owner, 2026-11-29:
 * a phone's shop had been capped at 1× with 60 % cards); a narrow phone goes below 1× (down to REG_K_MIN) instead of
 * wrapping, and the drawn cluster never takes more than REG_H_SHARE of the screen's height.
 */
const REG_K_MIN = 0.6;
const REG_H_SHARE = 0.42;
function useRegFit(clusterRef, on) {
  useLayoutEffect(() => {
    const el = clusterRef.current;
    if (!on || !el) return undefined;
    const fit = () => {
      try {
        const kMax = parseFloat(getComputedStyle(el).getPropertyValue('--reg-k-max')) || 1;
        const corner = document.querySelector('.gm__corner');
        const host = el.parentElement;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (!corner || !host || !w) { el.style.removeProperty('--reg-k'); return; }
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 100;
        const right = host.getBoundingClientRect().right - (parseFloat(getComputedStyle(host).paddingRight) || 0);
        const avail = right - corner.getBoundingClientRect().right - 0.12 * rem;
        const kH = h > 0 ? (REG_H_SHARE * (globalThis.innerHeight || 1080)) / h : kMax;
        el.style.setProperty('--reg-k', String(Math.max(REG_K_MIN, Math.min(kMax, avail / w, kH)).toFixed(3)));
      } catch { /* layout not ready */ }
    };
    fit();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    const corner = document.querySelector('.gm__corner');
    if (corner) ro?.observe(corner);
    globalThis.addEventListener?.('resize', fit);
    return () => { ro?.disconnect(); globalThis.removeEventListener?.('resize', fit); };
  }, [on]);
}

export function ShopBar({ priv, editable, collapsed, refreshBusy = false, onCollapse, onBuy, onLevel, onRefresh, onFreeze, onDetail, onDetailClose, onRefuse, barRef,
  reward = null, onReward, onRewardLater, onArm = null, offBonds = null }) {
  const settings = useSettings();
  const themeCharacter = themePack(settings?.uiTheme)?.character || null;
  // the 规程 shop in 规程, and in every version with 乌萨斯齐心团 / 可露希尔 (§37.206)
  const reg = regLook(data.get('config'), data.get('local')?.groups, settings?.uiTheme);
  const groups = data.get('local')?.groups;
  const faceTheme = regChromeTheme(groups, settings?.uiTheme);
  const facePack = usePrefabPack(groups, faceTheme || null, { includeDefault: true });
  const still = settings?.themeMotion === false;
  // the card's prefab `bkg` belongs to the official theme's own look: drawn only while that theme is the selected one, so a
  // non-official theme (or none) on ac_n_initial's card keeps our dark face under its frame (§37.237)
  const ownFace = !!faceTheme && faceTheme === settings?.uiTheme;
  const faceModels = useMemo(() => facePack ? {
    chess: Array.from({ length: 6 }, (_, i) => regShopCardFaceModel(facePack, { tier: i + 1, kind: 'chess', still, backing: ownFace })),
    item: Array.from({ length: 6 }, (_, i) => regShopCardFaceModel(facePack, { tier: i + 1, kind: 'item', still, backing: ownFace })),
  } : null, [facePack, still, ownFace]);
  // the slots without a card: the face pack's empty card (§37.236; ac_n_initial for the default look and other themes; on 盟约
  // cards too, §37.238)
  const emptyFace = useMemo(() => (facePack ? regShopEmptyCardModel(facePack, { still }) : null), [facePack, still]);
  // the official shop background behind both shops (§37.238)
  const backdrop = useMemo(() => (facePack ? regShopBackdropModel(facePack, { still }) : null), [facePack, still]);
  // 盟约 cards under the official theme: the same card face (bg_black for 卫戍协议终端) under its frame (§37.238)
  const covenantBacking = ownFace ? faceModels?.chess?.[0]?.backing || null : null;
  const shop = priv?.shop || {};
  const slots = Array.isArray(shop.slots) ? shop.slots : [];
  // Empty slots have no kind: layout identifies empty equipment positions after an upgrade. Existing cards
  // always use their own kind, including a special refresh that changes the types of the advertised slots.
  // [ASSUMED] Old frames without layout keep their empty positions in the operator row.
  const layout = Number.isInteger(shop.layout?.chess) && Number.isInteger(shop.layout?.item) ? shop.layout : null;
  const { chess: chessSlots, item: itemSlots } = splitShopSlots(slots, layout);
  const frozen = !!shop.frozen;
  const funds = Number(priv?.funds) || 0;
  const remaining = Math.max(0, (priv?.deployCap ?? 8) - (priv?.deployCount ?? 0));
  const lvReason = shopBlockReason('levelUp', { config: data.get('config'), priv, editable });
  const refReason = shopBlockReason('refresh', { config: data.get('config'), priv, editable });
  const frzReason = editable ? null : shopBlockReason('freeze', { config: data.get('config'), priv, editable });
  const free = Number(shop.freeRefreshes) || 0;
  const showReward = !!(reward && Array.isArray(reward.slots) && reward.slots.length);
  // the reward row keeps the shop row's slots: its operator slots and its equipment slot (one drawn empty when the layout
  // has one and no card is there, as below)
  const fronts = showReward ? rewardFronts(chessSlots.length, itemSlots.length || (layout?.item === 0 ? 0 : 1), reward.slots.length) : 0;

  // A completed upgrade changes the level, so its confirmation cannot carry into the next upgrade.
  const levelKey = `lv:${shop.level ?? 1}`;
  // two-tap: the keys that may stay armed right now
  const keys = new Set();
  if (!collapsed) {
    if (!lvReason) keys.add(levelKey);
    // a reward offer hides the shop's cards (operators and the equipment slot, #617): only its own cards arm
    if (showReward) reward.slots.forEach((s, i) => { if (s && !s.sold) keys.add(armKey('r', i, s)); });
    else slots.forEach((s, i) => { if (s && !s.sold) keys.add(armKey(s.kind === 'item' ? 'i' : 'c', i, s)); });
  }
  const [armed, setArmed] = useTwoTap({ editable, keys });
  // the armed card's slot (game.js lights the tile a merge's elite will take — gameLogic.mergeTarget); kept before the
  // collapsed tab's early return (hook order)
  const armedSlot = armedSlotOf(armed, slots, showReward ? reward.slots : null);
  const armedSig = armedSlot ? `${armedSlot.kind}:${armedSlot.id}` : '';
  useEffect(() => { onArm?.(armedSlot ? { kind: armedSlot.kind === 'item' ? 'item' : 'chess', id: armedSlot.id } : null); }, [armedSig]);
  useEffect(() => () => onArm?.(null), []);
  const clusterRef = useRef(null);
  useRegFit(clusterRef, reg && !collapsed);
  /** First tap arms + opens the detail; the second buys (or says why it can't). */
  const tapCard = (kind, idx, slot, detailKind, reason, buy) => {
    const key = armKey(kind, idx, slot);
    if (armed !== key) { setArmed(key); onDetail(slot.id, detailKind, detailKind === 'chess' ? mergeHint(priv, slot.id, (id) => data.lookup('chess', id)) : null); return; }
    if (reason) { onRefuse?.(reason); return; }
    setArmed(null);
    onDetailClose?.();
    buy(idx);
  };
  const tapLevel = () => {
    // A blocked 升级 (资金不足 / 调度中心已达最高等级) says why, as a refused card tap does: the official panel keeps a
    // hotspot of its own in that state (group_upgrade/group_disable/hotspot), and the canvas shop answers the same way.
    if (lvReason) {
      if (armed === levelKey) setArmed(null);
      onRefuse?.(lvReason);
      return;
    }
    if (armed !== levelKey) { setArmed(levelKey); return; }
    setArmed(null);
    onLevel();
  };

  if (collapsed) {
    if (reg) {
      return html`<div class="shopbar-tab shopbar-tab--reg" ref=${barRef}>
        <div class="shopbar-tab__funds"><${CoinGlyph} /><b class="num">${funds}</b></div>
        <button type="button" class="shopbar-tab__btn" onClick=${() => onCollapse(false)}><${Icon} name="chevronLeft" />${t('展开商店')}</button>
      </div>`;
    }
    return html`<div class="shopbar-tab" ref=${barRef}>
      <div class="shopbar-tab__funds"><${CoinGlyph} /><b class="num">${funds}</b></div>
      <button type="button" class="shopbar-tab__btn" onClick=${() => onCollapse(false)}><${Icon} name="chevronLeft" />${t('展开商店')}</button>
    </div>`;
  }

  const hk = { refresh: hotkeyLabelOf('refresh'), freeze: hotkeyLabelOf('freeze') }; // the player's keys (设置 → 快捷键)
  if (reg) {
    const shown = regulationCharacter(groups, themeCharacter);
    const hasChar = !!themeCharacterKey(shown);
    const chrome = regChromeUrls(groups, { themeId: settings?.uiTheme });
    const themeKey = regChromeTheme(groups, settings?.uiTheme);
    // Iron and 可露希尔 bake the freeze glyph into the plate (closur's refresh glyph is already
    // chrome.refreshIcon). Any other pack, and no pack, keeps a covenant glyph inside the plate (#1025).
    if (themeKey !== 'ac_n_iron' && themeKey !== 'ac_s_closur') {
      const assets = data.get('assets');
      chrome.frozenIcon = chrome.frozenIcon || uiUrl(assets, 'shopPanel/frozen_icon') || '';
      chrome.frozenIconOn = chrome.frozenIconOn || uiUrl(assets, 'shopPanel/frozen_icon2') || '';
      chrome.refreshIcon = chrome.refreshIcon || uiUrl(assets, 'shopPanel/refresh_icon') || '';
    }
    return html`<${Fragment}><${ShopBackdrop} model=${backdrop} /><section class=${cx('shopbar', 'shopbar--reg', frozen && 'is-frozen', !editable && 'is-locked', showReward && 'has-reward', armed && 'has-armed')} style=${regChromeStyle(chrome)}
        data-reg-theme=${themeKey || undefined} ref=${barRef} aria-label=${t('调度中心')}>
      <div class="shopbar__cluster" ref=${clusterRef}>
        <div class="shopbar__tools">
          <span class="shopbar__remain">${t('剩余可放置角色：')}<b class=${cx('num', remaining === 0 && 't-orange')}>${remaining}</b></span>
          <button type="button" class=${cx('toolbtn', 'toolbtn--ice', frozen && 'is-on')} disabled=${!!frzReason} onClick=${onFreeze}
            title=${frzReason || (frozen ? t('解冻商店 · {key}', { key: hk.freeze }) : t('冻结商店（下回合保留） · {key}', { key: hk.freeze }))}>
            ${(chrome.frozenIcon || chrome.frozenIconOn) ? html`<span class="toolbtn__img" aria-hidden="true"></span>` : html`<${Icon} name="snow" />`}
            <span class="toolbtn__lbl">${frozen ? t('解冻') : t('冻结')}</span><kbd>${hk.freeze}</kbd>
          </button>
          <button type="button" class="toolbtn toolbtn--amber" disabled=${!!refReason || refreshBusy} onClick=${onRefresh} title=${refReason || (refreshBusy ? t('正在刷新…') : t('刷新商店 · {key}', { key: hk.refresh }))}>
            <span class="toolbtn__ticon" aria-hidden="true"></span>
            ${chrome.refreshIcon ? html`<span class="toolbtn__img" aria-hidden="true"></span>` : html`<${Icon} name="refresh" />`}
            <span class="toolbtn__lbl">${t('刷新')}</span>
            ${free > 0 ? html`<span class="toolbtn__free">${t('免费 ×{free}', { free })}</span>` : html`<${HexBadge} value=${shop.refreshPrice ?? 1} tone=${refReason || refreshBusy ? 'dark' : 'gold'} size="sm" />`}
            <kbd>${hk.refresh}</kbd>
          </button>
        </div>
        <div class="shopbar__row">
          <${RegLevelCard} shop=${shop} reason=${lvReason} armed=${armed === levelKey} onTap=${tapLevel} themeId=${settings?.uiTheme} />
          ${showReward ? html`<${RewardCards} offer=${reward} priv=${priv} editable=${editable} onPick=${onReward} onDetail=${onDetail} onLater=${onRewardLater}
              armed=${armed} onTap=${tapCard} offBonds=${offBonds} reg=${true} faceModels=${faceModels} facePack=${facePack} still=${still} fronts=${fronts} frontFace=${emptyFace} />`
            : html`<div class="shopbar__cards">
            ${chessSlots.map(({ s, i }) => {
              if (!s) return html`<${EmptyCard} key=${`e${i}`} reg=${true} face=${emptyFace} />`;
              if (s.sold) return html`<${SoldCard} key=${`s${i}`} reg=${true} face=${emptyFace} />`;
              const reason = shopBlockReason('buy', { config: data.get('config'), priv, editable, slot: s, ...LOOKUPS });
              return html`<${ChessCard} key=${`c${i}:${s.id}`} slot=${s} idx=${i} priv=${priv} frozen=${slotFrozen(s, frozen)} onBuy=${onBuy} onDetail=${onDetail} offBonds=${offBonds}
                  reg=${true} faceModel=${faceModels?.chess?.[Math.max(1, Math.min(6, Number(data.lookup('chess', s.id)?.tier) || 1)) - 1]} facePack=${facePack} still=${still}
                  reason=${reason} armed=${armed === armKey('c', i, s)} onTap=${editable ? (idx) => tapCard('c', idx, s, 'chess', reason, onBuy) : null} />`;
            })}
          </div>`}
          ${showReward ? null : html`<div class="shopbar__item">
            ${itemSlots.length
              ? itemSlots.map(({ s, i }) => {
                if (!s) return html`<${EmptyCard} key=${`ie${i}`} item=${true} reg=${true} face=${emptyFace} />`;
                if (s.sold) return html`<${SoldCard} key=${`is${i}`} item=${true} reg=${true} face=${emptyFace} />`;
                const reason = shopBlockReason('buy', { config: data.get('config'), priv, editable, slot: s, ...LOOKUPS });
                return html`<${ItemCard} key=${`i${i}:${s.id}`} slot=${s} idx=${i} frozen=${slotFrozen(s, frozen)} onBuy=${onBuy} onDetail=${onDetail} reason=${reason}
                  reg=${true} faceModel=${faceModels?.item?.[Math.max(1, Math.min(6, Number(data.lookup('items', s.id)?.tier) || 1)) - 1]} facePack=${facePack} still=${still}
                  armed=${armed === armKey('i', i, s)} onTap=${editable ? (idx) => tapCard('i', idx, s, 'item', reason, onBuy) : null} />`;
              })
              : layout?.item === 0 ? null : html`<${EmptyCard} item=${true} reg=${true} face=${emptyFace} />`}
          </div>`}
          <div class=${hasChar ? 'funds funds--reg has-char' : 'funds funds--reg'}>
            <${FundsChar} character=${shown} />
            <div class="funds__badge">
              <${CoinGlyph} class="funds__coin" />
              <b class="funds__num num">${funds}</b>
            </div>
            <button type="button" class="funds__collapse" onClick=${() => onCollapse(true)}><${Icon} name="close" />${t('收起')}</button>
          </div>
        </div>
      </div>
    </section><//>`;
  }

  return html`<${Fragment}><${ShopBackdrop} model=${backdrop} /><section class=${cx('shopbar', frozen && 'is-frozen', !editable && 'is-locked', showReward && 'has-reward', armed && 'has-armed')} ref=${barRef} aria-label=${t('调度中心')}>
    <div class="shopbar__tools">
      <span class="shopbar__remain">${t('剩余可放置角色：')}<b class=${cx('num', remaining === 0 && 't-orange')}>${remaining}</b></span>
      <button type="button" class=${cx('toolbtn', 'toolbtn--ice', frozen && 'is-on')} disabled=${!!frzReason} onClick=${onFreeze}
        title=${frzReason || (frozen ? t('解冻商店 · {key}', { key: hk.freeze }) : t('冻结商店（下回合保留） · {key}', { key: hk.freeze }))}>
        <${Img} src=${uiUrl(data.get('assets'), frozen ? 'shopPanel/frozen_icon2' : 'shopPanel/frozen_icon')} class="toolbtn__img" fallback=${html`<${Icon} name="snow" />`} />
        <span>${frozen ? t('解冻') : t('冻结')}</span><kbd>${hk.freeze}</kbd>
      </button>
      <button type="button" class="toolbtn toolbtn--amber" disabled=${!!refReason || refreshBusy} onClick=${onRefresh} title=${refReason || (refreshBusy ? t('正在刷新…') : t('刷新商店 · {key}', { key: hk.refresh }))}>
        <${Img} src=${uiUrl(data.get('assets'), 'shopPanel/refresh_icon')} class="toolbtn__img" fallback=${html`<${Icon} name="refresh" />`} />
        <span>${t('刷新')}</span>
        ${free > 0 ? html`<span class="toolbtn__free">${t('免费 ×{free}', { free })}</span>` : html`<${HexBadge} value=${shop.refreshPrice ?? 1} tone=${refReason || refreshBusy ? 'dark' : 'gold'} size="sm" />`}
        <kbd>${hk.refresh}</kbd>
      </button>
    </div>
    <div class="shopbar__row">
      <${LevelCard} shop=${shop} reason=${lvReason} armed=${armed === levelKey} onTap=${tapLevel} />
      ${showReward ? html`<${RewardCards} offer=${reward} priv=${priv} editable=${editable} onPick=${onReward} onDetail=${onDetail} onLater=${onRewardLater}
          armed=${armed} onTap=${tapCard} offBonds=${offBonds} backing=${covenantBacking} fronts=${fronts} frontFace=${emptyFace} />`
        : html`<div class="shopbar__cards">
        ${chessSlots.map(({ s, i }) => {
          if (!s) return html`<${EmptyCard} key=${`e${i}`} face=${emptyFace} />`;
          if (s.sold) return html`<${SoldCard} key=${`s${i}`} face=${emptyFace} />`;
          const reason = shopBlockReason('buy', { config: data.get('config'), priv, editable, slot: s, ...LOOKUPS });
          return html`<${ChessCard} key=${`c${i}:${s.id}`} slot=${s} idx=${i} priv=${priv} frozen=${slotFrozen(s, frozen)} onBuy=${onBuy} onDetail=${onDetail} offBonds=${offBonds}
              backing=${covenantBacking} reason=${reason} armed=${armed === armKey('c', i, s)} onTap=${editable ? (idx) => tapCard('c', idx, s, 'chess', reason, onBuy) : null} />`;
        })}
      </div>`}
      ${showReward ? null : html`<div class="shopbar__item">
        ${itemSlots.length
          ? itemSlots.map(({ s, i }) => {
            if (!s) return html`<${EmptyCard} key=${`ie${i}`} item=${true} face=${emptyFace} />`;
            if (s.sold) return html`<${SoldCard} key=${`is${i}`} item=${true} face=${emptyFace} />`;
            const reason = shopBlockReason('buy', { config: data.get('config'), priv, editable, slot: s, ...LOOKUPS });
            return html`<${ItemCard} key=${`i${i}:${s.id}`} slot=${s} idx=${i} frozen=${slotFrozen(s, frozen)} onBuy=${onBuy} onDetail=${onDetail} reason=${reason}
              backing=${covenantBacking} armed=${armed === armKey('i', i, s)} onTap=${editable ? (idx) => tapCard('i', idx, s, 'item', reason, onBuy) : null} />`;
          })
          : layout?.item === 0 ? null : html`<${EmptyCard} item=${true} face=${emptyFace} />`}
      </div>`}
      <div class=${themeCharacterKey(themeCharacter) ? 'funds has-char' : 'funds'}>
        <${FundsChar} character=${themeCharacter} />
        <div class="funds__hex">
          <${CoinGlyph} class="funds__coin" />
          <b class="funds__num num">${funds}</b>
        </div>
        <span class="funds__label">${t('目前资金')}</span>
        <button type="button" class="funds__collapse" onClick=${() => onCollapse(true)}><${Icon} name="close" />${t('收起')}</button>
      </div>
    </div>
  </section><//>`;
}
