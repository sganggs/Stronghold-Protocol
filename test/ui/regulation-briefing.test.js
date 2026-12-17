// 规程 INFO_CHECK is a two-column briefing. Every other family keeps screens/briefing.js's column.
// The preview is the stage's own cells until a manifest lists a picture (ui/stagePreview.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

globalThis.fetch = async (url) => {
  const name = String(url).split('/').pop();
  try {
    const body = readFileSync(path.join(ROOT, 'data', name), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(body) };
  } catch {
    return { ok: false, status: 404, json: async () => ({}) };
  }
};

const { regulationBriefingLayout, RegulationBriefing } = await import('../../public/js/ui/regulationBriefing.js');
const { MatchBondGroups, MatchBondRow, BannedByBond, BannedThumb, BannedOperators, BondLackTag, RegulationHead, matchInfoModel } = await import('../../public/js/ui/matchInfo.js');
const { MatchEnemies } = await import('../../public/js/ui/matchEnemies.js');
const { StagePreview, StageMap, stagePreviewChoice, stagePreviewCells, stagePreviewKeys, STAGE_PREVIEW_CROP, STAGE_PREVIEW_ZOOM } = await import('../../public/js/ui/stagePreview.js');
const { Img, RichText } = await import('../../public/js/ui/gameComponents.js');
const { Tooltip } = await import('../../public/js/ui/components.js');
const { getVersionData } = await import('../../server/data.js');
const { GameData } = await import('../../server/match/gamedata.js');
const { bannedChessForBonds } = await import('../../server/match/pool.js');

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  if (typeof v.type === 'function' && !v.props?.children) return;
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);
const textOf = (v) => Array.isArray(v) ? v.map(textOf).join('')
  : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? textOf(v.props?.children) : '';

test('regulationBriefingLayout is the version family, not a bond id', () => {
  assert.equal(regulationBriefingLayout({ version: { family: 'regulation' } }), true);
  assert.equal(regulationBriefingLayout({ version: { family: 'regulation', id: 'act3autochess@V3_1' } }), true);
  assert.equal(regulationBriefingLayout(null), false);
  assert.equal(regulationBriefingLayout({}), false);
  assert.equal(regulationBriefingLayout({ version: { family: 'covenant' } }), false);
  assert.equal(regulationBriefingLayout({ version: null }), false);
  const brief = read('public/js/screens/briefing.js');
  assert.match(brief, /regulationBriefingLayout\(gd\.config\)/);
  assert.match(brief, /<section class="brief-sec brief-sec--enemy" style="--i:1">\s*<\$\{MatchEnemies\} pub=\$\{pub\} gd=\$\{gd\} \/>\s*<\/section>/);
  assert.doesNotMatch(brief, /enemyIconUrl|factionIconUrl|brief-boss|brief-faction/);
  assert.doesNotMatch(brief, /brief-legend|brief-banned|function BondRow|bannedPerBond|disabledBondSets/);
});

test('the 规程 screen is two columns and asks for the cell preview', () => {
  const pub = { modeId: 'mode_single_normal', stageId: 'act3autochess_m01', bossId: null, factions: [], setupRevision: 0 };
  const gd = {
    config: { version: { family: 'regulation' }, modes: { mode_single_normal: { stages: ['act3autochess_m01'] } } },
    m: { ui: {} },
    stage: () => null,
    list: () => [],
  };
  const info = matchInfoModel(pub, { bonds: [], chess: () => null });
  const me = { playerId: 'p', ready: false, name: '博士' };
  const tree = RegulationBriefing({
    pub, gd, room: null, solo: true, info, players: [me], me, readyN: 0, myId: 'p',
    exit: false, setExit() {}, busy: false, bondId: null, setBondId() {}, ready() {}, pickGroup() {}, priv: null,
  });
  assert.equal(tree.props['data-layout'], 'regulation');
  assert.ok(hasClass(tree, 'brief--reg'));
  const nodes = [...walk(tree)];
  assert.ok(nodes.some((v) => hasClass(v, 'brief__scroll')));
  assert.ok(nodes.some((v) => hasClass(v, 'brief__side')));
  assert.equal(nodes.some((v) => hasClass(v, 'brief__main')), false);
  const preview = nodes.find((v) => v.type === StagePreview);
  assert.equal(preview.props.choice.kind, 'cells');
  assert.equal(preview.props.choice.assumed, true);
  assert.equal(preview.props.pool, '战场固定');
  const enemies = nodes.find((v) => v.type === MatchEnemies);
  assert.equal(enemies.props.layout, 'regulation');
  assert.match(textOf(nodes.find((v) => hasClass(v, 'brief-go'))), /准备就绪/);
});

test('规程 leader shows the name only; the round, abilities and battlefield stay on a tap', () => {
  const pub = { modeId: 'm', bossId: 'b', stageId: 's', factions: ['element'], lastRound: 15 };
  const gd = {
    config: { modes: { m: { stages: ['s', 's2'], bossRound: 15 } } },
    boss: () => ({ name: '鳍', enemyKey: 'e', abilities: ['技能甲', '技能乙'] }),
    enemy: () => ({ name: '鳍' }),
    stage: () => ({ name: '沙地' }),
    factions: { types: { element: { name: '元素', desc: '说明', icon: 'element' } } },
    m: {},
  };
  const reg = MatchEnemies({ pub, gd, layout: 'regulation' });
  const face = [...walk(reg)].find((v) => hasClass(v, 'reg-boss'));
  assert.ok(face);
  assert.match(textOf(face), /敌方领袖/);
  assert.match(textOf([...walk(face)].find((v) => hasClass(v, 'brief-boss__name'))), /鳍/);
  const textCol = [...walk(face)].find((v) => hasClass(v, 'brief-boss__text'));
  assert.equal([...walk(textCol)].some((v) => hasClass(v, 'brief-boss__abil') || hasClass(v, 'reg-boss__abil')), false);
  const tip = [...walk(reg)].find((v) => v.type === Tooltip && v.props.tipClass === 'reg-boss__tip');
  assert.equal(tip.props.tap, true);
  const rich = [...walk(tip.props.text)].filter((v) => v.type === RichText);
  assert.deepEqual(rich.map((v) => v.props.text), ['技能甲', '技能乙']);
  assert.match(textOf(tip.props.text), /最终攻势/);
  assert.match(textOf(tip.props.text), /沙地/);
  assert.match(textOf(tip.props.text), /战场随机（共2张）/);
  assert.ok([...walk(face)].some((v) => hasClass(v, 'sr-only') && [...walk(v)].some((x) => x.type === RichText)));
  const faction = [...walk(reg)].find((v) => hasClass(v, 'brief-faction'));
  assert.equal(faction.props['data-faction'], 'element');
  const plain = MatchEnemies({ pub, gd });
  assert.ok([...walk(plain)].some((v) => hasClass(v, 'brief-boss__abil')));
  assert.equal([...walk(plain)].some((v) => hasClass(v, 'reg-boss')), false);
  assert.match(textOf(plain), /本局遭遇敌方/);
});

function bondModel() {
  const bond = (bondId, members, core = true) => ({ bondId, name: bondId, isCore: core, thresholds: [1, 2], visibleMembers: members });
  const core = [bond('sargon', ['a', 'b']), bond('yan', ['b'])];
  const addon = [bond('extra', ['c'], false)];
  return {
    regulation: true,
    choice: { groups: [['sargon'], ['yan']], picked: null },
    core, addon, bonds: [...core, ...addon],
    banned: ['a', 'c', 'b', 'z'],
    perBond: new Map([['sargon', 2], ['yan', 1], ['extra', 1]]),
    stateOf: () => null,
    sets: { drawn: new Set(), off: new Set() },
    diyBanned: [],
  };
}

test('规程 groups share one header; the covenant groups do not', () => {
  const model = bondModel();
  const open = MatchBondGroups({ model, panels: true, onPick() {}, onBond() {} });
  assert.equal([...walk(open)].filter((v) => v.type === RegulationHead).length, 1);
  assert.equal([...walk(open)].filter((v) => hasClass(v, 'reg-group')).length, 2);
  const rows = [...walk(open)].filter((v) => v.type === MatchBondRow);
  assert.ok(rows.length >= 2);
  assert.ok(rows.every((row) => row.props.head === false));
  // a settled choice outside the briefing (the draft's 本局信息): the ordinary row
  const settled = MatchBondGroups({ model: { ...model, choice: { ...model.choice, picked: 0 } }, panels: true, onPick() {}, onBond() {} });
  assert.equal(settled.type, MatchBondRow);
  assert.equal(settled.props.head.type, RegulationHead);
  const plain = MatchBondGroups({ model, onPick() {}, onBond() {} });
  assert.equal([...walk(plain)].some((v) => v.type === RegulationHead), false);
  assert.equal([...walk(plain)].filter((v) => v.type === MatchBondRow)[0].props.head, undefined);
});

test('the briefing (choosing): group 1 lit with ACTIVATED, the other one switch over the whole group, locked when ready', () => {
  const model = bondModel();
  const picks = [];
  const lit = { ...model, choice: { ...model.choice, picked: 0 } };
  const view = MatchBondGroups({ model: lit, panels: true, choosing: true, onPick: (i) => picks.push(i), onBond() {} });
  const groups = [...walk(view)].filter((v) => hasClass(v, 'reg-group'));
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((g) => hasClass(g, 'is-on')), [true, false]);
  assert.equal([...walk(groups[0])].filter((v) => hasClass(v, 'reg-group__done')).length, 1);
  assert.equal([...walk(groups[1])].filter((v) => hasClass(v, 'reg-group__done')).length, 0);
  const btn = (g) => [...walk(g)].find((v) => hasClass(v, 'reg-group__pick'));
  // the active group's switch is pressed and off (its discs keep their cards), the other's switches to it
  assert.equal(btn(groups[0]).props['aria-pressed'], 'true');
  assert.equal(btn(groups[0]).props.disabled, true);
  assert.equal(btn(groups[1]).props['aria-pressed'], 'false');
  assert.equal(btn(groups[1]).props.disabled, false);
  btn(groups[1]).props.onClick();
  assert.deepEqual(picks, [1]);
  const rowOf = (g) => [...walk(g)].find((v) => v.type === MatchBondRow);
  assert.equal(typeof rowOf(groups[0]).props.onBond, 'function');
  assert.equal(rowOf(groups[1]).props.onBond, null);
  // switched: the lit box moves; ready (disabled): no switch at all
  const switched = MatchBondGroups({ model: { ...model, choice: { ...model.choice, picked: 1 } }, panels: true, choosing: true, onPick() {}, onBond() {} });
  assert.deepEqual([...walk(switched)].filter((v) => hasClass(v, 'reg-group')).map((g) => hasClass(g, 'is-on')), [false, true]);
  const ready = MatchBondGroups({ model: lit, panels: true, choosing: true, disabled: true, onPick() {}, onBond() {} });
  assert.ok([...walk(ready)].filter((v) => hasClass(v, 'reg-group__pick')).every((b) => b.props.disabled === true));
});

test('BannedByBond groups operators by bond and repeats one who is in two', () => {
  // every bond greyed here (drawn): each one that lost members gets a group
  const view = BannedByBond({ model: { ...bondModel(), stateOf: () => 'drawn' }, onBond() {} });
  const groups = [...walk(view)].filter((v) => hasClass(v, 'reg-banned__group'));
  assert.deepEqual(groups.map((v) => v.props['data-bond']), ['sargon', 'yan', 'extra']);
  const thumbs = (node) => [...walk(node)].filter((v) => v.type === BannedThumb).map((v) => v.props.id);
  assert.deepEqual(thumbs(groups[0]), ['a', 'b']);
  assert.deepEqual(thumbs(groups[1]), ['b']);
  assert.deepEqual(thumbs(groups[2]), ['c']);
  const rest = [...walk(view)].find((v) => v.props?.['data-testid'] === 'banned-rest');
  assert.deepEqual(thumbs(rest), ['z']);
  const empty = BannedByBond({ model: { ...bondModel(), banned: [], perBond: new Map() } });
  assert.match(textOf(empty), /本局没有禁用干员/);
});

test('BannedByBond: a lit bond lists nobody; an operator banned through a greyed core is not shown under its lit add-on', () => {
  // the official briefing (recording BV1hmWL6fEmQ) and the owner, 2026-11-30: 「没灰的一定不会有人被ban」 — in the list too
  const model = { ...bondModel(), stateOf: (id) => (id === 'sargon' ? 'drawn' : null) };
  const view = BannedByBond({ model, onBond() {} });
  const groups = [...walk(view)].filter((v) => hasClass(v, 'reg-banned__group'));
  assert.deepEqual(groups.map((v) => v.props['data-bond']), ['sargon'], 'yan and extra are lit: no group');
  const thumbs = (node) => [...walk(node)].filter((v) => v.type === BannedThumb).map((v) => v.props.id);
  assert.deepEqual(thumbs(groups[0]), ['a', 'b']);
  const rest = [...walk(view)].find((v) => v.props?.['data-testid'] === 'banned-rest');
  assert.deepEqual(thumbs(rest), ['c', 'z'], 'banned under no greyed bond: the headerless rest');
  // nothing greyed: no groups at all, every banned operator in the rest
  const none = BannedByBond({ model: { ...bondModel(), stateOf: () => null }, onBond() {} });
  assert.equal([...walk(none)].filter((v) => hasClass(v, 'reg-banned__group')).length, 0);
});

test('the recorded co-op 终极 draw: 初雪 is banned and shown under grey 谢拉格 only; no lit bond shows a banned member (§37.396)', () => {
  // recording BV1hmWL6fEmQ 1:20 (the same draw as test/match/bond-groups.test.js): five cores and five add-ons grey. The
  // core-priority ban (§37.211) takes 初雪 (谢拉格 + 协防干员), 灵知 (谢拉格 + 迅捷) … with their add-ons lit; the official briefing
  // lists them under 谢拉格 and marks no lit bond. The owner, 2026-11-30, saw ours mark lit add-ons in co-op (red ring,
  // 「N 名干员无法出现」 and the list).
  const data = getVersionData('act3autochess@V3_1');
  const gd = new GameData(data, 'mode_multi_abyss');
  const drawn = ['victoriaShip', 'kjeragShip', 'siracusaShip', 'ursusShip', 'iberiaShip', 'preciShip', 'skillfulShip', 'visiShip', 'indomShip', 'arcaneShip'];
  const bannedChess = bannedChessForBonds(gd, drawn, []);
  const pub = { modeId: 'mode_multi_abyss', bondDraw: 'regulation', drawnDisabledBonds: drawn, disabledBonds: drawn, bannedChess };
  const model = matchInfoModel(pub, { bonds: Object.values(data.bonds), chess: (id) => data.chess[id] || null });
  const litAddOn = (id) => data.chess[id].bonds.filter((b) => !data.bonds[b].isCore && !drawn.includes(b));
  assert.ok(bannedChess.includes('chess_char_3_09_a'), '初雪 is banned');
  assert.deepEqual(litAddOn('chess_char_3_09_a'), ['emptyShip'], 'with 协防干员 lit');
  const throughCore = bannedChess.filter((id) => litAddOn(id).length);
  assert.ok(throughCore.length >= 5, 'members of lit add-ons are banned through their grey cores');
  // the counts: greyed bonds only
  assert.ok([...model.perBond.keys()].every((id) => drawn.includes(id)));
  assert.ok(model.perBond.get('kjeragShip') >= 9);
  // the rows: every lit disc is the plain name with no list beside it
  for (const [row, list] of [['核心盟约', model.core], ['附加盟约', model.addon]]) {
    const view = MatchBondRow({ title: row, micro: '', bonds: list, model });
    for (const b of list.filter((x) => !drawn.includes(x.bondId))) {
      const tip = [...walk(view)].find((v) => v.type === Tooltip && v.key === b.bondId);
      assert.deepEqual([tip.props.text, tip.props.aside], [b.name, null], `${b.name}: lit, nothing banned shown`);
    }
    assert.equal([...walk(view)].some((v) => hasClass(v, 'is-partial')), false);
  }
  // the 本局禁用干员 list: 初雪 under 谢拉格, 协防干员 has no group
  const view = BannedByBond({ model, onBond() {} });
  const groups = [...walk(view)].filter((v) => hasClass(v, 'reg-banned__group'));
  assert.ok(groups.every((g) => drawn.includes(g.props['data-bond'])));
  const kjerag = groups.find((g) => g.props['data-bond'] === 'kjeragShip');
  assert.ok([...walk(kjerag)].some((v) => v.type === BannedThumb && v.props.id === 'chess_char_3_09_a'));
  assert.equal([...walk(view)].some((v) => v.props?.['data-testid'] === 'banned-rest'), false, 'every banned operator sits under a grey bond');
});

test('标准 / 极速 / 规程等级1–4: the operators of the mode\'s fixed inactive bonds are not in this mode — no untitled wall of grey portraits, no count, no in-game chip (player report 2026-12-17, §37.525)', () => {
  // the report: co-op 标准模拟 on 第三期上半 listed ~35 banned operators, ~27 of them in the headerless last group — the members
  // of the 8 bonds the mode never loads (egirShip, kazimierzShip …), which its briefing does not show either
  for (const [version, modeId, solo] of [['act3autochess@V3_1', 'mode_multi_funny', false], ['act3autochess@V3_1_1', 'mode_single_1', true], ['act3autochess@V3_1', 'mode_single_funny', true]]) {
    const data = getVersionData(version);
    const gd = new GameData(data, modeId);
    const mode = data.config.modes[modeId];
    const staticOff = [...gd.modeInactiveBonds];
    assert.equal(staticOff.length, 8, `${version} ${modeId}: the mode's fixed inactive bonds`);
    const drawn = ['preciShip', 'auxShip'].filter((b) => data.bonds[b]);   // two grey add-ons, as the report's 迅捷 / 远见
    const bannedChess = bannedChessForBonds(gd, drawn, staticOff);
    const pub = { modeId, bondDraw: 'regulation', drawnDisabledBonds: drawn, disabledBonds: [...drawn, ...staticOff], bannedChess };
    const model = matchInfoModel(pub, { bonds: Object.values(data.bonds), chess: (id) => data.chess[id] || null, mode });
    const offSet = new Set(staticOff);
    const onlyStatic = bannedChess.filter((id) => gd.bondsExclude(data.chess[id], offSet));
    assert.ok(onlyStatic.length >= 20, `${modeId}: ${onlyStatic.length} operators of the inactive bonds`);
    assert.deepEqual([...model.absent].sort(), [...onlyStatic].sort(), 'absent = left out by the inactive bonds alone (the server rule)');
    assert.deepEqual(model.shownBanned, model.banned.filter((id) => !model.absent.has(id)));
    assert.deepEqual(model.banned.length, bannedChess.length, 'the popups still mark every banned operator');
    // the briefing: every shown ban sits under a grey (drawn) bond; no untitled rest; no inactive bond anywhere
    const view = BannedByBond({ model, onBond() {} });
    const groups = [...walk(view)].filter((v) => hasClass(v, 'reg-banned__group'));
    assert.ok(groups.length > 0 && groups.every((g) => drawn.includes(g.props['data-bond'])), solo ? 'solo' : 'co-op');
    assert.equal([...walk(view)].some((v) => v.props?.['data-testid'] === 'banned-rest'), false, 'no headerless wall');
    const shownIds = new Set([...walk(view)].filter((v) => v.type === BannedThumb).map((v) => v.props.id));
    assert.ok([...shownIds].every((id) => !model.absent.has(id)));
    assert.ok([...model.perBond.keys()].every((id) => drawn.includes(id)), 'counts for the grey bonds the briefing shows');
    for (const b of drawn) assert.equal(model.perBond.get(b), (data.bonds[b].visibleMembers || []).filter((id) => model.shownBanned.includes(id)).length);
    // the strategy draft's 本局信息 dialog: its flat grid and count
    const flat = BannedOperators({ model });
    const flatIds = [...walk(flat)].filter((v) => v.props?.kind === 'chess').map((v) => v.props.id);
    assert.deepEqual(flatIds, model.shownBanned);
    assert.equal(textOf([...walk(flat)].find((v) => hasClass(v, 'brief-banned__n'))), String(model.shownBanned.length));
  }
  // a mode without fixed inactive bonds is unchanged: nothing absent
  const data = getVersionData('act3autochess@V3_1');
  const gd = new GameData(data, 'mode_multi_abyss');
  const drawn = ['victoriaShip', 'preciShip'];
  const pub = { modeId: 'mode_multi_abyss', bondDraw: 'regulation', drawnDisabledBonds: drawn, disabledBonds: drawn, bannedChess: bannedChessForBonds(gd, drawn, []) };
  const model = matchInfoModel(pub, { bonds: Object.values(data.bonds), chess: (id) => data.chess[id] || null, mode: data.config.modes.mode_multi_abyss });
  assert.deepEqual([model.absent.size, model.shownBanned], [0, model.banned]);
});

test('a banned operator is the official grey portrait with the 禁用 corner; a drawn bond keeps its 阵容不完整 corner (round 83)', () => {
  // the operator: UnitThumb dimmed, the uthumb--banned look, the corner badge (no local art in the tests: the CSS fold)
  const thumb = BannedThumb({ id: 'a' });
  assert.equal(thumb.type?.name, 'UnitThumb');
  assert.equal(thumb.props.id, 'a');
  assert.equal(thumb.props.dim, true);
  assert.equal(thumb.props.class, 'uthumb--banned');
  assert.ok(hasClass(thumb.props.badge, 'uthumb__ban'));
  // the group disc: the drawn set's official corner (BondLackTag) instead of the ✕; a bond the mode never activates keeps the ✕
  const model = { ...bondModel(), stateOf: (id) => (id === 'sargon' ? 'drawn' : id === 'extra' ? 'off' : null) };
  const view = BannedByBond({ model, onBond() {} });
  const discs = [...walk(view)].filter((v) => v.type?.name === 'BondDisc');
  const byName = Object.fromEntries(discs.map((d) => [d.props.name, d.props]));
  assert.equal(byName.sargon.tag?.type, BondLackTag);
  assert.equal(byName.sargon.cross, false);
  assert.equal(byName.extra.cross, true);
  assert.equal(byName.extra.tag, null);
  assert.equal(byName.yan, undefined, 'yan is lit: no group of its own (the official list, §37.387)');
  // no tier is reached before the match (§37.340 review): no disc carries one
  assert.deepEqual(discs.map((d) => d.props.tier), discs.map(() => undefined));
  // the CSS: portraits at the official proportions (rows of at most 7), tier mark bottom-left, the corner on the top-right
  const css = readFileSync(path.join(ROOT, 'public/css/screens/briefing.css'), 'utf8');
  assert.match(css, /--ban-ut: 1\.3rem/);
  assert.match(css, /max-width: calc\(7 \* var\(--ban-ut\)/);
  assert.match(css, /\.reg-banned \.uthumb\.uthumb--banned \.uthumb__tier \{ top: auto; bottom:/);
  assert.match(css, /\.uthumb__ban \{[^}]*top: 1px; right: 1px; width: 34%/);
});

test('the preview is the stage cells until a manifest lists a picture', () => {
  assert.deepEqual({ ...STAGE_PREVIEW_CROP }, { r0: 7, r1: 12, c0: 0, c1: 10 });
  assert.equal(STAGE_PREVIEW_ZOOM, 'dialog');
  assert.deepEqual(stagePreviewKeys('act3autochess_m01'), [
    'stagePreview/act3autochess_m01', 'mapPreview/act3autochess_m01', 'stageMap/act3autochess_m01',
  ]);
  assert.deepEqual(stagePreviewCells(null), []);
  assert.deepEqual(stagePreviewCells({}), []);
  const stage = {
    tiles: {
      r: { buildable: 'MELEE', height: 'LOW' },
      S: { tileKey: 'tile_start' },
      i: { special: 'infect', buildable: 'NONE' },
      z: { special: 'speedup', buildable: 'MELEE' },
    },
    rows: Array.from({ length: 19 }, () => 'r'.repeat(21)),
  };
  stage.rows[6] = stage.rows[6].slice(0, 2) + 'S' + stage.rows[6].slice(3);
  stage.rows[9] = stage.rows[9].slice(0, 2) + 'S' + stage.rows[9].slice(3);
  stage.rows[10] = stage.rows[10].slice(0, 6) + 'i' + stage.rows[10].slice(7);
  stage.rows[8] = stage.rows[8].slice(0, 7) + 'z' + stage.rows[8].slice(8);
  stage.rows[11] = 'rr';
  const cells = stagePreviewCells(stage);
  assert.equal(cells.length, 66);
  assert.equal(cells[0].row, 12, 'the far row is the top of the thumbnail (row 0 is the bottom of the stage)');
  assert.equal(cells[0].col, 0);
  assert.equal(cells.at(-1).row, 7);
  assert.equal(cells.at(-1).col, 10);
  assert.equal(cells.some((c) => c.row === 6), false);
  assert.equal(cells.find((c) => c.row === 9 && c.col === 2).kind, 'gate');
  assert.equal(cells.find((c) => c.row === 10 && c.col === 6).kind, 'infect');
  const speed = cells.find((c) => c.row === 8 && c.col === 7);
  assert.equal(speed.special, 'speedup');
  assert.equal(speed.kind, 'floor');
  assert.equal(cells.find((c) => c.row === 11 && c.col === 10).kind, 'void');
  const map = StageMap({ stage, choice: { kind: 'cells', assumed: true } });
  assert.equal(map.props['data-preview'], 'cells');
  assert.equal(map.props['data-assumed'], 'true');
  const painted = [...walk(map)].find((v) => v.props?.['data-special'] === 'speedup');
  assert.match(painted.props.class, /reg-map__cell--speedup/);
  assert.match(painted.props.class, /ff-tile--floor/);
  assert.doesNotMatch(painted.props.class, /(^|\s)ff-tile(\s|$)/);
  const picture = StageMap({ stage: null, choice: { kind: 'picture', url: '/m.png', key: 'stagePreview/x' } });
  assert.equal(picture.props['data-preview'], 'picture');
  assert.equal(picture.props['data-assumed'], undefined);
  assert.equal([...walk(picture)].find((v) => v.type === Img).props.src, '/m.png');
  const assets = JSON.parse(read('data/assets.json'));
  // data/local-assets.json is git-ignored (CI has none): then only data/assets.json is checked
  const local = existsSync(path.join(ROOT, 'data/local-assets.json')) ? JSON.parse(read('data/local-assets.json')) : { groups: {} };
  const src = { ui: assets.ui, localGroups: local.groups };
  for (const id of ['act3autochess_m01', 'act2autochess_m01']) {
    assert.deepEqual(stagePreviewChoice(src, id), { kind: 'cells', assumed: true });
  }
  assert.deepEqual(
    stagePreviewChoice({ ui: { 'stagePreview/act3autochess_m01': '/x.png' }, localGroups: {} }, 'act3autochess_m01'),
    { kind: 'picture', url: '/x.png', key: 'stagePreview/act3autochess_m01' },
  );
  assert.deepEqual(
    stagePreviewChoice({ ui: {}, localGroups: { 'ui/stagePreview': { act3autochess_m01: { path: '/local.png' } } } }, 'act3autochess_m01'),
    { kind: 'picture', url: '/local.png', key: 'ui/stagePreview/act3autochess_m01' },
  );
  const srcJs = read('public/js/ui/stagePreview.js');
  assert.match(srcJs, /name="search"/);
  assert.match(srcJs, /<\$\{Modal\}/);
});
