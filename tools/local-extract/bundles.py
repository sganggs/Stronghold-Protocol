"""Read a Windows client's active hot update over its packaged bundles, without modifying either tree."""
import hashlib
import json
import os
import shutil
import tempfile
from contextlib import contextmanager
from pathlib import Path, PurePosixPath

import bundle_paths


def resource_index(path):
    doc = json.loads(path.read_text(encoding='utf-8'))
    records = {}
    for rec in doc['abInfos']:
        name = rec['name']
        rel = PurePosixPath(name)
        if rel.is_absolute() or '..' in rel.parts or '\\' in name or ':' in name:
            raise ValueError(f'unsafe bundle path: {name}')
        records[name] = rec
    return doc, records


def same_file(found, rec):
    """Whether `found` holds the active bundle's bytes.

    The index `hash` can change without the file changing (the CN 11-27 hot update did that for 7 bundles), so it
    cannot decide alone whether a base copy is stale. `md5` is the file's own hash, the value the client verifies a
    download against, so it settles a hash mismatch. A record without `md5` keeps the hash-only rule, and the size
    check rejects a different file without reading it.
    """
    want = rec.get('md5')
    if not want:
        return False
    try:
        if rec.get('abSize') and found.stat().st_size != rec['abSize']:
            return False
        return hashlib.md5(found.read_bytes()).hexdigest() == want
    except OSError:
        return False


def bundle_source(root, records, logical, name, rec):
    """The file `root` holds for `name` when it is the active bundle's content, else None: the index row's `hash`
    matches, or the file's bytes carry the active record's `md5`."""
    got = bundle_paths.lookup_record(records, logical, name)
    if got is None:
        return None
    found = bundle_paths.resolve(root, name)
    if found is None:
        return None
    if rec.get('hash') and got.get('hash') == rec['hash']:
        return found
    return found if same_file(found, rec) else None


@contextmanager
def client_bundles(base, log=print):
    """The active indexes, not mtimes, select downloaded replacements. Missing updates never use stale base art.

    A temporary linked tree lets every existing job (including multiprocessing FX dependency scans) see one root.
    PlayCover, archived bundles and base-only installs retain their original paths.
    """
    base = Path(base).resolve()
    if base.parts[-3:] != ('StreamingAssets', 'AB', 'Windows'):
        yield base
        return
    hot = base.parents[2] / 'PersistentData' / 'Bundles'
    if not (hot / 'hot_update_list.json').is_file() or not (hot / 'persistent_res_list.json').is_file():
        yield base
        return
    current, active = resource_index(hot / 'hot_update_list.json')
    packaged, original = resource_index(base / 'hot_update_list.json')
    downloaded, installed = resource_index(hot / 'persistent_res_list.json')
    # The client's timestamp-prefixed version ids order releases; an old download cache cannot override a new base.
    if current['versionId'][:17] < packaged['versionId'][:17]:
        yield base
        return
    if (downloaded.get('manifestName'), downloaded.get('manifestVersion')) != (
            current.get('manifestName'), current.get('manifestVersion')):
        raise ValueError('hot update and installed resource indexes disagree')
    # The hot list names bundles without a hash; the packaged index names the file on disk.
    # An exact index key still wins. A plain name then finds that hashed row and file.
    original_logical = bundle_paths.logical_record_map(original)
    installed_logical = bundle_paths.logical_record_map(installed)
    selected, updated, missing = {}, 0, 0
    for name, rec in active.items():
        src = bundle_source(hot, installed, installed_logical, name, rec)
        if src is not None:
            updated += 1
        else:
            src = bundle_source(base, original, original_logical, name, rec)
        if src is not None:
            selected[name] = src
        else:
            missing += 1
    selected['hot_update_list.json'] = hot / 'hot_update_list.json'
    log(f'client bundles: {packaged["versionId"]} + {current["versionId"]}; '
        f'{updated} downloaded, {len(selected) - 1 - updated} packaged, {missing} unavailable')
    with tempfile.TemporaryDirectory(prefix='sp-client-bundles-') as tmp:
        root = Path(tmp) / 'Windows'
        root.mkdir()
        for name, src in selected.items():
            dst = root / name
            dst.parent.mkdir(parents=True, exist_ok=True)
            try:
                dst.symlink_to(src)
            except OSError:  # Windows may disallow symlinks; a hard link or temporary copy is read identically.
                try:
                    os.link(src, dst)
                except OSError:
                    shutil.copy2(src, dst)
        yield root
