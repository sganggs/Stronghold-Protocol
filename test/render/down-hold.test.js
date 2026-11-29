// test/render/down-hold.test.js — the pose a knocked-down operator lies in (round 92, DESIGN §37.393): the Die clip's
// end, unless that frame draws less than 90 % of the model — 暴躁铁皮's robot breaks apart and fades out, 魔王 dissolves —
// then the last 30 Hz frame that still does (spine.js downHoldTime, SpineActor.holdDown). A fake runtime stands in for
// pixi-spine: region slots whose alpha the clip sets by time.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downHoldTime } from '../../public/js/render/spine.js';

/** Skeleton data with a 'Die' clip of `duration` s whose slot alpha is alphaAt(t, slotIndex); counts its poses. */
function fakeData(duration, alphaAt, n = 4) {
  const data = { n, poses: 0 };
  const anim = { duration, apply(skel, last, t) { data.poses++; for (const s of skel.drawOrder) s.color.a = alphaAt(t, s.i); } };
  data.findAnimation = (name) => (name === 'Die' ? anim : null);
  return data;
}

class FakeSkeleton {
  constructor(data) {
    this.drawOrder = Array.from({ length: data.n }, (_, i) => ({ i, bone: { active: true }, color: { a: 1 }, attachment: { type: 0, color: { a: 1 } } }));
  }
  setToSetupPose() { for (const s of this.drawOrder) s.color.a = 1; }
}

test('a death clip that ends with the model drawn holds its end', () => {
  const data = fakeData(1, (t) => (t < 0.5 ? 1 : 0.95));
  assert.equal(downHoldTime(data, 'Die', FakeSkeleton), 1);
});

test('a clip that fades the whole model out holds its last frame that still draws 90 % of it', () => {
  // as 暴躁铁皮: whole until 0.8 s, then gone by 0.933 s of 0.967 s
  const data = fakeData(0.967, (t) => (t <= 0.8 + 1e-9 ? 1 : t < 0.9 ? 0.15 : 0));
  const t = downHoldTime(data, 'Die', FakeSkeleton);
  assert.ok(t <= 0.8 + 1e-9 && t > 0.8 - 1 / 30, `held at ${t}`);
  // as 魔王: dissolves after 0.133 s
  const fade = fakeData(1, (t2) => (t2 <= 0.133 ? 1 : Math.max(0, 1 - (t2 - 0.133) * 4)));
  const t2 = downHoldTime(fade, 'Die', FakeSkeleton);
  assert.ok(t2 > 0.1 && t2 <= 0.16, `held at ${t2}`);
});

test('measured once per skeleton data and clip; no clip, no pose, or a failing runtime falls back to the end', () => {
  const data = fakeData(0.967, (t) => (t <= 0.8 ? 1 : 0));
  downHoldTime(data, 'Die', FakeSkeleton);
  const poses = data.poses;
  assert.ok(poses > 0);
  downHoldTime(data, 'Die', FakeSkeleton);
  assert.equal(data.poses, poses, 'cached');
  assert.equal(downHoldTime(data, 'Missing', FakeSkeleton), 0, 'no such clip');
  assert.equal(downHoldTime(null, 'Die', FakeSkeleton), 0);
  class Broken { constructor() { throw new Error('no runtime'); } }
  assert.equal(downHoldTime(fakeData(0.9, () => 0), 'Die', Broken), 0.9, 'the end when it cannot be posed');
  const blank = fakeData(0.5, () => 0);
  assert.equal(downHoldTime(blank, 'Die', FakeSkeleton), 0.5, 'a model that draws nothing at the start keeps the end');
});
