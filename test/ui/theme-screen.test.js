// test/ui/theme-screen.test.js — 「更换主题」 (§37.404, the owner's recording of 2026-11-30): the theme screen's pure pieces
// (ui/themeScreenModel.js: the official effect list, its scenes, which effects a pack can play, a custom pack's
// pictures, the 卫戍语音 rows and their official titles, the list and its 更新时间 order), the line player and the shared
// apply step (uiTheme.js playThemeVoiceLine / applyThemeChoice), the goal plate (ui/prefab/banners.js RegGameStart) and
// the wiring: the 规程 lobby's entry outside 经典界面, 设置 → 界面主题's button, the host in main.js, the stylesheet.
// The browser side: test/ui/theme-screen.e2e.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const M = await import('../../public/js/ui/themeScreenModel.js');
const { BUILTIN_ID, VOICE_TRIGGERS } = await import('../../shared/uiTheme.js');

/** A prefab with one controller clip field. */
const banner = (field, clip) => ({ name: 'root', scripts: [{ anims: { [field]: { clip, on: 1 } } }], children: [] });
/** A pack with every piece the nine effects need (ui/prefab/view.js makePack shape: { doc: { prefabs, clips } }). */
function fullPack({ without = [], badges = true } = {}) {
  const prefabs = {
    'banner/game_start': banner('_showAnim', 'gs'),
    'banner/round_start': { name: 'r', scripts: [{ anims: { _inAnim: { clip: 'rin' }, _outAnim: { clip: 'rout' } } }] },
    'banner/round_result': { name: 'res', scripts: [{ anims: { _perfectAnim: { clip: 'done' }, _missAnim: { clip: 'miss' }, _allPerfectAnim: { clip: 'perfect' } } }] },
    'banner/help_battle': banner('_showAnim', 'help'),
    'banner/effect_choose_self_select': banner('_showAnim', 'turn'),
    group_hud: { name: 'hud', children: [{ name: 'mid', status: [{ name: 'hud_rest' }, { name: 'hud_boss', ops: [] }] }] },
  };
  if (badges) {
    prefabs['playeravatar/panel_win_streak'] = { name: 'ws' };
    prefabs['playeravatar/panel_boss_damage'] = { name: 'bd' };
  }
  for (const k of without) delete prefabs[k];
  const clips = Object.fromEntries(['gs', 'rin', 'rout', 'done', 'miss', 'perfect', 'help', 'turn'].map((c) => [c, { len: 1 }]));
  return { doc: { prefabs, clips } };
}
const ns = (list) => list.map((e) => e.n);

test('the nine effects in the official order (skinEffectPreviewDict sortId) with their titles and icons', () => {
  assert.deepEqual(ns(M.PREVIEW_EFFECTS), [9, 4, 5, 1, 2, 3, 7, 6, 8]);
  assert.deepEqual(M.PREVIEW_EFFECTS.map((e) => e.key), ['gameStart', 'rest', 'perfect', 'coop', 'effectChoose', 'battleEnd', 'perfectStreak', 'finalAssault', 'bossDamage']);
  assert.deepEqual(M.PREVIEW_EFFECTS.map((e) => M.effectTitle(e.n)), ['模拟开始', '休整阶段', '完美作战', '联防阶段', '机变阶段', '作战结束', '完美连胜', '最终攻势', '领袖伤害']);
  assert.equal(M.effectTitle(10), '');
  assert.equal(M.effectIcon('ac_s_closur', 9), 'closur_9', '可露希尔 has its own icons');
  assert.equal(M.effectIcon('ac_n_iron', 4), 'common_4');
  assert.equal(M.effectIcon('my-pack', 8), 'common_8');
});

test('the scenes are effect_preview_config: values, the HUD states, the badges, the goal plate at 0.8', () => {
  const S = M.EFFECT_SCENES;
  assert.deepEqual(Object.keys(S).map(Number).sort(), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(S[9], { banner: 'gameStart', scale: 0.8 });
  assert.deepEqual(S[4], { banner: 'roundStart', round: 8, gain: 99, hud: { status: 'rest', round: 8, lp: 120, pending: 0 } });
  assert.deepEqual(S[5].hud, { status: 'battle', round: 12, lp: 120, pending: 0, killed: 0, total: 5 });
  assert.equal(S[5].banner, 'perfect');
  assert.deepEqual(S[1].hud, { status: 'coop', round: 12, lp: 120, pending: 8, killed: 3, total: 5 });
  assert.deepEqual(S[2], { banner: 'yourTurn', countdown: { from: 3, total: 3, warnAt: 1 } });
  assert.deepEqual([S[3].banner, S[3].loss, S[3].hud.lp, S[3].hud.pending, S[3].hud.killed], ['miss', 3, 117, 3, 2]);
  assert.deepEqual(S[6].hud, { status: 'boss', round: 15, lp: 120, pending: 0, killed: 1, total: 1, boss: 0.6 });
  assert.deepEqual(S[7].streak, [0, 0, [1, 3], [2, 13]]);
  assert.deepEqual(S[8].damage, [0, 1, 2, 3]);
  assert.deepEqual(M.HUD_PHASE, { rest: 'PREP', battle: 'COMBAT', coop: 'UNITE', boss: 'FINAL_ASSAULT' });
  for (const s of Object.values(S)) assert.ok(!s.hud || M.HUD_PHASE[s.hud.status], 'every HUD state is a phase the top bar knows');
});

test('可露希尔\'s shop trap on the board: the official special_desc_trap picture where img_special_desc_trap_temp sits', () => {
  assert.equal(M.PREVIEW_TRAP_FILE, 'sprites/special_desc_trap.webp');
  // the map 973 × 522 at (0, −42) and the picture 148 × 150 at (−314.6, 60.5), centre-anchored in one parent, y up
  assert.deepEqual({ ...M.PREVIEW_TRAP_BOX }, { x: 0.1006, y: 0.16, w: 0.1521, h: 0.2874 });
  assert.deepEqual(M.mapFraction({ x: 0, y: -42, w: 973, h: 522 }), { x: 0, y: 0, w: 1, h: 1 }, 'the map is the whole box');
  assert.deepEqual(M.mapFraction({ x: 10, y: 5, w: 20, h: 10 }, { x: 0, y: 0, w: 100, h: 50 }), { x: 0.5, y: 0.3, w: 0.2, h: 0.2 });
  // the screen draws it from the theme's own group (an installed or an imported official pack), right after the board:
  // under the HUD, the countdown, the avatars and the banners
  const src = read('public/js/screens/themeScreen.js');
  assert.match(src, /officialAssetUrl\(row\.group, g\[PREVIEW_TRAP_FILE\]\)/);
  const stage = src.slice(src.indexOf('<section class="tscr-fx__stage"'), src.indexOf('<aside class="tscr-fx__side">'));
  const at = (s) => stage.indexOf(s);
  assert.ok(at('tscr-fx__map') > 0 && at('tscr-fx__map') < at('tscr-fx__trap') && at('tscr-fx__trap') < at('PreviewHud'));
  const css = read('public/css/screens/theme.css');
  const rule = css.match(/\.tscr-fx__trap \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /z-index: 1;/);
  for (const v of ['--trap-x', '--trap-y', '--trap-w', '--trap-h']) assert.ok(rule.includes(`var(${v}`), v);
  assert.match(css, /\.tscr-fx__hud \{[^}]*z-index: 2;/, 'the top bar paints above it');
});

test('packEffects: what the pack has — each banner needs its prefab and its clip, the leader bar its hud_boss, the badges their pack', () => {
  assert.deepEqual(ns(M.packEffects(fullPack(), fullPack())), [9, 4, 5, 1, 2, 3, 7, 6, 8]);
  assert.deepEqual(ns(M.packEffects(fullPack({ without: ['banner/game_start'] }), fullPack())), [4, 5, 1, 2, 3, 7, 6, 8]);
  const noClip = fullPack();
  delete noClip.doc.clips.perfect;
  assert.deepEqual(ns(M.packEffects(noClip, noClip)), [9, 4, 1, 2, 3, 7, 6, 8], 'a banner whose clip is missing is not offered');
  assert.deepEqual(ns(M.packEffects(fullPack({ badges: false }), null)), [9, 4, 5, 1, 2, 3, 6], 'no avatar prefabs anywhere: no badge effects');
  assert.deepEqual(ns(M.packEffects(fullPack({ badges: false }), fullPack())), [9, 4, 5, 1, 2, 3, 7, 6, 8],
    '乌萨斯齐心团 has no avatar prefabs: the badges come from ac_n_initial, as in a match');
  const noBoss = fullPack();
  noBoss.doc.prefabs.group_hud = { name: 'hud', children: [{ status: [{ name: 'hud_rest' }] }] };
  assert.deepEqual(ns(M.packEffects(noBoss, noBoss)), [9, 4, 5, 1, 2, 3, 7, 8]);
  assert.deepEqual(M.packEffects(null), []);
  assert.deepEqual(M.packEffects({ doc: {} }), []);
});

test('bannerEffects: a custom pack shows the banner pictures it has, in the official order', () => {
  const pack = { banners: { coop: { url: 'blob:c' }, gameStart: 'blob:g', finalAssault: { url: '' }, perfect: { url: 'blob:p', slice: [1, 2, 3, 4] } } };
  assert.deepEqual(M.bannerEffects(pack), [{ n: 9, key: 'gameStart', url: 'blob:g' }, { n: 5, key: 'perfect', url: 'blob:p' }, { n: 1, key: 'coop', url: 'blob:c' }]);
  assert.deepEqual(M.bannerEffects({}), []);
  assert.deepEqual(M.bannerEffects(null), []);
});

test('voiceRows: 乌萨斯齐心团\'s 19 lines with the official titles (skinSoundPreviewDict), numbered per title', () => {
  // theme.json voice of ac_n_iron (tools/local-extract voice_groups: trigger order, cn ids)
  const iron = {
    AUTOCHESS_GAME_START: ['cn_001', 'cn_002', 'cn_003'], AUTOCHESS_REST_NO_HP_LOSS: ['cn_004', 'cn_005'], AUTOCHESS_REST_HP_LOSS: ['cn_006', 'cn_007'],
    AUTOCHESS_REST_BOSS: ['cn_008'], AUTOCHESS_REST_HIDDEN_BOSS: ['cn_009'], AUTOCHESS_SAME_OPERATOR: ['cn_010', 'cn_011'],
    AUTOCHESS_BUY_OPERATOR_LOW: ['cn_012'], AUTOCHESS_BUY_OPERATOR_HIGH: ['cn_013'], AUTOCHESS_SHOP_UPGRADE: ['cn_014', 'cn_017'],
    AUTOCHESS_COUNTDOWN: ['cn_018'], AUTOCHESS_MERGE_TRIPLE: ['cn_019'], AUTOCHESS_ALLIANCE_LEVEL: ['cn_020'], AUTOCHESS_FREEZE: ['cn_021'],
  };
  const rows = M.voiceRows(iron);
  assert.deepEqual(rows.map(M.voiceRowName), ['模拟开始1', '模拟开始2', '模拟开始3', '完美作战1', '完美作战2', '非完美作战1', '非完美作战2', '领袖回合',
    '隐秘回合', '晋升机会1', '晋升机会2', '调度干员1', '调度干员2', '升级中心1', '升级中心2', '倒计时', '晋升成功', '盟约叠加', '冻结']);
  assert.deepEqual(rows.map((r) => r.url), Object.values(iron).flat());
  assert.equal(new Set(rows.map((r) => r.key)).size, 19);
  assert.deepEqual(M.VOICE_ORDER, Object.keys(VOICE_TRIGGERS));
});

test('voiceRows: a custom pack — its order follows the official triggers, a lone line has no number, an unknown trigger comes last', () => {
  const rows = M.voiceRows({ X_TRIGGER: ['x.mp3'], AUTOCHESS_FREEZE: ['f.mp3'], AUTOCHESS_BUY_OPERATOR_HIGH: ['h.mp3'], AUTOCHESS_GAME_START: ['g.mp3', ''] });
  assert.deepEqual(rows.map(M.voiceRowName), ['模拟开始', '调度干员', '冻结', 'X_TRIGGER']);
  assert.deepEqual(M.voiceRows(null), []);
  assert.deepEqual(M.voiceRows({ AUTOCHESS_FREEZE: 'f.mp3' }), [], 'not a list: nothing');
});

test('themeEntries: the built-in look first (with ac_n_initial\'s art when installed), then the official and imported cards', () => {
  const art = (id) => ({ ac_n_initial: { thumb: '/a/t', preview: '/a/p', background: '/a/b' }, ac_n_iron: { thumb: '/i/t', preview: '/i/p', background: '/i/b' } })[id] || null;
  const cards = [
    { id: 'ac_n_iron', name: '乌萨斯齐心团', description: 'iron', official: true },
    { id: 'ac_s_closur', name: '“全能的”可露希尔', description: 'closur', official: true, imported: true, thumbnailUrl: 'blob:ct' },
    { id: 'mine', name: 'Mine', author: 'me', version: '1', description: 'a pack', thumbnailUrl: 'blob:mt' },
    { id: BUILTIN_ID, name: 'x' },
  ];
  const packs = { mine: { previewUrl: 'blob:mp', rev: 50 }, ac_s_closur: { previewUrl: 'blob:cp', rev: 40 } };
  const list = M.themeEntries(cards, { art, pack: (id) => packs[id] || null, time: (id) => packs[id]?.rev || 0 });
  assert.deepEqual(list.map((e) => e.id), [BUILTIN_ID, 'ac_n_iron', 'ac_s_closur', 'mine'], 'a second built-in card is dropped');
  const [builtin, iron, closur, mine] = list;
  assert.deepEqual([builtin.name, builtin.description, builtin.i18n, builtin.builtin, builtin.thumb, builtin.preview], ['卫戍协议终端', '一切模拟都从此开始。', true, true, '/a/t', '/a/p']);
  assert.deepEqual([iron.i18n, iron.official, iron.imported, iron.thumb, iron.preview, iron.background, iron.time], [true, true, false, '/i/t', '/i/p', '/i/b', 0]);
  assert.deepEqual([closur.imported, closur.thumb, closur.preview, closur.time], [true, 'blob:ct', 'blob:cp', 40], 'an imported official pack: its own blobs and save time');
  assert.deepEqual([mine.i18n, mine.official, mine.imported, mine.author, mine.preview, mine.background, mine.time], [false, false, true, 'me', 'blob:mp', null, 50]);
  assert.equal(M.themeEntries([], {})[0].thumb, null, 'no local art: the built-in card has no picture');
});

test('sortThemes: 更新时间 newest first (imports before the official order), or the exact reverse; openingEntry', () => {
  const list = M.themeEntries([
    { id: 'old', name: 'Old' }, { id: 'ac_n_iron', name: 'I', official: true }, { id: 'new', name: 'New' }, { id: 'ac_n_initial', name: 'A', official: true },
  ], { time: (id) => ({ old: 10, new: 20 })[id] || 0 });
  assert.deepEqual(M.sortThemes(list).map((e) => e.id), ['new', 'old', BUILTIN_ID, 'ac_n_initial', 'ac_n_iron']);
  assert.deepEqual(M.sortThemes(list, 'asc').map((e) => e.id), ['ac_n_iron', 'ac_n_initial', BUILTIN_ID, 'old', 'new']);
  assert.equal(M.openingEntry(list, 'ac_n_iron').id, 'ac_n_iron');
  assert.equal(M.openingEntry(list, '').id, BUILTIN_ID, 'no theme in use: the built-in look');
  assert.equal(M.openingEntry(list, 'gone').id, list[0].id);
  assert.equal(M.openingEntry([], ''), null);
});

test('playThemeVoiceLine: one line at the voice volume; another line, a stop or the end calls onEnd once', async () => {
  const played = [];
  class FakeAudio {
    constructor() { this.volume = 1; this.src = ''; }
    play() { played.push(this); return Promise.resolve(); }
    pause() {}
    removeAttribute(k) { if (k === 'src') this.src = ''; }
  }
  const prev = globalThis.Audio;
  globalThis.Audio = FakeAudio;
  try {
    const U = await import('../../public/js/uiTheme.js');
    U.bindThemeSettings({ get: () => ({ uiTheme: '', voice: 0.5, muted: false }), set: () => {} });
    const ends = [];
    const stopA = U.playThemeVoiceLine('blob:a', () => ends.push('a'));
    assert.equal(played.at(-1).src, 'blob:a');
    assert.equal(played.at(-1).volume, 0.25, 'voice²');
    U.playThemeVoiceLine('blob:b', () => ends.push('b'));
    assert.deepEqual(ends, ['a'], 'the next line ends the first');
    stopA();
    assert.deepEqual(ends, ['a'], 'a stale stop does nothing');
    played.at(-1).onended();
    assert.deepEqual(ends, ['a', 'b']);
    played.at(-1).onended();
    assert.deepEqual(ends, ['a', 'b'], 'once');
    const stopC = U.playThemeVoiceLine('blob:c', () => ends.push('c'));
    stopC();
    assert.deepEqual(ends, ['a', 'b', 'c']);
    U.bindThemeSettings({ get: () => ({ uiTheme: '', voice: 0.8, muted: true }), set: () => {} });
    U.playThemeVoiceLine('blob:d', null);
    assert.equal(played.at(-1).volume, 0, 'muted: silent');
    let none = 0;
    U.playThemeVoiceLine('', () => { none += 1; });
    assert.equal(none, 1, 'no URL: ends at once');
  } finally {
    globalThis.Audio = prev;
  }
});

test('applyThemeChoice: the built-in look applies at once; an official pack that is not installed is missing, not broken', async () => {
  const U = await import('../../public/js/uiTheme.js');
  const sets = [];
  U.bindThemeSettings({ get: () => ({ uiTheme: 'ac_n_iron', voice: 0.8 }), set: (p) => sets.push(p) });
  assert.deepEqual(await U.applyThemeChoice(''), { ok: true, broken: false });
  assert.deepEqual(sets, [{ uiTheme: '' }]);
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false });
  try {
    assert.deepEqual(await U.applyThemeChoice('ac_n_iron'), { ok: false, broken: false });
    assert.equal(sets.length, 1, 'nothing selected');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('the goal plate: banner/game_start played by its _showAnim with our words for its texts; packBanners lists it', async () => {
  const { RegGameStart, packBanners, scriptAnim } = await import('../../public/js/ui/prefab/banners.js');
  const prefab = { name: 'game_start', scripts: [{ refs: { _panel: 1 } }, { anims: { _showAnim: { clip: 'game_start_dialog_show', on: 2 } } }], children: [] };
  assert.deepEqual(scriptAnim(prefab, '_showAnim'), { clip: 'game_start_dialog_show', on: 2 });
  assert.equal(packBanners({ doc: { prefabs: { 'banner/game_start': prefab } } }).gameStart, true);
  assert.equal(packBanners(null).gameStart, false);
  assert.equal(typeof RegGameStart, 'function');
  const src = read('public/js/ui/prefab/banners.js');
  assert.match(src, /GAME_START_TITLE'\)\) return t\('全局作战目标'\)/);
  assert.match(src, /GAME_START_DESC'\)\) return t\('消灭敌方领袖！'\)/);
  assert.match(src, /scale = SCALE \}\) \{/, 'PrefabBanner and RegGameStart take a scale (the preview draws the plate at 0.8)');
});

test('wiring: the lobby entry in every version outside 经典界面, 设置 → 界面主题\'s button, the host, the stylesheet', () => {
  const lobby = read('public/js/screens/lobby.js');
  assert.match(lobby, /import \{ ThemeEntry \} from '\.\/themeScreen\.js';/);
  // 规程 and every 盟约 version (§37.406), not with 经典界面 (extras = !classicUi)
  assert.match(lobby, /\$\{extras \? html`<\$\{ThemeEntry\} \/>` : null\}/, 'every version outside 经典界面');
  assert.match(lobby, /const extras = !classicUi;/);
  const settings = read('public/js/ui/settings.js');
  assert.match(settings, /<\$\{ThemeSection\} activeId=\$\{s\.uiTheme \|\| ''\} onOpenScreen=\$\{\(\) => \{ onClose\?\.\(\); openThemeScreen\(\); \}\} \/>/,
    'the dialog closes first, then the screen opens');
  const section = read('public/js/ui/themeSettings.js');
  assert.match(section, /data-testid="theme-screen-settings">\$\{t\('更换主题'\)\}/);
  assert.match(section, /const done = await applyThemeChoice\(id\);/, '使用 and 设置主题 apply a theme the same way');
  const main = read('public/js/main.js');
  assert.match(main, /import \{ ThemeScreenHost \} from '\.\/screens\/themeScreen\.js';/);
  assert.match(main, /<\$\{ThemeScreenHost\} \/>/);
  assert.match(read('public/index.html'), /<link rel="stylesheet" href="\/css\/screens\/theme\.css" \/>/);
  assert.match(read('public/js/screens/game.js'), /shortcutBlocked\(act, \{ modal: !!document\.querySelector\('\.modal, \.guide, \.tscr'\)/,
    'opened from the match\'s settings, the screen owns the keyboard: no match shortcut acts under it');
  const screen = read('public/js/screens/themeScreen.js');
  assert.match(screen, /useModalFocus\(true, back, boxRef, \{ cover: 'full' \}\)/, 'Esc and the back plate go back from a sub-view, then close; the screen under it is not drawn (ui/cover.js)');
  assert.match(screen, /usePrefabPack\(groups, packId, \{ includeDefault: true \}\)/, 'the match\'s own prefab pack loader');
  assert.match(screen, /const still = settings\.themeMotion === false;/, '设置「主题动画」 as in a match');
  // 导入主题包 under the list (the owner, 2026-11-30): settings' own import (uiTheme.js importThemeZip), then chosen in the list
  assert.match(screen, /const result = await importThemeZip\(file\);/);
  assert.match(screen, /if \(result\?\.ok\) \{\n\s+const card = next\.find\(\(c\) => c\.id === result\.id\);\n\s+setChosenId\(result\.id\);/);
  assert.match(screen, /data-testid="theme-screen-import"/);
  assert.match(screen, /<input ref=\$\{zipRef\} type="file" accept="\.zip,application\/zip" class="theme-file"/);
  assert.match(read('public/js/ui/themeSettings.js'), /import \{ packFailText \} from '\.\/themeImport\.js';/, 'one wording of a failed import');
  // the import's line shows beside the broken-theme line, and a 设置主题 clears an old one (review)
  assert.match(screen, /\$\{note \? html`<p class=\$\{cx\('tscr__note', note\.ok && 'is-ok'\)\}/);
  assert.match(screen, /const apply = async \(\) => \{\n\s+if \(!chosen \|\| busy\) return;\n\s+setBusy\(true\);\n\s+setNote\(null\);/);
});

test('the stylesheet: an overlay like 干员调配, the phone block, reduced motion, no container queries', () => {
  const css = read('public/css/screens/theme.css');
  assert.match(css, /\.tscr \{\s*position: fixed; inset: 0; z-index: 55;/);
  assert.match(css, /@media \(max-height: 520px\) \{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.tscr, \.tscr__preview, \.tscr-fx__pic, \.tscr-vo__art, \.theme-entry \{ animation: none; \}/);
  assert.doesNotMatch(css, /container-type|@container|cq[whib]\b/, 'Firefox ESR 115 / Safari 15 have no container queries');
  assert.match(css, /contain: layout paint; \/\* the banners' fixed \.mpop fills this stage, not the screen \*\//);
  // the size floors themselves: test/ui/ui-size.test.js
});
