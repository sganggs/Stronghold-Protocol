// SP_E2E=1 node --test test/ui/room-chat.e2e.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHROME, Client, hasChrome } from '../e2e/client.mjs';
import { TestClient } from '../helpers/wsClient.js';
import { startServer } from '../../server/index.js';

test('opt-in room chat: real messages, drag, pin, preparation and leaving', {
  skip: !(process.env.SP_E2E === '1' && hasChrome()) && 'set SP_E2E=1 and CHROME_PATH',
  timeout: 120000,
}, async () => {
  const puppeteer = (await import('puppeteer-core')).default;
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true, roomChat: true });
  const c = new Client(puppeteer, srv.url, 'host', { prefix: 'room-chat' });
  let peer;
  try {
    await c.open();
    await c.enter('阿米娅');
    const room = await c.createCoop();
    const page = c.page;
    const request = (t, fields) => page.evaluate((t, fields) => globalThis.__SP__.net.request(t, fields), t, fields);
    peer = await TestClient.connect(srv.url.replace('http', 'ws') + '/ws');
    await peer.hello('博士');
    assert.equal((await peer.request({ t: 'room.join', code: room.code })).t, 'ok');
    assert.equal((await peer.request({ t: 'room.chat', text: '一起试试这张地图？' })).t, 'ok');
    await page.waitForSelector('.is-communication.is-unread', { visible: true });
    await page.click('.is-communication');
    await page.waitForSelector('.echat__input', { visible: true });
    await page.focus('.echat__input');
    await page.keyboard.type('好，准备好了');
    await page.keyboard.press('Enter');
    assert.equal((await peer.waitFor('m.chat', m => m.name === '阿米娅')).text, '好，准备好了');
    await page.waitForSelector('.echat__entry.is-self');
    assert.equal(await page.$$eval('.echat__entry', es => es.length), 2);
    const pos = () => page.$eval('.echat-window', e => e.getBoundingClientRect().top);
    const top = await pos();
    const grip = await page.$eval('.echat__drag', e => {
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + 60, grip.y + 100, { steps: 6 });
    await page.mouse.up();
    const moved = await pos();
    assert.ok(moved > top + 60);
    await page.click('.echat__pin');
    await page.waitForSelector('.echat__pin.is-on');
    await page.mouse.click(2, 2);
    assert.ok(await page.$('.echat-window'));
    await c.shot('waiting');
    await page.click('.echat__close');
    await page.click('.is-communication');
    await page.waitForSelector('.echat-window', { visible: true });
    assert.ok(Math.abs((await pos()) - moved) < 2);
    await page.mouse.click(2, 2);
    await page.waitForSelector('.echat-window', { hidden: true });
    await peer.request({ t: 'room.ready', ready: true });
    await request('room.start');
    await page.waitForSelector('.stephead .is-communication', { visible: true });
    await page.click('.stephead .is-communication');
    await page.waitForSelector('.echat__entry.is-self', { visible: true });
    await c.shot('preparation');
    await page.click('.echat__close');
    await page.click('.stephead__exit button');
    await page.waitForSelector('.modal', { visible: true });
    await c.click('.modal button', '放弃模拟');
    await page.waitForFunction(() => !globalThis.__SP__.store.get().room);
    assert.equal(await page.evaluate(() => globalThis.__SP__.store.get().chatHistory.length), 0);
    assert.equal(await page.$('.echat-layer'), null);
    assert.deepEqual(c.problems.filter(x => x.startsWith('pageerror:')), []);
  } finally {
    await peer?.close();
    await c.close();
    await srv.close();
  }
});

test('battle chat keeps drafts across emotes and spectators can only read', {
  skip: !(process.env.SP_E2E === '1' && hasChrome()) && 'set SP_E2E=1 and CHROME_PATH',
  timeout: 60000,
}, async () => {
  const puppeteer = (await import('puppeteer-core')).default;
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true });
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--mute-audio'] });
    const page = await browser.newPage();
    const click = async selector => {
      await page.waitForSelector(selector, { visible: true });
      await page.click(selector);
    };
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto(srv.url + '/dev/game-mock.html?render=fallback&shot=1&phase=PREP', { waitUntil: 'domcontentloaded' });
    await click('.gm__corner .ewheel__btn');
    await page.waitForSelector('.ewheel__item');
    assert.equal(await page.$('.echat-layer'), null);
    await click('.gm__corner .ewheel__btn');
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const entry = { seq: 1, playerId: 'p3', name: '博士', text: '<b>收到</b>', at: Date.now(), sentAt: Date.now() };
      store.set({ roomChat: true, chatHistory: [entry], emotes: [entry], chatUnread: true });
    });
    await page.waitForSelector('.team__bubble.ebubble--chat');
    await click('.is-communication.is-unread');
    await page.waitForSelector('.echat__input', { visible: true });
    assert.equal(await page.$eval('.echat__text', e => e.textContent), '<b>收到</b>');
    await page.type('.echat__input', 'rswc');
    await click('.echat__tab[aria-label="表情"]');
    await click('.ewheel__dot:nth-child(2)');
    await page.waitForSelector('.ewheel__dot:nth-child(2).is-on');
    await click('.echat__tab[aria-label="聊天历史"]');
    assert.equal(await page.$eval('.echat__input', e => e.value), 'rswc');
    await page.focus('.echat__input');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.echat-layer', { hidden: true });
    await page.evaluate(async () => {
      const { store } = await import('/js/store.js');
      const { room, me } = store.get();
      store.set({ room: { ...room, spectators: [me] } });
    });
    await page.setViewport({ width: 844, height: 390 });
    await click('.is-communication');
    await page.waitForSelector('.echat__text', { visible: true });
    assert.equal(await page.$('.echat__input, .echat__tab[aria-label="表情"]'), null);
  } finally {
    await browser?.close();
    await srv.close();
  }
});
