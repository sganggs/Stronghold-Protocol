// test/ui/shop-reward-row.test.js — community report 「三合一等给的自选商店卡片会被抬高」: the free pick-one cards of a
// triple merge (and of the special refreshes) stood higher than the shop cards. The DOM shop drew them beside a header
// column (rwtag) 2.38rem tall — taller than a 盟约 card (2.24rem) and a 规程 card (1.87rem) — and the cards hung from its
// top: .14rem up in 盟约, and in 规程 .51rem plus a larger fit scale, the row being narrower than the shop row (useRegFit).
// Now the offer keeps the shop row's slots (the canvas shop and the official shop draw it in the normal row): empty
// fronts, the cards in the last operator slots, the header a card's size in the equipment slot's place, never sizing the
// row. Geometry against the CSS sizes; the browser check is test/ui/shop-reward-row.e2e.test.js (SP_E2E=1).
// Run: node --test test/ui/shop-reward-row.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
globalThis.fetch = async (url) => {
  const name = String(url).split('/').pop();
  try {
    const body = readFileSync(path.join(ROOT, 'data', name), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(body) };
  } catch {
    return { ok: false, status: 404, json: async () => ({}) };
  }
};

const { RewardCards, rewardFronts, ChessCard } = await import('../../public/js/ui/shopBar.js');
const { data } = await import('../../public/js/data.js');
await data.loadAll('chess', 'bonds', 'items', 'assets');

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  yield* walk(v.props?.children);
}
const hasClass = (n, c) => typeof n?.props?.class === 'string' && n.props.class.split(/\s+/).includes(c);

test('rewardFronts: the shop row\'s operator and equipment slots, less the offer\'s cards and the header\'s slot', () => {
  assert.equal(rewardFronts(5, 1, 3), 2, 'a promotion reward: two empty slots, three cards, the header');
  assert.equal(rewardFronts(5, 1, 2), 3, 'a 2-card offer (信标)');
  assert.equal(rewardFronts(4, 1, 3), 1);
  assert.equal(rewardFronts(3, 1, 3), 0, 'a level-1 row: no front, the header in the equipment slot');
  assert.equal(rewardFronts(5, 0, 3), 1, 'no equipment slot: the header takes the last front');
  assert.equal(rewardFronts(5, 1, 6), 0, 'a 6-card 精锐版一次性促销券 grows the row, as on the canvas');
});

test('RewardCards: the empty fronts first, then the reward group: the header (first in the DOM) and the cards', () => {
  const chess = data.list('chess').filter((c) => c.visible && !c.isGolden && c.tier === 5).slice(0, 3);
  const offer = { source: 'merge', tier: 5, slots: chess.map((c) => ({ kind: 'chess', id: c.chessId, price: 0, sold: false })) };
  const priv = { alive: true, funds: 0, hand: Array(10).fill(null), temp: Array(5).fill(null), board: [], shop: { rewardOffer: offer } };
  const draw = (fronts) => RewardCards({ offer, priv, editable: true, onPick() {}, onDetail() {}, onLater() {}, armed: null, onTap() {}, fronts, frontFace: null });
  const kids = (v) => [v.props.children].flat(Infinity).filter((n) => n && typeof n === 'object');
  const [lead, group] = kids(draw(2));
  assert.ok(hasClass(lead, 'shopbar__rwfronts') && lead.props['aria-hidden'] === 'true', 'the empty slots in front, outside the reward group');
  const fronts = [lead.props.children].flat(Infinity).filter((n) => n && typeof n.type === 'function' && n.type.name === 'RewardFront');
  assert.equal(fronts.length, 2, 'two empty slots');
  const front = fronts[0].type(fronts[0].props);
  assert.ok(['scard', 'scard--sold', 'scard--vacant', 'scard--rwfront'].every((c) => hasClass(front, c)), 'an inert empty slot, the theme\'s empty picture on it');
  assert.ok(hasClass(group, 'shopbar__reward') && group.props.role === 'group', 'the reward group (the gold frame) holds only the header and the cards');
  const inGroup = [group.props.children].flat(Infinity).filter((n) => n && typeof n === 'object');
  assert.ok(hasClass(inGroup[0], 'rwtag') && hasClass(inGroup[1], 'shopbar__rwcards'), 'the header first in the DOM (it names the group), the cards after it');
  assert.equal([...walk(inGroup[1])].filter((n) => n.type === ChessCard).length, 3);
  assert.ok(![...walk(draw(2))].some((n) => n.props?.['data-shop-slot'] != null), 'no reward card or front is a shop slot');
  // no front: no empty container (it would add a gap to the row)
  const none = kids(draw(0));
  assert.equal(none.length, 1);
  assert.ok(hasClass(none[0], 'shopbar__reward'));
});

// ---- geometry: the reward row against the shop row it replaces --------------------------------------------------------

const REM = 100;
/** px of a CSS length: Nrem, Npx, calc(a + b). */
function px(v) {
  const s = String(v).trim();
  const calc = s.match(/^calc\((.+)\)$/);
  if (calc) return calc[1].split('+').reduce((sum, part) => sum + px(part), 0);
  const m = s.match(/^(-?[\d.]+)(rem|px)$/);
  assert.ok(m, `a length: ${s}`);
  return Number(m[1]) * (m[2] === 'rem' ? REM : 1);
}
/** The value of `prop` in the rule whose selector list includes `sel` exactly (the last such rule wins). */
function decl(css, sel, prop) {
  let found = null;
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const sels = m[1].split(',').map((s) => s.trim());
    if (!sels.includes(sel)) continue;
    const d = m[2].match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`));
    if (d) found = d[1].trim();
  }
  return found;
}

function family(reg) {
  const shop = read('public/css/screens/game-shop.css');
  const regCss = read('public/css/screens/game-reghud.css');
  const pick = (sel, prop, regSel = `.shopbar--reg ${sel}`) => (reg && decl(regCss, regSel, prop)) || decl(shop, sel, prop);
  const itemBorder = reg ? 0 : px(decl(shop, '.shopbar__item', 'border-left').split(' ')[0]);
  return {
    cardW: px(pick('.scard', 'width')), cardH: px(pick('.scard', 'height')),
    cardsGap: px(pick('.shopbar__cards', 'gap')), rowGap: px(reg ? decl(regCss, '.shopbar--reg .shopbar__row', 'gap') : decl(shop, '.shopbar__row', 'gap')),
    itemPad: px(pick('.shopbar__item', 'padding-left')) + itemBorder,
    frontGap: px(pick('.shopbar__rwfronts', 'gap')), groupGap: px(pick('.shopbar__reward', 'gap')), rwcardsGap: px(pick('.shopbar__rwcards', 'gap')),
    tagW: px(pick('.rwtag', 'width')), tagMargin: px(pick('.rwtag', 'margin-left')), tagContain: pick('.rwtag', 'contain'),
  };
}

test('geometry: in both shops the reward row is as wide as the shop row, so the 规程 cluster keeps its fit scale', () => {
  for (const reg of [false, true]) {
    const f = family(reg);
    assert.ok(f.cardW > 0 && f.cardH > 0, 'card sizes read');
    // [operator cards] row gap [equipment slot: its padding / edge + its card] — and in their place [empty fronts] row gap
    // [the reward group: the cards, its gap, the header after the equipment slot's padding]
    const normal = (C, I) => C * f.cardW + (C - 1) * f.cardsGap + f.rowGap + f.itemPad + I * f.cardW;
    const reward = (C, I, N) => {
      const fronts = rewardFronts(C, I, N);
      const lead = fronts ? fronts * f.cardW + (fronts - 1) * f.frontGap + f.rowGap : 0;
      return lead + N * f.cardW + (N - 1) * f.rwcardsGap + f.groupGap + f.tagMargin + f.tagW;
    };
    for (const [C, I, N] of [[5, 1, 3], [5, 1, 2], [4, 1, 3], [3, 1, 3]]) {
      assert.ok(Math.abs(normal(C, I) - reward(C, I, N)) < 0.01, `${reg ? '规程' : '盟约'} ${C}+${I} slots, ${N} cards: ${reward(C, I, N)}px against ${normal(C, I)}px`);
    }
    assert.equal(f.tagW, f.cardW, 'the header is a card wide');
  }
});

test('geometry: the header never makes the row taller than the cards, which keep the shop cards\' bottom edge', () => {
  for (const reg of [false, true]) {
    const f = family(reg);
    assert.equal(f.tagContain, 'size', `${reg ? '规程' : '盟约'}: the header's content does not size the row (it was 2.38rem tall)`);
    assert.ok(2.38 * REM > f.cardH, 'the old header column was taller than the card: the reason the cards were raised');
  }
  const shop = read('public/css/screens/game-shop.css');
  // the old column is gone: no writing-mode title (it set the 2.38rem height), no padding beside the cards
  assert.doesNotMatch(decl(shop, '.rwtag__title', 'writing-mode') || '', /vertical/);
  assert.equal(decl(shop, '.shopbar__reward', 'padding'), null);
  // the 规程 header's type follows its shorter card
  assert.match(read('public/css/screens/game-reghud.css'), /\.shopbar--reg \.rwtag \{ --rw-k: \.83;/);
});
