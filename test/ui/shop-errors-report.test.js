// The canvas shop's errors reach the 问题反馈 report (DESIGN §37.478). A player's 可露希尔 shop showed no operator
// portraits or profession marks (round 103) and nothing in the copied diagnostics said why: the shop kept its texture
// failures in its own metrics. ShopScene.noteError now also tells `onError`, which the host wires to diag.js
// recordError('shop', …), and the spine character's load failure goes the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ShopScene } from '../../public/js/ui/shop/scene.js';
import { recordError, errorLog, clearErrorLog, buildDiagnostics } from '../../public/js/diag.js';

const src = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('ShopScene.noteError keeps the error for metrics and tells onError; a throwing onError changes nothing', () => {
  const told = [];
  const scene = { errors: [], onError: (m) => told.push(m) };
  ShopScene.prototype.noteError.call(scene, 'texture /assets/char/portrait/char_x_1.png: load failed');
  assert.deepEqual(scene.errors, ['texture /assets/char/portrait/char_x_1.png: load failed']);
  assert.deepEqual(told, scene.errors);
  const loud = { errors: [], onError: () => { throw new Error('nope'); } };
  ShopScene.prototype.noteError.call(loud, 42);
  assert.deepEqual(loud.errors, ['42']);
  const bare = { errors: [], onError: null };
  ShopScene.prototype.noteError.call(bare, 'x');
  assert.deepEqual(bare.errors, ['x']);
});

test('a shop error noted through the host wiring is a `shop` entry of the copied report, host cut from the URL', () => {
  clearErrorLog();
  const scene = { errors: [], onError: (m) => recordError('shop', m) };
  ShopScene.prototype.noteError.call(scene, 'texture https://my.server.example:3000/assets/prof/mark_tank.png: load failed');
  ShopScene.prototype.noteError.call(scene, 'texture /assets/char/portrait/char_y_1.png: 8192x8192 exceeds 4096');
  const log = errorLog();
  assert.deepEqual(log.map((e) => e.source), ['shop', 'shop']);
  assert.ok(!log[0].message.includes('my.server.example'), log[0].message);
  const text = buildDiagnostics({ entries: log });
  assert.match(text, /shop: texture .*\/assets\/prof\/mark_tank\.png: load failed/);
  assert.match(text, /shop: texture \/assets\/char\/portrait\/char_y_1\.png: 8192x8192 exceeds 4096/);
  clearErrorLog();
});

test('the host passes recordError("shop", …) to its scene, routes its own errors through noteError, and so does spine', () => {
  const host = src('public/js/ui/shop/host.js');
  assert.match(host, /import \{ recordError \} from '\.\.\/\.\.\/diag\.js';/);
  assert.match(host, /onError: \(message\) => recordError\('shop', message\)/);
  assert.doesNotMatch(host, /scene\.errors\.push\(/, 'every host error goes through scene.noteError');
  const scene = src('public/js/ui/shop/scene.js');
  assert.match(scene, /onError: \(message\) => this\.noteError\(message\)/, "the renderer's texture errors use noteError");
  assert.match(src('public/js/ui/shop/spineView.js'), /this\.scene\.onError\(`spine: \$\{this\.debug\.error\}`\)/);
});
