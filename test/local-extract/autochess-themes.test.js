// Official in-match theme packs: pure rules only. No Unity bundle and no official art.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TOOL = path.join(ROOT, 'tools/local-extract');
const PY = ['python3', 'python'].find((bin) => spawnSync(bin, ['--version']).status === 0);

function py(code) {
  const src = `import sys, json
sys.path.insert(0, ${JSON.stringify(TOOL)})
import autochess_themes as t
${code}`;
  const r = spawnSync(PY, ['-I', '-B', '-c', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const COLORS = {
  garrisonIconColor1: '#FFFFFF33', garrisonIconColor2: '#FFFFFF33', garrisonIconColor3: '#FFFFFF33',
  bondColor: '#B7B7B7', bondIconColor: '#031712', chessNameColor: '#FFFFFF',
  saleColor1: '#FFBA00', saleColor2: '#3A2D0A', destroyColor1: '#DC3B3B', destroyColor2: '#290808',
  countdownHintColor: '#FF0000', obIconColor: '#00FFC4', skinDarkColor: '#00FFC4', skinLightColor: '#00FFC4',
};

describe('autochess theme pack rules (no UnityPy)', { skip: !PY && 'no python3' }, () => {
  test('the [ASSUMED] top-bar offsets are valid theme data', () => {
    const out = py(`import offsets as o
meta = {'name': 'Ursus'}
themes = {}
for theme_id, offsets in o.THEME_OFFSETS.items():
    doc = t.build_theme(dict(meta, id=theme_id), ${JSON.stringify(COLORS)}, {}, {}, {}, offsets=offsets)
    themes[theme_id] = {'offsets': doc.get('offsets'), 'errors': t.theme_errors(doc)}
base = t.build_theme(dict(meta, id='ac_n_iron'), ${JSON.stringify(COLORS)}, {}, {}, {}, offsets={'right': {'x': 2}})
def errors(offsets):
    doc = dict(base)
    doc['offsets'] = offsets
    return t.theme_errors(doc)
print(json.dumps({
  'themes': themes,
  'plain': 'offsets' in t.build_theme(dict(meta, id='ac_n_iron'), ${JSON.stringify(COLORS)}, {}, {}, {}, offsets=None),
  'bounds': [errors({'right': {'x': 2}}), errors({'right': {'y': -2}}), errors({'center': {'x': 0}})],
  'range': [errors({'right': {'x': 2.01}}), errors({'right': {'y': -2.01}})],
  'types': [errors({'right': {'x': True}}), errors({'right': {'y': float('nan')}}), errors({'right': {'x': float('inf')}}), errors({'right': {'x': '1'}})],
  'shape': [errors({'other': {}}), errors({'right': {'z': 0}}), errors({'right': []})],
  'wired': t.THEME_OFFSETS is o.THEME_OFFSETS,
}))`);
    assert.equal(out.wired, true);
    assert.equal(out.plain, false, 'a theme without offsets writes no offsets key');
    for (const id of ['ac_n_iron', 'ac_s_closur']) assert.ok(out.themes[id], `${id}: present`);
    for (const [name, theme] of Object.entries(out.themes)) {
      assert.deepEqual(theme.errors, [], `${name}: valid`);
      const offsets = theme.offsets;
      assert.ok(offsets && typeof offsets === 'object', `${name}: offsets present`);
      const points = Object.entries(offsets);
      assert.ok(points.length > 0, `${name}: at least one group`);
      for (const [group, point] of points) {
        assert.ok(group === 'center' || group === 'right', `${name}: ${group}`);
        assert.ok(point && typeof point === 'object' && Object.keys(point).length > 0, `${name}.${group}: at least one axis`);
        for (const axis of Object.keys(point)) assert.ok(axis === 'x' || axis === 'y', `${name}.${group}.${axis}`);
      }
    }
    assert.deepEqual(out.bounds, [[], [], []], '±2rem and zero are in range');
    assert.deepEqual(out.range, [['offsets'], ['offsets']], 'past ±2rem is refused');
    for (const errors of out.types) assert.deepEqual(errors, ['offsets'], 'a bool, NaN, Inf or a string is refused');
    for (const errors of out.shape) assert.deepEqual(errors, ['offsets'], 'an unknown group, axis or a non-object point is refused');
  });

  test('Unity border (left, bottom, right, top) becomes a 9-slice [top, right, bottom, left]', () => {
    const out = py(`print(json.dumps({
      'countdown': t.border_slice((132, 0, 40, 0)),
      'dict': t.border_slice({'x': 132, 'y': 0, 'z': 40, 'w': 0}),
      'zero': t.border_slice((0, 0, 0, 0)),
      'near': t.border_slice((0.0001, 0, 0, 0)),
      'frame': t.border_slice((20, 20, 20, 20)),
    }))`);
    assert.deepEqual(out.countdown, [0, 40, 0, 132]);
    assert.deepEqual(out.dict, [0, 40, 0, 132]);
    assert.equal(out.zero, null);
    assert.equal(out.near, null);
    assert.deepEqual(out.frame, [20, 20, 20, 20]);
  });

  test('a slot is restyled only when its asset belongs to that theme', () => {
    const out = py(`base = {'color': '#02140FFF', 'fontSize': 19, 'size': {'x': 23.708, 'y': 31.821}, 'pos': {'x': 11.854, 'y': 2.5894}}
same = {'color': '#02140fff', 'fontSize': 19, 'size': {'y': 31.821, 'x': 23.708}, 'pos': {'x': 11.854, 'y': 2.589}}
moved = {'size': {'x': 580, 'y': 97}, 'pos': {'x': -116, 'y': 0}}
origin = {'size': {'x': 580, 'y': 97}, 'pos': {'x': 0, 'y': 0}}
own = {'prefab': 'UI/AutoChess/AutoChessVariantSkin/[UC]ac_n_iron/Prefabs/panel_countdown'}
borrowed = {'prefab': 'UI/AutoChess/AutoChessVariantSkin/[UC]ac_n_initial/Prefabs/panel_countdown'}
print(json.dumps({
  'ironOwn': t.slot_restyled('ac_n_iron', own, borrowed),
  'ironBorrowed': t.slot_restyled('ac_n_iron', borrowed, borrowed),
  'initialOwn': t.slot_restyled('ac_n_initial', borrowed, None),
  'sameText': t.slot_restyled('ac_n_iron', same, base),
  'changedText': t.slot_restyled('ac_s_closur', {'color': '#000000FF', 'fontSize': 19}, base),
  'defaultText': t.slot_restyled('ac_n_initial', base, None),
  'movedTip': t.slot_restyled('ac_n_iron', moved, origin),
}))`);
    assert.equal(out.ironOwn, true);
    assert.equal(out.ironBorrowed, false);
    assert.equal(out.initialOwn, true);
    assert.equal(out.sameText, false);
    assert.equal(out.changedText, true);
    assert.equal(out.defaultText, true);
    assert.equal(out.movedTip, true);
  });

  test('banner numbers and voice triggers follow the official tables', () => {
    const out = py(`rows = [
  {'sortId': 2, 'voiceId': 'CN_002', 'placeType': 'AUTOCHESS_GAME_START'},
  {'sortId': 1, 'voiceId': 'CN_001', 'placeType': 'AUTOCHESS_GAME_START'},
  {'sortId': 16, 'voiceId': 'CN_018', 'placeType': 'AUTOCHESS_COUNTDOWN'},
  {'sortId': 19, 'voiceId': 'CN_099', 'placeType': 'AUTOCHESS_FREEZE'},
]
print(json.dumps({
  'start': t.banner_key('effct_initial_9'),
  'rest': t.banner_key('effct_iron_4'),
  'boss': t.banner_key('effct_closur_8'),
  'unknown': t.banner_key('effct_initial'),
  'empty': t.banner_key(''),
  'voice': t.voice_groups(rows, {'cn_001', 'cn_002', 'cn_018'}),
  'closur': t.voice_rows_for('ac_s_closur', {'ac_n_iron': rows})[1],
  'closurN': len(t.voice_rows_for('ac_s_closur', {'ac_n_iron': rows})[0]),
  'iron': t.voice_rows_for('ac_n_iron', {'ac_n_iron': rows})[1],
  'initial': t.voice_rows_for('ac_n_initial', {'ac_n_iron': rows}),
}))`);
    assert.equal(out.start, 'gameStart');
    assert.equal(out.rest, 'rest');
    assert.equal(out.boss, 'bossDamage');
    assert.equal(out.unknown, null);
    assert.equal(out.empty, null);
    assert.deepEqual(out.voice.AUTOCHESS_GAME_START, ['voice/cn_001.mp3', 'voice/cn_002.mp3']);
    assert.deepEqual(out.voice.AUTOCHESS_COUNTDOWN, ['voice/cn_018.mp3']);
    assert.equal(out.voice.AUTOCHESS_FREEZE, undefined);
    assert.equal(out.closur, true);
    assert.equal(out.closurN, 4);
    assert.equal(out.iron, false);
    assert.deepEqual(out.initial, [[], false]);
  });

  test('the main sprite is the background or frame, not a larger decoration', () => {
    const out = py(`nodes = [
  {'name': 'tile', 'sprite': 'goal_round_tile', 'nodeW': 800, 'nodeH': 400, 'w': 800, 'h': 400, 'sliced': False},
  {'name': 'bg', 'sprite': 'goal_bg', 'nodeW': 200, 'nodeH': 80, 'w': 1048, 'h': 296, 'sliced': False},
  {'name': 'glow', 'sprite': 'bg_glow', 'nodeW': 900, 'nodeH': 400, 'w': 900, 'h': 400, 'sliced': True},
]
shop = [
  {'name': 'lock', 'sprite': 'bg_lock', 'nodeW': 400, 'nodeH': 300, 'w': 400, 'h': 300, 'sliced': False},
  {'name': 'open', 'sprite': 'bg_open', 'nodeW': 380, 'nodeH': 280, 'w': 380, 'h': 280, 'sliced': True},
]
count = [
  {'name': 'desc', 'sprite': 'countdown', 'nodeW': 70, 'nodeH': 21, 'w': 70, 'h': 21, 'sliced': False},
  {'name': 'arrow', 'sprite': 'countdown_arrow', 'nodeW': 40, 'nodeH': 20, 'w': 40, 'h': 20, 'sliced': False},
  {'name': 'img_single', 'sprite': 'img_single', 'nodeW': 216, 'nodeH': 87, 'w': 216, 'h': 87, 'sliced': False},
  {'name': 'bg', 'sprite': 'round_countdown_bg', 'nodeW': 322, 'nodeH': 64, 'w': 322, 'h': 64, 'sliced': True, 'slice': [0, 40, 0, 132]},
]
print(json.dumps({
  'start': t.pick_main_sprite(nodes, t.SLOT_SPRITE_HINTS['game_start'])['sprite'],
  'shop': t.pick_main_sprite(shop, t.SLOT_SPRITE_HINTS['shop_main'])['sprite'],
  'count': t.pick_main_sprite(count, t.SLOT_SPRITE_HINTS['countdown'])['sprite'],
  'banner': t.pick_main_sprite(count, ('round_countdown',))['sprite'],
  'ref': t.image_ref('sprites/round_countdown_bg.webp', [0, 40, 0, 132]),
  'plain': t.image_ref('sprites/goal_bg.webp', None),
  'cfg': list(t.parse_skin_config('{"shop_main": {"prefab": "a"}, "skip": 1}').keys()),
}))`);
    assert.equal(out.start, 'goal_bg');
    assert.equal(out.shop, 'bg_open');
    assert.equal(out.count, 'img_single');
    assert.equal(out.banner, 'round_countdown_bg');
    assert.deepEqual(out.ref, { src: 'sprites/round_countdown_bg.webp', slice: [0, 40, 0, 132] });
    assert.equal(out.plain, 'sprites/goal_bg.webp');
    assert.deepEqual(out.cfg, ['shop_main']);
  });

  test('an earlier hint beats a larger sibling, and the HUD plate ignores the boss group', () => {
    const out = py(`ready = [
  {'name': 'bg', 'sprite': 'ready_bg', 'nodeW': 152, 'nodeH': 49, 'w': 48, 'h': 49, 'sliced': True},
  {'name': 'frame', 'sprite': 'ready_frame', 'nodeW': 161, 'nodeH': 57, 'w': 23, 'h': 20, 'sliced': True},
]
iron_ready = [
  {'name': 'bg', 'sprite': 'btn_ready', 'nodeW': 123, 'nodeH': 45, 'w': 123, 'h': 45, 'sliced': False},
  {'name': 'light', 'sprite': 'btn_ready_light', 'nodeW': 133, 'nodeH': 51, 'w': 133, 'h': 51, 'sliced': False},
  {'name': 'bg', 'sprite': 'btn_cancel', 'nodeW': 164, 'nodeH': 77, 'w': 164, 'h': 77, 'sliced': False},
  {'name': 'bg', 'sprite': 'player_bg', 'nodeW': 163, 'nodeH': 41, 'w': 163, 'h': 41, 'sliced': True},
]
iron_shop = [
  {'name': 'bg', 'sprite': 'btn_big_disable', 'nodeW': 226, 'nodeH': 207, 'w': 226, 'h': 207, 'sliced': False},
  {'name': 'bg', 'sprite': 'btn_big_close', 'nodeW': 186, 'nodeH': 207, 'w': 186, 'h': 207, 'sliced': False},
  {'name': 'deco_left', 'sprite': 'back_left', 'nodeW': 863, 'nodeH': 112, 'w': 863, 'h': 112, 'sliced': False},
]
iron_count = [
  {'name': 'bg_back', 'sprite': 'img_back', 'nodeW': 694, 'nodeH': 134, 'w': 694, 'h': 134, 'sliced': False},
  {'name': 'bg_1', 'sprite': 'img_bg_1', 'nodeW': 277, 'nodeH': 151, 'w': 277, 'h': 151, 'sliced': False},
  {'name': 'img_back', 'sprite': 'count_num_back', 'nodeW': 107, 'nodeH': 61, 'w': 107, 'h': 61, 'sliced': False},
  {'name': 'light_last', 'sprite': 'img_light_last', 'nodeW': 353, 'nodeH': 198, 'w': 349, 'h': 194, 'sliced': False},
]
closur_count = [
  {'name': 'bg', 'sprite': 'img_bg', 'nodeW': 240, 'nodeH': 178, 'w': 240, 'h': 178, 'sliced': False},
  {'name': 'img_single', 'sprite': 'img_tv_single', 'nodeW': 71, 'nodeH': 65, 'w': 71, 'h': 65, 'sliced': False},
]
effect = [node for node in iron_count if node['sprite'] != 'img_back']
iron_hud = {'name': 'group_hud', 'children': [
  {'name': 'bg_1', 'rect': {'sizeDelta': [446, 52]}, 'image': {'sprite': 'bg_1', 'w': 446, 'h': 52, 'type': 'simple'}},
  {'name': 'group_boss', 'children': [
    {'name': 'bg', 'rect': {'sizeDelta': [255, 53]}, 'image': {'sprite': 'boss_bg', 'w': 59, 'h': 53, 'type': 'sliced'}},
  ]},
]}
closur_hud = {'name': 'group_hud', 'children': [
  {'name': 'board', 'rect': {'sizeDelta': [656, 84]}, 'image': {'sprite': 'board_main', 'w': 656, 'h': 84, 'type': 'simple'}},
  {'name': 'shadow', 'rect': {'sizeDelta': [1156, 145]}, 'image': {'sprite': 'board_shadow', 'w': 636, 'h': 104, 'type': 'simple'}},
  {'name': 'group_boss', 'children': [
    {'name': 'bg', 'rect': {'sizeDelta': [0, 0]}, 'image': {'sprite': 'boss_window_back_expand', 'w': 332, 'h': 60, 'type': 'sliced'}},
  ]},
]}
book = t.SpriteBook()
book.add({'name': 'bg_1', 'file': 'sprites/bg_1.webp', 'w': 576, 'h': 305})
book.add({'name': 'bg_1', 'file': 'sprites/bg_1_2.webp', 'w': 446, 'h': 52})
print(json.dumps({
  'ready': t.pick_main_sprite(ready, t.SLOT_SPRITE_HINTS['prep_ready'])['sprite'],
  'ironReady': t.pick_main_sprite(iron_ready, t.SLOT_SPRITE_HINTS['prep_ready'])['sprite'],
  'ironShop': t.pick_main_sprite(iron_shop, t.SLOT_SPRITE_HINTS['shop_main'])['sprite'],
  'ironCount': t.pick_main_sprite(iron_count, t.SLOT_SPRITE_HINTS['countdown'])['sprite'],
  'effect': t.pick_main_sprite(effect, t.SLOT_SPRITE_HINTS['countdown_effectchoose'])['sprite'],
  'closurCount': t.pick_main_sprite(closur_count, t.SLOT_SPRITE_HINTS['countdown'])['sprite'],
  'ironHud': t.pick_main_sprite(t.slot_image_nodes('hud_player_info', iron_hud), t.SLOT_SPRITE_HINTS['hud_player_info'])['sprite'],
  'closurHud': t.pick_main_sprite(t.slot_image_nodes('hud_player_info', closur_hud), t.SLOT_SPRITE_HINTS['hud_player_info'])['sprite'],
  'bossKept': t.pick_main_sprite(t.image_nodes(closur_hud), t.SLOT_SPRITE_HINTS['finalAssault'])['sprite'],
  'dup': book.resolve('bg_1', (446, 52))['file'],
  'first': book.resolve('bg_1')['file'],
}))`)
    assert.equal(out.ready, 'ready_bg');
    assert.equal(out.ironReady, 'btn_ready');
    assert.equal(out.ironShop, 'btn_big_close');
    assert.equal(out.ironCount, 'img_back');
    assert.equal(out.effect, 'img_bg_1');
    assert.equal(out.closurCount, 'img_bg');
    assert.equal(out.ironHud, 'bg_1');
    assert.equal(out.closurHud, 'board_main');
    assert.equal(out.bossKept, 'boss_window_back_expand');
    assert.equal(out.dup, 'sprites/bg_1_2.webp');
    assert.equal(out.first, 'sprites/bg_1.webp');
  });

  test('sprite and prefab stems drop suffixes without str.removesuffix (Python 3.8)', () => {
    const out = py(`
book = t.SpriteBook()
book.add({'name': 'plate', 'file': 'sprites/plate.webp', 'w': 8, 'h': 8})
index = {'panel': [('ui/panel', None, 'assets/ui/panel.prefab')]}
slash = chr(92)
print(json.dumps({
  'png': book.resolve('dir' + slash + 'Plate.png')['file'],
  'webp': book.resolve('dir/Plate.webp')['file'],
  'bare': book.resolve('Plate')['file'],
  'both': t.strip_suffix(t.strip_suffix('foo.png.webp', '.png'), '.webp'),
  'pngOnly': t.strip_suffix(t.strip_suffix('foo.png', '.png'), '.webp'),
  'prefab': t.match_prefab(index, 'UI/Panel.prefab')[0],
  'page': t.strip_suffix('Hero.PNG'.lower(), '.png'),
  'keep': t.strip_suffix('hero.skel', '.png'),
}))`);
    assert.equal(out.png, 'sprites/plate.webp');
    assert.equal(out.webp, 'sprites/plate.webp');
    assert.equal(out.bare, 'sprites/plate.webp');
    assert.equal(out.both, 'foo.png', 'only the trailing suffix goes, same as chained removesuffix');
    assert.equal(out.pngOnly, 'foo');
    assert.equal(out.prefab, 'ui/panel');
    assert.equal(out.page, 'hero');
    assert.equal(out.keep, 'hero.skel');
  });

  test('a tight mesh is placed back inside the sprite rect from the bottom-left offset', () => {
    const out = py(`print(json.dumps({
  'ready': t.tight_origin(164, 77, 148, 59, 8.076, 11.076),
  'same': t.tight_origin(48, 49, 48, 49, 0, 0),
  'overflow': t.tight_origin(10, 10, 8, 8, 4, 1),
  'bad': t.tight_origin(None, 10, 1, 1, 0, 0),
}))`);
    assert.deepEqual(out.ready, [164, 77, 8, 7]);
    assert.deepEqual(out.same, [48, 49, 0, 0]);
    assert.equal(out.overflow, null);
    assert.equal(out.bad, null);
  });

  test('theme.json has exactly the spTheme 1 keys, 14 colours, and image refs', () => {
    const out = py(`colors = ${JSON.stringify(COLORS)}
doc = t.build_theme({'id': 'ac_n_iron', 'name': '乌萨斯齐心团', 'description': 'desc', 'version': '79.2.0'}, colors, {
  'shop_main': 'sprites/bg_open.webp',
  'countdown': {'src': 'sprites/round_countdown_bg.webp', 'slice': [0, 40, 0, 132]},
}, {'gameStart': 'sprites/goal_bg.webp'}, {'AUTOCHESS_GAME_START': ['voice/cn_001.mp3']})
extra = dict(doc)
extra['note'] = 'no'
short = dict(doc)
short['colors'] = {'bondColor': '#FFFFFF'}
print(json.dumps({
  'errors': t.theme_errors(doc),
  'keys': list(doc.keys()),
  'extra': t.theme_errors(extra),
  'short': t.theme_errors(short),
  'sp': doc['spTheme'],
  'author': doc['author'],
  'nColors': len(doc['colors']),
}))`);
    assert.deepEqual(out.errors, []);
    assert.deepEqual(out.keys, [
      'spTheme', 'id', 'name', 'author', 'version', 'description',
      'thumbnail', 'preview', 'colors', 'images', 'banners', 'voice',
    ]);
    assert.equal(out.sp, 1);
    assert.equal(out.author, 'Hypergryph (official)');
    assert.equal(out.nColors, 14);
    assert.ok(out.extra.some((line) => line.startsWith('extra keys')));
    assert.ok(out.short.includes('colors'));
  });

  test('every dub the client holds is listed in theme.json voiceLangs, with the Chinese rows and clip names', () => {
    const out = py(`colors = ${JSON.stringify(COLORS)}
rows = [
  {'sortId': 1, 'voiceId': 'CN_001', 'placeType': 'AUTOCHESS_GAME_START'},
  {'sortId': 2, 'voiceId': 'CN_002', 'placeType': 'AUTOCHESS_GAME_START'},
  {'sortId': 19, 'voiceId': 'CN_021', 'placeType': 'AUTOCHESS_FREEZE'},
]
meta = {'id': 'ac_s_closur', 'name': 'x', 'description': 'd', 'version': '79.2.0'}
voice = t.voice_groups(rows, {'cn_001', 'cn_002', 'cn_021'})
langs = t.dub_groups(rows, {'kr': {'cn_021': 'voice/kr/cn_021.mp3'}, 'jp': {'cn_001': 'voice/jp/cn_001.mp3', 'cn_021': 'voice/jp/cn_021.mp3'}, 'en': {}, 'de': {'cn_001': 'x'}})
doc = t.build_theme(meta, colors, {}, {}, voice, langs)
plain = t.build_theme(meta, colors, {}, {}, voice, t.dub_groups(rows, {}))
bad_prefix = dict(doc, voiceLangs={'jp': {'AUTOCHESS_GAME_START': ['voice/cn_001.mp3']}})
bad_dub = dict(doc, voiceLangs={'de': {'AUTOCHESS_GAME_START': ['voice/de/cn_001.mp3']}})
print(json.dumps({
  'dubs': [d for d, _ in t.VOICE_DUBS],
  'folders': dict(t.VOICE_DUBS),
  'langs': langs,
  'keys': list(doc.keys()),
  'plainKeys': list(plain.keys()),
  'errors': t.theme_errors(doc),
  'badPrefix': t.theme_errors(bad_prefix),
  'badDub': t.theme_errors(bad_dub),
}))`);
    assert.deepEqual(out.dubs, ['jp', 'en', 'kr'], 'the 语音语言 values other than 中文');
    assert.deepEqual(out.folders, { jp: 'voice', en: 'voice_en', kr: 'voice_kr' }, 'the operators\' AssetBundle folders');
    assert.deepEqual(out.langs, {
      jp: { AUTOCHESS_GAME_START: ['voice/jp/cn_001.mp3'], AUTOCHESS_FREEZE: ['voice/jp/cn_021.mp3'] },
      kr: { AUTOCHESS_FREEZE: ['voice/kr/cn_021.mp3'] },
    }, 'dub order, trigger order and the clip names of the Chinese rows; no file, no dub; an unknown folder is not a dub');
    assert.deepEqual(out.keys.slice(-2), ['voice', 'voiceLangs']);
    assert.ok(!out.plainKeys.includes('voiceLangs'), 'a theme with the Chinese lines alone writes the same theme.json as before');
    assert.deepEqual(out.errors, []);
    assert.deepEqual(out.badPrefix, ['voiceLangs']);
    assert.deepEqual(out.badDub, ['voiceLangs']);
  });

  test('bundle names are matched without the 2.8 Windows client\'s content hash', () => {
    const out = py(`import tempfile, pathlib
with tempfile.TemporaryDirectory() as tmp:
    root = pathlib.Path(tmp)
    for rel in ['audio/sound_beta_2/voice_cn/ac_s_closur.1a2b3c.ab', 'audio/sound_beta_2/voice/ac_s_closur.4d5e6f.ab',
                'audio/sound_beta_2/voice_kr/ac_s_closur.ab', 'audio/autochess_skin_se/ac_n_iron.03c094.ab',
                'ui/autochess/autochessvariantskin/[uc]ac_s_closur.759d59.ab', 'other/name.1234567.ab']:
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'')
    index = t._index_bundles([root])
    def found(suffix):
        hit = t._find_ending(index, suffix)
        return hit.relative_to(root).as_posix() if hit else None
    print(json.dumps({
      'key': [t.bundle_key('UI/AutoChess/AutoChessVariantSkin/[UC]ac_s_closur.759D59.ab'), t.bundle_key('voice/ac_s_closur.ab'),
              t.bundle_key('a/name.1234567.ab'), t.bundle_key('a/cafe12.ab')],
      'cn': found('voice_cn/ac_s_closur.ab'),
      'jp': found('voice/ac_s_closur.ab'),
      'en': found('voice_en/ac_s_closur.ab'),
      'kr': found('voice_kr/ac_s_closur.ab'),
      'iron': found('audio/autochess_skin_se/ac_n_iron.ab'),
      'theme': found('autochessvariantskin/[uc]ac_s_closur.ab'),
      'seven': found('other/name.1234567.ab'),
    }))`);
    assert.deepEqual(out.key, [
      'ui/autochess/autochessvariantskin/[uc]ac_s_closur.ab', 'voice/ac_s_closur.ab', 'a/name.1234567.ab', 'a/cafe12.ab',
    ], 'only `.<6 hex>` right before `.ab` is the hash');
    assert.equal(out.cn, 'audio/sound_beta_2/voice_cn/ac_s_closur.1a2b3c.ab');
    assert.equal(out.jp, 'audio/sound_beta_2/voice/ac_s_closur.4d5e6f.ab', 'voice/ is the Japanese folder, not voice_cn/');
    assert.equal(out.en, null);
    assert.equal(out.kr, 'audio/sound_beta_2/voice_kr/ac_s_closur.ab', 'a plain name (iOS, a backup) still matches');
    assert.equal(out.iron, 'audio/autochess_skin_se/ac_n_iron.03c094.ab');
    assert.equal(out.theme, 'ui/autochess/autochessvariantskin/[uc]ac_s_closur.759d59.ab');
    assert.equal(out.seven, 'other/name.1234567.ab');
  });

  test('hub slots, the funds character, and a shop row that is not the end card', () => {
    const out = py(`
def node(name, sprite, w, h, path):
    return {'name': name, 'path': path, 'sprite': sprite, 'w': w, 'h': h, 'nodeW': w, 'nodeH': h, 'sliced': False}
shop = {'name': 'panel_shop_main', 'children': [
    {'name': 'state_able', 'children': [
        {'name': 'btn_open', 'children': [
            {'name': 'bg', 'rect': {'sizeDelta': [195, 212]}, 'image': {'sprite': 'bg_open', 'w': 195, 'h': 212, 'type': 'simple'}},
            {'name': 'char', 'rect': {'sizeDelta': [127, 157]}, 'image': {'sprite': 'char', 'w': 127, 'h': 157, 'type': 'simple'}},
        ]},
    ]},
    {'name': 'state_unfold', 'children': [
        {'name': 'group_bg', 'children': [
            {'name': 'bg', 'rect': {'sizeDelta': [192, 213]}, 'image': {'sprite': 'bg_close', 'w': 192, 'h': 213, 'type': 'simple'}},
            {'name': 'char', 'rect': {'sizeDelta': [127, 157]}, 'image': {'sprite': 'char', 'w': 127, 'h': 157, 'type': 'simple'}},
            {'name': 'deco_left', 'rect': {'sizeDelta': [863, 112]}, 'image': {'sprite': 'back_left', 'w': 863, 'h': 112, 'type': 'simple'}},
            {'name': 'bg_shadow', 'rect': {'sizeDelta': [24, 351]}, 'image': {'sprite': 'shadow_total', 'w': 24, 'h': 351, 'type': 'simple'}},
        ]},
    ]},
]}
wide = {'name': 'panel', 'children': [
    {'name': 'plate', 'rect': {'sizeDelta': [900, 180]}, 'image': {'sprite': 'shop_plate', 'w': 900, 'h': 180, 'type': 'simple'}},
]}
hubs = {
    'chess_frame_hub': [
        {'key': 'chess_frame_normal', 'sprite': 'chess_frame_normal'},
        {'key': 'chess_frame_level_five', 'sprite': 'chess_frame_level_five'},
        {'key': 'chess_frame_level_six', 'sprite': 'chess_frame_level_six'},
    ],
    'chess_level_icon_hub': [{'key': f'chess_level_icon_{i}', 'sprite': f'chess_level_icon_{i}'} for i in range(0, 7)],
    'player_detail_shop_level_hub': [{'key': f'shop_level_{i}', 'sprite': f'shop_level_{i}'} for i in range(1, 7)],
    'shop_level_text_hub': [{'key': 'lv_1', 'sprite': 'lv_1'}],
}
def resolve(sprite, size=None):
    return f'sprites/{sprite}.webp'
images = {'shop_main': 'sprites/bg_open.webp'}
plate = t.settle_shop_main(images, shop, resolve)
images_wide = {}
wide_plate = t.settle_shop_main(images_wide, wide, resolve)
portrait = t.shop_character(shop, [], resolve)
spine = t.shop_character(None, [{
    'files': ['spine/trap.skel', 'spine/trap.atlas', 'spine/trap.png'],
    'animations': ['Default', 'Idle', 'Interact'],
    'voiceAnims': {'CN_001': 'Interact', 'CN_099': 'Missing'},
}], resolve, {'CN_001': 'Interact', 'CN_099': 'Missing'})
mapped = t.hub_image_map(hubs, lambda sprite: resolve(sprite))
char_doc = dict(t.build_theme({'id': 'ac_n_iron', 'name': 'n', 'description': 'd', 'version': '79.2.0'}, ${JSON.stringify(COLORS)}, {}, {}, {}))
char_doc['character'] = portrait
bad = dict(char_doc)
bad['character'] = {'image': 'a.webp', 'spine': {'skel': 's.skel'}}
print(json.dumps({
    'plate': plate,
    'shop': images.get('shop_main'),
    'wide': images_wide.get('shop_main'),
    'wideName': None if wide_plate is None else wide_plate.get('sprite'),
    'portrait': portrait,
    'spine': spine,
    'icon0': 'chess_level_icon_0' in mapped,
    'icon1': mapped.get('chess_level_icon_1'),
    'frame': mapped.get('chess_frame_level_five'),
    'level': mapped.get('shop_level_6'),
    'text': 'lv_1' in mapped or 'shop_level_text_hub' in mapped,
    'ok': t.theme_errors(char_doc),
    'bad': t.theme_errors(bad),
    'keys': 'character' in t.build_theme({'id': 'ac_n_iron', 'name': 'n', 'description': '', 'version': '1'}, ${JSON.stringify(COLORS)}, {}, {}, {}),
}))`);
    assert.equal(out.plate, null);
    assert.equal(out.shop, null);
    assert.equal(out.wide, 'sprites/shop_plate.webp');
    assert.equal(out.wideName, 'shop_plate');
    assert.equal(out.portrait.image, 'sprites/char.webp');
    assert.equal(out.spine.spine.skel, 'spine/trap.skel');
    assert.equal(out.spine.anims.idle, 'Idle');
    assert.deepEqual(out.spine.anims.voice, { cn_001: 'Interact' });
    assert.equal(out.icon0, false);
    assert.equal(out.icon1, 'sprites/chess_level_icon_1.webp');
    assert.equal(out.frame, 'sprites/chess_frame_level_five.webp');
    assert.equal(out.level, 'sprites/shop_level_6.webp');
    assert.equal(out.text, false);
    assert.deepEqual(out.ok, []);
    assert.ok(out.bad.includes('character'));
    assert.equal(out.keys, false);
  });

  test('--only theme is opt-in and does not join the expected local groups', () => {
    const out = py(`print(json.dumps({
  'full': t.selected_ids([]),
  'none': t.selected_ids(None),
  'all': t.selected_ids(['theme']),
  'plural': t.selected_ids(['themes']),
  'one': t.selected_ids(['theme/ac_n_iron']),
  'two': t.selected_ids(['themes/ac_n_initial', 'theme/ac_s_closur']),
  'other': t.selected_ids(['ui/common']),
  'miss': t.selected_ids(['theme/nope']),
}))`);
    assert.deepEqual(out.full, []);
    assert.deepEqual(out.none, []);
    assert.deepEqual(out.all, ['ac_n_initial', 'ac_n_iron', 'ac_s_closur']);
    assert.deepEqual(out.plural, ['ac_n_initial', 'ac_n_iron', 'ac_s_closur']);
    assert.deepEqual(out.one, ['ac_n_iron']);
    assert.deepEqual(out.two, ['ac_n_initial', 'ac_s_closur']);
    assert.deepEqual(out.other, []);
    assert.deepEqual(out.miss, []);

    const jobs = spawnSync(PY, ['-I', '-B', path.join(TOOL, 'extract.py'), '--print-jobs'], { encoding: 'utf8' });
    assert.equal(jobs.status, 0, jobs.stderr);
    const table = JSON.parse(jobs.stdout);
    assert.equal(table.themes.optIn, true);
    assert.equal(table.themes.spTheme, 1);
    assert.deepEqual(table.themes.ids, ['ac_n_initial', 'ac_n_iron', 'ac_s_closur']);
    assert.ok(!table.expectedGroups.some((group) => group === 'themes' || group.startsWith('themes/')));
  });
});

// ui_components.py: the Unity UI components past Image / Text, as prefabs.json fields (no UnityPy, typetree dicts only)
function pyUi(code) {
  const src = `import sys, json
sys.path.insert(0, ${JSON.stringify(TOOL)})
import ui_components as u
REF = lambda p: (('#%d' % p['m_PathID']) if isinstance(p, dict) and p.get('m_PathID') and not p.get('m_FileID') else None)
${code}`;
  const r = spawnSync(PY, ['-I', '-B', '-c', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe('theme prefab components (ui_components.py)', { skip: !PY && 'no python3' }, () => {
  test('layout groups: the axis from the script id, else from the children; fitters and layout elements', () => {
    const out = pyUi(`
g = {'m_Padding': {'m_Left': 0, 'm_Right': 0, 'm_Top': 0, 'm_Bottom': 0}, 'm_ChildAlignment': 4, 'm_Spacing': 2.0,
     'm_ChildForceExpandWidth': 0, 'm_ChildForceExpandHeight': 0, 'm_ChildControlWidth': 1, 'm_ChildControlHeight': 0,
     'm_ChildScaleWidth': 0, 'm_ChildScaleHeight': 0, 'm_ReverseArrangement': 0}
print(json.dumps({
  'h': u.layout_group(g, -3229211799126679632),
  'v': u.layout_group(g, -4621643977240678714)['axis'],
  'unknown': u.layout_group(g, 1)['axis'],
  'guessV': u.guess_axis([{'anchoredPosition': [0, 0]}, {'anchoredPosition': [1, -40]}]),
  'guessH': u.guess_axis([{'anchoredPosition': [0, 0]}, {'anchoredPosition': [30, 1]}]),
  'fit': u.size_fitter({'m_HorizontalFit': 2, 'm_VerticalFit': 0}),
  'el': u.layout_element({'m_IgnoreLayout': 0, 'm_MinWidth': 40.0, 'm_MinHeight': -1.0, 'm_PreferredWidth': 40.0,
    'm_PreferredHeight': -1.0, 'm_FlexibleWidth': -1.0, 'm_FlexibleHeight': -1.0, 'm_LayoutPriority': 1}),
  'ignore': u.layout_element({'m_IgnoreLayout': 1, 'm_PreferredWidth': -1, 'm_MinWidth': -1}),
  'max': u.layout_element({'m_IgnoreLayout': 0, 'm_PreferredWidth': -1, 'useMaxWidth': 1, 'maxWidth': 90.0, 'useMaxHeight': 0, 'maxHeight': 0}),
  'mask': u.rect_mask({'m_Padding': {'x': 0, 'y': 0, 'z': 0, 'w': 0}, 'm_Softness': {'x': 32, 'y': 0}}),
}))`);
    assert.deepEqual(out.h, { axis: 'h', align: 4, spacing: 2, control: [1, 0], expand: [0, 0] });
    assert.equal(out.v, 'v');
    assert.equal(out.unknown, null, 'an unknown script id leaves the axis to the walker');
    assert.equal(out.guessV, 'v');
    assert.equal(out.guessH, 'h');
    assert.deepEqual(out.fit, [2, 0]);
    assert.deepEqual(out.el, { min: [40, -1], pref: [40, -1] });
    assert.deepEqual(out.ignore, { ignore: 1 });
    assert.deepEqual(out.max, { max: [90, -1] });
    assert.deepEqual(out.mask, { rect: 1, soft: [32, 0] });
  });

  test('tweens, sliders, status drivers and script references', () => {
    const out = pyUi(`
print(json.dumps({
  'alpha': u.tween({'_from': 0.0, '_to': 1.0, '_startByFrom': 1, '_duration': 2.0, '_delay': 0.0, '_easeType': 4, '_loop': -1,
    '_loopType': 1, '_playWhenStart': 1, '_ignoreTimeScale': 0}, -7396670433381408218),
  'rot': u.tween({'_from': {'x': 0, 'y': 0, 'z': 0}, '_to': {'x': 0, 'y': 0, 'z': 360}, '_startByFrom': 1, '_duration': 8.0,
    '_easeType': 1, '_loop': -1, '_loopType': 2, '_playWhenStart': 1}, 6318307027612266610),
  'pos': u.tween({'_from': {'_position': {'x': -97.3, 'y': 2}}, '_to': {'_position': {'x': -97.3, 'y': -5}}, '_startByFrom': 1,
    '_duration': 1.0, '_easeType': 4, '_loop': -1, '_loopType': 1, '_playWhenStart': 1}, 999),
  'slider': u.slider({'m_FillRect': {'m_FileID': 0, 'm_PathID': 7}, 'm_HandleRect': {'m_FileID': 0, 'm_PathID': 0},
    'm_Direction': 0, 'm_MinValue': 0.0, 'm_MaxValue': 1.0, 'm_Value': 1.0, 'm_WholeNumbers': 0}, REF),
  'status': u.status_driver({'_statusEntries': [
    {'statusName': 'hud_rest', 'descriptions': [
      {'descriptionType': 2, '_animationLocation': {'animationWrapper': {'m_FileID': 0, 'm_PathID': 1}, 'animationName': 'trans_rest'},
       '_animationLocationOut': {'animationWrapper': None, 'animationName': ''}, 'isFastMode': 1, 'gameObject': None},
      {'descriptionType': 1, 'gameObject': {'m_FileID': 0, 'm_PathID': 5}, 'active': 1},
      {'descriptionType': 1, 'gameObject': None, 'active': 0}]}]}, REF),
  'ctl': u.controller({'_roundText': {'m_FileID': 0, 'm_PathID': 3}, '_outside': {'m_FileID': 2, 'm_PathID': 9},
    '_loseHpAnim': {'animationWrapper': {'m_FileID': 0, 'm_PathID': 4}, 'animationName': 'hud_lose_hp'}, 'm_Enabled': 1}, REF, 42),
  'none': u.controller({'_fontName': 'x'}, REF, 1),
}))`);
    assert.deepEqual(out.alpha, { kind: 'alpha', from: 0, to: 1, dur: 2, ease: 4, loop: -1, loopType: 1, auto: 1 });
    assert.deepEqual(out.rot, { kind: 'rot', from: [0, 0, 0], to: [0, 0, 360], dur: 8, ease: 1, loop: -1, loopType: 2, auto: 1 });
    assert.equal(out.pos.kind, 'pos', 'an unknown script id: the value shape tells');
    assert.deepEqual(out.pos.to, [-97.3, -5]);
    assert.deepEqual(out.slider, { dir: 0, min: 0, max: 1, value: 1, fill: '#7' });
    assert.deepEqual(out.status, [{ name: 'hud_rest', ops: [{ t: 2, anim: { clip: 'trans_rest', on: '#1' }, fast: 1 }, { t: 1, node: '#5', on: 1 }] }]);
    assert.deepEqual(out.ctl, { script: '42', refs: { _roundText: '#3' }, anims: { _loseHpAnim: { clip: 'hud_lose_hp', on: '#4' } } });
    assert.equal(out.none, null);
  });

  test('legacy clips keep the drawn properties; bitmap fonts keep their glyphs; materials say when they are effects', () => {
    const out = pyUi(`
key = lambda t, v: {'time': t, 'value': v, 'inSlope': 0.0, 'outSlope': float('inf') if t == 0 else 0.0, 'weightedMode': 0}
clip = u.clip_info({'m_Legacy': 1, 'm_WrapMode': 2, 'm_FloatCurves': [
    {'curve': {'m_Curve': [key(0, 0.0), key(1.5, 1.0)]}, 'attribute': 'm_Alpha', 'path': 'a', 'classID': 225},
    {'curve': {'m_Curve': [key(0, 1.0)]}, 'attribute': 'm_Color.a', 'path': 'a/b', 'classID': 114, 'script': {'m_FileID': 1, 'm_PathID': 350208831926335389}},
    {'curve': {'m_Curve': [key(0, 1.0)]}, 'attribute': 'm_Enabled', 'path': '', 'classID': 114, 'script': {'m_FileID': 1, 'm_PathID': 5350083703478588915}},
  ], 'm_ScaleCurves': [{'curve': {'m_Curve': [{'time': 2.0, 'value': {'x': 1, 'y': 0.5, 'z': 1}, 'inSlope': {'x': 0, 'y': 0, 'z': 0}, 'outSlope': {'x': 0, 'y': 0, 'z': 0}}]}, 'path': 'c'}]})
print(json.dumps({
  'clip': clip,
  'mecanim': u.clip_info({'m_Legacy': 0}),
  'glyphs': u.font_glyphs({'m_CharacterRects': [{'index': 48, 'uv': {'x': 0, 'y': 0, 'width': 0.25, 'height': 0.5},
    'vert': {'x': 0, 'y': 18, 'width': 32, 'height': -36}, 'advance': 32.0, 'flipped': False}]}),
  'fx': u.material_info({'m_Name': 'wireline_red', 'm_SavedProperties': {'m_TexEnvs': [['_BaseTex', {'m_Texture': {'m_FileID': 0, 'm_PathID': 12}}]]}}, None),
  'effect': u.material_info({'m_Name': 'm_streak_glow', 'm_SavedProperties': {
    'm_TexEnvs': [['_BaseTex', {'m_Texture': {'m_FileID': 0, 'm_PathID': 12}, 'm_Scale': {'x': 0.6, 'y': 1}, 'm_Offset': {'x': 0, 'y': 0}}],
                  ['_Mask_Tex', {'m_Texture': {'m_FileID': 0, 'm_PathID': 13}, 'm_Scale': {'x': 1, 'y': 1}, 'm_Offset': {'x': 0, 'y': 0}}],
                  ['_Dissolve1_Tex', {'m_Texture': {'m_FileID': 0, 'm_PathID': 0}}]],
    'm_Floats': [['_BaseTex_SpeedU', -1.0], ['_BaseTex_SpeedV', 0.0]],
    'm_Colors': [['_Color', {'r': 1, 'g': 0, 'b': 0, 'a': 1}]]}}, lambda p: {12: 'm_mask_flow', 13: 'img_streak_base'}.get(p['m_PathID'])),
  'plain': u.material_info({'m_Name': 'm_add', 'm_SavedProperties': {'m_TexEnvs': [['_MainTex', {'m_Texture': {'m_FileID': 0, 'm_PathID': 0}}]]}}, None),
}))`);
    assert.equal(out.clip.len, 2);
    assert.equal(out.clip.wrap, 2);
    assert.deepEqual(out.clip.curves.map((c) => [c[0], c[1]]), [['a', 'alpha'], ['a/b', 'img.a'], ['c', 'scale']], 'the wrapper\'s m_Enabled is not drawn');
    assert.deepEqual(out.clip.curves[0][2][0], [0, 0, 0, 1e9], 'an infinite slope is stored as 1e9');
    assert.equal(out.mecanim, null);
    assert.deepEqual(out.glyphs, [{ char: 48, uv: [0, 0, 0.25, 0.5], vert: [0, 18, 32, -36], advance: 32 }]);
    assert.deepEqual(out.fx, { name: 'wireline_red', fx: 1 });
    assert.deepEqual(out.effect, { name: 'm_streak_glow', fx: 1, base: 'm_mask_flow', tile: [0.6, 1], speed: [-1, 0], mask: 'img_streak_base', tint: '#FF0000' });
    assert.deepEqual(out.plain, { name: 'm_add' });
  });
});

describe('规程\'s opening (season_entry.py) and its effect materials', { skip: !PY && 'no python3' }, () => {
  test('materials: a texture-less ring, a particle sheet, a tiled addition map / mask, _RgbCtrl, additive blending', () => {
    const out = pyUi(`
names = {12: 'entry_num_sheet', 13: 'img_screen_line_hori', 14: 'entry_anim_map'}
name_of = lambda p: names.get(p['m_PathID'])
tex = lambda pid, sx=1, sy=1: {'m_Texture': {'m_FileID': 0, 'm_PathID': pid}, 'm_Scale': {'x': sx, 'y': sy}, 'm_Offset': {'x': 0, 'y': 0}}
print(json.dumps({
  'clear': u.material_info({'m_Name': 'mat_shape_circle_clear', 'm_SavedProperties': {'m_TexEnvs': [],
    'm_Floats': [['_InStep', 0.437], ['_InSmooth', 0.005], ['_OutStep', 0.44], ['_OutSmooth', 0.005], ['_DstBlend', 0.0]]}}, name_of),
  'tile': u.material_info({'m_Name': 'mat_shape_circle_tile_add', 'm_SavedProperties': {'m_TexEnvs': [['_AdditionMap', tex(13, 4.8636, 4.8636)]],
    'm_Floats': [['_InStep', 0.438], ['_InSmooth', 0.065], ['_OutStep', 0.491], ['_OutSmooth', 0.059]]}}, name_of),
  'sheet': u.material_info({'m_Name': 'mat_entry_num_sheet', 'm_SavedProperties': {'m_TexEnvs': [['_ParticleTex', tex(12)]],
    'm_Floats': [['_Column', 5.0], ['_Row', 2.0], ['_PropertyCtrlMode', 1.0]],
    'm_Colors': [['_Color1', {'r': 0.859, 'g': 0.282, 'b': 0.204, 'a': 1}]]}}, name_of),
  'dissolve': u.material_info({'m_Name': 'mat_entry_map_dissolve', 'm_SavedProperties': {
    'm_TexEnvs': [['_Mask_Tex', tex(13, 4.375, 2.625)], ['_Dissolve1_Tex', {'m_Texture': {'m_FileID': 3, 'm_PathID': 9}}]],
    'm_Floats': [['_RgbCtrl', 1.0], ['_Dst', 1.0]]}}, name_of),
  'add': u.material_info({'m_Name': 'mat_com_add', 'm_SavedProperties': {'m_TexEnvs': [], 'm_Floats': [['_DstBlend', 1.0]]}}, name_of),
}))`);
    assert.deepEqual(out.clear, { name: 'mat_shape_circle_clear', ring: [0.437, 0.005, 0.44, 0.005] });
    assert.deepEqual(out.tile, { name: 'mat_shape_circle_tile_add', fx: 1, ring: [0.438, 0.065, 0.491, 0.059], add: 'img_screen_line_hori', addTile: [4.864, 4.864] });
    assert.deepEqual(out.sheet, { name: 'mat_entry_num_sheet', fx: 1, sheet: { tex: 'entry_num_sheet', cols: 5, rows: 2, ctrl: 1, color: '#DB4834' } });
    assert.deepEqual(out.dissolve, { name: 'mat_entry_map_dissolve', fx: 1, blend: 'add', mask: 'img_screen_line_hori', maskTile: [4.375, 2.625], rgbCtrl: 1 });
    assert.deepEqual(out.add, { name: 'mat_com_add', blend: 'add' });
  });

  test('the export keeps the opening without the season screen\'s buttons, and lists what it draws', () => {
    const src = `import sys, json
sys.path.insert(0, ${JSON.stringify(TOOL)})
import season_entry as s
img = lambda sprite, w=10, h=10, mat=None: {'sprite': sprite, 'w': w, 'h': h, **({'material': mat} if mat else {})}
tree = {'name': 'panel_act3autochess_on_entry', 'children': [
  {'name': 'canvas_back', 'children': [{'name': 'bkg_1', 'image': img('bkg_season_on', 1559, 960)}]},
  {'name': 'canvas_center', 'children': [{'name': 'btn_medal', 'image': img('btn_medal')}]},
  {'name': 'canvas_front', 'children': [
    {'name': 'bottom_view', 'children': [{'name': 'btn_invite', 'image': img('btn_invite')}]},
    {'name': 'entry_anim_season_on', 'children': [
      {'name': 'num1', 'image': {'sprite': None, 'material': {'name': 'mat_entry_num_sheet', 'sheet': {'tex': 'entry_num_sheet'}}}},
      {'name': 'map_1_add', 'image': img('entry_anim_map', 280, 168, {'name': 'mat_entry_map_dissolve', 'mask': 'img_screen_line_hori'})},
      {'name': 'circle_tile', 'image': {'sprite': None, 'material': {'name': 'mat_shape_circle_tile_add', 'add': 'img_screen_line_hori'}}}]}]},
  {'name': 'top_menu'}, {'name': 'non_drawing_graphic'}]}
s.prune(tree)
print(json.dumps({'kept': [c['name'] for c in tree['children']], 'front': [c['name'] for c in tree['children'][1]['children']],
  'sprites': {k: sorted(map(list, v)) for k, v in s.sprite_refs(tree).items()}, 'textures': sorted(s.texture_refs(tree)),
  'sub': s.SUB, 'clips': list(s.CLIPS)}))`;
    const r = spawnSync(PY, ['-I', '-B', '-c', src], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.kept, ['canvas_back', 'canvas_front']);
    assert.deepEqual(out.front, ['entry_anim_season_on']);
    assert.deepEqual(out.sprites, { bkg_season_on: [[1559, 960]], entry_anim_map: [[280, 168]] });
    assert.deepEqual(out.textures, ['entry_num_sheet', 'img_screen_line_hori']);
    assert.equal(out.sub, 'ui/season/act3autochess/entry');
    assert.deepEqual(out.clips, ['autochess_entry_season_on', 'autochess_season_on_entry_loop']);

    const jobs = spawnSync(PY, ['-I', '-B', path.join(TOOL, 'extract.py'), '--print-jobs'], { encoding: 'utf8' });
    assert.equal(jobs.status, 0, jobs.stderr);
    const table = JSON.parse(jobs.stdout);
    assert.deepEqual(table.seasonEntry, { sub: 'ui/season/act3autochess/entry', bundle: 'activity/[uc]act3autochess.ab', prefab: 'panel_act3autochess_on_entry', clips: out.clips, format: 1 });
    assert.ok(table.expectedGroups.includes('ui/season/act3autochess/entry'), 'a full extract writes it (setup asks for --local again without it)');
  });

  test('a later shopdocs run refreshes changed ext_ and tex_ bytes; one run still numbers a repeated name _2', () => {
    const out = py(`import os, shutil, tempfile
from pathlib import Path
import card_prefab as cp

class Image:
    def __init__(self, payload):
        self.mode = 'RGBA'
        self.size = (2, 2)
        self.payload = payload
    def save(self, buf, fmt, **kwargs):
        buf.write(self.payload)

class Rect:
    width = 2
    height = 2

class Obj:
    def __init__(self, path_id, payload):
        self.path_id = path_id
        self.image = Image(payload)
        self.m_Rect = Rect()
        self.m_Name = 'coin'
    def read(self):
        return self

def fresh(dest):
    return {
        'dest': dest,
        'ext_sprites': {},
        'ext_used': set(),
        'files': set(),
        'tex_files': {},
        'book': None,
    }

def slurp(dest, rel):
    return (Path(dest) / rel).read_bytes().decode('ascii')

def present(dest, rel):
    return (Path(dest) / rel).is_file()

root = tempfile.mkdtemp(prefix='shopdocs-refresh-')
try:
    dest = root
    c = fresh(dest)
    sprite1 = cp._export_sprite(Obj(11, b'img-A'), 'coin', c)
    tex1 = cp._texture_file(Obj(21, b'tex-A'), 'coin', c)
    sprite1_bytes = slurp(dest, sprite1)
    tex1_bytes = slurp(dest, tex1)
    c = fresh(dest)
    sprite2 = cp._export_sprite(Obj(11, b'img-B'), 'coin', c)
    tex2 = cp._texture_file(Obj(21, b'tex-B'), 'coin', c)
    same = os.path.join(root, 'same')
    os.makedirs(same)
    c = fresh(same)
    same_sprite = cp._export_sprite(Obj(1, b'one'), 'coin', c)
    same_sprite_2 = cp._export_sprite(Obj(2, b'two'), 'coin', c)
    again = fresh(same)
    cached = cp._export_sprite(Obj(1, b'one'), 'coin', again)
    cached_again = cp._export_sprite(Obj(1, b'CHANGED'), 'coin', again)
    tc = fresh(same)
    same_tex = cp._texture_file(Obj(7, b't1'), 'coin', tc)
    same_tex_2 = cp._texture_file(Obj(8, b't2'), 'coin', tc)
    still = os.path.join(root, 'still')
    os.makedirs(still)
    sc = fresh(still)
    still_sprite = cp._export_sprite(Obj(3, b'same'), 'gem', sc)
    still_tex = cp._texture_file(Obj(4, b'tsame'), 'gem', sc)
    sprite_path = Path(still) / still_sprite
    tex_path = Path(still) / still_tex
    os.utime(str(sprite_path), (1, 1))
    os.utime(str(tex_path), (1, 1))
    sprite_before = sprite_path.stat().st_mtime_ns
    tex_before = tex_path.stat().st_mtime_ns
    sc = fresh(still)
    still_sprite_2 = cp._export_sprite(Obj(3, b'same'), 'gem', sc)
    still_tex_2 = cp._texture_file(Obj(4, b'tsame'), 'gem', sc)
    out = {
        'sprite1': sprite1,
        'tex1': tex1,
        'sprite1Bytes': sprite1_bytes,
        'tex1Bytes': tex1_bytes,
        'sprite2': sprite2,
        'tex2': tex2,
        'sprite2Bytes': slurp(dest, sprite2),
        'tex2Bytes': slurp(dest, tex2),
        'spriteDup': present(dest, 'sprites/ext_coin_2.webp'),
        'texDup': present(dest, 'sprites/tex_coin_2.webp'),
        'sameSprite': same_sprite,
        'sameSprite2': same_sprite_2,
        'sameSpriteBytes': slurp(same, same_sprite),
        'sameSprite2Bytes': slurp(same, same_sprite_2),
        'cached': cached,
        'cachedAgain': cached_again,
        'cachedBytes': slurp(same, cached_again),
        'sameTex': same_tex,
        'sameTex2': same_tex_2,
        'sameTexBytes': slurp(same, same_tex),
        'sameTex2Bytes': slurp(same, same_tex_2),
        'stillSprite': still_sprite,
        'stillSprite2': still_sprite_2,
        'stillTex': still_tex,
        'stillTex2': still_tex_2,
        'stillSpriteMtime': sprite_path.stat().st_mtime_ns == sprite_before,
        'stillTexMtime': tex_path.stat().st_mtime_ns == tex_before,
    }
finally:
    shutil.rmtree(root)
print(json.dumps(out))`);
    assert.equal(out.sprite1, 'sprites/ext_coin.webp');
    assert.equal(out.tex1, 'sprites/tex_coin.webp');
    assert.equal(out.sprite1Bytes, 'img-A');
    assert.equal(out.tex1Bytes, 'tex-A');
    assert.equal(out.sprite2, 'sprites/ext_coin.webp', 'a later run keeps the name');
    assert.equal(out.tex2, 'sprites/tex_coin.webp');
    assert.equal(out.sprite2Bytes, 'img-B', 'changed sprite bytes replace the earlier file');
    assert.equal(out.tex2Bytes, 'tex-B', 'changed texture bytes replace the earlier file');
    assert.equal(out.spriteDup, false);
    assert.equal(out.texDup, false);
    assert.equal(out.sameSprite, 'sprites/ext_coin.webp');
    assert.equal(out.sameSprite2, 'sprites/ext_coin_2.webp');
    assert.equal(out.sameSpriteBytes, 'one', 'the first picture of a run stays put');
    assert.equal(out.sameSprite2Bytes, 'two');
    assert.equal(out.cached, 'sprites/ext_coin.webp');
    assert.equal(out.cachedAgain, 'sprites/ext_coin.webp', 'the same path id returns the cached file');
    assert.equal(out.cachedBytes, 'one');
    assert.equal(out.sameTex, 'sprites/tex_coin.webp');
    assert.equal(out.sameTex2, 'sprites/tex_coin_2.webp');
    assert.equal(out.sameTexBytes, 't1');
    assert.equal(out.sameTex2Bytes, 't2');
    assert.equal(out.stillSprite, 'sprites/ext_gem.webp');
    assert.equal(out.stillSprite2, out.stillSprite);
    assert.equal(out.stillTex, 'sprites/tex_gem.webp');
    assert.equal(out.stillTex2, out.stillTex);
    assert.equal(out.stillSpriteMtime, true, 'identical sprite bytes are not rewritten');
    assert.equal(out.stillTexMtime, true, 'identical texture bytes are not rewritten');
  });

  test('a first shopdocs pass into an empty directory names the same mask file as the next pass', () => {
    const out = py(`import os, shutil, tempfile
from pathlib import Path
import card_prefab as cp

class Image:
    def __init__(self, payload):
        self.mode = 'RGBA'
        self.size = (4, 2)
        self.payload = payload
    def save(self, buf, fmt, **kwargs):
        buf.write(self.payload)

class Obj:
    def __init__(self, path_id, payload):
        self.path_id = path_id
        self.image = Image(payload)
    def read(self):
        return self

def fresh(dest, book):
    return {
        'dest': dest, 'book': book, 'ext_sprites': {}, 'ext_used': set(),
        'files': set(), 'tex_files': {},
    }

def build_image(book, sliced):
    # The same key order _image uses: sprite, size, optional slice, file, then sampling and the material.
    image = {'type': 'sliced' if sliced else 'simple', 'color': '#11223344'}
    image.update({'sprite': 'maskpic', 'w': 4, 'h': 2})
    if sliced:
        image['slice'] = [1, 2, 3, 4]
    info = book.resolve(image['sprite'], (image['w'], image['h']))
    if info and info.get('file'):
        image['file'] = info['file']
    image['wrapU'] = 1
    image['mat'] = 'm'
    return image

def once(dest):
    book = cp.DirBook(Path(dest) / 'sprites')
    ctx = fresh(dest, book)
    plain = build_image(book, False)
    sliced = build_image(book, True)
    # The material texture is exported after the Image, which is the order the money mask is walked in.
    tex = cp._texture_file(Obj(21, b'mask-bytes'), 'maskpic', ctx)
    untouched = {'type': 'simple', 'sprite': 'otherpic', 'w': 1, 'h': 1}
    root = {'name': 'panel', 'image': plain, 'children': [
        {'name': 'sliced', 'image': sliced, 'children': []},
        {'name': 'plain', 'image': untouched, 'children': []},
    ]}
    late = set()
    cp.bind_resolved_sprites([root], dest, late)
    return {
        'doc': json.dumps(root, separators=(',', ':')),
        'tex': tex,
        'bytes': (Path(dest) / tex).read_bytes().decode('ascii'),
        'late': sorted(late),
        'plainFile': plain.get('file'),
        'otherFile': untouched.get('file'),
    }

root = tempfile.mkdtemp(prefix='shopdocs-mask-')
try:
    runs = [once(root) for _ in range(3)]
    owned = os.path.join(root, 'owned')
    os.makedirs(os.path.join(owned, 'sprites'))
    Path(owned, 'sprites', 'maskpic.webp').write_bytes(b'own-picture')
    Path(owned, 'sprites', 'tex_maskpic.webp').write_bytes(b'tex-picture')
    kept = build_image(cp.DirBook(Path(owned) / 'sprites'), False)
    out = {
        'docs': [run['doc'] for run in runs],
        'tex': [run['tex'] for run in runs],
        'bytes': [run['bytes'] for run in runs],
        'late': [run['late'] for run in runs],
        'plainFile': [run['plainFile'] for run in runs],
        'otherFile': [run['otherFile'] for run in runs],
        'kept': kept.get('file'),
    }
finally:
    shutil.rmtree(root)
print(json.dumps(out))`);
    assert.equal(out.docs[0], out.docs[1], 'a fresh directory matches the second pass');
    assert.equal(out.docs[1], out.docs[2], 'a third pass matches the second');
    assert.deepEqual(out.tex, [
      'sprites/tex_maskpic.webp', 'sprites/tex_maskpic.webp', 'sprites/tex_maskpic.webp',
    ]);
    assert.deepEqual(out.bytes, ['mask-bytes', 'mask-bytes', 'mask-bytes']);
    assert.deepEqual(out.plainFile, [
      'sprites/tex_maskpic.webp', 'sprites/tex_maskpic.webp', 'sprites/tex_maskpic.webp',
    ]);
    assert.deepEqual(out.otherFile, [null, null, null]);
    assert.deepEqual(out.late[1], []);
    assert.deepEqual(out.late[2], []);
    assert.deepEqual(out.late[0], ['sprites/tex_maskpic.webp']);
    assert.ok(out.docs[0].includes('"h":2,"file":"sprites/tex_maskpic.webp","wrapU":1'), 'file sits where the node builder writes it');
    assert.ok(out.docs[0].includes('"slice":[1,2,3,4],"file":"sprites/tex_maskpic.webp","wrapU":1'), 'a sliced image keeps file after slice');
    assert.equal(out.kept, 'sprites/maskpic.webp', 'an image that already names its own file keeps it');
  });
});
