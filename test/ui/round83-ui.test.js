// test/ui/round83-ui.test.js — community UI reports of round 83 (after 0.4.0).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('规程 shop on a short landscape screen: one unclipped row at the desktop proportion, so the armed card lift is never cut (#963, 2026-11-29)', () => {
  const reg = read('public/css/screens/game-reghud.css');
  const bar = read('public/js/ui/shopBar.js');
  const panel = read('public/js/ui/gameLogic/panel.js');
  // #963: the short-screen scroll box clipped the armed card's lift. Since 2026-11-29 (the owner: the phone's 规程 shop
  // was far smaller than before) there is no short-screen block at all: no scroll box, no 1.2rem cards, no 1× cap
  assert.doesNotMatch(reg, /@media \(max-height: 430px\)/, 'no short-landscape block for the 规程 shop');
  assert.doesNotMatch(reg, /@media \(max-width: 900px\)/, 'no narrow-screen cap or wrap');
  assert.doesNotMatch(reg, /\.shopbar--reg \.shopbar__row \{[^}]*overflow-y:\s*auto/, 'the row never scrolls (so it never clips)');
  assert.doesNotMatch(reg, /\.shopbar--reg \.scard \{\s*width:\s*1\.2rem/, 'the cards keep 1.55rem × 1.87rem');
  assert.match(reg, /\.shopbar--reg \.shopbar__cards > \*, \.shopbar--reg \.shopbar__row > \* \{ flex-shrink: 0; \}/, 'a flex row does not squeeze the cards');
  // the cluster's scale fits the room on every screen: up to --reg-k-max, below 1× on a narrow phone, never above a
  // share of the height
  assert.match(bar, /const REG_K_MIN = 0\.6;/);
  assert.match(bar, /Math\.max\(REG_K_MIN, Math\.min\(kMax, avail \/ w, kH\)\)/);
  assert.doesNotMatch(bar, /kMax <= 1/, 'no early return that left a narrow screen unscaled');
  assert.doesNotMatch(panel, /_SHORT/, 'the detail card above the shop uses one inset');
});

/** The comma-separated layers of a CSS value, commas inside parentheses kept. */
function topLevelLayers(value) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

test('theme pictures: no colour inside a background-image list (the whole declaration would be dropped; round 83)', () => {
  const css = read('public/css/ui-theme.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, value] of css.matchAll(/background-image:\s*([^;}]+)/g)) {
    for (const layer of topLevelLayers(value)) {
      assert.doesNotMatch(layer.trim(), /^(rgba?|hsla?)\(|^#[0-9a-f]{3,8}$/i, `not an <image>: ${value.trim()}`);
    }
  }
});
