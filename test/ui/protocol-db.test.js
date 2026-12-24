// test/ui/protocol-db.test.js — 规程's 协议数据库 (§37.403, the owner's recording of 2026-11-30): the contents
// (ui/protocolDb.js: 卫戍百科's four tabs of official text with their 玩法说明 pages, the 序列Ⅰ update log's lists) against
// the data of 第二期下半 (data/) and 规程 (data/versions/act3autochess-v3_1/), the card helpers, and the hook-free views of
// screens/protocolDb.js drawn as vnode trees; the plate's place in the lobby (official look only). 第三期下半's 调整 1.0.1
// (the 2026-12-02 update, PRTS's transcription corrected by the data) against 第三期上半's and 第三期下半's data
// (data/versions/act3autochess-v3_1_1/): its cards, rows, 盟约调整 table, item and enemy, the schema helpers. The browser
// side: test/ui/lobby-hub.e2e.test.js.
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
  garrisons: readJson(`${V}garrisons.json`), items: readJson(`${V}items.json`),
};
const V1 = 'data/versions/act3autochess-v3_1_1/';
const upd = {
  bonds: readJson(`${V1}bonds.json`), bands: readJson(`${V1}bands.json`), bosses: readJson(`${V1}bosses.json`),
  enemies: readJson(`${V1}enemies.json`), chess: readJson(`${V1}chess.json`), factions: readJson(`${V1}factions.json`),
  garrisons: readJson(`${V1}garrisons.json`), items: readJson(`${V1}items.json`),
};
const entry = C.logEntries('act3autochess@V3_1')[0];
const section = (id) => entry.sections.find((s) => s.id === id);
const group = (id) => entry.sections.flatMap((s) => s.groups).find((g) => g.id === id);
const [adjust, openAgain] = C.logEntries('act3autochess@V3_1_1');
const [adjust2, adjustAgain] = C.logEntries('act3autochess@V3_1_2');
const ugroup = (id) => adjust.sections.flatMap((s) => s.groups).find((g) => g.id === id);
/** A version's operators by name (the normal pieces). @param {Record<string, any>} chess */
const byName = (chess) => new Map(Object.values(chess).filter((c) => !c.isGolden).map((c) => [c.name, c]));
const H = '<@autochess.dgreen>';

const EXPAND = new Set(['Summary', 'Chip', 'Card', 'BondCard', 'BandCard', 'BossCard', 'TypeCard', 'Squares', 'RichTextLine',
  'GroupBody', 'Changes', 'ChangeText', 'OpRow', 'OutRow', 'ItemRow', 'EnemyRow', 'MemberTable', 'OpFace', 'BondTags', 'MarkGlyph']);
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

/** Lookups over a version's files (the data store in the page). @param {typeof upd} d */
const lookups = (d) => ({
  bond: (id) => d.bonds[id] || null, band: (id) => d.bands[id] || null, boss: (id) => d.bosses[id] || null,
  enemy: (k) => d.enemies[k] || null, chess: (id) => d.chess[id] || null, garrison: (id) => d.garrisons[id] || null,
  item: (id) => d.items[id] || null, type: (id) => d.factions.types[id] || null,
  name: (zh) => zh, m: { bonds: {}, bands: {}, enemies: {}, chars: {}, ui: {}, items: {} },
});
const U = lookups(upd);

test('调整 1.0.1 helpers: arrowParts marks ↗ / ↘ / ⇒; pairText puts the elite\'s numbers after a slash only where the words agree; traitLines reads garrisons.json', () => {
  assert.deepEqual(C.arrowParts('6% ↗ 20%'), [{ text: '6% ' }, { text: '↗', arrow: 'up' }, { text: ' 20%' }]);
  assert.deepEqual(C.arrowParts('a ↘ b ⇒ c').filter((p) => p.arrow).map((p) => p.arrow), ['down', 'to']);
  assert.deepEqual(C.arrowParts(null), []);
  assert.equal(C.pairText('层数+12', '层数+24'), '层数+12 / +24');
  assert.equal(C.pairText('每叠加5层，攻击力+1%', '每叠加5层，攻击力+2%'), '每叠加5层，攻击力+1% / +2%', 'an equal number stays single');
  assert.equal(C.pairText('同样的话', '同样的话'), '同样的话');
  assert.equal(C.pairText('获得一枚', '获得两枚'), null, 'the words differ (no numbers to pair)');
  assert.equal(C.pairText('层数+1', '层数+1（此干员在整备区也生效）'), null);
  const named = byName(upd.chess);
  const lines = (name, garrison = null) => C.traitLines(named.get(name), U, garrison).map((x) => (x.elite ? `精锐 ${x.text}` : x.text));
  assert.deepEqual(lines('褐果'), ['<售出时>下回合额外获得1 / 2资金']);
  assert.deepEqual(lines('锏'), ['<获得时>自身所属盟约层数+8 / +16（无需激活盟约）', '<战斗中>部署时使自身已激活的盟约层数+8 / +16（每场战斗至多叠加24 / 48层）'],
    'a 特质 of two lines (PRTS: +8 / +16 … 24 / 48层)');
  assert.deepEqual(lines('角峰'), ['<获得时>【谢拉格】层数+1（每次触发后升级，至多叠加8层）'], 'the running number at its start, the elite\'s the same');
  assert.deepEqual(lines('诗怀雅'), ['<获得时>获得一枚“盟约之币”', '精锐 <获得时>获得两枚“盟约之币”'], 'as the data words it (PRTS: 1/2个)');
  assert.deepEqual(lines('镜匠'), ['<休整期结束时>使已激活的附加盟约层数+1', '精锐 <休整期结束时>使已激活的附加盟约层数+1（此干员在整备区也生效）']);
  assert.deepEqual(lines('杰克', 'garrison_249_a'), ['<战斗中>攻击力和生命上限+25% / +50%'], 'the 特质 it gained');
  assert.deepEqual(lines('杰克', 'garrison_nope'), []);
  assert.deepEqual(C.traitLines(null, U), []);
});

test('更新日志: 规程 3.1.0 协议开放 alone, 3.1.1 调整 1.0.1 (2026.12.2) above it, 3.1.2 调整 1.0.2 (2026.12.23) above both; 快速前往 covers every section and list', () => {
  assert.deepEqual(C.logEntries('act3autochess@V3_1'), [entry], '第三期上半: 协议开放 alone, unchanged');
  assert.deepEqual(C.logEntries('act3autochess@V3_1_1').map((e) => [e.id, e.name, e.date]), [['adjust101', '调整 1.0.1', '2026.12.2'], ['open', '协议开放', '2026.11.8']]);
  assert.deepEqual(C.logEntries('act3autochess@V3_1_2').map((e) => [e.id, e.name, e.date]),
    [['adjust102', '调整 1.0.2', '2026.12.23'], ['adjust101', '调整 1.0.1', '2026.12.2'], ['open', '协议开放', '2026.11.8']]);
  assert.equal(adjustAgain, adjust, 'the same 调整 1.0.1 below 1.0.2');
  assert.equal(openAgain, entry, 'the same 协议开放 below it');
  assert.deepEqual(adjust.sections.map((s) => s.name), ['盟约调整', '策略调整', '预设干员调整', '干员特质调整', '装备调整', '敌人出场调整', '模式参数调整'], 'PRTS\'s sections in its order');
  assert.deepEqual(C.logAnchors(adjust).map((a) => [a.id.replace('pdb-adjust101-', ''), a.mark || a.name, a.depth]), [
    ['bonds', '盟约调整', 0],
    ['bands', '策略调整', 0], ['bands-adjust', 'adjust', 1], ['bands-change', 'change', 1],
    ['ops', '预设干员调整', 0], ['ops-new', 'add', 1], ['ops-out', 'out', 1], ['ops-bonds', '盟约调整', 1],
    ['traits', '干员特质调整', 0], ['traits-change', 'change', 1], ['traits-more', 'more', 1], ['traits-adjust', 'adjust', 1],
    ['items', '装备调整', 0], ['items-adjust', 'adjust', 1],
    ['enemies', '敌人出场调整', 0], ['enemies-out', 'remove', 1],
    ['params', '模式参数调整', 0],
  ], 'a list without a head (the bond cards, the plain lines) goes under its section\'s anchor');
  const ids = C.logAnchors(adjust).map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'unique anchors');
  for (const id of ids) assert.match(id, /^[A-Za-z][\w-]*$/, `${id}: a plain id for querySelector`);
  assert.deepEqual(['add', 'more', 'out', 'remove', 'adjust', 'change'].map(S.markWord), ['新增', '增加', '轮替', '移除', '调整', '变更'], 'PRTS\'s words');
  assert.equal(S.markWord('nope'), '');
  const kinds = adjust.sections.flatMap((s) => s.groups).map((g) => g.kind);
  assert.deepEqual([...new Set(kinds)].sort(), ['band', 'bond', 'enemy', 'item', 'members', 'op', 'out', 'text']);
});

test('调整 1.0.2: the official notice\'s four lines under 模式参数调整, with a source line of its own (§37.551)', () => {
  assert.deepEqual(adjust2.sections.map((s) => [s.id, s.name]), [['params', '模式参数调整']]);
  assert.deepEqual(C.logAnchors(adjust2), [{ id: 'pdb-adjust102-params', name: '模式参数调整', mark: null, depth: 0 }]);
  const v = S.LogArticle({ entry: adjust2, L: U });
  assert.deepEqual(byClass(v, 'pdb-sec').map((x) => x.props.id), ['pdb-adjust102-params']);
  for (const line of ['提升绝境模拟第11至15回合敌人的生命值', '提升终极模拟第1至15回合敌人的攻击速度、第3至15回合敌人的移动速度', '下调终极模拟第3至4回合敌人的生命值',
    '提升终极模拟第5至15回合敌人的生命值、第7至15回合敌人的攻击力']) assert.ok(textOf(v).includes(line), line);
  assert.ok(textOf(v).includes(adjust2.src) && !textOf(v).includes('PRTS'), 'the notice is the source, not PRTS');
});

test('调整 1.0.1 against the data (第三期上半 → 第三期下半): the five bonds and four strategies, the operators in and out, the 盟约调整 table, the 特质 rows, the passbook, the enemy', () => {
  // 盟约调整: every bond whose text or numbers changed, in PRTS's order, each with what changed
  const bonds = ugroup('bonds-changed');
  const changedBonds = Object.keys(upd.bonds).filter((id) => reg.bonds[id]
    && (reg.bonds[id].desc !== upd.bonds[id].desc || JSON.stringify(reg.bonds[id].bb) !== JSON.stringify(upd.bonds[id].bb)));
  assert.deepEqual([...bonds.ids].sort(), changedBonds.sort());
  assert.deepEqual(bonds.ids.map((id) => upd.bonds[id].name), ['炎', '叙拉古', '谢拉格', '萨尔贡', '卡西米尔']);
  for (const id of bonds.ids) assert.ok(bonds.changes[id]?.[0]?.lines.length, `${id}: what changed`);
  assert.deepEqual([reg.bonds.yanShip.bb.ex_atk_scale_base, upd.bonds.yanShip.bb.ex_atk_scale_base], [0.06, 0.2], '炎: 6% ↗ 20%');
  // 策略调整: every strategy whose text or 初始生命值 changed — 调整 (unlock, 初始生命值), 变更 (the effect replaced)
  const bandsChanged = Object.keys(upd.bands).filter((id) => reg.bands[id] && (reg.bands[id].desc !== upd.bands[id].desc || reg.bands[id].totalHp !== upd.bands[id].totalHp));
  assert.deepEqual([...ugroup('bands-adjust').ids, ...ugroup('bands-change').ids].sort(), bandsChanged.sort());
  assert.deepEqual(ugroup('bands-adjust').ids.map((id) => upd.bands[id].name), ['引星棘刺', '复奏']);
  assert.deepEqual(ugroup('bands-change').ids.map((id) => upd.bands[id].name), ['裁度', '耶拉']);
  assert.deepEqual([reg.bands.band_bonus.totalHp, upd.bands.band_bonus.totalHp], [24, 18], '复奏: 初始生命值：24 ↘ 18');
  assert.match(reg.bands.band_iberia.desc, /盟约激活人数达到4时解锁/);
  assert.doesNotMatch(upd.bands.band_iberia.desc, /解锁/, '引星棘刺: 取消局内解锁条件');
  assert.match(upd.bands.band_kjerag2.desc, /“不眠雪山”/, '耶拉\'s summon is “不眠雪山” in the data');
  const kjera = ugroup('bands-change').changes.band_kjerag2.flatMap((b) => b.lines).join('\n');
  assert.match(kjera, /“不眠雪山”/);
  assert.doesNotMatch(kjera, /雪山巨人/, 'not PRTS\'s 雪山巨人');
  // 预设干员调整: 新增 = every operator new to the roster, 轮替 = every one gone (its art by charId: its chess id is
  // another operator's in 第三期下半)
  const now = byName(upd.chess);
  const was = byName(reg.chess);
  assert.deepEqual(ugroup('ops-new').rows.map((r) => upd.chess[r.id].name), ['镜匠', '截云', '诗怀雅']);
  assert.deepEqual(ugroup('ops-new').rows.map((r) => upd.chess[r.id].name).sort(), [...now.keys()].filter((n) => !was.has(n)).sort());
  assert.deepEqual(ugroup('ops-out').rows.map(([, n]) => n).sort(), [...was.keys()].filter((n) => !now.has(n)).sort());
  for (const [charId, name, tier] of ugroup('ops-out').rows) {
    assert.deepEqual([was.get(name).charId, was.get(name).tier], [charId, tier], `${name}: its art and tier`);
    assert.ok(!Object.values(upd.chess).some((c) => c.charId === charId), `${name} is not in 第三期下半's data`);
    assert.notEqual(upd.chess[was.get(name).chessId]?.name, name, `${name}'s old chess id is someone else's now`);
  }
  // the 盟约调整 table: every operator whose 盟约 changed, joined and left as the data has them, by tier
  const rows = ugroup('ops-bonds').rows;
  const diff = [...now.values()].filter((c) => was.has(c.name)).map((c) => {
    const o = was.get(c.name);
    return [c.chessId, c.bonds.filter((b) => !o.bonds.includes(b)), o.bonds.filter((b) => !c.bonds.includes(b))];
  }).filter(([, joined, left]) => joined.length || left.length);
  assert.equal(rows.length, 20);
  assert.deepEqual(rows.map((r) => JSON.stringify(r)).sort(), diff.map((r) => JSON.stringify(r)).sort(), 'the whole table');
  const tiers = rows.map(([id]) => upd.chess[id].tier);
  assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b), 'by tier');
  assert.deepEqual([upd.chess.chess_char_4_10_a.name, upd.chess.chess_char_4_10_a.tier], ['归溟幽灵鲨', 4], '归溟幽灵鲨 is Ⅳ (PRTS: Ⅵ)');
  // 干员特质调整: 变更 (a new 特质), 增加 (a 特质 gained), 调整 (a line of what changed), each by tier
  const names = (id) => ugroup(id).rows.map((r) => upd.chess[r.id]?.name);
  assert.deepEqual(names('traits-change'), ['角峰', '褐果', '奥斯塔', '铸铁', '宴', '极光', '忍冬', 'W', '艾丽妮', '老鲤', '隐德来希', '蕾缪安', '锏']);
  assert.deepEqual([upd.chess.chess_char_5_16_a.name, upd.chess.chess_char_5_16_a.tier], ['隐德来希', 5], '隐德来希 is Ⅴ (PRTS: Ⅵ)');
  assert.deepEqual(names('traits-more'), ['杰克', '哈洛德']);
  assert.deepEqual(names('traits-adjust'), ['拉普兰德', '陨星', '拜松', '卡达', '艾丝黛尔', '慕斯', '深靛', '地灵', '折光', '泡泡', '复奏',
    '承曦格雷伊', '黑键', '森蚺', '霍尔海雅', '棘刺', '贝洛内', '焰尾', '冻河', '引星棘刺', '史尔特尔']);
  for (const id of ['traits-change', 'traits-more', 'traits-adjust']) {
    const t = ugroup(id).rows.map((r) => upd.chess[r.id].tier);
    assert.deepEqual(t, [...t].sort((a, b) => a - b), `${id}: by tier`);
  }
  const firstTrait = (d, c) => d.garrisons[c.garrisonIds[0]]?.desc;
  for (const r of [...ugroup('traits-change').rows, ...ugroup('traits-adjust').rows]) {
    const c = upd.chess[r.id];
    assert.notEqual(firstTrait(upd, c), firstTrait(reg, was.get(c.name)), `${c.name}: its 特质 changed`);
  }
  for (const r of ugroup('traits-adjust').rows) assert.match(r.text, /[↗↘⇒]/, `${upd.chess[r.id].name}: a line with a mark`);
  for (const r of ugroup('traits-more').rows) {
    const c = upd.chess[r.id];
    assert.ok(c.garrisonIds.includes(r.garrison) && !was.get(c.name).garrisonIds.includes(r.garrison), `${c.name}: ${r.garrison} is new to it`);
  }
  const line = (id) => ugroup('traits-adjust').rows.find((r) => r.id === id).text;
  assert.match(line('chess_char_2_01_a'), /\+4 \/ \+8 ↘ \+3 \/ \+6/, '折光\'s 层数 as well (PRTS leaves it out)');
  assert.deepEqual([reg.garrisons.garrison_205_a.desc.slice(-2), upd.garrisons.garrison_205_a.desc.slice(-2)], ['+4', '+3']);
  assert.match(line('chess_char_2_14_a'), /灵巧涡轮手套、精准狙击镜或随身身份牌/, '承曦格雷伊\'s items in the data\'s order');
  assert.match(upd.garrisons.garrison_119_a.desc, /灵巧涡轮手套、精准狙击镜或随身身份牌/);
  // 装备调整: 定期存折's starting funds 0 ↗ 1
  const [item] = ugroup('items-adjust').rows;
  assert.equal(upd.items[item.id].name, '定期存折');
  assert.deepEqual([reg.items[item.id].params.value, upd.items[item.id].params.value], [0, 1]);
  // 敌人出场调整: “左手”泰特斯·白杨 out of the draw (its weight 10 → 0)
  const [key] = ugroup('enemies-out').rows;
  assert.equal(upd.enemies[key].name, '“左手”泰特斯·白杨');
  assert.deepEqual([reg.factions.entries[key].weight, upd.factions.entries[key].weight], [10, 0]);
  assert.equal(ugroup('params-lines').rows.length, 6);
});

test('LogArticle of 调整 1.0.1: cards led by what changed, rows with tier, name and 盟约 from the data, the 盟约调整 table, the marks, its own source line', () => {
  const v = S.LogArticle({ entry: adjust, L: U });
  const secs = byClass(v, 'pdb-sec');
  assert.deepEqual(secs.map((x) => x.props.id.replace('pdb-adjust101-', '')), ['bonds', 'bands', 'ops', 'traits', 'items', 'enemies', 'params']);
  assert.equal(byClass(v, 'pdb-sum').length, 0, 'no 新增 / 轮替 table of faces');
  assert.deepEqual(byClass(v, 'pdb-pill').map((p) => textOf(p).trim()), ['调整', '变更', '新增', '轮替', '- 盟约调整', '变更', '增加', '调整', '调整', '移除']);
  const cards = (kind) => byClass(v, `pdb-card--${kind}`);
  assert.deepEqual([cards('bond').length, cards('band').length], [5, 4]);
  assert.equal(byClass(v, 'pdb-chg').length, 9, 'what changed on every card');
  const yan = cards('bond')[0];
  assert.equal(textOf(byClass(yan, 'pdb-card__name')[0]), '炎');
  assert.deepEqual(byClass(yan, 'pdb-chg__head').map(textOf), ['<在场6名不同的【炎】干员>']);
  assert.deepEqual(byClass(yan, 'pdb-arw').map((a) => a.props.class), ['pdb-arw pdb-arw--up', 'pdb-arw pdb-arw--up']);
  assert.match(textOf(byClass(yan, 'pdb-lines')[0]), /^激活所需人数 3/, 'then the data\'s lines');
  assert.equal(byClass(yan, 'pdb-op').length, 10, 'and the members');
  const bonus = cards('band')[1];
  assert.equal(textOf(byClass(bonus, 'pdb-chg__lines')[0]), '初始生命值：24 ↘ 18');
  assert.doesNotMatch(textOf(byClass(bonus, 'pdb-lines')[0]), /^初始生命值 \d/, 'no 初始生命值 line beside it');
  // rows: the new and rotated operators, 36 特质 rows, the passbook, the enemy
  assert.deepEqual(secs.map((s) => byClass(s, 'pdb-row').length), [0, 0, 5, 36, 1, 1, 0]);
  assert.deepEqual(byClass(secs[2], 'pdb-row').filter((r) => hasClass(r, 'is-out')).map((r) => textOf(byClass(r, 'pdb-row__name')[0])), ['矩', '乌有']);
  const row = (id) => byClass(v, 'pdb-row').find((r) => r.props['data-id'] === id);
  const enl = row('chess_char_5_16_a');
  assert.equal(textOf(byClass(enl, 'pdb-row__name')[0]), '隐德来希');
  assert.equal(textOf(byClass(enl, 'pdb-op__tier')[0]), 'V', '隐德来希 at its data tier');
  assert.deepEqual(byClass(enl, 'pdb-tag').map(textOf), ['灵巧', '不屈'], 'its 盟约 from the data');
  assert.deepEqual(byClass(enl, 'pdb-row__text').map(textOf), ['<休整期结束时>使自身已激活的盟约层数+12 / +24']);
  const mirror = row('chess_char_1_20_a');
  assert.deepEqual(byClass(mirror, 'pdb-row__text').map(textOf), ['<休整期结束时>使已激活的附加盟约层数+1', '精锐<休整期结束时>使已激活的附加盟约层数+1（此干员在整备区也生效）']);
  assert.equal(byClass(mirror, 'pdb-elite').length, 1, 'the elite\'s own line marked');
  const refr = row('chess_char_2_01_a');
  assert.deepEqual(byClass(refr, 'pdb-arw').map((a) => a.props.class.split('--')[1]), ['to', 'down']);
  assert.equal(textOf(byClass(row('chess_item_3_15_e_a'), 'pdb-row__name')[0]), '定期存折');
  assert.equal(textOf(byClass(row('chess_item_3_15_e_a'), 'pdb-op__tier')[0]), 'III');
  assert.ok(hasClass(row('enemy_1104_lfkght_3'), 'is-out'));
  // the 盟约调整 table: a head and 20 rows, tiers and names from the data
  const trs = [...walk(byClass(secs[2], 'pdb-tbl')[0])].filter((x) => x.type === 'tr');
  assert.equal(trs.length, 21);
  const ghost = trs.find((tr) => tr.props['data-id'] === 'chess_char_4_10_a');
  assert.deepEqual([textOf(byClass(ghost, 'pdb-tbl__tier')[0]), textOf(byClass(ghost, 'pdb-tbl__who')[0])], ['IV', '归溟幽灵鲨']);
  assert.deepEqual(byClass(ghost, 'pdb-tag').map(textOf), ['不屈'], 'the bond it left');
  const seafoam = trs.find((tr) => tr.props['data-id'] === 'chess_char_3_04_a');
  assert.deepEqual(byClass(seafoam, 'pdb-tag').map(textOf), ['灵巧', '不屈'], '海沫: 灵巧 in, 不屈 out');
  assert.equal(byClass(secs[6], 'pdb-lines')[0].props.children.length, 6, 'the six plain lines');
  assert.match(textOf(v), /各项调整的说明取自 PRTS 整理的更新记录/, 'its own source line');
  assert.doesNotMatch(textOf(v), /条目的文字取自本版本的官方数据/);
});

test('协议开放 under 第三期下半: every list of the 11-08 entry still finds its records in that version\'s data', () => {
  const v = S.LogArticle({ entry: openAgain, L: U });
  const cards = (kind) => byClass(v, `pdb-card--${kind}`);
  assert.deepEqual([cards('bond').length, cards('band').length, cards('boss').length, cards('type').length], [12, 47, 4, 2]);
  assert.equal(byClass(v, 'pdb-chg').length, 0, 'no changes on its cards');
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
