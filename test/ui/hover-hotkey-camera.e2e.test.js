// PR #1096 (real browser regression): after a shop-fold zoom, X on a hovered (not selected) operator must not sell the
// neighbouring one. Run with SP_E2E=1 CHROME_PATH=... node --test test/ui/hover-hotkey-camera.e2e.test.js
//
// The pre-fix code re-hit-tested the last pointer position on every keydown; a fold changes the camera from the shop
// framing to the shop-collapsed framing, so the same client point lands on the adjacent tile. The fix records the
// camera params at pointer time and refuses a hover whose projection changed (or is still flying).

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('a shop-fold zoom never redirects X/Q to the neighbouring operator (PR #1096)', { skip: !ENABLED && 'set SP_E2E=1 and CHROME_PATH' }, () => {
  let srv, browser;
  before(async () => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--no-proxy-server'] });
  });
  after(async () => { await browser?.close(); await srv?.close(); });

  for (const board of ['2d', '3d']) {
    test(`${board}: X after a fold zoom sells nobody until the pointer moves again`, async (t) => {
      const context = await browser.createBrowserContext();
      t.after(() => context.close());
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.setViewport({ width: 1440, height: 900 });
      await page.goto(`${srv.url}/dev/game-mock.html?phase=PREP&variant=temp&render=engine&board=${board}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => globalThis.__SP_VIEW__?.kind === 'engine', { timeout: 30000 });
      const state = () => page.evaluate(() => JSON.parse(JSON.stringify(globalThis.__MOCK__.S().priv)));
      const sent = () => page.evaluate(() => globalThis.__MOCK__.S().requests.filter(([ty]) => ty === 'g.sell'));
      const boardPieces = (await state()).board.filter((p) => p.kind === 'chess');
      assert.ok(boardPieces.length >= 2, 'fixture has a piece and a neighbour');
      const [target, neighbour] = boardPieces;

      // hover the target with a settled camera
      const point = await page.evaluate((uid) => {
        const p = globalThis.__MOCK__.S().priv;
        const b = p.board.find((x) => x.uid === uid);
        return b && globalThis.__SP_VIEW__.tileScreen(b.row, b.col);
      }, target.uid);
      assert.ok(point, 'target has a screen tile');
      await page.mouse.move(point.x, point.y);
      await page.waitForFunction((u, x, y) => globalThis.__SP_VIEW__.pieceAtClientPoint(x, y) === u, {}, target.uid, point.x, point.y);
      assert.equal(await page.evaluate(() => globalThis.__SP_VIEW__.hoverCamera().flight), false);

      // fold the shop: the camera flies to the shop-collapsed framing; the pointer does NOT move. The mock's
      // settings panel does not expose the in-game fold button, so ask the public view API for the same camera.
      await page.evaluate(() => globalThis.__SP_VIEW__.raw.setCamera('prep', { shop: false, ms: 120 }));
      await sleep(60); // inside the flight (or just after it): the projection the pointer was tracked on is gone

      const before = await sent();
      await page.keyboard.press('KeyX');
      await sleep(250); // a wrongly sent g.sell reaches the mock within 100 ms
      assert.deepEqual(await sent(), before, 'no sale while the hovered camera is stale');
      assert.ok((await state()).board.some((p) => p.uid === neighbour.uid), 'the neighbour is untouched');

      // after the pointer moves again, the hover is re-established under the new camera and X works
      const after = await page.evaluate((uid) => {
        const p = globalThis.__MOCK__.S().priv;
        const b = p.board.find((x) => x.uid === uid);
        return b && globalThis.__SP_VIEW__.tileScreen(b.row, b.col);
      }, neighbour.uid);
      assert.ok(after, 'neighbour has a screen tile after the fold');
      await page.mouse.move(after.x, after.y);
      await page.waitForFunction((u, x, y) => globalThis.__SP_VIEW__.pieceAtClientPoint(x, y) === u, {}, neighbour.uid, after.x, after.y);
      await page.keyboard.press('KeyX');
      await page.waitForFunction((uid) => !globalThis.__MOCK__.S().priv.board.some((p) => p.uid === uid), {}, neighbour.uid);
      assert.deepEqual(errors, []);
    });
  }
});
