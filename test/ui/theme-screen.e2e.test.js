// Browser check of 「更换主题」 (§37.404; opt-in, needs Chrome):
//   SP_E2E=1 node --test --test-concurrency=1 test/ui/theme-screen.e2e.test.js
//
// The official packs' part needs the local theme groups ac_n_initial and ac_n_iron (tools/local-extract; not on CI) and
// is skipped without them — 可露希尔, a pack a player imports, is never needed. The custom pack (a generated zip), the
// entries and the phone layout run anywhere. Every client must end with no console error, page error or failed request.
//
// Asserted: the 规程 lobby's bottom-left 更换主题 opens the screen on the theme in use; choosing 乌萨斯齐心团 shows its
// preview, 卫戍语音 and 设置主题; 效果预览 lists the nine official effects and plays them on the board with the match's
// renderer (the round start over the HUD, 轮到你选 with the 机变 countdown, the avatar badges, the goal plate); Esc goes
// back; 卫戍语音 lists the 19 official lines and plays one; 设置主题 applies the theme as 设置 → 界面主题 does; 主题动画 off
// draws the scenes still; 设置 → 界面主题's 更换主题 closes the dialog and opens the screen; a custom pack previews its
// banner pictures; 经典界面 hides the lobby entry; the screen fits an 844 × 390 phone.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, hasChrome, sleep } from '../e2e/client.mjs';
import { zipStored } from '../../tools/theme-template.mjs';

const ENABLED = process.env.SP_E2E === '1' && hasChrome();
const PACKS = ['ac_n_initial', 'ac_n_iron'].every((id) => existsSync(new URL(`../../public/assets/local/themes/${id}/prefabs.json`, import.meta.url)));
const CLOSUR = PACKS && existsSync(new URL('../../public/assets/local/themes/ac_s_closur/sprites/special_desc_trap.webp', import.meta.url));
const REG = 'act3autochess@V3_1';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('更换主题 (headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 and have Chrome' }, () => {
  let srv;
  let base;
  let puppeteer;

  before(async () => {
    const { startServer } = await import('../../server/index.js');
    puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, versions: { enabled: 'all' } });
    base = `http://127.0.0.1:${srv.port}`;
  });

  after(async () => {
    await srv?.close();
  });

  /** A 规程 lobby (fresh browser). */
  async function lobby(opts = {}) {
    const c = new Client(puppeteer, base, 'theme', { w: 1920, h: 1280, lobbyVersion: REG, loadoutView: null, ...opts });
    await c.open();
    await c.enter('凯尔希');
    return c;
  }
  const settingsOf = (c) => c.page.evaluate(() => JSON.parse(localStorage.getItem('sp.pref.settings') || '{}'));
  const text = (c, sel) => c.page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);
  const count = (c, sel) => c.page.evaluate((s) => document.querySelectorAll(s).length, sel);
  /** Click an effect button, scrolled into the list's view first (the list scrolls, as the official one). */
  async function effect(c, n) {
    await c.page.evaluate((k) => document.querySelector(`.tscr-fx__btn[data-effect="${k}"]`)?.scrollIntoView({ block: 'center' }), n);
    await sleep(150);
    await c.click(`.tscr-fx__btn[data-effect="${n}"]`);
  }

  test('the lobby entry, 乌萨斯齐心团\'s preview, 效果预览, 卫戍语音 and 设置主题', { timeout: 180000, skip: !PACKS && 'the local official theme groups are not installed' }, async () => {
    const c = await lobby();
    try {
      await c.click('[data-testid="theme-screen-open"]');
      await c.page.waitForSelector('.tscr[data-view="browse"]', { timeout: 10000 });
      const open = await c.page.evaluate(() => ({
        ids: [...document.querySelectorAll('.tscr__item')].map((e) => e.dataset.themeId),
        chosen: document.querySelector('.tscr__item[aria-checked="true"]')?.dataset.themeId,
        applied: document.querySelector('.tscr__item.is-applied')?.dataset.themeId,
        apply: { text: document.querySelector('[data-testid="theme-apply"]')?.textContent.trim(), disabled: document.querySelector('[data-testid="theme-apply"]')?.disabled },
        voice: !!document.querySelector('[data-testid="theme-voice"]'),
      }));
      assert.ok(['terminal', 'ac_n_initial', 'ac_n_iron'].every((id) => open.ids.includes(id)), `the installed themes: ${open.ids}`);
      assert.equal(open.ids[0], 'terminal', 'newest first: nothing imported, the built-in look leads the official order');
      assert.equal(open.chosen, 'terminal', 'it opens on the theme in use');
      assert.equal(await c.page.evaluate(() => document.activeElement?.dataset?.themeId), 'terminal', 'with the focus on it');
      assert.equal(open.applied, 'terminal');
      assert.deepEqual(open.apply, { text: '已设置', disabled: true });
      assert.equal(open.voice, false, 'the built-in look has no voice lines');

      await c.click('.tscr__item[data-theme-id="ac_n_iron"]');
      await c.page.waitForFunction(() => document.querySelector('.tscr__name')?.textContent === '乌萨斯齐心团', { timeout: 5000 });
      const iron = await c.page.evaluate(() => ({
        preview: document.querySelector('.tscr__preview')?.getAttribute('src') || '',
        desc: document.querySelector('.tscr__desc')?.textContent,
        apply: document.querySelector('[data-testid="theme-apply"]')?.textContent.trim(),
        voice: !!document.querySelector('[data-testid="theme-voice"]'),
      }));
      assert.match(iron.preview, /themes\/ac_n_iron\/preview\.webp$/);
      assert.equal(iron.desc, '卫戍协议模拟中的乌萨斯工人团体，每个人都是大嗓门。');
      assert.equal(iron.apply, '设置主题');
      assert.equal(iron.voice, true);

      // 效果预览: the nine official effects, played on the board with the pack's own prefabs
      await c.click('[data-testid="theme-effects"]');
      await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__btn').length === 9, { timeout: 15000 });
      assert.deepEqual(await c.page.evaluate(() => [...document.querySelectorAll('.tscr-fx__btn')].map((b) => Number(b.dataset.effect))), [9, 4, 5, 1, 2, 3, 7, 6, 8]);
      assert.deepEqual(await c.page.evaluate(() => [...document.querySelectorAll('.tscr-fx__btn')].map((b) => b.textContent.trim())),
        ['模拟开始', '休整阶段', '完美作战', '联防阶段', '机变阶段', '作战结束', '完美连胜', '最终攻势', '领袖伤害']);
      assert.equal(await c.page.evaluate(() => document.activeElement?.dataset?.effect), '9', 'the first effect takes the focus');
      await effect(c, 4);
      await c.page.waitForSelector('.tscr-fx__stage [data-testid="round-popup"] .pf', { timeout: 5000 });
      await c.page.waitForSelector('.tscr-fx__hud .pf--hud', { timeout: 5000 });
      assert.equal(await text(c, '[data-testid="theme-effect-now"]'), '休整阶段');
      assert.equal(await c.page.evaluate(() => document.querySelector('.tscr-fx__btn[data-effect="4"]').getAttribute('aria-pressed')), 'true');
      await effect(c, 2);
      await c.page.waitForSelector('.tscr-fx__stage [data-testid="your-turn-banner"] .pf', { timeout: 5000 });
      await c.page.waitForSelector('.tscr-fx__clock .pf--cd', { timeout: 5000 });
      assert.equal(await count(c, '.tscr-fx__hud'), 0, '机变 has no top bar in its scene');
      assert.equal(await count(c, '.tscr-fx__trap'), 0, '乌萨斯齐心团 has no shop trap picture (only 可露希尔\'s bundle does)');
      await effect(c, 7);
      await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__team .abadge--streak .pf').length === 2, { timeout: 5000 });
      await effect(c, 8);
      await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__team .abadge--boss .pf').length === 3, { timeout: 5000 });
      await effect(c, 9);
      await c.page.waitForSelector('.tscr-fx__stage [data-testid="game-start-banner"] .pf', { timeout: 5000 });
      // the banner sits inside the stage (its fixed .mpop is contained by the stage), left of the list
      const fit = await c.page.evaluate(() => {
        const stage = document.querySelector('.tscr-fx__stage').getBoundingClientRect();
        const mpop = document.querySelector('.tscr-fx__stage .mpop').getBoundingClientRect();
        const list = document.querySelector('.tscr-fx__list').getBoundingClientRect();
        return { inStage: mpop.left >= stage.left - 1 && mpop.right <= stage.right + 1, leftOfList: mpop.right <= list.left + 1 };
      });
      assert.deepEqual(fit, { inStage: true, leftOfList: true });
      await c.page.keyboard.press('Escape');
      await c.page.waitForSelector('.tscr[data-view="browse"]', { timeout: 5000 });
      await c.page.waitForFunction(() => document.activeElement?.dataset?.testid === 'theme-effects', { timeout: 3000 });

      // 卫戍语音: the official titles; a tap plays the line
      await c.click('[data-testid="theme-voice"]');
      await c.page.waitForFunction(() => document.querySelectorAll('.tscr-vo__row').length === 19, { timeout: 10000 });
      const names = await c.page.evaluate(() => [...document.querySelectorAll('.tscr-vo__row')].map((r) => r.textContent.trim()));
      assert.deepEqual(names.slice(0, 8), ['模拟开始1', '模拟开始2', '模拟开始3', '完美作战1', '完美作战2', '非完美作战1', '非完美作战2', '领袖回合']);
      assert.equal(names.at(-1), '冻结');
      await c.click('.tscr-vo__row', '模拟开始1');
      await c.page.waitForFunction(() => document.querySelector('.tscr-vo__row')?.getAttribute('aria-pressed') === 'true', { timeout: 3000 });
      await c.page.keyboard.press('Escape');
      await c.page.waitForSelector('.tscr[data-view="browse"]', { timeout: 5000 });

      // 设置主题 applies it (settings.uiTheme), as 设置 → 界面主题's 使用
      await c.click('[data-testid="theme-apply"]');
      await c.page.waitForFunction(() => document.querySelector('[data-testid="theme-apply"]')?.textContent.trim() === '已设置', { timeout: 15000 });
      assert.equal((await settingsOf(c)).uiTheme, 'ac_n_iron');
      assert.equal(await c.page.evaluate(() => document.querySelector('.tscr__item.is-applied')?.dataset.themeId), 'ac_n_iron');
      assert.equal(await c.page.evaluate(() => document.documentElement.dataset.spTheme), 'ac_n_iron', 'painted at once');
      await c.page.keyboard.press('Escape');
      await c.page.waitForFunction(() => !document.querySelector('.tscr'), { timeout: 5000 });
      assert.deepEqual(c.problems, []);
    } finally {
      await c.close();
    }
  });

  // 可露希尔 is never needed and nothing of it is in the repository: this runs only where the local extraction has it
  test('可露希尔, when installed here: its shop trap picture stands on the board at the official place, under the HUD and the banners', { timeout: 120000, skip: !CLOSUR && 'the local 可露希尔 group is not installed (never needed)' }, async () => {
    const c = await lobby();
    try {
      await c.click('[data-testid="theme-screen-open"]');
      await c.page.waitForSelector('.tscr[data-view="browse"]', { timeout: 10000 });
      await c.click('.tscr__item[data-theme-id="ac_s_closur"]');
      await c.click('[data-testid="theme-effects"]');
      await c.page.waitForFunction(() => document.querySelector('.tscr-fx__trap')?.naturalWidth > 0, { timeout: 10000 });
      const box = await c.page.evaluate(() => {
        const map = document.querySelector('.tscr-fx__map').getBoundingClientRect();
        const img = document.querySelector('.tscr-fx__trap');
        const r = img.getBoundingClientRect();
        const z = (s) => Number(getComputedStyle(document.querySelector(s)).zIndex);
        return {
          src: img.getAttribute('src'), size: [img.naturalWidth, img.naturalHeight],
          frac: [(r.left - map.left) / map.width, (r.top - map.top) / map.height, r.width / map.width, r.height / map.height],
          under: z('.tscr-fx__trap') < 2,
        };
      });
      assert.match(box.src, /themes\/ac_s_closur\/sprites\/special_desc_trap\.webp$/);
      assert.deepEqual(box.size, [148, 150]);
      // img_special_desc_trap_temp beside img_preview_map: 10.06 % / 16.00 % of the board, 15.21 % × 28.74 %
      [0.1006, 0.16, 0.1521, 0.2874].forEach((v, i) => assert.ok(Math.abs(box.frac[i] - v) < 0.004, `box ${i}: ${box.frac[i]} ≈ ${v}`));
      assert.equal(box.under, true, 'under the HUD (z-index 2) and the banners');
      await effect(c, 4);
      await c.page.waitForSelector('.tscr-fx__hud .pf--hud', { timeout: 5000 });
      assert.equal(await count(c, '.tscr-fx__trap'), 1, 'it stays through the effects');
      assert.deepEqual(c.problems, []);
    } finally {
      await c.close();
    }
  });

  test('主题动画 off draws the scenes still, as in a match', { timeout: 120000, skip: !PACKS && 'the local official theme groups are not installed' }, async () => {
    const c = await lobby();
    try {
      await c.page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('sp.pref.settings') || '{}');
        localStorage.setItem('sp.pref.settings', JSON.stringify({ ...s, themeMotion: false }));
      });
      await c.page.reload({ waitUntil: 'domcontentloaded' });
      await c.page.waitForSelector('.lobby-screen, .title-login', { timeout: 30000 });
      if (await c.exists('.title-login')) await c.enter('凯尔希');
      await c.click('[data-testid="theme-screen-open"]');
      await c.click('.tscr__item[data-theme-id="ac_n_iron"]');
      await c.click('[data-testid="theme-effects"]');
      await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__btn').length === 9, { timeout: 15000 });
      await effect(c, 5);
      await c.page.waitForSelector('.tscr-fx__stage [data-testid="result-dialog"] .pf', { timeout: 5000 });
      const still = await c.page.evaluate(() => ({
        banner: !!document.querySelector('.tscr-fx__stage [data-testid="result-dialog"] .pf.pf--still'),
        hud: !!document.querySelector('.tscr-fx__hud .pf.pf--still'),
        running: document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target?.closest?.('.tscr-fx__stage .pf')).length,
      }));
      assert.deepEqual(still, { banner: true, hud: true, running: 0 });
      assert.deepEqual(c.problems, []);
    } finally {
      await c.close();
    }
  });

  test('导入主题包 under the list (the owner, 2026-11-30): a pack from the tile is chosen and in use; a zip that is no theme says so', { timeout: 120000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-theme-tile-'));
    const zipPath = join(dir, 'tile.zip');
    writeFileSync(zipPath, zipStored([
      // (a pack that declares something: the page marks only a theme that changes the look)
      { name: 'theme.json', data: Buffer.from(JSON.stringify({ spTheme: 1, id: 'e2e-tile', name: 'E2E Tile', author: 'test', version: '1.0.0', banners: { gameStart: 'fx/start.png' } })) },
      { name: 'fx/start.png', data: PNG },
    ]));
    const junkPath = join(dir, 'junk.zip');
    writeFileSync(junkPath, zipStored([{ name: 'readme.txt', data: Buffer.from('not a theme') }]));
    const c = await lobby();
    try {
      await c.click('[data-testid="theme-screen-open"]');
      await c.page.waitForSelector('.tscr[data-view="browse"] [data-testid="theme-screen-import"]', { timeout: 10000 });
      const input = await c.page.$('[data-testid="theme-screen-import-zip"]');
      await input.uploadFile(zipPath);
      await c.page.waitForFunction(() => document.documentElement.dataset.spTheme === 'e2e-tile', { timeout: 15000 });
      await c.page.waitForFunction(() => document.querySelector('.tscr__item[aria-checked="true"]')?.dataset.themeId === 'e2e-tile', { timeout: 5000 });
      assert.equal(await text(c, '[data-testid="theme-screen-import-note"]'), '已导入主题「E2E Tile」');
      assert.equal(await text(c, '.tscr__name'), 'E2E Tile');
      assert.equal(await text(c, '[data-testid="theme-apply"]'), '已设置', 'imported is in use, as 设置 → 界面主题 does');
      const junk = await c.page.$('[data-testid="theme-screen-import-zip"]');
      await junk.uploadFile(junkPath);
      await c.page.waitForFunction(() => document.querySelector('[data-testid="theme-screen-import-note"]')?.textContent.trim() === '不是界面主题包', { timeout: 15000 });
      assert.equal(await c.page.evaluate(() => document.documentElement.dataset.spTheme), 'e2e-tile', 'a failed import changes nothing');
      await c.page.screenshot({ path: join(dir, 'tile.png') });
      assert.deepEqual(c.problems, []);
    } finally {
      await c.close();
    }
  });

  test('设置 → 界面主题: 更换主题 opens the screen; a custom pack previews its banner pictures; 经典界面 hides the lobby entry', { timeout: 150000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sp-theme-screen-'));
    const zipPath = join(dir, 'theme.zip');
    writeFileSync(zipPath, zipStored([
      { name: 'theme.json', data: Buffer.from(JSON.stringify({
        spTheme: 1, id: 'e2e-screen', name: 'E2E Screen', author: 'test', version: '1.0.0', description: 'a test pack',
        banners: { gameStart: 'fx/start.png', coop: 'fx/coop.png' },
      })) },
      { name: 'fx/start.png', data: PNG },
      { name: 'fx/coop.png', data: PNG },
    ]));
    const c = await lobby();
    try {
      const openAppearance = async () => {
        await c.click('.lobby-settings');
        await c.page.waitForSelector('.settings-modal', { timeout: 5000 });
        await c.click('.settings-modal button', '外观', { optional: true, timeout: 3000 });
        await c.page.waitForSelector('[data-testid="ui-theme-page"]', { timeout: 5000 });
      };
      await openAppearance();
      const input = await c.page.$('[data-testid="theme-import-zip"]');
      await input.uploadFile(zipPath);
      await c.page.waitForFunction(() => document.documentElement.dataset.spTheme === 'e2e-screen', { timeout: 15000 });
      await c.page.evaluate(() => document.querySelector('[data-testid="theme-screen-settings"]')?.scrollIntoView({ block: 'center' }));
      await c.click('[data-testid="theme-screen-settings"]');
      await c.page.waitForSelector('.tscr[data-view="browse"]', { timeout: 10000 });
      assert.equal(await c.exists('.settings-modal'), false, 'the settings dialog closed first');
      assert.equal(await c.page.evaluate(() => document.querySelector('.tscr__item[aria-checked="true"]')?.dataset.themeId), 'e2e-screen');
      assert.equal(await c.page.evaluate(() => document.querySelectorAll('.tscr__item')[0]?.dataset.themeId), 'e2e-screen', 'newest first');
      assert.equal(await text(c, '.tscr__name'), 'E2E Screen');
      assert.equal(await text(c, '[data-testid="theme-apply"]'), '已设置');
      await c.click('[data-testid="theme-effects"]');
      await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__btn').length === 2, { timeout: 5000 });
      assert.deepEqual(await c.page.evaluate(() => [...document.querySelectorAll('.tscr-fx__btn')].map((b) => b.textContent.trim())), ['模拟开始', '联防阶段']);
      await effect(c, 1);
      await c.page.waitForFunction(() => /^blob:/.test(document.querySelector('.tscr-fx__pic')?.getAttribute('src') || ''), { timeout: 5000 });
      await c.page.keyboard.press('Escape');
      // the built-in look: ac_n_initial's clips with the local art, else nothing to preview
      await c.click('.tscr__item[data-theme-id="terminal"]');
      await c.click('[data-testid="theme-effects"]');
      if (PACKS) await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__btn').length === 9, { timeout: 15000 });
      else await c.page.waitForSelector('.tscr-fx__none', { timeout: 15000 });
      await c.page.keyboard.press('Escape');
      await c.page.keyboard.press('Escape');
      await c.page.waitForFunction(() => !document.querySelector('.tscr'), { timeout: 5000 });

      // 经典界面: the lobby keeps the earlier screens, without the entry
      assert.equal(await c.exists('[data-testid="theme-screen-open"]'), true);
      await openAppearance();
      await c.page.evaluate(() => document.querySelector('[data-testid="classic-ui"]')?.scrollIntoView({ block: 'center' }));
      await c.click('[data-testid="classic-ui"]');
      await c.page.keyboard.press('Escape');
      await c.page.waitForFunction(() => !document.querySelector('[data-testid="theme-screen-open"]'), { timeout: 5000 });
      assert.deepEqual(c.problems, []);
    } finally {
      await c.close();
    }
  });

  test('a phone held sideways (844 × 390): the screen, its bar and the effect list fit, taps ≥ 44 px', { timeout: 120000 }, async () => {
    const c = await lobby({ w: 844, h: 390 });
    try {
      await c.click('[data-testid="theme-screen-open"]');
      await c.page.waitForSelector('.tscr[data-view="browse"]', { timeout: 10000 });
      const layout = await c.page.evaluate(() => {
        const r = (s) => document.querySelector(s)?.getBoundingClientRect() || null;
        const inside = (b) => !!b && b.left >= -0.5 && b.top >= -0.5 && b.right <= innerWidth + 0.5 && b.bottom <= innerHeight + 0.5;
        return {
          back: inside(r('.tscr__back')), apply: inside(r('[data-testid="theme-apply"]')), effects: inside(r('[data-testid="theme-effects"]')),
          item: inside(r('.tscr__item')), applyH: r('[data-testid="theme-apply"]')?.height || 0, backH: r('.tscr__back')?.height || 0,
          scrollX: document.documentElement.scrollWidth <= innerWidth,
        };
      });
      assert.deepEqual(layout, { ...layout, back: true, apply: true, effects: true, item: true, scrollX: true });
      assert.ok(layout.applyH >= 44 && layout.backH >= 44, `taps ≥ 44 px: ${layout.applyH}, ${layout.backH}`);
      if (PACKS) {
        await c.click('.tscr__item[data-theme-id="ac_n_iron"]');
        await c.click('[data-testid="theme-effects"]');
        await c.page.waitForFunction(() => document.querySelectorAll('.tscr-fx__btn').length === 9, { timeout: 15000 });
        await effect(c, 4);
        await c.page.waitForSelector('.tscr-fx__stage [data-testid="round-popup"] .pf', { timeout: 5000 });
        const fx = await c.page.evaluate(() => {
          const b = document.querySelector('.tscr-fx__btn').getBoundingClientRect();
          const list = document.querySelector('.tscr-fx__list').getBoundingClientRect();
          const stage = document.querySelector('.tscr-fx__stage').getBoundingClientRect();
          return { h: b.height, right: list.right <= innerWidth + 0.5, stageLeftOfList: stage.right <= list.left + 1 };
        });
        assert.ok(fx.h >= 44, `effect buttons ≥ 44 px: ${fx.h}`);
        assert.deepEqual({ right: fx.right, stage: fx.stageLeftOfList }, { right: true, stage: true });
      }
      assert.deepEqual(c.problems, []);
    } finally {
      await c.close();
    }
  });
});
