// A real spectator's flyout subscribes to every seat, including the unobserved boards.
// Uses a fixed PREP fixture; only the viewer opens/closes the flyout and changes watched fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer } from '../../server/index.js';
import { Match } from '../../server/match/Match.js';
import { give, legalTileFor } from '../match/harness.js';
import { TestClient } from '../helpers/wsClient.js';
import { sleep } from '../e2e/client.mjs';
import { seedReleaseRead } from '../helpers/releaseNotes.js';
import puppeteer from 'puppeteer-core';

const VERSION = 'act2autochess';
const OUT = process.env.SP_FLYOUT_SCREENSHOTS || fileURLToPath(new URL('../e2e/out/', import.meta.url));
class RosterMatch extends Match {
  constructor(o) { super({ ...o, timerScale: 0.05 }); }
  scheduleBotPrep() {} // Retain the seeded boards for the read-only test.
  enterPrep() {
    super.enterPrep();
    for (const ps of this.order) {
      const ids = this.gd.visibleChess.filter(id => this.pool.has(id) && this.gd.chess(id).tier === 1 && legalTileFor(this, ps, id));
      const id = ids[ps.seat % ids.length];
      assert.ok(id);
      give(this, ps, id, 'board', legalTileFor(this, ps, id));
    }
    this.markPublic();
  }
}

for (const [engine, executablePath] of [
  ['chrome', process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  ['firefox', process.env.FIREFOX_PATH || '/run/current-system/sw/bin/firefox'],
]) test(`${engine}: a spectator sees all four operator rows and live changes, regardless of the watched field`, {
  skip: process.env.SP_E2E !== '1' || !existsSync(executablePath), timeout: 180000,
}, async () => {
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true, workers: 0, roomWorkers: 0, matchWorkers: 0,
    MatchClass: RosterMatch, seedFn: () => 69 });
  let host, browser, page;
  const problems = [];
  try {
    mkdirSync(OUT, { recursive: true });
    host = await TestClient.connect(`ws://127.0.0.1:${srv.port}/ws`);
    const welcome = await host.hello('Host');
    const ok = async msg => {
      const res = await host.request(msg);
      assert.equal(res.t, 'ok', JSON.stringify(res));
    };
    await ok({ t: 'room.create', mode: 'coop', difficulty: 'HARD', version: VERSION });
    const room = await host.waitFor('room.state');
    if (room.content?.cs) await ok({ t: 'room.contentReady', cs: room.content.cs });
    for (let i = 0; i < 3; i++) { await ok({ t: 'room.addBot' }); await sleep(150); }
    browser = await puppeteer.launch({ browser: engine, executablePath, headless: true,
      args: engine === 'chrome' ? ['--no-sandbox', '--no-proxy-server', '--mute-audio'] : ['-remote-allow-system-access'],
      extraPrefsFirefox: { 'media.volume_scale': '0.0', 'dom.ipc.processCount': 2, 'fission.autostart': false, 'network.proxy.type': 0, 'webgl.disabled': true } });
    page = await browser.newPage();
    page.on('pageerror', e => problems.push(e.message));
    page.on('response', r => { if (r.status() >= 400) problems.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    await seedReleaseRead(page, { film: true });
    await page.evaluateOnNewDocument(version => {
      sessionStorage.setItem('sp.entered', '1');
      localStorage.setItem('sp.name', 'Watcher');
      localStorage.setItem('sp.pref.lobby.version', JSON.stringify(version));
    }, VERSION);
    await page.goto(srv.url, { waitUntil: 'domcontentloaded' });
    await page.setViewport({ width: 1600, height: 900 });
    await page.waitForSelector('.lobby-screen');
    await page.waitForFunction(() => globalThis.__SP__.store.get().connection.status === 'online');
    await sleep(1200); // The initial hello/content sync shares the heavy request budget.
    await page.evaluate(code => globalThis.__SP__.net.request('room.spectate', { code }), room.code);
    await page.waitForSelector('.room-screen .specbar__who.is-me');
    await ok({ t: 'room.start' });
    await host.waitFor('m.public', p => p.phase === 'INFO_CHECK');
    await ok({ t: 'g.infoReady' });
    const draft = await host.waitFor('m.public', p => p.phase === 'BAND_DRAFT' && p.draft?.turn === welcome.playerId, 15000);
    const match = srv.lobby.rooms.get(room.code).match;
    const bandId = match.gd.bandIds().find(id => !Object.values(draft.draft.picks).includes(id) && !match.bandTaken(id, welcome.playerId));
    await ok({ t: 'g.band', bandId });
    await page.waitForFunction(() => globalThis.__SP__.store.get().match.public?.phase === 'PREP' && !!globalThis.__SP__.store.get().match.field?.prep, { timeout: 30000 });
    await page.waitForSelector('.team__row .team__btn');
    await sleep(500);
    const ids = match.order.map(p => p.playerId);
    const ownSpectator = await page.evaluate(() => globalThis.__SP__.store.get().me.playerId);
    assert.ok(ids.every(id => match.players.get(id).board.size > 0));
    const click = id => page.locator(`.team__row[data-pid="${id}"] .team__btn`).click();
    const verify = async expected => {
      await page.waitForSelector('.team__fly-window');
      try { await page.waitForFunction(({ ids, expected }) => {
        const s = globalThis.__SP__.store.get();
        const rows = [...document.querySelectorAll('.team__fly-ops .team__fly-track')];
        return Object.keys(s.match.peek || {}).length === ids.length && ids.every(id => s.match.peek[id]?.length > 0)
          && rows.length === expected.length && rows.every((el, i) => el.children.length === expected[i]);
      }, { timeout: 15000 }, { ids, expected }); }
      catch (error) {
        console.log('roster check', JSON.stringify({ expected, subscription: match._peekSubs?.has(ownSpectator),
          client: await page.evaluate(() => {
            const s = globalThis.__SP__.store.get();
            return { phase: s.match.public?.phase, peek: s.match.peek, field: s.match.field?.fieldId,
              rows: [...document.querySelectorAll('.team__fly-ops .team__fly-track')].map(e => e.children.length) };
          }).catch(() => null) }));
        throw error;
      }
      assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().match.private), null);
      assert.equal(match._peekSubs.has(ownSpectator), true);
    };
    await click(ids[0]);
    await verify(match.order.map(ps => match._boardOps(ps).length));
    await page.screenshot({ path: `${OUT}/${engine}-all-boards.png` });

    // An unobserved seat gains a second operator while the viewer follows the first.
    const other = match.players.get(ids[2]);
    const id = match.gd.visibleChess.find(id => match.pool.has(id) && match.gd.chess(id).tier === 1 && legalTileFor(match, other, id));
    assert.ok(id);
    give(match, other, id, 'board', legalTileFor(match, other, id));
    match.flush();
    await verify(match.order.map(ps => match._boardOps(ps).length));

    await page.evaluate(id => globalThis.__SP__.net.request('g.watch', { fieldId: `n:${id}` }), ids[2]);
    await page.waitForFunction(id => globalThis.__SP__.store.get().match.field?.fieldId === `n:${id}`, {}, ids[2]);
    await verify(match.order.map(ps => match._boardOps(ps).length));
    await page.setViewport({ width: 844, height: 390 });
    await page.screenshot({ path: `${OUT}/${engine}-switched.png` });
    await page.mouse.click(830, 370);
    await page.waitForSelector('.team__fly-window', { hidden: true });
    // the close reaches the server as a message: wait for it rather than racing it
    for (let i = 0; i < 50 && match._peekSubs.has(ownSpectator); i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(match._peekSubs.has(ownSpectator), false);
    assert.deepEqual(problems, []);
  } catch (error) {
    await page?.screenshot({ path: `${OUT}/${engine}-failed.png` }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    await host?.terminate();
    await srv.close();
  }
});
