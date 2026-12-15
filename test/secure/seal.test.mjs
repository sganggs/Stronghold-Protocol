// test/secure/seal.test.mjs — SP-Seal: the shared channel, the server integration and the failure paths.
//
// The channel test wires two channels back-to-back (client ↔ server) with an in-memory transport, so the handshake,
// the key schedule, compression, ordering and tamper detection are exercised without a socket. The integration test
// then speaks to a real server over a real WebSocket and checks that a sealed `ping` gets a sealed `pong`.

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import WebSocket from 'ws';

import { createSealChannel, SEAL_MAGIC, SEAL_TYPE } from '../../shared/secure/spSeal.js';
import { startServer } from '../../server/index.js';
import { PROTOCOL_VERSION } from '../../shared/constants.js';

/** A pair of channels that deliver frames to each other asynchronously, like two sockets. */
async function channelPair() {
  const clientInbox = [];
  const serverInbox = [];
  const waiters = { client: [], server: [] };
  const wake = (side) => { const r = waiters[side].shift(); if (r) r(); };
  let client;
  let server;
  const clientToServer = (bytes) => queueMicrotask(() => server.accept(bytes));
  const serverToClient = (bytes) => queueMicrotask(() => client.accept(bytes));
  client = await createSealChannel({ role: 'client', send: clientToServer, onText: (text) => { clientInbox.push(text); wake('client'); } });
  server = await createSealChannel({ role: 'server', send: serverToClient, onText: (text) => { serverInbox.push(text); wake('server'); } });
  return {
    client,
    server,
    clientInbox,
    serverInbox,
    async nextClient() { if (!clientInbox.length) await new Promise((r) => waiters.client.push(r)); return clientInbox.shift(); },
    async nextServer() { if (!serverInbox.length) await new Promise((r) => waiters.server.push(r)); return serverInbox.shift(); },
  };
}

async function activePair() {
  const pair = await channelPair();
  pair.client.start();
  const deadline = Date.now() + 5000;
  while (!(pair.client.active && pair.server.active)) {
    if (Date.now() > deadline) throw new Error('handshake did not finish');
    await new Promise((r) => setTimeout(r, 5));
  }
  return pair;
}

test('seal: three-pass handshake activates both ends with matching keys', async () => {
  const pair = await activePair();
  assert.equal(pair.client.active, true);
  assert.equal(pair.server.active, true);
  assert.deepEqual([...pair.client.sendKey], [...pair.server.recvKey]);
  assert.deepEqual([...pair.client.recvKey], [...pair.server.sendKey]);
  assert.notDeepEqual([...pair.client.sendKey], [...pair.client.recvKey]);
  pair.client.close();
  pair.server.close();
});

test('seal: frames round-trip in order, small and large', async () => {
  const pair = await activePair();
  for (let i = 0; i < 20; i++) pair.client.sendText(JSON.stringify({ t: 'ping', c: i }));
  for (let i = 0; i < 20; i++) assert.equal((await pair.nextServer()), JSON.stringify({ t: 'ping', c: i }));

  const big = JSON.stringify({ t: 'm.public', blob: 'x'.repeat(40_000), n: 7 });
  pair.server.sendText(big);
  assert.equal(await pair.nextClient(), big);

  const compressed = JSON.stringify({ t: 'm.public', rows: Array.from({ length: 900 }, (_, i) => ({ id: i, hp: 1000, name: 'operator' })) });
  pair.server.sendText(compressed);
  assert.equal(await pair.nextClient(), compressed);
  assert.ok(pair.server.stats.bytesOut < compressed.length, 'the compressed frame must be smaller than its JSON');
  pair.client.close();
  pair.server.close();
});

test('seal: queued frames are flushed once the handshake completes', async () => {
  const pair = await channelPair();
  pair.client.start();
  pair.client.sendText('{"t":"hello"}');
  pair.client.sendText('{"t":"ping","c":1}');
  assert.equal(pair.client.queued, 2);
  const deadline = Date.now() + 5000;
  while (!pair.server.active && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  assert.equal(await pair.nextServer(), '{"t":"hello"}');
  assert.equal(await pair.nextServer(), '{"t":"ping","c":1}');
  assert.equal(pair.client.queued, 0);
  pair.client.close();
  pair.server.close();
});

test('seal: a tampered ciphertext fails closed and never reaches onText', async () => {
  const pair = await activePair();
  const delivered = [];
  pair.server.onText = (text) => delivered.push(text);
  // Re-encode through the client, flip one ciphertext byte, feed the server directly.
  const frames = [];
  const original = pair.client.send;
  pair.client.send = (bytes) => frames.push(bytes);
  pair.client.sendText('{"t":"secret"}');
  await new Promise((r) => setTimeout(r, 50));
  pair.client.send = original;
  assert.equal(frames.length, 1);
  const frame = Uint8Array.from(frames[0]);
  frame[frame.length - 20] ^= 0xff;
  pair.server.accept(frame);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(delivered, []);
  assert.equal(pair.server.failed, true);
  pair.client.close();
  pair.server.close();
});

test('seal: an out-of-order frame is refused', async () => {
  const pair = await activePair();
  const delivered = [];
  pair.server.onText = (text) => delivered.push(text);
  const frames = [];
  const original = pair.client.send;
  pair.client.send = (bytes) => frames.push(bytes);
  pair.client.sendText('a');
  pair.client.sendText('b');
  await new Promise((r) => setTimeout(r, 50));
  pair.client.send = original;
  pair.server.accept(frames[1]);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(delivered, []);
  assert.equal(pair.server.failed, true);
  pair.client.close();
  pair.server.close();
});

test('seal: after a failed handshake the queue is flushed as plaintext (no stuck client)', async () => {
  const plain = [];
  const channel = await createSealChannel({
    role: 'client',
    send() {},
    sendPlain: (text) => plain.push(text),
    onText() {},
  });
  channel.sendText('before');
  channel.fail(new Error('no wasm'));
  channel.sendText('after');
  assert.deepEqual(plain, ['before', 'after']);
  channel.close();
});

/** A server on an ephemeral port, seal on (or off), plain HTTP: the seal layer must not need TLS. */
async function sealServer(opts = {}) {
  return startServer({
    port: 0, host: '127.0.0.1', quiet: true, tls: { enabled: false },
    assetIndex: false, studio: false, versions: { enabled: [] }, seal: true, ...opts,
  });
}

test('seal: the server advertises it in welcome and answers a sealed ping', async (t) => {
  const srv = await sealServer();
  t.after(() => srv.close());
  // The channel is loaded BEFORE the socket: loading the WASM module takes a few ms, and the socket must not open
  // (and miss its `open` listener) while that await is in flight.
  const inbox = [];
  let wake = null;
  let ws;
  const channel = await createSealChannel({
    role: 'client',
    send: (bytes) => ws.send(bytes),
    onText: (text) => { inbox.push(text); wake?.(); },
    log: { warn() {}, debug() {}, info() {}, error() {} },
  });
  ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
  t.after(() => ws.close());
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'seal-test', version: PROTOCOL_VERSION })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) { channel.accept(data); return; }
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
      if (msg.t === 'error') { clearTimeout(timer); reject(new Error(`${msg.code}: ${msg.detail || msg.msg}`)); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.seal?.v, 1);

  channel.start();
  const deadline = Date.now() + 5000;
  while (!channel.active && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  assert.equal(channel.active, true);

  channel.sendText(JSON.stringify({ t: 'ping', c: 42, rid: 7 }));
  while (!inbox.length && Date.now() < deadline) await new Promise((r) => { wake = r; setTimeout(r, 50); });
  const pong = JSON.parse(inbox.shift());
  assert.equal(pong.t, 'pong');
  assert.equal(pong.c, 42);

  const health = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: '/healthz' }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve(JSON.parse(body)));
    }).on('error', reject);
  });
  assert.equal(health.secure.seal.enabled, true);
  assert.ok(health.secure.seal.framesIn >= 1);
  assert.ok(health.secure.seal.active >= 1);
  channel.close();
});

test('seal: a client that never handshakes keeps the plain protocol (compatibility)', async (t) => {
  const srv = await sealServer();
  t.after(() => srv.close());
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
  t.after(() => ws.close());
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'plain-test', version: PROTOCOL_VERSION })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.seal?.v, 1, 'the capability is advertised even to a client that ignores it');
  ws.send(JSON.stringify({ t: 'ping', c: 1 }));
  const pong = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('pong timeout')), 5000);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'pong') { clearTimeout(timer); resolve(msg); }
    });
  });
  assert.equal(pong.c, 1);
});

test('seal: SP_SEAL=0 / startServer({ seal: false }) turns it off', async (t) => {
  const srv = await sealServer({ seal: false });
  t.after(() => srv.close());
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
  t.after(() => ws.close());
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'off-test', version: PROTOCOL_VERSION })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.seal, undefined);
  const { sealStats } = await import('../../server/secure/seal.js');
  assert.equal(sealStats().enabled, false);
});

test('seal: a sealed socket that fails after activation is closed, never downgraded to plaintext', { timeout: 30_000 }, async (t) => {
  const srv = await sealServer();
  t.after(() => srv.close());
  const frames = [];
  let channel;
  let ws;
  channel = await createSealChannel({
    role: 'client',
    send: (bytes) => { frames.push(Uint8Array.from(bytes)); ws.send(bytes); },
    onText: () => {},
    log: { warn() {}, debug() {}, info() {}, error() {} },
  });
  ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
  t.after(() => { try { ws.close(); } catch { /* ignore */ } });
  const welcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', rid: 1, name: 'sealfail', version: PROTOCOL_VERSION })));
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        // The handshake replies are consumed by the channel; the server's close is what this test waits for.
        channel.accept(data);
        return;
      }
      const msg = JSON.parse(data.toString('utf8'));
      if (msg.t === 'welcome') { clearTimeout(timer); resolve(msg); }
    });
    ws.on('error', reject);
  });
  assert.equal(welcome.seal?.v, 1);
  channel.start();
  const deadline = Date.now() + 5000;
  while (!channel.active && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  assert.equal(channel.active, true);

  channel.sendText(JSON.stringify({ t: 'ping', c: 1 }));
  while (!frames.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  assert.ok(frames.length >= 1);
  const corrupt = Uint8Array.from(frames[frames.length - 1]);
  corrupt[corrupt.length - 5] ^= 0xff;
  const closed = new Promise((resolve) => ws.on('close', (code) => resolve(code)));
  ws.send(corrupt);
  assert.equal(await closed, 1002, 'the server must close the socket instead of accepting plaintext');
});

test('seal: the frame header is what identifies a sealed message', async () => {
  const pair = await activePair();
  const frames = [];
  const original = pair.client.send;
  pair.client.send = (bytes) => frames.push(bytes);
  pair.client.sendText('{}');
  await new Promise((r) => setTimeout(r, 50));
  pair.client.send = original;
  assert.equal(frames[0][0], SEAL_MAGIC);
  assert.equal(frames[0][1], SEAL_TYPE.DATA);
  assert.notEqual(SEAL_MAGIC, '{'.charCodeAt(0));
  pair.client.close();
  pair.server.close();
});
