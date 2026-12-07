import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strategyProgressModel } from '../../public/js/ui/strategyProgress.js';

test('Chiave keeps the actual remainder and reward count visible after the round limit', () => {
  const effect = { progress: { current: 3, total: 6 }, roundProgress: { current: 2, total: 2 } };
  assert.deepEqual(strategyProgressModel(effect), {
    badge: '本回合已满', lines: [['主动刷新', '3 / 6'], ['本回合获得', '2 / 2']],
  });
  effect.roundProgress.current = 0;
  assert.equal(strategyProgressModel(effect).badge, '3 / 6');
  assert.equal(strategyProgressModel({ progress: { current: 0, total: 6 } }).badge, '0 / 6');
});

test('missing and malformed counters never display NaN or an unrelated badge', () => {
  for (const effect of [null, {}, { progress: { current: -1, total: 6 } }, { progress: { current: 2, total: 0 } }]) {
    assert.equal(strategyProgressModel(effect), null);
  }
});

test('规程 counters use separate labels for purchased operators, discounts and promotion uses', () => {
  const progress = (progressType, current, total) => strategyProgressModel({ progressType, progress: { current, total } });
  assert.deepEqual(progress('purchase', 0, 3).lines, [['购买干员', '0 / 3']]);
  assert.deepEqual(progress('shop-discount', 2, 3).lines, [['获得干员', '2 / 3']]);
  assert.equal(progress('shop-discount', 3, 3).badge, '本级已生效');
  assert.equal(progress('equipment-merge', 1, 1).badge, '本回合已用尽');
  assert.equal(strategyProgressModel({ progressType: 'special-refresh', remaining: 1 }).badge, '剩余 1 次');
});
