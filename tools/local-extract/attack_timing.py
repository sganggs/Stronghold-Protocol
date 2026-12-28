#!/usr/bin/env python3
"""How the official client times the ordinary attacks — operators in each of their modes, summons, enemies —, read from a locally
installed client (optional, host-side). Only numbers and clip names are written: tools/assets/attack-timing.json (DESIGN §37.557, §37.558), which
tools/assets/attack-timing.mjs puts on the models of data/assets.json.

One entry per prefab: { mode: { "attack"?: row, "blocked"?: row } } — mode "Default", an operator's "S1" … "S3" (the mode that skill
switches to; "S2~": the one he is in as long as it is carried), a summon's other modes by their own names, an enemy's "1", "2" … (the
order of its `_modes`); "blocked": its blow at an enemy it blocks (an enemy: at its blocker), an ability of its own with an interval
of its own (`_combat`); beside the modes "speed": { clip: n }, the clips its animator plays n times as fast as they were made
(`_animations[].speed`: 铃兰's Skill2 1.3). A row:
  "max": n     `_maxAnimScale`: the clip is slowed down to at most n times its length as the attack interval gets longer (-1: always as
               long as the interval; absent: 1, never slowed down). It is always sped up as the interval gets shorter
  "fill": 1    the ability has no clip of its own (`_animKey`): it lasts the whole interval, whatever plays meanwhile — begin / shot / end
               clips (`ThreePartOneshotAnimation`: "first": the begin clip, before the first attack after a pause only, also beside a clip of the ability's own; "begin": before every one),
               a clip without its start for every attack but the first ("then": 萨卡兹大剑手),
               or, with "loop", a clip that runs on by itself: it strikes on the next strike frame that passes
  "group": 1   the attack is a group of abilities: its interval has no half-frame allowance (`_resetCdStrategy`)
  "delay": s   it strikes s seconds into the clip (`_preDelay`), not on the clip's own strike frame (`_waitForAttackEvent`)
  "empty": 1   it strikes with no target left too, the interval spent (`_allowNoTarget`)
  "late": 1    its targets are picked as it strikes (`_selectTargetTiming` 1, 3; 2: only when the one it had is gone), not as it starts
  "shot": v    its projectile flies v tiles per second; 0: it has none, the hit comes with the strike
  "life": s    … it does not fly: the hit comes s seconds after the strike, whatever the distance
  "next": 1    an attack of several hits (`_additionalTimes`): each further one waits for the clip's next strike frame (`_waitAttackEventForAllAttacks`);
               a clip: for that one's, which the skill plays once it makes more of them (its mode S<n>_Sub: 寒芒克洛丝 S2, four shots)
  "gap": s     … or comes s seconds after the one before (`_triggerDelta`; absent for 0: they come together)
  "same": 1    (of "blocked") the same ability picks between the two: one interval for both
(nothing for an attack that is none: an aura, an ability without a clip)

Usage:
  .venv-extract/bin/python -I tools/local-extract/attack_timing.py --out tools/assets/attack-timing.json
      [--part operators|enemies|summons] [--game <install or AB root>] [--only char_010_chen,…]
Needs UnityPy + lz4 (tools/local-extract/requirements.txt); never writes game files.
"""
import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import bundle_paths  # noqa: E402
from bundles import client_bundles  # noqa: E402
from extract import ROOT, locate_client  # noqa: E402
from skill_clips import abilities, character_modes, operator_skills, game_table, projectiles, roots, skill_row, skin_animations, skin_tables, tree  # noqa: E402


def leaf_row(leaf, parts, grouped, shots, clip):
    """The row of one attack ability (see the header). `parts`: the behaviours beside it; `clip`: anim key → clip."""
    scale, row = leaf['_maxAnimScale'], {}
    if not leaf.get('_animKey'):   # no clip of the ability's own: it lasts the whole interval, whatever plays meanwhile
        row['fill'] = 1
        three = next((f for f in parts if f.get('_oneshotAnim')), None)
        if three:
            scale = three.get('_maxAnimScale', 0)
            if three.get('_beginAnim'):
                row['first' if three.get('_onlyPlayBeginAnimWhenFirstAttack') else 'begin'] = clip(three['_beginAnim'])
        elif (two := next((f for f in parts if f.get('_animNoPre')), None)):   # (NoPreOneshotAnimation)
            row['then'], scale = clip(two['_animNoPre']), two.get('_maxAnimScale', 0)
        elif leaf.get('_waitForAttackEvent'):
            row['loop'] = 1
            scale = 1
    else:   # (a begin clip beside the ability's own: 信仰搅拌机)
        begin = next((f['_beginAnim'] for f in parts if f.get('_oneshotAnim') and f.get('_beginAnim') and f.get('_onlyPlayBeginAnimWhenFirstAttack')), None)
        if begin:
            row['first'] = clip(begin)
    if scale != 1:
        row['max'] = -1 if scale < 0 else round(scale, 3)
    if grouped:
        row['group'] = 1
    if not leaf.get('_waitForAttackEvent'):
        row['delay'] = round(leaf.get('_preDelay', 0), 3)
    if leaf.get('_allowNoTarget'):
        row['empty'] = 1
    timing = leaf.get('_selectTargetTiming', 0)
    if timing:
        row['late'] = 2 if timing == 2 else 1
    key = leaf.get('_projectileKey')
    row.update(shots.get(str(key).lower(), {}) if key else {'shot': 0})
    return row


def further_hits(leaf):
    """When the hits after the first come (see the header), of an ability that has any."""
    if not leaf.get('_additionalTimes'):
        return {}
    if leaf.get('_waitAttackEventForAllAttacks'):
        return {'next': 1}
    return {'gap': round(leaf['_triggerDelta'], 3)} if leaf.get('_triggerDelta') else {}


def longer_clip(mode, clip):
    """The clip of an attack ability that waits for a strike frame with each of its several hits, or None."""
    _, attack, _, rows = mode
    leaf = next((f for _, pid, f in rows if pid == attack), {})
    return clip(leaf['_animKey']) if further_hits(leaf).get('next') and leaf.get('_animKey') else None


def attack_rows(ref, rows, shots, clip):
    """{'attack': row, 'blocked'?: row} of one attack ability; {} when it is none."""
    fields, paths = {pid: f for _, pid, f in rows}, {pid: p for p, pid, _ in rows}
    named = {pid: p.rsplit('/', 1)[-1] for pid, p in paths.items()}
    head = fields.get(ref)
    if not head:
        return {}
    grouped = '_abilities' in head or '_abilityConfigs' in head
    # (every attack with a clip has the field; a zero would have been left out by `plain`, and no attack has one)
    leaves = [p for p in abilities(ref, rows)[grouped:] if '_maxAnimScale' in fields.get(p, {}) and '_oneshotAnim' not in fields[p] and '#empty' not in fields[p]]
    row = lambda p: leaf_row(fields[p], [f for q, pid, f in rows if q == paths[p] and pid != p], grouped, shots, clip)  # noqa: E731
    blow = next((p for p in leaves if named[p].startswith('Blocked')), None)
    if blow and grouped:   # one group picks among them, on one interval (号角, 灰毫: a shell, and a blow at the enemies they block)
        free = next((p for p in leaves if p != blow and fields[p].get('_projectileKey')), leaves[0])
        return {'attack': row(free), 'blocked': {**row(blow), 'same': 1}}
    # (one with a clip before a helper without: 桑特拉's group first tells the operator whom it is linked to)
    first = row(next((p for p in leaves if fields[p].get('_animKey')), leaves[0])) if leaves else None
    # (of a group too, whose usual attack hits once: 仇白's second blow, 罗小黑's double one)
    return {'attack': {**first, **next((m for m in map(further_hits, (fields[p] for p in leaves)) if m), {})}} if first is not None else {}


def modes_of(objects, node):
    """[(name, attack ref, blocked ref, rows under it) | None] of a unit prefab, in its own order."""
    by_pid = {pid: (path, f) for path, pid, f in tree(objects, node)}
    refs = next((f['_modes'] for _, f in by_pid.values() if '_modes' in f), [])
    out = []
    for ref in refs:
        if ref not in by_pid:
            out.append(None)
            continue
        path, f = by_pid[ref]
        rows = [(p[len(path):], pid, g) for pid, (p, g) in by_pid.items()]   # (an enemy's modes share abilities outside them)
        out.append((path.rsplit('/', 1)[-1], f.get('_attack'), f.get('_combat'), rows))
    return out


def pose_row(ref, rows):
    """The row of an attack that only plays its clip, its damage dealt by something else (EmptyAnimatedAbility: 耀骑士临光 S3): how far the
    clip is slowed down is still its own."""
    f = next((f for _, pid, f in rows if pid == ref), {})
    scale = f.get('_maxAnimScale', 1)
    return {'attack': {'max': -1 if scale < 0 else round(scale, 3)}} if '#empty' in f and f.get('_animKey') and scale != 1 else {}


def mode_row(mode, shots, clip=lambda key: key):
    _, attack, blocked, rows = mode
    out = (attack_rows(attack, rows, shots, clip) or pose_row(attack, rows)) if attack else {}
    if blocked and blocked != attack:
        out['blocked'] = attack_rows(blocked, rows, shots, clip).get('attack')
    return {k: v for k, v in out.items() if v is not None}


def clip_speeds(tables):
    """{clip: n} of the clips an animator (`_animations` of a skin or an enemy's prefab) plays n times as fast as they were made, once (a
    looped one is a walk or a pose)."""
    return {a['animName']: round(a['speed'], 3) for t in tables for a in t if not a.get('loop') and abs(a.get('speed', 1) - 1) > 1e-3}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--game', help='install directory or AB root (default: the known install locations)')
    ap.add_argument('--only', help='prefab ids, comma separated')
    ap.add_argument('--part', choices=('operators', 'enemies', 'summons'))
    ap.add_argument('--out', type=Path, required=True)
    args = ap.parse_args()
    base = locate_client(args.game)
    if not base:
        raise SystemExit('No official client found; pass --game')
    import aklz4  # noqa: F401 (register the client's LZ4 decoder before loading Unity bundles)
    import UnityPy

    load = lambda bundle: UnityPy.load(str(bundle))  # noqa: E731
    only = set(args.only.split(',')) if args.only else None
    models = json.loads((ROOT / 'data/assets.json').read_text(encoding='utf-8'))
    table = game_table('skill_table.json')
    values = lambda skill_id: {b['key']: b['value'] for b in ((table.get(skill_id) or {}).get('levels') or [{}])[-1].get('blackboard', [])}  # noqa: E731
    out, missing = {}, []
    with client_bundles(base, log=lambda msg: print(msg, file=sys.stderr)) as root:
        shots = projectiles(root, load)
        if args.part in (None, 'operators'):
            skills = {}
            for bundle in bundle_paths.glob_bundles(root / 'battle/prefabs', '[[]uc[]]skills*.ab'):
                for name, objects, node in roots(load(bundle)):
                    skills.setdefault(name, tree(objects, node))
            for char_id, ids in operator_skills().items():
                if only and char_id not in only:
                    continue
                modes = []
                for bundle in bundle_paths.glob_bundles(root / 'charpack', f'{char_id}.*'):
                    modes = modes or next((modes_of(objects, node) for name, objects, node in roots(load(bundle)) if name == char_id), [])
                if not modes or not modes[0]:
                    missing.append(char_id)
                    continue
                clips, (keys, between) = character_modes(root, char_id, load), skin_tables(root, char_id, load)
                # (a mode's own names for some keys, then the skin's clips)
                named = lambda i: (lambda key: (keys or {}).get((clips[i][2] if clips and clips[i] else {}).get(key, key), key))  # noqa: E731
                rows = {'Default': mode_row(modes[0], shots, named(0))}
                for slot, skill_id in enumerate(ids):
                    comps = skills.get(skill_id) or skills.get(re.sub(r'\[\d+\]$', '', skill_id or ''))
                    evidence = skill_row(comps, slot, clips, keys, between, values(skill_id))[1] if comps and keys else {}
                    for key, at in ((f'S{slot + 1}', evidence.get('main')), (f'S{slot + 1}~', evidence.get('held'))):
                        if at:   # (0: the default mode)
                            rows[key] = mode_row(modes[at], shots, named(at))
                    sub = next((i for i, m in enumerate(modes) if m and m[0] == f'S{slot + 1}_Sub'), None)
                    if sub and rows.get(f'S{slot + 1}', {}).get('attack', {}).get('next') and (more := longer_clip(modes[sub], named(sub))):
                        rows[f'S{slot + 1}']['attack']['next'] = more
                if speed := clip_speeds(skin_animations(root, char_id, load)):
                    rows['speed'] = speed
                out[char_id] = rows
        packs = [(args.part in (None, 'enemies'), 'battle', 'enm_pfb_*', set(models['enemies'])),
                 (args.part in (None, 'summons'), 'pkgrps', 'btl_pfb_tokens_*', set(models['tokens']))]
        for wanted, folder, pattern, names in packs:
            names = names & only if only else names
            if not wanted or not names:
                continue
            for bundle in bundle_paths.glob_bundles(root / folder, pattern):
                for name, objects, node in roots(load(bundle)):
                    if name not in names or name in out:
                        continue
                    modes = modes_of(objects, node)
                    rows = {('Default' if i == 0 else str(i) if folder == 'battle' else m[0]): mode_row(m, shots) for i, m in enumerate(modes) if m}
                    if speed := clip_speeds(f['_animations'] for _, _, f in tree(objects, node) if '_animations' in f):
                        rows['speed'] = speed
                    out[name] = {k: v for k, v in rows.items() if v}
            missing += sorted(names - set(out))
    out = {k: v for k, v in sorted(out.items()) if v}
    args.out.write_text('{\n' + ',\n'.join(f'"{c}": {json.dumps(r, ensure_ascii=False)}' for c, r in out.items()) + '\n}\n', encoding='utf-8')
    print(f'{len(out)} units, {sum(len(r) for r in out.values())} modes; without a prefab: {", ".join(missing) or "none"}')


if __name__ == '__main__':
    main()
