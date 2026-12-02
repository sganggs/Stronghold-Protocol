// Browser check of the community report 「可露希尔主题的倒计时会挡住那些要拖动或者点击使用的策略」 through the dev mock
// (opt-in: SP_E2E=1 and Chrome; no local art needed):
//   SP_E2E=1 node --test --test-concurrency=1 test/ui/countdown-strategy.e2e.test.js
//
// An official pack's countdown is drawn from its prefabs.json (ui/prefab/hud.js): 可露希尔's is a TV 242×205 units tall
// (2.95rem at the official 1.44×) with the ready face over its lower part (`.readywrap--pf`, z-index 3), and the strategy
// column used to start at a fixed 2.4rem, so the face covered the band command (dragged or clicked) and the first icon.
// The pack here is synthetic: the request for the local art manifest is answered with one group, `themes/ac_s_closur`,
// whose prefabs.json is a flat-colour countdown and ready face of that geometry — no official file is read or written.
// Asserted, in a 规程 and a 盟约 match, on a desktop and a touch phone: every strategy control is the element under its own
// centre, none of them overlaps the countdown or the ready face, and the countdown's centre is not covered.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ENABLED = process.env.SP_E2E === '1' && existsSync(CHROME);

const GROUP = 'themes/ac_s_closur';
const DIR = `/assets/local/${GROUP}/`;
const R = (size, pos = [0, 0]) => ({ anchors: { min: [0.5, 0.5], max: [0.5, 0.5] }, pivot: [0.5, 0.5], sizeDelta: size, anchoredPosition: pos });
/** a TV of the official size and the ready face 100 units under its top edge (where 可露希尔's sits), flat colours only */
const PREFABS = {
  spPrefabs: 1,
  clips: {},
  prefabs: {
    panel_countdown: { name: 'panel_countdown', rect: R([0, 0]), children: [{ name: 'tv', id: 2, rect: R([242, 205]), image: { type: 'simple', color: '#3A6FD8' } }] },
    panel_prep_ready: {
      name: 'panel_prep_ready', rect: R([0, 0]),
      scripts: [{ anims: { _animationLocation: { clip: 'btn_ready_switch', on: 3 } } }],
      children: [{ name: 'btn_ready', id: 3, rect: R([169, 83], [0, -39]), image: { type: 'simple', color: '#E0245E' } }],
    },
  },
};
const MANIFEST = {
  version: 1, source: 'synthetic', count: 2,
  groups: { [GROUP]: { 'theme.json': { path: `${DIR}theme.json` }, 'prefabs.json': { path: `${DIR}prefabs.json` } } },
};
const THEME = { spTheme: 1, id: 'ac_s_closur', name: 'synthetic countdown' };

const SIZES = [
  { name: '1920×1080', viewport: { width: 1920, height: 1080, deviceScaleFactor: 1, isMobile: false, hasTouch: false, isLandscape: true } },
  { name: '844×390 touch', viewport: { width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true } },
];

describe('the countdown never covers the strategy controls (synthetic tall countdown, headless Chrome)', { skip: !ENABLED && 'set SP_E2E=1 (and have Chrome) to run' }, () => {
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

  for (const version of ['regulation', '']) {
    for (const size of SIZES) {
      test(`${version ? '规程' : '盟约'} ${size.name}: the band command and the effect icons are reachable, the countdown stays visible`, { timeout: 120000 }, async () => {
        const context = await browser.createBrowserContext();
        const page = await context.newPage();
        const problems = [];
        try {
          page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
          await page.setBypassServiceWorker(true);
          await page.emulate({ viewport: size.viewport, userAgent: await browser.userAgent() });
          await page.setRequestInterception(true);
          page.on('request', (req) => {
            const { pathname } = new URL(req.url());
            const json = pathname.endsWith('/local-assets.json') ? MANIFEST
              : pathname === `${DIR}prefabs.json` ? PREFABS
                : pathname === `${DIR}theme.json` ? THEME : null;
            if (json) req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(json) });
            else req.continue();
          });
          await page.evaluateOnNewDocument((s) => { localStorage.setItem('sp.pref.settings', JSON.stringify(s)); }, { uiTheme: 'ac_s_closur', themeMotion: false });
          await page.goto(`${base}/dev/game-mock.html?shot=1&render=fallback&phase=PREP${version ? `&version=${version}` : ''}`, { waitUntil: 'networkidle0', timeout: 60000 });
          await page.waitForSelector('.gtop__clock--pf .pf__n', { timeout: 30000 });
          await page.waitForSelector('.readywrap--pf .readybtn--pf', { timeout: 10000 });
          // a live strategy command on the band row, as the server sends one (a 规程 strategy's 「拖拽使用」)
          await page.evaluate(() => globalThis.__MOCK__.mutate((s) => {
            s.priv.command = { effectId: 'aceffect_band_21', bandId: 'band_bldsk', type: 'ACTIVE', targetType: 'COMMON_CHESS', usable: true, currentCost: 1, targets: [], reason: null };
          }));
          await page.waitForSelector('[data-testid="band-command"]', { timeout: 10000 });
          await new Promise((r) => setTimeout(r, 400));
          const m = await page.evaluate(() => {
            const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
            const name = (el) => (el ? `${el.tagName.toLowerCase()}.${String(el.className || '').trim().split(/\s+/).join('.')}` : 'nothing');
            const cd = document.querySelector('.gtop__clock--pf .pf--cd');
            const face = document.querySelector('.readywrap--pf');
            const c = box(cd);
            const top = document.elementFromPoint((c.l + c.r) / 2, (c.t + c.b) / 2);
            return {
              countdown: c, face: box(face),
              countdownCovered: !!top?.closest('.gm__effects'),
              controls: [...document.querySelectorAll('.gm__effects .band-command, .gm__effects .effect')].map((el) => {
                const r = box(el);
                const hit = document.elementFromPoint((r.l + r.r) / 2, (r.t + r.b) / 2);
                return { el: name(el), box: r, hit: name(hit), ok: !!hit && (hit === el || el.contains(hit)) };
              }),
            };
          });
          const apart = (a, b) => a.b <= b.t + 0.5 || b.b <= a.t + 0.5 || a.r <= b.l + 0.5 || b.r <= a.l + 0.5;
          assert.ok(m.controls.some((c) => c.el.includes('band-command')), 'the band command is drawn');
          for (const c of m.controls) {
            assert.ok(c.ok, `${c.el} is the element under its centre (got ${c.hit})`);
            assert.ok(apart(c.box, m.countdown), `${c.el} ${JSON.stringify(c.box)} clear of the countdown ${JSON.stringify(m.countdown)}`);
            assert.ok(apart(c.box, m.face), `${c.el} ${JSON.stringify(c.box)} clear of the ready face ${JSON.stringify(m.face)}`);
          }
          assert.equal(m.countdownCovered, false, 'the countdown\'s centre is not under the strategy column');
          assert.deepEqual(problems, []);
        } finally {
          await context.close();
        }
      });
    }
  }
});
