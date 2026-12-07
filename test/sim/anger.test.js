import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';

test('anger on normal, elite and leader enemies locks all gauges and deals fifteen sourceless elemental ticks', () => {
  for (const rank of ['NORMAL', 'ELITE', 'BOSS']) {
    const enemy = { ...enemyRec({ key: 'dummy', hp: 90000, speed: 0 }), rank };
    const h = makeBattle({ defs: { enemies: { dummy: enemy } }, content: 'generic', autoFinish: false, seed: 1 });
    h.step();
    const e = h.spawn('dummy', { pos: [9, 7], mods: { speedMul: 0 } });
    const hits = [];
    h.b.on('damaged', c => { if (c.target === e && c.dmg?.element === 'anger' && c.type !== 'element') hits.push(c); });
    const threshold = rank === 'BOSS' ? 2000 : 1000;
    const aspd = e.s.aspd;
    h.b.dealElementDamage({ target: e, element: 'anger', amount: threshold - 1 });
    assert.equal(e.elem.anger, threshold - 1);
    h.b.dealElementDamage({ target: e, element: 'anger', amount: 1 });
    assert.equal(e.s.aspd, aspd + 20);
    assert.equal(h.b.dealElementDamage({ target: e, element: 'burn', amount: 100 }), 0);
    h.run(15.1);
    assert.equal(e.s.aspd, aspd);
    assert.equal(e.elem.anger, 0);
    assert.deepEqual(hits.map(c => c.amount), Array.from({ length: 15 }, (_, i) => 290 + i * 130));
    assert.ok(hits.every(c => c.type === 'elemental' && c.source === null));
    assert.equal(hits.reduce((n, c) => n + c.amount, 0), 18000);
  }
});

test('anger on operators starts at 100 true damage and gains 50 per attack up to 600', () => {
  const wall = chessRec({ id: 'wall', stats: { maxHp: 90000, atk: 0 } });
  const h = makeBattle({ defs: { chess: { wall } }, units: [{ chessId: 'wall', row: 9, col: 5 }], content: 'generic', autoFinish: false });
  h.step(); const u = h.unit('wall'), hits = [], aspd = u.s.aspd;
  h.b.on('damaged', c => { if (c.target === u && c.dmg?.element === 'anger' && c.type !== 'element') hits.push(c); });
  h.b.dealElementDamage({ target: u, element: 'anger', amount: 1000 });
  assert.equal(u.s.aspd, aspd + 50);
  h.run(1.01);
  h.b.emit('attack', { attacker: u, targets: [], isSkill: false });
  h.run(1.01);
  for (let i = 0; i < 12; i++) h.b.emit('attack', { attacker: u, targets: [], isSkill: false });
  h.run(13.1);
  assert.deepEqual(hits.map(c => c.amount), [100, 150, ...Array(13).fill(600)]);
  assert.ok(hits.every(c => c.type === 'true' && c.source === null));
  assert.equal(u.s.aspd, aspd);
});

