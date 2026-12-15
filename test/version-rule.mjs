import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseSections } from '../public/js/ui/releaseNotesModel.js';
import { declarations, nextVersion } from '../scripts/version-rule-cli.mjs';
import { APP_VERSION } from '../shared/constants.js';
import { appCompatible } from '../shared/plugins/manifest.js';

assert.equal(nextVersion('1.1.3-optimize3-fix1', 'feature'), '1.1.4');
assert.equal(nextVersion('1.1.3-optimize3-fix1-ltsc', 'improvement'), '1.1.3-optimize4');
assert.equal(nextVersion('1.1.3-optimize3', 'fix', true), '1.1.3-optimize3-fix1-ltsc');
assert.throws(() => nextVersion('1.1.3-fix', 'improvement'));
assert.equal(declarations().version, APP_VERSION);
const notes = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
assert.equal(releaseSections(notes, APP_VERSION)[0]?.version, APP_VERSION);
assert.ok(appCompatible('>=0.5.0 <0.6.0', '0.5.0-optimize1'));
console.log(`Version declarations agree: ${APP_VERSION}`);
