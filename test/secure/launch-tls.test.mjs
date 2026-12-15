// test/secure/launch-tls.test.mjs — the startup encryption choice of scripts/launch.mjs.
//
// The prompt itself is interactive; its mapping is pure and tested here. Three choices:
//   off → SP_TLS=off (a proxy/tunnel terminates TLS)
//   on  → SP_TLS=on  (native HTTPS/WSS, default)
//   wfp → SP_TLS=off + SP_SEAL=1 + loopback bind (only WFP + SPC; the edge exposes the game)

import assert from 'node:assert/strict';
import test from 'node:test';

import { TLS_CHOICES, applyTlsChoice, describeTlsChoice, isTlsChoice } from '../../scripts/tlsMode.mjs';

test('tls choice: off keeps the bind address and only turns TLS off', () => {
  const env = { PORT: '3000', HOST: '::', SP_SEAL: '1' };
  applyTlsChoice(env, 'off');
  assert.equal(env.SP_TLS, 'off');
  assert.equal(env.HOST, '::');
  assert.equal(env.SP_SEAL, '1');
});

test('tls choice: on is native HTTPS/WSS', () => {
  const env = { PORT: '3000', HOST: '::' };
  applyTlsChoice(env, 'on');
  assert.equal(env.SP_TLS, 'on');
});

test('tls choice: wfp+spc disables TLS, keeps SP-Seal and binds loopback', () => {
  const env = { PORT: '3000', HOST: '::' };
  applyTlsChoice(env, 'wfp');
  assert.equal(env.SP_TLS, 'off');
  assert.equal(env.SP_SEAL, '1');
  assert.equal(env.HOST, '127.0.0.1');
});

test('tls choice: wfp+spc keeps an explicit gateway host off the plain origin', () => {
  const env = { PORT: '3000', HOST: '192.168.0.10' };
  applyTlsChoice(env, 'wfp');
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.SP_TLS, 'off');
});

test('tls choice: unknown values are refused, not silently defaulted', () => {
  assert.throws(() => applyTlsChoice({}, 'maybe'), RangeError);
  assert.throws(() => applyTlsChoice({}, ''), RangeError);
});

test('tls choice: the prompt vocabulary is stable', () => {
  assert.deepEqual([...TLS_CHOICES], ['off', 'on', 'wfp']);
  assert.equal(isTlsChoice('off'), true);
  assert.equal(isTlsChoice('ON'), true);
  assert.equal(isTlsChoice('wfp'), true);
  assert.equal(isTlsChoice('auto'), false);
  for (const choice of TLS_CHOICES) assert.ok(describeTlsChoice(choice).length > 0);
});
