import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';
import { lobbyOptionsFrom } from '../server/http/config.js';
import { StubMatch } from '../server/match/StubMatch.js';
import { ERR } from '../shared/constants.js';
import { appendChat, truncateChat, validChatText } from '../shared/chat.js';
import { TestClient } from './helpers/wsClient.js';

test('room chat requires an explicit server opt-in', () => {
  const original = process.env.SP_ROOM_CHAT;
  try {
    delete process.env.SP_ROOM_CHAT;
    assert.equal(lobbyOptionsFrom({}).roomChat, undefined);
    process.env.SP_ROOM_CHAT = '0';
    assert.equal(lobbyOptionsFrom({}).roomChat, undefined);
    process.env.SP_ROOM_CHAT = '1';
    assert.equal(lobbyOptionsFrom({}).roomChat, true);
    assert.equal(lobbyOptionsFrom({ roomChat: false }).roomChat, undefined);
  } finally {
    if (original == null) delete process.env.SP_ROOM_CHAT;
    else process.env.SP_ROOM_CHAT = original;
  }
});

test('chat counts code points, rejects controls, and caps local history without mutating it', () => {
  const max = '🚗'.repeat(20);
  assert.ok(validChatText(max));
  assert.equal(truncateChat(max + '中'), max);
  for (const v of [null, {}, 3, '  ', max + '中', 'a\nb', 'a\u0000', 'a\u2028', 'a\ud800']) assert.equal(validChatText(v), false);
  // nothing a reader cannot see and nothing that reorders the line (§37.518): bidi overrides / embeddings / isolates,
  // zero-width space / non-joiner, LRM, BOM, soft hyphen; and no line made only of joiners or combining marks
  for (const v of ['a\u202eops', '\u202ashan', 'x\u2066y\u2069', 'a\u200eb', '\ufeffhi', '\u00ad', '\u200b'.repeat(4), 'a\u200bb', 'a\u200cb', '\u200d\u200d', '\u0301\u0301']) {
    assert.equal(validChatText(v), false, JSON.stringify(v));
  }
  // ZWJ emoji, a flag tag sequence and a combining accent stay legal
  for (const v of ['👩\u200d💻', '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}', 'cafe\u0301', '给山']) {
    assert.ok(validChatText(v), JSON.stringify(v));
  }
  const old = Array.from({ length: 100 }, (_, i) => i);
  assert.deepEqual(appendChat(old, 100), [...old.slice(1), 100]);
  assert.equal(old.length, 100);
});

async function setup(t, roomChat) {
  const srv = await startServer({ host: '127.0.0.1', port: 0, quiet: true, MatchClass: StubMatch, roomChat });
  const clients = [];
  t.after(async () => {
    await Promise.all(clients.map(c => c.close()));
    await srv.close();
  });
  return async name => {
    const c = await TestClient.connect(srv.url.replace('http', 'ws') + '/ws');
    clients.push(c);
    const welcome = await c.hello(name);
    assert.equal(welcome.roomChat, roomChat ? true : undefined);
    c.id = welcome.playerId;
    return c;
  };
}

const say = (c, text) => c.request({ t: 'room.chat', text });
const ok = async (c, msg) => assert.equal((await c.request(msg)).t, 'ok');

test('chat off: no welcome flag, and a direct frame cannot broadcast', async t => {
  const connect = await setup(t, false);
  const host = await connect('Host');
  await ok(host, { t: 'room.create', mode: 'coop' });
  assert.equal((await say(host, 'hi')).code, ERR.BAD_MSG);
  await host.expectNone('m.chat');
});

test('chat stays in the alliance from waiting room to match, with read-only spectators', async t => {
  const connect = await setup(t, true);
  const host = await connect('Host'), peer = await connect('Peer'), guest = await connect('View'), solo = await connect('Solo');
  assert.equal((await say(peer, 'hey')).code, ERR.NOT_IN_ROOM);
  await ok(solo, { t: 'room.create', mode: 'solo' });
  assert.equal((await say(solo, 'hi')).code, ERR.BAD_TARGET);
  await ok(host, { t: 'room.create', mode: 'coop' });
  const { code } = await host.waitFor('room.state');
  await ok(peer, { t: 'room.join', code });
  await ok(guest, { t: 'room.spectate', code });
  assert.equal((await say(guest, 'hi')).code, ERR.SPECTATOR);
  assert.equal((await say(host, 'a'.repeat(21))).code, ERR.BAD_MSG);
  assert.equal((await say(host, '  准备好了吗？ ')).t, 'ok');
  assert.equal((await say(host, 'again')).code, ERR.RATE);
  for (const client of [host, peer, guest]) {
    const msg = await client.waitFor('m.chat');
    assert.equal(msg.playerId, host.id);
    assert.equal(msg.name, 'Host');
    assert.equal(msg.text, '准备好了吗？');
  }
  await ok(peer, { t: 'room.ready', ready: true });
  await ok(host, { t: 'room.start' });
  await peer.waitFor('room.state', s => s.inMatch);
  assert.equal((await say(peer, '<b>收到</b>')).t, 'ok');
  assert.equal((await host.waitFor('m.chat')).text, '<b>收到</b>');
  await ok(peer, { t: 'room.leave' });
  assert.equal((await say(peer, 'late')).code, ERR.NOT_IN_ROOM);
  await solo.expectNone('m.chat');
});
