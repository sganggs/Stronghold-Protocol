// test/ui/regulation-lobby.test.js — 规程's official lobby screens (§37.397–§37.399, the owner's recordings of
// 2026-11-30) and 设置「经典界面」: 请选择模拟难度 (screens/lobby.js RegulationProtocol: the rows 规程等级 20 → 1 / 终极 →
// 标准 with the chosen one's banner and 「当前选择」, the rows above it grey, a radio group; the bottom bar with this
// remake's facts; the start plate's labels; the room's read-only and 确认 uses), the bottom-right 个人模拟 | 联合模拟
// switch and its slabs (RegulationEntries), 搜寻队友's AI teammates (fillAiSeats), the 物资调配处 plate and the 规程
// banner of 成就统计 — each only in 规程 and outside 经典界面. Hook-free views drawn as vnode trees with 规程's config
// loaded (the browser side: test/ui/lobby-hub.e2e.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (rel) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const config = readJson('data/versions/act3autochess-v3_1/config.json');
const { data } = await import('../../public/js/data.js');
data.setContent({ id: 'regulation-lobby-test', values: { config } });
const { ProtocolSelect, RegulationProtocol, RegulationEntries, regRows, fillAiSeats, SIM_KIND_PREF } = await import('../../public/js/screens/lobby.js');
const { RegSimSwitch, RegSlab, RegModeGlyph, HOLO_SET } = await import('../../public/js/ui/regulationLobby.js');
const { ladderModes, offeredDifficulties } = await import('../../public/js/versions.js');
const { Modal } = await import('../../public/js/ui/components.js');
const { DIFFICULTIES, MAX_SEATS, ERR } = await import('../../shared/constants.js');

const EXPAND = new Set(['BackPlate', 'LadderList', 'RegSimSwitch', 'RegSlab', 'RegModeGlyph', 'RegCrosshair', 'ModeChoiceIcon']);
function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  if (typeof v.type === 'function' && EXPAND.has(v.type.name)) { yield* walk(v.type(v.props)); return; }
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);
const find = (tree, pred) => [...walk(tree)].filter(pred);
const byClass = (tree, c) => find(tree, (v) => hasClass(v, c));
const byTestId = (tree, id) => find(tree, (v) => v.props?.['data-testid'] === id);
const textOf = (v) => (v == null || typeof v === 'boolean' ? '' : typeof v !== 'object' ? String(v) : Array.isArray(v) ? v.map(textOf).join('') : textOf(v.props?.children));
const LOBBY = readFileSync(path.join(ROOT, 'public/js/screens/lobby.js'), 'utf8');
const ROOM = readFileSync(path.join(ROOT, 'public/js/screens/room.js'), 'utf8');
const STATS = readFileSync(path.join(ROOT, 'public/js/screens/stats.js'), 'utf8');
const SETTINGS = readFileSync(path.join(ROOT, 'public/js/ui/settings.js'), 'utf8');
const CSS = readFileSync(path.join(ROOT, 'public/css/screens/lobby.css'), 'utf8');

const ladder = ladderModes(config, 'solo');
const levels = ladder.filter((m) => DIFFICULTIES.includes(m.difficulty));
const quick = ladder.filter((m) => !DIFFICULTIES.includes(m.difficulty));
const picker = (props) => RegulationProtocol({
  roomMode: 'solo', difficulty: 'FUNNY', onDifficulty: () => {}, onClose: () => {}, onCreate: () => {}, busy: null, online: true,
  ladder: levels, modeId: 'mode_single_9', onMode: () => {}, season: 'act3autochess', ...props,
});

test('regRows: 独立模拟 lists 规程等级 20 → 1 (极速模拟 after them in a room\'s full ladder), 搜寻队友 终极 → 标准 — no 入门协议', () => {
  const solo = regRows('solo', levels, DIFFICULTIES);
  assert.equal(solo.length, 20);
  assert.deepEqual([solo[0].id, solo[19].id], ['mode_single_20', 'mode_single_1']);
  assert.deepEqual([solo[0].name, solo[19].name, solo[0].code], ['规程等级20', '规程等级1', 'AC-SP-20']);
  assert.deepEqual(solo.map((r) => r.difficulty).filter((d, i, a) => a.indexOf(d) === i), ['ABYSS', 'HARD', 'NORMAL', 'FUNNY'], 'coloured by difficulty, top-down');
  assert.deepEqual([solo[0].color, solo[6].color, solo[12].color, solo[19].color], ['#ff0024', '#e73118', '#e85a1a', '#f6a329']);
  const full = regRows('solo', ladder, DIFFICULTIES);
  assert.equal(full.length, 21);
  assert.deepEqual([full[20].id, full[20].name, full[20].difficulty], ['mode_single_funny', '极速模拟', 'FAST'], '极速模拟 keeps its own glyph and battlefield');
  assert.deepEqual(regRows('solo', quick, DIFFICULTIES).map((r) => r.id), ['mode_single_funny'], 'the 极速模拟 entry: its row alone');
  const coop = regRows('coop', null, offeredDifficulties(config, 'coop'));
  assert.deepEqual(coop.map((r) => r.id), ['ABYSS', 'HARD', 'NORMAL', 'FUNNY']);
  assert.deepEqual(coop.map((r) => r.name), ['终极模拟', '绝境模拟', '险境模拟', '标准模拟']);
  assert.ok(config.modes.mode_training_2 && config.modes.mode_training_2.inScope === false, '入门协议 is in the data, a LOCAL mode out of scope');
  assert.ok(!coop.some((r) => r.id === 'TRAINING' || /入门/.test(r.name)), 'no 入门协议 row: no such room mode here');
});

test('请选择模拟难度: the project Modal, the title, one radio per mode, the chosen banner with 「当前选择」, the rows above it grey', () => {
  const picked = [];
  const v = picker({ onMode: (id) => picked.push(id) });
  assert.equal(v.type, Modal, 'a Modal (focus trap, Esc, focus restored)');
  assert.ok(hasClass(v, 'proto') && hasClass(v, 'proto--reg'), 'the full-screen dialog\'s class (and .modal__box.proto for the older hooks)');
  assert.equal(textOf(byClass(v, 'modal__title')[0]), '请选择模拟难度');
  assert.equal(byClass(v, 'proto-back').length, 1, 'the back plate');
  const body = byTestId(v, 'reg-picker')[0];
  assert.deepEqual([body.props['data-difficulty'], body.props['data-season'], body.props['data-look']], ['HARD', 'act3autochess', 'official']);
  assert.match(body.props.style, /--d-color:#e73118/);
  const list = byTestId(v, 'proto-list')[0];
  assert.equal(list.props.role, 'radiogroup');
  const rows = byClass(v, 'rp-row');
  assert.equal(rows.length, 20);
  const at = rows.findIndex((r) => r.props['data-mode'] === 'mode_single_9');
  assert.equal(at, 11);
  assert.deepEqual(rows.map((r) => r.props['aria-checked']), rows.map((_, i) => (i === at ? 'true' : 'false')));
  assert.deepEqual(rows.map((r) => r.props.tabIndex), rows.map((_, i) => (i === at ? 0 : -1)), 'one tab stop: the chosen row');
  assert.equal(rows[at].props['data-autofocus'], '', 'the chosen row has the focus when the dialog opens');
  assert.deepEqual(rows.map((r) => hasClass(r, 'is-above')), rows.map((_, i) => i < at), 'the harder rows above the chosen one are grey');
  assert.deepEqual(rows.map((r) => byClass(r, 'rp-row__tag').length), rows.map((_, i) => (i === at ? 1 : 0)));
  assert.equal(textOf(byClass(rows[at], 'rp-row__tag')[0]), '当前选择');
  assert.ok(rows.every((r) => find(r, (x) => x.type === RegModeGlyph).length === 1), 'each row its difficulty glyph');
  rows[0].props.onClick();
  assert.deepEqual(picked, ['mode_single_20']);
  // ↑ / ↓ / Home / End choose (a radio group); keys elsewhere do nothing
  const focus = [];
  const key = (i, k) => {
    const e = { key: k, preventDefault: () => {}, currentTarget: { parentElement: { querySelector: (q) => ({ focus: () => focus.push(q) }) } } };
    rows[i].props.onKeyDown(e);
  };
  key(at, 'ArrowUp'); key(at, 'ArrowDown'); key(at, 'Home'); key(at, 'End'); key(at, 'a'); key(0, 'ArrowUp');
  assert.deepEqual(picked, ['mode_single_20', 'mode_single_10', 'mode_single_8', 'mode_single_20', 'mode_single_1']);
  assert.equal(focus.length, 4, 'the new row takes the focus');
});

test('请选择模拟难度\'s bottom bar: the chosen mode\'s glyph and name, its rounds / 隐秘核心 / battlefields / text, never the official 认证获取效率 / 模拟强度', () => {
  const v = picker({ modeId: 'mode_single_9' });
  const bar = byClass(v, 'rp-bar')[0];
  assert.equal(textOf(byClass(bar, 'rp-bar__name')[0]), '规程等级9');
  const info = textOf(byTestId(bar, 'proto-brief-more')[0]);
  assert.match(info, /14/);
  assert.match(info, /\+ 隐秘核心/);
  assert.match(info, /战场随机（共9张）/);
  assert.match(info, /追加更多敌人，解锁时可开放至【险境模拟】/, 'the mode\'s own text');
  assert.doesNotMatch(textOf(v), /认证获取效率|模拟强度|奖杯获取效率/, 'no numbers this remake does not have');
  // 规程等级1 leaves out 8 bonds: the bar names them
  const one = picker({ modeId: 'mode_single_1' });
  assert.match(textOf(byTestId(one, 'proto-off-bonds')[0]), /本模式未载入的盟约：/);
  const off = picker({ modeId: 'mode_single_20' });
  assert.equal(byTestId(off, 'proto-off-bonds').length, 0);
});

test('请选择模拟难度\'s start plate: 开始模拟 (solo), 开始搜寻 (搜寻队友, its AI-teammate note), the room\'s 确认; offline, busy, loading, read-only', () => {
  const made = [];
  const solo = picker({ onCreate: () => made.push('solo') });
  const start = byClass(solo, 'rp-start')[0];
  assert.ok(hasClass(start, 'proto-start'), 'the .proto-start hook of the older tests');
  assert.equal(textOf(byClass(start, 'rp-start__label')[0]), '开始模拟');
  start.props.onClick();
  assert.deepEqual(made, ['solo']);
  const coop = picker({ roomMode: 'coop', ladder: null, modeId: null, difficulty: 'NORMAL', difficulties: DIFFICULTIES, note: '*将以 AI 队友补满空位' });
  assert.equal(textOf(byClass(byClass(coop, 'rp-start')[0], 'rp-start__label')[0]), '开始搜寻');
  assert.equal(textOf(byClass(coop, 'rp-bar__note')[0]), '*将以 AI 队友补满空位');
  assert.equal(byClass(coop, 'rp-row').find((r) => r.props['aria-checked'] === 'true').props['data-mode'], 'NORMAL');
  const room = picker({ roomMode: 'coop', ladder: null, modeId: null, difficulty: 'HARD', difficulties: DIFFICULTIES, action: '确认', hint: '更改难度后，其他博士需要重新准备就绪', busy: 'create' });
  const go = byClass(room, 'rp-start')[0];
  assert.equal(textOf(byClass(go, 'rp-start__label')[0]), '确认');
  assert.ok(go.props.disabled && go.props['aria-busy'] === 'true', 'no second click while it is sent');
  assert.equal(textOf(byClass(room, 'rp-bar__note')[0]), '更改难度后，其他博士需要重新准备就绪', 'the room\'s hint comes first');
  assert.ok(byClass(picker({ online: false }), 'rp-start')[0].props.disabled, 'offline: no start');
  const loading = picker({ loading: true, ladder: null, modeId: null, difficulties: DIFFICULTIES });
  assert.equal(byTestId(loading, 'proto-loading').length, 1);
  assert.ok(byClass(loading, 'rp-row').every((r) => r.props.disabled), 'the rows wait');
  assert.ok(byClass(loading, 'rp-start')[0].props.disabled);
  const failed = picker({ loading: true, failed: true });
  assert.equal(byTestId(failed, 'proto-retry').length, 1, '重试');
  const ro = picker({ roomMode: 'coop', ladder: null, modeId: null, difficulty: 'ABYSS', difficulties: DIFFICULTIES, readOnly: true, onCreate: () => assert.fail('sent') });
  assert.ok(byClass(ro, 'rp-row').every((r) => r.props.disabled), 'the other doctors: shown, not chosen');
  assert.equal(byClass(ro, 'rp-start').length, 0, 'no button');
  assert.match(textOf(byClass(ro, 'rp-bar__ro')[0]), /由创建者选择/);
  const test = picker({ testMode: true, asTest: true });
  assert.equal(byTestId(test, 'create-test').length, 1, 'the test-room box in test mode');
});

test('ProtocolSelect: `official` hands the same props to 请选择模拟难度; without it the classic 选择模拟协议 (经典界面, 盟约)', () => {
  const props = { roomMode: 'solo', difficulty: 'FUNNY', onDifficulty: () => {}, onClose: () => {}, onCreate: () => {}, online: true, ladder: levels, modeId: 'mode_single_3', onMode: () => {} };
  const off = ProtocolSelect({ ...props, official: true });
  assert.equal(off.type, RegulationProtocol);
  assert.equal(off.props.modeId, 'mode_single_3');
  const classic = ProtocolSelect(props);
  assert.equal(classic.type, Modal);
  assert.equal(byTestId(classic, 'proto-ladder').length, 1, 'the numbered cells');
  assert.equal(textOf(byClass(classic, 'modal__title')[0]), '选择模拟协议');
  // the lobby and the room choose by season and 经典界面
  assert.match(LOBBY, /const official = season === REGULATION && !classicUi;/);
  assert.match(LOBBY, /const classicUi = useSettings\(\)\.classicUi === true;/);
  assert.match(ROOM, /const officialProto = seasonOf\(roomVersion\(room\)\) === REGULATION_SEASON && !classicUi;/);
  assert.equal(ROOM.match(/official=\$\{officialProto\}/g)?.length, 2, 'the host\'s picker and the read-only one');
});

test('the 个人模拟 | 联合模拟 switch and its slabs: 极速模拟 + 独立模拟 or 同盟模拟 + 搜寻队友, the .mode-card hooks kept, remembered', () => {
  const opened = [];
  const sims = [];
  const coop = RegulationEntries({ sim: 'coop', onSim: (v) => sims.push(v), onOpen: (k) => opened.push(k) });
  const radios = find(coop, (v) => v.props?.role === 'radio');
  assert.deepEqual(radios.map((r) => [r.props['data-sim'], r.props['aria-checked'], textOf(r)]), [['solo', 'false', '个人模拟'], ['coop', 'true', '联合模拟']]);
  assert.equal(find(coop, (v) => v.props?.role === 'radiogroup').length, 1);
  radios[0].props.onClick();
  assert.deepEqual(sims, ['solo']);
  const slabs = find(coop, (v) => v.type === 'button' && hasClass(v, 'reg-slab'));
  assert.deepEqual(slabs.map((b) => [b.props['data-slab'], textOf(byClass(b, 'reg-slab__name')[0]), hasClass(b, 'is-primary')]), [['ally', '同盟模拟', false], ['search', '搜寻队友', true]]);
  assert.ok(hasClass(slabs[0], 'mode-card') && slabs[0].props['data-mode'] === 'coop', '同盟模拟 keeps the coop .mode-card hook');
  for (const b of slabs) b.props.onClick();
  const solo = RegulationEntries({ sim: 'solo', onSim: () => {}, onOpen: (k) => opened.push(k) });
  const soloSlabs = find(solo, (v) => v.type === 'button' && hasClass(v, 'reg-slab'));
  assert.deepEqual(soloSlabs.map((b) => [b.props['data-slab'], textOf(byClass(b, 'reg-slab__name')[0]), hasClass(b, 'is-primary')]), [['fast', '极速模拟', false], ['solo', '独立模拟', true]]);
  assert.ok(hasClass(soloSlabs[1], 'mode-card') && soloSlabs[1].props['data-mode'] === 'solo', '独立模拟 keeps the solo .mode-card hook');
  for (const b of soloSlabs) b.props.onClick();
  assert.deepEqual(opened, ['ally', 'search', 'fast', 'solo']);
  // ←/→ move the choice
  const changed = [];
  const sw = RegSimSwitch({ value: 'solo', onChange: (v) => changed.push(v), labels: { solo: 'S', coop: 'C', group: 'G' } });
  const opt = find(sw, (v) => v.props?.role === 'radio')[0];
  opt.props.onKeyDown({ key: 'ArrowRight', preventDefault: () => {}, currentTarget: { parentElement: { querySelector: () => ({ focus: () => {} }) } } });
  assert.deepEqual(changed, ['coop']);
  assert.equal(SIM_KIND_PREF, 'lobby.simKind');
  assert.match(LOBBY, /loadPref\(SIM_KIND_PREF, 'coop'\) === 'solo' \? 'solo' : 'coop'/, '联合模拟 at first, as the recording opens');
  assert.match(LOBBY, /const pickSim = \(v\) => \{ setSim\(v\); savePref\(SIM_KIND_PREF, v\); \};/);
  assert.ok(RegSlab({ kind: 'fast', name: 'x', onClick: () => {} }).props.class.includes('reg-slab--fast'));
});

test('the lobby wires the official entries: 极速模拟 its one row, 独立模拟 the remembered 规程等级, 搜寻队友 fills the room with AI teammates', () => {
  assert.match(LOBBY, /\$\{official \? html`<\$\{RegulationEntries\} sim=\$\{sim\} onSim=\$\{pickSim\} onOpen=\$\{openReg\} \/>` : html`<section class="hub-entries"/);
  assert.match(LOBBY, /const regLadder = regOpen === 'fast' \? quick : regOpen === 'solo' \? levels : null;/);
  assert.match(LOBBY, /const levelMode = levels\?\.length \? ladderPick\(levels, ladderMode, shownSolo\) : null;/);
  assert.match(LOBBY, /onCreate=\$\{\(\) => \(regSolo \? create\('solo', \{ modeId: regMode \}\) : create\('coop', \{ fill: true \}\)\)\}/);
  assert.match(LOBBY, /onMode=\$\{regOpen === 'solo' \? pickMode : \(\) => \{\}\}/, 'only 独立模拟 remembers its 规程等级; 极速模拟 never overwrites it');
  assert.match(LOBBY, /\.then\(\(\) => \(mode !== 'solo' && o\.fill \? fillAiSeats\(\(type, fields\) => net\.request\(type, fields\)\) : 0\)\)/);
  assert.match(LOBBY, /label=\$\{official \? t\('物资调配处'\) : t\('干员调配'\)\}/, '物资调配处 in 规程\'s official look, 干员调配 elsewhere');
});

test('fillAiSeats: room.addBot until the server answers ROOM_FULL (at most the seats beside the host); other refusals reach the caller', async () => {
  const sent = [];
  let free = 3;
  const request = async (type, fields) => {
    sent.push([type, fields]);
    if (free <= 0) throw Object.assign(new Error('full'), { code: ERR.ROOM_FULL });
    free -= 1;
    return { ok: true };
  };
  assert.equal(await fillAiSeats(request), 3);
  assert.deepEqual(sent, Array.from({ length: MAX_SEATS - 1 }, () => ['room.addBot', {}]), 'three seats beside the host, nothing more');
  free = 1; sent.length = 0;
  assert.equal(await fillAiSeats(request), 1, 'stops at ROOM_FULL');
  assert.equal(sent.length, 2);
  await assert.rejects(fillAiSeats(async () => { throw Object.assign(new Error('no'), { code: ERR.NOT_HOST }); }), (e) => e.code === ERR.NOT_HOST);
  // the room moved on while filling (the host pressed 开始模拟, or left it): a quiet stop, the seats filled so far stay
  for (const code of [ERR.ROOM_STARTED, ERR.NOT_IN_ROOM, ERR.ROOM_NOT_FOUND]) {
    let n = 0;
    assert.equal(await fillAiSeats(async () => { if (n++ >= 1) throw Object.assign(new Error('moved on'), { code }); return { ok: true }; }), 1, code);
  }
});

test('the hologram\'s sprite sets: the official per-difficulty pieces, 极速模拟 in 标准\'s', () => {
  assert.deepEqual({ ...HOLO_SET }, { FUNNY: 'funny', FAST: 'funny', NORMAL: 'normal', HARD: 'hard', ABYSS: 'abyss', TRAINING: 'training' });
  const scene = readFileSync(path.join(ROOT, 'public/js/ui/regulationLobby.js'), 'utf8');
  for (const piece of ['_rhodes_island', '_chess_bottom', '_chess_bottom_left', '_chess_bottom_right', '_id_card', '_desc_text', '_cross']) assert.ok(scene.includes(piece), piece);
  assert.match(scene, /<\$\{ProtocolScene\} difficulty=\$\{d\} art=\$\{fallbackArt\} \/>/, 'without the local client: the drawn scene');
});

test('设置「经典界面」: an appearance switch after 主题动画, off by default; a switch forgets 干员调配\'s remembered view', () => {
  const at = SETTINGS.indexOf("{ id: 'classicUi', category: 'appearance'");
  assert.ok(at > SETTINGS.indexOf("{ id: 'themeMotion', category: 'appearance'") && at < SETTINGS.indexOf("{ id: 'shopSkillIcon'"), 'right after 主题动画');
  const body = SETTINGS.slice(at, SETTINGS.indexOf("{ id: 'shopSkillIcon'"));
  assert.match(body, /label=\$\{t\('经典界面'\)\} micro="CLASSIC UI" value=\$\{s\.classicUi\} testId="classic-ui"/);
  assert.match(body, /onChange=\$\{\(v\) => \{ updateSettings\(\{ classicUi: v \}\); savePref\('loadout\.view', null\); \}\}/);
  assert.match(body, /t\('改回重制版早期的界面：规程大厅右下角的独立模拟 \/ 同盟模拟入口、编号格的选择模拟协议，干员调配默认显示列表。关闭时按官方界面还原。'\)/);
});

test('成就统计 in 规程: the official banner (key art, the 【规程】 lockup or its name); 盟约 keeps ALLIANCE 卫戍协议：盟约', () => {
  const dlg = STATS.slice(STATS.indexOf('export function AchievementDialog'));
  assert.match(dlg, /const reg = season === REGULATION_SEASON;/);
  assert.match(dlg, /const regArt = reg \? localAsset\(REGULATION_ART, 'bg_season_on'\) : null;/);
  assert.match(dlg, /const regTitle = reg \? localAsset\(REGULATION_ART, 'common_title'\) : null;/);
  assert.match(dlg, /\$\{regTitle \? html`<img src=\$\{regTitle\} alt=\$\{t\('卫戍协议·规程'\)\} \/>` : t\('卫戍协议·规程'\)\}/);
  assert.match(dlg, /<span class="achv__en" aria-hidden="true">ALLIANCE<\/span>/, 'the 盟约 banner stays');
  assert.doesNotMatch(dlg, /classicUi/, 'in both looks');
});

test('lobby.css: the official screens\' text follows 文字大小 (var(--t)) or a px cap that grows a step; no !important', () => {
  const block = CSS.slice(CSS.indexOf('规程\'s official screens (§37.397–§37.399'));
  const sizes = [...block.matchAll(/font(?:-size)?:\s*([^;}]+)/g)].map((m) => m[1].trim()).filter((s) => !/^inherit$/.test(s));
  assert.ok(sizes.length >= 20, `${sizes.length} font sizes`);
  for (const s of sizes) assert.ok(/var\(--t\)/.test(s), s);
  assert.doesNotMatch(block, /!important/);
});
