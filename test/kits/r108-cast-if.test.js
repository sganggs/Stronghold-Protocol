// Round 108 (DESIGN §37.507): a skill's own cast condition — SkillSpec castIf, the client prefab's SkillTrigger that a
// MANUAL skill flagged `_useTriggerInManualMode` meets before any cast. On 第三期 the official ALWAYS rows (engine SP_FULL)
// only say "try as soon as it is ready": these skills still wait for a target their trigger's selector accepts (陈 S3:
// ground only; the others: ground or air). Supersedes round 107's test that had 陈 S3 cast with nobody to cut.
// File-level setGameData: run this file in its own `node --test` process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
const V311 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1_1'), { log: QUIET });
const V31 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: QUIET });
const WALK = enemyRec({ key: 'enemy_walk', motion: 'WALK', hp: 1e9, def: 0, res: 0, speed: 0, atk: 0 });
const FLY = enemyRec({ key: 'enemy_fly', motion: 'FLY', hp: 1e9, def: 0, res: 0, speed: 0, atk: 0 });
/** The normal (`_a`) chess id of `charId` in data `V`. */
const chessOf = (V, charId) => Object.keys(V.chess).find((k) => V.chess[k].charId === charId && k.endsWith('_a') && (!V.chess[k].baseId || V.chess[k].baseId === k));

after(() => { setGameData(null); resetData(); });

/** One unit on [10, 5] (facing right) on version data `V`, with `foe` (null / 'ground' / 'flyer') on [10, 6]. */
function field(V, unit, foe) {
  setGameData(V);
  const h = makeBattle({
    data: new DataSource(V), autoFinish: false, timeLimit: 60, flags: { dpPerSec: 0, dpMax: 999, startOpCooldown: 0 },
    units: [{ uid: 1, row: 10, col: 5, ...unit }],
  });
  h.step();
  if (foe === 'ground') h.spawn('enemy_walk', { pos: [10, 6], def: WALK });
  if (foe === 'flyer') h.spawn('enemy_fly', { pos: [10, 6], def: FLY });
  return { h, u: h.unit(1) };
}

// [label, the unit entry on data V, its skill, a flyer alone opens it — the trigger selector's `_targetMotion` 3]
const CASES = [
  ['陈 S3', () => ({ diy: { slot: 'chess_char_6_diy1_a', charId: 'char_010_chen', skillIndex: 2, uniEquipId: null }, elite: true }), 'skchr_chen_3', false],
  ['赤刃明霄陈 S2', () => ({ diy: { slot: 'chess_char_6_diy1_a', charId: 'char_1050_chen3', skillIndex: 1, uniEquipId: null }, elite: true }), 'skchr_chen3_2', true],
  ['艾丽妮 S3', (V) => ({ chessId: chessOf(V, 'char_4009_irene') }), 'skchr_irene_3', true],
  ['锏 S3', (V) => ({ chessId: chessOf(V, 'char_4116_blkkgt') }), 'skchr_blkkgt_3', true],
  // the shop chess's other selectable skills (their charId rows are ALWAYS too)
  ['艾丽妮 S2', (V) => ({ chessId: chessOf(V, 'char_4009_irene'), skillIndex: 1 }), 'skchr_irene_2', false],
  ['锏 S2', (V) => ({ chessId: chessOf(V, 'char_4116_blkkgt'), skillIndex: 1 }), 'skchr_blkkgt_2', false],
  ['异客 S3', (V) => ({ chessId: chessOf(V, 'char_472_pasngr'), skillIndex: 2 }), 'skchr_pasngr_3', true],
];

for (const [V, ver] of [[V311, '第三期下半'], [V31, '第三期上半']]) {
  for (const [label, entry, skillId, flyerOpens] of CASES) {
    test(`${ver} ${label}: the ALWAYS row (SP_FULL) waits for a target its trigger accepts — with nobody there no cast, SP and charge kept`, () => {
      for (const foe of [null, 'flyer', 'ground']) {
        const { h, u } = field(V, entry(V), foe);
        assert.equal(u.skill.id, skillId);
        assert.equal(u.skill.rule, 'SP_FULL', 'the official ALWAYS row');
        u.skill.gainSp(999);
        const sp = u.skill.sp, charges = u.skill.charges;
        h.run(3);
        const cast = foe === 'ground' || (foe === 'flyer' && flyerOpens);
        assert.equal(u.skill.activations > 0, cast, `${foe ?? 'nobody'} in range: cast ${cast}`);
        if (!cast) {
          assert.equal(u.skill.sp, sp, 'SP kept');
          assert.equal(u.skill.charges, charges, 'charge kept');
          assert.equal(u.skill.activate('manual'), false, 'a direct activate() is refused too');
          assert.equal(u.skill.activations, 0);
        }
        assert.deepEqual(h.b.errors, []);
      }
    });
  }
}

test('第三期 陈 S3: a ground enemy walking into the x-1 later gets the charge kept for it (the ten slashes land then)', () => {
  const { h, u } = field(V311, CASES[0][1](), null);
  u.skill.gainSp(999);
  h.run(3);
  assert.equal(u.skill.activations, 0, 'nobody to cut: waits');
  h.spawn('enemy_walk', { pos: [10, 6], def: WALK });
  h.run(0.5);
  assert.equal(u.skill.activations, 1, 'cast once a ground enemy is in the x-1');
  assert.ok(u.skill.active, 'the slashes run');
});
