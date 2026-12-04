// §37.457 (the owner, 2026-12-04): the interface theme reaches the bond board sprites (one mint picture for every theme),
// and a dialog closes at its top-right corner — on 可露希尔's frame, on the ✕ the frame draws there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { applyThemeTo, assessTheme, cssTintRgb, ownUiTint, themeDeclarations } from '../../shared/uiTheme.js';
import { OWN_UI_SPRITES, ownUiCssText, resolveOwnUiSprites } from '../../public/js/ui/ownUi.js';
import { applyOfficialOwnSprites } from '../../public/js/uiTheme.js';

const { Modal } = await import('../../public/js/ui/components.js');
const { options } = await import('../../public/vendor/preact.module.js');
/** Call Modal as a render would: its hooks need a current component (preact's render hook `__r`, as bond-covenant.test.js). */
const modal = (props) => {
  options.__r?.({ __c: { setState() {}, __h: [] } }); // __h: its layout effect's queue (useModalFocus)
  return Modal(props);
};

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const ACCENT = [0x4e, 0xd8, 0xaf].map((n) => n / 255);
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const tinted = (filter) => {
  const m = /^hue-rotate\((-?\d+)deg\) saturate\(([\d.]+)\) brightness\(([\d.]+)\)$/.exec(filter);
  assert.ok(m, filter);
  return cssTintRgb(ACCENT, Number(m[1]), Number(m[2]), Number(m[3]));
};

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);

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

// the official packs are extracted from the local client and never committed (docs/ASSETS.md): this case runs where they are installed
const OFFICIAL = ['ac_s_closur', 'ac_n_iron', 'ac_n_initial'].map((id) => `public/assets/local/themes/${id}/theme.json`);
const officialAbsent = OFFICIAL.some((rel) => !existsSync(new URL(`../../${rel}`, import.meta.url)));

test('the bond tint carries the mint accent onto each official theme\'s light colour', { skip: officialAbsent && 'the official theme packs are not installed here' }, () => {
  for (const id of ['ac_s_closur', 'ac_n_iron', 'ac_n_initial']) {
    const { colors } = JSON.parse(read(`public/assets/local/themes/${id}/theme.json`));
    const filter = ownUiTint(colors);
    const got = tinted(filter);
    const want = rgbOf(colors.skinLightColor);
    // the brightness bound (0.8–1.2) keeps the ring's shading: 初始's neon mint is reached within a few steps of 255
    const far = Math.max(...got.map((v, i) => Math.abs(v - want[i]))) * 255;
    assert.ok(far <= 40, `${id}: ${filter} gives ${got.map((v) => Math.round(v * 255))} for ${colors.skinLightColor} (${far.toFixed(1)} off)`);
  }
  // 可露希尔's cyan closely
  const closur = JSON.parse(read('public/assets/local/themes/ac_s_closur/theme.json')).colors;
  const c = tinted(ownUiTint(closur));
  assert.ok(Math.max(...c.map((v, i) => Math.abs(v - rgbOf(closur.skinLightColor)[i]))) * 255 <= 12);
});

test('the bond tint reaches a saturated cyan, a pale grey-green and a neon mint closely (any pack\'s light colour)', () => {
  for (const [hex, tol] of [['#00d0ff', 12], ['#bad7cf', 6], ['#00ffc4', 40]]) {
    const got = tinted(ownUiTint({ skinLightColor: hex }));
    const far = Math.max(...got.map((v, i) => Math.abs(v - rgbOf(hex)[i]))) * 255;
    assert.ok(far <= tol, `${hex}: ${got.map((v) => Math.round(v * 255))} (${far.toFixed(1)} off)`);
  }
});

test('the bond tint: no colour or the accent itself is no filter; a grey drops the hue; black is a dim grey', () => {
  assert.equal(ownUiTint(null), 'none');
  assert.equal(ownUiTint({}), 'none');
  assert.equal(ownUiTint({ skinLightColor: 'not a colour' }), 'none');
  assert.equal(ownUiTint({ skinLightColor: '#4ed8af' }), 'none');
  assert.equal(ownUiTint({ skinLightColor: '#4ED8AFFF' }), 'none', 'an 8-digit hex: alpha ignored');
  assert.match(ownUiTint({ skinLightColor: '#808080' }), /^hue-rotate\(0deg\) saturate\(0\) /);
  assert.equal(ownUiTint({ skinLightColor: '#000000' }), 'saturate(0) brightness(0.7)');
  assert.notEqual(ownUiTint({ skinDarkColor: '#2E38FF' }), 'none', 'the dark colour stands in for a missing light one');
  const f = ownUiTint({ skinLightColor: '#ff8800' });
  const [, sat, bright] = /saturate\(([\d.]+)\) brightness\(([\d.]+)\)/.exec(f).map(Number);
  assert.ok(sat >= 0 && sat <= 2.5 && bright >= 0.8 && bright <= 1.2, f);
});

test('the derived rule carries the tint and the untinted backing colour; nothing without colours', () => {
  const css = ownUiCssText({ skinLightColor: '#00D2FF', skinDarkColor: '#2E38FF' });
  assert.match(css, /^html\[data-sp-match\] \{/);
  assert.match(css, /--sp-own-tint: hue-rotate\(-?\d+deg\) saturate\([\d.]+\) brightness\([\d.]+\);/);
  assert.match(css, /--sp-own-tint-base: #59f4ca;/);
  assert.doesNotMatch(ownUiCssText({ skinLightColor: '#4ed8af' }), /--sp-own-tint/);
  assert.equal(ownUiCssText(null), '');
  const bond = read('public/css/screens/bond.css');
  assert.match(bond, /html\[data-sp-match\] \.bond\.is-sprite \.bond__disc::before,\s*html\[data-sp-match\] \.bond\.is-sprite \.bond__core::before \{ filter: var\(--sp-own-tint, none\); \}/);
  assert.match(bond, /\.bond__core::before \{ background-color: var\(--sp-own-tint-base, var\(--mint-400\)\); \}/);
  assert.match(bond, /html\[data-sp-match\] \.bond\.is-disabled \.bond__disc::before \{ filter: grayscale\(1\) brightness\(\.55\); \}/);
  assert.match(bond, /html\[data-sp-match\] \.bond\.is-disabled \.bond__core::before \{ filter: none; \}/, 'the greyed core is not darkened twice');
});

test('可露希尔\'s dialog frame names its drawn ✕; the page gets its position and flag, and loses them on a switch', () => {
  assert.deepEqual({ ...OWN_UI_SPRITES.ac_s_closur.own_dialog.close }, { right: 16, top: 13 });
  for (const id of ['ac_n_iron', 'ac_n_initial']) assert.equal(OWN_UI_SPRITES[id].own_dialog.close, undefined, id);
  const group = 'themes/ac_s_closur';
  const file = 'sprites/window_main_frame.webp';
  const groups = { [group]: { [file]: { path: `/assets/local/${group}/${file}` } } };
  assert.deepEqual(resolveOwnUiSprites(groups, 'ac_s_closur', new Set()).own_dialog.close, { right: 16, top: 13 });
  assert.equal(resolveOwnUiSprites(groups, 'ac_s_closur', new Set(['own_dialog'])).own_dialog, undefined, 'a pack\'s own dialog: no position of ours');

  const root = fakeRoot();
  applyOfficialOwnSprites(root, { id: 'ac_s_closur' }, groups);
  assert.equal(root.props.get('--sp-own-x-r'), '16');
  assert.equal(root.props.get('--sp-own-x-t'), '13');
  assert.equal(root.dataset.spOwnDialogX, '1');
  assert.match(root.dataset.spSlice, /own_dialog/);
  applyOfficialOwnSprites(root, { id: 'ac_n_iron' }, {});
  assert.equal(root.props.has('--sp-own-x-r'), false);
  assert.equal(root.props.has('--sp-own-x-t'), false);
  assert.equal(root.dataset.spOwnDialogX, undefined);
  applyOfficialOwnSprites(root, { id: 'ac_s_closur' }, groups);
  applyOfficialOwnSprites(root, { id: 'ac_s_closur' }, groups, { enabled: false });
  assert.equal(root.dataset.spOwnDialogX, undefined, '自制界面跟随主题 off');
  assert.equal(root.props.size, 0);
});

test('Modal: a closable dialog carries the top-right ✕; closeX shows it and focuses it first', () => {
  let closed = 0;
  const onClose = () => { closed += 1; };
  const plain = modal({ open: true, onClose, title: 'T', children: 'body' });
  const box = [...walk(plain)].find((v) => hasClass(v, 'modal__box'));
  assert.ok(box && !hasClass(box, 'has-x'));
  const x = [...walk(plain)].find((v) => hasClass(v, 'modal__x'));
  assert.ok(x, 'the ✕ is in every closable dialog (shown only where a frame draws one, or with closeX)');
  assert.equal(x.props['aria-label'], '关闭');
  assert.equal(x.props['data-autofocus'], undefined);
  x.props.onClick();
  assert.equal(closed, 1);

  const shown = modal({ open: true, onClose, closeX: true, closeTestId: 'the-close', title: 'T', children: 'body' });
  assert.ok(hasClass([...walk(shown)].find((v) => hasClass(v, 'modal__box')), 'has-x'));
  const sx = [...walk(shown)].find((v) => hasClass(v, 'modal__x'));
  assert.equal(sx.props['data-testid'], 'the-close');
  assert.equal(sx.props['data-autofocus'], '');

  const fixed = modal({ open: true, title: 'T', children: 'body' });
  assert.equal([...walk(fixed)].find((v) => hasClass(v, 'modal__x')), undefined, 'no onClose: no ✕');
  assert.ok(!hasClass([...walk(modal({ open: true, closeX: true, title: 'T' }))].find((v) => hasClass(v, 'modal__box')), 'has-x'));

  const comp = read('public/css/components.css');
  assert.match(comp, /\.modal__x \{ display: none; \}/);
  assert.match(comp, /\.modal__box\.has-x > \.modal__x \{[^}]*position: absolute; top: \.08rem; right: \.08rem;/);
  assert.match(comp, /\.modal__box\.has-x > \.modal__head \{ padding-right:/);
  const ui = read('public/css/ui-theme.css');
  const rule = /html\[data-sp-match\]\[data-sp-own-dialog-x\]\[data-sp-slice~="own_dialog"\] \.modal__box > \.modal__x \{([^}]*)\}/.exec(ui);
  assert.ok(rule, 'the button sits on the frame\'s ✕');
  assert.match(rule[1], /color: transparent/);
  assert.match(rule[1], /top: calc\(var\(--sp-own-x-t, 13\) \* \.0144rem\); right: calc\(var\(--sp-own-x-r, 16\) \* \.0144rem\);/);
  assert.match(rule[1], /transform: translate\(50%, -50%\)/, 'centred on the ✕');
});

const manifest = (images) => JSON.stringify({ spTheme: 1, id: 'own-fan', name: '自制', images });
const imageFile = (path) => ({ path, size: 16, width: 64, height: 64, measured: true });

test('a pack\'s own dialog frame names its drawn ✕ with images.own_dialog.close; a bad value drops only the position', () => {
  const files = [imageFile('ui/dialog.png'), imageFile('ui/panel.png')];
  const ok = assessTheme({ jsonText: manifest({
    own_dialog: { src: 'ui/dialog.png', slice: [38, 62, 16, 124], close: [16, 13] },
    own_panel: { src: 'ui/panel.png', slice: [8, 8, 8, 8], close: [4, 4] },
  }), files });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.images.own_dialog, { path: 'ui/dialog.png', slice: [38, 62, 16, 124], close: [16, 13] });
  assert.deepEqual(ok.images.own_panel, { path: 'ui/panel.png', slice: [8, 8, 8, 8] }, 'only the dialog frame has a close');
  assert.equal(ok.refused.length, 0);
  for (const close of [[1.5, 2], [-1, 3], [1, 2, 3], 'x', [4097, 1], { right: 16, top: 13 }]) {
    const bad = assessTheme({ jsonText: manifest({ own_dialog: { src: 'ui/dialog.png', slice: [38, 62, 16, 124], close } }), files });
    assert.deepEqual(bad.images.own_dialog, { path: 'ui/dialog.png', slice: [38, 62, 16, 124] }, JSON.stringify(close));
    assert.ok(bad.refused.some((row) => row.path === 'images.own_dialog.close' && row.code === 'bad-close'), JSON.stringify(close));
  }
  assert.match(read('public/js/ui/themeSettings.js'), /case 'bad-close': return t\('关闭按钮位置无效'\);/);
  for (const lang of ['en', 'ja', 'ko', 'zh-TW']) {
    assert.ok(JSON.parse(read(`public/i18n/${lang}.json`))['关闭按钮位置无效'], lang);
  }
});

test('the declarations carry a pack\'s ✕ position with a slice; the page flag follows the pack and survives the official pass', () => {
  const pack = (close, slice = [38, 62, 16, 124]) => ({ id: 'own-fan', images: { own_dialog: { url: 'blob:test/dialog', slice, ...(close ? { close } : {}) } } });
  const decl = themeDeclarations(pack([16, 13]));
  assert.equal(decl.props['--sp-own-x-r'], '16');
  assert.equal(decl.props['--sp-own-x-t'], '13');
  assert.equal(decl.dialogX, true);
  assert.equal(themeDeclarations(pack([16, 13], null)).dialogX, false, 'no slice: no frame corner to measure from');
  assert.equal(themeDeclarations(pack(['16', 'x'])).dialogX, false, 'a damaged stored value');
  assert.equal(themeDeclarations(pack(null)).dialogX, false);
  assert.equal(themeDeclarations(null).dialogX, false);

  const root = fakeRoot();
  applyThemeTo(root, pack([16, 13]));
  assert.equal(root.dataset.spOwnDialogX, '1');
  assert.equal(root.props.get('--sp-own-x-r'), '16');
  applyOfficialOwnSprites(root, pack([16, 13]), {}); // a third-party pack: the official pass clears only its own extras
  assert.equal(root.dataset.spOwnDialogX, '1');
  assert.equal(root.props.get('--sp-own-x-t'), '13');
  applyThemeTo(root, pack(null));
  assert.equal(root.dataset.spOwnDialogX, undefined);
  assert.equal(root.props.has('--sp-own-x-r'), false);
  applyThemeTo(root, pack([16, 13]));
  applyThemeTo(root, null);
  assert.equal(root.dataset.spOwnDialogX, undefined, 'no pack');

  // 可露希尔 after a pack with its own ✕: the official default takes over, then a pack without one clears it
  const group = 'themes/ac_s_closur';
  const groups = { [group]: { 'sprites/window_main_frame.webp': { path: `/assets/local/${group}/sprites/window_main_frame.webp` } } };
  applyThemeTo(root, pack([20, 20]));
  applyThemeTo(root, { id: 'ac_s_closur', builtin: false, colors: {} });
  applyOfficialOwnSprites(root, { id: 'ac_s_closur' }, groups);
  assert.equal(root.dataset.spOwnDialogX, '1');
  assert.equal(root.props.get('--sp-own-x-r'), '16');
  applyThemeTo(root, pack(null));
  applyOfficialOwnSprites(root, pack(null), groups);
  assert.equal(root.dataset.spOwnDialogX, undefined);
  assert.equal(root.props.has('--sp-own-x-r'), false);
});
