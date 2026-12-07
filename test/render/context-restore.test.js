// test/render/context-restore.test.js — the field view after its WebGL context is lost and restored (a phone's screen
// going off; the owner's report of 2026-11-29: garbled sprites over the field after waking the phone). The official
// effects draw into the Pixi canvas's context with GL objects of their own (render/vfx/gl.js): render/app.js drops them
// on Pixi's contextChange, and clears the impostor pages (their pixels are gone) so every impostor is redrawn.
// Browser counterpart: test/render/context-restore.browser.test.js (RENDER_E2E: a real loss in headless Chrome).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installFakePixi } from './fakepixi.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('ImpostorAtlas.contextLost: every page is cleared on its next render, nothing stays queued', async () => {
  installFakePixi();
  const P = globalThis.PIXI;
  P.BLEND_MODES.ERASE = P.BLEND_MODES.ERASE ?? 9;
  // a mask Graphics with a rectangle (the slot's scissor) and a stencil switch on the page framebuffer
  if (!P.RenderTexture.prototype.framebuffer) Object.defineProperty(P.RenderTexture.prototype, 'framebuffer', { get() { return { enableStencil() {} }; } });
  const { ImpostorAtlas } = await import('../../public/js/render/impostor.js');
  const renders = [];
  const atlas = new ImpostorAtlas({ resolution: 1, render: (obj, opts) => renders.push(opts.clear) });
  const a = atlas.alloc(100, 140);
  const b = atlas.alloc(90, 120, { clip: true });
  assert.ok(a && b, 'slots on a main and a clip page');
  const sk = new P.Container();
  atlas.park(sk);
  atlas.draw(a, sk, { a: 1, d: 1, tx: 0, ty: 0 });
  atlas.flush();
  assert.deepEqual(renders, [true], 'a page is cleared on its first render only');
  atlas.draw(a, sk, { a: 1, d: 1, tx: 0, ty: 0 });
  atlas.flush();
  assert.deepEqual(renders, [true, false]);
  atlas.draw(a, sk, { a: 1, d: 1, tx: 0, ty: 0 });   // queued when the context goes
  atlas.contextLost();
  assert.ok(atlas.pages.every((p) => p.cleared === false && p.queued === 0), 'the restored framebuffers are cleared before any slot is drawn again');
  atlas.draw(a, sk, { a: 1, d: 1, tx: 0, ty: 0 });
  atlas.flush();
  assert.equal(renders.at(-1), true, 'the first render after the restore clears the page');
  atlas.destroy();
});

test('render/app.js rebuilds the effects and redraws the impostors on Pixi\'s contextChange', () => {
  const app = read('public/js/render/app.js');
  const at = app.indexOf('const onContextChange = {');
  assert.ok(at > 0, 'a contextChange listener');
  const block = app.slice(at, app.indexOf('\n  };', at));
  for (const call of ['ofx.contextLost()', 'terrainOfx.contextLost()', 'impostors.contextLost()']) assert.ok(block.includes(call), call);
  assert.match(block, /for \(const v of views\.values\(\)\) if \(v\.imp\) v\.imp\.dirty = true;/, 'battle / prep impostors redrawn');
  assert.match(block, /for \(const v of penViews\.values\(\)\) if \(v\.imp\) v\.imp\.dirty = true;/, 'pen impostors redrawn');
  assert.match(app, /app\.renderer\.runners\.contextChange\.add\(onContextChange\)/, 'registered on the renderer');
  assert.match(app, /app\.view\.addEventListener\?\.\('webglcontextlost', onGlLost\)/, 'losses counted for the report');
  assert.match(app, /units: views\.size, glLost,/, 'stats() carries the count');
});

test('the official effects draw nothing on a lost context and drop their objects on contextLost', async () => {
  const sys = read('public/js/render/vfx/system.js');
  const at = sys.indexOf('renderPass(pass, renderer, selectedItems = null) {');
  const body = sys.slice(at, sys.indexOf('\n  }\n', at));
  assert.match(body, /gl\.isContextLost\(\)\) return;/, 'renderPass returns on a lost context');
  assert.ok(body.indexOf('isContextLost') < body.indexOf('new FxGL('), 'before a renderer could be built on it');
  assert.match(sys, /contextLost\(\) \{\s*this\.glr = null;\s*this\.lib\.dropImages\(\);/, 'contextLost drops the GL renderer and the uploaded images');
  assert.match(sys, /destroy\(\) \{[\s\S]*?this\.lib\?\.dropImages\?\.\(\);/, 'destroy releases decoded FxLibrary images on teardown');
});
