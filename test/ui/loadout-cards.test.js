// test/ui/loadout-cards.test.js — the 干员调配 tab's 卡片视图 (the default since 2026-11-30, laid out after the official
// 物资调配处 from the owner's recording): the stored view (the cards unless this browser chose the list; the 经典界面
// setting's default is the list), one operator card (an OperatorImage portrait — the owner's outfit, B6 —, the equipped
// skill and module, the skills to tap at its right, 潜能 through cultivationView, the 已调整 bookmark, the 替补 ribbon),
// the 快速配置 columns beside it (the list rows' own handlers), the groups (按等阶 / 按盟约), the tier and bond markers,
// the index (ALL / tiers / bonds, folded), the toggle, the two blocks, 确认, the lock chip said once, the ⓘ sheet's own
// name, and the css rules of the view (text follows 文字大小, no !important, the 转场 only in the card view, no invented
// slogan). Hook-free views drawn as vnode trees. (The browser side: test/ui/loadout-cards.e2e.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSIONS } from '../../shared/versions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
globalThis.fetch = async (url) => {
  const name = String(url).split('/').pop();
  try { const body = readFileSync(path.join(ROOT, 'data', name), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(body) }; } catch { return { ok: false, status: 404, json: async () => ({}) }; }
};
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { DeckCard, TierMark, BondMark, DeckIndex, GroupToggle, DeckChips, DeckConfirm, DeckHelp, loadoutViewPref, loadoutGroupPref, deckGroups } = await import('../../public/js/screens/loadout.js');
const { data } = await import('../../public/js/data.js');
const { OperatorImage, Img, PromotionIcon } = await import('../../public/js/ui/gameComponents.js');
const { OpCard } = await import('../../public/js/screens/settle.js');
const { diyDeckPicks, DiyAddCard } = await import('../../public/js/screens/diyDeck.js');
await data.loadAll('chess', 'garrisons', 'assets', 'bonds', 'effects', 'backups');

const get = (id) => data.lookup('chess', id);
const INSIDE = 'chess_char_1_01_a';   // 隐现: S1 / S2 (default S2), MAR-X
const CHAR = (id) => get(id).charId;

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  if (typeof v.type === 'function' && ['QuickSkill', 'QuickModule', 'CultivationSelects', 'PotMark'].includes(v.type.name)) { yield* walk(v.type(v.props)); return; }
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);
const find = (tree, pred) => [...walk(tree)].filter(pred);
const byClass = (tree, c) => find(tree, (v) => hasClass(v, c));
const textOf = (v) => (v == null || typeof v === 'boolean' ? '' : typeof v !== 'object' ? String(v) : Array.isArray(v) ? v.map(textOf).join('') : textOf(v.props?.children));

const card = (props) => DeckCard({ m: null, chess: get(INSIDE), golden: get(get(INSIDE).goldenId), entries: {}, ops: {}, onPick: () => {}, onChange: () => {}, onOps: () => {}, ...props });

test('the view: the cards unless this browser chose the list; under 经典界面 the list; the order 按等阶 unless 按盟约 was chosen', () => {
  mem.clear();
  assert.equal(loadoutViewPref(false), 'deck', 'nothing stored: the cards (the official 物资调配处, 2026-11-30)');
  assert.equal(loadoutViewPref(true), 'list', '经典界面: the list');
  localStorage.setItem('sp.pref.loadout.view', JSON.stringify('list'));
  assert.equal(loadoutViewPref(false), 'list', 'the browser\'s own choice wins');
  localStorage.setItem('sp.pref.loadout.view', JSON.stringify('deck'));
  assert.equal(loadoutViewPref(true), 'deck', 'also over 经典界面');
  localStorage.setItem('sp.pref.loadout.view', JSON.stringify(null));
  assert.equal(loadoutViewPref(true), 'list', 'a cleared choice (the setting changed) takes the setting\'s default');
  localStorage.setItem('sp.pref.loadout.view', JSON.stringify('grid'));
  assert.equal(loadoutViewPref(false), 'deck', 'an unknown value falls back to the default');
  localStorage.setItem('sp.pref.loadout.view', '{oops');
  assert.equal(loadoutViewPref(false), 'deck', 'unreadable JSON falls back to the default');
  mem.clear();
  assert.equal(loadoutGroupPref(), 'tier');
  localStorage.setItem('sp.pref.loadout.group', JSON.stringify('bond'));
  assert.equal(loadoutGroupPref(), 'bond');
  localStorage.setItem('sp.pref.loadout.group', JSON.stringify('x'));
  assert.equal(loadoutGroupPref(), 'tier');
  mem.clear();
});

test('a card: tier, both levels, 潜能, the equipped skill and module, stars, name, the skills at its right; a press anywhere picks it', () => {
  const picks = [], changes = [];
  const c = card({ onPick: (id) => picks.push(id), onChange: (id, p) => changes.push([id, p]) });
  assert.ok(hasClass(c, 'lo-op') && hasClass(c, 'lo-op--t1'));
  assert.equal(c.props['data-chess'], INSIDE);
  assert.equal(c.props.role, 'listitem');
  const lv = byClass(c, 'lo-op__lvrow');
  assert.equal(lv.length, 2, 'the normal and the elite level');
  assert.equal(textOf(lv[0]), String(get(INSIDE).status.level));
  assert.equal(textOf(lv[1]), String(get(get(INSIDE).goldenId).status.level));
  assert.equal(textOf(byClass(c, 'lo-op__name')[0]), get(INSIDE).name);
  assert.equal(textOf(byClass(c, 'lo-op__stars')[0]), '★'.repeat(get(INSIDE).rarity + 1), 'the rarity stars');
  const pot = byClass(c, 'lo-op__pot')[0];
  assert.ok(pot, 'the 潜能 mark');
  assert.equal(find(pot, (v) => v.type === Img)[0].props.class, 'lo-op__potimg');
  assert.equal(textOf(byClass(pot, 'lo-op__potn')[0]), '6', 'default 潜能 6');
  assert.equal(byClass(c, 'lo-op__mark').length, 0, 'nothing changed: no bookmark');
  assert.equal(byClass(c, 'lo-op__ribbon').length, 0);
  assert.equal(byClass(c, 'lo-op__quick').length, 0, 'no 快速配置 column by default');
  byClass(c, 'lo-op__pick')[0].props.onClick();
  byClass(c, 'lo-op__card')[0].props.onClick({ target: { closest: () => null } });
  byClass(c, 'lo-op__card')[0].props.onClick({ target: { closest: () => ({}) } }); // a press on a control inside: not a pick
  assert.deepEqual(picks, [INSIDE, INSIDE]);
  // the kit row: the default S2 and the default module of the elite
  const kit = byClass(c, 'lo-op__kit')[0];
  assert.equal(find(kit, (v) => v.type?.name === 'SkillIcon')[0].props.index, 1);
  assert.equal(find(kit, (v) => v.type?.name === 'ModuleGlyph')[0].props.id, 'uniequip_002_inside');
  // the skills at the right: both, the equipped one pressed, the third slot the official empty one; a tap equips
  const col = byClass(c, 'lo-op__skills')[0];
  const skills = byClass(col, 'lo-q--skill');
  assert.deepEqual(skills.map((b) => [b.props['data-skill'], b.props['aria-pressed']]), [[0, 'false'], [1, 'true']]);
  const empty = byClass(col, 'lo-q--empty');
  assert.equal(empty.length, 1, 'a two-skill chess keeps the third slot empty');
  assert.equal(find(empty[0], (v) => v.type === Img).length, 1, 'the official icon_equip_non (or its fallback)');
  skills[0].props.onClick();
  assert.deepEqual(changes, [[INSIDE, { skill: 0 }]]);
});

test('a card\'s picture is an OperatorImage portrait (the owner\'s picture-only outfit, B6), its avatar the fallback', () => {
  const imgs = find(card(), (v) => v.type === OperatorImage);
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].props.chess.chessId, INSIDE);
  assert.equal(imgs[0].props.portrait, true);
  assert.equal(imgs[0].props.avatarFallback, true);
  assert.equal(imgs[0].props.ownerId, undefined, 'the local picker: this browser\'s own outfit');
});

test('#811: every version, tier and normal / elite form uses its actual promotion phase and level', () => {
  const m = data.get('assets');
  // activity_table AUTOCHESS_SEASON charChessDataDict.status (PHASE_1 / PHASE_2), both seasons.
  const levels = { 1: [[1, 55], [2, 50]], 2: [[1, 60], [2, 55]] };
  for (const version of VERSIONS) {
    const chess = JSON.parse(readFileSync(path.join(ROOT, 'data', version.dir, 'chess.json'), 'utf8'));
    const backups = JSON.parse(readFileSync(path.join(ROOT, 'data', version.dir, 'backups.json'), 'utf8'));
    for (const c of Object.values(chess)) {
      assert.deepEqual([c.status.phase, c.status.level], (levels[c.tier] || [[2, 1], [2, 60]])[Number(c.isGolden)], `${version.id} ${c.chessId}`);
      if (c.isGolden) continue;
      const forms = [c, chess[c.goldenId]].filter(Boolean);
      const rows = byClass(card({ m, chess: c, golden: forms[1] }), 'lo-op__lvrow');
      assert.equal(rows.length, forms.length);
      rows.forEach((row, i) => {
        const icons = find(row, (v) => v.type === PromotionIcon);
        assert.equal(icons.length, 1, `${version.id} ${forms[i].chessId}: a phase icon, never a fixed two-bar glyph`);
        const icon = PromotionIcon(icons[0].props);
        assert.equal(icon.props.src, m.ui[`elite/elite_${forms[i].status.phase}`]);
        assert.equal(textOf(icon.props.fallback), `E${forms[i].status.phase}`);
        assert.equal(textOf(row), String(forms[i].status.level));
      });
    }
    // Backups supply the actual forms for both stand-ins and DIY operators; their phase is not their rarity.
    for (const unit of Object.values(backups.units)) for (const form of Object.values(unit.forms)) {
      const rec = { ...unit, ...form, tier: 1, isGolden: true };
      const tree = OpCard({ u: { id: unit.charId }, gd: { m, backups, chess: () => rec }, i: 0 });
      const icon = find(tree, (v) => v.type === PromotionIcon)[0];
      assert.equal(PromotionIcon(icon.props).props.src, m.ui[`elite/elite_${form.status.phase}`]);
      assert.equal(textOf(byClass(tree, 'sop__lv')[0]), String(form.status.level));
    }
  }
});

test('promotion icons: E0, E1 and E2 use the official images or a phase-specific missing-art fallback', () => {
  for (const phase of [0, 1, 2]) {
    const icon = PromotionIcon({ m: null, phase, class: 'phase-test' });
    assert.equal(icon.props.src, null);
    assert.equal(textOf(icon.props.fallback), `E${phase}`);
  }
  for (const phase of [undefined, null, -1, 3]) assert.equal(PromotionIcon({ m: null, phase }), null);
});

test('a card follows the loadout: the chosen skill and module, a lower 潜能, the 已调整 bookmark, the 替补 ribbon', () => {
  const c = card({ entries: { [INSIDE]: { skill: 0, module: 'none' } }, ops: { [CHAR(INSIDE)]: { potential: 2, cultivate: 3 } }, selected: true, notOwned: true });
  assert.ok(hasClass(c, 'is-sel') && hasClass(c, 'is-changed') && hasClass(c, 'is-standin'));
  const kit = byClass(c, 'lo-op__kit')[0];
  assert.equal(find(kit, (v) => v.type?.name === 'SkillIcon')[0].props.index, 0);
  assert.equal(find(kit, (v) => v.type?.name === 'ModuleGlyph')[0].props.id, 'none');
  assert.deepEqual(byClass(byClass(c, 'lo-op__skills')[0], 'lo-q--skill').map((b) => b.props['aria-pressed']), ['true', 'false'], 'the column follows');
  assert.equal(textOf(byClass(byClass(c, 'lo-op__pot')[0], 'lo-op__potn')[0]), '2');
  const mark = byClass(c, 'lo-op__mark');
  assert.equal(mark.length, 1);
  assert.equal(mark[0].props.title, '已调整');
  assert.equal(textOf(byClass(c, 'lo-op__ribbon')[0]), '替补');
  // 潜能 alone counts as a change (cultivationView), like the list's row
  assert.ok(hasClass(card({ ops: { [CHAR(INSIDE)]: { potential: 5, cultivate: 3 } } }), 'is-changed'));
});

test('快速配置: the elite\'s modules (不装备 first) or the 潜能 / 练度 selects beside the card, with the list\'s handlers', () => {
  const changes = [], sets = [];
  const on = { onChange: (id, p) => changes.push([id, p]), onOps: (id, p) => sets.push([id, p]) };
  const md = card({ quick: 'module', ...on });
  assert.ok(hasClass(md, 'is-quick'));
  const mods = byClass(byClass(md, 'lo-op__quick')[0], 'lo-q--mod');
  assert.deepEqual(mods.map((b) => b.props['data-module']), ['none', 'uniequip_002_inside']);
  mods[0].props.onClick();
  assert.deepEqual(changes, [[INSIDE, { module: 'none' }]]);
  assert.equal(byClass(card({ quick: 'skill', ...on }), 'lo-op__quick').length, 0, 'no skill column any more: the skills are on every card');
  const sel = find(card({ quick: 'cult', ...on }), (v) => v.type?.name === 'ComboBox');
  assert.deepEqual(sel.map((s) => s.props['data-cult']), ['potential', 'cultivate']);
  sel[0].props.onChange({ currentTarget: { value: '3' } });
  assert.deepEqual(sets, [[CHAR(INSIDE), { potential: 3 }]]);
  // a chess without an elite form has no modules to choose
  const noElite = DeckCard({ m: null, chess: get(INSIDE), golden: null, entries: {}, ops: {}, quick: 'module', onPick() {}, onChange() {}, onOps() {} });
  assert.equal(byClass(noElite, 'lo-q--mod').length, 0);
  assert.equal(textOf(byClass(noElite, 'lo-op__none')[0]), '无精锐');
});

test('the groups: 按等阶 one per tier (a 自选 tier kept unless filtering), 按盟约 one per bond in order, an operator in each of its bonds', () => {
  const list = [
    { chessId: 'a', tier: 1, bonds: ['yanShip'] }, { chessId: 'b', tier: 3, bonds: ['yanShip', 'preciShip'] }, { chessId: 'c', tier: 3, bonds: ['egirShip'] },
  ];
  const bonds = [{ bondId: 'yanShip' }, { bondId: 'egirShip' }, { bondId: 'kjeragShip' }, { bondId: 'preciShip' }];
  const slots = [{ tier: 5 }, { tier: 6 }];
  assert.deepEqual(deckGroups(list, 'tier', bonds, slots).map((g) => [g.key, g.items.map((c) => c.chessId)]),
    [['t:1', ['a']], ['t:3', ['b', 'c']], ['t:5', []], ['t:6', []]]);
  assert.deepEqual(deckGroups(list, 'tier', bonds, slots, true).map((g) => g.key), ['t:1', 't:3'], 'filtering: no empty 自选 tier');
  assert.deepEqual(deckGroups([], 'tier', bonds, slots, false, 6).map((g) => g.key), ['t:6'], 'the index\'s 6阶: that tier alone, its 自选 slots kept');
  assert.deepEqual(deckGroups(list, 'tier', bonds, slots, false, 3).map((g) => [g.key, g.items.length]), [['t:3', 2]]);
  const byBond = deckGroups(list, 'bond', bonds, slots);
  assert.deepEqual(byBond.map((g) => [g.key, g.items.map((c) => c.chessId)]), [['b:yanShip', ['a', 'b']], ['b:egirShip', ['c']], ['b:preciShip', ['b']]],
    'the bonds\' order, a bond without members dropped, b in both of its bonds');
  assert.equal(byBond[0].bond.bondId, 'yanShip');
});

test('the bond marker: the emblem, the name, the count', () => {
  const mk = BondMark({ m: null, bond: { bondId: 'yanShip', name: '炎' }, count: 10 });
  assert.ok(hasClass(mk, 'lo-tmark') && hasClass(mk, 'lo-bmark'));
  assert.equal(mk.props['aria-hidden'], 'true');
  assert.equal(find(mk, (v) => v.type === Img)[0].props.class, 'lo-bmark__icon');
  assert.equal(textOf(byClass(mk, 'lo-bmark__name')[0]), '炎');
  assert.equal(textOf(byClass(mk, 'lo-tmark__cnt')[0]), '10');
});

test('the index: 收起, ALL lit without a filter, an entry per tier (none disabled while it has operators) or bond, a press filters, again clears; folded', () => {
  const picks = [], folds = [];
  const counts = { 't:1': 20, 't:2': 20, 't:3': 0, 't:4': 18, 't:5': 20, 't:6': 16, 'b:yanShip': 10 };
  const base = { m: null, bonds: [{ bondId: 'yanShip', name: '炎' }, { bondId: 'egirShip', name: '阿戈尔' }], counts, onPick: (k) => picks.push(k), onFold: (f) => folds.push(f), folded: false };
  const idx = DeckIndex({ ...base, group: 'tier', active: null, diyOpen: { 5: 2, 6: 0 } });
  assert.equal(idx.props['data-testid'], 'loadout-index');
  const all = byClass(idx, 'lo-idx__all')[0];
  assert.ok(hasClass(all, 'is-on'), 'ALL lit');
  const items = byClass(idx, 'lo-idx__item').filter((b) => b !== all);
  assert.deepEqual(items.map((b) => b.props['data-key']), ['t:1', 't:2', 't:3', 't:4', 't:5', 't:6']);
  assert.deepEqual(items.map((b) => !!b.props.disabled), [false, false, true, false, false, false]);
  assert.deepEqual(items.map((b) => textOf(byClass(b, 'lo-idx__roman')[0])), ['I', 'II', 'III', 'IV', 'V', 'VI']);
  const diy = byClass(idx, 'lo-idx__diy');
  assert.equal(diy.length, 1, 'only tier 5 has open 自选 slots');
  assert.equal(textOf(diy[0]).trim(), '2');
  items[4].props.onClick();
  byClass(idx, 'lo-idx__fold')[0].props.onClick();
  const lit = DeckIndex({ ...base, group: 'tier', active: 't:5' });
  const five = byClass(lit, 'lo-idx__item').find((b) => b.props['data-key'] === 't:5');
  assert.ok(hasClass(five, 'is-on') && !hasClass(byClass(lit, 'lo-idx__all')[0], 'is-on'));
  five.props.onClick();                          // the lit entry again: all
  byClass(lit, 'lo-idx__all')[0].props.onClick();
  assert.deepEqual(picks, ['t:5', null, null]);
  assert.deepEqual(folds, [true]);
  const bonds = DeckIndex({ ...base, group: 'bond', active: null });
  const bitems = byClass(bonds, 'lo-idx__item').filter((b) => !hasClass(b, 'lo-idx__all'));
  assert.deepEqual(bitems.map((b) => [b.props['data-key'], textOf(byClass(b, 'lo-idx__label')[0]), !!b.props.disabled]), [['b:yanShip', '炎', false], ['b:egirShip', '阿戈尔', true]]);
  assert.equal(find(bitems[0], (v) => v.type === Img)[0].props.class, 'lo-idx__bond', 'its emblem');
  const folded = DeckIndex({ ...base, group: 'tier', active: null, folded: true });
  assert.equal(folded.props['data-testid'], 'loadout-index-unfold');
  folded.props.onClick();
  assert.deepEqual(folds, [true, false]);
});

test('the toggle: 按盟约 / 按等阶, the lit side named, the other its icon (the official sprites)', () => {
  const picked = [];
  const tog = GroupToggle({ group: 'tier', onGroup: (g) => picked.push(g) });
  assert.equal(tog.props['data-testid'], 'loadout-group');
  const sides = byClass(tog, 'lo-gtog__side');
  assert.deepEqual(sides.map((b) => [b.props['data-group'], b.props['aria-selected'], b.props['aria-label']]), [['bond', 'false', '按盟约'], ['tier', 'true', '按等阶']]);
  assert.equal(byClass(sides[0], 'lo-gtog__label').length, 0);
  assert.equal(textOf(byClass(sides[1], 'lo-gtog__label')[0]), '按等阶');
  sides[0].props.onClick();
  assert.deepEqual(picked, ['bond']);
});

test('the two blocks: 干员持有 owned / all, 自选编队 filled / all, each opens its tab', () => {
  const opened = [];
  const chips = DeckChips({ owned: 60, total: 67, nDiy: 3, nSlots: 12, onOwnership: () => opened.push('own'), onDiy: () => opened.push('diy') });
  const own = find(chips, (v) => v.props?.['data-testid'] === 'loadout-ownership')[0];
  const diy = find(chips, (v) => v.props?.['data-testid'] === 'loadout-diy')[0];
  assert.equal(textOf(byClass(own, 'lo-chip2__k')[0]), '干员持有');
  assert.equal(textOf(byClass(own, 'lo-chip2__v')[0]), '60/67');
  assert.equal(textOf(byClass(diy, 'lo-chip2__v')[0]), '3/12');
  own.props.onClick(); diy.props.onClick();
  assert.deepEqual(opened, ['own', 'diy']);
});

test('确认: closes the detail (确认) or 快速配置 (确认配置)', () => {
  const done = [];
  const c1 = DeckConfirm({ quick: false, onConfirm: () => done.push(1) });
  assert.equal(c1.props['data-testid'], 'loadout-confirm');
  assert.equal(textOf(byClass(c1, 'lo-confirm__l')[0]), '确认');
  const c2 = DeckConfirm({ quick: true, onConfirm: () => done.push(2) });
  assert.equal(c2.props['data-testid'], 'loadout-quick-done');
  assert.equal(textOf(byClass(c2, 'lo-confirm__l')[0]), '确认配置');
  c1.props.onClick(); c2.props.onClick();
  assert.deepEqual(done, [1, 2]);
});

test('the tier marker: the official shopLevelSprite tag of that tier, the CSS marker (NO. and the numeral) without it', () => {
  const m = { ui: { 'shopLevelSprite/shop_level_tag_5': '/assets/ui/shopLevelSprite/shop_level_tag_5.png' } };
  const art = TierMark({ m, tier: 5, count: 18 });
  assert.ok(hasClass(art, 'lo-tmark') && hasClass(art, 'tier--5'));
  assert.equal(art.props['aria-hidden'], 'true');
  const img = find(art, (v) => v.type === Img)[0];
  assert.equal(img.props.src, '/assets/ui/shopLevelSprite/shop_level_tag_5.png');
  assert.equal(img.props.class, 'lo-tmark__art');
  assert.equal(textOf(byClass(art, 'lo-tmark__cnt')[0]), '18');
  // the fallback: drawn when the manifest has no such sprite or the picture fails (Img)
  const css = img.props.fallback;
  assert.ok(hasClass(css, 'lo-tmark__css'));
  assert.equal(textOf(byClass(css, 'lo-tmark__no')[0]), 'NO.');
  assert.equal(textOf(byClass(css, 'lo-tmark__n')[0]), 'V');
  assert.equal(find(TierMark({ m: null, tier: 2, count: 1 }), (v) => v.type === Img)[0].props.src, null, 'no manifest: the CSS marker');
});

test('the ⓘ sheet has its own name, not the official tutorial chapter\'s 调度手册', () => {
  const sheet = DeckHelp({ onClose() {} });
  assert.equal(sheet.props.title, '卡片视图说明');
  assert.equal(sheet.props.micro, 'CARD VIEW');
  assert.ok(!/调度手册|DISPATCH/.test(JSON.stringify(sheet.props.title) + sheet.props.micro));
});

test('the card view says a locked loadout once — the chip after the two blocks —, not in a note, the sync chip or the drawer (§35.18)', () => {
  const src = readFileSync(path.join(ROOT, 'public/js/screens/loadout.js'), 'utf8');
  assert.match(src, /const deckNote = quick === 'cult' \? t\('潜能与练度按干员保存，普通、精锐形态与自选共用'\) : quick \? t\('快速编辑：展示干员精锐形态的技能与模组，改动即时保存'\) : null;/, 'no lock text in the top note');
  assert.match(src, /onReset=\$\{resetOne\} locked=\$\{locked && !deck\}/, 'the drawer\'s detail adds no notice in the card view');
  assert.match(src, /: html`\$\{syncText && st\.sync !== 'locked' \? html`<span class=\$\{cx\('lo-sync', syncCls\)\} role="status">/, 'nor the card view\'s sync chip');
  assert.match(src, /\$\{locked \? html`<span class="lo-lockchip" role="status" data-testid="loadout-deck-locked" title=\$\{lockedText\}><\$\{Icon\} name="info" \/><span>\$\{t\('本局已锁定 · 下一局生效'\)\}<\/span><\/span>` : null\}/,
    'the chip keeps it, its full text the title');
  // the list view keeps its own note and the detail's
  assert.match(src, /: html`<p class=\$\{cx\('lo-note', locked && 'is-locked'\)\}><\$\{Icon\} name="info" \/>\$\{locked \? lockedText : fromText\}<\/p>`\}/);
  assert.doesNotMatch(readFileSync(path.join(ROOT, 'public/css/screens/loadout.css'), 'utf8'), /lo-top__note\.is-locked/);
});

test('the 转场 belong to the card view: the list keeps lo-in and its narrow-screen toggle replays nothing', () => {
  const css = readFileSync(path.join(ROOT, 'public/css/screens/loadout.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const lo = rules.find((r) => r.sel === '.lo');
  assert.match(lo.body, /animation:\s*lo-in 200ms/, 'the overlay opens as before');
  assert.ok(!rules.some((r) => r.sel !== '.lo' && /(^|,)\s*\.lo\s*(,|$)/.test(r.sel) && /animation:(?!\s*none)/.test(r.body)), 'nothing else animates .lo');
  for (const r of rules.filter((x) => /animation:\s*lo-tr-/.test(x.body))) {
    for (const sel of r.sel.split(',')) assert.match(sel.trim(), /^\.lo--deck /, `${sel.trim()}: a 转场 rule scoped to the card view`);
  }
  assert.ok(!rules.some((r) => /\.lo-(roster|detail-wrap)\b/.test(r.sel) && /animation:(?!\s*none)/.test(r.body)), 'the list\'s roster / detail never animate');
  assert.ok(!/lo-drawer-in|lo-tr-veil/.test(css), 'no dead or background-colour animation');
  assert.ok(!/RHODES ISLAND|OPERATOR DISPATCH/.test(css), 'no invented slogan (the official tag carries its own line)');
});

test('the view\'s css: every text size follows 文字大小 (var(--t)), no !important', () => {
  const css = readFileSync(path.join(ROOT, 'public/css/screens/loadout.css'), 'utf8');
  const at = css.indexOf('卡片视图 (the default view');
  assert.ok(at > 0, 'the card view section');
  const section = css.slice(at);
  const sizes = [...section.matchAll(/font-size:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((v) => v !== 'inherit');
  assert.ok(sizes.length >= 20);
  assert.deepEqual(sizes.filter((v) => !v.includes('var(--t)')), [], 'font sizes through var(--t)');
  assert.ok(!/!important/.test(section));
});

test('规程\'s official look (§37.405): a saved 自选 pick stands as its own card — its slot (no data-chess), the official frame, its skills written for its slot; a prototype locked; the open slots\' + card', () => {
  const V31 = path.join(ROOT, 'data/versions/act3autochess-v3_1');
  const read = (n) => JSON.parse(readFileSync(path.join(V31, `${n}.json`), 'utf8'));
  data.setContent({ id: 'loadout-cards-diy-v3_1', values: { chess: read('chess'), backups: read('backups'), bonds: read('bonds'), config: read('config') } });
  try {
    const D = { chess: data.get('chess'), backups: data.get('backups') };
    const SLOT1 = 'chess_char_5_diy1_a', SLOT6 = 'chess_char_6_diy1_a';
    const picks = { [SLOT1]: { charId: 'char_112_siege', skillIndex: 2, uniEquipId: 'uniequip_002_siege' },
      [SLOT6]: { charId: 'char_609_acguad', skillIndex: 2, uniEquipId: 'uniequip_002_acguad' } };
    const cards = diyDeckPicks(picks, D);
    assert.deepEqual(cards.map((c) => [c.slotId, c.charId, c.tier, c.proto]), [[SLOT1, 'char_112_siege', 5, false], [SLOT6, 'char_609_acguad', 6, true]]);
    assert.deepEqual(cards[0].bonds, ['victoriaShip'], 'the operator\'s bonds (its 按盟约 groups)');
    const picked = [], changed = [];
    const draw = (d, props = {}) => DeckCard({ m: null, chess: d.chess, golden: d.golden, diy: d, ops: {}, onPick: (k) => picked.push(k), onChange: (k, p) => changed.push([k, p]), onOps() {}, ...props });
    const siege = draw(cards[0]);
    assert.equal(siege.props['data-chess'], null, 'never one of the roster\'s data-chess cards');
    assert.equal(siege.props['data-diy-slot'], SLOT1);
    assert.equal(siege.props['data-char'], 'char_112_siege');
    assert.ok(hasClass(siege, 'lo-op--diypick') && hasClass(siege, 'lo-op--t5'));
    assert.equal(byClass(siege, 'lo-op__diyframe').length, 1, 'the official operator_diy frame (its CSS twin without the art)');
    assert.equal(byClass(siege, 'lo-op__mark').length, 0, 'no 已调整 bookmark');
    assert.equal(textOf(byClass(siege, 'lo-op__stars')[0]), '★★★★★★');
    assert.equal(byClass(siege, 'lo-op__pot').length, 1, 'an owned operator\'s 潜能');
    const skills = find(siege, (v) => hasClass(v, 'lo-q--skill'));
    assert.deepEqual(skills.map((v) => [v.props['data-skill'], v.props['aria-pressed'], !!v.props.disabled]), [[0, 'false', false], [1, 'false', false], [2, 'true', false]]);
    skills[0].props.onClick();
    byClass(siege, 'lo-op__pick')[0].props.onClick();
    assert.deepEqual(changed, [[SLOT1, { skill: 0 }]], 'a skill tapped is the pick\'s, by its slot');
    assert.deepEqual(picked, [SLOT1]);
    // 快速配置: 不装备 first, then the modules a 自选 pick may carry (集成战略 ones never)
    const mods = find(draw(cards[0], { quick: 'module' }), (v) => hasClass(v, 'lo-q--mod')).map((v) => [v.props['data-module'], v.props['aria-pressed']]);
    assert.deepEqual(mods, [['none', 'false'], ['uniequip_002_siege', 'true'], ['uniequip_003_siege', 'false']]);
    // a prototype: its locked skill only, read-only; no 潜能 / 练度
    const sharp = draw(cards[1]);
    assert.deepEqual(find(sharp, (v) => hasClass(v, 'lo-q--skill')).map((v) => [v.props['data-skill'], !!v.props.disabled]), [[2, true]]);
    assert.equal(byClass(sharp, 'lo-op__pot').length, 0);
    assert.ok(textOf(draw(cards[1], { quick: 'cult' })).includes('—'));
    // the open slots of a tier: one official + card with how many are open; it opens the tier's picker
    const opened = [];
    const add = DiyAddCard({ tier: 6, open: 5, onOpen: (tier) => opened.push(tier) });
    assert.equal(add.props['data-diy-tier'], 6);
    assert.ok(hasClass(add, 'lo-op--diyadd') && !hasClass(add, 'lo-op--diy'), 'not the combined 甄选干员 card');
    assert.equal(textOf(byClass(add, 'lo-diyadd__n')[0]), '5');
    add.props.onClick();
    assert.deepEqual(opened, [6]);
  } finally { data.setContent(null); }
});

test('the deck keeps the combined 甄选干员 card outside 规程\'s official look, the per-pick cards and the + card inside it (wiring)', () => {
  const src = readFileSync(path.join(ROOT, 'public/js/screens/loadout.js'), 'utf8');
  assert.match(src, /\$\{diyCards \? \(diyHidden \? null : \[/, 'the official look: the picks, then the + card');
  assert.match(src, /: !filtered && g\.tier \? html`<\$\{DiyDeckCard\}/, 'else the 甄选干员 card as before');
  assert.match(src, /const diyCards = useMemo\(\(\) => \(officialDiy && view === 'deck' \? diyDeckPicks\(diyLegal, diyData\(\)\) : null\)/);
  assert.match(src, /const diyHidden = nFilters - \(st\.filters\?\.\[dim\] \? 1 : 0\) > 0;/, 'any filter but the index\'s own hides them');
  assert.match(src, /ui\.current\.setDiySel\?\.\(null\);/, '←/→ go back to the roster');
  assert.match(src, /nearestCard\(deckRef\.current, diySel, drawer \? drawerW\.current : 0, 'diySlot'\)/, 'a picked 自选 card scrolls in by its nearest copy');
});
