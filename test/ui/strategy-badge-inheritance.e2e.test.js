// A browser with three historical clears and no records in the current version retains the
// renamed strategy's badge in achievements, statistics and the real strategy draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { startServer } from '../../server/index.js';
import { seedReleaseRead } from '../helpers/releaseNotes.js';
import { buildRecord, STATS_VERSION } from '../../public/js/ui/stats.js';

const VERSION = 'act3autochess@V3_1_1';
const OUT = process.env.SP_BADGE_SCREENSHOTS || fileURLToPath(new URL('../e2e/out/', import.meta.url));
const records = [
  ['act1autochess', 'band_bldsk'], ['act2autochess', 'band_bldsk'], ['act3autochess@V3_1', 'band_takecare'],
].map(([version, bandId], i) => buildRecord({
  seed: 123 + i, victory: true, roundsPassed: 14, difficulty: 'HARD', modeId: 'mode_single_hard',
  players: [{ playerId: 'self', bandId, victory: true, alive: true, roundsPassed: 14, stats: {} }],
}, { myId: 'self', now: i + 1, version }));

for (const [engine, executablePath] of [
  ['chrome', process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  ['firefox', process.env.FIREFOX_PATH || '/run/current-system/sw/bin/firefox'],
]) test(`${engine}: the current season inherits the strategy mark and pass count from historical records`, {
  skip: process.env.SP_E2E !== '1' || !existsSync(executablePath), timeout: 180000,
}, async () => {
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true, workers: 0, roomWorkers: 0, matchWorkers: 0 });
  let browser, page;
  const problems = [];
  try {
    mkdirSync(OUT, { recursive: true });
    browser = await puppeteer.launch({ browser: engine, executablePath, headless: true,
      args: engine === 'chrome' ? ['--no-sandbox', '--no-proxy-server', '--mute-audio'] : ['-remote-allow-system-access'],
      extraPrefsFirefox: { 'media.volume_scale': '0.0', 'dom.ipc.processCount': 2, 'fission.autostart': false, 'network.proxy.type': 0, 'webgl.disabled': true } });
    page = await browser.newPage();
    page.on('pageerror', e => problems.push(e.message));
    page.on('response', r => { if (r.status() >= 400) problems.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    await seedReleaseRead(page);
    await page.evaluateOnNewDocument((version, stats) => {
      if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
      sessionStorage.setItem('sp.entered', '1');
      localStorage.setItem('sp.name', 'Badge check');
      localStorage.setItem('sp.pref.lobby.version', JSON.stringify(version));
      localStorage.setItem('sp.pref.stats', JSON.stringify(stats));
    }, VERSION, { v: STATS_VERSION, records });
    await page.goto(srv.url, { waitUntil: 'domcontentloaded' });
    await page.setViewport({ width: 1600, height: 900 });
    await page.waitForSelector('.lobby-screen');
    await page.waitForFunction(() => globalThis.__SP__?.store.get().connection.status === 'online');
    await page.locator('.lobby-screen .hub-ach, .lobby-screen .hub-plate--ach').click();
    await page.waitForSelector('.achv .st-strategy-badge');
    const badgeName = () => page.$$eval('.st-strategy-badge__name', els => els.map(e => e.textContent.trim()));
    const name = await page.evaluate(() => globalThis.__SP__.data.get('bands').band_takecare.name);
    assert.deepEqual(await badgeName(), [name]);
    assert.equal((await page.$$('.achv .st-top-strategy')).length, 1, 'only the other half contributes to this season');
    await page.$eval('.achv .st-strategy-badge', e => e.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: `${OUT}/${engine}-achievements.png` });
    await page.locator('.achv__more').click();
    await page.waitForSelector('.st-tab[data-tab="bands"]');
    await page.locator('.st-tab[data-tab="bands"]').click();
    await page.waitForSelector('.st .st-strategy-badge');
    assert.deepEqual(await badgeName(), [name]);
    assert.equal(await page.$('.st .st-top-strategy'), null, 'latest version has zero records');
    await page.screenshot({ path: `${OUT}/${engine}-statistics.png` });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.st', { hidden: true });
    const req = (t, fields = {}) => page.evaluate(({ t, fields }) => globalThis.__SP__.net.request(t, fields), { t, fields });
    await req('room.create', { mode: 'solo', difficulty: 'HARD', version: VERSION });
    await page.waitForFunction(() => globalThis.__SP__.store.get().room?.version === 'act3autochess@V3_1_1');
    await req('room.start');
    await page.waitForSelector('.brief');
    await req('g.infoReady');
    await page.waitForSelector('.draft');
    const card = '.dband[data-band="band_takecare"]';
    await page.waitForSelector(card + ' [data-testid="band-badge"]');
    await page.waitForSelector('[data-testid="turn-banner"]', { hidden: true });
    await page.$eval(card, e => e.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: `${OUT}/${engine}-draft-badge.png` });
    await page.locator(card).click();
    await page.waitForSelector('.draft-detail__medal');
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('.draft-detail__body')).opacity) === 1);
    assert.match(await page.$eval('.draft-detail__medal', e => e.textContent), /已通过模拟\s*3\s*次/);
    await page.screenshot({ path: `${OUT}/${engine}-draft-count.png` });
    assert.deepEqual(problems, []);
  } catch (error) {
    await page?.screenshot({ path: `${OUT}/${engine}-failed.png` }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await srv.close();
  }
});
