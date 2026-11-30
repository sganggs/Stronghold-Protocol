// Overlays and the GPU tile memory of phones and tablets (ui/cover.js, DESIGN §37.413), at a tablet's size and density
// (1280×854 CSS px at 2.5×, touch — the owner's tablet showed 设置, 更换主题, 效果预览 and 协议数据库 blank or flickering):
//   - a full-screen overlay (更换主题 and its 效果预览, S.W.E.E.P., 统计数据, 干员调配, 请选择模拟难度) covers what it is
//     drawn over: the lobby and the app backdrop are data-covered and not visible; the toasts are not; closing restores
//   - under a dim overlay (设置, 协议数据库) the lobby stays visible and no endless animation outside the overlay runs; when
//     the last overlay closes they run again from where they were held
//   - no endless animation runs on an element much larger than the screen, and on a touch device 规程's rays hold still
//   - the composited layers of every state stay within a budget (in-view device megapixels, CDP LayerTree): the measured
//     state of round 95 with headroom; before it the lobby alone was 45 and an overlay over it up to 60
//   - the 盟约 lobby's scene drops will-change while nothing fades and holds under an overlay
// SP_E2E=1 node --test test/ui/overlay-cover.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, CHROME, hasChrome, startRealServer, passEntryFilm, sleep } from '../e2e/client.mjs';
import { seedReleaseRead } from '../helpers/releaseNotes.js';

const enabled = process.env.SP_E2E === '1' && hasChrome();
const W = 1280, H = 854, DPR = 2.5;
/** Budgets in device megapixels drawn by composited layers inside the viewport (see the header): round 95 measured each
 *  state 10–20 % below these; before it the lobby was 45, 设置 55–57, 协议数据库 56, 更换主题 47, 效果预览 49–60 and
 *  请选择模拟难度 77 (the lobby still drawn under the full-screen ones). */
const BUDGET = { lobby: 30, settings: 38, theme: 26, fx: 40, pdb: 46, sweep: 36, stats: 32, loadout: 36, picker: 44, covenant: 30, covenantDim: 38 };

async function openTablet(P, base, label, version) {
  const browser = await P.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--no-first-run', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  const [page] = await browser.pages();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: DPR, isMobile: true, hasTouch: true });
  await seedReleaseRead(page, { film: true });
  await page.evaluateOnNewDocument((id) => {
    if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
    localStorage.setItem('sp.pref.lobby.version', JSON.stringify(id));
    localStorage.setItem('sp.pref.loadout.view', JSON.stringify('cards'));
  }, version);
  const c = new Client(P, base, label, { w: W, h: H, lobbyVersion: version, loadoutView: null });
  c.browser = browser; c.page = page;
  page.on('pageerror', (e) => c.problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') c.problems.push(`console: ${m.text()}`); });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!globalThis.__SP__ && !!document.querySelector('.screen'), { timeout: 60000 });
  await passEntryFilm(page, { timeout: 60000 });
  await c.enter(label);
  await sleep(1500);
  const cdp = await page.createCDPSession();
  await cdp.send('DOM.enable');
  let tree = null;
  cdp.on('LayerTree.layerTreeDidChange', (e) => { if (e.layers) tree = e.layers; });
  await cdp.send('LayerTree.enable');
  /** In-view device megapixels drawn by composited layers, and their count. */
  c.layers = async () => {
    tree = null;
    await page.evaluate(() => { document.body.style.outline = document.body.style.outline ? '' : '0px solid transparent'; });
    for (let i = 0; i < 30 && !tree; i++) await sleep(100);
    const byId = new Map((tree || []).map((l) => [l.layerId, l]));
    let mpx = 0, n = 0;
    for (const l of tree || []) {
      if (!l.drawsContent || l.invisible) continue;
      let x = 0, y = 0;
      for (let p = l; p; p = p.parentLayerId ? byId.get(p.parentLayerId) : null) { x += p.offsetX + (p.transform ? p.transform[12] : 0); y += p.offsetY + (p.transform ? p.transform[13] : 0); }
      const vw = Math.max(0, Math.min(W, x + l.width) - Math.max(0, x)), vh = Math.max(0, Math.min(H, y + l.height) - Math.max(0, y));
      mpx += vw * vh * DPR * DPR / 1e6; n++;
    }
    return { mpx: Math.round(mpx * 10) / 10, n };
  };
  return c;
}

/** What is covered, what still loops outside the overlays, and whether anything endless is much larger than the screen. */
const coverOf = (c) => c.page.evaluate(() => {
  const overlays = [...document.querySelectorAll('.modal, .tscr, .lo, .st, .guide')];
  const outside = (el) => !overlays.some((o) => o.contains(el)) && !el.closest('.toast-host, .conn-banner');
  const endless = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming?.().iterations === Infinity && a.effect.target);
  const name = (el) => el.getAttribute('class') || el.tagName.toLowerCase();
  const covered = [...document.querySelectorAll('[data-covered]')];
  return {
    overlay: document.documentElement.hasAttribute('data-overlay'),
    covered: covered.map(name).sort(),
    coveredVisible: covered.filter((el) => getComputedStyle(el).visibility !== 'hidden').map(name),
    loopingOutside: endless.filter((a) => outside(a.effect.target)).map((a) => `${name(a.effect.target)}:${a.animationName}`),
    huge: endless.filter((a) => { const r = a.effect.target.getBoundingClientRect(); return r.width * r.height > 1.6 * innerWidth * innerHeight; })
      .map((a) => name(a.effect.target)),
    toastHostCovered: !!document.querySelector('.toast-host[data-covered]'),
  };
});
/** Whether one of the covered elements carries `cls`. */
const has = (list, cls) => list.some((n) => n.split(/\s+/).includes(cls));
const within = async (c, what, budget) => {
  const l = await c.layers();
  assert.ok(l.mpx <= budget, `${what}: ${l.n} layers, ${l.mpx} Mpx in view (budget ${budget})`);
  return l;
};

test('overlays on a tablet: covered when full-screen, held when dim, restored on close; the layers stay in budget (§37.413)', {
  skip: !enabled, timeout: 8 * 60 * 1000,
}, async () => {
  const srv = await startRealServer({ env: { SP_VERSION_DEFAULT: null } });
  const P = (await import('puppeteer-core')).default;
  const c = await openTablet(P, srv.base, '平板', 'act3autochess@V3_1');
  const sizes = {};
  try {
    const page = c.page;
    // the lobby: touch → 规程's rays still, nothing endless is huge
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('sp-coarse')), 'the tablet is a touch device');
    let s = await coverOf(c);
    assert.deepEqual({ overlay: s.overlay, covered: s.covered, huge: s.huge }, { overlay: false, covered: [], huge: [] });
    assert.equal(await page.$eval('.hub-reg__rays', (el) => el.getAnimations().length), 0, 'the rays hold still on touch');
    sizes.lobby = await within(c, 'lobby', BUDGET.lobby);
    const radarTime = () => page.evaluate(() => document.querySelector('.hub-radar__sweep')?.getAnimations()[0]?.currentTime ?? null);

    // 设置 (dim): the lobby stays, its motion holds; closing lets it run on from where it was
    await sleep(600);
    await c.click('.lobby-screen [data-testid="settings-btn"]');
    await page.waitForSelector('[data-settings-tab]', { visible: true });
    await sleep(800);
    s = await coverOf(c);
    assert.deepEqual({ overlay: s.overlay, covered: s.covered, looping: s.loopingOutside }, { overlay: true, covered: [], looping: [] });
    assert.ok(await page.$eval('.hub-radar__sweep', (el) => el.hasAttribute('data-held')), 'the radar holds');
    sizes.settings = await within(c, '设置', BUDGET.settings);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-settings-tab]', { hidden: true });
    await sleep(300);
    s = await coverOf(c);
    assert.equal(s.overlay, false);
    assert.ok(!(await page.$('[data-held]')), 'released');
    const t1 = await radarTime();
    assert.ok(t1 != null && t1 > 500, `the radar runs on from where it was held (${t1} ms), not from 0`);

    // 更换主题 (full) and its 效果预览: the lobby and the app backdrop are covered; the toasts are not
    await c.click('[data-testid="theme-screen-open"]');
    await page.waitForSelector('.tscr[data-view="browse"]');
    await sleep(1200);
    s = await coverOf(c);
    assert.ok(has(s.covered, 'lobby-screen') && has(s.covered, 'app-bg'), JSON.stringify(s.covered));
    assert.deepEqual({ visible: s.coveredVisible, toast: s.toastHostCovered, looping: s.loopingOutside }, { visible: [], toast: false, looping: [] });
    sizes.theme = await within(c, '更换主题', BUDGET.theme);
    await c.click('[data-testid="theme-effects"]');
    await page.waitForSelector('.tscr-fx__btn');
    await page.evaluate(() => document.querySelectorAll('.tscr-fx__btn')[1]?.click());
    await sleep(900);
    assert.ok(has((await coverOf(c)).covered, 'lobby-screen'));
    sizes.fx = await within(c, '效果预览', BUDGET.fx);
    await page.keyboard.press('Escape'); await sleep(500);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.tscr', { hidden: true });
    await sleep(300);
    s = await coverOf(c);
    assert.deepEqual({ overlay: s.overlay, covered: s.covered }, { overlay: false, covered: [] }, 'closing restores the lobby');
    assert.equal(await page.$eval('.lobby-screen', (el) => getComputedStyle(el).visibility), 'visible');
    // review fix: the focus goes back to the entry that opened it (read before the cover hid it, given back after)
    assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-testid="theme-screen-open"]') != null), true, 'focus back on 更换主题');

    // 协议数据库 (dim)
    await c.click('[data-testid="db-plate"], [data-testid="db-plate-short"]');
    await page.waitForSelector('.modal__box.pdb .pdb-wiki', { visible: true });
    await sleep(800);
    s = await coverOf(c);
    assert.deepEqual({ covered: s.covered, looping: s.loopingOutside }, { covered: [], looping: [] });
    sizes.pdb = await within(c, '协议数据库', BUDGET.pdb);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.modal__box.pdb', { hidden: true });

    // S.W.E.E.P. (full, a Modal inside the lobby): the lobby's other children and the app backdrop are covered
    await c.click('.lobby-sweep');
    await page.waitForSelector('.sw-tile', { timeout: 30000 });
    await sleep(800);
    s = await coverOf(c);
    assert.ok(has(s.covered, 'hub-stage') && has(s.covered, 'app-bg') && !has(s.covered, 'lobby-screen'), JSON.stringify(s.covered));
    assert.deepEqual(s.coveredVisible, []);
    sizes.sweep = await within(c, 'S.W.E.E.P.', BUDGET.sweep);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.sw-tabs', { hidden: true });
    await sleep(200);
    assert.equal(await page.evaluate(() => document.activeElement?.closest('.lobby-sweep') != null), true, 'focus back on the S.W.E.E.P. plate');

    // 统计数据 (full, its own host)
    await c.click('.lobby-screen .hub-ach, .lobby-screen .hub-plate--ach');
    await c.click('.modal__box.achv .achv__more', '查看完整统计');
    await page.waitForSelector('.st .st-tab', { visible: true });
    await sleep(800);
    s = await coverOf(c);
    assert.ok(has(s.covered, 'lobby-screen') && !has(s.covered, 'st'), JSON.stringify(s.covered));
    sizes.stats = await within(c, '统计数据', BUDGET.stats);
    await c.click('.st button', '返回');
    await page.waitForSelector('.st', { hidden: true });

    // 干员调配 (full)
    await c.click('.lobby-loadout');
    await page.waitForSelector('.lo', { timeout: 20000 });
    await sleep(1500);
    s = await coverOf(c);
    assert.ok(has(s.covered, 'lobby-screen') && has(s.covered, 'app-bg'), JSON.stringify(s.covered));
    sizes.loadout = await within(c, '干员调配', BUDGET.loadout);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lo', { hidden: true });
    await sleep(300);
    assert.deepEqual((await coverOf(c)).covered, [], 'closing 干员调配 restores the lobby');

    // 请选择模拟难度 (full, the opaque proto veil)
    await c.click('[data-testid="reg-sim-switch"] [data-sim="solo"]', null, { optional: true, timeout: 3000 });
    await c.click('.reg-slab[data-slab="solo"]');
    await page.waitForSelector('[data-testid="reg-picker"]', { timeout: 20000 });
    await sleep(1000);
    s = await coverOf(c);
    assert.ok(has(s.covered, 'hub-stage'), JSON.stringify(s.covered));
    sizes.picker = await within(c, '请选择模拟难度', BUDGET.picker);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="reg-picker"]', { hidden: true });
    assert.deepEqual(c.problems, []);
  } finally {
    console.log('layers (in-view device Mpx):', JSON.stringify(sizes));
    await c.close();
    await srv.stop();
  }
});

test('the 盟约 lobby on a tablet: its scene keeps will-change only while it fades and holds under an overlay (§37.413)', {
  skip: !enabled, timeout: 4 * 60 * 1000,
}, async () => {
  const srv = await startRealServer({ env: { SP_VERSION_DEFAULT: null } });
  const P = (await import('puppeteer-core')).default;
  const c = await openTablet(P, srv.base, '盟约平板', 'act2autochess');
  try {
    const page = c.page;
    const stage = () => page.evaluate(() => {
      const s = document.querySelector('.lobby-screen .spa-stage');
      return s ? { still: s.hasAttribute('data-still'), willChange: getComputedStyle(s.querySelector('.spa-scene')).willChange } : null;
    });
    const first = await stage();
    if (!first) return; // no lobby art in this checkout: the hub's own backdrop (nothing endless is huge, checked above)
    // a still stretch of the 20 s cycle comes within a few seconds
    await page.waitForFunction(() => document.querySelector('.lobby-screen .spa-stage')?.hasAttribute('data-still'), { timeout: 15000 });
    assert.equal((await stage()).willChange, 'auto', 'still: the scenes merge into the stage');
    await within(c, '盟约 lobby (still)', BUDGET.covenant);
    await c.click('.lobby-screen [data-testid="settings-btn"]');
    await page.waitForSelector('[data-settings-tab]', { visible: true });
    await sleep(2500);
    assert.deepEqual(await stage(), { still: true, willChange: 'auto' }, 'held under 设置, whatever the cycle says');
    await within(c, '盟约 + 设置', BUDGET.covenantDim);
    await page.keyboard.press('Escape');
    assert.deepEqual(c.problems, []);
  } finally {
    await c.close();
    await srv.stop();
  }
});

test('a route change under an open full-screen overlay is covered too: the room goes while 干员调配 is open (§37.413 review)', {
  skip: !enabled, timeout: 4 * 60 * 1000,
}, async () => {
  const srv = await startRealServer({ env: { SP_VERSION_DEFAULT: null } });
  const P = (await import('puppeteer-core')).default;
  const c = await openTablet(P, srv.base, '换屏', 'act3autochess@V3_1');
  try {
    const page = c.page;
    await c.createCoop();
    await page.waitForSelector('.room-screen', { timeout: 20000 });
    await c.click('.room-screen [data-testid="loadout-open"]');
    await page.waitForSelector('.lo', { timeout: 20000 });
    await sleep(800);
    assert.ok(await page.$eval('.room-screen', (el) => el.hasAttribute('data-covered')), 'the room under 干员调配');
    // the room is gone (kicked / disbanded / dropped): the lobby mounts under the open overlay
    await page.evaluate(() => globalThis.__SP__.store.set({ room: null }));
    await page.waitForSelector('.lobby-screen', { timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('.lobby-screen')?.hasAttribute('data-covered'), { timeout: 5000 });
    const s = await coverOf(c);
    assert.deepEqual({ visible: s.coveredVisible, looping: s.loopingOutside }, { visible: [], looping: [] }, 'covered and held at once');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.lo', { hidden: true });
    await sleep(300);
    assert.deepEqual((await coverOf(c)).covered, [], 'closing it shows the new lobby');
    assert.deepEqual(c.problems, []);
  } finally {
    await c.close();
    await srv.stop();
  }
});
