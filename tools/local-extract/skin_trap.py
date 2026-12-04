"""A theme's shop trap on the board (DESIGN §37.456): activity_table autoChessData.skinDataDict.<theme>.skinTrapId.

The only one so far is “全能的”可露希尔's trap_2000_acclsr (character_table 「可露希尔商店trap」): a battle token in
pkgrps/btl_pfb_tokens_*.ab whose model (TV body, the winged robot's skinned meshes, TX_trap_2000_acclsr_D) lives in
arts/maps/common/trap/trap_200.ab — in the hot-update tree, so the FX extractor's own CAB scan of the AB root misses it
and the theme run's CAB index (unity_deps.index_bundles over PersistentData + StreamingAssets) tops it up.

The trap is exported with the FX extractor's prefab exporter (fx.Exporter: the same descriptor / mesh / texture files the
official battle effects use, docs/design/vfx-format.md) into the THEME group, `themes/<id>/trap/`, never into the shared
fx store: it is part of a paid theme (the maintainer's rule of 2026-11-27), so it travels only with that theme's pack
(tools/package.mjs --theme-packs; HELD_THEME_GROUPS keeps the whole group out of the full / update / asset zips).

Beside the prefab, `trap/trap.json` (format `sp-board-trap` 1) names the files and adds what the client's board-trap
player needs (public/js/render/vfx/boardTrap.js):
  variants   the facing groups under Graphic/Mesh (`left` / `right`: node indices). Each group has its own Animator and
             its own copies of the clips (`clips`: state name → clip index into the descriptor's clips).
  machine    the AnimatorController's first layer: parameters, the default state and every state's transitions
             (destination, conditions, exit time) — machine_of below. Blend durations are recorded, not used.
Everything is (c) Hypergryph; for private, non-commercial fan use only. Nothing of it is ever committed.
"""
import json
import os
from pathlib import Path

TRAP_SUB = 'trap'
TRAP_FORMAT = 'sp-board-trap'
TRAP_VERSION = 1
# Unity AnimatorConditionMode
CONDITION_MODES = {1: 'if', 2: 'ifNot', 3: 'greater', 4: 'less', 6: 'equals', 7: 'notEqual'}
# Unity AnimatorControllerParameterType
PARAM_TYPES = {1: 'float', 3: 'int', 4: 'bool', 9: 'trigger'}


def _data(v):
    """A typetree OffsetPtr / wrapper → its payload."""
    return v.get('data', v) if isinstance(v, dict) else v


def machine_of(ctrl):
    """The first state machine of an AnimatorController typetree, as plain data (pure; tests feed a synthetic dict).

    { params: [{name, type, default}], defaultState, states: [{name, clip, speed, transitions: [{to, conditions:
    [{param, mode, threshold}], hasExitTime, exitTime, duration}]}], anyState: [...transitions] }. `clip` is the state's
    motion as the index into the controller's m_AnimationClips (the client maps it to its variant's clip by name).
    """
    tos = ctrl.get('m_TOS') or []
    names = {}
    for pair in (tos.items() if isinstance(tos, dict) else tos):
        try:
            key, val = pair
        except (TypeError, ValueError):
            continue
        names[int(key) & 0xFFFFFFFF] = val

    def name(h):
        return names.get(int(h) & 0xFFFFFFFF, f'#{int(h) & 0xFFFFFFFF}')

    c = _data(ctrl.get('m_Controller') or {})
    values = _data(c.get('m_Values') or {})
    value_array = values.get('m_ValueArray') or []
    defaults = _data(c.get('m_DefaultValues') or {})
    bools = list(defaults.get('m_BoolValues') or [])
    floats = list(defaults.get('m_FloatValues') or [])
    ints = list(defaults.get('m_IntValues') or [])
    params = []
    for v in value_array:
        v = _data(v)
        kind = PARAM_TYPES.get(int(v.get('m_Type', 0)), 'unknown')
        idx = int(v.get('m_Index', 0))
        default = None
        if kind in ('bool', 'trigger'):
            default = bool(bools[idx]) if idx < len(bools) else False
        elif kind == 'float':
            default = float(floats[idx]) if idx < len(floats) else 0.0
        elif kind == 'int':
            default = int(ints[idx]) if idx < len(ints) else 0
        params.append({'name': name(v.get('m_ID', 0)), 'type': kind, 'default': default})

    machines = c.get('m_StateMachineArray') or []
    if not machines:
        return {'params': params, 'defaultState': None, 'states': [], 'anyState': []}
    sm = _data(machines[0])
    raw_states = [_data(s) for s in (sm.get('m_StateConstantArray') or [])]
    state_names = [name(s.get('m_NameID', 0)) for s in raw_states]

    def transition(t):
        t = _data(t)
        dst = int(t.get('m_DestinationState', -1))
        conds = []
        for cc in t.get('m_ConditionConstantArray') or []:
            cc = _data(cc)
            mode = int(cc.get('m_ConditionMode', 0))
            conds.append({'param': name(cc.get('m_EventID', 0)), 'mode': CONDITION_MODES.get(mode, f'#{mode}'),
                          'threshold': float(cc.get('m_EventThreshold', 0) or 0)})
        return {
            'to': state_names[dst] if 0 <= dst < len(state_names) else None,
            'conditions': conds,
            'hasExitTime': bool(t.get('m_HasExitTime', False)),
            'exitTime': round(float(t.get('m_ExitTime', 0) or 0), 4),
            'duration': round(float(t.get('m_TransitionDuration', 0) or 0), 4),
        }

    clip_of_state = _state_clips(ctrl, raw_states)
    states = []
    for i, s in enumerate(raw_states):
        states.append({
            'name': state_names[i],
            'clip': clip_of_state[i],
            'speed': float(s.get('m_Speed', 1) or 1),
            'transitions': [transition(t) for t in (s.get('m_TransitionConstantArray') or [])],
        })
    default = int(sm.get('m_DefaultState', 0) or 0)
    return {
        'params': params,
        'defaultState': state_names[default] if 0 <= default < len(state_names) else None,
        'states': states,
        'anyState': [transition(t) for t in (sm.get('m_AnyStateTransitionConstantArray') or [])],
    }


def _state_clips(ctrl, raw_states):
    """Each state's motion as an index into m_AnimationClips (its first blend-tree leaf), or None."""
    out = []
    for s in raw_states:
        clip = None
        for tree in s.get('m_BlendTreeConstantArray') or []:
            tree = _data(tree)
            for node in tree.get('m_NodeArray') or []:
                node = _data(node)
                cid = node.get('m_ClipID')
                if cid is not None and int(cid) >= 0:
                    clip = int(cid)
                    break
            if clip is not None:
                break
        out.append(clip)
    return out


def _token_bundle(ab_root, trap_id, cache_file, log):
    import fx
    tokens = fx.container_index(ab_root, (fx.TOKEN_GLOB,), cache_file, 4, log)   # prefab key → bundle (relative)
    return tokens.get(trap_id)


def _controller(env, name):
    """The AnimatorController typetree named `name` among the loaded files, or None."""
    for f in list(env.sf.values()):
        for o in getattr(f, 'objects', {}).values():
            if o.type.name != 'AnimatorController':
                continue
            try:
                tt = o.read_typetree()
            except Exception:  # noqa: BLE001
                continue
            if tt.get('m_Name') == name:
                return tt
    return None


def _variants(desc):
    """{side: {node, animator, clips: {state clip name: index}}} for the facing groups under Graphic/Mesh."""
    nodes = desc.get('nodes') or []
    out = {}
    for i, n in enumerate(nodes):
        parent = n.get('parent')
        if n.get('name') not in ('left', 'right') or parent is None or nodes[parent].get('name') != 'Mesh':
            continue
        anim = None
        stack = list(n.get('children') or [])
        while stack and anim is None:
            k = stack.pop(0)
            if nodes[k].get('animator'):
                anim = k
            stack[0:0] = list(nodes[k].get('children') or [])
        clips = {}
        if anim is not None:
            for ci in nodes[anim]['animator'].get('clips') or []:
                clip = (desc.get('clips') or [])[ci]
                clips.setdefault(clip.get('name'), ci)
        out[n['name']] = {'node': i, 'animator': anim, 'clips': clips}
    return out


def ab_root_for(game_root, roots=()):
    """The AB root holding pkgrps/ (StreamingAssets/AB/Windows of a Windows client), or None."""
    cands = []
    if game_root:
        g = Path(game_root)
        cands += [g / 'StreamingAssets' / 'AB' / 'Windows', g]
    cands += [Path(r) for r in roots or []]
    for c in cands:
        if (c / 'pkgrps').is_dir():
            return c
    return None


def export_trap(trap_id, ab_root, cab_index, theme_dir, log, cache_dir=None):
    """Write `<theme_dir>/trap/**` for `trap_id`. Returns the written paths relative to theme_dir (trap.json last),
    or [] when the trap is not in this client."""
    import fx
    ab_root = Path(ab_root)
    cache_dir = Path(cache_dir) if cache_dir else Path(__file__).resolve().parents[2] / '.cache'
    rel = _token_bundle(ab_root, trap_id, cache_dir / 'fx' / 'tokens.json', log)
    if rel is None:
        log(f'board trap {trap_id}: not in {fx.TOKEN_GLOB}')
        return []
    cabs = fx.scan_cabs(ab_root)
    for k, v in (cab_index or {}).items():       # the hot-update tree (trap_200.ab: the model and its texture)
        cabs.setdefault(str(k).lower(), v)
    fx._init_worker(set())                       # no chained effect keys: the trap names none
    env = fx.AssetEnv(ab_root, cabs)
    roots = env.prefabs(rel)
    root = roots.get(trap_id)
    if root is None:
        log(f'board trap {trap_id}: no prefab root in {rel}')
        return []
    out = Path(theme_dir) / TRAP_SUB
    lines = []
    ex = fx.Exporter(env, out, lines.append)
    ex.out = out                                 # prefabs/, tex/, mesh/ directly under trap/
    entry = ex.prefab(trap_id, root, rel)
    for line in lines:
        log(f'  {line.strip()}')
    desc_path = out / entry['file']
    desc = json.loads(desc_path.read_text(encoding='utf-8'))
    controller = next((n['animator'].get('controller') for n in desc.get('nodes') or [] if n.get('animator')), None)
    ctrl = _controller(env, controller) if controller else None
    machine = machine_of(ctrl) if ctrl else None
    if ctrl:
        # name the states' clips: a state's m_ClipID indexes the controller's m_AnimationClips, which the exporter
        # copied into each variant's Animator in the same order
        first = next(iter(_variants(desc).values()), None)
        if first and machine:
            names_by_index = {i: name for name, i in first['clips'].items()}
            ordered = sorted(first['clips'].values())
            for st in machine['states']:
                ci = st.pop('clip')
                st['clipName'] = names_by_index.get(ordered[ci]) if ci is not None and ci < len(ordered) else None
    textures = {}
    for key, meta in sorted(ex.textures.items()):
        if not meta:
            continue
        m = dict(meta)
        for k in ('file', 'half'):
            if m.get(k):
                m[k] = f'{TRAP_SUB}/{m[k]}'
        textures[key] = m
    meshes = {key: f'{TRAP_SUB}/{meta["file"]}' for key, meta in sorted(ex.meshes.items()) if meta and meta.get('file')}
    doc = {
        'format': TRAP_FORMAT,
        'version': TRAP_VERSION,
        'id': trap_id,
        'bundle': rel,
        'prefab': f'{TRAP_SUB}/{entry["file"]}',
        'key': trap_id,
        'textures': textures,
        'meshes': meshes,
        'variants': _variants(desc),
        'machine': machine,
        'note': 'Official shop trap of the theme (skinTrapId). (c) Hypergryph; private, non-commercial fan use only.',
    }
    (out / 'trap.json').write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    files = [f'{TRAP_SUB}/{entry["file"]}']
    for m in textures.values():
        files += [m[k] for k in ('file', 'half') if m.get(k)]
    files += list(meshes.values())
    files.append(f'{TRAP_SUB}/trap.json')
    seen = set()
    written = []
    for f in files:
        if f not in seen and (Path(theme_dir) / f).is_file():
            seen.add(f)
            written.append(f)
    log(f'board trap {trap_id}: {len(written)} files ({len(meshes)} meshes, {len(textures)} textures, '
        f'{len((machine or {}).get("states") or [])} animator states)')
    return written
