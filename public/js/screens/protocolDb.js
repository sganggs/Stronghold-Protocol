// 协议数据库 (§37.403): 规程's official database window, opened from the yellow 「协议数据库」 plate under 成就统计 in the
// lobby's official look (规程 outside 设置「经典界面」; screens/lobby.js) and, since §37.406, from the 盟约 lobby's own
// 协议数据库 tile in every 盟约 version (outside 经典界面 too): there the window wears 盟约's title and colours and shows
// 卫戍百科 only — the official page without its 规程-only blocks (ui/protocolDb.js wikiBlocks) — as no 盟约 version has an
// update log. Laid out after the owner's recording of
// 2026-11-30: a panel over the blurred lobby — the 规程 lockup on the season's red art at the top left and the tabs under
// it, the article at the right, × at the top right corner and the 卫戍百科 | 更新日志 switch on the bottom edge.
//   卫戍百科 — 基础规则 / 模拟细则 / 战斗细则 / 协议规则 (bracketed ▶ selection): the official page's text with the
//              matching 玩法说明 pages (contents and sources: ui/protocolDb.js);
//   更新日志 — a timeline of 首页 (the season's key art and title) and the version's entries (序列Ⅰ: 协议开放 2026.11.8;
//              第三期下半 adds 调整 1.0.1 2026.12.2 on top): per section a 新增 / 轮替 table, then the cards (bonds with their
//              members and effect lines, strategies, leaders with their abilities, the new 战术特训敌人; under 调整 1.0.1
//              a card leads with what changed), and 调整 1.0.1's rows — operators (tier, name, 盟约, their 特质 or what
//              changed), the rotated ones greyed, the 盟约调整 table, the equipment, the enemy taken out, plain lines —
//              each list under its mark (新增 / 增加 / 轮替 / 移除 / 调整 / 变更); 快速前往 (a list of the sections to jump to
//              [ASSUMED: the recording never opens it]) and ↑ (back to the top).
// The window is a Modal (focus trap, Esc, the focus back on the plate); the tabs and the switch are tab lists (↑/↓ and
// ←/→, Home/End); the article scrolls (and takes the keyboard). The open page and tab are remembered (sp.pref).
// Styles: css/screens/protocol-db.css (hub-db*, pdb-*).

import { useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { html, Icon, Modal, Button, roman } from '../ui/components.js';
import { Img, GIcon, Sprite } from '../ui/gameComponents.js';
import { bondIconUrl, bandIconUrl, enemyIconUrl, factionIconUrl, chessAvatarUrl, itemIconUrl } from '../ui/assetUrls.js';
import { data, useData, localAsset, artUrls, nextArtUrl } from '../data.js';
import { contentSet, pageVersion, retryContentSet } from '../content.js';
import { DEFAULT_VERSION, shownVersion, seasonOf, versionLabel } from '../versions.js';
import { useStore, loadPref, savePref } from '../store.js';
import { RegulationBackdrop, REGULATION_ART, REGULATION } from '../ui/regulationBackdrop.js';
import { GUIDE_CHAPTERS } from '../ui/guide.js';
import { parseRichText, rtClassName } from '../ui/richText.js';
import {
  WIKI_TABS, wikiTab, wikiBlocks, logEntries, groupIds, logAnchors, bondLines, bandLines, abilityLines, membersInOrder,
  arrowParts, traitLines,
} from '../ui/protocolDb.js';
import { t, tc } from '../../../shared/i18n.js';
import { scriptOf } from '../../../shared/i18nPacks.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');
/** Remembered page (卫戍百科 | 更新日志) and 卫戍百科 tab (sp.pref.<key>). */
export const VIEW_PREF = 'pdb.view';
export const TAB_PREF = 'pdb.tab';
/** 更新日志's first item: the season's key art. */
export const LOG_HOME = 'home';

/** guide page key → its title msgid (the picture's alternative text). */
const GUIDE_TITLES = new Map(GUIDE_CHAPTERS.flatMap((ch) => ch.pages));

// ---- the lobby's plate ---------------------------------------------------------------------------------------------

/** The plate's emblem without the local-client art: a black square with the season's rays (original drawing). */
function DbMark() {
  return html`<svg class="hub-db__svg" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
    <rect width="40" height="40" fill="#0b0b0a" />
    <path d="M8 34 L14 6 L17 6 L12 34Z M15 34 L23 7 L26 7 L19 34Z M22 34 L32 10 L34 12 L26 34Z" fill="#e6cc86" />
  </svg>`;
}

/**
 * The yellow 「协议数据库」 plate (the official lobby's, under 成就统计): the season's raised-fist emblem in black, the
 * name and PROTOCOL DATABASE. `compact`: the plate of the right column on short screens, where the left one gives way —
 * also 盟约's (`look` 'covenant': the plate as its 干员调配's, a book for the emblem; 盟约's full-size entry is the lobby's
 * own 协议数据库 tile).
 * @param {{ onOpen: () => void, compact?: boolean, look?: 'regulation'|'covenant' }} props
 */
export function ProtocolDbPlate({ onOpen, compact = false, look = 'regulation' }) {
  const regulation = look !== 'covenant';
  const mark = regulation ? localAsset(REGULATION_ART, 'entry_anim_season_logo') : null;
  const emblem = mark ? html`<img src=${mark} alt="" draggable=${false} />` : regulation ? html`<${DbMark} />` : html`<${Icon} name="book" />`;
  const alphabetic = scriptOf(t('协议数据库')) === 'alphabetic';
  if (compact) {
    return html`<button type="button" class="hub-plate hub-plate--db" data-testid="db-plate-short" data-look=${look} onClick=${onOpen}
        title=${regulation ? t('协议数据库：卫戍百科与更新日志') : t('协议数据库')}>
      <span class="hub-plate__glyph hub-db__mark" aria-hidden="true">${emblem}</span>
      <span class="hub-plate__label">${t('协议数据库')}</span>
    </button>`;
  }
  return html`<button type="button" class="hub-db" data-testid="db-plate" data-script=${alphabetic ? 'alphabetic' : undefined}
      onClick=${onOpen} title=${t('协议数据库：卫戍百科与更新日志')}>
    <span class="hub-db__teeth" aria-hidden="true"></span>
    <span class="hub-db__mark" aria-hidden="true">${emblem}</span>
    <span class="hub-db__text"><b class="hub-db__name">${t('协议数据库')}</b><span class="hub-db__en" aria-hidden="true">PROTOCOL DATABASE</span></span>
    <span class="hub-db__tag" aria-hidden="true"></span>
  </button>`;
}

// ---- small glyphs ----------------------------------------------------------------------------------------------------

/** 卫戍百科's four squares (the switch and the 新增 pills; original drawing). */
const Squares = () => html`<svg class="pdb-sq" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
  <rect x="2" y="2" width="7" height="7" rx="1" /><rect x="11" y="2" width="7" height="7" rx="1" />
  <rect x="2" y="11" width="7" height="7" rx="1" /><rect x="11" y="11" width="7" height="7" rx="1" /></svg>`;
/** ↑ in a ring (更新日志's back-to-top). */
const UpArrow = () => html`<svg class="pdb-up__svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <circle cx="12" cy="12" r="9" /><path d="M12 17V8M8 11.5 12 7.5 16 11.5" /></svg>`;
/** The 协议开放 entry's cycle glyph (original drawing). */
const Cycle = () => html`<svg class="pdb-cyc" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M19 12a7 7 0 0 1-11.9 5M5 12a7 7 0 0 1 11.9-5" /><path d="M17.5 3.5V7.5H13.5M6.5 20.5V16.5H10.5" /></svg>`;
/** 调整 1.0.1's change marks (after PRTS's icons, original drawings): a plus in a box, a minus in an outlined box, a pen in
 * a disc, a half-filled disc. */
const MARK_SHAPE = { add: 'plus', more: 'plus', out: 'minus', remove: 'minus', adjust: 'pen', change: 'half' };
const MarkGlyph = ({ mark }) => {
  const shape = MARK_SHAPE[mark];
  return html`<svg class=${cx('pdb-mk', `pdb-mk--${mark}`)} viewBox="0 0 20 20" aria-hidden="true" focusable="false">
    ${shape === 'plus' ? html`<rect x="2.5" y="2.5" width="15" height="15" rx="2.5" class="pdb-mk__fill" /><path d="M10 6v8M6 10h8" class="pdb-mk__cut" />`
      : shape === 'minus' ? html`<rect x="3" y="3" width="14" height="14" rx="2.5" class="pdb-mk__line" /><path d="M6.5 10h7" class="pdb-mk__line" />`
        : shape === 'pen' ? html`<circle cx="10" cy="10" r="7.6" class="pdb-mk__fill" /><path d="M6.6 13.4l.7-2.6 4.4-4.4 1.9 1.9-4.4 4.4z" class="pdb-mk__ink" />`
          : shape === 'half' ? html`<circle cx="10" cy="10" r="7" class="pdb-mk__line" /><path d="M10 3a7 7 0 0 1 0 14z" class="pdb-mk__fill" />` : null}
  </svg>`;
};

/**
 * The word of a change mark (调整 1.0.1's subsections, ui/protocolDb.js UPDATE_LOG): a context of its own — 增加 / 移除
 * name a list here, where the buttons elsewhere say them as verbs. @param {string|null|undefined} mark
 */
export function markWord(mark) {
  switch (mark) {
    case 'add': return tc('update-log', '新增');
    case 'more': return tc('update-log', '增加');
    case 'out': return tc('update-log', '轮替');
    case 'remove': return tc('update-log', '移除');
    case 'adjust': return tc('update-log', '调整');
    case 'change': return tc('update-log', '变更');
    default: return '';
  }
}

// ---- 卫戍百科 --------------------------------------------------------------------------------------------------------

/** A 玩法说明 page: its first URL that loads (the local file, then the downloaded copy); nothing when none does. */
function GuidePic({ urls, alt }) {
  const [failed, setFailed] = useState(() => new Set());
  const src = nextArtUrl(urls, failed);
  if (!src) return null;
  return html`<figure class="pdb-pic"><img src=${src} alt=${alt} loading="lazy" decoding="async" draggable=${false}
    onError=${() => setFailed((f) => new Set([...f, src]))} /></figure>`;
}

/**
 * One 卫戍百科 tab's article (hook-free: unit-tested as a vnode tree). Consecutive bullets form one list; a picture whose
 * page is not listed (no local art and no download) is left out. `urlsOf(key)` gives a page's URLs, best first.
 * `family`: the blocks of that family (ui/protocolDb.js wikiBlocks; 盟约 versions pass 'covenant').
 * @param {{ tab: { id: string, blocks: ReadonlyArray<any> }, family?: 'regulation'|'covenant', urlsOf?: (key: string) => string[] }} props
 */
export function WikiArticle({ tab, family = 'regulation', urlsOf = (key) => artUrls('guide', key) }) {
  const out = [];
  const blocks = wikiBlocks(tab, family);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.li) {
      const items = [];
      while (i < blocks.length && blocks[i].li) items.push(blocks[i++].li);
      i--;
      out.push(html`<ul key=${`l${i}`} class="pdb-ul">${items.map((x, k) => html`<li key=${k}><${RichTextLine} text=${t(x)} /></li>`)}</ul>`);
    } else if (b.h) {
      out.push(html`<h3 key=${`h${i}`} class="pdb-h"><i aria-hidden="true">•</i>${t(b.h)}</h3>`);
    } else if (b.pic) {
      const urls = urlsOf(b.pic);
      const title = GUIDE_TITLES.get(b.pic);
      if (Array.isArray(urls) && urls.length) out.push(html`<${GuidePic} key=${`p${i}:${b.pic}`} urls=${urls} alt=${title ? t(title) : t('玩法说明')} />`);
    } else if (b.remark) {
      out.push(html`<p key=${`n${i}`} class="pdb-p pdb-p--note"><${RichTextLine} text=${t(b.remark)} /></p>`);
    } else if (b.p) {
      out.push(html`<p key=${`t${i}`} class="pdb-p"><${RichTextLine} text=${t(b.p)} /></p>`);
    }
  }
  return html`<div class="pdb-wiki" data-tab=${tab?.id} data-family=${family}>
    ${out}
    <p class="pdb-src">${t('配图取自玩法说明的官方页面，与官方卫戍百科的配图不尽相同。')}</p>
  </div>`;
}

/**
 * The official highlights (<@autochess.dgreen>…</>) through the shared rich-text reader: a line of official rich text as
 * inline spans, no wrapper element of its own. @param {{ text: string }} props
 */
export function RichTextLine({ text }) {
  return parseRichText(String(text ?? '')).map((s, i) => (s.br ? html`<br key=${i} />`
    : s.cls.length || s.term ? html`<span key=${i} class=${cx(s.cls.map((c) => rtClassName(c)), s.term && 'rt-term')}>${s.text}</span>` : s.text));
}

// ---- 更新日志 --------------------------------------------------------------------------------------------------------

/** 首页: the season's key art (its ground, the monument, the skyline) with its logo, title and wordmark. */
function LogHome() {
  useData('local');
  const art = (name) => localAsset(REGULATION_ART, name);
  const [logo, word, lockup] = [art('entry_anim_season_logo') || art('entry_anim_season_logo_2'), art('entry_anim_season_logo_text_2'), art('common_title')];
  return html`<div class="pdb-home" data-testid="pdb-home">
    <div class="pdb-home__art"><${RegulationBackdrop} /></div>
    <div class="pdb-home__logo">
      ${logo ? html`<img class="pdb-home__fist" src=${logo} alt="" />` : null}
      ${word ? html`<img class="pdb-home__word" src=${word} alt="" />` : html`<span class="pdb-home__wordtext" lang="ru">РЕГЛАМЕНТ</span>`}
      ${lockup ? html`<img class="pdb-home__lockup" src=${lockup} alt=${t('卫戍协议·规程')} />` : html`<b class="pdb-home__title">${t('卫戍协议·规程')}</b>`}
    </div>
  </div>`;
}

/** The record lookups the log reads (the data store by default; tests pass their own). */
export const storeLookups = () => ({
  bond: (id) => data.lookup('bonds', id),
  band: (id) => data.lookup('bands', id),
  boss: (id) => data.lookup('bosses', id),
  enemy: (key) => data.lookup('enemies', key),
  chess: (id) => data.lookup('chess', id),
  garrison: (id) => data.lookup('garrisons', id),
  item: (id) => data.lookup('items', id),
  type: (id) => data.get('factions')?.types?.[id] || null,
  name: (zh) => (typeof data.localeName === 'function' ? data.localeName(zh) : zh),
  m: data.get('assets'),
});

/** A face of the 新增 / 轮替 tables: the record's picture over its name. `out`: a rotated record (greyed). */
function Chip({ kind, src, name, out = false }) {
  return html`<span class=${cx('pdb-chip', `pdb-chip--${kind}`, out && 'is-out')} title=${name}>
    <span class="pdb-chip__pic"><${Img} src=${src} fallback=${html`<span class="pdb-chip__txt">${[...(name || '?')][0]}</span>`} /></span>
    <span class="pdb-chip__name">${name}</span>
  </span>`;
}

/** The 新增 / 轮替 table of a section. @param {{ section: any, L: ReturnType<typeof storeLookups> }} props */
function Summary({ section, L }) {
  const added = [];
  for (const x of section.added || []) {
    const [kind, id] = Array.isArray(x) ? x : [section.kind, x];
    if (kind === 'bond') { const b = L.bond(id); if (b) added.push(html`<${Chip} key=${id} kind="bond" src=${bondIconUrl(L.m, id)} name=${b.name} />`); }
    else if (kind === 'band') { const b = L.band(id); if (b) added.push(html`<${Chip} key=${id} kind="band" src=${bandIconUrl(L.m, id)} name=${b.name} />`); }
    else if (kind === 'boss') { const b = L.boss(id); if (b) added.push(html`<${Chip} key=${id} kind="boss" src=${enemyIconUrl(L.m, b.enemyKey)} name=${b.name} />`); }
    else if (kind === 'type') { const f = L.type(id); if (f) added.push(html`<${Chip} key=${id} kind="type" src=${factionIconUrl(L.m, f.icon)} name=${f.name} />`); }
  }
  const rotated = (section.rotated || []).map(([id, zh]) => html`<${Chip} key=${id} kind=${section.kind} out=${true}
    src=${section.kind === 'band' ? bandIconUrl(L.m, id) : bondIconUrl(L.m, id)} name=${L.name(zh)} />`);
  return html`<div class="pdb-sum">
    ${added.length ? html`<div class="pdb-sum__row is-new"><span class="pdb-sum__k"><b>${t('新增')}</b><i aria-hidden="true">+</i></span>
      <div class="pdb-sum__grid">${added}</div></div>` : null}
    ${rotated.length ? html`<div class="pdb-sum__row is-out"><span class="pdb-sum__k"><b>${t('轮替')}</b><i aria-hidden="true">−</i></span>
      <div class="pdb-sum__grid">${rotated}</div></div>` : null}
  </div>`;
}

/**
 * A card: the face (picture and name) at the left, the lines at the right, an optional block between; what changed
 * (调整 1.0.1's cards) leads the lines.
 */
function Card({ kind, src, name, lines, extra = null, fallback = null, changes = null }) {
  return html`<div class=${cx('pdb-card', `pdb-card--${kind}`)}>
    <div class="pdb-card__face">
      <span class="pdb-card__pic"><i class="pdb-card__c" aria-hidden="true"></i><${Img} src=${src} fallback=${fallback || html`<span class="pdb-card__txt">${[...(name || '?')][0]}</span>`} /></span>
      <b class="pdb-card__name">${name}</b>
    </div>
    <div class="pdb-card__body">
      ${changes ? html`<${Changes} blocks=${changes} />` : null}
      ${extra}
      <ul class="pdb-lines">${lines}</ul>
    </div>
  </div>`;
}

const line = (key, text, cls = null) => html`<li key=${key} class=${cls || undefined}>${text}</li>`;

/** A line of what changed (a translated msgid) with its ↗ / ↘ / ⇒ marked for colour. @param {{ text: string }} props */
function ChangeText({ text }) {
  return arrowParts(text).map((p, i) => (p.arrow ? html`<b key=${i} class=${`pdb-arw pdb-arw--${p.arrow}`}>${p.text}</b>` : p.text));
}

/** What changed on a card (blocks of msgid lines, each under its condition when it has one). */
function Changes({ blocks }) {
  return html`<div class="pdb-chg">${blocks.map((b, i) => html`<div key=${i} class="pdb-chg__block">
    ${b.head ? html`<p class="pdb-chg__head">${t(b.head)}</p>` : null}
    <ul class="pdb-chg__lines">${b.lines.map((x, k) => html`<li key=${k}><${ChangeText} text=${t(x)} /></li>`)}</ul>
  </div>`)}</div>`;
}

function BondCard({ id, group = null, L }) {
  const bond = L.bond(id);
  if (!bond) return null;
  const { need, lines } = bondLines(bond);
  const ids = Array.isArray(bond.visibleMembers) && bond.visibleMembers.length ? bond.visibleMembers : (bond.members || []);
  const members = membersInOrder(ids.map((c) => L.chess(c)));
  const ops = members.length ? html`<div class="pdb-ops">${members.map((c) => html`<span key=${c.chessId} class=${cx('pdb-op', `pdb-op--t${c.tier}`)} title=${c.name}>
      <${Img} src=${chessAvatarUrl(L.m, c)} fallback=${html`<span class="pdb-op__txt">${[...(c.name || '?')][0]}</span>`} />
      <span class="pdb-op__tier">${roman(c.tier)}</span>
    </span>`)}</div>` : null;
  return html`<${Card} kind="bond" src=${bondIconUrl(L.m, id)} name=${bond.name} extra=${ops} changes=${group?.changes?.[id] || null}
    lines=${[need != null ? line('need', `${t('激活所需人数')} ${need}`) : null, ...lines.map((x, i) => line(i, x))]} />`;
}

function BandCard({ id, group, L }) {
  const band = L.band(id);
  if (!band) return null;
  const { hp, lines } = bandLines(band, group);
  return html`<${Card} kind="band" src=${bandIconUrl(L.m, id)} name=${band.name} changes=${group?.changes?.[id] || null}
    lines=${[hp != null ? line('hp', `${t('初始生命值')} ${hp}`) : null, ...lines.map((x, i) => line(i, x))]} />`;
}

function BossCard({ id, L }) {
  const boss = L.boss(id);
  if (!boss) return null;
  const e = L.enemy(boss.enemyKey);
  const rows = abilityLines(Array.isArray(e?.abilities) && e.abilities.length ? e.abilities : boss.abilities);
  return html`<${Card} kind="boss" src=${enemyIconUrl(L.m, boss.enemyKey)} name=${boss.name}
    lines=${rows.map((r, i) => line(i, r.text, r.title ? 'is-title' : null))} />`;
}

function TypeCard({ id, L }) {
  const f = L.type(id);
  if (!f) return null;
  return html`<${Card} kind="type" src=${factionIconUrl(L.m, f.icon)} name=${f.name} lines=${[line('d', f.desc || '')]} />`;
}

const CARDS = { bond: BondCard, band: BandCard, boss: BossCard, type: TypeCard };

/** An operator's face for the rows: the avatar with its tier (Ⅰ–Ⅵ) in the corner (`tier`), as a bond card's members. */
function OpFace({ c, L, tier = true }) {
  return html`<span class=${cx('pdb-op', `pdb-op--t${c.tier}`)} title=${c.name}>
    <${Img} src=${chessAvatarUrl(L.m, c)} fallback=${html`<span class="pdb-op__txt">${[...(c.name || '?')][0]}</span>`} />
    ${tier ? html`<span class="pdb-op__tier">${roman(c.tier)}</span>` : null}
  </span>`;
}

/** The names of bonds as tags (bonds.json names: the data's language). @param {{ ids: ReadonlyArray<string>, L: any }} props */
function BondTags({ ids, L }) {
  const bonds = (ids || []).map((id) => L.bond(id)).filter(Boolean);
  return bonds.length ? html`<span class="pdb-tags">${bonds.map((b) => html`<span key=${b.bondId} class="pdb-tag">${b.name}</span>`)}</span>` : null;
}

/**
 * An operator row: tier, name and 盟约 from this version's data, then a line of what changed (`text`) or its 特质 —
 * the elite's numbers after a slash, else the elite's text on a line of its own (ui/protocolDb.js traitLines).
 */
function OpRow({ row, L }) {
  const c = L.chess(row.id);
  if (!c) return null;
  const lines = row.text ? null : traitLines(c, L, row.garrison || null);
  return html`<li class="pdb-row" data-id=${row.id}>
    <${OpFace} c=${c} L=${L} />
    <div class="pdb-row__body">
      <p class="pdb-row__head"><b class="pdb-row__name">${c.name}</b><${BondTags} ids=${c.bonds} L=${L} /></p>
      ${row.text ? html`<p class="pdb-row__text is-chg"><${ChangeText} text=${t(row.text)} /></p>`
        : lines.map((x, i) => html`<p key=${i} class=${cx('pdb-row__text', x.elite && 'is-elite')}>${x.elite ? html`<span class="pdb-elite">${t('精锐')}</span>` : null}${x.text}</p>`)}
    </div>
  </li>`;
}

/** A rotated operator (not in this version's data): its art by charId, its game name, its tier; greyed as the 轮替 faces. */
function OutRow({ row, L }) {
  const [charId, zh, tier] = row;
  const name = L.name(zh);
  return html`<li class="pdb-row is-out">
    <span class=${cx('pdb-op', `pdb-op--t${tier}`)} title=${name}>
      <${Img} src=${chessAvatarUrl(L.m, { charId })} fallback=${html`<span class="pdb-op__txt">${[...(name || '?')][0]}</span>`} />
      <span class="pdb-op__tier">${roman(tier)}</span>
    </span>
    <div class="pdb-row__body"><p class="pdb-row__head"><b class="pdb-row__name">${name}</b></p></div>
  </li>`;
}

/** An equipment row: the item's icon with its tier, its name, and what changed. */
function ItemRow({ row, L }) {
  const it = L.item(row.id);
  if (!it) return null;
  return html`<li class="pdb-row" data-id=${row.id}>
    <span class=${cx('pdb-op', 'pdb-op--item', `pdb-op--t${it.tier}`)} title=${it.name}>
      <${Img} src=${itemIconUrl(L.m, it)} fallback=${html`<span class="pdb-op__txt">${[...(it.name || '?')][0]}</span>`} />
      <span class="pdb-op__tier">${roman(it.tier)}</span>
    </span>
    <div class="pdb-row__body">
      <p class="pdb-row__head"><b class="pdb-row__name">${it.name}</b></p>
      <p class="pdb-row__text is-chg"><${ChangeText} text=${t(row.text)} /></p>
    </div>
  </li>`;
}

/** An enemy taken out of the draw: its icon and name (enemies.json), greyed. */
function EnemyRow({ id, L }) {
  const e = L.enemy(id);
  if (!e) return null;
  return html`<li class="pdb-row is-out" data-id=${id}>
    <span class="pdb-op pdb-op--enemy" title=${e.name}>
      <${Img} src=${enemyIconUrl(L.m, id)} fallback=${html`<span class="pdb-op__txt">${[...(e.name || '?')][0]}</span>`} />
    </span>
    <div class="pdb-row__body"><p class="pdb-row__head"><b class="pdb-row__name">${e.name}</b></p></div>
  </li>`;
}

/** The 盟约调整 table (等阶 | 干员 | the bonds joined | the bonds left), every name from this version's data. */
function MemberTable({ rows, L }) {
  const cell = (ids) => (ids.length ? html`<${BondTags} ids=${ids} L=${L} />` : html`<span class="pdb-tbl__none" title=${t('无')}>—</span>`);
  return html`<div class="pdb-tbl-box"><table class="pdb-tbl">
    <thead><tr>
      <th scope="col">${t('等阶')}</th><th scope="col">${t('干员')}</th>
      <th scope="col" title=${t('加入的盟约')}><${MarkGlyph} mark="add" /><span class="sr-only">${t('加入的盟约')}</span></th>
      <th scope="col" title=${t('离开的盟约')}><${MarkGlyph} mark="out" /><span class="sr-only">${t('离开的盟约')}</span></th>
    </tr></thead>
    <tbody>${rows.map(([id, joined, left]) => {
      const c = L.chess(id);
      return c ? html`<tr key=${id} data-id=${id}>
        <td class="pdb-tbl__tier num">${roman(c.tier)}</td>
        <td class="pdb-tbl__op"><span class="pdb-tbl__who"><${OpFace} c=${c} L=${L} tier=${false} /><span>${c.name}</span></span></td>
        <td>${cell(joined)}</td><td>${cell(left)}</td>
      </tr>` : null;
    })}</tbody>
  </table></div>`;
}

/** A group's body: its cards (bond | band | boss | type) or its rows (op | out | members | item | enemy | text). */
function GroupBody({ g, s, L }) {
  const C = CARDS[g.kind];
  if (C) return groupIds(g, s).map((id) => html`<${C} key=${id} id=${id} group=${g} L=${L} />`);
  const rows = Array.isArray(g.rows) ? g.rows : [];
  if (g.kind === 'members') return html`<${MemberTable} rows=${rows} L=${L} />`;
  if (g.kind === 'text') return html`<ul class="pdb-lines">${rows.map((x, i) => html`<li key=${i}><${ChangeText} text=${t(x)} /></li>`)}</ul>`;
  const items = g.kind === 'op' ? rows.map((r) => html`<${OpRow} key=${r.id} row=${r} L=${L} />`)
    : g.kind === 'out' ? rows.map((r) => html`<${OutRow} key=${r[0]} row=${r} L=${L} />`)
      : g.kind === 'item' ? rows.map((r) => html`<${ItemRow} key=${r.id} row=${r} L=${L} />`)
        : g.kind === 'enemy' ? rows.map((id) => html`<${EnemyRow} key=${id} id=${id} L=${L} />`) : [];
  return html`<ul class="pdb-rows">${items}</ul>`;
}

/**
 * One update-log entry's article (hook-free: unit-tested with lookups of its own): its sections, each with its header,
 * the 新增 / 轮替 table (when it has one) and its groups — each headed by its name or its change mark, or by nothing.
 * @param {{ entry: any, L: ReturnType<typeof storeLookups> }} props
 */
export function LogArticle({ entry, L }) {
  return html`<div class="pdb-log" data-entry=${entry.id}>
    ${(entry.sections || []).map((s) => html`<section key=${s.id} class="pdb-sec" id=${`pdb-${entry.id}-${s.id}`}>
      <header class="pdb-sec__head">
        <span class="pdb-sec__icon" aria-hidden="true"><${GIcon} name=${s.icon || 'link'} /></span>
        <h3 class="pdb-sec__name">${t(s.name)}</h3>
        <span class="pdb-sec__mark" aria-hidden="true">RHODES ISLAND<br />STRONGHOLD PROTOCOL</span>
      </header>
      ${s.added?.length || s.rotated?.length ? html`<${Summary} section=${s} L=${L} />` : null}
      ${(s.groups || []).map((g) => html`<div key=${g.id} class="pdb-group" id=${`pdb-${entry.id}-${g.id}`}>
        ${g.mark ? html`<h4 class="pdb-pill pdb-pill--mark"><${MarkGlyph} mark=${g.mark} /><span>${markWord(g.mark)}</span></h4>`
          : g.name ? html`<h4 class="pdb-pill"><${Squares} /><span>- ${t(g.name)}</span></h4>` : null}
        <${GroupBody} g=${g} s=${s} L=${L} />
      </div>`)}
    </section>`)}
    <p class="pdb-src">${entry.src ? t(entry.src) : t('条目的文字取自本版本的官方数据，与官方更新日志的措辞不尽相同。')}</p>
  </div>`;
}

/** The selected entry with its data: the version set has to be on the page (as 敌方资料's report). */
function LogEntry({ entry, scroller }) {
  const filesReady = useData('bonds', 'bands', 'bosses', 'factions', 'enemies', 'chess', 'garrisons', 'items', 'assets');
  useData('local');
  const version = useStore(shownVersion);
  const content = useStore((s) => s, Object.is, contentSet);
  const failed = content.kind === 'version' && content.version === version && content.status === 'failed';
  const ready = filesReady && pageVersion() === version
    && (version === DEFAULT_VERSION || (content.version === version && content.status === 'ready'));
  const [jump, setJump] = useState(false);
  if (failed) {
    return html`<div class="pdb-wait" role="alert"><p>${t('版本数据校验失败')}</p><${Button} onClick=${retryContentSet}>${t('重试')}<//></div>`;
  }
  if (!ready) return html`<p class="pdb-wait" data-testid="pdb-loading">${t('正在读取…')}</p>`;
  const go = (id) => {
    setJump(false);
    const box = scroller.current;
    const el = box && box.querySelector(`#${id}`);
    if (!box || !el) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top: Math.max(0, el.offsetTop - 8), behavior: reduce ? 'auto' : 'smooth' });
  };
  return html`
    <${LogArticle} entry=${entry} L=${storeLookups()} />
    <div class="pdb-jump" onKeyDown=${(e) => { if (e.key === 'Escape' && jump) { e.stopPropagation(); setJump(false); } }}>
      <button type="button" class=${cx('pdb-jump__btn', jump && 'is-on')} aria-expanded=${jump ? 'true' : 'false'} aria-controls="pdb-jump-list"
        data-testid="pdb-jump" onClick=${() => setJump((v) => !v)}><${Squares} /><span>${t('快速前往')}</span></button>
      ${jump ? html`<ul class="pdb-jump__list" id="pdb-jump-list">
        ${logAnchors(entry).map((a) => html`<li key=${a.id}><button type="button" class=${cx('pdb-jump__item', a.depth && 'is-sub')} onClick=${() => go(a.id)}>${a.mark ? markWord(a.mark) : t(a.name)}</button></li>`)}
      </ul>` : null}
    </div>`;
}

// ---- the window --------------------------------------------------------------------------------------------------------

/**
 * Roving focus for a tab list: ↑/↓ (or ←/→ for a horizontal one), Home/End move to and select a tab.
 * @param {string[]} ids @param {string} cur @param {(id: string) => void} pick @param {'vertical'|'horizontal'} dir
 */
function tabKeys(ids, cur, pick, dir) {
  return (e) => {
    const prev = dir === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
    const next = dir === 'vertical' ? 'ArrowDown' : 'ArrowRight';
    const i = ids.indexOf(cur);
    let j = null;
    if (e.key === prev) j = (i - 1 + ids.length) % ids.length;
    else if (e.key === next) j = (i + 1) % ids.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = ids.length - 1;
    if (j == null) return;
    e.preventDefault();
    pick(ids[j]);
    const list = e.currentTarget;
    requestAnimationFrame(() => list?.querySelector(`[data-id="${ids[j]}"]`)?.focus());
  };
}

/**
 * The 协议数据库 window. @param {{ onClose: () => void }} props
 */
export function ProtocolDatabase({ onClose }) {
  useData('local', 'assets');
  const version = useStore(shownVersion);
  const regulation = seasonOf(version) === REGULATION;
  const family = regulation ? 'regulation' : 'covenant';
  const entries = logEntries(version);
  // a version without an update log (every 盟约 one) shows 卫戍百科 alone: no switch, no empty timeline
  const hasLog = entries.length > 0;
  const [viewPref, setViewState] = useState(() => (loadPref(VIEW_PREF, 'wiki') === 'log' ? 'log' : 'wiki'));
  const view = hasLog ? viewPref : 'wiki';
  const [tab, setTabState] = useState(() => wikiTab(loadPref(TAB_PREF, WIKI_TABS[0].id)).id);
  const [item, setItem] = useState(LOG_HOME);
  const scroller = useRef(null);
  const setView = (v) => { setViewState(v); savePref(VIEW_PREF, v); };
  const setTab = (v) => { setTabState(v); savePref(TAB_PREF, v); };
  const entry = entries.find((x) => x.id === item) || null;
  // a new page or tab starts at the top
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [view, tab, item]);

  const wikiIds = WIKI_TABS.map((x) => x.id);
  const logIds = [LOG_HOME, ...entries.map((x) => x.id)];
  const side = view === 'wiki'
    ? html`<div class="pdb-tabs" role="tablist" aria-orientation="vertical" aria-label=${t('卫戍百科')} onKeyDown=${tabKeys(wikiIds, tab, setTab, 'vertical')}>
        ${WIKI_TABS.map((x) => html`<button key=${x.id} type="button" role="tab" data-id=${x.id} id=${`pdb-tab-${x.id}`}
            aria-selected=${tab === x.id ? 'true' : 'false'} aria-controls="pdb-article" tabindex=${tab === x.id ? 0 : -1}
            data-autofocus=${tab === x.id ? '' : undefined} class=${cx('pdb-tab', tab === x.id && 'is-on')} onClick=${() => setTab(x.id)}>
          <i class="pdb-tab__arrow" aria-hidden="true"></i><span class="pdb-tab__brk" aria-hidden="true">[</span>
          <span class="pdb-tab__name">${t(x.name)}</span><span class="pdb-tab__brk" aria-hidden="true">]</span>
          <i class="pdb-tab__dots" aria-hidden="true"></i>
        </button>`)}
      </div>`
    : html`<div class="pdb-tabs pdb-tabs--log" role="tablist" aria-orientation="vertical" aria-label=${t('更新日志')} onKeyDown=${tabKeys(logIds, item, setItem, 'vertical')}>
        <i class="pdb-tl" aria-hidden="true"></i>
        ${logIds.map((id) => {
          const e = entries.find((x) => x.id === id);
          return html`<button key=${id} type="button" role="tab" data-id=${id} id=${`pdb-log-${id}`} aria-selected=${item === id ? 'true' : 'false'}
              aria-controls="pdb-article" tabindex=${item === id ? 0 : -1} data-autofocus=${item === id ? '' : undefined}
              class=${cx('pdb-tab', 'pdb-tab--log', item === id && 'is-on')} onClick=${() => setItem(id)}>
            <i class="pdb-tab__dot" aria-hidden="true"></i><i class="pdb-tab__arrow" aria-hidden="true"></i>
            <span class="pdb-tab__glyph" aria-hidden="true">${e ? html`<${Cycle} />` : html`<${Icon} name="rook" />`}</span>
            <span class="pdb-tab__text"><span class="pdb-tab__name">${e ? t(e.name) : t('首页')}</span>${e ? html`<span class="pdb-tab__date num">${e.date}</span>` : null}</span>
          </button>`;
        })}
      </div>`;

  let body;
  if (view === 'wiki') body = html`<${WikiArticle} tab=${wikiTab(tab)} family=${family} />`;
  else if (!entry) body = html`<${LogHome} />`;
  else body = html`<${LogEntry} key=${entry.id} entry=${entry} scroller=${scroller} />`;
  // ↑: the same scroll as 快速前往's (smooth unless reduced motion) — an instant jump while that smooth scroll was still
  // running was taken back by it on the next frame
  const toTop = () => {
    const box = scroller.current;
    if (!box) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };
  const lockup = regulation ? localAsset(REGULATION_ART, 'common_title') : null;
  const sideArt = regulation ? localAsset(REGULATION_ART, 'bg_season_on') : null;
  const alphabetic = scriptOf(t('卫戍协议')) === 'alphabetic';
  // 盟约: the lobby's own emblem and title (卫戍协议：盟约 and the version under it), on its glow
  const head = regulation
    ? html`${sideArt ? html`<img class="pdb-side__art" src=${sideArt} alt="" aria-hidden="true" />` : null}
        ${lockup ? html`<img class="pdb-side__lockup" src=${lockup} alt=${t('卫戍协议·规程')} />` : html`<b class="pdb-side__title">${t('卫戍协议·规程')}</b>`}`
    : html`<${Sprite} k="entry/entry_bkg_01" class="pdb-side__glow" />
        <span class="pdb-side__emblem" aria-hidden="true"><${Sprite} k="entry/season_logo" fallback=${html`<${Icon} name="book" />`} /></span>
        <span class="pdb-side__titles"><b class="pdb-side__title">${t('卫戍协议')}${alphabetic ? ': ' : '：'}<em>${t('盟约')}</em></b>
          <span class="pdb-side__ver">${versionLabel(version)}</span></span>`;

  return html`<${Modal} open=${true} onClose=${onClose} class="pdb" veilClass="pdb-veil">
    <h2 class="sr-only">${t('协议数据库')}</h2>
    <div class="pdb__panel" data-view=${view} data-family=${family}>
      <aside class="pdb-side">
        <div class="pdb-side__head">
          ${head}
        </div>
        ${side}
        <span class="pdb-side__foot" aria-hidden="true">PERSONNEL CHECKED</span>
      </aside>
      <div class="pdb-main">
        <div class="pdb-article" id="pdb-article" ref=${scroller} role="tabpanel" tabindex="0"
          aria-labelledby=${view === 'wiki' ? `pdb-tab-${tab}` : `pdb-log-${item}`} data-testid="pdb-article">${body}</div>
        ${view === 'log' && entry ? html`<button type="button" class="pdb-up" onClick=${toTop}
          aria-label=${t('回到顶部')} title=${t('回到顶部')}><${UpArrow} /></button>` : null}
      </div>
    </div>
    <button type="button" class="pdb-close" onClick=${onClose} aria-label=${t('关闭')} title=${t('关闭 (Esc)')} data-testid="pdb-close"><${Icon} name="close" /></button>
    ${hasLog ? html`<div class="pdb-switch" role="tablist" aria-label=${t('协议数据库')} onKeyDown=${tabKeys(['wiki', 'log'], view, setView, 'horizontal')}>
      <button type="button" role="tab" data-id="wiki" aria-selected=${view === 'wiki' ? 'true' : 'false'} tabindex=${view === 'wiki' ? 0 : -1}
        class=${cx('pdb-switch__btn', view === 'wiki' && 'is-on')} data-testid="pdb-wiki" onClick=${() => setView('wiki')}><${Squares} /><span>${t('卫戍百科')}</span></button>
      <button type="button" role="tab" data-id="log" aria-selected=${view === 'log' ? 'true' : 'false'} tabindex=${view === 'log' ? 0 : -1}
        class=${cx('pdb-switch__btn', view === 'log' && 'is-on')} data-testid="pdb-log" onClick=${() => setView('log')}><${Icon} name="rook" /><span>${t('更新日志')}</span></button>
    </div>` : null}
  <//>`;
}
