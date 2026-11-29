// The field view after its Pixi canvas loses and regains the WebGL context (a phone's screen going off, a GPU process
// restart — the owner's report of 2026-11-29: garbled sprites over the field after waking the phone), in headless Chrome
// on the battle perf page (public/dev/battle-perf.html, a captured battle run like the match screen runs it):
//   * the official effects drop the GL objects of the lost context (render/vfx/system.js contextLost, called from
//     render/app.js on Pixi's contextChange): no "object does not belong to this context" afterwards — drawing with them
//     bound stale vertex arrays over whatever texture Pixi had bound;
//   * the impostor atlas clears its pages and every impostor is redrawn; the loss is counted for the report (diag.js).
// Screenshots → test/e2e/out/context-restore-*.png.
//
// Opt-in (starts Chrome): RENDER_E2E=1 node --test test/render/context-restore.browser.test.js   (PORT=<n> to pin the port)

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'test/e2e/out');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = process.env.RENDER_E2E === '1' && existsSync(CHROME) && existsSync(path.join(ROOT, 'public/assets/spine'))
  && existsSync(path.join(ROOT, 'public/dev/perf/index.json'));
const skip = enabled ? false : 'set RENDER_E2E=1 (needs Chrome, downloaded assets and the captured perf battles)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('field view after a WebGL context loss', { skip, timeout: 180000 }, () => {
  let srv, browser;
  before(async () => {
    const puppeteer = (await import('puppeteer-core')).default;
    const { startServer } = await import('../../server/index.js');
    srv = await startServer({ port: Number(process.env.PORT) || 0, host: '127.0.0.1', quiet: true });
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] });
    mkdirSync(OUT, { recursive: true });
  });
  after(async () => {
    await browser?.close();
    await srv?.close();
  });

  test('the effects and the impostors are rebuilt on the restored context', async () => {
    const page = await browser.newPage();
    const messages = [];
    page.on('console', (m) => messages.push(`${m.type()}: ${m.text()}`));
    page.on('pageerror', (e) => messages.push(`pageerror: ${e.message}`));
    try {
      // a landscape phone (the report's device class): low quality sends a crowd of a dozen units through the impostor
      // atlas, and the official effects run at their touch-device tier (auto: 精简)
      await page.setViewport({ width: 869, height: 400, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: true });
      await page.goto(`http://127.0.0.1:${srv.port}/dev/battle-perf.html?quality=low&fx=auto&panel=0`);
      await page.waitForFunction('window.__perf && (window.__perf.ready || window.__perf.error)', { timeout: 60000 });
      assert.equal(await page.evaluate(() => window.__perf.error ? String(window.__perf.error) : null), null, 'perf page boot');
      await sleep(6000);
      const before = await page.evaluate(() => window.__perf.view.stats());
      assert.ok(before.units > 0, `a battle on screen (${before.units} units)`);
      assert.equal(before.glLost, 0);
      assert.ok(before.officialFx?.programs > 0, `the official effects drew before the loss (${before.officialFx?.programs} programs)`);
      // only the Pixi canvas loses its context (the 3D board has its own recovery: render/app.js onBoard3dLost). Pixi
      // prevents the loss's default, so Chrome restores the context by itself within a moment: the messages are read
      // from the loss on (before the fix the stale objects' errors filled Chrome's per-context quota at once)
      const mark = messages.length;
      const lost = await page.evaluate(() => {
        const gl = window.__perf.view.debug.app.renderer.gl;
        const ext = gl.getExtension('WEBGL_lose_context');
        if (!ext) return false;
        window.__loseExt = ext;
        ext.loseContext();
        return true;
      });
      assert.ok(lost, 'WEBGL_lose_context available');
      await sleep(800);
      // restore it explicitly too (a no-op when Chrome already did)
      await page.evaluate(() => { try { window.__loseExt.restoreContext(); } catch { /* restored already */ } });
      await sleep(7000);
      await page.screenshot({ path: path.join(OUT, 'context-restore-phone.png') });
      const after = await page.evaluate(() => window.__perf.view.stats());
      const stale = messages.slice(mark).filter((m) => /does not belong to this context|not from the associated program|too many errors/.test(m));
      assert.deepEqual(stale.slice(0, 5), [], 'no GL object of the lost context is used after the restore');
      assert.equal(after.glLost, 1, 'the loss is counted for the report');
      assert.ok(after.units > 0, 'the battle goes on');
      const errors = messages.slice(mark).filter((m) => /^(error|pageerror)/.test(m) && !/favicon|\/(audio|voice)\/|restoreContext/.test(m));
      assert.deepEqual(errors.slice(0, 5), [], 'no page error after the restore');
    } finally {
      await page.close();
    }
  });
});
