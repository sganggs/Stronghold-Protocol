// Browser check of the community report 「三合一等给的自选商店卡片会被抬高」 through the dev mock (opt-in: SP_E2E=1 and
// Chrome; no local art needed):
//   SP_E2E=1 node --test --test-concurrency=1 test/ui/shop-reward-row.e2e.test.js
//
// The DOM shop (盟约, and 规程 without a canvas-capable theme) drew a free pick-one offer beside a header column taller than
// its cards, and the cards hung from the column's top: raised above the shop cards' bottom edge (.14rem in 盟约; in 规程
// .51rem, and the whole cluster scaled up because the row was narrower). The same prep is drawn with and without a
// 3-card promotion reward: the reward cards keep the shop cards' bottom edge and size, the level card, the 冻结 / 刷新 tools
// and the row keep their place, the header stays inside the cards' height with every line in it, and a reward card is
// the element under its own centre. A 规程 and a 盟约 match, on a desktop and a touch phone.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);

const SIZES = [
  { name: '1920×1080', viewport: { width: 1920, height: 1080, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isLandscape: true } },
  { name: '844×390 touch', viewport: { width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true } },
];

describe('the free pick-one cards sit where the shop cards sit (DOM shop, headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run' }, () => {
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

  /** Boxes of the shop row's parts: the operator / reward cards, the level card, the tools, the funds card. */
  const rowBoxes = (page) => page.evaluate(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const cards = [...document.querySelectorAll('.shopbar__rwcards .scard, .shopbar__cards .scard:not(.scard--vacant)')];
    const tag = document.querySelector('.rwtag');
    const first = document.querySelector('.shopbar__rwcards .scard');
    let hit = null;
    if (first) {
      const r = first.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      hit = !!top && (top === first || first.contains(top));
    }
    return {
      cards: cards.map(box), level: box(document.querySelector('.shopbar .lvcard')), tools: box(document.querySelector('.shopbar__tools')),
      funds: box(document.querySelector('.shopbar .funds')), tag: box(tag), tagParts: tag ? [...tag.children].map((el) => ({ cls: el.className, ...box(el) })) : [],
      rewardHit: hit,
    };
  });

  for (const version of ['regulation', '']) {
    for (const size of SIZES) {
      test(`${version ? '规程' : '盟约'} ${size.name}: the reward cards keep the shop cards' bottom edge and size, nothing else moves`, { timeout: 120000 }, async () => {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        const problems = [];
        try {
          page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
          await page.setBypassServiceWorker(true);
          await page.emulate({ viewport: size.viewport, userAgent: await browser.userAgent() });
          await page.evaluateOnNewDocument((s) => { localStorage.setItem('sp.pref.settings', JSON.stringify(s)); }, { uiTheme: '', themeMotion: false });
          await page.goto(`${base}/dev/game-mock.html?shot=1&render=fallback&phase=PREP${version ? `&version=${version}` : ''}`, { waitUntil: 'networkidle0', timeout: 60000 });
          await page.waitForSelector('.shopbar__cards .scard', { timeout: 30000 });
          await new Promise((r) => setTimeout(r, 700));
          const shop = await rowBoxes(page);
          // a triple merge's reward: three operators of the next tier at price 0 (m.private shop.rewardOffer)
          await page.evaluate(() => globalThis.__MOCK__.mutate((s) => {
            const picks = [...s.pool].sort((a, b) => b.tier - a.tier).slice(0, 3);
            s.priv.shop.rewardOffer = { source: 'merge', tier: picks[0].tier, slots: picks.map((c) => ({ kind: 'chess', id: c.chessId, price: 0, sold: false })) };
          }));
          await page.waitForSelector('.shopbar__rwcards .scard', { timeout: 10000 });
          await new Promise((r) => setTimeout(r, 900));
          const reward = await rowBoxes(page);
          const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1.01, `${what}: ${a} against ${b}`);
          assert.equal(reward.cards.length, 3, 'three reward cards');
          const ref = shop.cards[0];
          for (const [i, c] of reward.cards.entries()) {
            near(c.b, ref.b, `reward card ${i} bottom edge`);
            near(c.h, ref.h, `reward card ${i} height`);
            near(c.w, ref.w, `reward card ${i} width`);
          }
          for (const k of ['l', 't', 'r', 'b']) {
            near(reward.level[k], shop.level[k], `level card ${k}`);
            near(reward.tools[k], shop.tools[k], `tools ${k}`);
            near(reward.funds[k], shop.funds[k], `funds card ${k}`);
          }
          assert.ok(reward.tag && reward.tag.t >= ref.t - 1.01 && reward.tag.b <= ref.b + 1.01, `the header inside the cards' height ${JSON.stringify(reward.tag)}`);
          for (const part of reward.tagParts) {
            assert.ok(part.t >= reward.tag.t - 0.5 && part.b <= reward.tag.b + 0.5 && part.l >= reward.tag.l - 0.5 && part.r <= reward.tag.r + 0.5,
              `${part.cls} inside the header ${JSON.stringify(reward.tag)}: ${JSON.stringify(part)}`);
          }
          assert.equal(reward.rewardHit, true, 'a reward card is the element under its centre');
          assert.deepEqual(problems, []);
        } finally {
          await context.close();
        }
      });
    }
  }
});
