// 「同盟盟约速查」 flyout in the mock harness (PR #922, §37.347): a teammate's bond popup steps ‹ › through THAT
// teammate's row and keeps the flyout open, the teammates' operators arrive through g.peek (with the elite frame),
// no g.peek is sent before the flyout was ever opened, a teammate's avatar opens it (no toggle bar), and on a short viewport
// the window stays clear of 冻结 / 刷新.
// Unit counterparts: test/ui/team-flyout.test.js (bondPopupNav, flyOpsFor), test/match/peek.test.js (the channel).
//
//   SP_E2E=1 CHROME_PATH=/path/to/chrome node --test test/ui/team-flyout.e2e.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FIREFOX = process.env.SP_FLYOUT_BROWSER === 'firefox';
const CHROME = (FIREFOX ? process.env.FIREFOX_PATH : process.env.CHROME_PATH) || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);
const OUT = process.env.SP_FLYOUT_SCREENSHOTS || fileURLToPath(new URL('../e2e/out/', import.meta.url));
const URL_FLYOUT = '/dev/game-mock.html?shot=1&render=fallback&phase=PREP&variant=flyout';

describe('同盟盟约速查 flyout (PR #922)', { skip: !ENABLED && 'set SP_E2E=1 and CHROME_PATH to run' }, () => {
  let srv, browser;
  before(async () => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    browser = await puppeteer.launch({ browser: FIREFOX ? 'firefox' : 'chrome', executablePath: CHROME, headless: true,
      args: FIREFOX ? ['-remote-allow-system-access'] : ['--no-sandbox', '--no-proxy-server', '--mute-audio'],
      extraPrefsFirefox: { 'media.volume_scale': '0.0', 'dom.ipc.processCount': 2, 'fission.autostart': false, 'network.proxy.type': 0 } });
    if (FIREFOX) await browser.newPage();
    mkdirSync(OUT, { recursive: true });
  });
  after(async () => { await browser?.close(); await srv?.close(); });

  test('a teammate\'s bond popup walks that teammate\'s row and keeps the flyout open; operators arrive by g.peek', async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.setViewport({ width: 1600, height: 900 });
      await page.goto(`${srv.url}${URL_FLYOUT}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.team__fly-window');
      // the mock answers g.peek like the server: the teammates' rows fill in, the elite one framed.
      // Thumbs can arrive from g.watch's field before g.peek is recorded: mockRequest waits 40–100 ms, and the peek
      // effect runs a frame after the avatar click's g.watch. Wait for the request itself; an empty list still fails.
      await page.waitForFunction(() => {
        const peeks = globalThis.__MOCK__.S().requests.filter(([t]) => t === 'g.peek');
        return peeks.length === 1 && peeks[0][1]?.open === true;
      }, { timeout: 3000 });
      await page.waitForSelector('.team__fly-row:nth-child(2) .team__fly-ops .uthumb');
      const peeks = await page.evaluate(() => globalThis.__MOCK__.S().requests.filter(([t]) => t === 'g.peek'));
      assert.deepEqual(peeks, [['g.peek', { open: true }]], 'one open, no mount-time { open: false }');
      assert.ok(await page.$('.team__fly-row:nth-child(2) .team__fly-ops .uthumb.is-golden'), 'the teammate\'s elite operator keeps its frame');
      // no toggle bar beside the roster (the owner, 2026-11-29): the mock opened the window with a tap on a teammate's avatar
      assert.equal(await page.$('.team__bonds-toggle'), null, 'no 同盟盟约速查 toggle beside the avatars');
      assert.equal(await page.$eval('.team__row:not(.is-self) .team__btn', (el) => el.getAttribute('aria-expanded')), 'true',
        'the teammate whose avatar opened the window reads as expanded');

      const row = 2;
      const mate = await page.$eval(`.team__row:nth-child(${row}) .team__name`, (el) => el.textContent.trim());
      const discNames = await page.$$eval(`.team__fly-row:nth-child(${row}) .team__fly-bonds .bond`,
        (els) => els.map((el) => (el.getAttribute('title') || '').split(' ')[0]));
      assert.ok(discNames.length >= 3, `the teammate has bonds to walk (${discNames.length})`);
      const popup = () => page.evaluate(() => ({
        flyout: !!document.querySelector('.team__fly-window'),
        name: document.querySelector('.bpop .bpop__name')?.textContent.trim() ?? null,
        label: document.querySelector('.bpop')?.getAttribute('aria-label') ?? null,
        arrows: document.querySelectorAll('.bpop-nav__arrow').length,
      }));
      const discs = await page.$$(`.team__fly-row:nth-child(${row}) .team__fly-bonds .bond`);
      await discs[0].click();
      await page.waitForSelector('.bpop');
      let s = await popup();
      assert.deepEqual([s.flyout, s.name, s.arrows], [true, discNames[0], 2]);
      assert.ok(s.label.includes(mate), `the popup names the teammate (${s.label})`);
      await page.screenshot({ path: `${OUT}/team-flyout-bond-1600.png` });

      await page.click('.bpop-nav__arrow--next');
      await page.waitForFunction((n) => document.querySelector('.bpop .bpop__name')?.textContent.trim() === n, { timeout: 3000 }, discNames[1]);
      s = await popup();
      assert.equal(s.flyout, true, '› keeps the flyout open (the arrows sit outside .bpop)');
      assert.ok(s.label.includes(mate), '› stays on the teammate\'s bonds, never the viewer\'s strip');

      await page.click('.bpop-nav__arrow--prev');
      await page.click('.bpop-nav__arrow--prev');
      await page.waitForFunction((n) => document.querySelector('.bpop .bpop__name')?.textContent.trim() === n, { timeout: 3000 }, discNames.at(-1));
      s = await popup();
      assert.equal(s.flyout, true);
      assert.ok(s.label.includes(mate), '‹ wraps inside the teammate\'s row');

      // another flyout disc switches the popup; a second tap on it closes the popup (like the strip's discs); the
      // flyout stays open throughout (the centred popup covers the row's later discs, so the first one is tapped)
      const first = () => page.$(`.team__fly-row:nth-child(${row}) .team__fly-bonds .bond`);
      await (await first()).click();
      await page.waitForFunction((n) => document.querySelector('.bpop .bpop__name')?.textContent.trim() === n, { timeout: 3000 }, discNames[0]);
      await (await first()).click();
      await page.waitForFunction(() => !document.querySelector('.bpop'), { timeout: 3000 });
      assert.ok(await page.$('.team__fly-window'), 'the flyout is still open');
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });

  test('operator portraits fit before bonds use the remaining width, with bonds at least as wide', async () => {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    try {
      await page.setViewport({ width: 1200, height: 900 });
      await page.goto(`${srv.url}${URL_FLYOUT}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.team__fly-row:nth-child(2) .team__fly-ops .uthumb');
      await page.evaluate(async () => { await document.fonts.ready; await import('/sim/content/index.js'); });
      const setOps = n => page.evaluate(n => {
        const mock = globalThis.__MOCK__, state = mock.S(), { match } = mock.store.get();
        const ops = state.pool.slice(0, n).map(c => ({ id: c.charId }));
        const peek = Object.fromEntries(state.pub.players.slice(1).map(p => [p.playerId, ops]));
        mock.store.patch('match', { private: { ...match.private, boardOps: ops }, peek });
      }, n);
      const measure = () => page.evaluate(() => {
        const column = cls => {
          const cells = [...document.querySelectorAll(`.team__fly-${cls}`)];
          const need = Math.max(...cells.map(e => {
            const style = getComputedStyle(e);
            return e.firstElementChild.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
          }));
          return { width: cells[0].getBoundingClientRect().width, need,
            fits: cells.every(e => e.scrollWidth <= e.clientWidth + 1) };
        };
        return { bonds: column('bonds'), ops: column('ops') };
      });
      const settled = async () => {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
        return measure();
      };
      await page.evaluate(async () => {
        const { data } = await import('/js/data.js');
        const mock = globalThis.__MOCK__, state = mock.S();
        const bonds = data.list('bonds').filter(b => b.weight > 0).slice(0, 16)
          .map(b => ({ bondId: b.bondId, count: b.thresholds?.[0] || 2, active: true, tier: 1, layers: 20, thresholds: b.thresholds || [2] }));
        state.pub.disabledBonds = [];
        for (const p of state.pub.players) p.bonds = bonds;
        mock.pushPublic();
      });
      await setOps(9);
      await page.waitForFunction(() => document.querySelector('.team__fly-ops .team__fly-track').children.length === 9);
      const competing = await settled();
      const available = competing.bonds.width + competing.ops.width;
      assert.ok(2 * competing.ops.need <= available + 1 && competing.bonds.need + competing.ops.need > available + 2,
        `fixture needs space for all operators but not both full columns: ${JSON.stringify(competing)}`);
      assert.ok(competing.ops.fits, `operators must fit first: ${JSON.stringify(competing)}`);
      assert.ok(competing.bonds.width >= competing.ops.width - 1 && !competing.bonds.fits);
      assert.ok(Math.abs(competing.ops.width - competing.ops.need) <= 1.5, 'remaining width goes to bonds');
      await page.screenshot({ path: `${OUT}/team-flyout-ops-first-1200.png` });

      await page.setViewport({ width: 320, height: 568 });
      await page.waitForFunction(() => document.querySelector('.team__fly-ops').scrollWidth > document.querySelector('.team__fly-ops').clientWidth + 1);
      const narrow = await settled();
      assert.ok(!narrow.ops.fits && !narrow.bonds.fits);
      assert.ok(Math.abs(narrow.bonds.width - narrow.ops.width) <= 1, 'when full operators cannot fit, both columns share the space equally');
      assert.ok(await page.$eval('.team__fly-band', e => {
        const r = e.getBoundingClientRect();
        return r.right <= innerWidth && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), 'strategy remains reachable');
      await page.screenshot({ path: `${OUT}/team-flyout-ops-first-320.png` });

      await page.setViewport({ width: 1920, height: 900 });
      await page.waitForFunction(() => [...document.querySelectorAll('.team__fly-cell')].every(e => e.scrollWidth <= e.clientWidth + 1));
      const wide = await settled();
      assert.ok(wide.ops.fits && wide.bonds.fits && wide.bonds.width >= wide.ops.width - 1);
      await page.screenshot({ path: `${OUT}/team-flyout-ops-first-1920.png` });
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  });

  test('640×360: the open flyout leaves 冻结 / 刷新 reachable', async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await page.setViewport({ width: 640, height: 360, isMobile: true, hasTouch: true });
      await page.goto(`${srv.url}${URL_FLYOUT}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.team__fly-window');
      await page.waitForSelector('.shopbar__tools .toolbtn');
      await new Promise((r) => setTimeout(r, 400));
      const hits = await page.evaluate(() => [...document.querySelectorAll('.shopbar__tools .toolbtn')].flatMap((btn) => {
        const r = btn.getBoundingClientRect();
        return [0.25, 0.5, 0.75].map((f) => {
          const el = document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2);
          return !!el && btn.contains(el);
        });
      }));
      assert.ok(hits.length >= 6, 'both buttons sampled');
      assert.ok(hits.every(Boolean), `every sampled point reaches its button (${JSON.stringify(hits)})`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 640, 'no horizontal page scroll');
      await page.screenshot({ path: `${OUT}/team-flyout-640.png` });
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });
});
