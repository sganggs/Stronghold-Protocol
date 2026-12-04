// Our own in-match interface follows the active theme (§37.455). Synthetic colours and file records only:
// the official sprite files stay out of the repo.
// Run: node --test test/ui/own-ui-theme.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEME_TOKENS } from '../../shared/plugins/theme.js';
import {
  OWN_UI_TOKEN_DEFAULTS, WIRED_IMAGE_SLOTS, assessTheme, ownUiTokens, themeDeclarations,
} from '../../shared/uiTheme.js';
import { OWN_UI_SLOTS, OWN_UI_SPRITES, ownUiCssText, resolveOwnUiSprites } from '../../public/js/ui/ownUi.js';
import { applyOfficialOwnSprites, packWithoutOwnSlots, writeOwnUiStyle } from '../../public/js/uiTheme.js';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../public/js/ui/gameLogic/settings.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

/** Locked by running ownUiTokens({ skinLightColor: '#80c0a0', skinDarkColor: '#204030' }). */
const SAMPLE = {
  '--mint-500': '#80c0a0',
  '--mint-400': '#93c9ae',
  '--mint-600': '#68a084',
  '--mint-glow': '#a6d3bd',
  '--mint-700': '#385a49',
  '--mint-800': '#0d1a13',
  '--mint-900': '#060d0a',
  '--mint-a10': 'rgba(128, 192, 160, .10)',
  '--mint-a20': 'rgba(128, 192, 160, .20)',
  '--mint-a35': 'rgba(128, 192, 160, .35)',
  '--text-on-mint': '#0c0f0e',
  '--bg-0': '#0d1210',
  '--bg-1': '#151b18',
  '--bg-2': '#1e2622',
  '--bg-3': '#252e2a',
  '--bg-4': '#2c3732',
  '--line': '#2d3b34',
  '--line-2': '#394941',
  '--line-3': '#4d5f56',
  '--bg-glass': 'rgba(17, 23, 20, .82)',
  '--bg-ink': '#090e0c',
  '--modal-top': '#1c2521',
  '--modal-bottom': '#121815',
};

const PAIR = { skinLightColor: '#80c0a0', skinDarkColor: '#204030' };

function manifest(images) {
  return JSON.stringify({ spTheme: 1, id: 'own-fan', name: '自制', images });
}

function imageFile(path) {
  return { path, size: 16, width: 64, height: 64, measured: true };
}

test('ownUiTokens mixes one fixed light/dark pair and stays inside the token allowlist', () => {
  const got = ownUiTokens(PAIR);
  assert.deepEqual(got, SAMPLE);
  for (const name of Object.keys(got)) assert.equal(THEME_TOKENS[name], 'colour', name);
  for (const banned of ['--gold', '--text-hi', '--amber', '--red', '--ice', '--tier-1', '--lv-1', '--diff-normal']) {
    assert.equal(got[banned], undefined, banned);
  }
  assert.equal(got['--mint-a10'], 'rgba(128, 192, 160, .10)');
  assert.equal(got['--text-on-mint'], '#0c0f0e');
  assert.equal(ownUiTokens({ skinLightColor: '#ffffff', skinDarkColor: '#204030' })['--text-on-mint'], '#0c0f0e');
  assert.equal(ownUiTokens({ skinLightColor: '#102010', skinDarkColor: '#204030' })['--text-on-mint'], '#f2f2f2');
});

test('ownUiTokens: no colours is empty, one colour stands for both, an 8-digit alpha is ignored', () => {
  assert.deepEqual(ownUiTokens({}), {});
  assert.deepEqual(ownUiTokens(null), {});
  assert.deepEqual(ownUiTokens({ skinLightColor: 'nope', skinDarkColor: '#gggggg' }), {});
  assert.deepEqual(
    ownUiTokens({ skinLightColor: '#80c0a0' }),
    ownUiTokens({ skinLightColor: '#80c0a0', skinDarkColor: '#80c0a0' }),
  );
  assert.deepEqual(
    ownUiTokens({ skinDarkColor: '#204030' }),
    ownUiTokens({ skinLightColor: '#204030', skinDarkColor: '#204030' }),
  );
  assert.equal(ownUiTokens({ skinDarkColor: '#204030' })['--mint-500'], '#204030');
  assert.deepEqual(
    ownUiTokens({ skinLightColor: '#80c0a0ff', skinDarkColor: '#20403080' }),
    SAMPLE,
  );
  assert.equal(
    ownUiTokens({ skinLightColor: 'rgb(128, 192, 160)', skinDarkColor: 'rgba(32, 64, 48, .4)' })['--mint-500'],
    '#80c0a0',
  );
});

test('OWN_UI_TOKEN_DEFAULTS is the :root values in theme.css', () => {
  const block = read('public/css/theme.css').match(/:root\s*\{([^}]+)\}/);
  assert.ok(block, 'theme.css :root');
  const declared = {};
  for (const [, name, value] of block[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) declared[name] = value.trim();
  for (const [name, value] of Object.entries(OWN_UI_TOKEN_DEFAULTS)) {
    assert.equal(declared[name], value, name);
  }
  assert.equal(declared['--bg-ink'], '#080b0a');
  assert.equal(declared['--modal-top'], '#1c2320');
  assert.equal(declared['--modal-bottom'], '#111513');
  assert.equal(THEME_TOKENS['--bg-ink'], 'colour');
  assert.equal(THEME_TOKENS['--modal-top'], 'colour');
  assert.equal(THEME_TOKENS['--modal-bottom'], 'colour');
});

test('an explicit accepted token is left out of the derived rule; an invalid one is not', () => {
  const css = ownUiCssText(PAIR, { '--mint-500': '#112233', '--mint-400': 'nope', '--gold': '#ff0000' });
  assert.match(css, /^html\[data-sp-match\] \{/);
  assert.doesNotMatch(css, /--mint-500:/);
  assert.match(css, /--mint-400: #93c9ae/);
  assert.doesNotMatch(css, /--gold:/);
  assert.equal(ownUiCssText({}, { '--mint-500': '#112233' }), '');
  assert.equal(ownUiCssText(PAIR, { '--not-a-token': '#112233' }).includes('--mint-500: #80c0a0'), true);
});

test('the derived style element is written for an active pack and cleared otherwise', () => {
  const els = new Map();
  const doc = {
    head: { appendChild(el) { els.set(el.id, el); } },
    getElementById(id) { return els.get(id) || null; },
    createElement() { return { id: '', textContent: '' }; },
  };
  const written = writeOwnUiStyle(doc, { colors: PAIR, enabled: true, active: true });
  assert.match(written, /--mint-500: #80c0a0/);
  assert.equal(doc.getElementById('sp-own-ui').textContent, written);
  assert.equal(writeOwnUiStyle(doc, { colors: PAIR, tokens: { '--mint-500': '#112233' }, enabled: true, active: true }).includes('--mint-500:'), false);
  assert.equal(writeOwnUiStyle(doc, { colors: PAIR, enabled: false, active: true }), '');
  assert.equal(doc.getElementById('sp-own-ui').textContent, '');
  assert.equal(writeOwnUiStyle(doc, { colors: PAIR, enabled: true, active: false }), '');
  assert.equal(writeOwnUiStyle(doc, { enabled: true, active: true }), '');
});

test('own_* slots validate with a slice and without one', () => {
  for (const slot of OWN_UI_SLOTS) assert.ok(WIRED_IMAGE_SLOTS.includes(slot), slot);
  const files = OWN_UI_SLOTS.map((slot, i) => imageFile(`ui/${slot}${i % 2 ? '.webp' : '.png'}`));
  const images = {};
  OWN_UI_SLOTS.forEach((slot, i) => {
    const src = files[i].path;
    images[slot] = i % 2 ? { src, slice: [8, 8, 8, 8] } : src;
  });
  const report = assessTheme({ jsonText: manifest(images), files });
  assert.equal(report.ok, true);
  assert.equal(report.images.own_dialog.slice, null);
  assert.deepEqual(report.images.own_panel.slice, [8, 8, 8, 8]);
  assert.ok(report.refused.length === 0);

  const empty = assessTheme({ jsonText: manifest({ own_dialog: '' }), files: [] });
  assert.equal(empty.images.own_dialog, undefined);

  const bad = assessTheme({
    jsonText: manifest({ own_dialog: { src: 'ui/dialog.png', slice: [1, 2, 3] } }),
    files: [imageFile('ui/dialog.png')],
  });
  assert.equal(bad.images.own_dialog, undefined);
  assert.ok(bad.refused.some((row) => row.path === 'images.own_dialog' && row.code === 'bad-slice'));

  const decl = themeDeclarations({
    id: 'own-fan',
    images: { own_dialog: { url: 'blob:test/dialog', slice: [10, 20, 30, 40] } },
  });
  assert.ok(decl.slots.includes('own_dialog'));
  assert.ok(decl.slices.includes('own_dialog'));
  assert.equal(decl.props['--sp-img-own_dialog'], 'url("blob:test/dialog")');
  assert.equal(decl.props['--sp-slice-top-own_dialog'], '0.144rem');
});

function served(group, name, size = { w: 96, h: 64 }) {
  const entry = { path: `/assets/local/${group}/${name}` };
  if (size) Object.assign(entry, size);
  return entry;
}

test('official own-interface sprites resolve only files that group has', () => {
  const iron = 'themes/ac_n_iron';
  const closur = 'themes/ac_s_closur';
  const groups = {
    [iron]: {
      'sprites/player_bg.webp': served(iron, 'sprites/player_bg.webp', { w: 120, h: 48 }),
      'sprites/frame_outline.webp': served(iron, 'sprites/frame_outline.webp', { w: 40, h: 80 }),
      'sprites/tip_bg.webp': served(iron, 'sprites/tip_bg.webp', { w: 100, h: 80 }),
      'sprites/bg_close.webp': served(iron, 'sprites/bg_close.webp', { w: 200, h: 200 }),
    },
    [closur]: {
      'sprites/player_bg.webp': served(closur, 'sprites/player_bg.webp', null),
      'sprites/frame_highlv_tv.webp': served(closur, 'sprites/frame_highlv_tv.webp'),
    },
  };
  const ironHit = resolveOwnUiSprites(groups, 'ac_n_iron', new Set());
  assert.equal(ironHit.own_team_row.url, `/assets/local/${iron}/sprites/player_bg.webp`);
  assert.equal(ironHit.own_team_row.slice, null);
  assert.equal(ironHit.own_dialog.url, `/assets/local/${iron}/sprites/frame_outline.webp`, 'small frames are kept (no 48px floor)');
  assert.equal(ironHit.own_menu_button, undefined, '可露希尔 tip_bg sitting in the iron group is not iron\'s button');
  const urls = Object.values(ironHit).map((row) => row.url).join(' ');
  assert.doesNotMatch(urls, /bg_close/, 'iron bg_close is a dump tip, not a plate');
  assert.doesNotMatch(urls, /ac_s_closur/);

  const named = resolveOwnUiSprites(groups, 'ac_n_iron', new Set(['own_team_row']));
  assert.equal(named.own_team_row, undefined);

  const closurHit = resolveOwnUiSprites(groups, 'ac_s_closur', new Set());
  assert.equal(closurHit.own_team_row.url, `/assets/local/${closur}/sprites/player_bg.webp`);
  assert.equal(closurHit.own_side_button.icon, '58%');
  assert.equal(closurHit.own_dialog, undefined);
  assert.deepEqual(resolveOwnUiSprites(groups, 'fan-pack', new Set()), {});
  assert.deepEqual(resolveOwnUiSprites(groups, '', new Set()), {});

  assert.deepEqual([...OWN_UI_SPRITES.ac_s_closur.own_dialog.slice], [38, 62, 16, 124]);
  assert.equal(OWN_UI_SPRITES.ac_s_closur.own_dialog.sprite, 'sprites/window_main_frame.webp');
  assert.equal(OWN_UI_SPRITES.ac_s_closur.own_side_button.icon, '58%');
  assert.equal(OWN_UI_SPRITES.ac_s_closur.own_side_button.slice, undefined);
  assert.deepEqual([...OWN_UI_SPRITES.ac_n_iron.own_panel.slice], [8, 8, 8, 8]);
  assert.equal(OWN_UI_SPRITES.ac_n_iron.own_panel.sprite, 'sprites/frame_outline.webp', 'a see-through middle (frame2_normal hid the pale DP icon)');
  assert.equal(OWN_UI_SPRITES.ac_n_iron.own_menu_button.sprite, 'sprites/frame2_normal.webp');
  assert.deepEqual([...OWN_UI_SPRITES.ac_n_initial.own_dialog.slice], [8, 8, 8, 8]);
  assert.equal(OWN_UI_SPRITES.ac_n_initial.own_dialog.sprite, 'sprites/check_frame.webp', 'bg_all drew its inner glow across the dialog');
  assert.equal(OWN_UI_SPRITES.ac_n_initial.own_menu_button.sprite, 'sprites/frame_glow.webp');
  assert.equal(OWN_UI_SPRITES.ac_n_initial.own_team_row.sprite, 'sprites/player_bg.webp');
});

function fakeRoot(dataset = {}) {
  const props = new Map();
  return {
    dataset: { ...dataset },
    props,
    style: {
      setProperty(name, value) { props.set(name, value); },
      removeProperty(name) { props.delete(name); },
    },
  };
}

test('official defaults paint, then clear, and a pack entry wins', () => {
  const iron = 'themes/ac_n_iron';
  const groups = {
    [iron]: {
      'sprites/player_bg.webp': served(iron, 'sprites/player_bg.webp'),
      'sprites/frame_outline.webp': served(iron, 'sprites/frame_outline.webp'),
    },
  };
  const root = fakeRoot({ spSlot: 'shop_main' });
  applyOfficialOwnSprites(root, { id: 'ac_n_iron' }, groups);
  assert.equal(root.props.get('--sp-img-own_team_row'), `url("/assets/local/${iron}/sprites/player_bg.webp")`);
  assert.match(root.props.get('--sp-img-own_dialog'), /frame_outline/);
  assert.match(root.dataset.spSlot, /shop_main/);
  assert.match(root.dataset.spSlot, /own_team_row/);
  assert.match(root.dataset.spSlice, /own_dialog/);

  root.style.setProperty('--sp-img-own_dialog', 'url("blob:pack")');
  root.dataset.spSlot = 'shop_main own_dialog';
  delete root.dataset.spSlice;
  applyOfficialOwnSprites(root, {
    id: 'ac_n_iron',
    images: { own_dialog: { url: 'blob:pack' } },
  }, groups);
  assert.equal(root.props.get('--sp-img-own_dialog'), 'url("blob:pack")');
  assert.match(root.dataset.spSlot, /shop_main/);
  assert.match(root.dataset.spSlot, /own_dialog/);
  assert.doesNotMatch(root.dataset.spSlice || '', /own_dialog/);
  assert.match(root.props.get('--sp-img-own_team_row'), /player_bg/);

  // Off drops pictures this function painted. The pack's own url stays for applyThemeTo, which strips it
  // when the setting is off (packWithoutOwnSlots) before this call.
  applyOfficialOwnSprites(root, { id: 'ac_n_iron' }, groups, { enabled: false });
  assert.equal(root.props.has('--sp-img-own_team_row'), false);
  assert.equal(root.props.get('--sp-img-own_dialog'), 'url("blob:pack")');
  assert.equal(root.dataset.spSlot, 'shop_main own_dialog');
  assert.equal(root.dataset.spSlice, undefined);

  const custom = fakeRoot({ spSlot: 'shop_main' });
  applyOfficialOwnSprites(custom, { id: 'fan-pack' }, groups);
  assert.equal(custom.props.size, 0);
  assert.equal(custom.dataset.spSlot, 'shop_main');

  const cleared = fakeRoot({ spSlot: 'shop_main' });
  applyOfficialOwnSprites(cleared, { id: 'ac_n_iron' }, groups);
  assert.match(cleared.dataset.spSlot, /own_dialog/);
  applyOfficialOwnSprites(cleared, { id: 'ac_n_iron' }, groups, { enabled: false });
  assert.equal(cleared.dataset.spSlot, 'shop_main');
  assert.equal(cleared.dataset.spSlice, undefined);
  assert.equal(cleared.props.size, 0);

  const closur = 'themes/ac_s_closur';
  const iconRoot = fakeRoot();
  applyOfficialOwnSprites(iconRoot, { id: 'ac_s_closur' }, {
    [closur]: { 'sprites/frame_highlv_tv.webp': served(closur, 'sprites/frame_highlv_tv.webp') },
  });
  assert.equal(iconRoot.props.get('--sp-own-side-icon'), '58%');
  applyOfficialOwnSprites(iconRoot, { id: 'ac_n_iron' }, groups);
  assert.equal(iconRoot.props.has('--sp-own-side-icon'), false);

  const pack = {
    id: 'fan-pack',
    tokens: { '--gold': '#ff0000' },
    images: { shop_main: { url: 'blob:shop' }, own_dialog: { url: 'blob:dialog' } },
  };
  const stripped = packWithoutOwnSlots(pack);
  assert.equal(stripped.images.own_dialog, undefined);
  assert.equal(stripped.images.shop_main.url, 'blob:shop');
  assert.equal(stripped.tokens['--gold'], '#ff0000');
  assert.equal(pack.images.own_dialog.url, 'blob:dialog');
  assert.equal(packWithoutOwnSlots({ id: 'fan-pack', images: { shop_main: { url: 'blob:shop' } } }).images.shop_main.url, 'blob:shop');
});

test('every own slot is painted only inside a match, and the elements are shared with 盟约', () => {
  const css = read('public/css/ui-theme.css');
  const own = css.slice(css.indexOf('our own interface'));
  assert.ok(own.length > 100);
  for (const slot of OWN_UI_SLOTS) {
    assert.match(own, new RegExp(`html\\[data-sp-match\\][^{]*data-sp-slot~="${slot}"`), slot);
  }
  assert.match(own, /border-image-slice: var\(--sp-slice-own_dialog\) fill;/);
  assert.match(own, /padding-top: var\(--sp-slice-top-own_dialog\)/);
  assert.match(own, /border-image-slice: var\(--sp-slice-own_avatar_frame\);/);
  assert.match(own, /inset: -\.04rem/);
  assert.match(own, /--sp-own-side-icon, 86%/);
  assert.doesNotMatch(own, /shopbar--reg|scard--reg/);

  const game = read('public/js/screens/game.js');
  const setAt = game.indexOf("el.dataset.spMatch = '1'");
  const gateAt = game.indexOf('if (!pub || !gd.ready || !versionReady)');
  assert.ok(setAt > 0 && setAt < gateAt, 'the match attribute is set before the loading return');
  assert.match(game, /delete el\.dataset\.spMatch/);
  const jsHits = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.name.endsWith('.js') && readFileSync(p, 'utf8').includes('dataset.spMatch')) jsHits.push(relative(ROOT, p).replaceAll('\\', '/')); // Windows CI: separators
    }
  };
  walk(join(ROOT, 'public/js'));
  assert.deepEqual(jsHits, ['public/js/screens/game.js']);

  const match = game.slice(game.indexOf('function MatchScreen'));
  assert.match(match, /<\$\{TeamPanel\}/);
  assert.match(match, /<\$\{EffectsList\}/);
  assert.match(match, /class="gm__corner"/);
  assert.match(read('public/js/ui/teamPanel.js'), /class="team__info"/);
  assert.match(read('public/js/ui/effectsList.js'), /effect effect--/);
  assert.match(read('public/js/ui/gameComponents.js'), /'pavatar'/);
});

test('the four interface packs carry the new setting', () => {
  const label = '自制界面跟随主题';
  const explain = '对局里我们自己做的界面（设置等弹窗、左侧玩家列表、右侧效果栏、左下角按钮）使用主题的配色和边框';
  const expect = {
    en: [
      'Own interface follows the theme',
      "In a match, the interface we made ourselves (settings and other dialogs, the player list, the effect column, the corner buttons) uses the theme's colours and frames",
    ],
    ja: [
      '独自UIもテーマに合わせる',
      '対局中、本作独自の界面（設定などのダイアログ、左側のプレイヤー一覧、右側の効果欄、左下のボタン）がテーマの配色と枠を使います。',
    ],
    ko: [
      '자체 UI도 테마 따르기',
      '대국 중에 우리가 직접 만든 화면(설정 등 대화 상자, 왼쪽 플레이어 목록, 오른쪽 효과 열, 왼쪽 아래 버튼)이 테마의 색과 테두리를 사용합니다.',
    ],
    'zh-TW': [
      '自製介面跟隨主題',
      '對局裡我們自己做的介面（設定等彈窗、左側玩家列表、右側效果欄、左下角按鈕）使用主題的配色和邊框',
    ],
  };
  for (const [pack, [labelText, explainText]] of Object.entries(expect)) {
    const json = JSON.parse(read(`public/i18n/${pack}.json`));
    assert.equal(json[label], labelText, pack);
    assert.equal(json[explain], explainText, pack);
  }
  const settings = read('public/js/ui/settings.js');
  const motion = settings.indexOf("id: 'themeMotion'");
  const own = settings.indexOf("id: 'themeOwnUi'");
  const classic = settings.indexOf("id: 'classicUi'");
  assert.ok(motion > 0 && motion < own && own < classic);
  assert.match(settings, /micro="THEME OWN UI"/);
  assert.match(settings, /t\('自制界面跟随主题'\)/);
  assert.equal(DEFAULT_SETTINGS.themeOwnUi, true);
  assert.equal(sanitizeSettings({}).themeOwnUi, true);
  assert.equal(sanitizeSettings({ themeOwnUi: false }).themeOwnUi, false);
});

// Match-screen colours that still name the old palette. They are outside the swept selectors
// (.btn / .modal / .ping / .set- in components.css, .fsbtn in devices.css, and the match screens).
const LITERAL_ALLOW = {
  // .panel--glow — a lobby plate, not a match dialog
  'public/css/components.css': new Set([
    197, // .panel--glow
    313, // --seg-glow on the segmented control
    349, // .countdown__gauge idle cell
    350, // .countdown__gauge i.on
    504, // .tabs__tab:hover
    514, // .tabs__tab::after
    607, // .pbanner glow
    686, // --rd-glow
    842, // .field__box:focus-within
    1014, // .crash__box
    1077, // .plugpanel__diy
    1139, // .verpick__row.is-covenant
    1163, // .vervote
    1230, // .combo__opt
    1270, // .settings-nav__item
  ]),
};

const SWEPT = [
  'public/css/screens/game.css',
  'public/css/screens/game-panels.css',
  'public/css/screens/game-shop.css',
  'public/css/screens/bond.css',
  'public/css/screens/draft.css',
  'public/css/screens/briefing.css',
  'public/css/screens/result.css',
  'public/css/screens/guide.css',
  // The emote / chat corner button's fallback plate is painted here, after game.css.
  'public/css/emotes.css',
  'public/css/components.css',
  'public/css/devices.css',
];

const PALETTE_LITERAL = /rgba\(\s*(?:23,\s*249,\s*183|78,\s*216,\s*175|89,\s*244,\s*202|8,\s*11,\s*10|12,\s*15,\s*14|16,\s*20,\s*18)\s*,/;

/**
 * The innermost `{ ... }` body that contains this line. Comments are blanked first so a brace inside one
 * cannot move the match. A single-line rule's own `}` is part of that rule, which a backward scan misses.
 */
function ruleBodyContaining(lines, index) {
  let text = lines.join('\n');
  text = text.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
  let offset = 0;
  const lineStart = [];
  for (const line of lines) {
    lineStart.push(offset);
    offset += line.length + 1;
  }
  const pos = lineStart[index];
  const end = pos + lines[index].length;
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') stack.push(i);
    else if (text[i] === '}') {
      const open = stack.pop();
      // The `{` of a one-line rule sits after the line start, so compare against the whole line.
      if (open != null && open < end && i >= pos) return text.slice(open + 1, i);
    }
  }
  return '';
}

/**
 * A palette literal may stay as the declaration before a color-mix() of the same property.
 * client-static.test.js requires that order: Safari < 16.2 keeps the literal, everyone else uses the token.
 */
function isColorMixFallback(lines, index) {
  const body = ruleBodyContaining(lines, index);
  if (!body) return false;
  const decls = body.split(';').map((d) => d.trim()).filter(Boolean);
  const line = lines[index];
  for (let i = 0; i < decls.length; i++) {
    if (!PALETTE_LITERAL.test(decls[i]) || /color-mix\(/.test(decls[i])) continue;
    if (!line.includes(decls[i])) continue;
    const prop = decls[i].split(':')[0].trim();
    if (decls.slice(i + 1).some((d) => d.split(':')[0].trim() === prop && /color-mix\(/.test(d))) return true;
  }
  return false;
}

test('swept match CSS no longer names the old palette literals', () => {
  const stray = [];
  for (const rel of SWEPT) {
    const allow = LITERAL_ALLOW[rel] || new Set();
    const lines = read(rel).split('\n');
    lines.forEach((line, i) => {
      const n = i + 1;
      const hit = PALETTE_LITERAL.test(line);
      if (hit && !allow.has(n) && !isColorMixFallback(lines, i)) stray.push(`${rel}:${n}`);
      if (!hit && allow.has(n)) stray.push(`${rel}:${n} allowlist is stale`);
    });
  }
  assert.deepEqual(stray, []);
  const box = read('public/css/components.css').match(/\.modal__box \{[^}]+\}/);
  assert.ok(box);
  assert.match(box[0], /var\(--modal-top\)/);
  assert.match(box[0], /var\(--modal-bottom\)/);
  assert.doesNotMatch(box[0], /#1c2320|#111513/);
});

test('可露希尔\'s avatar frame is its 首领伤害 ranking frame, placed around the portrait in the official geometry', () => {
  const row = OWN_UI_SPRITES.ac_s_closur.own_avatar_frame;
  assert.equal(row.sprite, 'sprites/img_player_damage_frame02.webp');
  assert.deepEqual([...row.slice], [26, 0, 15, 0]);
  assert.deepEqual({ unit: row.around.unit, out: [...row.around.out] }, { unit: 70, out: [13.4, 5.3, 0, 5.3] });
  const group = 'themes/ac_s_closur';
  const got = resolveOwnUiSprites({ [group]: { 'sprites/img_player_damage_frame02.webp': { path: `/assets/local/${group}/sprites/img_player_damage_frame02.webp` } } }, 'ac_s_closur', new Set());
  assert.deepEqual(got.own_avatar_frame.around, { unit: 70, out: [13.4, 5.3, 0, 5.3] });
  const css = readFileSync(new URL('../../public/css/ui-theme.css', import.meta.url), 'utf8');
  assert.match(css, /\[data-sp-own-around~="own_avatar_frame"\]\[data-sp-slice~="own_avatar_frame"\] \.team \.pavatar::after \{[^}]*--ava-u: calc\(var\(--pa\) \/ var\(--sp-own-ava-unit, 70\)\)/);
});
