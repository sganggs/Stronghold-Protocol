// Browser check of 设置 →「界面主题」 (opt-in, needs Chrome):
//   SP_E2E=1 node --test test/ui/themes.e2e.test.js
//
// Imports a generated pack through the real settings page on the in-match mock and checks one shop
// slot, one colour, and the 协议启动 banner. Static counterpart: test/ui/themes.test.js.
// Claude should also run the settings, screen-fit, text-scale and in-match HUD suites
// (test/ui/screen-fit.e2e.test.js, test/ui/text-scale.test.js, test/ui/protocol-boot.e2e.test.js,
// test/ui/boss-plates.e2e.test.js, test/ui/resultbox.e2e.test.js).

import { seedReleaseRead } from '../helpers/releaseNotes.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipStored } from '../../tools/theme-template.mjs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('界面主题 (headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run' }, () => {
  let srv;
  let browser;
  let base;

  before(async () => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    base = `http://127.0.0.1:${srv.port}`;
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--force-device-scale-factor=1'] });
  });

  after(async () => {
    await browser?.close();
    await srv?.close();
  });

  test('an imported pack paints the shop, a colour, and the boot banner, and survives reload', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-theme-'));
    const json = JSON.stringify({
      spTheme: 1,
      id: 'e2e-skin',
      name: 'E2E',
      author: 'test',
      version: '1.0.0',
      description: 'e2e',
      colors: { skinLightColor: '#123456' },
      // own_dialog's close: the ✕ its frame draws (§37.457) — the dialogs' close button goes there
      images: { shop_main: 'ui/shop.png', own_dialog: { src: 'ui/dialog.png', slice: [8, 8, 8, 8], close: [6, 5] } },
      banners: { gameStart: 'fx/start.png' },
    });
    const zipPath = join(dir, 'theme.zip');
    writeFileSync(zipPath, zipStored([
      { name: 'theme.json', data: Buffer.from(json) },
      { name: 'ui/shop.png', data: PNG },
      { name: 'ui/dialog.png', data: PNG },
      { name: 'fx/start.png', data: PNG },
    ]));

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    const problems = [];
    page.on('console', (msg) => { if (msg.type() === 'error') problems.push(`console: ${msg.text()}`); });
    page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
    await seedReleaseRead(page);
    await page.goto(`${base}/dev/game-mock.html?shot=1&phase=PREP`, { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForSelector('.shopbar__row', { timeout: 60000 });
    await page.click('button.gm__gear[aria-label="设置"]');
    await page.click('[data-settings-tab="appearance"]');
    await page.waitForSelector('[data-testid="theme-import-zip"]', { timeout: 10000 });
    const input = await page.$('[data-testid="theme-import-zip"]');
    await input.uploadFile(zipPath);
    await page.waitForFunction(() => document.documentElement.dataset.spTheme === 'e2e-skin', { timeout: 15000 });
    await page.waitForSelector('[data-theme-id="e2e-skin"] .theme-card__using', { timeout: 5000 });
    const painted = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const shop = getComputedStyle(document.querySelector('.shopbar__row'));
      return {
        color: root.getPropertyValue('--sp-c-skin-light').trim(),
        slot: document.documentElement.dataset.spSlot || '',
        shop: shop.backgroundImage,
      };
    });
    assert.equal(painted.color, '#123456');
    assert.match(painted.slot, /shop_main/);
    assert.match(painted.shop, /blob:/);
    const dialogX = () => page.evaluate(() => {
      const root = document.documentElement;
      const css = getComputedStyle(root);
      return [root.dataset.spOwnDialogX || '', css.getPropertyValue('--sp-own-x-r').trim(), css.getPropertyValue('--sp-own-x-t').trim()];
    });
    assert.deepEqual(await dialogX(), ['1', '6', '5'], 'the pack\'s own dialog ✕');

    await page.reload({ waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).getPropertyValue('--sp-c-skin-light').trim() === '#123456',
      { timeout: 15000 },
    );
    assert.deepEqual(await dialogX(), ['1', '6', '5'], 'the stored pack keeps its dialog ✕');

    await page.goto(`${base}/dev/game-mock.html?shot=1&phase=BATTLE_CHECK`, { waitUntil: 'networkidle0', timeout: 60000 });
    // 协议启动 shows its own screen only once that art is in (ui/protocolBoot.js); otherwise the plate falls back to the
    // phase strip (game.js THEME_PLATE). Either carries data-banner="gameStart" and must show the theme's picture.
    await page.waitForSelector('.pboot[data-banner="gameStart"], .pbanner[data-banner="gameStart"]', { timeout: 15000 });
    await page.waitForFunction(() => {
      const boot = document.querySelector('.pboot[data-banner="gameStart"]');
      const band = document.querySelector('.pbanner[data-banner="gameStart"] .pbanner__band');
      const el = boot || band;
      return !!el && (getComputedStyle(el).backgroundImage || '').includes('blob:');
    }, { timeout: 15000, polling: 100 });
    assert.deepEqual(problems, []);
    await page.close();
  });

  test('custom check sprites survive hover and active state', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-theme-hud-'));
    const zipPath = join(dir, 'theme.zip');
    const json = JSON.stringify({
      spTheme: 1, id: 'hud-e2e', name: 'HUD',
      images: { img_check_player: 'ui/check.png', img_check_enemy: 'ui/check.png' },
    });
    writeFileSync(zipPath, zipStored([
      { name: 'theme.json', data: Buffer.from(json) },
      { name: 'ui/check.png', data: PNG },
    ]));
    t.after(() => { unlinkSync(zipPath); rmdirSync(dir); });
    const page = await browser.newPage();
    t.after(() => page.close());
    await page.setViewport({ width: 1280, height: 800 });
    await seedReleaseRead(page);
    await page.goto(`${base}/dev/game-mock.html?shot=1&phase=PREP`, { waitUntil: 'networkidle0', timeout: 60000 });
    await page.click('button.gm__gear[aria-label="设置"]');
    await page.click('[data-settings-tab="appearance"]');
    await page.waitForSelector('[data-testid="theme-import-zip"]');
    await (await page.$('[data-testid="theme-import-zip"]')).uploadFile(zipPath);
    await page.waitForFunction(() => document.documentElement.dataset.spTheme === 'hud-e2e');
    const waitForImage = (selector) => page.waitForFunction(
      (sel) => getComputedStyle(document.querySelector(sel)).backgroundImage !== 'none',
      { timeout: 15000, polling: 100 },
      selector,
    );
    for (const selector of ['[data-testid="check-player"]', '[data-testid="check-enemy"]']) {
      for (const sprite of [false, true]) {
        await page.mouse.move(0, 0);
        await page.$eval(selector, (el, hasSprite) => {
          el.classList.toggle('has-sprite', hasSprite);
          el.classList.remove('is-on');
          el.style.setProperty('--chk-sprite', 'none');
        }, sprite);
        await waitForImage(selector);
        await new Promise((resolve) => setTimeout(resolve, 250));
        const normal = await page.$eval(selector, (el) => getComputedStyle(el).backgroundImage);
        assert.notEqual(normal, 'none');
        await page.hover(selector);
        await new Promise((resolve) => setTimeout(resolve, 250));
        assert.equal(await page.$eval(selector, (el) => getComputedStyle(el).backgroundImage), normal, `${selector} hover (sprite=${sprite})`);
        if (selector.includes('player')) {
          await page.$eval(selector, (el) => el.classList.add('is-on'));
          await new Promise((resolve) => setTimeout(resolve, 250));
          assert.equal(await page.$eval(selector, (el) => getComputedStyle(el).backgroundImage), normal, 'active player button');
        }
      }
    }
  });

  test('custom theme offsets survive reload', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-theme-hud-'));
    const zipPath = join(dir, 'theme.zip');
    const json = JSON.stringify({
      spTheme: 1, id: 'hud-offsets-e2e', name: 'HUD', offsets: { center: { x: .1, y: -.1 }, right: { x: .3, y: -.4 } },
      images: { img_check_player: 'ui/check.png', img_check_enemy: 'ui/check.png' },
    });
    writeFileSync(zipPath, zipStored([
      { name: 'theme.json', data: Buffer.from(json) },
      { name: 'ui/check.png', data: PNG },
    ]));
    t.after(() => { unlinkSync(zipPath); rmdirSync(dir); });
    const page = await browser.newPage();
    t.after(() => page.close());
    await page.setViewport({ width: 1280, height: 800 });
    await seedReleaseRead(page);
    await page.goto(`${base}/dev/game-mock.html?shot=1&phase=PREP`, { waitUntil: 'networkidle0', timeout: 60000 });
    await page.click('button.gm__gear[aria-label="设置"]');
    await page.click('[data-settings-tab="appearance"]');
    await page.waitForSelector('[data-testid="theme-import-zip"]');
    await (await page.$('[data-testid="theme-import-zip"]')).uploadFile(zipPath);
    await page.waitForFunction(() => document.documentElement.dataset.spTheme === 'hud-offsets-e2e');
    const readOffsets = () => page.evaluate(() => {
      const style = document.documentElement.style;
      return ['center-x', 'center-y', 'right-x', 'right-y'].map((key) => style.getPropertyValue(`--sp-offset-${key}`));
    });
    const before = await readOffsets();
    assert.ok(before.every((value) => /^-?\d+(?:\.\d+)?rem$/.test(value)), JSON.stringify(before));
    await page.reload({ waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForFunction(() => document.documentElement.dataset.spTheme === 'hud-offsets-e2e');
    assert.deepEqual(await readOffsets(), before);
  });
});
