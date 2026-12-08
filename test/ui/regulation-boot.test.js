// 规程 「协议启动！」 and the loading screen after it (ui/regulationBoot.js, §37.388), from the official recording
// BV1hmWL6fEmQ: the doctors' 名片干员, the drawn special enemies' display models and the leader as the cast, the stage as
// a holographic grid, and OPERATION / the mode code / its name over the mode's loading art.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardContext, cardOperators, rosterOperators, seatOperator } from '../../public/js/ui/seatArt.js';
import { bootCast, doctorModelLayout, loadingArtKey, LOADING_ART, HoloMap, RegulationBoot, regBootFamily } from '../../public/js/ui/regulationBoot.js';

const walk = function* (v) {
  if (!v || typeof v !== 'object') return;
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  yield v;
  yield* walk(v.props?.children);
};
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);

test('regBootFamily is the version family', () => {
  assert.equal(regBootFamily({ version: { family: 'regulation' } }), true);
  assert.equal(regBootFamily({ version: { family: 'covenant' } }), false);
  assert.equal(regBootFamily(null), false);
});

test('loading art by difficulty: 标准 prototype, 险境 core, 绝境 hard, 终极 abyss (the recording: 终极 = abyss)', () => {
  assert.equal(loadingArtKey({ difficulty: 'ABYSS' }), 'loading/loading_ac_abyss');
  assert.equal(loadingArtKey({ difficulty: 'HARD' }), 'loading/loading_ac_hard');
  assert.equal(loadingArtKey({ difficulty: 'NORMAL' }), 'loading/loading_ac_core');
  assert.equal(loadingArtKey({ difficulty: 'FUNNY' }), 'loading/loading_ac_prototype');
  assert.equal(loadingArtKey(null), 'loading/loading_ac_prototype', 'unknown: the first art');
  assert.deepEqual(new Set(Object.values(LOADING_ART)), new Set(['prototype', 'core', 'hard', 'abyss']));
});

test('bootCast: seat cards (the pick, else the pool by id), the specials\' showEnemyId, the leader\'s enemyKey', () => {
  const chess = [
    { chessId: 'c1', charId: 'char_a', rarity: 6, visible: true, tier: 6 },
    { chessId: 'c2', charId: 'char_b', rarity: 5, visible: true, tier: 5 },
  ];
  const players = [{ playerId: 'p0', name: 'A' }, { playerId: 'ai_1', name: 'AI', isBot: true }];
  const seats = [{ playerId: 'p0', card: 'char_b' }, { playerId: 'ai_1', isBot: true }];
  const factions = { types: { FLY: { name: '特训敌人·飞行', icon: 'fly_icon', showEnemyId: 'enemy_fly' } } };
  const bosses = { boss_1: { enemyKey: 'enemy_boss' } };
  const cast = bootCast({ players, seats, pub: { factions: ['FLY', 'NONE'], bossId: 'boss_1' }, chess, factions, bosses });
  assert.equal(cast.doctors[0].charId, 'char_b', 'the pick');
  assert.ok(['char_a', 'char_b'].includes(cast.doctors[1].charId), 'a bot gets one of the pool');
  assert.deepEqual(cast.specials.map((s) => [s.name, s.enemyId]), [['特训敌人·飞行', 'enemy_fly'], ['NONE', null]]);
  assert.equal(cast.leader, 'enemy_boss');
  assert.equal(bootCast({ players: [], pub: {} }).leader, null);
});

test('HoloMap: one cell per tile, high / low / nothing for the forbidden', () => {
  const stage = { rows: ['ab#', 'bb'], tiles: { a: { tileKey: 'tile_wall', height: 'HIGH' }, b: { tileKey: 'tile_road', height: 'LOWER' }, '#': { tileKey: 'tile_forbidden', height: 'HIGH' } } };
  const v = HoloMap({ stage });
  const cells = [...walk(v)].filter((x) => hasClass(x, 'rboot__cell'));
  assert.equal(cells.length, 6, 'two rows of the widest row\'s three columns');
  assert.deepEqual(cells.map((c) => c.props.class.split(' ')[1]), ['is-h', 'is-l', 'is-x', 'is-l', 'is-l', 'is-x']);
  assert.ok(hasClass(HoloMap({ stage: null }), 'is-empty'));
});

test('RegulationBoot: 协议启动！ with the doctors and the specials; the loading screen only while loading', () => {
  const props = { players: [{ playerId: 'p0', name: '凯尔希' }], myId: 'p0', pub: { modeId: 'mode_x', factions: [] } };
  const boot = RegulationBoot(props);
  assert.equal(boot.props['data-testid'], 'protocol-boot');
  assert.ok(hasClass(boot, 'pboot--reg'));
  assert.equal([...walk(boot)].some((v) => v.props?.['data-testid'] === 'reg-loading'), false);
  const loading = RegulationBoot({ ...props, loading: true });
  assert.ok(hasClass(loading, 'is-loading'));
  assert.ok([...walk(loading)].some((v) => v.type?.name === 'LoadingStage'), 'the loading stage is mounted');
});

// 规程 「准备就绪！」 cards over the briefing's first moments (ui/readyCards.js, §37.389; recording BV1hmWL6fEmQ 0:06.5)
test('readyCardsDue: once per match key; a clocked briefing only in its first seconds, an untimed co-op briefing always once', async () => {
  const { readyCardsDue, READY_MS } = await import('../../public/js/ui/readyCards.js');
  assert.equal(READY_MS, 1600);
  assert.equal(readyCardsDue('', 0), false, 'no key');
  assert.equal(readyCardsDue('k1', 400), true);
  assert.equal(readyCardsDue('k1', 9000), false, 'a reconnect late in a clocked briefing');
  assert.equal(readyCardsDue('k1', NaN), true, 'co-op: no deadline');
});

const readData = name => JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
test('third-period intro resolves every viewer’s card, cross-period operators and the configured outfit', () => {
  const prefix = 'versions/act3autochess-v3_1_1/';
  const chess = readData(prefix + 'chess'), backups = readData(prefix + 'backups'), roster = readData('card-roster');
  const seats = ['char_306_leizi', 'char_332_archet', 'char_469_indigo', ''].map((card, i) => ({playerId: `p_${i}`, name: `P${i}`, card}));
  seats[1].skins = {char_332_archet: 'char_332_archet@sale#14'};
  const cast = bootCast({players: seats, seats, pub: {}, chess, backups, roster});
  assert.deepEqual(cast.doctors.slice(0, 3).map(d => [d.charId, d.skinId]), [
    ['char_306_leizi', null], ['char_332_archet', 'char_332_archet@sale#14'], ['char_469_indigo', null],
  ]);
  const list = cardOperators(Object.values(chess), backups);
  const ctx = cardContext(list, {extra: rosterOperators(roster)});
  assert.equal(cast.doctors[3].charId, seatOperator(seats[3], ctx).chess.charId);
  for (const viewer of seats) {
    const own = {myId: viewer.playerId, myCard: viewer.card, localSkins: viewer.skins || {}, otherSkins: true};
    assert.deepEqual(bootCast({players: seats, seats, pub: {}, portraits: ctx, own}).doctors, cast.doctors);
  }
  const own = {myId: seats[2].playerId, myCard: 'char_003_kalts', otherSkins: false};
  const local = bootCast({players: seats, seats, pub: {}, portraits: ctx, own});
  assert.equal(local.doctors[2].charId, 'char_003_kalts', 'the local card selection is passed through');
  assert.equal(local.doctors[1].skinId, null, 'honor otherSkins');
  const pending = bootCast({players: seats, seats, pub: {}, portraits: cardContext(list, {pending: true})});
  assert.equal(pending.doctors[0].charId, null, 'do not briefly substitute another operator while the roster loads');
  // an empty seats list (the room state not there yet) is no list: the match players' published outfits still apply (§37.493)
  const bare = seats.map(({skins, ...p}) => p);
  const picked = bootCast({players: bare, seats: [], pub: {}, portraits: ctx, own: {otherSkins: true}}).doctors[1].charId;
  assert.ok(picked, 'a pool operator stands in for the unknown card');
  const dressed = bare.map((p, i) => (i === 1 ? {...p, skins: {[picked]: `${picked}@test#1`}} : p));
  const noSeats = bootCast({players: dressed, seats: [], pub: {}, portraits: ctx, own: {otherSkins: true}});
  assert.equal(noSeats.doctors[1].skinId, `${picked}@test#1`, "the match players' outfits apply when seats is []");
  const viaHook = bootCast({players: bare, seats: [], pub: {}, portraits: ctx, own: {otherSkins: true, players: dressed}});
  assert.equal(viaHook.doctors[1].skinId, `${picked}@test#1`, "the hook's list wins over bare match players");
});

test('doctor line uses a single scale and places wide weapons without overlapping idle bounds', () => {
  // Measured Idle Spine bounds from the four models in the reported screenshot.
  const bounds = [{x:-172,width:282,height:460},{x:-197,width:438,height:420},{x:-125,width:226,height:418},{x:-206,width:488,height:437}];
  for (const [width,height] of [[1920,440],[1536,352],[844,193]]) {
    const layout = doctorModelLayout(bounds,width,height);
    assert.equal(layout.length,4);
    assert.ok(layout.every(p => p.scale===layout[0].scale && p.y===height*.96));
    const edges = layout.map((p,i) => [p.x+bounds[i].x*p.scale, p.x+(bounds[i].x+bounds[i].width)*p.scale]);
    assert.ok(edges[0][0]>=width*.025-1e-6 && edges.at(-1)[1]<=width*.415+1e-6);
    for(let i=1;i<edges.length;i++)assert.ok(edges[i][0]>edges[i-1][1]);
  }
  assert.deepEqual(doctorModelLayout([],1920,440),[]);
});
