// test/sim/enemy-cast-timing.test.js — skills an enemy plays on a clip of their own: when they are cast, when they strike, what cuts them
// (server/sim/content/enemies.js onEnemyTurn, enemies/helpers.js playClip). Ticks are counted from the cast, 30 per second: the
// strike frame n of a clip is reached in the (n + 1)th tick (server/sim/attackClock.js reachTicks).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import * as bossesMod from '../../server/sim/content/bosses.js';
import { getVersionData } from '../../server/data.js';

const V = getVersionData('act3autochess@V3_1_2');
const wall = (id, stats = {}) => chessRec({ id, profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 3, ...stats }, rangeGrid: [[0, 0]], skill: null });
const CHESS = { t_wall: wall('t_wall'), t_def: wall('t_def', { def: 500 }), t_def2: wall('t_def2', { def: 400 }) };

function field(o = {}) {
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 1, autoFinish: false, timeLimit: 200, captureNoisy: true,
    defs: { enemies: V.enemies, chess: CHESS }, ...o,
  });
  h.step();
  return h;
}
const put = (h, key, [y, x], o = {}) => h.spawn(key, { pos: [y, x], route: { motion: 'WALK', start: [y, x], end: [y, x], steps: [{ t: 'wait', s: 99999 }] }, ...o });
const skillOf = (e, key) => e.mem.ab.list.find((a) => a?.sk && a.sk === e.mem.ab.sk[key]);
/** Steps until `cond()`; the ticks it took. */
function ticks(h, cond, max = 3000) {
  let n = 0;
  while (!cond() && n < max) { h.step(); n++; }
  assert.ok(cond(), 'never came');
  return n;
}

test('变异巨岩蛛: SummonToken takes the attack\'s turn, target or none, stands for its 1 s clip and summons in the 18th tick', () => {
  for (const [key, child] of [['enemy_1133_harchn', 'enemy_1137_plasm'], ['enemy_1133_harchn_2', 'enemy_1138_tumor']]) {
    for (const units of [[], [{ chessId: 't_wall', row: 9, col: 6 }]]) {
      const h = field({ units });
      const e = units.length ? put(h, key, [9, 7]) : h.spawn(key, { pos: [9, 7], route: { motion: 'WALK', start: [9, 7], end: [9, 1] } });
      const sk = skillOf(e, 'SummonToken'), kids = () => h.enemies().filter((o) => o.defId === child);
      ticks(h, () => sk.casts === 1);
      assert.ok(h.b.time >= 5 - 1e-6, key);
      assert.equal(e.swing, null, 'no attack under way');
      const { x } = e, attacks = e.stats.attacks;
      assert.equal(ticks(h, () => kids().length > 0), 18, key);
      assert.equal(e.x, x, 'it stands');
      h.run(0.4 - 1 / 30);
      assert.deepEqual([e.x, e.stats.attacks], [x, attacks], 'until the clip is over');
      // the next cast: 5 s after the clip's end, as the attack is ready
      const from = h.b.time;
      ticks(h, () => sk.casts === 2);
      assert.ok(h.b.time - from >= 5 - 0.05);
      assert.equal(h.b.errors.length, 0);
    }
  }
});

test('变异巨岩蛛: SummonToken waits for an attack under way, a stun before the strike frame cuts it, and a silence keeps it from starting but does not cut it', () => {
  const h = field({ units: [{ chessId: 't_wall', row: 9, col: 6 }] });
  const e = put(h, 'enemy_1133_harchn', [9, 7]), sk = skillOf(e, 'SummonToken');
  ticks(h, () => !!e.swing);
  sk.left = 0;
  ticks(h, () => !e.swing);
  assert.deepEqual([sk.casts ?? 0, e.stats.attacks], [0, 1], 'the attack is made');
  ticks(h, () => sk.casts === 1);
  assert.equal(e.stats.attacks, 1);
  h.run(0.3);
  h.b.applyStatus(e, 'stun', { duration: 0.2, source: null });
  h.run(1);
  assert.deepEqual([h.enemies().length, sk.casts], [1, 1], 'stunned: no token');
  assert.ok(sk.left > 3.5 && sk.left < 5, 'its cooldown runs from the cut');
  h.b.applyStatus(e, 'silence', { duration: 6, source: null });
  h.run(5.9);
  assert.equal(sk.casts, 1, 'silenced: not cast');
  ticks(h, () => sk.casts === 2);
  h.run(0.3);
  h.b.applyStatus(e, 'silence', { duration: 1, source: null });
  assert.equal(9 + ticks(h, () => h.enemies().length === 2), 18, 'silenced after it began: the token comes');
  assert.equal(h.b.errors.length, 0);
});

test('假想敌：鳍: Discharge needs an operator in its circle, strikes those of its cast in the 74th tick of a clip it stands for, and the attack interval runs from the clip\'s end', () => {
  for (const key of ['enemy_9037_aceel', 'enemy_9037_aceel_2']) {
    const h = field({ units: [{ chessId: 't_wall', row: 9, col: 7 }, { chessId: 't_def', row: 10, col: 7 }] });
    const e = put(h, key, [9, 7]), side = h.allies()[1], sk = skillOf(e, 'Discharge');
    const hits = [];
    h.b.on('damaged', (c) => { if (c.source === e && !c.dmg.isAttack && c.target === side) hits.push(h.b.tickCount); });
    ticks(h, () => sk.casts === 1);
    const at = h.b.tickCount - 1, attacks = e.stats.attacks;
    hits.length = 0;   // (its attack's chain, before)
    assert.ok(h.b.time >= sk.icd - 1e-6 && e.swing === null, key);
    ticks(h, () => hits.length > 0);
    assert.equal(hits[0] - at, 74, key);
    ticks(h, () => !!e.swing);
    assert.equal(e.stats.attacks, attacks);
    assert.ok(Math.abs((h.b.tickCount - at) / 30 - 2.933 - e.s.interval) < 0.07, `${key}: ${(h.b.tickCount - at) / 30}`);
    assert.equal(h.b.errors.length, 0);
    // nobody in the circle: it waits
    const far = field({ units: [{ chessId: 't_wall', row: 9, col: 2 }] });
    const e2 = put(far, key, [9, 7]);
    far.run(26);
    assert.equal(skillOf(e2, 'Discharge').casts ?? 0, 0, key);
  }
});

test('假想敌：鳍: ShieldGen does not begin while Discharge plays; it is cast once the clip is over', () => {
  const free = chessRec({ id: 't_free', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null });
  const h = field({ defs: { enemies: V.enemies, chess: { ...CHESS, t_free: free } }, units: [{ chessId: 't_free', row: 9, col: 7 }] });
  const e = put(h, 'enemy_9037_aceel', [9, 7]), sk = skillOf(e, 'Discharge');
  ticks(h, () => sk.casts === 1);
  const at = h.b.tickCount;
  h.b.removeBuff(e, 'reg:shield');   // it has no shield as the clip begins
  ticks(h, () => !e.findBuff('ab:channel'));
  assert.equal(h.b.tickCount - at, 88, 'it stands for the whole 2.933 s clip');
  assert.equal(e.findBuff('reg:shield'), null, 'no shield came up during the clip');
  ticks(h, () => !!e.findBuff('reg:shield'), 60);
  assert.equal(h.b.errors.length, 0);
});

test('假想敌：鳍: a silence after Discharge began does not cut it', () => {
  const h = field({ units: [{ chessId: 't_def', row: 10, col: 7 }] });
  const e = put(h, 'enemy_9037_aceel', [9, 7]), sk = skillOf(e, 'Discharge'), [u] = h.allies();
  ticks(h, () => sk.casts === 1);
  h.run(2);
  h.b.applyStatus(e, 'silence', { duration: 0.2, source: null });
  assert.equal(u.stats.taken, 0);
  h.run(1);
  assert.ok(u.stats.taken > 0);
});

test('假想敌：械: 洪流攻势 takes the attack\'s turn and its gears come in the 61st tick, around where the operators locked by the cast stand', () => {
  for (const key of ['enemy_9029_acfnc', 'enemy_9029_acfnc_2']) {
    const h = field({ units: [{ chessId: 't_wall', row: 9, col: 4 }] });
    const e = put(h, key, [9, 10]), sk = skillOf(e, 'SommonSquad'), cost = sk.sk.cd > 0 ? sk.sk.cd : sk.sk.sp;
    ticks(h, () => sk.casts === 1);
    assert.ok(h.b.time >= sk.icd - 1e-6 && e.swing === null, key);
    const gears = () => h.enemies().filter((o) => o.defId === 'enemy_9028_acfncb').length, had = gears();
    assert.equal(ticks(h, () => gears() > had), 61, key);
    const at = h.b.time;
    ticks(h, () => sk.casts === 2);
    assert.ok(h.b.time - at >= cost + 1.467 - 0.05, `${key}: ${h.b.time - at}`);
    // the locked operator left before the frame: none
    const n = field({ units: [{ chessId: 't_wall', row: 9, col: 4 }] });
    const e2 = put(n, key, [9, 10]);
    ticks(n, () => skillOf(e2, 'SommonSquad').casts === 1);
    n.run(1);
    const before = n.enemies().length;
    n.b.retreat(n.allies()[0], { reason: 'test' });
    n.run(1.5);
    assert.equal(n.enemies().length, before);
    assert.equal(h.b.errors.length + n.b.errors.length, 0);
  }
});

test('高准度伦蒂尼姆城防自行炮: the shell of its 10 s cast goes up at 4.033 s; a shot every 0.5 s from then on, its damage 0.2 s after it, by the attack of that moment', () => {
  const h = field({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
  const e = put(h, 'enemy_1273_stmgun_2', [9, 7]), sk = skillOf(e, 'Cannon'), shots = [], hits = [];
  ticks(h, () => sk.casts === 1);
  const at = h.b.tickCount - 1, fx = h.b.fx.bind(h.b);
  h.b.fx = (kind, o) => { if (kind === 'explode' && o.kind === 'cannon') shots.push(h.b.tickCount - at); return fx(kind, o); };
  h.b.on('damaged', (c) => { if (c.source === e) hits.push([h.b.tickCount - at, c.amount]); });
  while (shots.length < 5) h.step();
  h.b.addBuff(e, { key: 'test', persist: true, mods: { atkPct: 1 } });
  while (h.b.tickCount - at < 300) h.step();   // the clip
  assert.deepEqual(shots, Array.from({ length: 10 }, (_, i) => 122 + 15 * (i + 1)));
  assert.deepEqual(hits.map((x) => x[0]), shots.map((t) => t + 6), 'no attack during the cast either');
  assert.ok(hits[4][1] > hits[3][1] * 1.9, 'the fifth shot was out as the attack rose');
  assert.equal(h.b.errors.length, 0);
});

test('高准度伦蒂尼姆城防自行炮: the shell lasts 6 s; a pick that finds nobody is no hit of its 10, and of equal HP ratios the latest deployed operator is picked', () => {
  const h = field({ units: [{ chessId: 't_wall', row: 9, col: 5 }, { chessId: 't_wall', row: 10, col: 5 }] });
  const e = put(h, 'enemy_1273_stmgun_2', [9, 7]), sk = skillOf(e, 'Cannon'), hits = [], [, late] = h.allies();
  ticks(h, () => sk.casts === 1);
  const at = h.b.tickCount - 1, on = (t) => { while (h.b.tickCount - at < t) h.step(); };
  h.b.on('damaged', (c) => { if (c.source === e) hits.push([h.b.tickCount - at, c.target]); });
  on(145);
  assert.deepEqual(hits, [[143, late]]);
  hits.length = 0;
  const hide = (u) => h.b.addBuff(u, { key: 'test', duration: 1, flags: { untargetable: true } });
  h.allies().forEach(hide);   // the picks 2 and 3, in ticks 152 and 167
  on(300);
  assert.deepEqual(hits.map((x) => x[0]), Array.from({ length: 8 }, (_, i) => 188 + 15 * i), 'to the 11th pick, 5.5 s after the shell went up');
  assert.equal(h.b.errors.length, 0);
});

test('“复仇者”: 冲锋 — it stands for a 17-frame clip, then the speed comes; a stun cuts the clip, but not after its 重生', () => {
  for (const reborn of [false, true]) {
    const h = field({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
    const e = h.spawn('enemy_1539_reid', { pos: [9, reborn ? 9 : 12], route: { motion: 'WALK', start: [9, reborn ? 9 : 12], end: [9, 1] } });
    const sk = skillOf(e, 'Rush'), fast = () => !!e.findBuff('ab:rush');
    if (reborn) {
      h.b.dealDamage(null, e, { amount: 1e9, type: 'true' });
      h.run(e.mem.ab.t['Reborn.duration'] + (e.mem.ab.t['Reborn.invincible'] ?? 0));
      if (fast()) ticks(h, () => !fast());
    }
    const n = sk.casts ?? 0;
    ticks(h, () => (sk.casts ?? 0) > n);
    const { x } = e;
    h.run(0.3);
    assert.equal(e.x, x, 'it stands');
    assert.equal(h.b.applyStatus(e, 'stun', { duration: 0.1, source: null }) === false, reborn);
    if (reborn) {
      assert.equal(9 + ticks(h, fast), 17);
      assert.notEqual(h.b.applyStatus(e, 'stun', { duration: 0.1, source: null }), false, 'over with the clip');
    } else {
      h.run(1);
      assert.equal(fast(), false, 'cut');
      ticks(h, () => sk.casts > n + 1);
      assert.equal(ticks(h, fast), 17);
    }
    assert.equal(h.b.errors.length, 0);
  }
});

test('诡核 / 异光体集养者: the split comes as its 1.833 s clip ends, with the HP ratio of that moment; it stands and does not attack meanwhile; a stun cuts it for good, and one that is stunned or silenced waits for the next hit', () => {
  const half = (h, e) => h.b.dealDamage(null, e, { amount: e.s.maxHp * 0.6, type: 'true' });
  for (const key of ['enemy_1436_dsdivi', 'enemy_1436_dsdivi_2']) {
    const kids = (h, e) => h.enemies().filter((o) => o !== e);
    const h = field({ units: [{ chessId: 't_wall', row: 9, col: 6 }] });
    const e = put(h, key, [9, 7]);
    ticks(h, () => !!e.swing);
    half(h, e);
    h.run(1);
    h.b.dealDamage(null, e, { amount: e.s.maxHp * 0.2, type: 'true' });
    assert.equal(30 + ticks(h, () => kids(h, e).length > 0), 1 + 55, key);   // (the hit came before the first of them)
    assert.ok(Math.abs(kids(h, e)[0].hpRatio - e.hpRatio) < 1e-9 && e.hpRatio < 0.21, key);
    assert.equal(e.stats.attacks, 0, key);
    const s = field();
    const o = put(s, key, [9, 7]);
    s.b.applyStatus(o, 'stun', { duration: 0.3, source: null });
    half(s, o);
    s.run(2.5);
    assert.equal(kids(s, o).length, 0, 'stunned: not triggered');
    s.b.dealDamage(null, o, { amount: 1, type: 'true' });
    s.run(1);
    s.b.applyStatus(o, 'stun', { duration: 0.3, source: null });
    s.run(1.5);
    s.b.dealDamage(null, o, { amount: 1, type: 'true' });
    s.run(2);
    assert.equal(kids(s, o).length, 0, 'cut: spent');
    const q = field();
    const p = put(q, key, [9, 7]);
    q.b.applyStatus(p, 'silence', { duration: 0.3, source: null });
    half(q, p);
    q.run(2.5);
    assert.equal(kids(q, p).length, 0, 'silenced: not triggered');
    q.b.dealDamage(null, p, { amount: 1, type: 'true' });
    q.run(1);
    q.b.applyStatus(p, 'silence', { duration: 2, source: null });
    q.run(1);
    assert.equal(kids(q, p).length, 1, 'a silence after the clip began: it splits');
    assert.equal(h.b.errors.length + s.b.errors.length, 0);
  }
});

test('假想敌：管 / 弦: the shots of an attack and of 裂管之奏 / 断弦之奏 leave on the clip\'s strike frame and fly at 10 tiles per s: three from 管, 8 ticks apart, one from 弦', () => {
  for (const [key, form, wind, skill, n] of [['enemy_9021_acduml', 'dark', 26, 47, 3], ['enemy_9022_acdumm', 'gold', 16, 62, 1]]) {
    const h = field(), echo = put(h, 'enemy_9023_acdums', [9, 6]);
    if (form === 'gold') bossesMod.setEchoForm(h.b, echo, form);
    const e = put(h, key, [9, 11]);
    const a = skillOf(e, '1'), from = h.b.tickCount, pulses = [], bursts = [];
    let at = from;
    const fx = h.b.fx.bind(h.b);
    h.b.fx = (kind, o) => {
      if (o?.x !== echo.x) return fx(kind, o);   // (another 余音 it summoned)
      if (o?.kind === 'echoPulse') pulses.push(h.b.tickCount - at);
      if (o?.kind === 'pipeStrike' || o?.kind === 'stringStrike') bursts.push(h.b.tickCount - at);
      return fx(kind, o);
    };
    h.run(5);
    const shots = (w) => Array.from({ length: n }, (_, k) => w + 8 * k + Math.ceil((e.x - echo.x) * 3));   // a third of a tile per tick
    assert.deepEqual(pulses, shots(wind), key);
    assert.equal(e.stats.attacks, 1);
    if (form === 'dark') echo.mem.ab.strikes = 0;
    ticks(h, () => (a.casts ?? 0) === 1);
    at = h.b.tickCount - 1;
    bursts.length = 0;
    h.run(5);
    assert.deepEqual(bursts, shots(skill), `${key}: skill`);
    assert.equal(h.b.errors.length, 0);
  }
});

/** Tiles from (9, 6): 1, √2 (in both radii), 2 (out of both). */
const around = [[9, 7], [10, 7], [11, 6]].map(([row, col]) => ({ chessId: 't_wall', row, col }));
/** The attack damage of `e` per operator (index in `h.allies()`). */
const attackHits = (h, e) => {
  const hits = h.allies().map(() => []);
  h.b.on('damaged', (c) => { if (c.source === e && c.dmg.isAttack) hits[h.allies().indexOf(c.target)].push([c.dmg.type, c.amount]); });
  return hits;
};

test('假想敌：管 / 弦: each shot of an attack on a 余音 deals 100 % ATK arts damage to the operators within 1.8 / 1.6 of it', () => {
  for (const [key, form, n] of [['enemy_9021_acduml', 'dark', 3], ['enemy_9022_acdumm', 'gold', 1]]) {
    const h = field({ units: around }), echo = put(h, 'enemy_9023_acdums', [9, 6]);
    if (form === 'gold') bossesMod.setEchoForm(h.b, echo, form);
    const e = put(h, key, [9, 11]), hits = attackHits(h, e);
    // 1.7 from the 余音: within 管's 1.8, beyond 弦's 1.6
    h.allies()[1].x = 6 + 1.7; h.allies()[1].y = 9;
    ticks(h, () => e.stats.attacks === 1);
    h.run(3.5);
    assert.equal(e.stats.attacks, 1);
    const full = Array.from({ length: n }, () => ['arts', e.s.atk]);
    assert.deepEqual(hits, [full, form === 'dark' ? full : [], []], key);
    assert.equal(h.b.errors.length, 0);
  }
});

test('假想敌：管 / 弦: with no 余音 of its form the attack goes to the latest deployed operator and those around it; a 余音 of its form comes first', () => {
  for (const [key, other, n] of [['enemy_9021_acduml', 'gold', 3], ['enemy_9022_acdumm', 'dark', 1]]) {
    const units = [{ chessId: 't_wall', row: 10, col: 3 }, { chessId: 't_wall', row: 9, col: 5 }, { chessId: 't_wall', row: 9, col: 6 }];
    const h = field({ units }), e = put(h, key, [9, 11]), hits = attackHits(h, e);
    bossesMod.setEchoForm(h.b, put(h, 'enemy_9023_acdums', [9, 9]), other);   // the other form is no target
    ticks(h, () => e.stats.attacks === 1);
    h.run(3.5);
    const full = Array.from({ length: n }, () => ['arts', e.s.atk]);
    assert.deepEqual(hits, [[], full, full], key);
    assert.equal(skillOf(e, '1').casts ?? 0, 0, 'its skill still needs a 余音 of its form');

    const own = put(h, 'enemy_9023_acdums', [10, 2]);
    bossesMod.setEchoForm(h.b, own, other === 'gold' ? 'dark' : 'gold');
    skillOf(e, '1').left = Infinity;                            // (断弦之奏 would take the turn and turn it dark)
    const done = e.stats.attacks;
    ticks(h, () => e.stats.attacks > done);
    for (const l of hits) l.length = 0;                        // (the shots of the attack before have landed)
    ticks(h, () => hits.some((l) => l.length));
    assert.deepEqual(hits.map((l) => l.length), [1, 0, 0], `${key}: the 余音 first`);
    assert.equal(h.b.errors.length, 0);
  }
});

test('假想敌：管 / 弦: of several 余音 of its form the attack goes to the one nearest to its exit', () => {
  for (const [key, form] of [['enemy_9021_acduml', 'dark'], ['enemy_9022_acdumm', 'gold']]) {
    const h = field();
    const walk = (x) => h.spawn('enemy_9023_acdums', { pos: [9, x], route: { motion: 'WALK', start: [9, x], end: [9, 2] }, mods: { speedMul: 0 } });
    const echoes = [walk(8), walk(4), walk(6)], e = put(h, key, [9, 11]), hit = [];
    for (const o of echoes) bossesMod.setEchoForm(h.b, o, form);
    const fx = h.b.fx.bind(h.b);
    h.b.fx = (kind, o) => { if (kind === 'beam' && o.from === e.id) hit.push(o.to); return fx(kind, o); };
    ticks(h, () => hit.length === 1);
    assert.equal(hit[0], echoes[1].id, key);
    assert.equal(h.b.errors.length, 0);
  }
});

test('盐风主教昆图斯: the two highest-DEF operators as the swing starts are hit, 0.4 s after the strike, by the attack of that moment', () => {
  const h = field({ units: [{ chessId: 't_wall', row: 9, col: 3 }, { chessId: 't_def', row: 9, col: 5 }, { chessId: 't_def2', row: 11, col: 5 }] });
  const e = put(h, 'enemy_1521_dslily', [9, 10]), [low, a, b] = h.allies(), hits = [];
  h.b.on('damaged', (c) => { if (c.source === e && c.dmg.isAttack) hits.push([c.target.id, h.b.tickCount, c.amount]); });
  ticks(h, () => !!e.swing);
  h.b.addBuff(low, { key: 'test', persist: true, mods: { defFlat: 5000 } });   // the highest, after the swing began
  ticks(h, () => e.stats.attacks === 1);
  const at = h.b.tickCount - 1;
  assert.equal(hits.length, 0, 'nothing on the strike frame');
  h.b.addBuff(e, { key: 'test', persist: true, mods: { atkPct: 1 } });
  h.run(0.5);
  assert.deepEqual(hits.map((x) => x[0]).sort(), [a.id, b.id].sort());
  assert.ok(hits.every((x) => x[1] - at === 12), `${hits.map((x) => x[1] - at)}`);
  assert.ok(Math.abs(hits.find((x) => x[0] === a.id)[2] - (e.s.atk - 500)) < 1e-6);
  assert.ok(a.elem.neural > 0 || a.elem.burst, 'the 神经损伤 comes with the hit');
  assert.equal(h.b.errors.length, 0);
});

test('盐风主教昆图斯: 嘲讽 comes before DEF in her attack', () => {
  const h = field({ units: [{ chessId: 't_wall', row: 9, col: 3 }, { chessId: 't_def', row: 9, col: 5 }, { chessId: 't_def2', row: 11, col: 5 }] });
  const e = put(h, 'enemy_1521_dslily', [9, 10]), [low, ...high] = h.allies(), hits = new Set();
  h.b.on('damaged', (c) => { if (c.source === e && c.dmg.isAttack) hits.add(c.target.id); });
  h.b.addBuff(low, { key: 'test', persist: true, mods: { taunt: 1 } });
  high.sort((p, q) => q.s.def - p.s.def);
  assert.ok(high.every((u) => u.s.def > low.s.def));
  ticks(h, () => e.stats.attacks === 1);
  h.run(0.5);
  assert.ok(hits.has(low.id), 'the lowest DEF, but a higher 嘲讽');
  assert.equal(hits.size, 2);
  assert.equal(h.b.errors.length, 0);
});
