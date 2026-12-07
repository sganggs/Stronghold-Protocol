// The #1063 sweep: two more riders the official client deals as ADDITION that the sim dealt as inferred NORMAL hits.
// - 伊比利亚骨刺刀 (act3autochess_equip_acarm133_global_buff): its AdvancedApplyDamage nodes are MAGICAL, _attackType
//   ADDITION, _applyWay ALL — so 奥术 / 卡西米尔 (which skip ADDITION) do not answer its hits.
// - 忍冬's 追凶 (vulpis_t_1, ON_OUTPUT_MODIFIER): FilterDamageModifer on ADDITION then IfNot, and its own hit is MAGICAL
//   ADDITION / _applyWay NONE — it does not answer an ADDITION hit, and nothing that skips ADDITION answers it.
// Before: one physical hit of hers with the knife and 天马之耀 gave 3 bonuses, 4 knife hits and 4 天马 hits; with 奥术 and
// 卡西米尔 on her as well, 7 bonuses and 42 damage events in all. Now every rider answers that hit once.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const VERSIONS = ['act3autochess@V3_1_1', 'act3autochess@V3_1'];
const VULPIS = 'chess_char_3_13_a';     // 忍冬 (char_4026_vulpis) in both 第三期 versions
const BONE = 'chess_item_3_14_e_a';     // 伊比利亚骨刺刀
const PEGASUS = 'chess_item_6_12_e_a';  // 天马之耀
after(() => setGameData(null));

/** A data source that adds bond memberships to every chess record (a bond-conversion item does this in a match). */
class BondSource extends DataSource {
  constructor(raw, extra) { super(raw); this.extra = extra; }
  getChess(id, lo) {
    const d = super.getChess(id, lo);
    return d && this.extra.length ? { ...d, bonds: [...new Set([...(d.bonds || []), ...this.extra])] } : d;
  }
}

function field(version, { items = [], bonds = [] } = {}) {
  const data = getVersionData(version);
  setGameData(data);
  const state = {};
  if (bonds.includes('arcaneShip')) state.arcaneShip = { count: 2, tier: 1, active: true, layers: 0 };
  if (bonds.includes('kazimierzShip')) state.kazimierzShip = { count: 6, tier: 2, active: true, layers: 0 };
  const h = makeBattle({
    data: new BondSource({ ...data, enemies: { ...data.enemies, enemy_dummy: enemyRec({ key: 'enemy_dummy', hp: 1e9, speed: 0 }) } }, bonds),
    units: [{ chessId: VULPIS, uid: 1, row: 10, col: 5, items }], bonds: state,
    hooks: [], autoFinish: false, content: 'full',
  });
  h.step();
  const u = h.unit(1);
  u.atkCd = 1e9;   // only the hit dealt below
  const t = h.spawn('enemy_dummy', { pos: [12, 8] });
  const log = [];
  h.b.on('damaged', (c) => { if (c.target === t) log.push(c.dmg); });
  return { h, u, t, log };
}
const kind = (d) => {
  const tags = d.tags || [];
  if (tags.includes('vulpisHunt')) return 'hunt';
  if (tags.includes('item:bone')) return 'bone';
  if (tags.includes('item:pegasus')) return 'pegasus';
  if (tags.includes('bond:arcane')) return 'arcane';
  if (tags.includes('bond:kazimierz')) return 'kazimierz';
  return 'direct';
};
const count = (log) => log.reduce((m, d) => ({ ...m, [kind(d)]: (m[kind(d)] ?? 0) + 1 }), {});

for (const version of VERSIONS) {
  test(`${version}: 忍冬's 追凶 and 伊比利亚骨刺刀 are ADDITION hits that answer one physical hit once each (#1063 sweep)`, () => {
    const { h, u, t, log } = field(version, { items: [BONE] });
    h.b.dealDamage({ source: u, target: t, type: 'phys', amount: 100 });
    h.step(5);
    assert.deepEqual(count(log), { direct: 1, hunt: 1, bone: 1 });
    for (const d of log.filter((x) => kind(x) !== 'direct')) assert.equal(d.attackType, 'ADDITION', kind(d));
    assert.equal(log.find((x) => kind(x) === 'bone').applyWay, 'ALL', 'acarm133 _applyWay ALL');
    assert.equal(log.find((x) => kind(x) === 'hunt').applyWay, 'NONE', 'vulpis_t_1 _applyWay NONE');
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  });

  test(`${version}: with 天马之耀 and 奥术 + 卡西米尔 on her, the riders still answer the hit once each — not 42 events (#1063 sweep)`, () => {
    const { h, u, t, log } = field(version, { items: [BONE, PEGASUS], bonds: ['arcaneShip', 'kazimierzShip'] });
    h.b.dealDamage({ source: u, target: t, type: 'phys', amount: 100 });
    h.step(5);
    assert.deepEqual(count(log), { direct: 1, hunt: 1, bone: 1, pegasus: 1, arcane: 1, kazimierz: 1 });
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  });
}

test('追凶 still answers a NORMAL hit of hers that is not her own bonus: an arts hit and a true hit each get one bonus', () => {
  const { h, u, t, log } = field('act3autochess@V3_1_1');
  h.b.dealDamage({ source: u, target: t, type: 'arts', amount: 100 });
  h.b.dealDamage({ source: u, target: t, type: 'true', amount: 100 });
  h.step(5);
  assert.deepEqual(count(log), { direct: 2, hunt: 2 });
});
