// test/ui/protocol-db.test.js — 规程's 协议数据库 (§37.403, the owner's recording of 2026-11-30): the contents
// (ui/protocolDb.js: 卫戍百科's four tabs of official text with their 玩法说明 pages, the 序列Ⅰ update log's lists) against
// the data of 第二期下半 (data/) and 规程 (data/versions/act3autochess-v3_1/), the card helpers, and the hook-free views of
// screens/protocolDb.js drawn as vnode trees; the plate's place in the lobby (official look only). The browser side:
// test/ui/lobby-hub.e2e.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };

const C = await import('../../public/js/ui/protocolDb.js');
const { GUIDE_CHAPTERS } = await import('../../public/js/ui/guide.js');
const S = await import('../../public/js/screens/protocolDb.js');
const { Modal } = await import('../../public/js/ui/components.js');

const V = 'data/versions/act3autochess-v3_1/';
const old = { bonds: readJson('data/bonds.json'), bands: readJson('data/bands.json'), bosses: readJson('data/bosses.json'), factions: readJson('data/factions.json') };
const reg = {
  bonds: readJson(`${V}bonds.json`), bands: readJson(`${V}bands.json`), bosses: readJson(`${V}bosses.json`),
  enemies: readJson(`${V}enemies.json`), chess: readJson(`${V}chess.json`), factions: readJson(`${V}factions.json`),
};
const entry = C.logEntries('act3autochess@V3_1')[0];
const section = (id) => entry.sections.find((s) => s.id === id);
const group = (id) => entry.sections.flatMap((s) => s.groups).find((g) => g.id === id);
const H = '<@autochess.dgreen>';

const EXPAND = new Set(['Summary', 'Chip', 'Card', 'BondCard', 'BandCard', 'BossCard', 'TypeCard', 'Squares', 'RichTextLine']);
function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  if (typeof v.type === 'function' && EXPAND.has(v.type.name)) { yield* walk(v.type(v.props)); return; }
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);
const byClass = (tree, c) => [...walk(tree)].filter((v) => hasClass(v, c));
const textOf = (v) => (v == null || typeof v === 'boolean' ? '' : typeof v !== 'object' ? String(v) : Array.isArray(v) ? v.map(textOf).join('')
  : typeof v.type === 'function' && EXPAND.has(v.type.name) ? textOf(v.type(v.props)) : textOf(v.props?.children));

test('卫戍百科: four tabs in the official order, each opening on a heading; every block one kind; the pictures are 玩法说明 pages', () => {
  assert.deepEqual(C.WIKI_TABS.map((x) => [x.id, x.name]), [['basics', '基础规则'], ['simulation', '模拟细则'], ['combat', '战斗细则'], ['protocol', '协议规则']]);
  const pages = new Set(GUIDE_CHAPTERS.flatMap((ch) => ch.pages.map(([k]) => k)));
  for (const tab of C.WIKI_TABS) {
    assert.ok(tab.blocks[0].h, `${tab.id} opens on a heading`);
    for (const b of tab.blocks) {
      // one kind per block, besides `only` (the family a block holds in, §37.406)
      assert.equal(Object.keys(b).filter((k) => k !== 'only').length, 1, `${tab.id}: one kind per block`);
      if ('only' in b) assert.ok(b.only === 'regulation' || b.only === 'covenant', `${tab.id}: a known family`);
      if (b.pic) assert.ok(pages.has(b.pic), `${b.pic} is a 玩法说明 page`);
      const text = b.h || b.p || b.li || b.remark || '';
      // the official highlights only, balanced (the game's own style id)
      assert.equal(text.split(H).length - 1, text.split('</>').length - 1, `balanced highlights: ${text.slice(0, 20)}`);
      assert.doesNotMatch(text.replaceAll(H, ''), /<@/, 'no other style');
    }
  }
  assert.deepEqual(C.wikiSections(C.wikiTab('basics')).map((x) => x.name), ['玩法介绍', '最终目标', '休整期', '作战期', '作战期结束', '联防阶段', '领袖回合']);
  assert.deepEqual(C.wikiSections(C.wikiTab('simulation')).map((x) => x.name), ['作战环境', '盟约', '策略', '模拟奖励']);
  assert.deepEqual(C.wikiSections(C.wikiTab('combat')).map((x) => x.name), ['敌人', '调度中心', '特质', '装备', '机变阶段']);
  assert.deepEqual(C.wikiSections(C.wikiTab('protocol')).map((x) => x.name), ['协议更新方式', '模拟类型', '调度手册', '干员', '关键目标']);
  assert.equal(C.wikiTab('nope').id, 'basics', 'an unknown remembered tab falls back to the first');
  // word for word, the official quirks included
  const all = C.WIKI_TABS.flatMap((x) => x.blocks.map((b) => b.p || b.li || b.remark || ''));
  assert.ok(all.includes('卫戍协议已运行 该协议旨在模拟团队作战，调配资金与干员，抵御多波次进攻直至击败敌方领袖。'));
  assert.ok(all.some((x) => x.startsWith('未能成功击败的的敌人')), 'the doubled 的的 as officially');
  assert.ok(all.some((x) => x.endsWith('自选编队中的干员只会归属于其阵营对应的核心盟约')), 'that sentence has no full stop officially');
});

test('更新日志 of 序列Ⅰ: 协议开放 on 2026.11.8; 规程\'s other versions have none, nor has any 盟约 version', () => {
  assert.deepEqual([entry.id, entry.name, entry.date], ['open', '协议开放', '2026.11.8']);
  assert.deepEqual(entry.sections.map((s) => s.name), ['盟约调整', '策略调整', '敌人调整']);
  assert.deepEqual(C.logEntries('act2autochess'), []);
  assert.deepEqual(C.logEntries('act1autochess@V1_1'), []);
  assert.deepEqual(C.logAnchors(entry).map((a) => [a.id, a.depth]), [
    ['pdb-open-bonds', 0], ['pdb-open-bonds-new', 1], ['pdb-open-bonds-changed', 1],
    ['pdb-open-bands', 0], ['pdb-open-bands-new', 1], ['pdb-open-bands-changed', 1],
    ['pdb-open-enemies', 0], ['pdb-open-bosses-new', 1], ['pdb-open-types-new', 1],
  ]);
});

test('盟约调整 against the data: 新增 = every bond new in 规程, 轮替 = every bond gone, the adjusted ones in both with a new text', () => {
  const s = section('bonds');
  const added = Object.keys(reg.bonds).filter((id) => !old.bonds[id]);
  const gone = Object.keys(old.bonds).filter((id) => !reg.bonds[id]);
  assert.deepEqual([...s.added].sort(), added.sort(), 'the whole 新增 row (official order: 乌萨斯 伊比利亚 莱塔尼亚 聚合)');
  assert.deepEqual(s.added.map((id) => reg.bonds[id].name), ['乌萨斯', '伊比利亚', '莱塔尼亚', '聚合']);
  assert.deepEqual(s.rotated.map(([id]) => id).sort(), gone.sort());
  for (const [id, name] of s.rotated) assert.equal(old.bonds[id].name, name, 'the rotated bond\'s game name');
  assert.deepEqual(C.groupIds(group('bonds-new'), s), s.added);
  const changed = group('bonds-changed').ids;
  assert.deepEqual(changed.map((id) => reg.bonds[id].name), ['炎', '萨尔贡', '谢拉格', '叙拉古', '卡西米尔', '阿戈尔', '远见', '奥术']);
  for (const id of changed) {
    assert.ok(old.bonds[id] && reg.bonds[id], `${id} in both versions`);
    assert.notEqual(old.bonds[id].desc, reg.bonds[id].desc, `${id}: its text changed`);
  }
});

test('策略调整 against the data: 新增 = every operator new to the strategies, 轮替 = every one gone, 初始生命值 only where it changed', () => {
  const s = section('bands');
  const oldNames = new Map(Object.values(old.bands).map((b) => [b.name, b]));
  const regNames = new Set(Object.values(reg.bands).map((b) => b.name));
  const added = Object.values(reg.bands).filter((b) => !oldNames.has(b.name)).map((b) => b.bandId);
  assert.equal(s.added.length, 31);
  assert.deepEqual([...s.added].sort(), added.sort(), 'the whole 新增 row');
  assert.deepEqual(s.added.slice(0, 7).map((id) => reg.bands[id].name), ['琳琅诗怀雅', '“追随者们”', '天空盒', '雅拉', '拜松', '复奏', '奥达'], 'the official order');
  const gone = Object.values(old.bands).filter((b) => !regNames.has(b.name)).map((b) => b.bandId);
  assert.deepEqual(s.rotated.map(([id]) => id).sort(), gone.sort(), 'the whole 轮替 row');
  for (const [id, name] of s.rotated) assert.equal(old.bands[id].name, name);
  assert.deepEqual(C.groupIds(group('bands-new'), s), s.added, '新增策略\'s cards follow the 新增 row');
  const g = group('bands-changed');
  assert.equal(g.ids.length, 16);
  for (const id of g.ids) {
    const now = reg.bands[id];
    const was = oldNames.get(now.name);
    assert.ok(was, `${now.name} had a strategy in 第二期下半`);
    assert.equal(g.hp.includes(id), was.totalHp !== now.totalHp, `${now.name}: 初始生命值 ${was.totalHp} → ${now.totalHp}`);
  }
  assert.deepEqual(C.bandLines(reg.bands.band_shield, g).hp, 24, '桑葚\'s card shows its new 初始生命值');
  assert.equal(C.bandLines(reg.bands.band_copy, g).hp, null, '夕\'s did not change');
  assert.equal(C.bandLines(reg.bands.band_rich, group('bands-new')).hp, null, 'a new strategy\'s card shows none');
  assert.deepEqual(C.bandLines(reg.bands.band_copy, g).lines[0], '【幻画为真】', 'the 【name】 line first');
});

test('敌人调整 against the data: the four new leaders (their hidden-core variants on the same cards) and the two new 战术特训敌人', () => {
  const s = section('enemies');
  const newBosses = Object.values(reg.bosses).filter((b) => !old.bosses[b.bossId] && !b.hidden).map((b) => b.bossId);
  assert.deepEqual(group('bosses-new').ids.slice().sort(), newBosses.sort());
  assert.deepEqual(group('bosses-new').ids.map((id) => reg.bosses[id].name), ['假想敌：茧', '假想敌：鳍', '假想敌：械', '矩兽']);
  const newTypes = Object.keys(reg.factions.types).filter((k) => !old.factions.types[k]);
  assert.deepEqual(group('types-new').ids.slice().sort(), newTypes.sort());
  assert.deepEqual(group('types-new').ids.map((k) => reg.factions.types[k].name), ['特训敌人·复苏', '特训敌人·致命']);
  assert.deepEqual(s.added.map(([k, id]) => (k === 'type' ? reg.factions.types[id].name : reg.bosses[id].name)),
    ['特训敌人·复苏', '特训敌人·致命', '假想敌：茧', '假想敌：鳍', '假想敌：械', '矩兽'], 'the official 新增 row');
  const rows = C.abilityLines(reg.enemies[reg.bosses.boss_12.enemyKey].abilities);
  assert.deepEqual(rows.filter((r) => r.title).map((r) => r.text), ['隐秘核心'], 'the hidden core heads its lines');
  assert.deepEqual(C.abilityLines(['a', '', { text: 'b', format: 'TITLE' }]), [{ text: 'a', title: false }, { text: 'b', title: true }]);
});

test('card helpers: bond lines (激活所需人数, the plain text), members tier I first, description lines', () => {
  const ursus = C.bondLines(reg.bonds.ursusShip);
  assert.equal(ursus.need, 3);
  assert.equal(ursus.lines.length, 2);
  assert.doesNotMatch(ursus.lines.join(''), /<@/, 'the plain text, as the official log');
  assert.deepEqual(C.splitLines('a\\nb\n\nc'), ['a', 'b', 'c']);
  assert.deepEqual(C.splitLines(null), []);
  const members = C.membersInOrder(reg.bonds.ursusShip.visibleMembers.map((id) => reg.chess[id]));
  assert.deepEqual(members.map((c) => c.tier), [1, 1, 2, 3, 3, 4, 4, 5, 5, 6]);
});

/** Lookups over the 规程 files (the data store in the page). */
const L = {
  bond: (id) => reg.bonds[id] || null, band: (id) => reg.bands[id] || null, boss: (id) => reg.bosses[id] || null,
  enemy: (k) => reg.enemies[k] || null, chess: (id) => reg.chess[id] || null, type: (id) => reg.factions.types[id] || null,
  name: (zh) => zh, m: { bonds: {}, bands: {}, enemies: {}, chars: {}, ui: {} },
};

test('LogArticle: per section its header, the 新增 / 轮替 table and the cards; 初始生命值 lines only on the twelve', () => {
  const v = S.LogArticle({ entry, L });
  const secs = byClass(v, 'pdb-sec');
  assert.deepEqual(secs.map((x) => x.props.id), ['pdb-open-bonds', 'pdb-open-bands', 'pdb-open-enemies'], 'anchors for 快速前往');
  assert.deepEqual(secs.map((x) => textOf(byClass(x, 'pdb-sec__name')[0])), ['盟约调整', '策略调整', '敌人调整']);
  const chips = (sec, cls) => byClass(sec, 'pdb-chip').filter((c) => hasClass(c, cls) === true);
  const out = (sec) => byClass(sec, 'pdb-chip').filter((c) => hasClass(c, 'is-out'));
  assert.equal(byClass(secs[0], 'pdb-chip').length - out(secs[0]).length, 4);
  assert.deepEqual(out(secs[0]).map((c) => textOf(byClass(c, 'pdb-chip__name')[0])), ['拉特兰']);
  assert.equal(byClass(secs[1], 'pdb-chip').length - out(secs[1]).length, 31);
  assert.equal(out(secs[1]).length, 10);
  assert.equal(chips(secs[2], 'pdb-chip--type').length, 2);
  assert.equal(chips(secs[2], 'pdb-chip--boss').length, 4);
  assert.deepEqual(byClass(v, 'pdb-pill').map((p) => textOf(p).trim()), ['- 新增盟约', '- 盟约效果调整', '- 新增策略', '- 策略效果调整', '- 新增领袖', '- 新增战术特训敌人']);
  const cards = (kind) => byClass(v, `pdb-card--${kind}`);
  assert.deepEqual([cards('bond').length, cards('band').length, cards('boss').length, cards('type').length], [12, 47, 4, 2]);
  const first = cards('bond')[0];
  assert.equal(textOf(byClass(first, 'pdb-card__name')[0]), '乌萨斯');
  assert.equal(byClass(first, 'pdb-op').length, 10, 'the members');
  assert.match(textOf(byClass(first, 'pdb-lines')[0]), /^激活所需人数 3/);
  const hpLines = cards('band').filter((c) => /^初始生命值 \d+/.test(textOf(byClass(c, 'pdb-lines')[0])));
  assert.equal(hpLines.length, 12, '初始生命值 only where it changed');
  assert.equal(byClass(cards('boss')[0], 'is-title').length, 1, '隐秘核心 as a heading line');
  assert.match(textOf(v), /条目的文字取自本版本的官方数据/, 'the source line');
});

test('卫戍百科 in 盟约 (§37.406): the official page without its 规程-only blocks, with 盟约\'s own draw line', () => {
  const text = (b) => b.h || b.p || b.li || b.remark || '';
  const sim = C.wikiTab('simulation');
  const reg = C.wikiBlocks(sim, 'regulation').map(text);
  const cov = C.wikiBlocks(sim, 'covenant').map(text);
  assert.ok(reg.some((x) => x.includes('两组随机核心盟约')), '规程 keeps the two groups');
  assert.ok(cov.some((x) => x.startsWith('每局模拟开始时会随机抽取部分盟约')), '盟约 says its own draw');
  assert.ok(!reg.some((x) => x.startsWith('每局模拟开始时会随机抽取部分盟约')), '…which 规程 does not show');
  for (const tab of C.WIKI_TABS) {
    const blocks = C.wikiBlocks(tab, 'covenant');
    assert.ok(blocks[0].h, `${tab.id} still opens on a heading`);
    for (const b of blocks) assert.doesNotMatch(text(b), /规程等级|极速模拟|序列|关键目标|五六阶|个人模拟|两组随机核心盟约/, `${tab.id}: ${text(b).slice(0, 16)}`);
    // 规程 shows the whole official page (nothing of 盟约's own)
    assert.deepEqual(C.wikiBlocks(tab, 'regulation'), tab.blocks.filter((b) => b.only !== 'covenant'));
  }
  assert.deepEqual(C.wikiSections({ blocks: C.wikiBlocks(C.wikiTab('protocol'), 'covenant') }).map((x) => x.name), ['模拟类型', '调度手册', '干员']);
  // the article reads its family
  const v = S.WikiArticle({ tab: sim, family: 'covenant', urlsOf: () => [] });
  assert.equal(v.props['data-family'], 'covenant');
  assert.doesNotMatch(JSON.stringify(v, (k, x) => (k === '__v' || typeof x === 'function' ? undefined : x)), /两组随机核心盟约/);
});

test('WikiArticle: headings, paragraphs with the official highlights, bullets in one list, the pages that are listed', () => {
  const tab = C.wikiTab('simulation');
  const v = S.WikiArticle({ tab, urlsOf: (key) => (key === 'autochess_handbook_2' ? ['/a.webp'] : []) });
  assert.equal(byClass(v, 'pdb-h').length, 4);
  const pics = [...walk(v)].filter((x) => typeof x.type === 'function' && x.type.name === 'GuidePic');
  assert.equal(pics.length, 1, 'a page that is not listed is left out');
  assert.deepEqual(pics[0].props.urls, ['/a.webp']);
  assert.equal(pics[0].props.alt, '盟约激活与叠加', 'the page\'s own title');
  const lists = byClass(v, 'pdb-ul');
  assert.deepEqual(lists.map((l) => [...walk(l)].filter((x) => x.type === 'li').length), [2, 2], 'two lists of two');
  const mint = byClass(v, 'rt-mint');
  assert.ok(mint.length >= 8, 'the highlights are spans');
  assert.equal(textOf(mint[0]), '联合模拟的特定模拟难度可解锁对应的独立模拟规程等级');
  assert.equal(byClass(v, 'pdb-p--note').length, 1, 'the underlined warning');
  assert.match(textOf(v), /配图取自玩法说明的官方页面/);
});

test('the window: a Modal with the 卫戍百科 | 更新日志 switch, × and the tabs; the plate opens it', () => {
  const src = readFileSync(path.join(ROOT, 'public/js/screens/protocolDb.js'), 'utf8');
  assert.match(src, /<\$\{Modal\} open=\$\{true\} onClose=\$\{onClose\} class="pdb"/);
  assert.match(src, /role="tablist" aria-orientation="vertical"/);
  assert.match(src, /data-testid="pdb-wiki"[\s\S]*data-testid="pdb-log"/);
  assert.equal(S.VIEW_PREF, 'pdb.view');
  assert.equal(S.TAB_PREF, 'pdb.tab');
  assert.ok(Modal);
  let opened = 0;
  const plate = S.ProtocolDbPlate({ onOpen: () => { opened++; } });
  assert.equal(plate.props['data-testid'], 'db-plate');
  assert.equal(textOf(byClass(plate, 'hub-db__name')[0]), '协议数据库');
  assert.match(textOf(plate), /PROTOCOL DATABASE/);
  plate.props.onClick();
  const short = S.ProtocolDbPlate({ onOpen: () => { opened++; }, compact: true });
  assert.ok(hasClass(short, 'hub-plate') && hasClass(short, 'hub-plate--db'));
  short.props.onClick();
  assert.equal(opened, 2);
});

test('the lobby: the plate (规程) or the tile (盟约) under 成就统计 and on short screens in the right column, outside 经典界面; the window too', () => {
  const lobby = readFileSync(path.join(ROOT, 'public/js/screens/lobby.js'), 'utf8');
  assert.match(lobby, /<\$\{AchievementCard\} onOpen=\$\{\(\) => setAchOpen\(true\)\} \/>\n\s+\$\{official \? html`<\$\{ProtocolDbPlate\} onOpen=\$\{\(\) => setDbOpen\(true\)\} \/>` : extras \? html`<\$\{HubTile\} icon="book" label=\$\{t\('协议数据库'\)\}/, 'under the 成就统计 card');
  assert.match(lobby, /<\$\{AchievementPlate\}[^\n]*\n\s+\$\{extras \? html`<\$\{ProtocolDbPlate\} compact=\$\{true\} look=\$\{official \? 'regulation' : 'covenant'\}/, 'beside 成就统计\'s short-screen plate');
  assert.match(lobby, /const extras = !classicUi;/, 'every version outside 经典界面 (§37.406)');
  assert.match(lobby, /\$\{dbOpen && extras \? html`<\$\{ProtocolDatabase\}/);
  assert.match(lobby, /useEffect\(\(\) => \{ if \(!extras\) setDbOpen\(false\); \}, \[extras\]\);/, '经典界面 closes it');
  const css = readFileSync(path.join(ROOT, 'public/css/screens/protocol-db.css'), 'utf8');
  assert.match(css, /\.lobby-hub \.hub-plate--db \{ display: none; \}/);
  assert.match(css, /\.lobby-hub \.hub-plate\.hub-plate--db:not\(\[data-look="covenant"\]\) \{/, '盟约 keeps its own white plate');
  assert.match(css, /@media \(max-height: 520px\) \{\n {2}\.lobby-hub \.hub-plate--db \{ display: flex; \}/);
  assert.match(readFileSync(path.join(ROOT, 'public/index.html'), 'utf8'), /href="\/css\/screens\/protocol-db\.css"/);
});
