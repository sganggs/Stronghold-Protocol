// test/ui/countdown-strategy.test.js — community report 「可露希尔主题的倒计时会挡住那些要拖动或者点击使用的策略」: the
// strategy column (`.gm__effects`: the band command a 规程 strategy is dragged or clicked from, and the effect icons) sat at
// a fixed 2.4rem while an official pack's countdown (可露希尔's TV, 2.95rem tall at the official 1.44×) and the ready face
// laid over its lower part (`.readywrap--pf`, z-index 3) reached further down, so the face covered the command. The
// column now starts under the pack's countdown cluster (ui/prefab/hud.js countdownFoot → screens/game.js
// `--gm-cd-foot`). Synthetic prefabs only (geometry against the countdown sizes); no official file.
// Run: node --test test/ui/countdown-strategy.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePack } from '../../public/js/ui/prefab/view.js';
import { countdownFoot, cornerOffset, OFFICIAL_SCALE, READY_COUNT_REM } from '../../public/js/ui/prefab/hud.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

const R = (size, pos = [0, 0]) => ({ anchors: { min: [0.5, 0.5], max: [0.5, 0.5] }, pivot: [0.5, 0.5], sizeDelta: size, anchoredPosition: pos });
/** a flat-colour Image (no sprite): drawn, and counted in the prefab's bounds */
const flat = (color) => ({ type: 'simple', color });
const UNIT = OFFICIAL_SCALE / 100;

/**
 * A synthetic countdown the size of a tall official one (242×205 units), a last-seconds light that reaches far below it
 * (off at the normal status, on at cd_color_last, as 乌萨斯齐心团's light_last), and a ready face (169×83) at `faceY`.
 */
function pack({ faceY = -20, ready = true, countdown = true } = {}) {
  const prefabs = {};
  if (countdown) {
    prefabs.panel_countdown = {
      name: 'panel_countdown', rect: R([0, 0]),
      status: [
        { name: 'cd_color_normal', ops: [{ t: 1, node: 3, on: false }] },
        { name: 'cd_color_last', ops: [{ t: 1, node: 3, on: true }] },
      ],
      children: [
        { name: 'tv', id: 2, rect: R([242, 205]), image: flat('#3A6FD8') },
        { name: 'light_last', id: 3, active: false, rect: R([300, 400], [0, -100]), image: flat('#FF0000') },
      ],
    };
  }
  if (ready) {
    prefabs.panel_prep_ready = {
      name: 'panel_prep_ready', rect: R([0, 0]),
      scripts: [{ anims: { _animationLocation: { clip: 'btn_ready_switch', on: 4 } } }],
      children: [{ name: 'btn_ready', id: 4, rect: R([169, 83], [0, faceY]), image: flat('#E0245E') }],
    };
  }
  return makePack({}, 'themes/x', { spPrefabs: 1, prefabs, clips: {} });
}

test('the countdown cluster\'s foot: the countdown\'s frame, or the ready face over it plus the 已就绪 line, whichever is lower', () => {
  // face at y −20 (Unity, up): its box is 81..164 units under the TV's top edge; + the line < the TV's 205
  assert.equal(cornerOffset(pack()).y, '1.1664rem', 'the face sits 81 units under the top (cornerOffset, unchanged)');
  assert.equal(countdownFoot(pack()), Number((205 * UNIT).toFixed(4)), 'the TV is the lowest: 2.952rem');
  // face at y −60: 121..204 units under the top, and the 已就绪 line under it reaches past the TV
  assert.equal(countdownFoot(pack({ faceY: -60 })), Number((204 * UNIT + READY_COUNT_REM).toFixed(4)), 'the face + its line: 3.2376rem');
  // no ready face: the frame alone; no countdown prefab (the hand-made clock) or no pack: nothing to clear
  assert.equal(countdownFoot(pack({ ready: false })), Number((205 * UNIT).toFixed(4)));
  assert.equal(countdownFoot(pack({ countdown: false })), 0);
  assert.equal(countdownFoot(null), 0);
});

test('[ASSUMED] the last seconds\' light does not count: the foot is the normal status\'s frame', () => {
  // the light is 400 units tall: counted, it would push the column 5.76rem down for ten seconds and back
  assert.equal(countdownFoot(pack()), Number((205 * UNIT).toFixed(4)));
});

/** The strategy column's top (rem) as game.css computes it from --gm-cd-foot (0 when unset) and the why line. */
function columnTop(css, foot, why = false) {
  const rule = (sel) => {
    const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`));
    assert.ok(m, `${sel} rule`);
    return m[1];
  };
  const base = rule('.gm__effects');
  assert.match(base, /top: max\(2\.4rem, calc\(var\(--gm-cd-foot, 0rem\) \+ \.3rem\)\);/, 'the column clears --gm-cd-foot by .3rem, never above 2.4rem');
  const top = Math.max(2.4, foot + 0.3);
  if (!why) return top;
  assert.match(rule('.gm.has-readywhy .gm__effects'), /top: calc\(max\(2\.4rem, calc\(var\(--gm-cd-foot, 0rem\) \+ \.3rem\)\) \+ max\(\.3rem, calc\(16px \* var\(--sp-ui, 1\)\)\)\);/,
    'the why line pushes the column further down from the same top');
  return top + 0.3;
}

test('geometry: the strategy column starts under the countdown cluster (the top bar\'s .2rem padding + the foot + a gap)', () => {
  const css = read('public/css/screens/game.css');
  for (const [label, p] of [['a tall TV', pack()], ['a lower ready face', pack({ faceY: -60 })]]) {
    const foot = countdownFoot(p);
    const clusterBottom = 0.2 + foot;
    const top = columnTop(css, foot);
    assert.ok(top >= clusterBottom + 0.1 - 1e-9, `${label}: column ${top}rem, cluster bottom ${clusterBottom}rem`);
    assert.ok(columnTop(css, foot, true) > top, `${label}: the why line moves it further`);
  }
  // the hand-made clock (no pack): the column keeps its old place
  assert.equal(columnTop(css, countdownFoot(null)), 2.4);
  assert.equal(Number(columnTop(css, 0, true).toFixed(4)), 2.7);
});

test('the DP counter under the column moves down as far as the column, so the same rows stay clear of it', () => {
  const css = read('public/css/screens/game.css');
  const m = css.match(/\n\.dpbox \{([^}]*)\}/);
  assert.ok(m, '.dpbox rule');
  assert.match(m[1], /top: calc\(50% \+ max\(0rem, calc\(var\(--gm-cd-foot, 0rem\) - 2\.1rem\)\)\); transform: translateY\(-50%\);/);
  const shift = (foot) => Math.max(0, foot - 2.1);
  for (const foot of [0, countdownFoot(pack()), countdownFoot(pack({ faceY: -60 }))]) {
    assert.ok(Math.abs(shift(foot) - (columnTop(css, foot) - 2.4)) < 1e-9, `foot ${foot}rem: the counter moves with the column`);
  }
});

test('the screen hands the pack\'s foot to the HUD, and a custom countdown picture never grows the hand-made clock', () => {
  const game = read('public/js/screens/game.js');
  assert.match(game, /const cdFoot = useMemo\(\(\) => countdownFoot\(themePf\), \[themePf\]\);/);
  assert.match(game, /const cdFootStyle = cdFoot > 0 \? \{ '--gm-cd-foot': `\$\{cdFoot\}rem` \} : null;/);
  assert.match(game, /<div class=\$\{cx\('gm__hud', hudIn && `is-\$\{hudIn\}`\)\} ref=\$\{hudElRef\} style=\$\{cdFootStyle\}>/, 'on the HUD: the column and the DP counter read it');
  // the countdown / countdown_outer slots (101×71 pictures, docs/THEME-GUIDE.md) are contained backgrounds of the
  // hand-made clock: no width, height or padding of theirs, so the 2.4rem column stays clear of any custom theme's clock
  const theme = read('public/css/ui-theme.css');
  for (const sel of ['html[data-sp-slot~="countdown"] .gtop__right .countdown', 'html[data-sp-slot~="countdown_outer"] .gtop__clock:not(.gtop__clock--pf)']) {
    const at = theme.indexOf(`${sel} {`);
    assert.ok(at >= 0, sel);
    const body = theme.slice(at, theme.indexOf('}', at));
    assert.match(body, /background-size: contain;/, `${sel} is contained`);
    assert.doesNotMatch(body, /(?:^|[\s;{])(?:width|height|min-height|padding|--cd-h)\s*:/, `${sel} sets no size`);
  }
});
