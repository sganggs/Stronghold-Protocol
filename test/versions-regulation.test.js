// 规程 (act3autochess) as an official version: the mirror normalisation (tools/versions/sources.mjs), the level layout
// (tools/versions/layouts.mjs) and the built data/versions/act3autochess-v3_1/stages.json against 盟约's cells.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeMirror, sourceOfProfile, SOURCES } from '../tools/versions/sources.mjs';
import { cannonDistance, composeRegulationStage, placeRegulationTemplate, regulationArena, TEMPLATE_OFFSETS } from '../tools/versions/layouts.mjs';
import { loadProfile, pinnedShaOf } from '../tools/versions/profiles.mjs';
import { measuredEnemyScale } from '../tools/versions/enemy-scale.mjs';
import v31 from '../tools/versions/act3autochess-v3_1.mjs';
import v311 from '../tools/versions/act3autochess-v3_1_1.mjs';
import v312 from '../tools/versions/act3autochess-v3_1_2.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (...p) => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));

function effectTable(effects) {
  const effectBuffInfoDataDict = {};
  for (const id of Object.keys(effects).filter((key) => key.startsWith('aceffect_enemy_'))) {
    effectBuffInfoDataDict[id] = effects[id].buffs.map((b) => ({ key: b.key, blackboard: [
      ...Object.entries(b.bb).map(([key, value]) => ({ key, value })),
      ...Object.entries(b.bbStr).map(([key, valueStr]) => ({ key, valueStr })),
    ] }));
  }
  return { effectBuffInfoDataDict };
}

test('round HP follows each buff exclusion list when folding an observed effect sequence', () => {
  const effects = readJson('data/versions/act3autochess-v3_1_1/effects.json');
  const schedule = ['2', '11', '38'].map((n) => 'aceffect_enemy_' + n);
  const rows = measuredEnemyScale(effectTable(effects), schedule);
  assert.deepEqual(rows.map((r) => r.hp), [1.08, 1.296, 1.62]);
  assert.deepEqual(rows.map((r) => r.supplyHp), [1.08, 1.08, 1.35]);
  for (const r of rows) {
    const excluded = effects[r.excludeEffect].buffs[0].bbStr.enemy_exclude.split('|');
    assert.ok(excluded.includes('enemy_9038_achest'));
    assert.ok(!excluded.includes('enemy_9016_acstmr'));
  }
  assert.equal(rows[2].atk, 1.1);
});

test('replaying the shipped co-op effect sequences reproduces each version’s generated rows', () => {
  for (const profile of [v31, v311, v312]) {
    const dir = 'data/versions/' + profile.id.replace('@', '-').toLowerCase();
    const act = effectTable(readJson(dir, 'effects.json'));
    const { modes } = readJson(dir, 'config.json');
    for (const [mode, schedule] of Object.entries(profile.config.enemyRoundEffects)) {
      const rows = measuredEnemyScale(act, schedule);
      rows.forEach((row, i) => assert.deepEqual(row, modes[mode].enemyScale[i + 1], profile.id + ' ' + mode + ' R' + (i + 1)));
    }
  }
});

test('official per-form equipment slot counts survive the regulation build', {
  skip: !existsSync(join(ROOT, '.cache/gamedata@6f63c14e27b847ef74b53b00fe51fc322b3cd7ff/excel/activity_table.json')) && 'pinned official activity table is not installed',
}, () => {
  const act = readJson('.cache/gamedata@6f63c14e27b847ef74b53b00fe51fc322b3cd7ff/excel/activity_table.json').activity.AUTOCHESS.act3autochess.V3_1;
  const chess = readJson('data/versions/act3autochess-v3_1/chess.json');
  for (const [id, rec] of Object.entries(chess)) assert.equal(rec.equipSlotNum ?? 2, act.charChessDataDict[id].equipSlotNum, id);
  assert.equal(chess.chess_char_5_22_a.equipSlotNum, 4);
  assert.equal(chess.chess_char_5_22_b.equipSlotNum, 6);
  assert.deepEqual(Object.values(chess).filter(c => c.recruitTierExempt).map(c => c.chessId), ['chess_char_5_22_a', 'chess_char_5_22_b']);
});

test('normalizeMirror: an empty {} becomes [] / null / stays {} by the key, its table siblings and the reference', () => {
  const mirror = {
    table: { a: { list: [1], dict: { k: 1 } }, b: { list: {}, dict: {} } },              // the key elsewhere decides
    effectBuffInfoDataDict: { e1: [{ key: 'x' }], e2: [{ key: 'y' }], e3: {} },           // an id table: siblings decide
    effectInfoDataDict: { e3: { name: 'n' } },                                           // the same id, an object here
    level: { runes: {}, checkpoints: {} },                                               // the reference decides
    holder: { someDict: {}, n: 1 },                                                       // a …Dict name stays an object
    mixed: { a: [1], b: { k: 1 }, mystery: {} },                                         // nothing decides
  };
  const ref = { level: { runes: null, checkpoints: [] } };
  const { obj, unresolved } = normalizeMirror('excel/activity_table.json', mirror, [ref]);
  assert.deepEqual(obj.table.b, { list: [], dict: {} });
  assert.deepEqual(obj.effectBuffInfoDataDict.e3, []);
  assert.deepEqual(obj.effectInfoDataDict.e3, { name: 'n' });
  assert.equal(obj.level.runes, null);
  assert.deepEqual(obj.level.checkpoints, []);
  assert.deepEqual(obj.holder.someDict, {});
  assert.deepEqual(obj.mixed.mystery, {});
  assert.deepEqual(unresolved, ['mixed.mystery']);
});

test('normalizeMirror: the mirror\'s enemy_database { id: levels } becomes { enemies: [{ Key, Value }] }', () => {
  const { obj } = normalizeMirror('levels/enemydata/enemy_database.json', { enemy_1: [{ level: 0, enemyData: {} }] });
  assert.deepEqual(obj, { enemies: [{ Key: 'enemy_1', Value: [{ level: 0, enemyData: {} }] }] });
});

test('the 规程 profile reads Kengxxiao (6f63c14e, CN data 79.2.0) with the regulation layout; the ArknightsAssets mirror stays available', async () => {
  const { profile } = await loadProfile('act3autochess@V3_1');
  assert.deepEqual(profile.section, ['AUTOCHESS', 'act3autochess', 'V3_1']);
  assert.equal(profile.layout, 'regulation');
  assert.equal(sourceOfProfile(profile).mirror, false);
  assert.equal(pinnedShaOf(profile, 'excel/activity_table.json'), '6f63c14e27b847ef74b53b00fe51fc322b3cd7ff');
  assert.equal(sourceOfProfile((await loadProfile('act2autochess')).profile).mirror, false);
  // the mirror a profile may still name (`source: 'arknightsassets'`) when Kengxxiao lags behind a new season
  const aa = sourceOfProfile({ source: 'arknightsassets' });
  assert.equal(aa, SOURCES.arknightsassets);
  assert.equal(aa.mirror, true);
  assert.equal(aa.cacheTag('abc'), 'aa-abc');
  assert.match(aa.url('abc'), /ArknightsAssets\/ArknightsGamedata\/abc\/cn\/gamedata\/$/);
});

/** A level of the given rows (top first, one char per cell) with one tile per char. */
function levelOf(rows, extra = {}) {
  const keys = { x: 'tile_forbidden', '=': 'tile_road', S: 'tile_start', E: 'tile_end' };
  const chars = [...new Set(rows.join(''))];
  const tiles = chars.map((c) => ({ tileKey: keys[c] ?? 'tile_floor', passableMask: c === 'x' ? 'FLY_ONLY' : 'ALL', blackboard: [] }));
  return { levelId: 'test', mapData: { map: rows.map((r) => [...r].map((c) => chars.indexOf(c))), tiles }, ...extra };
}
const glyphAt = (lv, r, c) => lv.mapData.tiles[lv.mapData.map[lv.mapData.map.length - 1 - r][c]].tileKey;

test('placeRegulationTemplate: a 5×9 normal round lands on the left road half (rows 9–12, cols 2–10) with its routes', () => {
  const lv = levelOf(['xxxxxxxxx', 'x=======S', 'x=======x', 'x=======x', 'E=======S'],
    { routes: [{ startPosition: { row: 0, col: 8 }, endPosition: { row: 0, col: 0 }, checkpoints: [{ position: { row: 3, col: 8 } }] }] });
  const out = placeRegulationTemplate(lv);
  assert.equal(out.mapData.map.length, 19);
  assert.equal(out.mapData.map[0].length, 21);
  assert.equal(glyphAt(out, 9, 2), 'tile_end');
  assert.equal(glyphAt(out, 9, 10), 'tile_start');
  assert.equal(glyphAt(out, 12, 10), 'tile_start');
  assert.deepEqual(out.routes[0].startPosition, { row: 9, col: 10 });
  assert.deepEqual(out.routes[0].endPosition, { row: 9, col: 2 });
  assert.deepEqual(out.routes[0].checkpoints[0].position, { row: 12, col: 10 });
  assert.deepEqual(lv.routes[0].startPosition, { row: 0, col: 8 }, 'the input is not changed');
  assert.deepEqual(Object.keys(TEMPLATE_OFFSETS).sort(), ['5x17', '5x9', '6x17']);
  assert.throws(() => placeRegulationTemplate(levelOf(['xx', 'xx'])), /no known place/);
});

// the 盟约 cells every 规程 stage must keep: gates S, objectives E, teleport exits O, hand slots a, temp/equipment slots A
const KEY_GLYPHS = ['S', 'E', 'O', 'a', 'A'];
const cellsOf = (rows, g) => rows.flatMap((line, r) => [...line].map((x, c) => (x === g ? `${r},${c}` : null)).filter(Boolean)).sort();

test('data/versions/act3autochess-v3_1: every stage keeps 盟约\'s gates, objectives, exits, hand and temp rows', () => {
  const dir = join(ROOT, 'data', 'versions', 'act3autochess-v3_1');
  if (!existsSync(join(dir, 'stages.json'))) return;
  const ours = readJson('data', 'versions', 'act3autochess-v3_1', 'stages.json');
  const covenant = readJson('data', 'stages.json').act2autochess_m01.rows;
  const stages = Object.entries(ours).filter(([id]) => !id.includes('escaped'));
  assert.equal(stages.length, 10);
  for (const [id, s] of stages) {
    assert.deepEqual(s.size, [19, 21], id);
    for (const g of KEY_GLYPHS) assert.deepEqual(cellsOf(s.rows, g), cellsOf(covenant, g), `${id} ${g}`);
    // 盟约's own board has a teleport entrance at (8,11) for nothing a 规程 field has; the boss field's two match
    assert.deepEqual(cellsOf(s.rows, 'I'), cellsOf(covenant, 'I').filter((p) => p !== '8,11'), `${id} I`);
  }
});

test('composeRegulationStage: the cached 战场 m01 pieces give the built rows (skipped without the gamedata cache)', async () => {
  const { profile } = await loadProfile('act3autochess@V3_1');
  const base = join(ROOT, '.cache', `gamedata@${sourceOfProfile(profile).cacheTag(profile.pins.default)}`, 'levels', 'activities', 'act3autochess');
  if (!existsSync(join(base, 'level_act3autochess_m01', 'level_act3autochess_m01_sub_01.json'))) return;
  const read = (f) => JSON.parse(readFileSync(join(base, f), 'utf8'));
  const pieces = [1, 2, 3].map((n) => read(`level_act3autochess_m01/level_act3autochess_m01_sub_0${n}.json`));
  const out = composeRegulationStage(read('level_act3autochess_m01.json'), pieces);
  assert.equal(out.mapData.map.length, 19);
  assert.equal(glyphAt(out, 9, 2), 'tile_end');
  assert.equal(glyphAt(out, 7, 0), 'tile_achand');
  assert.ok(out.mapData.tiles[out.mapData.map[18 - 7][0]].blackboard.some((b) => b.key === 'isValidHand'), 'hand row marked');
  assert.equal(glyphAt(out, 8, 4), 'tile_acbag', 'the equipment row where 盟约 has its temp row');
  assert.throws(() => composeRegulationStage(read('level_act3autochess_m01.json'), [pieces[1], pieces[0], pieces[2]]), /sub_01 is 6x21/);
});

test('regulationArena: the cached 战场 m01 level holds its pieces at the official rects, nothing outside them (skipped without the gamedata cache)', async () => {
  const { profile } = await loadProfile('act3autochess@V3_1');
  const base = join(ROOT, '.cache', `gamedata@${sourceOfProfile(profile).cacheTag(profile.pins.default)}`, 'levels', 'activities', 'act3autochess');
  if (!existsSync(join(base, 'level_act3autochess_m01', 'level_act3autochess_m01_sub_01.json'))) return;
  const read = (f) => JSON.parse(readFileSync(join(base, f), 'utf8'));
  const pieces = [1, 2, 3].map((n) => read(`level_act3autochess_m01/level_act3autochess_m01_sub_0${n}.json`));
  const main = read('level_act3autochess_m01.json');
  const { level, regions } = regulationArena(main, pieces);
  assert.deepEqual(regions.map((r) => [r.id, r.role, r.piece, r.rect, r.field, r.ownerSeat ?? r.side]), [
    [0, 'player', 1, [0, 6, 0, 19], { dr: 7, dc: 0 }, 0], [1, 'player', 1, [0, 6, 35, 54], { dr: 7, dc: 0 }, 1],
    [2, 'unite', 2, [8, 13, 17, 37], { dr: 8, dc: 0 }, undefined], [3, 'boss', 3, [15, 27, 0, 20], { dr: 0, dc: 0 }, 'L'],
    [4, 'boss', 3, [15, 27, 34, 54], { dr: 0, dc: 0 }, 'R'], [5, 'player', 1, [29, 35, 0, 19], { dr: 7, dc: 0 }, 2],
    [6, 'player', 1, [29, 35, 35, 54], { dr: 7, dc: 0 }, 3],
  ]);
  assert.equal(level.mapData.map.length, 36);
  assert.equal(level.mapData.map[0].length, 55);
  // pieces given in the wrong order are not where the level has them
  assert.throws(() => regulationArena(main, [pieces[1], pieces[0], pieces[2]]), /holds sub_01 1 times, expected 4/);
});

test('data/versions/act3autochess-v3_1: regulation bond rule and editable counts (owner 2026-11-09; recordings 2026-11-12: co-op 标准 0 core, 险境+ 5 core, add-ons 5 / 2)', () => {
  const dir = join(ROOT, 'data', 'versions', 'act3autochess-v3_1');
  if (!existsSync(join(dir, 'config.json'))) return;
  const { bans, version } = readJson('data', 'versions', 'act3autochess-v3_1', 'config.json');
  assert.equal(version.rules.bondDraw, 'regulation');
  for (const d of ['NORMAL', 'HARD', 'ABYSS']) assert.deepEqual(bans[d], { core: 5, addon: 5 }, d);
  for (const d of ['FUNNY', 'FAST']) assert.deepEqual(bans[d], { core: 0, addon: 2 }, d);
  assert.deepEqual(bans.TRAINING, { core: 0, addon: 0 });
  assert.deepEqual(readJson('data', 'config.json').bans.ABYSS, { core: 3, addon: 4 }, '盟约 keeps its draw');
});

test('data/versions/act3autochess-v3_1: strategies keep the official bandType and the bond relateBondList names', () => {
  const bands = readJson('data/versions/act3autochess-v3_1/bands.json');
  const list = Object.values(bands);
  assert.equal(list.filter((b) => b.bandType === 'GENERAL').length, 44);
  assert.equal(list.filter((b) => b.bandType === 'BONDRELEVANT').length, 17);
  // these four name their bond only in relateBondList (no <bond> in the text, no bond id in the blackboards)
  for (const [id, bond] of [['band_egir', 'egirShip'], ['band_kjerag2', 'kjeragShip'], ['band_siracusa', 'siracusaShip'], ['band_iberia', 'iberiaShip']]) {
    assert.deepEqual(bands[id].bondIds, [bond], id);
  }
  assert.ok(list.filter((b) => b.bandType === 'BONDRELEVANT').every((b) => b.bondIds.length === 1), 'every 盟约型策略 has its bond');
  assert.ok(list.every((b) => !('relateBondIds' in b)), 'relateBondList is folded into bondIds');
  // the default data has no bandType (older seasons keep their exact shape)
  const def = readJson('data/bands.json');
  assert.ok(Object.values(def).every((b) => !('bandType' in b)));
});

test('cannon distance comes from the unlocked talent range rather than a level formula', () => {
  const ctx = {
    charTable: {
      trap_196_cnnon: {
        talents: [
          {
            candidates: [
              { prefabKey: 'EnemyCannon00', unlockCondition: { phase: 'PHASE_0', level: 1 }, rangeId: 'test-a' },
              { prefabKey: 'EnemyCannon00', unlockCondition: { phase: 'PHASE_0', level: 2 }, rangeId: 'test-b' },
            ],
          },
        ],
      },
    },
    rangeTable: {
      'test-a': {
        grids: [
          { row: 0, col: 0 },
          { row: 0, col: 7 },
        ],
      },
      'test-b': {
        grids: [
          { row: 0, col: 0 },
          { row: 0, col: 9 },
        ],
      },
    },
  };
  assert.equal(cannonDistance(ctx, 1), 7);
  assert.equal(cannonDistance(ctx, 2), 9);
});
