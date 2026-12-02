"""Resolve a logical AssetBundle path to the file a client actually shipped.

Client 2.8.01 names bundles ``<stem>.<6 hex>.ab`` (a content hash before the
extension). Older clients, including the plain-named iOS tree, keep ``<stem>.ab``.
Every lookup in this directory goes through this module so both layouts open.

Preference, in order:

1. The requested path, when that file exists. A caller that already names one
   hash gets that file, not a sibling.
2. Otherwise the plain ``<stem>.ab`` in the same directory, when it exists.
   A plain-named client has no hashed sibling (checked on the iOS tree), so an
   extraction of that client reads the same paths as before.
3. Otherwise the hashed sibling whose 6-hex suffix is lexicographically
   greatest. [ASSUMED] The suffix is a content hash, not a version, and a
   current install ships one file per stem; the greatest suffix is only a
   stable tie-break when several copies were left behind.

Globs collapse to one file per logical relative path under the same rule, so a
directory that holds both names is not extracted twice.
"""

import hashlib
import os
import re
from pathlib import Path, PurePosixPath

# One content-hash suffix immediately before the final ``.ab``.
_HASH_BEFORE_AB = re.compile(r'\.[0-9a-fA-F]{6}(?=\.ab$)')
_HASH_ONLY = re.compile(r'^[0-9a-fA-F]{6}$')
# Directory names a bundle walk never descends into (same set as unity_deps).
SKIP_DIRS = frozenset({'.git', 'node_modules'})


def logical_name(filename):
    """``char.b6d1f5.ab`` → ``char.ab``. A plain name is unchanged. One suffix only."""
    name = str(filename)
    match = _HASH_BEFORE_AB.search(name)
    if match is None:
        return name
    return name[:match.start()] + name[match.end():]


def logical_posix(rel):
    """Logical bundle path: the final component loses one hash suffix, the rest stays."""
    text = str(rel).replace('\\', '/').lstrip('/')
    parent, sep, name = text.rpartition('/')
    logical = logical_name(name)
    return parent + sep + logical if sep else logical


def logical_stem(path):
    """Bundle id from a file name: ``char_x.b6d1f5.ab`` and ``char_x.ab`` are both ``char_x``."""
    return PurePosixPath(logical_name(Path(path).name)).stem


def is_hashed_name(filename):
    return _HASH_BEFORE_AB.search(str(filename)) is not None


def hash_suffix(filename):
    """The 6 hex digits, lower-cased, or ``''`` when the name is plain."""
    match = _HASH_BEFORE_AB.search(str(filename))
    if match is None:
        return ''
    return match.group(0)[1:].lower()


def plain_path(path):
    """``path`` with one hash suffix removed from its last component."""
    path = Path(path)
    logical = logical_name(path.name)
    if logical == path.name:
        return path
    return path.with_name(logical)


def choose_names(names):
    """One path string per logical bundle. See the module docstring."""
    names = [str(name).replace('\\', '/') for name in names]
    if not names:
        return None
    plain = [name for name in names if not is_hashed_name(PurePosixPath(name).name)]
    if plain:
        return sorted(plain)[0]
    return max(names, key=lambda name: (hash_suffix(PurePosixPath(name).name), name))


def choose(paths):
    """One existing file. ``None`` when ``paths`` is empty."""
    files = [Path(path) for path in paths]
    if not files:
        return None
    picked = choose_names(path.as_posix() for path in files)
    for path in files:
        if path.as_posix() == picked:
            return path
    return files[0]


def logical_record_map(records):
    """``logical path → record`` for an index keyed by the on-disk bundle name.

    An exact plain key wins over a hashed sibling. Several hashed keys use
    ``choose_names``.
    """
    groups = {}
    for key in records:
        groups.setdefault(logical_posix(key), []).append(key)
    out = {}
    for logical, keys in groups.items():
        picked = choose_names(keys)
        if picked is not None:
            out[logical] = records[picked]
    return out


def lookup_record(records, logical_map, name):
    """The index row for ``name``, or for its plain / hashed sibling."""
    if name in records:
        return records[name]
    return logical_map.get(logical_posix(name))


def _hashed_siblings(directory, logical_filename):
    """Files ``stem.<6 hex>.ab`` next to the logical name. The directory is listed once."""
    if not logical_filename.lower().endswith('.ab'):
        return []
    stem = logical_filename[:-3]
    prefix = stem + '.'
    found = []
    try:
        children = list(directory.iterdir())
    except OSError:
        return []
    for child in children:
        if not child.is_file():
            continue
        filename = child.name
        if not filename.startswith(prefix) or not filename.lower().endswith('.ab'):
            continue
        middle = filename[len(prefix):-3]
        if _HASH_ONLY.fullmatch(middle):
            found.append(child)
    return found


def resolve(root, rel):
    """The file for logical (or already hashed) ``rel`` under ``root``, or ``None``.

    ``rel`` is a bundle path relative to ``root`` (``charpack/char_x.ab``,
    ``ui/autochess/[uc]autochessouter.ab``). Brackets are literal: this does not
    glob.
    """
    rel_text = str(rel).replace('\\', '/').lstrip('/')
    if not rel_text or rel_text.endswith('/'):
        return None
    exact = Path(root) / rel_text
    if exact.is_file():
        return exact
    logical = logical_posix(rel_text)
    logical_path = PurePosixPath(logical)
    directory = Path(root).joinpath(*logical_path.parts[:-1]) if logical_path.parts[:-1] else Path(root)
    if not directory.is_dir():
        return None
    plain = directory / logical_path.name
    siblings = _hashed_siblings(directory, logical_path.name)
    if plain.is_file():
        return choose([plain, *siblings])
    return choose(siblings)


def _patterns(pattern):
    """The caller's glob, plus the same glob with ``.??????.ab`` so a hash matches a pattern that ends at ``.ab``."""
    if pattern.endswith('.ab'):
        return (pattern, pattern[:-3] + '.??????.ab')
    return (pattern,)


def _collect(root, pattern, recursive):
    root = Path(root)
    if not root.exists():
        return []
    method = root.rglob if recursive else root.glob
    grouped = {}
    for pat in _patterns(pattern):
        hashed_pat = pat.endswith('.??????.ab')
        try:
            matches = method(pat)
        except (OSError, ValueError):
            continue
        for path in matches:
            if not path.is_file():
                continue
            if hashed_pat and not is_hashed_name(path.name):
                continue
            try:
                rel = path.relative_to(root).as_posix()
            except ValueError:
                continue
            grouped.setdefault(logical_posix(rel), []).append(path)
    chosen = [choose(paths) for paths in grouped.values()]
    return sorted(path for path in chosen if path is not None)


def glob_bundles(root, pattern):
    """``Path.glob``, one file per logical bundle. Plain-only trees match ``sorted(root.glob(pattern))``."""
    return _collect(root, pattern, False)


def rglob_bundles(root, pattern):
    """``Path.rglob`` with the same collapse as ``glob_bundles``."""
    return _collect(root, pattern, True)


def ab_name_fingerprint(roots):
    """SHA-256 of the sorted relative ``.ab`` names under ``roots``.

    A renamed bundle changes this, so a CAB index cached by directory alone is
    not reused after the client adds a hash suffix. Missing roots are part of
    the text, so a root that appears later is a different fingerprint.
    """
    lines = []
    for root in roots:
        path = Path(root)
        if path.is_file():
            lines.append('f ' + path.name)
            continue
        if not path.is_dir():
            lines.append('! ' + path.name)
            continue
        for dirpath, dirnames, filenames in os.walk(path):
            dirnames[:] = [name for name in dirnames if name not in SKIP_DIRS]
            base = Path(dirpath)
            for filename in filenames:
                if filename.lower().endswith('.ab'):
                    lines.append((base / filename).relative_to(path).as_posix())
    return hashlib.sha256('\n'.join(sorted(lines)).encode('utf-8')).hexdigest()
