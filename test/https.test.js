import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import { test } from 'node:test';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { lanUrls } from '../server/http/boot.js';
import { hostUrl, probePort } from '../tools/doctor.mjs';
import { tlsConfigIssue } from '../server/http/config.js';

// Public, disposable test material only; never use this pair for a deployment.
const cert = 'test/fixtures/tls/cert.pem';
const key = 'test/fixtures/tls/key.pem';
const opts = { host: '127.0.0.1', port: 0, quiet: true };

async function withTls(certPath, keyPath, run) {
  const { SP_TLS_CERT, SP_TLS_KEY } = process.env;
  function set(name, value) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    set('SP_TLS_CERT', certPath);
    set('SP_TLS_KEY', keyPath);
    await run();
  } finally {
    set('SP_TLS_CERT', SP_TLS_CERT);
    set('SP_TLS_KEY', SP_TLS_KEY);
  }
}

test('without TLS configuration both the launcher and server use HTTP', () => withTls(undefined, undefined, async () => {
  const srv = await startServer(opts);
  try {
    assert.match(srv.url, /^http:\/\//);
    assert.equal(hostUrl(opts.host, srv.port), srv.url);
    assert.equal((await probePort(srv.port, opts.host)).state, 'ours');
  } finally {
    await srv.close();
  }
}));

test('partial TLS configuration blocks startup but not diagnostics', async () => {
  for (const [c, k] of [[cert, undefined], [undefined, key], [cert, '  ']]) {
    await withTls(c, k, async () => {
      assert.equal(hostUrl('::1', 3000), 'http://[::1]:3000');
      assert.doesNotThrow(() => lanUrls(3000));
      await assert.rejects(startServer(opts), /SP_TLS_CERT.*SP_TLS_KEY/);
      assert.equal((await probePort(0, opts.host)).state, 'invalid');
    });
  }
});

test('unreadable and malformed certificates do not reject the port probe or leak paths', async () => {
  for (const file of ['test/fixtures/tls/missing.pem', key]) {
    await withTls(file, key, async () => {
      await assert.rejects(startServer(opts), (e) => e.message.includes('SP_TLS_CERT') && !e.message.includes(file));
      assert.equal((await probePort(0, opts.host)).state, 'invalid');
    });
  }
});

test('inline PEM and multiline values are never echoed in diagnostics or startup errors', async () => {
  for (const [c, k] of [[cert, '-----BEGIN PRIVATE KEY-----secret-marker'], ['secret-marker\nfile', key]]) {
    await withTls(c, k, async () => {
      await assert.rejects(startServer(opts), (e) => /PEM/.test(e.message) && !e.stack.includes('secret-marker'));
      const result = await probePort(0, opts.host);
      assert.equal(result.state, 'invalid');
      assert.doesNotMatch(result.code, /secret-marker/);
    });
  }
});

test('trimmed PEM paths enable HTTPS health checks and WSS on one port', () => withTls(` ${cert} `, ` ${key} `, async () => {
  const srv = await startServer(opts);
  const trust = { ca: readFileSync(new URL('./fixtures/tls/cert.pem', import.meta.url)), servername: 'sp-test.invalid' };
  let ws;
  try {
    assert.match(srv.url, /^https:\/\//);
    assert.equal(hostUrl(opts.host, srv.port), srv.url);
    const [res] = await once(https.get(`${srv.url}/healthz`, trust), 'response');
    res.resume();
    assert.equal(res.statusCode, 200);
    assert.equal((await probePort(srv.port, opts.host)).state, 'ours');
    ws = new WebSocket(`wss://${opts.host}:${srv.port}/ws`, trust);
    await once(ws, 'open');
    assert.equal(ws.readyState, WebSocket.OPEN);
  } finally {
    ws?.terminate();
    await srv.close();
  }
}));

test('a path with a trailing newline is still a path (trimmed, as tlsPaths reads it); a newline inside a value is refused', async () => {
  await withTls(`${cert}\n`, ` ${key}\r\n`, async () => assert.equal(tlsConfigIssue(), null));
  await withTls(`${cert}\nmore`, key, async () => assert.match(tlsConfigIssue(), /PEM/));
});
