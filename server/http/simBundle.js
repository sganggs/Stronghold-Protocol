// Build once before listening. Only browser simulation sources, their shared dependencies
// and the exact /data.js shim can enter the bundle. No generated files in the content tree.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { build } from 'esbuild';
import { ROOT } from './config.js';
import { KITS, MODULES } from '../sim/content/index.js';

const entry = `
  export * as spec from './spec.js';
  export * as simdata from './simdata.js';
  export * as support from './content/support/index.js';
  export * as bounds from '../../shared/plugins/officialBounds.js';
  export { RehearsalRun } from './rehearsal.js';
  export { Battle } from './Battle.js';
  export * as vocab from './content/dsl/vocab.js';
  export * as helpers from './content/kits/shared/tier1.js';
  export * as deterministic from './detmath.js';
  export * as values from './constants.js';
  export * as directions from './dir.js';
  export * as targets from './targeting.js';
  export * from './content/extensions.js';
  const source = new URL(import.meta.url);
  export const url = source.pathname + source.search;
  import { KITS, MODULES } from './content/index.js';
  // A guarded import can return {} even though the ESM itself loaded successfully.
  if (JSON.stringify(Object.keys(KITS)) !== expectedKits ||
      MODULES.length !== expectedDomains || MODULES.some(([, mod]) => !Object.keys(mod).length)) {
    throw new Error('incomplete simulation registry');
  }
`;

// Multiple listeners in the same process can share one build. The sim hash includes the shim.
let lastBuild;
export async function buildSimBundle(content, shim) {
  if (lastBuild?.sim === content.sim && lastBuild.app === content.app) return lastBuild.bundle;
  const bundle = await compile(content, shim);
  lastBuild = { sim: content.sim, app: content.app, bundle };
  return bundle;
}

async function compile(content, shim) {
  const server = path.join(ROOT, 'server');
  const result = await build({
    absWorkingDir: ROOT, stdin: { contents: entry, resolveDir: path.join(server, 'sim') },
    bundle: true, write: false, platform: 'browser', format: 'esm', target: 'es2022',
    // Keep linked shared/ directories under the logical paths recorded in content.simFiles.
    charset: 'utf8', minifyWhitespace: true, metafile: true, preserveSymlinks: true,
    define: {
      process: 'undefined', expectedKits: JSON.stringify(JSON.stringify(Object.keys(KITS))),
      expectedDomains: String(MODULES.length),
    },
    plugins: [{
      name: 'browser-data',
      setup(ctx) {
        ctx.onLoad({ filter: /[\\/]data\.js$/ }, ({ path: file }) => {
          if (file === path.join(server, 'data.js')) return { contents: shim, resolveDir: server };
        });
        // The Node-only branch of simdata.js is never taken in a browser.
        ctx.onLoad({ filter: /[\\/]nodeData\.js$/ }, () => ({ contents: 'throw new Error("Node data unavailable");' }));
      },
    }],
  });
  for (const file of Object.keys(result.metafile.inputs)) {
    if (file === '<stdin>' || file === 'server/sim/nodeData.js') continue;
    if (!Object.hasOwn(content.simFiles, file.replace(/^server\//, ''))) throw new Error(`Unexpected simulation input: ${file}`);
  }
  const body = Buffer.from(result.outputFiles[0].contents);
  const digest = createHash('sha256').update(body).digest();
  const hash = digest.toString('hex');
  const url = `/sim/engine-${hash}.js`;
  const info = Buffer.from(`export const url = '${url}', integrity = 'sha256-${digest.toString('base64')}', app = '${content.app}';`);
  return { url, body, hash, info, infoHash: createHash('sha256').update(info).digest('hex') };
}
