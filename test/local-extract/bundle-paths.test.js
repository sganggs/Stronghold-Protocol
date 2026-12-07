// tools/local-extract/bundle_paths.py: plain AssetBundle names and client 2.8.01
// `<stem>.<6 hex>.ab` names. Synthetic trees only. No UnityPy and no game client.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = path.join(ROOT, 'tools/local-extract');
const PY = ['python3', 'python'].find((bin) => spawnSync(bin, ['--version']).status === 0);
const ENV = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };

function py(code, imports) {
  const src = `import sys, json\nsys.path.insert(0, ${JSON.stringify(TOOL)})\n${imports || ''}\n${code}`;
  const r = spawnSync(PY, ['-I', '-B', '-c', src], { encoding: 'utf8', env: ENV });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe('bundle path hash suffix', { skip: !PY && 'no python3' }, () => {
  test('resolve prefers an existing request, else the plain file, else the greatest hash', () => {
    const out = py(`
import tempfile
from pathlib import Path
import bundle_paths as bp
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root / 'charpack').mkdir()
    (root / 'ui').mkdir()
    (root / 'charpack' / 'char_a.111111.ab').write_text('low')
    (root / 'charpack' / 'char_a.ffffff.ab').write_text('high')
    (root / 'charpack' / 'char_a.aaaaaa.ab').write_text('mid')
    (root / 'charpack' / 'char_b.ab').write_text('plain')
    (root / 'charpack' / 'char_b.ffffff.ab').write_text('hashed')
    (root / 'ui' / 'uautochessouter.ab').write_text('decoy-u')
    (root / 'ui' / 'cautochessouter.ab').write_text('decoy-c')
    (root / 'ui' / '[uc]autochessouter.ef0194.ab').write_text('bracket')
    (root / 'keep.txt').write_text('no')
    exact = bp.resolve(root, 'charpack/char_a.111111.ab')
    logical = bp.resolve(root, 'charpack/char_a.ab')
    both = bp.resolve(root, 'charpack/char_b.ab')
    named = bp.resolve(root, 'charpack/char_b.ffffff.ab')
    bracket = bp.resolve(root, 'ui/[uc]autochessouter.ab')
    missing = bp.resolve(root, 'charpack/char_missing.ab')
    plain_glob = sorted(p.relative_to(root).as_posix() for p in bp.glob_bundles(root, 'charpack/*.ab'))
    pathlib_glob = sorted(p.relative_to(root).as_posix() for p in root.glob('charpack/*.ab') if p.is_file())
    (root / 'only').mkdir()
    (root / 'only' / 'a.ab').write_text('a')
    (root / 'only' / 'sub').mkdir()
    (root / 'only' / 'sub' / 'c.ab').write_text('c')
    got = [p.relative_to(root / 'only').as_posix() for p in bp.glob_bundles(root / 'only', '*.ab')]
    expect = sorted(p.relative_to(root / 'only').as_posix() for p in (root / 'only').glob('*.ab') if p.is_file())
    rgot = [p.relative_to(root / 'only').as_posix() for p in bp.rglob_bundles(root / 'only', '*.ab')]
    rexpect = sorted(p.relative_to(root / 'only').as_posix() for p in (root / 'only').rglob('*.ab') if p.is_file())
    one = bp.logical_name('foo.111111.222222.ab')
    print(json.dumps({
        'exact': exact.read_text(), 'logical': logical.read_text(), 'both': both.read_text(),
        'named': named.read_text(), 'bracket': bracket.read_text(), 'missing': missing is None,
        'plainGlob': plain_glob, 'pathlibHasBoth': 'charpack/char_b.ab' in pathlib_glob and 'charpack/char_b.ffffff.ab' in pathlib_glob,
        'glob': got, 'expect': expect, 'rglob': rgot, 'rexpect': rexpect, 'oneStrip': one,
        'stem': bp.logical_stem(root / 'charpack' / 'char_a.ffffff.ab'),
    }))
`);
    assert.equal(out.exact, 'low');
    assert.equal(out.logical, 'high');
    assert.equal(out.both, 'plain');
    assert.equal(out.named, 'hashed');
    assert.equal(out.bracket, 'bracket');
    assert.equal(out.missing, true);
    assert.deepEqual(out.plainGlob, ['charpack/char_a.ffffff.ab', 'charpack/char_b.ab']);
    assert.equal(out.pathlibHasBoth, true);
    assert.deepEqual(out.glob, out.expect);
    assert.deepEqual(out.rglob, out.rexpect);
    assert.equal(out.oneStrip, 'foo.111111.ab');
    assert.equal(out.stem, 'char_a');
  });

  test('theme index opens the file resolve opens, for both walk orders and an unpatched tree', () => {
    const out = py(`
import tempfile
from pathlib import Path
import autochess_themes as at
import bundle_paths as bp

def with_order(order, fn):
    real = at.os.walk
    def ordered(top, *args, **kwargs):
        for dirpath, dirnames, filenames in real(top, *args, **kwargs):
            names = list(filenames)
            if order is not None:
                rank = {name: i for i, name in enumerate(order)}
                names = sorted(names, key=lambda n: (rank.get(n, 10**9), n))
            yield dirpath, dirnames, names
    at.os.walk = ordered
    try:
        return fn()
    finally:
        at.os.walk = real

def read_pair(root, suffix, logical):
    index = at._index_bundles([root])
    found = at._find_ending(index, suffix)
    resolved = bp.resolve(root, logical)
    return {
        'index': None if found is None else found.read_text(),
        'resolve': None if resolved is None else resolved.read_text(),
        'indexName': None if found is None else found.name,
        'resolveName': None if resolved is None else resolved.name,
        'filenameKey': 'ac_n_initial.ab' in index,
        'filenameBody': index['ac_n_initial.ab'].read_text() if 'ac_n_initial.ab' in index else None,
    }

def outer(hashed_name, order):
    def run():
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            ui = root / 'ui'
            ui.mkdir()
            (ui / hashed_name).write_text('hashed')
            (ui / '[uc]autochessouter.ab').write_text('plain')
            (ui / 'notes.txt').write_text('skip')
            return read_pair(root, 'ui/[uc]autochessouter.ab', 'ui/[uc]autochessouter.ab')
    return with_order(order, run)

def voice(order, with_cn):
    def run():
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            voice_dir = root / 'audio/sound_beta_2/voice'
            voice_dir.mkdir(parents=True)
            (voice_dir / 'ac_n_initial.111111.ab').write_text('low')
            (voice_dir / 'ac_n_initial.ffffff.ab').write_text('high')
            if with_cn:
                cn = root / 'audio/sound_beta_2/voice_cn'
                cn.mkdir()
                (cn / 'ac_n_initial.ffffff.ab').write_text('cn')
            return read_pair(root, 'voice/ac_n_initial.ab', 'audio/sound_beta_2/voice/ac_n_initial.ab')
    return with_order(order, run)

def one_file():
    def run():
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            voice_dir = root / 'audio/sound_beta_2/voice'
            voice_dir.mkdir(parents=True)
            (voice_dir / 'ac_n_initial.111111.ab').write_text('only')
            return read_pair(root, 'voice/ac_n_initial.ab', 'audio/sound_beta_2/voice/ac_n_initial.ab')
    return with_order(None, run)

def two_dirs():
    def run():
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'a/voice').mkdir(parents=True)
            (root / 'b/voice').mkdir(parents=True)
            (root / 'a/voice/ac_n_initial.ab').write_text('a')
            (root / 'b/voice/ac_n_initial.ffffff.ab').write_text('b')
            index = at._index_bundles([root])
            found = at._find_ending(index, 'voice/ac_n_initial.ab')
            return {
                'filenameKey': 'ac_n_initial.ab' in index,
                'ending': None if found is None else found.read_text(),
                'a': index['a/voice/ac_n_initial.ab'].read_text(),
                'b': index['b/voice/ac_n_initial.ab'].read_text(),
            }
    return with_order(['ac_n_initial.ffffff.ab', 'ac_n_initial.ab'], run)

def first_root():
    def run():
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            r1 = base / 'r1'
            r2 = base / 'r2'
            (r1 / 'ui').mkdir(parents=True)
            (r2 / 'ui').mkdir(parents=True)
            (r1 / 'ui/a.ab').write_text('first')
            (r2 / 'ui/a.ffffff.ab').write_text('second')
            return {
                'r1ThenR2': at._index_bundles([r1, r2])['ui/a.ab'].read_text(),
                'r2ThenR1': at._index_bundles([r2, r1])['ui/a.ab'].read_text(),
            }
    return with_order(None, run)

def file_root():
    def run():
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'solo.ab'
            path.write_text('file')
            index = at._index_bundles([path])
            return index['solo.ab'].read_text()
    return with_order(None, run)

low_high = ['ac_n_initial.111111.ab', 'ac_n_initial.ffffff.ab']
high_low = ['ac_n_initial.ffffff.ab', 'ac_n_initial.111111.ab']
print(json.dumps({
    'hashedThenPlain': outer('[uc]autochessouter.759d59.ab', ['[uc]autochessouter.759d59.ab', '[uc]autochessouter.ab']),
    'plainThen03': outer('[uc]autochessouter.03c094.ab', ['[uc]autochessouter.ab', '[uc]autochessouter.03c094.ab']),
    'hash03ThenPlain': outer('[uc]autochessouter.03c094.ab', ['[uc]autochessouter.03c094.ab', '[uc]autochessouter.ab']),
    'unpatchedOuter': outer('[uc]autochessouter.759d59.ab', None),
    'lowThenHigh': voice(low_high, True),
    'highThenLow': voice(high_low, True),
    'unpatchedVoice': voice(None, True),
    'filenameKey': voice(low_high, False),
    'oneFile': one_file(),
    'twoDirs': two_dirs(),
    'firstRoot': first_root(),
    'fileRoot': file_root(),
}))
`);
    for (const key of ['hashedThenPlain', 'plainThen03', 'hash03ThenPlain', 'unpatchedOuter']) {
      assert.equal(out[key].index, 'plain', key);
      assert.equal(out[key].resolve, 'plain', key);
      assert.equal(out[key].indexName, '[uc]autochessouter.ab', key);
      assert.equal(out[key].resolveName, out[key].indexName, key);
    }
    for (const key of ['lowThenHigh', 'highThenLow', 'unpatchedVoice', 'filenameKey']) {
      assert.equal(out[key].index, 'high', key);
      assert.equal(out[key].resolve, 'high', key);
      assert.equal(out[key].indexName, 'ac_n_initial.ffffff.ab', key);
      assert.equal(out[key].resolveName, out[key].indexName, key);
    }
    assert.equal(out.lowThenHigh.filenameKey, false, 'voice and voice_cn share a basename, so no filename key');
    assert.equal(out.filenameKey.filenameKey, true);
    assert.equal(out.filenameKey.filenameBody, 'high');
    assert.equal(out.oneFile.index, 'only');
    assert.equal(out.oneFile.resolve, 'only');
    assert.equal(out.oneFile.indexName, 'ac_n_initial.111111.ab');
    assert.equal(out.oneFile.filenameBody, 'only');
    assert.equal(out.twoDirs.filenameKey, false);
    assert.equal(out.twoDirs.ending, 'a');
    assert.equal(out.twoDirs.a, 'a');
    assert.equal(out.twoDirs.b, 'b');
    assert.equal(out.firstRoot.r1ThenR2, 'first');
    assert.equal(out.firstRoot.r2ThenR1, 'second');
    assert.equal(out.fileRoot, 'file');
  });

  test('theme suffix match ignores a hash and does not treat voice_cn as voice', () => {
    const out = py(`
from pathlib import Path
import autochess_themes as at
index = {
    'ui/autochess/[uc]autochessouter.ef0194.ab': Path('outer-hash'),
    'audio/sound_beta_2/voice_cn/ac_n_initial.ab': Path('cn'),
    'audio/sound_beta_2/voice/ac_n_initial.111111.ab': Path('jp-low'),
    'audio/sound_beta_2/voice/ac_n_initial.ffffff.ab': Path('jp-high'),
    'a/voice/theme.ab': Path('a'),
    'b/voice/theme.ab': Path('b'),
}
outer = at._find_ending(index, 'ui/autochess/[uc]autochessouter.ab')
voice = at._find_ending(index, 'voice/ac_n_initial.ab')
cn = at._find_ending(index, 'voice_cn/ac_n_initial.ab')
first = at._find_ending(index, 'voice/theme.ab')
print(json.dumps({
    'outer': str(outer), 'voice': str(voice), 'cn': str(cn), 'first': str(first),
    'voiceMissesCn': at._find_ending({'audio/x/voice_cn/ac.ab': Path('cn')}, 'voice/ac.ab') is None,
}))
`, 'import autochess_themes as at');
    assert.equal(out.outer, 'outer-hash');
    assert.equal(out.voice, 'jp-high');
    assert.equal(out.cn, 'cn');
    assert.equal(out.first, 'a');
    assert.equal(out.voiceMissesCn, true);
  });

  test('a hashed packaged bundle satisfies a plain hot-update name', () => {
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
                                   'abInfos': [{'name': n, 'hash': h} for n, h in records]}))
    index(base, 'hot_update_list.json', '26-10-20', [('charpack/char_x.abcdef.ab', 'H'), ('ui/plain.ab', 'P')])
    index(hot, 'hot_update_list.json', '26-11-06', [('charpack/char_x.ab', 'H'), ('ui/plain.ab', 'P')])
    index(hot, 'persistent_res_list.json', '26-11-06', [('ui/plain.ab', 'P')])
    put(base, 'charpack/char_x.abcdef.ab', 'hashed-body')
    put(base, 'ui/plain.ab', 'base-plain')
    put(hot, 'ui/plain.ab', 'hot-plain')
    with client_bundles(base, lambda line: None) as active:
        result = {p.relative_to(active).as_posix(): p.read_text() for p in active.rglob('*') if p.is_file() and p.suffix == '.ab'}
    print(json.dumps(result))
`);
    assert.deepEqual(out, { 'charpack/char_x.ab': 'hashed-body', 'ui/plain.ab': 'hot-plain' });
  });

  test('a rebuilt bundle whose bytes match is not unavailable', () => {
    const out = py(`
import hashlib, tempfile
from pathlib import Path
from bundles import client_bundles
with tempfile.TemporaryDirectory() as tmp:
    data = Path(tmp) / 'Arknights_Data'
    base = data / 'StreamingAssets/AB/Windows'
    hot = data / 'PersistentData/Bundles'
    def put(root, name, value):
        p = root / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(value)
    def rec(name, hash_, body, withMd5=True):
        r = {'name': name, 'hash': hash_}
        if withMd5:
            r['md5'] = hashlib.md5(body).hexdigest()
            r['abSize'] = len(body)
        return r
    def index(root, name, version, records):
        put(root, name, json.dumps({'versionId': version, 'manifestName': 'current.idx', 'manifestVersion': 'V1',
                                   'abInfos': records}).encode())
    same = b'same-body'
    old = b'old-body'
    index(base, 'hot_update_list.json', '26-11-22', [
        rec('charpack/same.ab', 'OLD', same), rec('charpack/stale.ab', 'OLD', old),
        rec('charpack/no-md5.ab', 'OLD', old, withMd5=False)])
    index(hot, 'hot_update_list.json', '26-11-27', [
        rec('charpack/same.ab', 'NEW', same), rec('charpack/stale.ab', 'NEW', b'new-body'),
        rec('charpack/no-md5.ab', 'NEW', b'whatever', withMd5=False)])
    index(hot, 'persistent_res_list.json', '26-11-27', [])
    put(base, 'charpack/same.ab', same)
    put(base, 'charpack/stale.ab', old)
    put(base, 'charpack/no-md5.ab', old)
    with client_bundles(base, lambda line: None) as active:
        got = sorted(p.relative_to(active).as_posix() for p in active.rglob('*') if p.is_file() and p.suffix == '.ab')
    print(json.dumps(got))
`);
    assert.deepEqual(out, ['charpack/same.ab']);
  });

  test('CAB index cache misses when a bundle is renamed or the name fingerprint is absent', () => {
    const out = py(`
import json, tempfile
from pathlib import Path
from unittest.mock import patch
import unity_deps
calls = []
def fake(path):
    calls.append(Path(path).name)
    return ['CAB-abc']
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp) / 'ab'
    root.mkdir()
    bundle = root / 'shaders' / 'fx.ab'
    bundle.parent.mkdir()
    bundle.write_bytes(b'not-unity')
    cache = Path(tmp) / 'ab-cab-index.json'
    wanted = [str(root.resolve())]
    cache.write_text(json.dumps({'version': 1, 'roots': wanted, 'cabs': {'CAB-old': 'stale'}}))
    with patch.object(unity_deps, 'bundle_cabs', fake):
        first = unity_deps.index_bundles([root], cache=cache, log=lambda *_: None)
        after_old = len(calls)
        second = unity_deps.index_bundles([root], cache=cache, log=lambda *_: None)
        after_hit = len(calls)
        doc = json.loads(cache.read_text())
        doc.pop('names')
        cache.write_text(json.dumps(doc))
        unity_deps.index_bundles([root], cache=cache, log=lambda *_: None)
        after_missing = len(calls)
        bundle.rename(bundle.parent / 'fx.abcdef.ab')
        unity_deps.index_bundles([root], cache=cache, log=lambda *_: None)
        after_rename = len(calls)
    print(json.dumps({
        'first': first.get('CAB-abc') is not None,
        'same': second == first,
        'afterOld': after_old, 'afterHit': after_hit, 'afterMissing': after_missing, 'afterRename': after_rename,
    }))
`);
    assert.equal(out.first, true);
    assert.equal(out.same, true);
    assert.equal(out.afterOld, 1);
    assert.equal(out.afterHit, 1);
    assert.equal(out.afterMissing, 2);
    assert.equal(out.afterRename, 3);
  });

  test('scene and regulation lookups open a hashed bundle and the plain lighting directory', () => {
    const out = py(`
import tempfile
from pathlib import Path
import scenes
import regulation_scenes as reg
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    scene = root / 'scenes/activities/act3autochess/level_act3autochess_m01/level_act3autochess_m01.9c1249.ab'
    scene.parent.mkdir(parents=True)
    scene.write_text('scene')
    light = scene.parent / 'level_act3autochess_m01' / 'lightingdata.abcdef.ab'
    light.parent.mkdir()
    light.write_text('light')
    piece = 'level_act3autochess_m01_sub_01'
    prefab = root / 'battle/prefabs/levelprefabs/activities/act3autochess/level_act3autochess_m01' / piece / (piece + '.9c1249.ab')
    prefab.parent.mkdir(parents=True)
    prefab.write_text('piece')
    found = scenes.find_scene('act3autochess_m01', [root])
    lit = scenes.lighting_bundle(found)
    got = reg.find_prefab('act3autochess_m01', 1, [root])
    plain = root / 'plain'
    plain_scene = plain / 'scenes/activities/act1autochess/level_act1autochess_m01/level_act1autochess_m01.ab'
    plain_scene.parent.mkdir(parents=True)
    plain_scene.write_text('plain-scene')
    plain_light = plain_scene.with_suffix('') / 'lightingdata.ab'
    plain_light.parent.mkdir()
    plain_light.write_text('plain-light')
    plain_found = scenes.find_scene('act1autochess_m01', [plain])
    print(json.dumps({
        'scene': found == scene, 'light': lit == light, 'piece': got == prefab,
        'plainScene': plain_found == plain_scene,
        'plainLight': scenes.lighting_bundle(plain_found) == plain_light,
        'missing': scenes.find_scene('act2autochess_m02', ['/no/such/root']) is None,
    }))
`);
    assert.deepEqual(out, {
      scene: true, light: true, piece: true, plainScene: true, plainLight: true, missing: true,
    });
  });

  test('effect container index keeps the actual hashed relative path', () => {
    const out = py(`
import tempfile
from pathlib import Path
import fx
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    bundle = root / 'battle/prefabs/effects/buff.abcdef.ab'
    bundle.parent.mkdir(parents=True)
    bundle.write_bytes(b'x')
    rel = bundle.relative_to(root).as_posix()
    st = bundle.stat()
    cache = Path(tmp) / 'effects.json'
    cache.write_text(json.dumps({rel: {'size': st.st_size, 'mtime': int(st.st_mtime), 'prefabs': ['buff_stun']}}))
    found = fx.container_index(root, ('battle/prefabs/effects/*.ab',), cache, 1, lambda *_: None)
    generic = 'buff_stun' if (rel in fx.FX_GENERIC_BUNDLES or __import__('bundle_paths').logical_posix(rel) in fx.FX_GENERIC_BUNDLES) else None
    print(json.dumps({'rel': found.get('buff_stun'), 'generic': generic}))
`);
    assert.equal(out.rel, 'battle/prefabs/effects/buff.abcdef.ab');
    assert.equal(out.generic, 'buff_stun');
  });
});
