// Overlays and the GPU tile memory of phones and tablets (ui/cover.js, DESIGN §37.413):
//   - coverTargets: under the topmost full-screen overlay, every sibling along its ancestor line up to .app-root is
//     covered (the route's screen, the app backdrop, the overlays under it); an overlay above it (a dialog) and the
//     always-on-top hosts (toasts, banners, the floating version vote) are not; a dim overlay covers nothing
//   - every full-screen overlay registers as 'full' (the theme screen, 干员调配, 统计数据, S.W.E.E.P. and its codex, the
//     pickers on the opaque proto veil, 选择同盟方式); every Modal registers (useModalFocus), 玩法说明 as 'dim'
//   - the shared rules: covered → visibility hidden, held → animation none; no backdrop blur on touch devices; the app
//     backdrop is not drawn under a screen that paints all of itself; the overlays' own one-off rules are gone
//   - the always-on backdrops stay small: 规程's turning rays are the visible disc only; the 盟约 scene keeps
//     will-change only while it fades, and its loop holds under an overlay

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const { coverTargets, COVER_KEEP } = await import('../../public/js/ui/cover.js');

/** A minimal element: classes, children, parentElement, contains, matches (class selectors and [data-cover-keep]). */
class El {
  constructor(cls = '', attrs = {}) { this.cls = cls.split(' ').filter(Boolean); this.attrs = attrs; this.children = []; this.parentElement = null; }
  add(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } return this; }
  contains(o) { for (let n = o; n; n = n.parentElement) if (n === this) return true; return false; }
  matches(sel) {
    return sel.split(',').map((s) => s.trim()).some((s) => (s.startsWith('[') ? s.slice(1, -1) in this.attrs : this.cls.includes(s.slice(1))));
  }
}
const names = (set) => [...set].map((e) => e.cls[0] || '?').sort();

/** .app-root > .app-bg, the lobby (backdrop, topbar, stage), the hosts; returns the parts by name. */
function page() {
  const root = new El('app-root');
  const bg = new El('app-bg');
  const lobby = new El('lobby-screen');
  const backdrop = new El('hub-reg'), top = new El('topbar'), stage = new El('hub-stage');
  lobby.add(backdrop, top, stage);
  const toasts = new El('toast-host'), banner = new El('conn-banner'), vote = new El('vervote--float');
  const uiHosts = new El('ui-hosts'), tip = new El('tooltip');
  root.add(bg, lobby, toasts, banner, uiHosts, tip, vote);
  return { root, bg, lobby, backdrop, top, stage, toasts, banner, vote, uiHosts, tip };
}

test('a full-screen overlay at the root covers the screen, the backdrop and the hosts — not the toasts, banners or the vote', () => {
  const p = page();
  const theme = new El('tscr');
  p.root.add(theme);
  assert.deepEqual(names(coverTargets([{ kind: 'full', el: theme }], p.root)), ['app-bg', 'lobby-screen', 'ui-hosts']);
});

test('a full-screen dialog inside the screen covers the screen\'s other children and the root\'s, never its own screen', () => {
  const p = page();
  const veil = new El('modal');
  veil.add(new El('modal__box'));
  p.lobby.add(veil);
  const got = coverTargets([{ kind: 'full', el: veil }], p.root);
  assert.deepEqual(names(got), ['app-bg', 'hub-reg', 'hub-stage', 'topbar', 'ui-hosts']);
  assert.ok(!got.has(p.lobby), 'the screen that holds the dialog stays (its own background is one solid layer)');
});

test('a dim overlay covers nothing; the topmost full one decides; a dialog above it stays visible, wherever it is mounted', () => {
  const p = page();
  const settings = new El('modal');
  p.uiHosts.add(settings);
  assert.equal(coverTargets([{ kind: 'dim', el: settings }], p.root).size, 0);
  // the theme screen opened over the settings dialog: the dialog's host is covered
  const theme = new El('tscr');
  p.root.add(theme);
  assert.ok(coverTargets([{ kind: 'dim', el: settings }, { kind: 'full', el: theme }], p.root).has(p.uiHosts));
  // a confirm dialog over the theme screen, mounted in the hosts before it: the hosts stay, the screen goes
  const confirm = new El('modal');
  p.uiHosts.add(confirm);
  const got = coverTargets([{ kind: 'full', el: theme }, { kind: 'dim', el: confirm }], p.root);
  assert.ok(!got.has(p.uiHosts) && got.has(p.lobby) && got.has(p.bg));
  // 统计数据 over 干员调配: the loadout is covered too
  const lo = new El('lo'), st = new El('st');
  p.root.add(lo, st);
  const both = coverTargets([{ kind: 'full', el: lo }, { kind: 'full', el: st }], p.root);
  assert.ok(both.has(lo) && both.has(p.lobby) && !both.has(st));
});

test('an overlay outside the root (detached) covers nothing; [data-cover-keep] is kept like the listed hosts', () => {
  const p = page();
  const loose = new El('tscr');
  assert.equal(coverTargets([{ kind: 'full', el: loose }], p.root).size, 0);
  const pinned = new El('my-plugin-hud', { 'data-cover-keep': '' });
  const theme = new El('tscr');
  p.root.add(pinned, theme);
  assert.ok(!coverTargets([{ kind: 'full', el: theme }], p.root).has(pinned));
  for (const sel of ['.toast-host', '.conn-banner', '.trusted-banner', '.vervote--float', '.tooltip', '[data-cover-keep]']) assert.ok(COVER_KEEP.includes(sel), sel);
});

test('every full-screen overlay registers as full, every Modal and 玩法说明 as an overlay (§37.413)', () => {
  const comp = read('public/js/ui/components.js');
  // the focus is read before the cover hides the opener and given back after it is drawn again (review fix: a covered
  // opener loses the focus and cannot take it back)
  assert.match(comp, /export function useModalFocus\(open, onClose, boxRef, \{ cover = 'dim' \} = \{\}\) \{/);
  assert.match(comp, /const prevFocus = [^\n]*document\.activeElement : null;\n {4}const uncover = openCover\(cover, boxRef\);/);
  assert.match(comp, /uncover\(\);\n {6}prevFocus\?\.focus\?\.\(\);/);
  assert.match(comp, /useLayoutEffect\(\(\) => \{ if \(open\) refreshCover\(\); \}\);/, 'a replaced element is followed');
  assert.match(comp, /cover = 'dim', children \}\) \{\n  const boxRef = useRef\(null\);\n  useModalFocus\(open, onClose, boxRef, \{ cover \}\);/);
  assert.match(read('public/js/screens/themeScreen.js'), /useModalFocus\(true, back, boxRef, \{ cover: 'full' \}\)/);
  assert.match(read('public/js/screens/loadout.js'), /useCover\(true, 'full', loRef\);[\s\S]*<div ref=\$\{loRef\} class=\$\{cx\('lo',/);
  assert.match(read('public/js/screens/stats.js'), /useCover\(true, 'full', boxRef\)/);
  assert.match(read('public/js/ui/guide.js'), /useCover\(open, 'dim', veilRef\);[\s\S]*<div ref=\$\{veilRef\} class="guide"/);
  const sweep = read('public/js/screens/sweep.js');
  assert.equal(sweep.match(/veilClass="sw-veil" cover="full"/g)?.length, 2, 'the report and the codex');
  const lobby = read('public/js/screens/lobby.js');
  assert.equal(lobby.match(/veilClass="proto-veil" cover="full"/g)?.length, 3, '选择模拟协议, 请选择模拟难度, 选择同盟方式');
  // the opaque proto veil is what makes them full-screen
  assert.match(read('public/css/screens/lobby.css'), /\.modal\.proto-veil \{ padding: 0; background: #0b0c0c;/);
});

test('the shared rules replace the overlays\' own ones; touch devices draw no backdrop blur; the app backdrop under opaque screens', () => {
  const theme = read('public/css/theme.css');
  assert.match(theme, /\[data-covered\] \{ visibility: hidden !important; \}\n\[data-covered\], \[data-covered\] \*, \[data-covered\] \*::before, \[data-covered\] \*::after \{ transition: none !important; \}/);
  assert.match(theme, /\[data-held\], \[data-held\]::before, \[data-held\]::after \{ animation: none !important; \}/);
  assert.match(theme, /\.app-root > \.lobby-screen ~ \.app-bg, \.app-root > \.settle ~ \.app-bg, \.app-root > \.screen\[data-opaque\] ~ \.app-bg \{ visibility: hidden; \}/);
  assert.doesNotMatch(theme, /:has\(/, 'no :has() (Firefox ESR 115, Safari < 15.4: client-static.test.js)');
  // the sibling rule needs the backdrop after the screen; its z-index (0 < --z-screen 1) keeps it under every screen
  assert.match(read('public/js/main.js'), /<\$\{Screen\} key=\$\{route\} \/>`\}\n {4}<div class="app-bg" aria-hidden="true"><\/div>/);
  assert.match(theme, /--z-screen: 1;/);
  const app = read('public/js/render/app.js');
  assert.match(app, /board3dCanvas = c3;\n {6}markOpaque\(true\);/, 'the 3D field marks its screen while it is on');
  assert.equal(app.match(/markOpaque\(false\);/g)?.length, 2, 'and unmarks it when the field goes (disable3d, destroy)');
  assert.match(read('public/js/render/board3d/scene.js'), /alpha: false/, 'the 3D field is opaque: nothing under it shows');
  assert.match(read('public/css/devices.css'), /\.sp-coarse \*, \.sp-coarse \*::before, \.sp-coarse \*::after \{ -webkit-backdrop-filter: none !important; backdrop-filter: none !important; \}/);
  for (const f of ['public/js/screens/loadout.js', 'public/js/screens/stats.js', 'public/css/screens/loadout.css', 'public/css/screens/stats.css']) {
    assert.doesNotMatch(read(f), /sp-loadout-open|sp-stats-open/, f);
  }
  assert.doesNotMatch(read('public/js/screens/lobby.js'), /data-covered=/);
  assert.doesNotMatch(read('public/css/screens/game.css'), /visibility: visible/, 'a covered screen must not show a child through');
});

test('the always-on backdrops stay small: 规程\'s rays are the visible disc, the 盟约 scene fades on layers only while it fades', () => {
  const lobby = read('public/css/screens/lobby.css');
  const rays = lobby.match(/\.hub-reg__rays \{[^}]*\}/)?.[0] || '';
  assert.match(rays, /width: 105\.4vmax;\s*height: 105\.4vmax;/);
  assert.match(rays, /mask: radial-gradient\(closest-side, #000 19\.35%, transparent 100%\);/, 'the old fade (12 % → 62 % of 85vmax), rescaled');
  const sizes = lobby.replace(/\/\*[\s\S]*?\*\//g, '').match(/\d+(?:\.\d+)?vmax/g) || [];
  assert.ok(sizes.every((v) => parseFloat(v) <= 110), `no square much larger than the screen: ${sizes.join(' ')}`);
  // the title screen's 规程 still (the opening's last frame) draws the same sun: the same disc, still on touch
  const title = read('public/css/screens/title.css');
  const titleRays = title.match(/\.rf \[data-n="effect_season_on"\]::before \{[^}]*\}/)?.[0] || '';
  assert.match(titleRays, /width: 14\.88rem;\s*height: 14\.88rem;/);
  assert.match(titleRays, /mask: radial-gradient\(closest-side, #000 19\.35%, transparent 100%\);/);
  assert.match(title, /\.sp-coarse \.rf \[data-n="effect_season_on"\]::before \{ animation: none; \}/);
  assert.match(read('public/css/devices.css'), /\.sp-coarse \.hub-reg__rays \{ animation: none; \}/);
  const scene = read('public/js/ui/allianceScene.js');
  assert.match(scene, /\.spa-scene\{position:absolute;inset:0;overflow:hidden\}\nhtml:not\(\.sp-coarse\) \.spa-stage:not\(\[data-still\]\) \.spa-scene\{will-change:opacity\}/,
    'a desktop fades on layers, a touch device repaints');
  assert.match(scene, /if \(heldAt != null\) \{ still\(true\); return; \}/);
  assert.match(scene, /still\(idle > 0\.05\);/);
  assert.match(scene, /if \(cycleOrigin != null\) cycleOrigin \+= performance\.now\(\) - heldAt;/, 'the cycle goes on where it was');
});
