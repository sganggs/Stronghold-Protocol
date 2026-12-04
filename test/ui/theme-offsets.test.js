// Theme top-bar offsets: per-axis validation of an imported pack and the rem mapping onto the CSS
// variables. The official values are [ASSUMED] extractor data (tools/local-extract/offsets.py), so they
// are deliberately not asserted here; these tests use arbitrary inputs only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyThemeTo, assessTheme, themeDeclarations } from '../../shared/uiTheme.js';

function manifest(over = {}) {
  return {
    spTheme: 1,
    id: 'offset-fan',
    name: '主题名',
    author: '作者',
    version: '1.0.0',
    description: '一句话',
    ...over,
  };
}

function assess(over = {}) {
  return assessTheme({ jsonText: JSON.stringify(manifest(over)) });
}

test('theme offsets validate each axis and report invalid entries', () => {
  const offsets = { center: { x: -2, y: 0 }, right: { x: 2, y: -.49 } };
  assert.deepEqual(assess({ offsets }).offsets, offsets);
  assert.deepEqual(assess({}).offsets, {});
  const invalid = assess({ offsets: { center: { x: '1', y: .1, z: 0 }, right: { x: 2.01, y: null }, other: {} } });
  assert.deepEqual(invalid.offsets, { center: { y: .1 } });
  for (const path of ['offsets.center.x', 'offsets.center.z', 'offsets.right.x', 'offsets.right.y', 'offsets.other']) {
    assert.ok(invalid.refused.some((item) => item.path === path && item.code === 'bad-type'), path);
  }
  assert.ok(assess({ offsets: null }).refused.some((item) => item.path === 'offsets'));
  assert.ok(assess({ offsets: { center: [] } }).refused.some((item) => item.path === 'offsets.center'));
  const infinite = assessTheme({ jsonText: '{"spTheme":1,"id":"test","name":"test","offsets":{"right":{"y":1e999}}}' });
  assert.ok(infinite.refused.some((item) => item.path === 'offsets.right.y'));
});

test('an arbitrary offset becomes rem CSS variables', () => {
  const decl = themeDeclarations({
    id: 'offset-fan',
    offsets: { center: { x: 1.5, y: -0.25 }, right: { x: 0, y: 2 } },
  });
  assert.deepEqual(decl.props, {
    '--sp-offset-center-x': '1.5rem',
    '--sp-offset-center-y': '-0.25rem',
    '--sp-offset-right-x': '0rem',
    '--sp-offset-right-y': '2rem',
  });
  assert.equal(decl.offset, true);
});

test('a pack without offsets emits none, and applying it clears an earlier offset', () => {
  const props = {};
  const root = { style: { setProperty(k, v) { props[k] = v; }, removeProperty(k) { delete props[k]; } }, dataset: {} };
  applyThemeTo(root, { id: 'offset-fan', offsets: { right: { x: 0.5 } } });
  assert.equal(root.dataset.spOffset, 'true');
  assert.equal(props['--sp-offset-right-x'], '0.5rem');
  applyThemeTo(root, { id: 'offset-fan' });
  assert.equal(root.dataset.spOffset, undefined);
  assert.equal(props['--sp-offset-right-x'], undefined);
});
