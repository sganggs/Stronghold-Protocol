// Client issue #20: X/Q after a shop-fold zoom sold the neighbouring operator. The pointer is tracked at one
// camera framing and hit-tested again at keydown; a zoom changes the projection so the same client point maps to
// the next tile. `hoverPickFresh` refuses to resolve a hover whose camera provenance no longer matches.
// Pure test: no browser needed.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cameraKey, hoverPickFresh } from '../../public/js/ui/gameLogic.js';

const cam = (o = {}) => ({ tx: 5, ty: 10, tz: 0, tilt: 58, dist: 33, scale: 64, cx: 0, cy: 0, ...o });

describe('issue #20: a hovered operator hotkey only uses a pick from the camera that is still on screen', () => {
  test('cameraKey is stable and ignores extra fields', () => {
    const a = cam(), b = cam();
    assert.equal(cameraKey(a), cameraKey(b));
    assert.notEqual(cameraKey(a), cameraKey(cam({ scale: 48 })), 'a zoom changes the key');
    assert.notEqual(cameraKey(a), cameraKey(cam({ tilt: 46 })), 'a tilt changes the key');
    assert.equal(cameraKey(a), cameraKey({ ...a, version: 999 }), 'unrelated fields do not');
    assert.equal(cameraKey(null), '');
  });

  test('same camera, settled: the stored pointer may be re-hit-tested', () => {
    assert.equal(hoverPickFresh(cam(), cam(), false), true);
  });

  test('the shop-fold zoom (issue #5) invalidates the hover, so X/Q cannot sell the neighbour', () => {
    // the shop-fold zoom (issue #5) changes the framing; params() has no `shop` field, but the
    // ready/prep camera scale changes, and that alone is enough to invalidate the hover.
    assert.equal(hoverPickFresh(cam(), cam({ scale: 48 }), false), false);
  });

  test('a camera in flight is never safe, even before its params visibly change', () => {
    assert.equal(hoverPickFresh(cam(), cam(), true), false);
  });

  test('unknown provenance is refused, not guessed', () => {
    assert.equal(hoverPickFresh(null, cam(), false), false);
    assert.equal(hoverPickFresh(cam(), null, false), false);
    assert.equal(hoverPickFresh(cam(), cam()), false); // flight omitted ⇒ conservative
  });
});
