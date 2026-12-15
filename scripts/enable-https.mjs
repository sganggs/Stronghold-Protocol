#!/usr/bin/env node
// scripts/enable-https.mjs — one command to turn the game server into an HTTPS/WSS server.
//
//   npm run https            mint (or reuse) the local CA + leaf, print the trust command and the start line
//   npm run https -- --status   show what is on disk and what the server would do right now
//   npm run https -- --regenerate   re-mint the CA and leaf (every trusted browser must trust the new CA)
//
// It only writes .sp-shield/tls/ (keys are 0600, the CA certificate 0644). It never edits the environment, package.json
// or a config file: the server reads SP_TLS/SP_TLS_REDIRECT_PORT at start, and the printed line is what to run. The
// CA is stable across re-runs, so a machine that installed it once keeps working when its LAN address changes.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { ensureLocalCertificate, resolveTls, trustHint, CA_DOWNLOAD_PATH } from '../server/secure/tls.js';

const args = new Set(process.argv.slice(2));
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const dir = process.env.SP_TLS_DIR || path.join(root, '.sp-shield', 'tls');
const hosts = String(process.env.SP_TLS_HOSTS || '').split(/[,\s]+/).filter(Boolean);

function info(line = '') { console.log(line); }
function line(label, value) { console.log(`  ${label.padEnd(10)} ${value}`); }

if (args.has('--help') || args.has('-h')) {
  console.log('usage: npm run https [-- --status] [-- --regenerate]');
  process.exit(0);
}

if (args.has('--status')) {
  const tls = resolveTls({ tls: { enabled: 'auto', dir }, log: { info() {}, warn() {}, error() {} } });
  info(`SP-Shield TLS — ${dir}`);
  if (!tls.enabled) {
    info('  state      off (no certificate yet)');
    info('  next       npm run https');
    process.exit(0);
  }
  const cert = new crypto.X509Certificate(tls.info.cert);
  line('state', 'certificate present (default SP_TLS=on will use it)');
  line('subject', cert.subject.replace(/\n/g, ', '));
  line('SAN', cert.subjectAltName || '');
  line('expires', cert.validTo);
  line('CA', tls.info.caPath || '(configured chain)');
  line('fingerprint', cert.fingerprint256);
  info('  start      npm start（默认 https）');
  process.exit(0);
}

if (args.has('--regenerate')) {
  fs.rmSync(dir, { recursive: true, force: true });
  info(`removed ${dir}`);
}

const log = { info: (m) => console.log(`[https] ${m}`), warn: (m) => console.log(`[https] ! ${m}`), error: console.error, debug() {} };
const material = ensureLocalCertificate({ dir, hosts, log, force: args.has('--regenerate') });

const cert = new crypto.X509Certificate(material.cert);
const ca = new crypto.X509Certificate(material.ca);
info('');
info(`SP-Shield TLS ready — ${dir}`);
line('subject', cert.subject.replace(/\n/g, ', '));
line('SAN', cert.subjectAltName || '');
line('valid', `until ${cert.validTo}`);
line('CA', material.caPath);
line('CA SHA-256', ca.fingerprint256);
line('leaf SHA-256', cert.fingerprint256);
info('');
info('1. Trust the CA once on every client machine (admin may be required):');
info(`   ${trustHint(material.caPath)}`);
info(`   Browsers on this machine: open https://<this-host>:<port>${CA_DOWNLOAD_PATH} after step 2 and install the file.`);
info('');
info('2. Start the server. HTTPS is the default now (port 3000, wss:// on the same port):');
info('   npm start');
info('');
info('   Optional: plain HTTP on :3080 answers 308 to https (for old bookmarks / tunnels):');
info('   SP_TLS_REDIRECT_PORT=3080 npm start');
info('');
info('   Behind a reverse proxy that already terminates TLS: keep SP_TLS=off and let the proxy do it.');
info('');
if (args.has('--regenerate')) info('   A new CA was minted: every client must trust the new ca.pem before https:// works without a warning.');
