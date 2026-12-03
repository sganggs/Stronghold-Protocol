// §37.438: the 最终攻势 plate and the theme's finalAssault picture. An official pack's picture is its top bar's leader
// window (可露希尔: boss_window_back_expand, 332×60, sliced [0, 38, 0, 38]); painted on the plate's full-screen root its two
// end caps stood as squeezed strips down both screen edges (owner's round-14 screenshot, 2026-12-03).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { themeDeclarations, OFFICIAL_THEMES } from '../../shared/uiTheme.js';

const banners = Object.freeze({ finalAssault: { url: 'blob:fa', slice: [0, 38, 0, 38] }, coop: { url: 'blob:c' }, bossDamage: { url: 'blob:b' } });

test('an official pack keeps its 最终攻势 window in the top bar, off the plate; a custom pack paints the plate', () => {
  for (const { id } of OFFICIAL_THEMES) {
    const d = themeDeclarations({ id, banners });
    assert.ok(!d.banners.includes('finalAssault') && !d.slices.includes('finalAssault'), id);
    assert.equal(d.props['--sp-banner-finalAssault'], undefined, id);
    assert.ok(d.banners.includes('coop') && d.banners.includes('bossDamage'), `${id} keeps its other banners`);
  }
  const custom = themeDeclarations({ id: 'my-skin', banners });
  assert.ok(custom.banners.includes('finalAssault') && custom.slices.includes('finalAssault'));
  assert.equal(custom.props['--sp-slice-px-finalAssault'], '0px 38px 0px 38px');
});

test('ui-theme.css paints a 最终攻势 picture on the visible panel (a sliced one from its ::before), never on the full-screen root', () => {
  const css = readFileSync(new URL('../../public/css/ui-theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].split(',').map((s) => s.trim()), body: m[2] }));
  const plate = rules.flatMap((r) => r.sel.filter((s) => s.includes('.bpl--final')).map((s) => ({ s, body: r.body })));
  assert.ok(plate.length >= 3);
  for (const { s } of plate) assert.match(s, /\.bpl__panel(::before)?$/, s);
  const framed = plate.filter(({ body }) => /border-image-source/.test(body));
  assert.ok(framed.length && framed.every(({ s, body }) => s.endsWith('::before') && /position:\s*absolute/.test(body) && /inset:\s*0/.test(body)));
});
