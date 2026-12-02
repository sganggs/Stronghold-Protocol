// 卡尔顿 (token_10073_morphs_ghost) Idle / Attack / Start / Die store one white colour key at alpha 0 on every
// slot. The setup pose and Default are opaque, and the bone curves still move. restoreFlatHiddenAlpha puts the
// setup alpha back so the Front mesh draws; a real fade and a one-slot hide stay authored (render/spine.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { installFakePixi } from './fakepixi.js';
import { restoreFlatHiddenAlpha, SpineActor } from '../../public/js/render/spine.js';

const require = createRequire(path.join(import.meta.dirname, '../../package.json'));
const runtime = require('@pixi-spine/runtime-3.8');
const base = require('@pixi-spine/base');
const root = path.resolve(import.meta.dirname, '../..');

const ghostFile = path.join(root, 'public/assets/local/spine/token/token_10073_morphs_ghost/token_10073_morphs_ghost.skel');
const necrasFile = path.join(root, 'public/assets/local/spine/token/token_10043_necras_skeltn/token_10043_necras_skeltn.skel');
const anchorFile = path.join(root, 'public/assets/local/spine/token/token_10068_kalts2_mtship/token_10068_kalts2_mtship.skel');
const flyFile = path.join(root, 'public/assets/spine/enemy/enemy_1269_nhfly/enemy_1269_nhfly.skel');
const have = existsSync(ghostFile) && existsSync(necrasFile) && existsSync(anchorFile) && existsSync(flyFile);

function load(file) {
  const loader = {
    newRegionAttachment: (_s, n) => new runtime.RegionAttachment(n),
    newMeshAttachment: (_s, n) => new runtime.MeshAttachment(n),
    newBoundingBoxAttachment: (_s, n) => new runtime.BoundingBoxAttachment(n),
    newPathAttachment: (_s, n) => new runtime.PathAttachment(n),
    newPointAttachment: (_s, n) => new runtime.PointAttachment(n),
    newClippingAttachment: (_s, n) => new runtime.ClippingAttachment(n),
  };
  return new runtime.SkeletonBinary(loader).readSkeletonData(new Uint8Array(readFileSync(file)));
}

function pose(data, name, t) {
  const sk = new runtime.Skeleton(data);
  const anim = data.findAnimation(name);
  sk.setToSetupPose();
  anim.apply(sk, 0, Math.min(t, anim.duration), false, null, 1, base.MixBlend.setup, base.MixDirection.mixIn);
  sk.updateWorldTransform();
  return sk;
}

function visible(sk) {
  let n = 0;
  for (const slot of sk.slots) {
    const att = typeof slot.getAttachment === 'function' ? slot.getAttachment() : slot.attachment;
    if (att && slot.color.a > 0.5) n += 1;
  }
  return n;
}

function rotations(sk) {
  return sk.bones.map((b) => b.rotation);
}

test('卡尔顿 action clips draw at setup alpha and keep their bone curves', { skip: !have && 'local spines not extracted' }, () => {
  const data = load(ghostFile);
  const before = pose(data, 'Idle', 0.4);
  assert.equal(visible(before), 0, 'Idle alpha 0 hides every attachment');
  assert.equal(restoreFlatHiddenAlpha(data), true);
  assert.equal(restoreFlatHiddenAlpha(data), false, 'a second pass finds no flat hide left');
  for (const name of ['Idle', 'Attack', 'Start', 'Die']) {
    const sk = pose(data, name, 0.4);
    assert.ok(visible(sk) > 10, `${name} draws the body`);
  }
  const idle = rotations(pose(data, 'Idle', 0.4));
  const attack = rotations(pose(data, 'Attack', 0.4));
  assert.ok(idle.some((v, i) => v !== attack[i]), 'Attack still moves bones differently from Idle');
  assert.ok(visible(pose(data, 'Default', 0)) > 10, 'Default stays the opaque setup pose');
});

test('a real fade and a one-slot hide are not opened', { skip: !have && 'local spines not extracted' }, () => {
  const necras = load(necrasFile);
  const start0 = visible(pose(necras, 'Start', 0));
  const startEnd = visible(pose(necras, 'Start', 0.2));
  assert.equal(restoreFlatHiddenAlpha(necras), false);
  assert.equal(visible(pose(necras, 'Start', 0)), start0, 'Start still begins hidden');
  assert.equal(visible(pose(necras, 'Start', 0.2)), startEnd);
  assert.ok(startEnd > start0, 'Start still fades in');

  const anchor = load(anchorFile);
  const hidden = visible(pose(anchor, 'Idle', 0.4));
  assert.equal(restoreFlatHiddenAlpha(anchor), false);
  assert.equal(visible(pose(anchor, 'Idle', 0.4)), hidden, '战术锚点 Idle stays hidden');

  const fly = load(flyFile);
  const die = visible(pose(fly, 'Die_2', 0.5));
  assert.equal(restoreFlatHiddenAlpha(fly), false);
  assert.equal(visible(pose(fly, 'Die_2', 0.5)), die, 'Die_2 stays authored');
});

test('SpineActor restores the skeleton before the mesh is built', { skip: !have && 'local spines not extracted' }, () => {
  const fake = installFakePixi();
  try {
    const data = load(ghostFile);
    assert.equal(visible(pose(data, 'Idle', 0.2)), 0);
    const actor = new SpineActor(data, {
      anims: { idle: 'Idle', deploy: 'Start', die: 'Die' },
      animations: { Idle: 1.6, Start: 0.8, Die: 1.6, Attack: 1.6, Default: 0 },
    });
    assert.equal(actor.current, 'Idle');
    assert.ok(visible(pose(data, 'Idle', 0.2)) > 10);
  } finally {
    fake.restore();
  }
});
