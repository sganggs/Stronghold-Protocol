// tools/local-extract/extract.py (DESIGN §13 / §15): the job table, the manifest merge of --only, and the helpers that
// summarise Materials (map/<theme>/materials.json) and GameObjects (mesh/<bundle>/prefab.json) for the official 3D
// board, the token Spine models (TOKEN_SPINES: the Front renderer of each battle token prefab, the merged pages), and
// enemy_scales.py's table of the official enemy model sizes (build-data MODEL_SCALES). The Python helpers run without
// UnityPy (duck-typed fakes; merge_alpha needs Pillow); the real-output checks skip when nothing was extracted on this
// machine. The token models' manifest side: test/local-token-models.test.js.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools/local-extract');
const PY = ['python3', 'python'].find((bin) => spawnSync(bin, ['--version']).status === 0);
const ENV = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
const manifest = (() => { try { return JSON.parse(readFileSync(path.join(ROOT, 'data/local-assets.json'), 'utf8')); } catch { return null; } })();

/** Run python code with `extract` imported as `e`; returns the parsed JSON it prints. */
function py(code) {
  const src = `import sys, json\nfrom types import SimpleNamespace as NS\nsys.path.insert(0, ${JSON.stringify(TOOL)})\nimport extract as e\n${code}`;
  const r = spawnSync(PY, ['-c', src], { encoding: 'utf8', env: ENV });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe('extract.py helpers (no UnityPy needed)', { skip: !PY && 'no python3' }, () => {
  test('Windows hot updates select installed current bundles, retain base dependencies and exclude stale copies', () => {
    const out = py(`
import tempfile
from pathlib import Path
from bundles import client_bundles
with tempfile.TemporaryDirectory() as tmp:
    data = Path(tmp) / 'Arknights_Data'
    base = data / 'StreamingAssets/AB/Windows'
    hot = data / 'PersistentData/Bundles'
    def put(root, name, value):
        p = root / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(value)
    def index(root, name, version, records):
        put(root, name, json.dumps({'versionId': version, 'manifestName': 'current.idx', 'manifestVersion': 'V1',
                                   'abInfos': [{'name': n, 'hash': h} for n,h in records]}))
    old = [('ui/shared.ab','old'), ('refs/dependency.ab','same'), ('ui/missing.ab','old'), ('ui/removed.ab','old')]
    new = [('ui/shared.ab','new'), ('refs/dependency.ab','same'), ('ui/missing.ab','new'), ('ui/new.ab','new')]
    index(base, 'hot_update_list.json', '26-10-20', old)
    index(hot, 'hot_update_list.json', '26-11-06', new)
    index(hot, 'persistent_res_list.json', '26-11-06', [('ui/shared.ab','new'), ('ui/missing.ab','old'), ('ui/new.ab','new')])
    for n,h in old: put(base, n, h)
    for n,h in [('ui/shared.ab','new'), ('ui/missing.ab','old'), ('ui/new.ab','new')]: put(hot, n, h)
    # Filesystem dates do not decide which release a bundle belongs to.
    import os
    os.utime(hot/'ui/shared.ab', (1,1))
    with client_bundles(base, lambda line: None) as active:
        result = {p.relative_to(active).as_posix(): p.read_text() for p in active.rglob('*.ab')}
        assert json.loads((active/'hot_update_list.json').read_text())['versionId'] == '26-11-06'
        temporary = active
    assert not temporary.exists()
    assert (base/'ui/shared.ab').read_text() == 'old'
    assert (hot/'ui/shared.ab').read_text() == 'new'
    index(base, 'hot_update_list.json', '26-12-01', old)
    with client_bundles(base) as active: assert active == base.resolve()
    with client_bundles(Path(tmp)/'archive') as active: assert active == (Path(tmp)/'archive').resolve()
    print(json.dumps(result))
`);
    assert.deepEqual(out, { 'ui/shared.ab': 'new', 'ui/new.ab': 'new', 'refs/dependency.ab': 'same' });
  });

  test('local audio resolves packed WAV container names and publishes missing MP3s without replacing existing files', () => {
    const out = py(`
import tempfile, types
from pathlib import Path
from unittest.mock import patch
import versions
clip = NS(m_Name='P_Atk_Test', samples={'test.wav': b'decoded wave'})
obj = NS(type=NS(name='AudioClip'), read=lambda: clip)
env = NS(container={'dyn/audio/sound_beta_2/player/p_atk/p_atk_test.wav': obj}, objects=[obj])
sys.modules['UnityPy'] = NS(load=lambda path: env)
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp); ab = root/'bundles'; stage=root/'stage'; stage.mkdir()
    pack=ab/'audio/sound_beta_2/player/p_atk_1.ab'; pack.parent.mkdir(parents=True); pack.write_bytes(b'pack')
    jobs=[{'bundle':'audio/sound_beta_2/player/p_atk/p_atk_test.ab','clip':'p_atk_test',
           'source':'dyn/audio/sound_beta_2/player/p_atk/p_atk_test.ogg','path':'audio/sfx/test.mp3'}]
    def encode(args, **kwargs):
        assert kwargs['input'] == b'decoded wave'
        Path(args[-1]).write_bytes(b'encoded mp3')
    with patch.object(versions.shutil,'which',return_value='ffmpeg'), patch.object(versions.subprocess,'run',side_effect=encode):
        count=versions.export_audio(ab,stage,root/'assets',jobs,lambda line:None)
        target=root/'assets/audio/sfx/test.mp3'
        assert target.read_bytes()==b'encoded mp3'
        target.write_bytes(b'keep earlier audio')
        assert versions.export_audio(ab,stage,root/'assets',jobs,lambda line:None)==0
        assert target.read_bytes()==b'keep earlier audio'
    print(json.dumps({'added':count}))
`);
    assert.deepEqual(out, { added: 1 });
  });

  test('job table: map themes export Materials, the board meshes are exported with their prefab', () => {
    const r = spawnSync(PY, [path.join(TOOL, 'extract.py'), '--print-jobs'], { encoding: 'utf8', env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const { jobs } = JSON.parse(r.stdout);
    for (const sub of ['map/autochess', 'map/autochesssand']) assert.deepEqual(jobs.find((j) => j.sub === sub).kinds, ['Material', 'Texture2D'], sub);
    const mesh = jobs.filter((j) => j.sub.startsWith('mesh/'));
    assert.deepEqual(mesh.map((j) => j.bundle), [
      'arts/maps/map_autochess/bkg_mesh.ab', 'arts/maps/common/meshes/s_background_common.ab',
      'arts/maps/common/meshes/s_common_box_01.ab', 'arts/maps/common/meshes/s_wind_device.ab',
      // the official 射击台 model (round 40, DESIGN §32.14.10): trap_1106_achplat and 阻隔工事 trap_1105_accrate (#663)
      'arts/maps/common/trap/trap_110.ab',
    ]);
    for (const j of mesh) assert.deepEqual(j.kinds, ['GameObject', 'Material', 'Mesh', 'Texture2D']);
    assert.equal(new Set(jobs.map((j) => j.sub)).size, jobs.length, 'one output dir per job');
  });

  test('job table: the token Spine models (TOKEN_SPINES) come from the battle token packs into spine/token/<id>; no plain job writes under spine/', () => {
    const r = spawnSync(PY, [path.join(TOOL, 'extract.py'), '--print-jobs'], { encoding: 'utf8', env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const { jobs, tokenSpines, enemySpines } = JSON.parse(r.stdout);
    assert.equal(tokenSpines.bundles, 'pkgrps/btl_pfb_tokens_*.ab');
    assert.equal(tokenSpines.sub, 'spine/token');
    assert.equal(enemySpines.sub, 'spine/enemy');
    // every listed id is a token of the game data without a web model (data/assets.json tokens[id].spine), sorted, unique
    const ids = tokenSpines.ids;
    assert.equal(ids.length, 40);
    assert.deepEqual([...ids].sort(), ids);
    assert.equal(new Set(ids).size, ids.length);
    const tokens = JSON.parse(readFileSync(path.join(ROOT, 'data/tokens.json'), 'utf8'));
    const backups = JSON.parse(readFileSync(path.join(ROOT, 'data/backups.json'), 'utf8'));
    const web = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).tokens;
    for (const id of ids) {
      assert.ok(tokens[id] || backups.tokens[id], `${id}: a token of the game data`);
      if (id === 'token_10031_swire2_gdtrap') assert.ok(web[id]?.spine, 'champagne has a web skin fallback');
      else assert.equal(web[id]?.spine, undefined, `${id}: no web model`);
    }
    // the 自选 summons whose prefab draws nothing (an EmptyAnimator: displayType HIDDEN / an effect) are left out
    for (const id of ['token_10039_ulpia_block', 'token_10055_phatm2_mndclv', 'token_10058_sbell2_icetgt', 'token_10065_demetr_dmtpos',
      'token_10071_aglna2_agairp']) assert.ok(!ids.includes(id), id);
    assert.ok(!jobs.some((j) => j.sub.startsWith('spine/')), 'the old skinpack job of 乌尔比安\'s block extracted nothing (its skin prefab holds no art)');
  });

  test('token helpers: prefab container ids, --only selection of model ids, the Front renderer, atlas page names', () => {
    const out = py(`
W = {'token_10009_weedy_cannon', 'token_10002_kalts_mon3tr'}
ids = ['token_a', 'token_b']
nodes = [('Back', True, {'m_PathID': 2}), ('Front', True, {'m_PathID': 1}), ('Down', True, {'m_PathID': 3})]
print(json.dumps({
  'ids': [e.token_prefab_id(c, W) for c in ['dyn/battle/prefabs/[uc]tokens/token_10009_weedy_cannon.prefab',
    'battle/prefabs/tokens/token_10002_kalts_mon3tr.prefab',
    'dyn/battle/prefabs/skins/character/token_10002_kalts_mon3tr/token_10002_kalts_mon3tr_boc#6.prefab',
    'dyn/battle/prefabs/[uc]tokens/token_10000_silent_healrb.prefab', None]],
  'only': [e.spine_ids(o, 'spine/token', ids) for o in ([], ['spine'], ['spine/token'], ['spine/token/token_b'], ['spine/enemy'], ['map'])],
  'jobs': {p: [j[1] for j in e.select_jobs([p])] for p in ['enemy', 'token', 'fx', 'common', 'spine/enemy', 'spine/token', 'ui/outer/some_sprite']},
  'short': [e.spine_ids(o, 'spine/token', ids) for o in (['enemy'], ['token'], ['nope'])],
  'shortEnemy': [e.spine_ids(o, 'spine/enemy', ['enemy_a']) for o in (['enemy'], ['spine/enemy'])],
  'pick': [e.pick_spine_node(nodes)[0], e.pick_spine_node([('Spine', True, {}), ('X', True, {})])[0],
           e.pick_spine_node([('Front', False, {}), ('Other', True, {})])[0], e.pick_spine_node([('A', False, {})])[0], e.pick_spine_node([])],
  'pages': e.atlas_pages('\\ntoken_x.png\\nsize: 64,64\\nformat: RGBA8888\\nC_Body\\n  rotate: false\\n  xy: 2, 2\\n\\ntoken_x2.png\\nsize: 32,32\\nC_Leg\\n  xy: 0, 0\\n'),
}))`);
    assert.deepEqual(out.ids, ['token_10009_weedy_cannon', 'token_10002_kalts_mon3tr', null, null, null]);
    assert.deepEqual(out.only, [['token_a', 'token_b'], ['token_a', 'token_b'], ['token_a', 'token_b'], ['token_b'], [], []]);
    // the short form the usage line documents: `--only enemy` selects the enemy list and `--only token` this one, not
    // an empty selection (a prefix naming nothing stays empty: neither list nor job)
    assert.deepEqual(out.short, [[], ['token_a', 'token_b'], []]);
    assert.deepEqual(out.jobs.enemy, out.jobs['spine/enemy']);
    assert.deepEqual(out.jobs.token, out.jobs['spine/token']);
    assert.ok(out.jobs['ui/outer/some_sprite'].includes('ui/outer'));
    assert.ok(!out.jobs.fx.includes('map/fx'));
    assert.ok(!out.jobs.common.includes('ui/common') && !out.jobs.common.includes('map/common'));
    assert.deepEqual(out.shortEnemy, [['enemy_a'], ['enemy_a']]);
    assert.deepEqual(out.pick, ['Front', 'Spine', 'Other', 'A', null]);
    assert.deepEqual(out.pages, ['token_x.png', 'token_x2.png']);
  });

  test('prefab_spine_nodes: the SkeletonAnimation renderers of a prefab tree, depth first, inactive branches marked', () => {
    // a directional token prefab: Graphic / DefaultSkin / FaceSwitcher / {Front, Back} (each with its own skeleton), an
    // inactive Spare renderer, a component in another bundle (m_FileID ≠ 0) and a MonoBehaviour without a type tree
    const out = py(`
class O:
    def __init__(self, kind, tree=None, err=False): self.type, self._t, self._e = NS(name=kind), tree, err
    def read_typetree(self):
        if self._e: raise ValueError('no type tree')
        return self._t
objs = {}
def go(pid, name, kids=(), sda=None, active=1):
    tr = 100 + pid
    comps = [{'component': {'m_FileID': 0, 'm_PathID': tr}}]
    objs[tr] = O('Transform', {'m_Children': [{'m_FileID': 0, 'm_PathID': 100 + k} for k in kids], 'm_GameObject': {'m_FileID': 0, 'm_PathID': pid}})
    if sda is not None:
        objs[200 + pid] = O('MonoBehaviour', {'skeletonDataAsset': {'m_FileID': 0, 'm_PathID': sda}})
        comps.append({'component': {'m_FileID': 0, 'm_PathID': 200 + pid}})
    objs[pid] = O('GameObject', {'m_Name': name, 'm_IsActive': active, 'm_Component': comps})
go(1, 'token_x', kids=(2, 7))
go(2, 'Graphic', kids=(3,))
go(3, 'FaceSwitcher', kids=(4, 5, 6))
go(4, 'Front', sda=41)
go(5, 'Back', sda=51)
go(6, 'Spare', sda=61, active=0)
go(7, 'Modes')
objs[107]._t['m_Children'] = []
objs[1]._t['m_Component'] += [{'component': {'m_FileID': 3, 'm_PathID': 999}}, {'component': {'m_FileID': 0, 'm_PathID': 300}}]
objs[300] = O('MonoBehaviour', err=True)
nodes = e.prefab_spine_nodes(objs[1].read_typetree(), objs)
print(json.dumps({'nodes': [[n, a, r['m_PathID']] for n, a, r in nodes], 'pick': e.pick_spine_node(nodes)[2]['m_PathID']}))`);
    assert.deepEqual(out.nodes, [['Front', true, 41], ['Back', true, 51], ['Spare', false, 61]]);
    assert.equal(out.pick, 41, 'the Front skeleton (the fetched tokens use Front / Spine too)');
  });

  test('merge_alpha: the [alpha] texture as A, else the page\'s own alpha; the main RGB stays straight (never clamped to A)', { skip: spawnSync(PY, ['-c', 'import PIL']).status !== 0 && 'no Pillow' }, () => {
    const out = py(`
from PIL import Image
rgb = Image.new('RGB', (2, 1)); rgb.putdata([(200, 100, 50), (90, 90, 90)])
alpha = Image.new('RGB', (2, 1)); alpha.putdata([(128, 128, 128), (255, 255, 255)])
rgba = Image.new('RGBA', (2, 1)); rgba.putdata([(60, 200, 10, 100), (0, 0, 0, 0)])
print(json.dumps({'split': list(e.merge_alpha(rgb, alpha).getdata()), 'own': list(e.merge_alpha(rgba, None).getdata()),
  'opaque': list(e.merge_alpha(rgb, None).getdata())}))`);
    assert.deepEqual(out.split, [[200, 100, 50, 128], [90, 90, 90, 255]], 'A from the [alpha] texture, the main RGB as it is');
    assert.deepEqual(out.own, [[60, 200, 10, 100], [0, 0, 0, 0]], 'an RGBA page keeps its own alpha and RGB (the newer tokens: _UseAlphaTex 0)');
    assert.deepEqual(out.opaque, [[200, 100, 50, 255], [90, 90, 90, 255]], 'no alpha anywhere: opaque');
  });

  test('material_info: textures by name with tiling, floats, colours, sorted keywords; unresolvable refs → null', () => {
    const out = py(`
class P:
    def __init__(self, obj=None, pid=1, err=False): self.m_PathID, self._o, self._e = pid, obj, err
    def read(self):
        if self._e: raise FileNotFoundError('cab-x not found')
        return self._o
tex = lambda n: NS(m_Name=n)
v2 = lambda x, y: NS(x=x, y=y)
mat = NS(m_Name='MT', m_Shader=P(err=True), m_ValidKeywords=['_NORMALMAP', 'HG_LIGHTMAP'],
  m_SavedProperties=NS(
    m_TexEnvs=[('_MainTex', NS(m_Texture=P(tex('TX_D')), m_Scale=v2(2, 1), m_Offset=v2(0, -0.0))),
               ('_BumpMap', NS(m_Texture=P(pid=0), m_Scale=v2(1, 1), m_Offset=v2(0, 0))),
               ('_EmissionMap', NS(m_Texture=P(err=True), m_Scale=v2(1, 1), m_Offset=v2(0, 0)))],
    m_Floats=[('_Cutoff', 0.40799999237060547), ('_Bad', float('nan'))],
    m_Colors=[('_EmissionColor', NS(r=0.559, g=0.559, b=0.559, a=1))]))
bg = NS(m_Name='BG', m_Shader=P(NS(m_ParsedForm=NS(m_Name='Torappu/Unlit/Texture'))), m_ShaderKeywords='B A',
  m_SavedProperties=NS(m_TexEnvs=[], m_Floats=[], m_Colors=[]))
print(json.dumps([e.material_info(mat), e.material_info(bg)]))`);
    assert.deepEqual(out[0], {
      shader: null, keywords: ['HG_LIGHTMAP', '_NORMALMAP'],
      textures: { _MainTex: { texture: 'TX_D', scale: [2, 1], offset: [0, 0] } },
      floats: { _Bad: 0, _Cutoff: 0.408 }, colors: { _EmissionColor: [0.559, 0.559, 0.559, 1] },
    });
    assert.deepEqual(out[1], { shader: 'Torappu/Unlit/Texture', keywords: ['A', 'B'], textures: {}, floats: {}, colors: {} });
  });

  test('dep_bundles: the shader bundles load beside jobs that export Materials only', () => {
    const out = py(`
import tempfile, pathlib
d = pathlib.Path(tempfile.mkdtemp())
(d / 'shaders').mkdir()
for n in ('standarddirectional.ab', 'other.ab', 'notes.txt'): (d / 'shaders' / n).write_bytes(b'')
(d / 'shaders' / 'sub.ab').mkdir()
rel = lambda ps: [p.relative_to(d).as_posix() for p in ps]
print(json.dumps({'mat': rel(e.dep_bundles(d, {'Texture2D', 'Material'})), 'sprite': rel(e.dep_bundles(d, {'Sprite'})),
                  'none': rel(e.dep_bundles(d / 'missing', {'Material'}))}))`);
    assert.deepEqual(out, { mat: ['shaders/other.ab', 'shaders/standarddirectional.ab'], sprite: [], none: [] });
  });

  test('prefab_node: local transform, parent, mesh and materials; no -0.0 in the output', () => {
    const out = py(`
class P:
    def __init__(self, obj=None, pid=1, err=False): self.m_PathID, self._o, self._e = pid, obj, err
    def read(self):
        if self._e: raise FileNotFoundError('external')
        return self._o
class Transform:
    def __init__(self, **k): self.__dict__.update(k)
class MeshFilter:
    def __init__(self, **k): self.__dict__.update(k)
class MeshRenderer:
    def __init__(self, **k): self.__dict__.update(k)
v3 = lambda x, y, z: NS(x=x, y=y, z=z)
root_go = NS(m_Name='Root')
root_tr = Transform(m_LocalPosition=v3(0, 0, 0), m_LocalRotation=NS(x=0, y=0, z=0, w=1), m_LocalScale=v3(1, 1, 1),
                    m_Father=P(pid=0), m_GameObject=P(root_go))
child_tr = Transform(m_LocalPosition=v3(-0.0, 3.5254242420196533, -8), m_LocalRotation=NS(x=0, y=-0.0, z=0, w=1),
                     m_LocalScale=v3(0.01, 0.01, 0.01), m_Father=P(root_tr), m_GameObject=None)
go = NS(m_Name='S_Background_shadow', m_Component=[
  NS(component=P(child_tr)),
  NS(component=P(MeshFilter(m_Mesh=P(NS(m_Name='S_Background_shadow'))))),
  NS(component=P(MeshRenderer(m_Materials=[P(NS(m_Name='lambert1')), P(err=True)]))),
  NS(component=P(err=True)),
])
print(json.dumps(e.prefab_node(go)))`);
    assert.deepEqual(out, {
      name: 'S_Background_shadow', parent: 'Root', pos: [0, 3.525424, -8], rot: [0, 0, 0, 1], scale: [0.01, 0.01, 0.01],
      mesh: 'S_Background_shadow', materials: ['lambert1', null],
    });
    const raw = spawnSync(PY, ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(TOOL)}); import extract as e, json; print(json.dumps(e.vec(type('V', (), {'x': -0.0, 'y': float('inf'), 'z': 1e-9})())))`], { encoding: 'utf8', env: ENV });
    assert.equal(raw.stdout.trim(), '[0.0, 0, 0.0]');
  });

  test('guide pages (host bandwidth layer 0): --webp writes a WebP copy of every page PNG (lossy q90 by default, lossless on request), the manifest lists it, the PNG stays',
    { skip: spawnSync(PY, ['-c', "import sys; from PIL import features; sys.exit(0 if features.check('webp') else 1)"], { env: ENV }).status !== 0 && 'no Pillow with WebP' }, () => {
      const jobs = JSON.parse(spawnSync(PY, [path.join(TOOL, 'extract.py'), '--print-jobs'], { encoding: 'utf8', env: ENV }).stdout);
      assert.deepEqual(jobs.guideWebp.sub, 'guide');
      assert.equal(jobs.guideWebp.mode, 'lossy', 'quality 90, the maintainer\'s choice of 2026-10-12');
      assert.ok(!jobs.webp.some((w) => w.sub === 'guide'), 'the board texture table is unchanged');
      const out = py(`
import tempfile, pathlib
from PIL import Image
root = pathlib.Path(tempfile.mkdtemp())
sub = root / 'guide'
sub.mkdir()
for i, name in enumerate(['autochess_home_1', 'autochess_shop_2']):
    img = Image.new('RGBA', (48, 32), (10, 20, 30, 255))
    for x in range(48):
        for y in range(32): img.putpixel((x, y), ((x * 5 + i * 40) % 256, (y * 7) % 256, (x * y) % 256, 255 if x % 7 else 254))
    img.save(sub / f'{name}.png')
groups = {'guide': {n: {'path': f'/assets/local/guide/{n}.png', 'w': 48, 'h': 32, 'kind': 'Sprite'} for n in ['autochess_home_1', 'autochess_shop_2']},
          'ui/battle': {'x': {'path': '/assets/local/ui/battle/x.png', 'w': 2, 'h': 2, 'kind': 'Sprite'}}}
groups['guide']['autochess_handbook_9'] = {'path': '/assets/local/guide/autochess_handbook_9.png', 'kind': 'Sprite'}  # no PNG on disk
mf = root / 'local-assets.json'
mf.write_text(json.dumps({'version': 1, 'source': 'local-client', 'count': 4, 'groups': groups}))
code = e.webp_only(root, mf, lambda *a: None)
doc = json.loads(mf.read_text())
g = doc['groups']['guide']
modes = {k: v.get('webp') for k, v in g.items()}
px = lambda p: list(Image.open(p).convert('RGBA').getdata())
e.GUIDE_WEBP_MODE = 'lossless'
again = e.run_webp(root, 'guide', doc['groups'], lambda *a: None)
print(json.dumps({'code': code, 'paths': {k: v['path'] for k, v in g.items()}, 'modes': modes,
                  'relisted': {k: v.get('webp') for k, v in g.items()},
                  'other': doc['groups']['ui/battle']['x']['path'],
                  'same': all(px(sub / f'{n}.png') == px(sub / f'{n}.webp') for n in ['autochess_home_1', 'autochess_shop_2']),
                  'png': all((sub / f'{n}.png').exists() for n in ['autochess_home_1', 'autochess_shop_2']),
                  'again': again}))`);
      assert.equal(out.code, 0);
      const at = (n, ext) => `/assets/local/guide/${n}.${ext}`;
      assert.deepEqual(out.paths, { autochess_home_1: at('autochess_home_1', 'webp'), autochess_shop_2: at('autochess_shop_2', 'webp'), autochess_handbook_9: at('autochess_handbook_9', 'png') });
      assert.deepEqual(out.modes, { autochess_home_1: 'lossy', autochess_shop_2: 'lossy', autochess_handbook_9: null });
      assert.equal(out.other, '/assets/local/ui/battle/x.png', 'other groups keep their PNGs');
      assert.ok(out.png, 'the PNG stays beside the copy');
      assert.equal(out.again, 2, 'a second run (another GUIDE_WEBP_MODE) rewrites the copies the manifest already lists');
      assert.deepEqual(out.relisted, { autochess_home_1: 'lossless', autochess_shop_2: 'lossless', autochess_handbook_9: null });
      assert.ok(out.same, 'lossless: the same pixels, alpha included');
    });

  test('cursor client_data is case-insensitive, and a different cursor layout or unreadable bundle is a skip', () => {
    const out = py(`
import cursor
from pathlib import Path
import types
official = Path('Install') / 'Arknights_Data' / 'StreamingAssets' / 'AB' / 'Windows'
folded = Path('Install') / 'Arknights_Data' / 'streamingassets' / 'ab' / 'windows'
short = Path('AB') / 'Windows'
other = Path('Install') / 'Arknights_Data' / 'StreamingAssets' / 'AB' / 'Android'
logs = []
unity = types.ModuleType('UnityPy')
unity.load = lambda path: (_ for _ in ()).throw(AssertionError('load should not run'))
sys.modules['UnityPy'] = unity
sys.modules['aklz4'] = types.ModuleType('aklz4')
pil = types.ModuleType('PIL')
pil.Image = object()
sys.modules['PIL'] = pil
src = Path('pc.bin')
env = types.SimpleNamespace(objects=[])
real_find = cursor.find_prefab
cursor.find_prefab = lambda root, unity, log=None: (src, env)
n = cursor.export(Path('.'), Path('.'), {}, logs.append)
cursor.find_prefab = real_find
import tempfile
boom = types.SimpleNamespace(load=lambda path: (_ for _ in ()).throw(RuntimeError('bad bundle')))
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    anon = root / 'PersistentData' / 'Bundles' / 'anon'
    anon.mkdir(parents=True)
    (anon / 'x.bin').write_bytes(b'x')
    (root / 'StreamingAssets' / 'AB' / 'Windows' / 'anon').mkdir(parents=True)
    found = real_find(root, boom, logs.append)
hit = cursor.client_data(official)
print(json.dumps({
  'official': hit is not None and hit.name == 'Arknights_Data' and hit == official.resolve().parents[2],
  'folded': cursor.client_data(folded) is not None and cursor.client_data(folded).name == 'Arknights_Data',
  'short': cursor.client_data(short) is None,
  'other': cursor.client_data(other) is None,
  'n': n,
  'layout': any('expected PC cursor layout' in line for line in logs),
  'bundleSkip': any(line.startswith('skip PC cursor bundle ') and 'RuntimeError' in line and 'bad bundle' in line for line in logs),
  'traceback': any('Traceback' in line for line in logs),
  'found': found == (None, None),
}))`);
    assert.equal(out.official, true);
    assert.equal(out.folded, true);
    assert.equal(out.short, true);
    assert.equal(out.other, true);
    assert.equal(out.n, 0);
    assert.equal(out.layout, true);
    assert.equal(out.bundleSkip, true);
    assert.equal(out.traceback, false);
    assert.equal(out.found, true);
  });

  test('face_switcher: a missing client or an unreadable bundle is a message, not a traceback', () => {
    const missing = spawnSync(PY, ['-B', path.join(TOOL, 'face_switcher.py'), '--game', 'no-such-client'], { encoding: 'utf8', env: ENV });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /face_switcher: no local client found/);
    assert.doesNotMatch(`${missing.stdout}${missing.stderr}`, /Traceback/);
    const bad = spawnSync(PY, ['-B', '-c', `
import sys, types, tempfile
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(TOOL)})
unity = types.ModuleType('UnityPy')
unity.load = lambda path: (_ for _ in ()).throw(RuntimeError('not a unity bundle'))
sys.modules['UnityPy'] = unity
sys.modules['aklz4'] = types.ModuleType('aklz4')
import face_switcher
with tempfile.TemporaryDirectory() as tmp:
    ab = Path(tmp) / 'ab'
    (ab / 'ui' / 'autochess').mkdir(parents=True)
    (ab / 'chararts').mkdir()
    (ab / 'chararts' / 'char_x.ab').write_bytes(b'nope')
    sys.argv = ['face_switcher.py', '--game', str(ab), '--only', 'char_x', '--json']
    face_switcher.main()
`], { encoding: 'utf8', env: ENV });
    assert.equal(bad.status, 0, bad.stderr);
    assert.match(bad.stderr, /FAIL char_x\.ab: RuntimeError: not a unity bundle/);
    assert.doesNotMatch(`${bad.stdout}${bad.stderr}`, /Traceback/);
    assert.equal(bad.stdout.trim(), '{}');
  });
});

describe('extracted board-scene files (when a local client was extracted)', { skip: !manifest && 'no data/local-assets.json' }, () => {
  const onDisk = (p) => path.join(ROOT, 'public', p);
  const hasFiles = existsSync(path.join(ROOT, 'public/assets/local/mesh'));

  test('map/autochess materials.json: the official material parameters, textures present in the group', { skip: !manifest?.groups?.['map/autochess']?.materials && 'not extracted' }, () => {
    const g = manifest.groups['map/autochess'];
    assert.equal(g.materials.kind, 'Materials');
    if (!hasFiles) return;
    const mats = JSON.parse(readFileSync(onDisk(g.materials.path), 'utf8'));
    assert.deepEqual(Object.keys(mats), ['MT_autochess', 'MT_autochess_Transparent', 'MT_autochess_common', 'MT_autochessi_BG']);
    assert.equal(mats.MT_autochess.textures._MainTex.texture, 'TX_autochessi_D');
    assert.equal(mats.MT_autochess.textures._BumpMap.texture, 'TX_autochessi_N');
    assert.ok(mats.MT_autochess.keywords.includes('_EMISSION'));
    assert.equal(mats.MT_autochessi_BG.shader, 'Torappu/Unlit/Texture');
    // external shader references resolve through the shaders/*.ab bundles (they were all null before)
    for (const k of ['MT_autochess', 'MT_autochess_Transparent', 'MT_autochess_common']) assert.equal(mats[k].shader, 'Torappu/Scene/StandardDirectional', k);
    const sand = JSON.parse(readFileSync(onDisk(manifest.groups['map/autochesssand'].materials.path), 'utf8'));
    for (const [k, m] of Object.entries(sand)) assert.match(m.shader || '', /^Torappu\/Scene\/(StandardRealtimeShadow|StylizedWater)$/, k);
    for (const m of Object.values(mats)) for (const t of Object.values(m.textures)) assert.ok(g[t.texture], `${t.texture} extracted`);
  });

  test('mesh/*: OBJ files with their vertex counts and a prefab.json each', { skip: !Object.keys(manifest?.groups || {}).some((k) => k.startsWith('mesh/')) && 'not extracted' }, () => {
    const groups = Object.entries(manifest.groups).filter(([k]) => k.startsWith('mesh/'));
    // mesh/trap_110 (射击台 and, since #663, 阻隔工事) is there once the local art was extracted with 0.3.0's extract.py
    assert.deepEqual(groups.map(([k]) => k).filter((k) => k !== 'mesh/trap_110').sort(), ['mesh/map_autochess_bkg', 'mesh/s_background_common', 'mesh/s_common_box_01', 'mesh/s_wind_device']);
    for (const [name, g] of groups) {
      assert.equal(g.prefab?.kind, 'Prefab', name);
      const meshes = Object.values(g).filter((x) => x.kind === 'Mesh');
      assert.ok(meshes.length >= 1, name);
      if (!hasFiles) continue;
      const prefab = JSON.parse(readFileSync(onDisk(g.prefab.path), 'utf8'));
      assert.equal(prefab.length, g.prefab.count);
      for (const node of prefab) {
        assert.equal(node.pos.length, 3);
        assert.equal(node.rot.length, 4);
        if (node.mesh) assert.ok(g[node.mesh], `${name}: prefab mesh ${node.mesh} exported`);
      }
      for (const m of meshes) {
        const obj = readFileSync(onDisk(m.path), 'utf8');
        const v = obj.split('\n').filter((l) => l.startsWith('v ')).length;
        assert.equal(v, m.verts, m.path);
        assert.ok(obj.split('\n').some((l) => l.startsWith('f ')), `${m.path} has faces`);
      }
    }
    const bkg = JSON.parse(readFileSync(onDisk(manifest.groups['mesh/map_autochess_bkg'].prefab.path), 'utf8'));
    assert.deepEqual(bkg.map((n) => n.name), ['S_Background_common', 'S_Background_shadow']);
  });
});

describe('enemy_scales.py (official enemy model sizes → build-data MODEL_SCALES, user playtest #6 item 9)', { skip: !PY && 'no python3' }, () => {
  test('group_table: prefabs off the 0.27 standard, grouped by value, "enemy_" dropped; build-data carries the same values', () => {
    const src = `import sys, json\nsys.path.insert(0, ${JSON.stringify(TOOL)})\nimport enemy_scales as s\n`
      + `print(json.dumps(s.group_table({'enemy_1005_yokai_3': 0.16, 'enemy_1005_yokai': 0.2, 'enemy_1040_bombd': 0.2, 'enemy_10083_hlbird': 0.27, 'enemy_x': None})))`;
    const r = spawnSync(PY, ['-c', src], { encoding: 'utf8', env: ENV });
    assert.equal(r.status, 0, r.stderr);
    const lines = JSON.parse(r.stdout);
    assert.deepEqual(lines, ["  [0.16, ['1005_yokai_3']],", "  [0.2, ['1005_yokai', '1040_bombd']],"]);
    const bd = readFileSync(path.join(ROOT, 'tools/build-data.mjs'), 'utf8');
    assert.ok(bd.includes(lines[0].trim()), 'build-data MODEL_SCALES: 威龙 0.16');
  });
});
