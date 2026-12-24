// Browser E2E of the hub lobby (PR #643 split 6) against the real server, headless Chrome (puppeteer-core + system
// Chrome). Opt-in: SP_E2E=1 node --test test/ui/lobby-hub.e2e.test.js
//
// Desktop 1920×1080: the hub (title, 独立模拟 / 同盟模拟, the S.W.E.E.P. / 干员调配 plates, no top-bar 统计数据 chip) →
// 独立模拟 opens 选择模拟协议 (a Modal with the focus inside; a difficulty is remembered and redraws the picture) → Esc
// returns the focus to the entry → 同盟模拟 opens 选择同盟方式 with the key field focused (the project's TextField: a typed
// key is normalised and written back, a 5th character or a dash is dropped, a pasted invite link longer than 64
// characters still gives its key) → 创建同盟 creates the room at once at the remembered difficulty (the event's 联合模拟,
// the maintainer's decision of 2026-10-21) → in the room the host's difficulty pill opens 选择模拟协议 with 确认 (Esc
// changes nothing; a refused change keeps it open; 绝境 → 确认 changes the room), ⚙ 同盟设置 lists the 模拟难度 and the
// 「AI 队友最后选择」 switch. Phones 844×390 and 667×375 (touch): the hub (with the 成就统计 plate in place of the card),
// 选择模拟协议, 选择同盟方式 (创建同盟 with its difficulty line under the name) and the room's 选择模拟协议 stay inside the
// screen, their buttons in view without scrolling; 选择同盟方式 too at 640×360 and 667×375 in English at 大 / 特大 and in
// Japanese at 特大, its key field's placeholder whole beside 观战 (every language and 文字大小, §35.18's leftover).
// 选择模拟协议 on phones 640×360 / 667×375 / 740×360 / 844×390 in all five languages at all four 文字大小 (§35.18's
// leftover: at 中 and above the cards ran under 开始独立模拟): the four cards whole above the button without scrolling,
// the button and its label whole, the names whole (the chosen card's in the brief), the description in the brief.
// 选择模拟协议 in small desktop windows (960×540, 1024×600, 1100×530, 800×600), every language and 文字大小: the names of
// the cards not chosen whole (§35.18 review). The room's big button (开始模拟 / 准备就绪) on the four phones in every
// language and 文字大小, and on desktops in English / Japanese / Korean: each line of its label inside the button (§35.18
// review: it had taken 选择模拟协议's wrapping label, cut in its fixed 46 px).
// The hub on the four phones and on desktops 800×600 – 1920×1080 in five languages at four sizes: every line of its text
// inside its box (test/e2e/text-fit.mjs; §35.18 review: English 「Solo Simulation」 / 「Team Simulation」 were cut by their
// cards at 小 in every window, the plates ended in an ellipsis at 大 / 特大 on phones, the title ran under the tips; and
// in its review: Korean names broken between syllables, the decorative line and the names under the people icon, a
// plate's label under its glyph, the two cards' tops apart — and in the review of that, the same shapes with one card's
// name and one plate's label made longer in the page, the cards' tops and bottoms; a Japanese line starting with a small
// kana or ー; every one of the 21 tips, stepped through with the pager).
// 规程 (§37.397–§37.399, §37.402): the 个人模拟 | 联合模拟 switch (联合模拟 at first, remembered across a reload) above
// 极速模拟 + 独立模拟, or 同盟模拟 alone as the bright slab (the owner dropped 搜寻队友), the plate named 物资调配处, the
// 规程 banner of 成就统计; 独立模拟's 请选择模拟难度 lists 规程等级 20 → 1 with the remembered one chosen, focused and in
// the middle of the list (↑ / Home choose and remember, Esc returns the focus to the slab), 极速模拟 its one row; 同盟模拟
// → 创建同盟 makes the room, whose top-bar button reads 物资调配处 and whose pill opens the same picker (终极 → 标准) with
// 确认; on the phones 844×390 and 667×375 the hub, the solo picker, 选择同盟方式 and the start plate stay in view. With
// 设置「经典界面」 on, the 规程 lobby keeps the classic cards, 选择模拟协议 with its numbered cells and 干员调配, until the
// switch in 设置 → 外观 is turned off. 第三期下半's 协议数据库 (1920×1080 and a 390×844 window held upright): 更新日志 lists
// 调整 1.0.1 above 协议开放 — its cards with what changed, the operator rows, the 盟约调整 table, 快速前往 to its sections.
// The other doctors' read-only view: test/ui/room-settings.e2e.test.js.
// Every page must finish with zero console errors / page errors / failed requests. Screenshots: test/e2e/out/lobby-hub-*.png

import { seedReleaseRead } from '../helpers/releaseNotes.js';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { textProblems } from '../e2e/text-fit.mjs';
import { DEFAULT_VERSION } from '../../shared/versions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'test/e2e/out');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);

describe('hub lobby (real server, headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run' }, () => {
  let srv;
  let browser;
  let base;

  before(async () => {
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    // written on 盟约 (第二期下半): a stock server's lobby starts on 规程 since 2026-11-09
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, versions: { default: DEFAULT_VERSION } });
    base = `http://127.0.0.1:${srv.port}`;
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
    mkdirSync(OUT, { recursive: true });
  });
  after(async () => { await browser?.close(); await srv?.close(); });

  /**
   * `version`: the lobby's version for this browser (`sp.pref.lobby.version`, written once: a pick in the page survives a
   * reload); `settings`: a stored 设置 profile (with `textSize` when that is given too).
   */
  async function open({ w = 1920, h = 1080, touch = false, lang = null, textSize = null, version = null, settings = null } = {}) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: w, height: h, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
    const problems = [];
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => {
      const err = r.failure()?.errorText || '';
      if (/fonts\.(googleapis|gstatic)/.test(r.url())) return;
      // an <img> or a media element unmounted or re-pointed while it loads (the lobby re-renders on every size and 文字大小
      // here): the browser cancels the request — not a failure of the page, as in test/e2e/client.mjs
      if (err === 'net::ERR_ABORTED' && /\.(mp3|ogg|wav|m4a|png|webp|jpe?g|gif|svg)(\?|$)/.test(r.url())) return;
      problems.push(`requestfailed: ${r.url()} ${err}`);
    });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`http ${r.status()}: ${r.url()}`); });
    await page.evaluateOnNewDocument((l, ts, v, set) => {
      localStorage.setItem('sp.name', '大厅测试');
      sessionStorage.setItem('sp.entered', '1');
      if (l) localStorage.setItem('sp.pref.lang', JSON.stringify(l));
      if (ts || set) localStorage.setItem('sp.pref.settings', JSON.stringify({ ...(set || {}), ...(ts ? { textSize: ts } : {}) }));
      if (v && localStorage.getItem('sp.pref.lobby.version') == null) localStorage.setItem('sp.pref.lobby.version', JSON.stringify(v));
    }, lang, textSize, version, settings);
    await seedReleaseRead(page);
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => globalThis.__SP__?.store.get().connection.status === 'online' && !!document.querySelector('.lobby-screen .hub-entries'), { timeout: 30000 });
    return { ctx, page, problems };
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const press = async (page, sel, touch = false) => {
    await page.waitForSelector(sel, { visible: true, timeout: 10000 });
    if (touch) await page.tap(sel); else await page.click(sel);
  };
  const escape = async (page) => { await page.keyboard.press('Escape'); await sleep(150); };
  const diffCard = (page, name) => page.$$eval('.modal__box.proto .diff-card', (els, n) => {
    const i = els.findIndex((el) => el.textContent.includes(n));
    if (i >= 0) els[i].setAttribute('data-test-pick', '1');
    return i;
  }, name);
  /** Waits out the 转场 (tr-* / ps-*: panels slide in from off their place), not the looping scene motion. */
  const settle = (page) => page.waitForFunction(() => !document.getAnimations()
    .some((a) => /^(tr|ps)-/.test(String(a.animationName)) && a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity));
  /**
   * Elements of the screen (and an open dialog) that leave the viewport, and whether the dialog body scrolls. The backdrop
   * layers (.hub-bg, decorative, clipped by its overflow) and 选择模拟协议's picture with its scene (.proto__pic / .ps,
   * decorative: on a desktop it reaches past the stage and under the cards like the event's) may run past the edges on
   * purpose.
   */
  const fit = async (page) => { await settle(page); return page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.lobby-screen *:not(.hub-bg *, .proto__pic, .proto__pic *, .ps, .ps *), .modal__box *:not(.proto__pic, .proto__pic *, .ps, .ps *)')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${el.className?.baseVal ?? el.className ?? el.tagName}`);
    }
    const bodies = [...document.querySelectorAll('.modal__body')];
    return { out: out.slice(0, 6), scrolls: bodies.some((b) => b.scrollHeight > b.clientHeight + 1) };
  }); };

  /**
   * 创建同盟's bar on a short screen: the icon and the name on the first row (the name whole), the difficulty line under
   * the name — shown whole inside the bar, ≥ 11 px — and whether 选择同盟方式's column has to scroll.
   */
  const createBar = (page) => page.$eval('[data-testid="alliance-create"]', (card) => {
    const box = (el) => el.getBoundingClientRect();
    const bar = card.querySelector('.ally-card__bar'), b = box(bar), icon = box(bar.querySelector('.ally-card__icon'));
    const name = bar.querySelector('.ally-card__name'), n = box(name), sm = bar.querySelector('small'), r = box(sm);
    const side = document.querySelector('.ally-side');
    return { text: sm.textContent, shown: getComputedStyle(sm).display !== 'none' && r.width > 0 && r.height > 0,
      whole: sm.scrollWidth <= sm.clientWidth + 1 && sm.scrollHeight <= sm.clientHeight + 1,
      inside: r.left >= b.left - 1 && r.right <= b.right + 1 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1,
      px: parseFloat(getComputedStyle(sm).fontSize),
      nameRow: Math.abs((n.top + n.bottom) / 2 - (icon.top + icon.bottom) / 2) < 4 && n.left >= icon.right && n.bottom <= r.top + 1,
      nameWhole: name.scrollWidth <= name.clientWidth + 1, underName: Math.abs(r.left - n.left) < 2,
      sideScrolls: side.scrollHeight > side.clientHeight + 1 };
  });
  const barOk = (d) => d.shown && d.whole && d.inside && d.px >= 11 && d.nameRow && d.nameWhole && d.underName && !d.sideScrolls;

  test('desktop: hub → 选择模拟协议 (remembered, Esc) → 选择同盟方式 (the key field) → 创建同盟: the room at once → the host changes the difficulty in the room', async () => {
    const { ctx, page, problems } = await open();
    try {
      const hub = await page.evaluate(() => ({
        title: document.querySelector('.hub-center__title')?.textContent,
        entries: [...document.querySelectorAll('.hub-entries .mode-card')].map((el) => el.dataset.mode),
        plates: ['.lobby-sweep', '.lobby-loadout'].map((s) => !!document.querySelector(`.hub-right ${s}`)),
        dialogs: document.querySelectorAll('.modal').length,
      }));
      assert.equal(hub.title, '卫戍协议：盟约');
      assert.equal(await page.$('.lobby-screen .topbar .stats-entry'), null, 'no top-bar 统计数据 chip: the 成就统计 card is the entry');
      assert.deepEqual(hub.entries, ['solo', 'coop']);
      assert.deepEqual(hub.plates, [true, true]);
      assert.equal(hub.dialogs, 0);
      assert.deepEqual((await fit(page)).out, [], 'the hub fits 1920×1080');
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-desktop.png') });

      // 独立模拟 → 选择模拟协议
      await press(page, '.mode-card[data-mode="solo"]');
      await page.waitForSelector('.modal__box.proto', { visible: true });
      await sleep(200);
      let st = await page.evaluate(() => ({
        focusInside: !!document.activeElement?.closest('.modal__box.proto'),
        mode: document.querySelector('.proto__body')?.dataset.mode,
        selected: document.querySelector('.proto__body')?.dataset.difficulty,
        cards: document.querySelectorAll('.modal__box.proto .diff-card').length,
        start: document.querySelector('.proto .proto-start__label')?.textContent.trim(),
      }));
      assert.deepEqual(st, { focusInside: true, mode: 'solo', selected: 'FUNNY', cards: 4, start: '开始独立模拟' });
      assert.ok(await diffCard(page, '险境模拟') >= 0);
      await page.click('.diff-card[data-test-pick]');
      await page.waitForFunction(() => document.querySelector('.proto__body')?.dataset.difficulty === 'NORMAL');
      st = await page.evaluate(() => ({
        stored: localStorage.getItem('sp.pref.lobby.difficulty'),
        pic: document.querySelector('.proto__pic .ps image')?.getAttribute('href') || (document.querySelector('.proto__pic .ps') ? 'drawn' : null),
      }));
      assert.equal(st.stored, '"NORMAL"', 'the difficulty is remembered');
      assert.ok(st.pic === 'drawn' || /modeChoice\/normal_rhodes_island/.test(st.pic), st.pic);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-protocol.png') });
      await escape(page);
      await page.waitForSelector('.modal', { hidden: true });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.mode), 'solo', 'the focus is back on the entry');

      // 同盟模拟 → 选择同盟方式: the key field focused (like the title's name field: not where a coarse pointer is reported —
      // some Windows hosts report one even to headless Chrome; there the focus is in the dialog and the field is clicked),
      // a pasted key normalised
      await press(page, '.mode-card[data-mode="coop"]');
      await page.waitForSelector('.modal__box.ally', { visible: true });
      const coarse = await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches || matchMedia('(pointer: coarse)').matches);
      if (coarse) {
        await sleep(200);
        assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.modal__box.ally')), 'the focus is in 选择同盟方式');
        await page.click('.join-row input');
      } else {
        await page.waitForFunction(() => document.activeElement?.closest('.join-row') && document.activeElement.tagName === 'INPUT');
      }
      await page.keyboard.type('abcd');
      st = await page.evaluate(() => ({
        value: document.querySelector('.join-row input').value,
        join: ['.ally-card__bar--join', '.join-spectate'].map((q) => document.querySelector(q)).map((b) => [b.textContent.trim(), b.disabled]),
      }));
      assert.equal(st.value, 'ABCD');
      assert.deepEqual(st.join, [['加入同盟', false], ['观战', false]]);
      // the normalised key is written back: a 5th character or a dash never shows
      await page.keyboard.type('e-');
      assert.equal(await page.$eval('.join-row input', (el) => el.value), 'ABCD');
      // a pasted invite link longer than 64 characters still gives its key (the old maxlength cut it to "HTTP")
      const link = 'https://crops-flexible-wedding-trademarks.trycloudflare.com/?room=QWER';
      assert.ok(link.length > 64);
      await page.$eval('.join-row input', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, link);
      await page.waitForFunction(() => document.querySelector('.join-row input').value === 'QWER');
      st = await page.evaluate(() => ({
        create: document.querySelector('[data-testid="alliance-create"]')?.textContent.replace(/\s+/g, ' ').trim(),
        maxLength: document.querySelector('.join-row input').maxLength,
        label: document.querySelector('.join-row input').getAttribute('aria-label'),
      }));
      assert.ok(st.create.includes('难度：险境模拟（可在同盟内更改）'), st.create);
      assert.equal(st.maxLength, -1, 'no maxlength');
      assert.equal(st.label, '同盟密钥');
      await settle(page);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-alliance.png') });

      // 创建同盟 → the room at once, at the remembered difficulty (险境); no 选择模拟协议 on the way
      await press(page, '[data-testid="alliance-create"]');
      await page.waitForSelector('.room-screen', { timeout: 15000 });
      let room = await page.evaluate(() => { const r = globalThis.__SP__.store.get().room; return { mode: r?.mode, difficulty: r?.difficulty }; });
      assert.deepEqual(room, { mode: 'coop', difficulty: 'NORMAL' });
      assert.equal(await page.evaluate(() => document.querySelectorAll('.modal').length), 0, 'no dialog left over the room');

      // the host's pill → 选择模拟协议 with 确认 (the room's difficulty selected); Esc changes nothing
      await press(page, '.rs-pill__diff');
      await page.waitForSelector('.modal__box.proto', { visible: true });
      st = await page.evaluate(() => ({
        mode: document.querySelector('.proto__body')?.dataset.mode,
        selected: document.querySelector('.proto__body')?.dataset.difficulty,
        start: document.querySelector('.proto .proto-start__label')?.textContent.trim(),
        live: [...document.querySelectorAll('.modal__box.proto .diff-card')].every((b) => !b.disabled),
        test: !!document.querySelector('[data-testid="create-test"]'),
      }));
      assert.deepEqual(st, { mode: 'coop', selected: 'NORMAL', start: '确认', live: true, test: false });
      assert.ok(await diffCard(page, '终极模拟') >= 0);
      await page.click('.diff-card[data-test-pick]');
      await escape(page);
      await page.waitForSelector('.modal__box.proto', { hidden: true });
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().room.difficulty), 'NORMAL', 'Esc sent nothing');

      // a refused change keeps the dialog open (with the error toast)
      await press(page, '.rs-pill__diff');
      await page.waitForSelector('.modal__box.proto', { visible: true });
      await page.evaluate(async () => {
        const { net } = await import('/js/net.js');
        const real = net.request.bind(net);
        net.request = (type, body) => {
          if (type !== 'room.setDifficulty') return real(type, body);
          net.request = real;
          return Promise.reject(Object.assign(new Error('refused'), { code: 'RATE' }));
        };
      });
      assert.ok(await diffCard(page, '绝境模拟') >= 0);
      await page.click('.diff-card[data-test-pick]');
      await page.click('.proto .proto-start');
      await page.waitForSelector('.toast', { visible: true, timeout: 5000 });
      await sleep(300);
      assert.ok(await page.$('.modal__box.proto'), 'still open after the refusal');
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().room.difficulty), 'NORMAL');
      // 确认 again (the request goes through now): the room is at 绝境 and the dialog closes
      await page.click('.proto .proto-start');
      await page.waitForFunction(() => globalThis.__SP__.store.get().room?.difficulty === 'HARD', { timeout: 10000 });
      await page.waitForSelector('.modal__box.proto', { hidden: true });
      assert.match(await page.$eval('.rs-pill__diff', (el) => el.textContent), /绝境模拟/);

      // ⚙ 同盟设置: the 模拟难度 (更改 opens 选择模拟协议) and the 「AI 队友最后选择」 switch, both the host's
      await press(page, '.rs-pill__gear');
      await page.waitForSelector('.rs-opts', { visible: true });
      st = await page.evaluate(() => ({
        diff: document.querySelector('[data-testid="room-opt-difficulty"]')?.textContent.replace(/\s+/g, ' ').trim(),
        ailast: [...document.querySelectorAll('.rs-opts [role="switch"]')].map((b) => [b.textContent.trim(), b.disabled]),
      }));
      assert.ok(st.diff.includes('绝境模拟') && st.diff.includes('更改') && !st.diff.includes('由创建者选择'), st.diff);
      // §35.100 adds the host's default-off spectator handover switch alongside AI 队友最后选择.
      assert.deepEqual(st.ailast, [['允许观战者接替 AI', false], ['AI 队友最后选择', false]]);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-room-settings.png') });
      await press(page, '.rs-opts__diff');
      await page.waitForSelector('.modal__box.proto', { visible: true });
      assert.equal(await page.$('.rs-opts'), null, 'the menu closes under the dialog');
      await escape(page);
      await page.waitForSelector('.modal__box.proto', { hidden: true });
      assert.deepEqual(problems, []);
    } finally { await ctx.close(); }
  });

  test('desktop: the 成就统计 card → its window (Esc closes) → 查看完整统计 → 统计数据', async () => {
    const { ctx, page, problems } = await open();
    try {
      await press(page, '.hub-ach');
      await page.waitForSelector('.modal__box.achv [data-testid="achievement-dialog"]', { visible: true });
      await settle(page);
      assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.modal__box.achv')), true, 'the focus is in the window');
      assert.equal(await page.$('.modal__box.achv.achv--reg'), null, '盟约 keeps ALLIANCE 卫戍协议：盟约 (规程\'s banner: §37.399)');
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-achievements.png') });
      await escape(page);
      await page.waitForSelector('.modal', { hidden: true });
      await press(page, '.hub-ach');
      await press(page, '.modal__box.achv .achv__more');
      await page.waitForSelector('.st .st-tab', { visible: true, timeout: 15000 });
      assert.equal(await page.$('.modal__box.achv'), null, 'the window gives way to 统计数据');
      assert.deepEqual(problems, []);
    } finally { await ctx.close(); }
  });

  // ---- 规程's official screens (§37.397–§37.399, the owner's recordings of 2026-11-30) and 设置「经典界面」 ----
  const REG = 'act3autochess@V3_1';
  /** 规程's data on the page: the lobby's version loaded and checked. */
  const regReady = (page) => page.waitForFunction((v) => globalThis.__SP__?.data.get('config')?.version?.id === v, { timeout: 30000 }, REG);
  /** Waits out the official screens' entrances too (rp-*: the hologram, the banner), not the looping flicker and pulse. */
  const settleReg = (page) => page.waitForFunction(() => !document.getAnimations()
    .some((a) => /^(tr|ps|rp)-/.test(String(a.animationName)) && a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity));
  /**
   * fit() for the official screens: the hologram (.rp-holo — its grid and pieces run past the stage on purpose, clipped)
   * and the drawn backdrops may leave the viewport; nothing else may, and the dialog body never scrolls.
   */
  const regFit = async (page) => { await settleReg(page); return page.evaluate(() => {
    const out = [];
    const skip = '.rp-stage__pic, .rp-holo, .rp-holo *, .rp-bg, .rp-bg *'; // art, larger than its place on purpose (the dialogs are drawn inside the lobby screen)
    for (const el of document.querySelectorAll(`.lobby-screen *:not(.hub-bg *, ${skip}), .modal__box *:not(${skip})`)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      if (el.closest('.rp-list') && !el.closest('.rp-row.is-on')) continue; // the list scrolls: only its chosen row must be in view
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${el.className?.baseVal ?? el.className ?? el.tagName}`);
    }
    const bodies = [...document.querySelectorAll('.modal__body')];
    return { out: out.slice(0, 6), scrolls: bodies.some((b) => b.scrollHeight > b.clientHeight + 1) };
  }); };
  /** The chosen row of 请选择模拟难度: its mode, whether it has the focus and sits in the middle of the list. */
  const regPick = (page) => page.evaluate(() => {
    const on = document.querySelector('.rp-row.is-on');
    const list = document.querySelector('.rp-list')?.getBoundingClientRect(), r = on?.getBoundingClientRect();
    return { on: on?.dataset.mode ?? null, focus: !!on && document.activeElement === on,
      centred: !!r && Math.abs((r.top + r.bottom) / 2 - (list.top + list.bottom) / 2) < 6 };
  });

  test('desktop 规程: the 个人模拟 | 联合模拟 switch (remembered) → 请选择模拟难度 (规程等级 20 → 1, ↑ / Home, Esc), 极速模拟\'s one row, 同盟模拟 alone → 创建同盟 → the room\'s 物资调配处 and its pill → 确认; 物资调配处; the 规程 成就统计', async () => {
    const { ctx, page, problems } = await open({ version: REG });
    try {
      await regReady(page);
      await page.waitForSelector('.hub-entries--reg .reg-switch', { visible: true });
      let st = await page.evaluate(() => ({
        sim: document.querySelector('.reg-switch')?.dataset.value,
        slabs: [...document.querySelectorAll('.reg-slab')].map((b) => b.dataset.slab),
        classic: document.querySelectorAll('.hub-entry').length,
        plate: document.querySelector('.lobby-loadout .btn__label')?.textContent.trim(),
      }));
      assert.deepEqual(st, { sim: 'coop', slabs: ['ally'], classic: 0, plate: '物资调配处' }, '联合模拟 at first, as the recording opens; 同盟模拟 alone (§37.402)');
      assert.ok(await page.$('.reg-slab[data-slab="ally"].is-primary.mode-card[data-mode="coop"]'), '同盟模拟 is the bright slab and keeps the coop hook');
      assert.deepEqual((await regFit(page)).out, [], 'the hub fits 1920×1080');
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg.png') });

      // the 规程 成就统计: the official banner
      await press(page, '.hub-ach');
      await page.waitForSelector('.modal__box.achv.achv--reg [data-testid="achievement-banner"][data-season="act3autochess"]', { visible: true });
      assert.equal(await page.$('.modal__box.achv .achv__en'), null, 'no ALLIANCE in 规程');
      await escape(page);
      await page.waitForSelector('.modal', { hidden: true });

      // 个人模拟: 极速模拟 + 独立模拟, remembered across a reload
      await press(page, '.reg-switch__opt[data-sim="solo"]');
      await page.waitForFunction(() => document.querySelector('.reg-switch')?.dataset.value === 'solo');
      assert.equal(await page.evaluate(() => localStorage.getItem('sp.pref.lobby.simKind')), '"solo"');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await regReady(page);
      await page.waitForSelector('.hub-entries--reg .reg-slab[data-slab="solo"]', { visible: true, timeout: 30000 });
      assert.deepEqual(await page.$$eval('.reg-slab', (bs) => bs.map((b) => b.dataset.slab)), ['fast', 'solo']);

      // 独立模拟 → 请选择模拟难度: 规程等级 20 → 1, the remembered one (标准's first at first) chosen, focused, in the middle
      await press(page, '.reg-slab[data-slab="solo"]');
      await page.waitForSelector('.modal__box.proto [data-testid="reg-picker"]', { visible: true });
      await settleReg(page);
      st = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.rp-row')];
        return {
          title: document.querySelector('.rp-title .modal__title')?.textContent,
          ends: [rows[0]?.dataset.mode, rows.at(-1)?.dataset.mode], n: rows.length,
          above: rows.filter((x) => x.classList.contains('is-above')).length,
          tag: document.querySelector('.rp-row.is-on .rp-row__tag')?.textContent,
          start: document.querySelector('.rp-start__label')?.textContent.trim(),
          bar: document.querySelector('.rp-bar__name')?.textContent,
        };
      });
      assert.deepEqual(st, { title: '请选择模拟难度', ends: ['mode_single_20', 'mode_single_1'], n: 20, above: 19, tag: '当前选择', start: '开始模拟', bar: '规程等级1' });
      assert.deepEqual(await regPick(page), { on: 'mode_single_1', focus: true, centred: true });
      // ↑ chooses the next harder one and remembers it; Home the hardest, centred after the scroll
      await page.keyboard.press('ArrowUp');
      await page.waitForFunction(() => document.querySelector('.rp-row.is-on')?.dataset.mode === 'mode_single_2');
      assert.equal(await page.evaluate(() => localStorage.getItem('sp.pref.lobby.ladderMode')), '"mode_single_2"');
      await page.keyboard.press('Home');
      await page.waitForFunction(() => document.querySelector('.rp-row.is-on')?.dataset.mode === 'mode_single_20');
      await sleep(900); // the smooth scroll
      assert.deepEqual(await regPick(page), { on: 'mode_single_20', focus: true, centred: true });
      assert.equal(await page.$eval('[data-testid="reg-picker"]', (b) => b.dataset.difficulty), 'ABYSS', 'the hologram and the colours follow');
      assert.deepEqual(await regFit(page), { out: [], scrolls: false }, '请选择模拟难度 fits');
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg-picker.png') });
      await escape(page);
      await page.waitForSelector('.modal', { hidden: true });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset?.slab), 'solo', 'the focus is back on the slab');

      // 极速模拟: its one row; the remembered 规程等级 stays
      await press(page, '.reg-slab[data-slab="fast"]');
      await page.waitForSelector('.modal__box.proto [data-testid="reg-picker"]', { visible: true });
      st = await page.evaluate(() => ({ rows: [...document.querySelectorAll('.rp-row')].map((r) => r.dataset.mode), look: document.querySelector('[data-testid="reg-picker"]').dataset.difficulty }));
      assert.deepEqual(st, { rows: ['mode_single_funny'], look: 'FAST' });
      await escape(page);
      await page.waitForSelector('.modal', { hidden: true });
      assert.equal(await page.evaluate(() => localStorage.getItem('sp.pref.lobby.ladderMode')), '"mode_single_20"');

      // 联合模拟 → 同盟模拟 (alone) → 选择同盟方式 → 创建同盟: a co-op room of 规程, no AI teammates added by itself
      await press(page, '.reg-switch__opt[data-sim="coop"]');
      await press(page, '.reg-slab[data-slab="ally"]');
      await page.waitForSelector('.modal__box.ally [data-testid="alliance-create"]', { visible: true });
      await page.waitForFunction(() => !document.querySelector('[data-testid="alliance-create"]')?.disabled, { timeout: 15000 });
      await press(page, '[data-testid="alliance-create"]');
      await page.waitForSelector('.room-screen', { timeout: 15000 });
      const room = await page.evaluate(() => {
        const r = globalThis.__SP__.store.get().room;
        return { mode: r.mode, version: r.version, bots: r.seats.filter((x) => x?.isBot).length, humans: r.seats.filter((x) => x && !x.isBot).length };
      });
      assert.deepEqual(room, { mode: 'coop', version: REG, bots: 0, humans: 1 });
      assert.equal(await page.$eval('.room-loadout .btn__label', (el) => el.textContent.trim()), '物资调配处', 'the room\'s top-bar button (§37.402)');
      // the room's pill opens the same 请选择模拟难度: 终极 → 标准 (no 入门协议), the room's difficulty chosen, 确认
      await press(page, '.rs-pill__diff');
      await page.waitForSelector('.modal__box.proto [data-testid="reg-picker"]', { visible: true });
      st = await page.evaluate(() => ({
        rows: [...document.querySelectorAll('.rp-row')].map((r) => r.dataset.mode),
        on: document.querySelector('.rp-row.is-on')?.dataset.mode === globalThis.__SP__.store.get().room.difficulty,
        start: document.querySelector('.rp-start__label')?.textContent.trim(),
      }));
      assert.deepEqual(st, { rows: ['ABYSS', 'HARD', 'NORMAL', 'FUNNY'], on: true, start: '确认' });
      // 绝境 lies half under the title plate while 标准 is chosen: 险境 first, which brings it into view
      for (const mode of ['NORMAL', 'HARD']) {
        await page.click(`.rp-row[data-mode="${mode}"]`);
        await page.waitForFunction((m) => document.querySelector('.rp-row.is-on')?.dataset.mode === m, {}, mode);
        await sleep(900); // the smooth scroll
      }
      await press(page, '.modal__box.proto .rp-start');
      await page.waitForFunction(() => globalThis.__SP__.store.get().room?.difficulty === 'HARD', { timeout: 10000 });
      await page.waitForSelector('.modal__box.proto', { hidden: true });
      await press(page, '.rs-pill__diff');
      await page.waitForSelector('.modal__box.proto [data-testid="reg-picker"]', { visible: true });
      assert.equal(await page.$eval('.rp-row.is-on', (r) => r.dataset.mode), 'HARD');
      await escape(page);
      await page.waitForSelector('.modal__box.proto', { hidden: true });
      assert.deepEqual(problems, []);
    } finally { await ctx.close(); }
  });

  for (const [w, h] of [[844, 390], [667, 375]]) {
    test(`phone ${w}×${h} 规程 (touch): the switch and the slabs, 请选择模拟难度 in view with its start plate whole, 同盟模拟 → 选择同盟方式 in view`, async () => {
      const { ctx, page, problems } = await open({ w, h, touch: true, version: REG });
      try {
        await regReady(page);
        await page.waitForSelector('.hub-entries--reg .reg-switch', { visible: true });
        assert.deepEqual((await regFit(page)).out, [], 'the hub fits');
        await press(page, '.reg-switch__opt[data-sim="solo"]', true);
        await press(page, '.reg-slab[data-slab="solo"]', true);
        await page.waitForSelector('.modal__box.proto [data-testid="reg-picker"]', { visible: true });
        assert.deepEqual(await regFit(page), { out: [], scrolls: false }, '请选择模拟难度 fits');
        const plate = await page.$eval('.rp-start', (b) => {
          const r = b.getBoundingClientRect(), l = b.querySelector('.rp-start__label');
          return { inside: r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, whole: l.scrollWidth <= l.clientWidth + 1 && l.scrollHeight <= l.clientHeight + 1 };
        });
        assert.deepEqual(plate, { inside: true, whole: true });
        assert.equal((await regPick(page)).centred, true, 'the chosen row in the middle');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-reg-phone-${w}-solo.png`) });
        // 联合模拟: 同盟模拟 alone → 选择同盟方式
        await escape(page);
        await page.waitForSelector('.modal', { hidden: true });
        await press(page, '.reg-switch__opt[data-sim="coop"]', true);
        assert.deepEqual((await regFit(page)).out, [], 'the hub with 同盟模拟 alone fits');
        await press(page, '.reg-slab[data-slab="ally"]', true);
        await page.waitForSelector('.modal__box.ally [data-testid="alliance-create"]', { visible: true });
        assert.deepEqual(await fit(page), { out: [], scrolls: false }, '选择同盟方式 fits');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-reg-phone-${w}-ally.png`) });
        assert.deepEqual(problems, []);
      } finally { await ctx.close(); }
    });
  }

  test('设置「经典界面」 on 规程: the classic 独立模拟 / 同盟模拟 cards, 选择模拟协议 with its numbered cells, 干员调配; switching it off in 设置 → 外观 brings the official look back', async () => {
    const { ctx, page, problems } = await open({ version: REG, settings: { classicUi: true } });
    try {
      await regReady(page);
      await page.waitForSelector('.hub-entries .hub-entry', { visible: true });
      let st = await page.evaluate(() => ({
        entries: [...document.querySelectorAll('.hub-entries .mode-card')].map((el) => el.dataset.mode),
        reg: !!document.querySelector('.reg-switch'),
        plate: document.querySelector('.lobby-loadout .btn__label')?.textContent.trim(),
        db: !!document.querySelector('[data-testid="db-plate"], [data-testid="db-plate-short"]'),
      }));
      assert.deepEqual(st, { entries: ['solo', 'coop'], reg: false, plate: '干员调配', db: false }, 'no 协议数据库 with 经典界面');
      await press(page, '.mode-card[data-mode="solo"]');
      await page.waitForSelector('.modal__box.proto [data-testid="proto-ladder"]', { visible: true });
      assert.equal(await page.$('[data-testid="reg-picker"]'), null, 'the classic 选择模拟协议');
      await escape(page);
      await page.waitForSelector('.modal', { hidden: true });
      // 设置 → 外观 → 经典界面 off: the official look at once, and 干员调配's remembered view forgotten
      await page.evaluate(() => localStorage.setItem('sp.pref.loadout.view', '"cards"'));
      await press(page, '.lobby-settings');
      await page.waitForSelector('[data-settings-tab="appearance"]', { visible: true });
      await page.click('[data-settings-tab="appearance"]');
      await press(page, '[data-testid="classic-ui"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="classic-ui"]')?.getAttribute('aria-checked') === 'false');
      assert.equal(await page.evaluate(() => localStorage.getItem('sp.pref.loadout.view')), 'null');
      await escape(page);
      await page.waitForSelector('.hub-entries--reg .reg-switch', { visible: true });
      assert.equal(await page.$eval('.lobby-loadout .btn__label', (el) => el.textContent.trim()), '物资调配处');
      await page.waitForSelector('[data-testid="db-plate"]', { visible: true });
      assert.deepEqual(problems, []);
    } finally { await ctx.close(); }
  });

  /** The 协议数据库 window: its page, the selected tab (and whether it has the focus), the article's headings. */
  const pdb = (page) => page.evaluate(() => {
    const on = document.querySelector('.pdb-tab.is-on');
    return {
      view: document.querySelector('.pdb-switch__btn.is-on')?.dataset.id ?? null,
      tab: on?.dataset.id ?? null,
      focus: !!on && document.activeElement === on,
      heads: [...document.querySelectorAll('.pdb-article .pdb-h, .pdb-article .pdb-sec__name')].map((h) => h.textContent.replace('•', '').trim()),
    };
  });
  /** The window's frame (panel, ×, the switch) inside the viewport. */
  const pdbFits = (page) => page.evaluate(() => ['.pdb__panel', '.pdb-close', '.pdb-switch'].map((q) => {
    const r = document.querySelector(q).getBoundingClientRect();
    return r.width > 0 && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  }));

  test('desktop 规程: the yellow 协议数据库 plate under 成就统计 → 卫戍百科 (↑ / ↓ / Home / End, the official text) → 更新日志 (首页, 协议开放: the tables and cards, 快速前往, ↑) → Esc; the page is remembered', async () => {
    const { ctx, page, problems } = await open({ version: REG });
    try {
      await regReady(page);
      await page.waitForSelector('[data-testid="db-plate"]', { visible: true });
      assert.deepEqual(await page.evaluate(() => {
        const ach = document.querySelector('.hub-side .hub-ach'), db = document.querySelector('.hub-side [data-testid="db-plate"]');
        return { next: ach?.nextElementSibling === db, below: db.getBoundingClientRect().top >= ach.getBoundingClientRect().bottom - 1,
          short: getComputedStyle(document.querySelector('[data-testid="db-plate-short"]')).display, name: db.querySelector('.hub-db__name').textContent };
      }), { next: true, below: true, short: 'none', name: '协议数据库' }, 'under the 成就统计 card; the right column\'s plate is for short screens');
      await press(page, '[data-testid="db-plate"]');
      await page.waitForSelector('.modal__box.pdb .pdb-wiki', { visible: true });
      assert.deepEqual(await pdb(page), { view: 'wiki', tab: 'basics', focus: true, heads: ['玩法介绍', '最终目标', '休整期', '作战期', '作战期结束', '联防阶段', '领袖回合'] });
      assert.deepEqual(await pdbFits(page), [true, true, true]);
      assert.match(await page.$eval('.pdb-article', (a) => a.textContent), /卫戍协议已运行 该协议旨在模拟团队作战/);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg-db-wiki.png') });
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(() => document.querySelector('.pdb-tab.is-on')?.dataset.id === 'simulation');
      await sleep(100);
      assert.deepEqual(await pdb(page), { view: 'wiki', tab: 'simulation', focus: true, heads: ['作战环境', '盟约', '策略', '模拟奖励'] });
      assert.deepEqual(await page.$eval('.pdb-article .rt-mint', (el) => [el.textContent, getComputedStyle(el).color]),
        ['联合模拟的特定模拟难度可解锁对应的独立模拟规程等级', 'rgb(34, 211, 166)'], 'the official highlight in the window\'s teal (not the 规程 lobby\'s red mint)');
      await page.keyboard.press('End');
      await page.waitForFunction(() => document.querySelector('.pdb-tab.is-on')?.dataset.id === 'protocol');
      await page.keyboard.press('Home');
      await page.waitForFunction(() => document.querySelector('.pdb-tab.is-on')?.dataset.id === 'basics');
      // 更新日志: 首页, then 协议开放
      await press(page, '[data-testid="pdb-log"]');
      await page.waitForSelector('[data-testid="pdb-home"]', { visible: true });
      assert.deepEqual(await page.$$eval('.pdb-tab--log', (els) => els.map((b) => b.innerText.replace(/\s+/g, ' ').trim())), ['首页', '协议开放 2026.11.8']);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg-db-log-home.png') });
      await press(page, '.pdb-tab--log[data-id="open"]');
      await page.waitForSelector('.pdb-log', { visible: true, timeout: 15000 });
      const log = await page.evaluate(() => {
        const sec = [...document.querySelectorAll('.pdb-sec')];
        const count = (el, q) => el.querySelectorAll(q).length;
        return {
          heads: sec.map((x) => x.querySelector('.pdb-sec__name').textContent),
          chips: sec.map((x) => [count(x, '.pdb-chip:not(.is-out)'), count(x, '.pdb-chip.is-out')]),
          cards: ['bond', 'band', 'boss', 'type'].map((k) => count(document, `.pdb-card--${k}`)),
          hp: [...document.querySelectorAll('.pdb-card--band .pdb-lines li:first-child')].filter((li) => /^初始生命值 \d+$/.test(li.textContent)).length,
        };
      });
      assert.deepEqual(log, { heads: ['盟约调整', '策略调整', '敌人调整'], chips: [[4, 1], [31, 10], [6, 0]], cards: [12, 47, 4, 2], hp: 12 });
      assert.deepEqual(await pdbFits(page), [true, true, true]);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg-db-log.png') });
      // 快速前往 → 敌人调整; ↑ back to the top
      await press(page, '[data-testid="pdb-jump"]');
      await page.waitForSelector('.pdb-jump__list', { visible: true });
      assert.equal(await page.$$eval('.pdb-jump__item', (els) => els.length), 9);
      await page.evaluate(() => [...document.querySelectorAll('.pdb-jump__item')].find((b) => b.textContent === '敌人调整').click());
      await page.waitForFunction(() => {
        const a = document.querySelector('.pdb-article'), sec = document.getElementById('pdb-open-enemies');
        return a.scrollTop > 0 && Math.abs(sec.getBoundingClientRect().top - a.getBoundingClientRect().top) < 40;
      }, { timeout: 10000 }); // (a smooth scroll: slower on a loaded machine)
      assert.equal(await page.$('.pdb-jump__list'), null, 'the list closes');
      // the smooth scroll at rest (the same scrollTop over a few frames) before ↑
      await page.waitForFunction(() => new Promise((done) => {
        const a = document.querySelector('.pdb-article'), y = a.scrollTop;
        let n = 0;
        const tick = () => (a.scrollTop !== y ? done(false) : ++n >= 6 ? done(true) : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }), { timeout: 10000 });
      await press(page, '.pdb-up');
      await page.waitForFunction(() => document.querySelector('.pdb-article').scrollTop < 2, { timeout: 10000 }); // (smooth: may land a fraction off 0)
      // Esc closes, the focus back on the plate; reopened on the remembered page
      await escape(page);
      await page.waitForSelector('.modal__box.pdb', { hidden: true });
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'db-plate');
      await press(page, '[data-testid="db-plate"]');
      await page.waitForSelector('[data-testid="pdb-home"]', { visible: true });
      assert.equal((await pdb(page)).view, 'log', '更新日志 again');
      await escape(page);
      assert.deepEqual(problems, []);
    } finally { await ctx.close(); }
  });

  test('phone 844×390 规程 (touch): the 协议数据库 plate in the right column → the window fits, × and the switch in view; 快速前往 clear of ×', async () => {
    const { ctx, page, problems } = await open({ w: 844, h: 390, touch: true, version: REG });
    try {
      await regReady(page);
      await page.waitForSelector('[data-testid="db-plate-short"]', { visible: true });
      assert.deepEqual((await regFit(page)).out, [], 'the hub with the plate fits');
      await press(page, '[data-testid="db-plate-short"]', true);
      await page.waitForSelector('.modal__box.pdb .pdb-wiki', { visible: true });
      assert.deepEqual(await pdbFits(page), [true, true, true]);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg-db-phone-wiki.png') });
      await press(page, '[data-testid="pdb-log"]', true);
      await press(page, '.pdb-tab--log[data-id="open"]', true);
      await page.waitForSelector('.pdb-log', { visible: true, timeout: 15000 });
      const clear = await page.evaluate(() => {
        const a = document.querySelector('.pdb-close').getBoundingClientRect(), b = document.querySelector('.pdb-jump__btn').getBoundingClientRect();
        return a.bottom <= b.top + 1 || b.right <= a.left + 1;
      });
      assert.equal(clear, true, '快速前往 below ×');
      assert.deepEqual(await pdbFits(page), [true, true, true]);
      await page.screenshot({ path: path.join(OUT, 'lobby-hub-reg-db-phone-log.png') });
      await press(page, '.pdb-close', true);
      await page.waitForSelector('.modal__box.pdb', { hidden: true });
      assert.deepEqual(problems, []);
    } finally { await ctx.close(); }
  });

  // 规程 3.1.2 (the running version): 调整 1.0.2 and 1.0.1 above 协议开放 in its log, on a desktop and in a window held upright
  const REG2 = 'act3autochess@V3_1_2';
  for (const [w, h] of [[1920, 1080], [390, 844]]) {
    test(`${w}×${h} 规程 3.1.2: 更新日志 lists 调整 1.0.2 (2026.12.23) and 调整 1.0.1 (2026.12.2) above 协议开放 — its cards, rows and table, 快速前往 to every section, the section names on one line`, async () => {
      const { ctx, page, problems } = await open({ w, h, version: REG2 });
      try {
        await page.waitForFunction((v) => globalThis.__SP__?.data.get('config')?.version?.id === v, { timeout: 30000 }, REG2);
        await settleReg(page);
        // the plate shown at this size (the left column's, or the right column's on a short screen)
        await page.evaluate(() => [...document.querySelectorAll('[data-testid="db-plate"], [data-testid="db-plate-short"]')].find((b) => b.offsetParent !== null).click());
        await page.waitForSelector('.modal__box.pdb', { visible: true });
        await press(page, '[data-testid="pdb-log"]');
        await page.waitForSelector('[data-testid="pdb-home"]', { visible: true });
        assert.deepEqual(await page.$$eval('.pdb-tab--log', (els) => els.map((b) => b.innerText.replace(/\s+/g, ' ').trim())),
          ['首页', '调整 1.0.2 2026.12.23', '调整 1.0.1 2026.12.2', '协议开放 2026.11.8'], 'the newest update on top');
        // 调整 1.0.2: the official notice's four lines
        await press(page, '.pdb-tab--log[data-id="adjust102"]');
        await page.waitForSelector('.pdb-log[data-entry="adjust102"]', { visible: true, timeout: 15000 });
        assert.deepEqual(await page.$$eval('.pdb-log[data-entry="adjust102"] .pdb-sec__name', (els) => els.map((x) => x.textContent)), ['模式参数调整']);
        assert.deepEqual(await pdbFits(page), [true, true, true]);
        await page.screenshot({ path: path.join(OUT, `lobby-hub-reg2-db-log102-${w}.png`) });
        await press(page, '.pdb-tab--log[data-id="adjust101"]');
        await page.waitForSelector('.pdb-log[data-entry="adjust101"]', { visible: true, timeout: 15000 });
        const log = await page.evaluate(() => {
          const count = (el, q) => el.querySelectorAll(q).length;
          const sec = [...document.querySelectorAll('.pdb-sec')];
          const a = document.querySelector('.pdb-article');
          return {
            heads: sec.map((x) => x.querySelector('.pdb-sec__name').textContent),
            // each on one line (a window held upright broke them after every character)
            oneLine: sec.every((x) => { const n = x.querySelector('.pdb-sec__name'); return n.getBoundingClientRect().height < 1.9 * parseFloat(getComputedStyle(n).fontSize); }),
            cards: ['bond', 'band'].map((k) => count(document, `.pdb-card--${k}`)),
            changes: count(document, '.pdb-chg'),
            rows: sec.map((x) => count(x, '.pdb-row')),
            table: count(document, '.pdb-tbl tbody tr'),
            ghost: document.querySelector('.pdb-tbl tr[data-id="chess_char_4_10_a"] .pdb-tbl__tier')?.textContent,
            wide: a.scrollWidth - a.clientWidth,
          };
        });
        assert.deepEqual({ ...log, wide: 0 }, { heads: ['盟约调整', '策略调整', '预设干员调整', '干员特质调整', '装备调整', '敌人出场调整', '模式参数调整'],
          oneLine: true, cards: [5, 4], changes: 9, rows: [0, 0, 5, 36, 1, 1, 0], table: 20, ghost: 'IV', wide: 0 });
        assert.ok(log.wide <= 24, `nothing wider than the article but 快速前往's overhang: ${log.wide}`);
        assert.deepEqual(await pdbFits(page), [true, true, true]);
        await page.screenshot({ path: path.join(OUT, `lobby-hub-reg2-db-log-${w}.png`) });
        // 快速前往 lists the seven sections and their ten marked lists; → 模式参数调整
        await press(page, '[data-testid="pdb-jump"]');
        await page.waitForSelector('.pdb-jump__list', { visible: true });
        assert.deepEqual(await page.$$eval('.pdb-jump__item', (els) => els.map((b) => b.textContent)), ['盟约调整', '策略调整', '调整', '变更',
          '预设干员调整', '新增', '轮替', '盟约调整', '干员特质调整', '变更', '增加', '调整', '装备调整', '调整', '敌人出场调整', '移除', '模式参数调整']);
        await page.evaluate(() => [...document.querySelectorAll('.pdb-jump__item')].find((b) => b.textContent === '模式参数调整').click());
        await page.waitForFunction(() => {
          const a = document.querySelector('.pdb-article'), sec = document.getElementById('pdb-adjust101-params');
          // (the last section: as near as the article scrolls)
          return a.scrollTop > 0 && (Math.abs(sec.getBoundingClientRect().top - a.getBoundingClientRect().top) < 40 || Math.ceil(a.scrollTop + a.clientHeight) >= a.scrollHeight - 1);
        }, { timeout: 10000 });
        assert.equal(await page.$('.pdb-jump__list'), null, 'the list closes');
        // 协议开放 below it reads this version's data
        await press(page, '.pdb-tab--log[data-id="open"]');
        await page.waitForSelector('.pdb-log[data-entry="open"]', { visible: true, timeout: 15000 });
        assert.deepEqual(await page.evaluate(() => ['bond', 'band', 'boss', 'type'].map((k) => document.querySelectorAll(`.pdb-card--${k}`).length)), [12, 47, 4, 2]);
        await escape(page);
        await page.waitForSelector('.modal__box.pdb', { hidden: true });
        assert.deepEqual(problems, []);
      } finally { await ctx.close(); }
    });
  }

  for (const [w, h] of [[844, 390], [667, 375]]) {
    test(`phone ${w}×${h} (touch): the hub and both dialogs fit, their buttons in view without scrolling`, async () => {
      const { ctx, page, problems } = await open({ w, h, touch: true });
      try {
        await sleep(300);
        assert.deepEqual((await fit(page)).out, [], 'the hub fits');
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.hub-side')).display), 'none', '作战提示 gives way');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-phone-${w}.png`) });
        // the left column's 成就统计 card gives way too: the plate keeps the statistics entry
        await press(page, '.hub-plate--ach', true);
        await page.waitForSelector('.modal__box.achv [data-testid="achievement-dialog"]', { visible: true });
        await settle(page);
        // the window fits the screen (its records scroll inside it), its close and 查看完整统计 in view
        assert.deepEqual(await page.evaluate(() => ['.modal__box.achv', '.achv__close', '.achv__more'].map((q) => {
          const r = document.querySelector(q).getBoundingClientRect();
          return r.width > 0 && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
        })), [true, true, true], 'the 成就统计 window fits');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-phone-${w}-achievements.png`) });
        await press(page, '.modal__box.achv .achv__close', true);
        await page.waitForSelector('.modal', { hidden: true });

        await press(page, '.mode-card[data-mode="solo"]', true);
        await page.waitForSelector('.modal__box.proto', { visible: true });
        await sleep(500);
        assert.deepEqual(await fit(page), { out: [], scrolls: false }, '选择模拟协议 fits');
        assert.ok(await diffCard(page, '终极模拟') >= 0);
        await page.tap('.diff-card[data-test-pick]');
        await page.waitForFunction(() => document.querySelector('.proto__body')?.dataset.difficulty === 'ABYSS');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-phone-${w}-protocol.png`) });
        await press(page, '.proto__back', true);
        await page.waitForSelector('.modal', { hidden: true });

        await press(page, '.mode-card[data-mode="coop"]', true);
        await page.waitForSelector('.modal__box.ally', { visible: true });
        await sleep(500);
        assert.deepEqual(await fit(page), { out: [], scrolls: false }, '选择同盟方式 fits');
        assert.equal(await page.evaluate(() => document.activeElement?.tagName === 'INPUT'), false, 'no keyboard pops up on a touch screen');
        // 创建同盟 keeps its difficulty line on a short screen (§35.18's leftover): under the name, whole inside the bar
        const diff = await createBar(page);
        assert.ok(barOk(diff), `${w}×${h}: 创建同盟 ${JSON.stringify(diff)}`);
        assert.match(diff.text, /^难度：.+（可在同盟内更改）$/);
        await page.screenshot({ path: path.join(OUT, `lobby-hub-phone-${w}-alliance.png`) });
        // 创建同盟: the room at once; the host's 选择模拟协议 over it fits too
        await press(page, '[data-testid="alliance-create"]', true);
        await page.waitForSelector('.room-screen', { timeout: 15000 });
        await press(page, '.rs-pill__diff', true);
        await page.waitForSelector('.modal__box.proto', { visible: true });
        await sleep(500);
        assert.deepEqual(await fit(page), { out: [], scrolls: false }, 'the room’s 选择模拟协议 fits');
        assert.ok(await page.$eval('.proto .proto-start', (b) => { const r = b.getBoundingClientRect(); return r.bottom <= innerHeight && r.width > 0; }), '确认 in view');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-phone-${w}-room-protocol.png`) });
        assert.deepEqual(problems, []);
      } finally { await ctx.close(); }
    });
  }

  // the long languages at a big 文字大小 (the 2026-10-22 review: in English at 大 the name wrapped under the icon, the bar
  // grew to three rows and 加入同盟 left a 360 px-tall screen; at 特大 the mode line broke too)
  for (const [lang, textSize] of [['en', 'lg'], ['en', 'xl'], ['ja', 'xl']]) {
    test(`phones 640×360 / 667×375, ${lang} at 文字大小 ${textSize}: 选择同盟方式 fits, 创建同盟 on two rows with its whole difficulty line`, async () => {
      for (const [w, h] of [[640, 360], [667, 375]]) {
        const { ctx, page, problems } = await open({ w, h, touch: true, lang, textSize });
        try {
          assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dataset.text]), [lang, textSize]);
          await press(page, '.mode-card[data-mode="coop"]', true);
          await page.waitForSelector('.modal__box.ally', { visible: true });
          assert.deepEqual(await fit(page), { out: [], scrolls: false }, `${w}×${h}: 选择同盟方式 fits`);
          const diff = await createBar(page);
          assert.ok(barOk(diff), `${w}×${h}: 创建同盟 ${JSON.stringify(diff)}`);
          // 加入同盟 whole on the screen, below the mode line, nothing over its middle
          const join = await page.$eval('.ally-card__bar--join', (el) => {
            const r = el.getBoundingClientRect(), mode = document.querySelector('.ally__mode').getBoundingClientRect();
            const card = document.querySelector('[data-testid="alliance-create"]').getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { onScreen: r.top >= 0 && r.bottom <= innerHeight, hit: el.contains(hit), cardBelowMode: card.top >= mode.bottom - 1 };
          });
          assert.deepEqual(join, { onScreen: true, hit: true, cardBelowMode: true }, `${w}×${h}: 加入同盟`);
          await page.screenshot({ path: path.join(OUT, `lobby-hub-phone-${w}-alliance-${lang}-${textSize}.png`) });
          // a column still taller than its space (more recent keys, the test-room box) scrolls from 创建同盟 down to 加入同盟
          // instead of spilling past both ends (stood in for by a taller hint line)
          await page.addStyleTag({ content: '.ally-recent { min-height: 260px; }' });
          assert.deepEqual(await page.$eval('.ally-side', (side) => {
            const s = side.getBoundingClientRect(), top = side.querySelector('[data-testid="alliance-create"]').getBoundingClientRect().top;
            side.scrollTop = side.scrollHeight;
            const join = side.querySelector('.ally-card__bar--join').getBoundingClientRect();
            return { scrolls: side.scrollHeight > side.clientHeight + 1, createAtTop: top >= s.top && top <= s.top + 8, joinReached: join.bottom <= s.bottom };
          }), { scrolls: true, createAtTop: true, joinReached: true }, `${w}×${h}: a tall column scrolls`);
          assert.deepEqual(problems, []);
        } finally { await ctx.close(); }
      }
    });
  }

  /** The key field's placeholder: its text width in the placeholder's own font against the input's inner width. */
  const keyField = (page) => page.$eval('.ally-key input', (input) => {
    const ph = getComputedStyle(input, '::placeholder');
    const c = document.createElement('canvas').getContext('2d');
    c.font = `${ph.fontWeight} ${ph.fontSize} ${ph.fontFamily}`;
    c.letterSpacing = ph.letterSpacing;
    const cs = getComputedStyle(input);
    const inner = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const spec = document.querySelector('.ally-key__spec').getBoundingClientRect(), r = input.getBoundingClientRect();
    return { text: input.placeholder, textW: Math.ceil(c.measureText(input.placeholder).width), inner: Math.floor(inner), px: parseFloat(ph.fontSize),
      beside: r.right <= spec.left + 1 };
  });

  // 选择同盟方式's key field on a short screen (§35.18's leftover: at 特大 the placeholder ran under 观战 in English and
  // Japanese): the short placeholder (the field's name), whole, ≥ 11 px, in every language and 文字大小; the long one back
  // where the screen is taller than 520 px
  test('盟约 (§37.406): the 协议数据库 tile under 成就统计 and the bottom-left 更换主题 in every 盟约 version; the window says 盟约 and shows 卫戍百科 alone, without 规程\'s rules; 经典界面 hides both', async () => {
    for (const version of ['act2autochess', 'act1autochess@V1_1']) {
      const { ctx, page, problems } = await open({ version, w: 1600, h: 1000 });
      try {
        await page.waitForSelector('[data-testid="db-tile"]', { visible: true, timeout: 30000 });
        assert.deepEqual(await page.evaluate(() => {
          const ach = document.querySelector('.hub-side .hub-ach'), tile = document.querySelector('.hub-side [data-testid="db-tile"]');
          return { next: ach?.nextElementSibling === tile, yellow: !!document.querySelector('[data-testid="db-plate"]'),
            theme: !!document.querySelector('[data-testid="theme-screen-open"]'),
            short: getComputedStyle(document.querySelector('[data-testid="db-plate-short"]')).display,
            shortLook: document.querySelector('[data-testid="db-plate-short"]')?.dataset.look };
        }), { next: true, yellow: false, theme: true, short: 'none', shortLook: 'covenant' }, `${version}: the hub's own tile, not 规程's plate`);
        await press(page, '[data-testid="db-tile"]');
        await page.waitForSelector('.modal__box.pdb .pdb-wiki', { visible: true });
        assert.deepEqual(await page.evaluate(() => ({ family: document.querySelector('.pdb__panel')?.dataset.family, switch: !!document.querySelector('.pdb-switch'),
          title: document.querySelector('.pdb-side__title')?.textContent.trim() })), { family: 'covenant', switch: false, title: '卫戍协议：盟约' });
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.querySelector('.pdb-tab.is-on')?.dataset.id === 'simulation');
        const sim = await page.$eval('.pdb-article', (a) => a.textContent);
        assert.doesNotMatch(sim, /规程等级|两组随机核心盟约/, '规程-only rules left out');
        assert.match(sim, /每局模拟开始时会随机抽取部分盟约/, '盟约\'s own draw');
        await page.screenshot({ path: path.join(OUT, `lobby-hub-cov-db-${version.replace(/[^a-z0-9]+/gi, '_')}.png`) });
        await escape(page);
        await page.waitForSelector('.modal__box.pdb', { hidden: true });
        assert.deepEqual(problems, []);
      } finally { await ctx.close(); }
    }
    const { ctx, page } = await open({ version: 'act2autochess', settings: { classicUi: true } });
    try {
      await page.waitForSelector('.hub-side .hub-ach', { visible: true, timeout: 30000 });
      assert.deepEqual(await page.evaluate(() => ({ tile: !!document.querySelector('[data-testid="db-tile"], [data-testid="db-plate-short"]'),
        theme: !!document.querySelector('[data-testid="theme-screen-open"]') })), { tile: false, theme: false }, '经典界面: the earlier lobby');
    } finally { await ctx.close(); }
  });

  test('phones: 选择同盟方式\'s key field placeholder fits beside 观战 in every language at every 文字大小', { timeout: 300000 }, async () => {
    const names = { zh: '同盟密钥', 'zh-TW': '同盟金鑰', en: 'Alliance Key', ja: '同盟コード', ko: '동맹 코드' };
    for (const lang of ['zh', 'zh-TW', 'en', 'ja', 'ko']) {
      for (const textSize of ['sm', 'md', 'lg', 'xl']) {
        const { ctx, page, problems } = await open({ w: 640, h: 360, touch: true, lang: lang === 'zh' ? null : lang, textSize });
        try {
          await press(page, '.mode-card[data-mode="coop"]', true);
          await page.waitForSelector('.modal__box.ally', { visible: true });
          await page.evaluate(() => document.fonts.ready);
          for (const [w, h] of [[640, 360], [667, 375], [740, 360], [844, 390]]) {
            await page.setViewport({ width: w, height: h, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
            await sleep(200);
            const k = await keyField(page);
            const what = `${lang} ${textSize} ${w}×${h}: ${JSON.stringify(k)}`;
            assert.equal(k.text, names[lang], what);
            assert.ok(k.textW <= k.inner && k.px >= 11 && k.beside, `the placeholder whole beside 观战 — ${what}`);
          }
          if (lang === 'en' && textSize === 'xl') {
            await page.setViewport({ width: 1280, height: 800, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }); // (a touch change reloads)
            // (taller than 520 px the whole sentence is back where it fits; at 特大 in English it does not, so the field's
            // name stays — decided by the field's width: the desktop test below)
            await page.waitForFunction(() => document.querySelector('.ally-key input')?.placeholder === 'Alliance Key', { timeout: 3000 });
            assert.equal(await page.$eval('.ally-key input', (el) => getComputedStyle(el).textOverflow), 'ellipsis');
            await page.setViewport({ width: 640, height: 360, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
            await page.waitForFunction(() => document.querySelector('.ally-key input')?.placeholder === 'Alliance Key', { timeout: 3000 });
            await page.screenshot({ path: path.join(OUT, 'lobby-hub-phone-640-alliance-key-en-xl.png') });
          }
          assert.deepEqual(problems, []);
        } finally { await ctx.close(); }
      }
    }
  });

  // 选择同盟方式's key field on a desktop (§35.18's leftover: above 520 px the whole sentence ended in an ellipsis at 特大
  // in English and Japanese, and in Chinese / Korean in a 1024 px window): the placeholder shown fits the field, and it is
  // the whole sentence wherever the whole sentence fits (TextField placeholderShort, by the field's width)
  test('desktop: 选择同盟方式\'s key field shows the whole sentence where it fits, else the field\'s name — never cut', { timeout: 300000 }, async () => {
    const packs = Object.fromEntries(['zh-TW', 'en', 'ja', 'ko'].map((l) => [l, JSON.parse(readFileSync(path.join(ROOT, `public/i18n/${l}.json`), 'utf8'))]));
    const tr = (lang, id) => (lang === 'zh' ? id : (packs[lang][id] ?? packs[lang].strings?.[id]));
    let short = 0, whole = 0;
    for (const lang of ['zh', 'zh-TW', 'en', 'ja', 'ko']) {
      const full = tr(lang, '输入同盟密钥 / 粘贴邀请链接'), name = tr(lang, '同盟密钥');
      for (const textSize of ['sm', 'xl']) {
        const { ctx, page, problems } = await open({ w: 1920, h: 1080, lang: lang === 'zh' ? null : lang, textSize });
        try {
          await press(page, '.mode-card[data-mode="coop"]');
          await page.waitForSelector('.modal__box.ally', { visible: true });
          for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 720], [1024, 600]]) {
            await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
            await sleep(150); await page.evaluate(() => document.fonts.ready); await sleep(150);
            const k = await keyField(page);
            const fullW = await page.$eval('.ally-key input', (input, text) => {
              const ph = getComputedStyle(input, '::placeholder');
              const c = document.createElement('canvas').getContext('2d');
              c.font = `${ph.fontWeight} ${ph.fontSize} ${ph.fontFamily}`;
              c.letterSpacing = ph.letterSpacing;
              return Math.ceil(c.measureText(text).width);
            }, full);
            const what = `${lang} ${textSize} ${w}×${h}: ${JSON.stringify(k)} (whole sentence ${fullW} px)`;
            assert.ok(k.textW <= k.inner && k.beside, `the placeholder whole beside 观战 — ${what}`);
            if (fullW <= k.inner - 2) assert.equal(k.text, full, `the whole sentence where it fits — ${what}`);
            else if (fullW > k.inner + 2) assert.equal(k.text, name, `the field's name where it does not — ${what}`);
            if (k.text === full) whole++; else short++;
          }
          assert.deepEqual(problems, []);
        } finally { await ctx.close(); }
      }
    }
    assert.ok(whole > 0 && short > 0, `both seen (whole ${whole}, short ${short})`);
  });

  /**
   * 选择模拟协议 on a phone: the four cards whole inside their list, which does not scroll, above the button; the button
   * and its label whole on the screen (each line of the label inside the button); the names whole but the chosen card's,
   * which the brief names in full; the description shown in the brief.
   */
  const protoFit = (page) => page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const list = document.querySelector('.proto-list'), l = box(list);
    const cards = [...list.querySelectorAll('.diff-card')];
    const start = document.querySelector('.modal__box.proto .proto-start'), s = box(start);
    const label = start.querySelector('.proto-start__label');
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = [...range.getClientRects()].filter((r) => r.width > 0);
    const whole = (el) => el.scrollWidth <= el.clientWidth + 1;
    const brief = document.querySelector('.proto-brief'), desc = brief.querySelector('p'), bname = brief.querySelector('.proto-brief__name');
    const stage = box(document.querySelector('.proto-stage'));
    return {
      cards: cards.length, listScrolls: list.scrollHeight > list.clientHeight + 1,
      cardsIn: cards.every((c) => { const r = box(c); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }),
      aboveButton: l.bottom <= s.top + 1,
      button: s.top >= 0 && s.bottom <= innerHeight && s.left >= 0 && s.right <= innerWidth,
      label: whole(label) && lines.length > 0 && lines.every((r) => r.left >= s.left - 1 && r.right <= s.right + 1 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1),
      lines: lines.length,
      names: cards.every((c) => c.classList.contains('is-on') || whole(c.querySelector('.pcard__name'))),
      chosenInBrief: whole(bname) && cards.some((c) => c.classList.contains('is-on') && bname.textContent.trim() === c.querySelector('.pcard__name').textContent.trim()),
      desc: getComputedStyle(desc).display !== 'none' && desc.textContent.trim().length > 0 && (() => { const r = box(desc); return r.left >= stage.left - 1 && r.right <= stage.right + 1 && r.bottom <= stage.bottom + 1; })(),
      cardDescHidden: cards.every((c) => getComputedStyle(c.querySelector('.pcard__desc')).display === 'none'),
    };
  });
  const protoOk = (d) => d.cards === 4 && !d.listScrolls && d.cardsIn && d.aboveButton && d.button && d.label && d.lines <= 2 && d.names && d.chosenInBrief && d.desc && d.cardDescHidden;

  test('phones: 选择模拟协议\'s four cards and 开始独立模拟 fit in every language at every 文字大小 (640×360 – 844×390)', { timeout: 420000 }, async () => {
    for (const lang of ['zh', 'zh-TW', 'en', 'ja', 'ko']) {
      for (const textSize of ['sm', 'md', 'lg', 'xl']) {
        const { ctx, page, problems } = await open({ w: 640, h: 360, touch: true, lang: lang === 'zh' ? null : lang, textSize });
        try {
          await press(page, '.mode-card[data-mode="solo"]', true);
          await page.waitForSelector('.modal__box.proto', { visible: true });
          await page.evaluate(() => document.fonts.ready);
          for (const [w, h] of [[640, 360], [667, 375], [740, 360], [844, 390]]) {
            await page.setViewport({ width: w, height: h, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
            await sleep(200);
            assert.deepEqual(await fit(page), { out: [], scrolls: false }, `${lang} ${textSize} ${w}×${h}: 选择模拟协议 fits`);
            const d = await protoFit(page);
            assert.ok(protoOk(d), `${lang} ${textSize} ${w}×${h}: ${JSON.stringify(d)}`);
            if (lang === 'en' && textSize === 'xl' && w === 667) await page.screenshot({ path: path.join(OUT, 'lobby-hub-phone-667-protocol-en-xl.png') });
          }
          // 终极模拟, the last card, chosen on the smallest screen: still whole above the button, the brief names it
          await page.setViewport({ width: 640, height: 360, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
          assert.ok(await diffCard(page, (await page.$$eval('.diff-card .pcard__name', (els) => els[3].textContent))) === 3);
          await page.tap('.diff-card[data-test-pick]');
          await page.waitForFunction(() => document.querySelector('.proto__body')?.dataset.difficulty === 'ABYSS');
          await sleep(300);
          const d = await protoFit(page);
          assert.ok(protoOk(d), `${lang} ${textSize} 640×360, 终极模拟: ${JSON.stringify(d)}`);
          assert.deepEqual(problems, []);
        } finally { await ctx.close(); }
      }
    }
  });

  /**
   * 选择模拟协议 on a desktop (taller than 520 px): the four cards whole inside their list, which does not scroll, above the
   * button; the button on the screen with its label whole inside it (at most two lines); the names whole and inside their
   * cards but the chosen card's beside its stamp once the cards are compact (the brief names it in full); the level
   * (`data-fit`) the first that fits — the one before it spills —, the brief's description always, and the chosen
   * difficulty's effects in the brief only at 'names'.
   */
  const protoDesk = (page) => page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const body = document.querySelector('.proto__body'), level = body.dataset.fit;
    const list = document.querySelector('.proto-list'), l = box(list);
    const cards = [...list.querySelectorAll('.diff-card')];
    const start = document.querySelector('.modal__box.proto .proto-start'), s = box(start);
    const label = start.querySelector('.proto-start__label'), lb = box(label);
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
    const brief = document.querySelector('.proto-brief'), bname = brief.querySelector('.proto-brief__name'), more = brief.querySelector('.proto-brief__more');
    const chosen = cards.find((c) => c.classList.contains('is-on'));
    const spills = () => list.scrollHeight > list.clientHeight + 1;
    const levels = ['full', 'brief', 'names'];
    const i = levels.indexOf(level);
    let firstFit = !spills();
    if (i > 0) { body.dataset.fit = levels[i - 1]; firstFit = firstFit && spills(); body.dataset.fit = level; }
    return {
      level, firstFit, cards: cards.length, listScrolls: spills(),
      cardsIn: cards.every((c) => { const r = box(c); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }),
      aboveButton: l.bottom <= s.top + 1,
      button: s.top >= 0 && s.bottom <= innerHeight && s.left >= 0 && s.right <= innerWidth,
      label: label.scrollWidth <= label.clientWidth + 1 && lb.left >= s.left - 1 && lb.right <= s.right + 1 && lb.top >= s.top - 1 && lb.bottom <= s.bottom + 1,
      lines,
      names: cards.every((c) => {
        const n = c.querySelector('.pcard__name');
        if (n.scrollWidth <= n.clientWidth + 1 && box(n).right <= box(c).right - 2) return true;
        return c === chosen && level !== 'full' && getComputedStyle(n).textOverflow === 'ellipsis';
      }),
      chosenInBrief: !!chosen && bname.textContent.trim() === chosen.querySelector('.pcard__name').textContent.trim() && bname.scrollWidth <= bname.clientWidth + 1,
      desc: brief.querySelector('p').textContent.trim().length > 0 && getComputedStyle(brief.querySelector('p')).display !== 'none',
      more: getComputedStyle(more).display !== 'none' ? more.querySelectorAll('.proto-brief__effects > span').length : 0,
      effects: chosen ? chosen.querySelectorAll('.pcard__effects > span').length : -1,
    };
  });
  const deskOk = (d) => ['full', 'brief', 'names'].includes(d.level) && d.firstFit && d.cards === 4 && !d.listScrolls && d.cardsIn && d.aboveButton
    && d.button && d.label && d.lines <= 2 && d.names && d.chosenInBrief && d.desc && d.more === (d.level === 'names' ? d.effects : 0) && d.effects > 0;

  test('desktop: 选择模拟协议\'s four cards and 开始独立模拟 fit at 小 and 特大 in Chinese and English (1280×720 – 1920×1080)', { timeout: 300000 }, async () => {
    for (const lang of ['zh', 'en']) {
      for (const textSize of ['sm', 'xl']) {
        const { ctx, page, problems } = await open({ w: 1920, h: 1080, lang: lang === 'zh' ? null : lang, textSize });
        try {
          await press(page, '.mode-card[data-mode="solo"]');
          await page.waitForSelector('.modal__box.proto', { visible: true });
          await page.evaluate(() => document.fonts.ready);
          // (a web font that arrives late — a new size or a new difficulty's text asks for more of them — re-fits the cards:
          // measured once the fonts are in)
          const fontsIn = async () => { await sleep(150); await page.evaluate(() => document.fonts.ready); await sleep(150); };
          for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 720]]) {
            await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
            await fontsIn();
            assert.deepEqual(await fit(page), { out: [], scrolls: false }, `${lang} ${textSize} ${w}×${h}: 选择模拟协议 fits`);
            const d = await protoDesk(page);
            assert.ok(deskOk(d), `${lang} ${textSize} ${w}×${h}: ${JSON.stringify(d)}`);
            if (lang === 'en' && w === 1440) await page.screenshot({ path: path.join(OUT, `lobby-hub-desktop-1440-protocol-en-${textSize}.png`) });
          }
          // 终极模拟, the last card, chosen at 1280×720: the level fits again, the brief names it
          assert.ok(await diffCard(page, (await page.$$eval('.diff-card .pcard__name', (els) => els[3].textContent))) === 3);
          await page.click('.diff-card[data-test-pick]');
          await page.waitForFunction(() => document.querySelector('.proto__body')?.dataset.difficulty === 'ABYSS');
          await fontsIn();
          const d = await protoDesk(page);
          assert.ok(deskOk(d), `${lang} ${textSize} 1280×720, 终极模拟: ${JSON.stringify(d)}`);
          assert.deepEqual(problems, []);
        } finally { await ctx.close(); }
      }
    }
  });

  // §35.18 review: in a window whose 1rem is under 54 px (960×540, 1100×530, 800×600) English 「Standard Simulation」 and
  // 「Ultimate Simulation」 ended in an ellipsis on cards that were not chosen once the cards went compact; the column now
  // has a 300 px floor. Every language and 文字大小, the first card, the second and the last chosen in turn.
  test('desktop: 选择模拟协议 in small windows (960×540, 1024×600, 1100×530, 800×600) keeps the unselected names whole in every language at every 文字大小', { timeout: 600000 }, async () => {
    const levels = {};
    for (const lang of ['zh', 'zh-TW', 'en', 'ja', 'ko']) {
      for (const textSize of ['sm', 'md', 'lg', 'xl']) {
        const { ctx, page, problems } = await open({ w: 960, h: 540, lang: lang === 'zh' ? null : lang, textSize });
        try {
          await press(page, '.mode-card[data-mode="solo"]');
          await page.waitForSelector('.modal__box.proto', { visible: true });
          await page.evaluate(() => document.fonts.ready);
          const fontsIn = async () => { await sleep(150); await page.evaluate(() => document.fonts.ready); await sleep(150); };
          for (const [w, h] of [[960, 540], [1024, 600], [1100, 530], [800, 600]]) {
            await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
            await fontsIn();
            for (const i of [1, 3, 0]) {
              await page.$$eval('.modal__box.proto .diff-card', (els, i) => { els.forEach((el) => el.removeAttribute('data-test-pick')); els[i].setAttribute('data-test-pick', '1'); }, i);
              await page.click('.diff-card[data-test-pick]');
              await page.waitForFunction((i) => document.querySelectorAll('.modal__box.proto .diff-card')[i]?.classList.contains('is-on'), {}, i);
              await fontsIn();
              assert.deepEqual(await fit(page), { out: [], scrolls: false }, `${lang} ${textSize} ${w}×${h} card ${i}: 选择模拟协议 fits`);
              const d = await protoDesk(page);
              levels[d.level] = (levels[d.level] || 0) + 1;
              assert.ok(deskOk(d), `${lang} ${textSize} ${w}×${h} card ${i}: ${JSON.stringify(d)}`);
            }
            if (lang === 'en' && w === 960 && textSize === 'md') await page.screenshot({ path: path.join(OUT, 'lobby-hub-desktop-960-protocol-en-md.png') });
          }
          assert.deepEqual(problems, []);
        } finally { await ctx.close(); }
      }
    }
    assert.ok(levels.brief > 0 && levels.names > 0, `the compact levels are reached: ${JSON.stringify(levels)}`);
  });

  /**
   * The room's big button (screens/room.js GoButton, the host's 开始模拟 / another doctor's 准备就绪): every line of its
   * label inside the button's padding box (a line's box: its glyph box's middle ± half the line height — the font's ascent
   * and descent reach past a 1.1 line on purpose), the label not wider than itself, the button on the screen, the page not
   * scrolling, at most two lines.
   */
  const goFit = (page) => page.evaluate(() => {
    const b = document.querySelector('.rs-go'), s = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const bx = parseFloat(cs.borderLeftWidth), by = parseFloat(cs.borderTopWidth);
    const label = b.querySelector('.proto-start__label'), lh = parseFloat(getComputedStyle(label).lineHeight);
    const rects = [...label.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).flatMap((n) => {
      const range = document.createRange();
      range.selectNodeContents(n);
      return [...range.getClientRects()].filter((r) => r.width > 0);
    });
    return {
      text: label.textContent.trim(), h: Math.round(s.height), px: parseFloat(getComputedStyle(label).fontSize),
      lines: new Set(rects.map((r) => Math.round(r.top))).size,
      inside: rects.length > 0 && rects.every((r) => {
        const mid = (r.top + r.bottom) / 2;
        return r.left >= s.left + bx - 1 && r.right <= s.right - bx + 1 && mid - lh / 2 >= s.top + by - 1 && mid + lh / 2 <= s.bottom - by + 1;
      }),
      whole: label.scrollWidth <= label.clientWidth + 1,
      onScreen: s.left >= 0 && s.top >= 0 && s.right <= innerWidth + 0.5 && s.bottom <= innerHeight + 0.5,
      pageScrolls: document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth + 1,
    };
  });
  const goOk = (d) => d.inside && d.whole && d.onScreen && !d.pageScrolls && d.lines >= 1 && d.lines <= 2;
  /** Waits out the room's entrance (rs-*: the bottom bar rises from below the screen) and the 转场. */
  const roomSettled = (page) => page.waitForFunction(() => !document.getAnimations()
    .some((a) => /^(rs|tr)-/.test(String(a.animationName)) && a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity));

  // §35.18 review: the room's button took 选择模拟协议's wrapping label by accident; in its fixed 46 px on a short screen
  // the label (.46 × --t, 40 px at 特大) wrapped to 2–4 lines and every line was cut. Now at least 46 px, taller for a second
  // line, the label 18–20 px. The host's 开始模拟 and a guest's 准备就绪, every language and 文字大小 (set in the page, as 设置
  // does), four phones.
  test('phones: the room\'s 开始模拟 / 准备就绪 label sits inside its button in every language at every 文字大小 (640×360 – 844×390)', { timeout: 420000 }, async () => {
    const phone = (w, h) => ({ width: w, height: h, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    for (const lang of ['zh', 'zh-TW', 'en', 'ja', 'ko']) {
      const host = await open({ w: 640, h: 360, touch: true, lang: lang === 'zh' ? null : lang });
      let guest = null;
      try {
        await press(host.page, '.mode-card[data-mode="coop"]', true);
        await host.page.waitForSelector('.modal__box.ally', { visible: true });
        await settle(host.page);
        await press(host.page, '[data-testid="alliance-create"]', true);
        await host.page.waitForSelector('.room-screen .rs-go', { visible: true, timeout: 15000 });
        await roomSettled(host.page);
        const code = await host.page.evaluate(() => globalThis.__SP__.store.get().room.code);
        guest = await open({ w: 640, h: 360, touch: true, lang: lang === 'zh' ? null : lang });
        assert.equal(await guest.page.evaluate(async (code) => {
          const { net } = await import('/js/net.js');
          return net.request('room.join', { code }).then(() => 'ok', (e) => e?.code || 'error');
        }, code), 'ok');
        await guest.page.waitForSelector('.room-screen .rs-go', { visible: true, timeout: 15000 });
        await roomSettled(guest.page);
        const labels = await Promise.all([host, guest].map((c) => c.page.$eval('.rs-go .proto-start__label', (el) => el.textContent.trim())));
        for (const textSize of ['sm', 'md', 'lg', 'xl']) {
          for (const c of [host, guest]) await c.page.evaluate(async (ts) => (await import('/js/ui/settings.js')).updateSettings({ textSize: ts }), textSize);
          for (const [w, h] of [[640, 360], [667, 375], [740, 360], [844, 390]]) {
            for (const c of [host, guest]) await c.page.setViewport(phone(w, h));
            await sleep(200);
            for (const [who, c] of [['host', host], ['guest', guest]]) {
              await c.page.evaluate(() => document.fonts.ready);
              const d = await goFit(c.page);
              assert.ok(goOk(d), `${lang} ${textSize} ${w}×${h} ${who}: ${JSON.stringify(d)}`);
              assert.ok(d.h >= 46, `${lang} ${textSize} ${w}×${h} ${who}: at least 46 px (${d.h})`);
            }
            if (['zh', 'en', 'ja'].includes(lang) && textSize === 'xl' && w === 667) await host.page.screenshot({ path: path.join(OUT, `lobby-hub-phone-667-room-go-${lang}-xl.png`) });
          }
        }
        assert.ok(labels[0].length > 0 && labels[1].length > 0, JSON.stringify(labels));
        assert.deepEqual(host.problems, []);
        assert.deepEqual(guest.problems, []);
      } finally { await host.ctx.close(); await guest?.ctx.close(); }
    }
  });

  // the same button on a desktop: like 选择模拟协议's it wraps onto a second line (the button grows) rather than being cut
  // (English 开始模拟 at 中 and above, Japanese and Korean at 特大 ran off the right), the room's 选择模拟协议 in a 960×540
  // window keeps the unselected names whole (English at 特大 cut them)
  test('desktop: the room\'s 开始模拟 label sits inside its button (800×600 – 1920×1080, English / Japanese / Korean at 小 / 特大); its 选择模拟协议 keeps the names whole at 960×540', { timeout: 300000 }, async () => {
    for (const lang of ['en', 'ja', 'ko']) {
      const { ctx, page, problems } = await open({ w: 1920, h: 1080, lang });
      try {
        await press(page, '.mode-card[data-mode="coop"]');
        await page.waitForSelector('.modal__box.ally', { visible: true });
        await settle(page);
        await press(page, '[data-testid="alliance-create"]');
        await page.waitForSelector('.room-screen .rs-go', { visible: true, timeout: 15000 });
        await roomSettled(page);
        for (const textSize of ['sm', 'xl']) {
          await page.evaluate(async (ts) => (await import('/js/ui/settings.js')).updateSettings({ textSize: ts }), textSize);
          for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 720], [1100, 530], [1024, 600], [960, 540], [800, 600]]) {
            await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
            await sleep(150); await page.evaluate(() => document.fonts.ready); await sleep(100);
            const d = await goFit(page);
            assert.ok(goOk(d), `${lang} ${textSize} ${w}×${h}: ${JSON.stringify(d)}`);
            if (lang === 'en' && textSize === 'xl' && w === 1440) await page.screenshot({ path: path.join(OUT, 'lobby-hub-desktop-1440-room-go-en-xl.png') });
          }
        }
        if (lang === 'en') {
          await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
          await press(page, '.rs-pill__diff');
          await page.waitForSelector('.modal__box.proto', { visible: true });
          await page.evaluate(() => document.fonts.ready);
          await page.$$eval('.modal__box.proto .diff-card', (els) => els[1].setAttribute('data-test-pick', '1'));
          await page.click('.diff-card[data-test-pick]');
          await page.waitForFunction(() => document.querySelectorAll('.modal__box.proto .diff-card')[1]?.classList.contains('is-on'));
          for (const textSize of ['lg', 'xl']) {
            await page.evaluate(async (ts) => (await import('/js/ui/settings.js')).updateSettings({ textSize: ts }), textSize);
            await sleep(150); await page.evaluate(() => document.fonts.ready); await sleep(150);
            assert.deepEqual(await fit(page), { out: [], scrolls: false }, `${textSize}: the room's 选择模拟协议 fits`);
            const d = await protoDesk(page);
            assert.ok(deskOk(d), `${textSize} the room's 选择模拟协议: ${JSON.stringify(d)}`);
          }
        }
        assert.deepEqual(problems, []);
      } finally { await ctx.close(); }
    }
  });
  // §35.18 review: the hub's cards cut English 「Solo Simulation」 / 「Team Simulation」 at 小 in every window (25–40 px past
  // the 2.3rem card; 95 px of 「Simulation」 in an 84 px card on a phone), its plates ended in an ellipsis at 大 / 特大 on a
  // phone and its title ran under the left column's tips at 大 / 特大 in a 1280×720 window
  // what text-fit.mjs cannot see, as the review of those fixes found it: the entries' decorative line and names running
  // under the card's people icon (not text), a plate's label dropping under its glyph instead of wrapping beside it, the
  // two cards not one height (their tops or bottoms apart)
  const hubShapes = () => {
    const R = (e) => e.getBoundingClientRect();
    const lines = (e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()]; };
    const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const out = [];
    // §35.23.11: the default server now shows the version switch beside the tools. Its full label must leave them
    // pressable, including at 界面大小 75 % (小 only) and at the larger text sizes.
    const chip = document.querySelector('[data-testid="version-switch"]');
    if (chip) {
      const r = R(chip), bar = R(chip.closest('.topbar'));
      if (r.left < bar.left - 1 || r.right > bar.right + 1 || r.top < bar.top - 1 || r.bottom > bar.bottom + 1) out.push('version switch outside the top bar');
      for (const tool of document.querySelectorAll('.topbar__left .btn, .topbar__left .ping')) {
        if (area(r, R(tool)) > 4) out.push('version switch over a top-bar control');
      }
      if (!chip.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) out.push('version switch centre is covered');
    } else out.push('default server missing the version switch');
    const cards = [...document.querySelectorAll('.lobby-hub .hub-entry')];
    for (const c of cards) {
      const icon = R(c.querySelector('.hub-entry__icon .icon'));
      for (const sel of ['.hub-entry__en', '.hub-entry__name']) {
        const a = lines(c.querySelector(sel)).reduce((m, q) => m + area(q, icon), 0);
        if (a > 4) out.push(`${sel} under the icon (${Math.round(a)} px²)`);
      }
    }
    if (cards.length === 2 && ['top', 'bottom'].some((k) => Math.abs(R(cards[0])[k] - R(cards[1])[k]) > 1)) {
      out.push(`the cards' tops / bottoms ${cards.map((c) => `${Math.round(R(c).top)}–${Math.round(R(c).bottom)}`).join(' / ')}`);
    }
    for (const p of document.querySelectorAll('.lobby-hub .hub-plate')) {
      const g = p.querySelector('.hub-plate__glyph, .lo-entry__icon, .btn__icon'), l = p.querySelector('.hub-plate__label, .btn__label');
      if (g && l && p.checkVisibility() && R(l).top >= R(g).bottom - 1) out.push(`a plate's label under its glyph: ${l.textContent.trim()}`);
    }
    return out;
  };
  // the same shapes with one card's name and one plate's label made longer in the page (a text node added, then removed):
  // the matrix's own texts no longer reach the two rules that keep both cards one height (`.hub-entries` stretching,
  // `.hub-entry` filling its column) nor the label's `flex: 1 1 0; min-width: min-content` once the cards and plates follow
  // --t (§35.18 review of the text-fit fixes: with those rules removed the plain matrix still passed)
  const forcedShapes = async (page) => {
    await page.evaluate(() => {
      const add = (el, s) => { if (!el) return; const n = document.createTextNode(s); n.__spTest = true; el.append(n); };
      add(document.querySelector('.lobby-hub .hub-entry__name'), ' Simulation Simulation');
      const plate = [...document.querySelectorAll('.lobby-hub .hub-plate')].find((p) => p.checkVisibility() && p.querySelector('.hub-plate__label'));
      const l = plate?.querySelector('.hub-plate__label');
      if (l) add(l, ` ${l.textContent.trim()} ${l.textContent.trim()}`);
    });
    await sleep(50);
    const out = await page.evaluate(hubShapes);
    await page.evaluate(() => {
      const w = document.createTreeWalker(document.querySelector('.lobby-hub'), NodeFilter.SHOW_TEXT);
      const added = [];
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.__spTest) added.push(n);
      for (const n of added) n.remove();
    });
    // (the icon is left to the plain check: on a phone the longer name is taller than the card can grow, which pushes the
    // bottom-aligned text up under it)
    return out.filter((p) => !/under the icon/.test(p)).map((p) => `a longer name and label: ${p}`);
  };
  // every tip in turn (§35.18 review of the text-fit fixes: TipsPanel starts at a random tip of 21 and turns every 5 s, so
  // each case checked one random tip — a tip-specific overflow, such as a Japanese line starting with ー where only two
  // tips wrap there, made the test flaky rather than red): the pager steps through them, each checked with its entry
  // animation finished; a step the 5 s turn lands in is checked again. A problem the case already shows is not repeated
  const tipProblems = async (page, known, h) => {
    const now = () => page.evaluate(() => {
      const p = document.querySelector('.lobby-hub .tips__text');
      if (!p?.checkVisibility()) return null;
      for (const a of p.getAnimations()) a.finish();
      const [i, n] = document.querySelector('.lobby-hub .tips__idx').textContent.split('/').map(Number);
      return { i, n };
    });
    const out = [];
    const seen = new Set();
    let total = 0;
    for (let k = 0; k < 80; k++) {
      const a = await now();
      if (!a) break;
      total = a.n;
      if (!(a.n > 0) || seen.size >= a.n) break;
      const probs = await page.evaluate(textProblems, '.lobby-screen');
      if ((await now())?.i === a.i && !seen.has(a.i)) {
        seen.add(a.i);
        for (const p of probs) if (!known.has(p)) { known.add(p); out.push(`tip ${a.i}: ${p}`); }
      }
      if (seen.size >= a.n) break;
      await page.$eval('.lobby-hub .tips__nav:last-child', (b) => b.click());
    }
    // a pager that stopped advancing, or clicks that kept racing the 5 s turn, must not pass with tips unchecked
    if (total && seen.size < total) out.push(`only ${seen.size}/${total} tips checked`);
    // nor a tips panel that is not shown, or an index that no longer reads n/21, in a window over 520 px tall (lobby.css
    // hides the panel only below that)
    if (h > 520 && !(total > 0)) out.push(`no tip checked (index ${total})`);
    return out;
  };
  test('phones and desktops: every label of the hub inside its box in every language at every 文字大小', { timeout: 1500000 }, async () => {
    const phones = [[640, 360], [667, 375], [740, 360], [844, 390]];
    const desks = [[1920, 1080], [1440, 900], [1280, 720], [1100, 530], [1024, 600], [960, 540], [800, 600]];
    const bad = [];
    for (const lang of ['zh', 'zh-TW', 'en', 'ja', 'ko']) {
      for (const [screens, touch] of [[phones, true], [desks, false]]) {
        const { ctx, page, problems } = await open({ w: screens[0][0], h: screens[0][1], touch, lang: lang === 'zh' ? null : lang });
        try {
          for (const [textSize, ui] of [['sm', 100], ['sm', 75], ['md', 100], ['lg', 100], ['xl', 100]]) {
            await page.evaluate(async (ts) => (await import('/js/ui/settings.js')).updateSettings({ textSize: ts }), textSize);
            await page.evaluate(async (ui) => (await import('/js/ui/screenFit.js')).updateFit({ ui }), ui);
            for (const [w, h] of screens) {
              await page.setViewport({ width: w, height: h, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
              await sleep(150); await settle(page); await page.evaluate(() => document.fonts.ready);
              const plain = await page.evaluate(textProblems, '.lobby-screen');
              const what = `${lang} ${textSize} UI ${ui}% ${w}×${h}`;
              for (const p of plain) bad.push(`${what}: ${p}`);
              for (const p of await tipProblems(page, new Set(plain), h)) bad.push(`${what}: ${p}`);
              for (const p of await page.evaluate(hubShapes)) bad.push(`${what}: ${p}`);
              for (const p of await forcedShapes(page)) bad.push(`${what}: ${p}`);
              if (lang === 'en' && textSize === 'xl' && (w === 667 || w === 800 || w === 1280)) await page.screenshot({ path: path.join(OUT, `lobby-hub-fit-${w}-en-xl.png`) });
            }
          }
          assert.deepEqual(problems, [], `${lang}`);
        } finally { await ctx.close(); }
      }
    }
    assert.deepEqual(bad.slice(0, 40), [], `${bad.length} problems`);
  });
});
