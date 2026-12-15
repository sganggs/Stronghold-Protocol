#!/usr/bin/env node
// scripts/wfp-tunnel.mjs — pure Node.js cross-platform WFP v0.7.0 CLI (keygen / serve / client / probe).
// Zero native compilation or DLLs required; wire-compatible with native/sp-shield.

import process from 'node:process';
import {
  WFP_ABI_VERSION,
  WFP_VERSION_STR,
  keygenToDir,
  loadClientDerivFile,
  loadServerKeyFile,
  probeWfp,
  startWfpClient,
  startWfpServer,
} from '../server/secure/wfp.js';

function parseArgs(argv) {
  const opts = {};
  const flags = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') { flags.add('help'); continue; }
    if (a === '-V' || a === '--version') { flags.add('version'); continue; }
    if (a === '--circuit-only') { flags.add('circuit-only'); continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        opts[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        if (i + 1 >= argv.length) throw new Error(`${a} missing value`);
        opts[key] = argv[++i];
      }
    } else {
      throw new Error(`unexpected argument: ${a}`);
    }
  }
  return { opts, flags };
}

function printUsage() {
  console.log(`sp-shield-node —— Stronghold Protocol WFP Tunnel (Pure Node.js, ABI 0x${WFP_ABI_VERSION.toString(16).padStart(8, '0')})

Usage:
  node scripts/wfp-tunnel.mjs <subcommand> [options]

Subcommands:
  keygen   Generate wfp-server.key and wfp-client.deriv
  serve    Start WFP server and bridge streams to requested target
  client   Listen on local TCP and forward each connection over a WFP stream
  probe    Health check: handshake, open stream, print metrics`);
}

async function main() {
  const raw = process.argv.slice(2);
  if (raw.length === 0 || raw[0] === '-h' || raw[0] === '--help' || raw[0] === 'help') {
    printUsage();
    return 0;
  }
  if (raw[0] === '-V' || raw[0] === '--version' || raw[0] === 'version') {
    console.log('sp-shield 0.1.0-node');
    console.log(`wfp lib ${WFP_VERSION_STR} ABI 0x${WFP_ABI_VERSION.toString(16).padStart(8, '0')}`);
    return 0;
  }

  const cmd = raw[0];
  const { opts, flags } = parseArgs(raw.slice(1));
  if (flags.has('help')) {
    printUsage();
    return 0;
  }

  if (cmd === 'keygen') {
    if (!opts.dir) throw new Error('missing --dir');
    const clientId = opts['client-id'] ? BigInt(opts['client-id']) : 1n;
    const res = keygenToDir(opts.dir, clientId);
    console.log(`sp-shield: keygen done client_id=${clientId}`);
    console.log(`sp-shield: server key   ${res.serverKeyPath}`);
    console.log(`sp-shield: client deriv ${res.clientDerivPath}`);
    return 0;
  }

  if (cmd === 'serve') {
    if (!opts.listen || !opts.key) throw new Error('serve requires --listen and --key');
    const serviceKey = loadServerKeyFile(opts.key);
    const srv = await startWfpServer({
      listen: opts.listen,
      serviceKey,
      padding: opts.padding || 'balanced',
      circuitOnly: flags.has('circuit-only'),
      exitAddr: opts.exit || null,
      onSessionsChange: (n) => console.log(`sp-shield: serve sessions ${n}`),
    });
    console.log(`sp-shield: serve ready ${srv.addr}`);
    await new Promise((resolve) => {
      const stop = async () => {
        await srv.close();
        console.log('sp-shield: serve stopped');
        resolve();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  }

  if (cmd === 'client') {
    if (!opts.server || !opts.deriv || !opts.local || !opts.target) {
      throw new Error('client requires --server, --deriv, --local and --target');
    }
    const deriv = loadClientDerivFile(opts.deriv);
    const metricsIntervalMs = opts['metrics-interval-ms'] !== undefined ? Number(opts['metrics-interval-ms']) : 5000;
    let listeningAddr = opts.local;

    const cli = await startWfpClient({
      server: opts.server,
      deriv,
      local: opts.local,
      target: opts.target,
      padding: opts.padding || 'balanced',
      title: opts.title || 'sp-shield/0.1',
      timeoutMs: opts['timeout-ms'] ? Number(opts['timeout-ms']) : 10_000,
      maxConns: opts['max-conns'] ? Number(opts['max-conns']) : 256,
      onListening: (addr) => {
        listeningAddr = addr;
        console.log(`sp-shield: client listening ${addr}`);
      },
      onEstablished: ({ handshakeMs, attempt }) => {
        console.log(`sp-shield: client session established handshake_ms=${handshakeMs} attempt=${attempt}`);
      },
      onSessionLost: () => {
        console.log('sp-shield: client session lost; reconnecting');
      },
      onReady: () => {
        console.log(`sp-shield: client ready ${listeningAddr}`);
      },
    });

    const timer = metricsIntervalMs > 0
      ? setInterval(() => {
          const m = cli.metrics();
          if (m) {
            console.log(
              `sp-shield: metrics tx_bytes=${m.tx_bytes} rx_bytes=${m.rx_bytes} tx_cells=${m.tx_cells} ` +
              `rx_cells=${m.rx_cells} dropped_cells=${m.dropped_cells} pad_bytes=${m.pad_bytes} ` +
              `streams=${m.streams} rekey_count=${m.rekey_count} rtt_us=${m.rtt_us} ` +
              `deriv_ok=${m.deriv_ok} deriv_fail=${m.deriv_fail}`,
            );
          }
        }, metricsIntervalMs)
      : null;

    await new Promise((resolve) => {
      const stop = async () => {
        if (timer) clearInterval(timer);
        const m = cli.metrics();
        if (m) {
          console.log(
            `sp-shield: metrics tx_bytes=${m.tx_bytes} rx_bytes=${m.rx_bytes} tx_cells=${m.tx_cells} ` +
            `rx_cells=${m.rx_cells} dropped_cells=${m.dropped_cells} pad_bytes=${m.pad_bytes} ` +
            `streams=${m.streams} rekey_count=${m.rekey_count} rtt_us=${m.rtt_us} ` +
            `deriv_ok=${m.deriv_ok} deriv_fail=${m.deriv_fail}`,
          );
        }
        const st = cli.stats();
        await cli.close();
        console.log(`sp-shield: client stopped accepted=${st.accepted} peak_conns=${st.peakConns}`);
        resolve();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  }

  if (cmd === 'probe') {
    if (!opts.server || !opts.deriv) throw new Error('probe requires --server and --deriv');
    const deriv = loadClientDerivFile(opts.deriv);
    const res = await probeWfp({
      server: opts.server,
      deriv,
      target: opts.target || '127.0.0.1:1',
      padding: opts.padding || 'balanced',
      timeoutMs: opts['timeout-ms'] ? Number(opts['timeout-ms']) : 10_000,
    });
    console.log(`sp-shield: probe handshake ok handshake_ms=${res.handshakeMs} server=${opts.server} client_id=${deriv.clientId}`);
    console.log(`sp-shield: probe stream target=${opts.target || '127.0.0.1:1'} open_ms=${res.openMs} result=${res.streamResult}`);
    const m = res.metrics;
    console.log(
      `sp-shield: probe metrics tx_bytes=${m.tx_bytes} rx_bytes=${m.rx_bytes} tx_cells=${m.tx_cells} ` +
      `rx_cells=${m.rx_cells} rekey_count=${m.rekey_count} rtt_us=${m.rtt_us} deriv_ok=${m.deriv_ok} deriv_fail=${m.deriv_fail}`,
    );
    console.log(`sp-shield: probe ok total_ms=${res.totalMs}`);
    return 0;
  }

  throw new Error(`unknown subcommand: ${cmd}`);
}

main().then(
  (code) => { process.exitCode = code; },
  (err) => { console.error(`sp-shield: error ${err?.message || err}`); process.exitCode = 2; },
);
