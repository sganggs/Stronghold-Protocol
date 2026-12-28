#!/usr/bin/env python3
"""Which clips an operator's skills play in the official client, read from a locally installed client (optional, host-side).

The name rules of tools/assets/anim-roles.mjs guess a skill's clips from the skeleton's animation names; the client names them:
  - the skill prefab (`battle/prefabs/[uc]skills*.ab`, one GameObject per skill id): its begin clip (`_playSkillBeginAnim` +
    `_beginAnim`), a held begin / loop / end set (`_default`, the channelling skills), the clips of its cast abilities
    (`_animKey`) and the mode it switches to (blackboard `mode`, `_modeIndex`, `_extraModeIndex`, else
    `_attackBlackboardModeIndex` / `_rangeIdModeIndex`, else the mode called S<n>);
  - that mode of the character prefab (`charpack/<id>.ab`): its attack's `_animKey` and its animator hooker's
    `_replaceAnimPairs` (what stands in for Attack, Idle …);
  - the skin (`chararts/<id>.ab`, DefaultSkin): anim key → clip (`_animations`; a few keys and clips are crossed, 暴雨) and the
    clips between two others (`_mixSettings`: Idle → Skill_1_Loop plays Skill_1_Begin, Skill_1_Loop → Idle plays Skill_1_End).
Only names are written, no art: tools/assets/operator-clips.json, which tools/assets/spine.mjs applies over the name rules
(DESIGN §37.543). One entry per character, one row per skill (0-based; null: no
prefab found, the name rules stay):
  "attack"                          the skill has no clip of its own: its ordinary attacks, in the default mode
  "mode"                            the same in a mode of its own (its own pool, first-attack and downward clips)
  {"cast": clip, "begin"?, "end"?, "mode"?}   a one-shot cast; the ordinary clips before and after (end: as the skill
                                    ends), with "mode" those of a mode of its own
  {"hold": clip, "begin"?, "closing"?, "end"?}  one clip held while it runs (closing: a last clip of the skill before its end)
  {"attack": clip, "idle"?, "begin"?, "end"?}   its attacks and the pose between them (no idle: the ordinary one)
  … "first"? / "last"?              played before the first attack of a volley / after its last one
  … "down"?                         its attack, or its cast, toward a target below
  … "facing"?                       { "begin"?, "hold"?, "down"?, "idle"?, "end"?, "opening"? }: its clips on an operator deployed
                                    facing down (a mode of its own: 莱伊 S2_Down; a pose's `_down` set: 煌 S3)
  … "born"? / "die"?                in place of the deploy clip, each time (缄默德克萨斯 S2 starts at the deployment), and of the death
                                    clip while the skill is on
  … "again"?                        [clip | null, …]: of the 1st, 2nd redeployment inside the skill (贝洛内 S3 lands and returns)
  (a row of ordinary attacks with one of these: { "plain": 1, "mode"?, … })
  … "carried"?                      { "attack"?, "idle"? }: of the ordinary attacks and between them as long as the skill is carried,
                                    on or not, where they are others than usual (引星棘刺 S3, 望 S2, 傀影 S2, 安洁莉娜 S2)
  … "opening"?                      { "begin"?, "hold", "end"?, "seconds" }: a pose held first (泥岩 S3 asleep for 10 s)
  … "lead"?                         1: the begin clip is the skill's own start (`_playSkillBeginAnim`): the skill runs, and its attacks
                                    begin, from the end of that clip on (DESIGN §37.550)
  … "stage"?                        1: the begin clip is a mode of its own before the skill's (司霆惊蛰 S3_Begin: she lands): the skill runs
                                    meanwhile, its attacks begin after it

--casts writes a second table, one row per skill whose ability plays one clip once (DESIGN §37.548; null: none — a buff, a pose, a mode):
  { "clip": clip, "begin"?: clip,
    "own": 1            the client's CastSkill: a cast of its own, the attack's cooldown goes on beside it (absent: a
                        ReplacementSkill, in place of an attack and its interval),
    "by": "clip"        `_timeMode` 1: the ability lasts its clip at its own speed (the client puts the clip's length in place of its
                        `_cooldown`; absent: 0, by the attack interval), or
    "time": s           as long as this: 2, its `_cooldown`; 3, the skill's own number of the name `_cooldownKey` (塔露拉 S2),
    "fit": "stretch"    the clip is slowed down when the interval is longer than it, to its length (`_maxAnimScale` -1; a three-part
                        clip without `_fixAnimWhenCooldownSlow`; absent: never slowed down). Every one is sped up when it is shorter,
    "max": n            … or at most n times its length (瑕光 S1, 梅 S1),
    "aim": "each"       `_selectTargetTiming` 1 (BEFORE_SPELL_START): the targets are picked on every strike frame (absent: as the clip starts)
         | "lost"       … 2 (RESELECT_IF_TARGET_DEAD): as the clip starts, and anew before a hit whose first target is gone (陈 S3, 雪猎 S2)
         | "hit"        … 3 (BEFORE_FIRST_SPELL_START): on the first strike frame, for all of them,
    "delay": s          (a ReplacementSkill) it strikes this long after its start (`_preDelay`), whatever its clip has (伊芙利特 S2),
    "empty": 1          (a ReplacementSkill) it strikes with no target left too, as an attack with `_allowNoTarget` (夕 S1),
    "events": 1         `_waitAttackEventForAllAttacks`: a hit on every strike frame of the clip (absent: on the first one only),
    "more": [n, s]      `_additionalTimes` without it: n more hits, s seconds (`_triggerDelta`) apart,
    "shot": v | "life": s   its projectile's speed in tiles / s (0: it has none), or the time it takes whatever the distance }

--restarts writes a third table, one number per skill (DESIGN §37.556; null: no prefab): when the client starts the operator's
ordinary attack anew (重置普攻: the attack under way and the rest of its interval are dropped) — the sum of
  1   as the skill starts: it switches the unit's mode (a `SwitchMode` node at the start of a buff of its own, config/
      buff_template_holder.ab; `_switchToMode` of a toggle), and the attack ability of the mode it
      comes to is a new one, ready at once — with `_restartFSM` or without,
  2   as it ends: the same as the mode goes back,
  4   as its cast ends: `_resetAbilityCooldownWhenCastEnd`.

Usage:
  .venv-extract/bin/python -I tools/local-extract/skill_clips.py --out tools/assets/operator-clips.json [--raw <file>]
      [--casts tools/assets/operator-casts.json] [--restarts tools/assets/operator-restarts.json]
      [--game <install or AB root>] [--only char_010_chen,…]
--raw also writes what each row came from. Needs UnityPy + lz4 (tools/local-extract/requirements.txt); never writes game files.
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

EMPTY = (0, 0.0, '', None, [], {})
# A mode of its own for the way into and out of a skill (云迹 S1_TakeOff → S1 → S1_Landing, 风絮 S1_FlyStart, 琳琅诗怀雅 S3_End):
# it only plays its attack's clip. Two of them = begin and end in the prefab's order (司霆惊蛰 lands first and takes off last).
PASSAGE = re.compile(r'(?i)^S(\d)_?(TakeOff|Landing|FlyStart|FlyEnd|End)$')


def plain(value):
    """A type tree value without its empty parts; a reference becomes '@<path id>'."""
    if isinstance(value, dict):
        if set(value) == {'m_FileID', 'm_PathID'}:
            return f"@{value['m_PathID']}" if value['m_PathID'] else 0
        out = {k: plain(v) for k, v in value.items()}
        return {k: v for k, v in out.items() if v not in EMPTY}
    if isinstance(value, list):
        return [plain(v) for v in value]
    return value


def tree(objects, transform):
    """[(path, component path id, fields)] of a GameObject and everything under it."""
    rows = []

    def walk(node, path):
        go = objects[node['m_GameObject']['m_PathID']].read_typetree()
        here = f"{path}/{go['m_Name']}" if path else go['m_Name']
        for ref in go['m_Component']:
            pid = (ref.get('component') or ref)['m_PathID']
            obj = objects.get(pid)
            if obj is not None and obj.type.name == 'MonoBehaviour':
                body = obj.read_typetree()
                fields = {k: v for k, v in ((k, plain(v)) for k, v in body.items() if not k.startswith('m_')) if v not in EMPTY}
                if '_recoverSpIfTargetDead' in body:   # only a ReplacementSkill has the field, only a CastSkill the other (their
                    fields['#own'] = 0                 # class names sit in another bundle)
                elif '_switchToState' in body:
                    fields['#own'] = 1
                if '_affectedBySlowDown' in body and not any(k in body for k in ('_atkScale', '_isHpRatio', '_actions')):
                    fields['#empty'] = 1   # an EmptyAnimatedAbility: a placeholder that hits nobody
                rows.append((here, f'@{pid}', fields))
        for child in node['m_Children']:
            walk(objects[child['m_PathID']].read_typetree(), here)

    walk(transform, '')
    return rows


def roots(env):
    """(name, objects, transform) of every prefab root of a loaded bundle."""
    for file in {id(o.assets_file): o.assets_file for o in env.objects}.values():
        for obj in list(file.objects.values()):
            if obj.type.name not in ('Transform', 'RectTransform'):
                continue
            node = obj.read_typetree()
            if not node['m_Father']['m_PathID']:
                yield file.objects[node['m_GameObject']['m_PathID']].read_typetree()['m_Name'], file.objects, node


def projectiles(root, load):
    """{projectile key in lower case: {'shot': tiles / s} | {'life': s}} of every projectile prefab."""
    out = {}
    for bundle in bundle_paths.glob_bundles(root / 'battle/prefabs', '[[]uc[]]projectiles*.ab'):
        for name, objects, node in roots(load(bundle)):
            if not name.lower().startswith('projectile'):
                continue
            rows = [f for _, _, f in tree(objects, node)]
            own = next((f for f in rows if '_lifeTimeType' in f or '_hitNumType' in f), {})
            speed = next((f['_speed'] for f in rows if f.get('_speed') and ('_rotateToTarget' in f or '_comeBackSpeedScale' in f or '_forceReachedWhenTimeup' in f)), None)
            timed = next((f for f in rows if f.get('_time') and ('_startDuration' in f or '_yAnimateSpeed' in f)), None)
            at_once = next((f for f in rows if f.get('_immediatelyReach') and f.get('_checkReached')), None)
            if speed:
                how = {'shot': round(speed, 3)}
            elif timed:   # (AmiyaS2Movement, AmiyaDefaultMovement: as long whatever the distance)
                how = {'life': round(timed['_time'] + timed.get('_startDuration', 0), 3)}
            elif at_once:
                how = {'life': round(at_once.get('_delayToStart', 0) + (at_once.get('_delayTime', 0) if at_once.get('_delayAfterReached') else 0), 3)}
            else:
                how = {'life': round(own.get('_lifeTime', 0), 3)}
            out[name.lower()] = how
    return out


def duration_keys(value, out):
    """The blackboard keys an ability takes its time from: its own (first), then its buffs'."""
    if isinstance(value, dict):
        for k in ('_durationKey', 'durationKey'):
            if isinstance(value.get(k), str):
                out.append(value[k])
        for v in value.values():
            duration_keys(v, out)
    elif isinstance(value, list):
        for v in value:
            duration_keys(v, out)


def blackboard_modes(value, out):
    if isinstance(value, dict):
        if 'token' in str(value.get('buffKey', '')):   # the mode of the operator's summons (白铁 S2: ironmn_s_2[token_mode])
            return
        if value.get('key') == 'mode' and 'value' in value:
            out.append(int(value['value']))
        for v in value.values():
            blackboard_modes(v, out)
    elif isinstance(value, list):
        for v in value:
            blackboard_modes(v, out)


def character_modes(ab_root, char_id, load):
    """The character prefab's modes, in its own order: [(name, attack path id, {anim key: the key in its place}, rows under it) | None]."""
    for bundle in bundle_paths.glob_bundles(ab_root / 'charpack', f'{char_id}.*'):
        for name, objects, node in roots(load(bundle)):
            if name != char_id:
                continue
            by_pid = {}
            for path, pid, fields in tree(objects, node):
                by_pid[pid] = (path, fields)
            refs = next((f['_modes'] for _, f in by_pid.values() if '_modes' in f), [])
            modes = []
            for ref in refs:
                if ref not in by_pid:
                    modes.append(None)
                    continue
                path, fields = by_pid[ref]
                below = [(p[len(path):], pid, f) for pid, (p, f) in by_pid.items() if p == path or p.startswith(path + '/')]
                # (the hooker the mode refers to, wherever it sits: 极光's is on the prefab's Modes object, 异客's on Graphic)
                pairs = by_pid.get(fields.get('_animatorHooker'), ('', {}))[1].get('_replaceAnimPairs', [])
                modes.append((path.rsplit('/', 1)[-1], fields.get('_attack'), {p.get('fromAnimKey'): p.get('toAnimKey') for p in pairs}, below))
            return modes
    return []


def skin_bodies(ab_root, char_id, load):
    """The behaviours of the character's DefaultSkin with a key → clip table."""
    for bundle in bundle_paths.glob_bundles(ab_root / 'chararts', f'{char_id}.*'):
        for obj in load(bundle).objects:
            if obj.type.name != 'MonoBehaviour':
                continue
            try:
                body = obj.read_typetree()
            except Exception:  # an object UnityPy cannot read is not ours
                continue
            if '_animations' in body:
                yield body


def skin_animations(ab_root, char_id, load):
    """The `_animations` tables of the DefaultSkin (the first one is what skin_tables reads)."""
    return [body['_animations'] for body in skin_bodies(ab_root, char_id, load)][:1]


def skin_tables(ab_root, char_id, load):
    """(key → clip, {(source clip, target clip): clip between}) of the character's DefaultSkin."""
    for body in skin_bodies(ab_root, char_id, load):
        keys = {a['animKey']: a['animName'] for a in body['_animations']}
        named = lambda k: keys.get(k, k)  # noqa: E731
        between = {(named(m['sourceAnimName']), named(m['targetAnimName'])): named(m['mixAnimName']) for m in body.get('_mixSettings') or []}
        return keys, between
    return {}, {}


def abilities(ref, rows):
    """The path ids of an attack's abilities, the usual one first. A selectable group takes the first config whose trigger holds:
    its last one is the plain attack, the ones before it special (焰尾 S3's stronger blow, 涤火杰西卡 S3's bomb) — but 莱伊's reload
    comes last; every other group has its children in order (a random or in-turn pool, 黍 S3's attack before her heal)."""
    path, f = next(((p, f) for p, pid, f in rows if pid == ref), ('', {}))
    kids = [c.get('_ability') for c in f.get('_abilityConfigs', [])][::-1]
    named = {pid: p.rsplit('/', 1)[-1] for p, pid, _ in rows}
    kids = sorted(kids, key=lambda k: 'Reload' in named.get(k, '')) or f.get('_abilities', [])
    return [ref] + [x for k in kids for x in abilities(k, rows)]


def mode_clips(mode, keys):
    """What an operator shows in one mode: { attack: [clips], down: [clips], idle: clip, first, last: the clips around a volley }; the usual clip first."""
    _, attack_ref, swap, rows = mode
    clip = lambda key: keys.get(swap.get(key, key)) if key else None  # noqa: E731
    # an effect emitter that plays one clip of a group for the attack's (赫德雷 S2: Attack → Skill_2_Loop_A / _B)
    group = {f['_sourceAnimKey']: [g['anim'] for g in f.get('_replaceGroup', []) if g.get('anim')] for _, _, f in rows if f.get('_sourceAnimKey')}
    out = {'attack': [], 'down': [], 'idle': clip('Idle'), 'first': None, 'last': None}
    order = {pid: i for i, pid in enumerate(abilities(attack_ref, rows))}
    at = {path for path, pid, _ in rows if pid in order}
    for path, pid, f in sorted(rows, key=lambda r: order.get(r[1], len(order))):   # (a stable sort: the rest in the prefab's order)
        if path not in at and not re.search(r'/(Attack|Heal)', path):
            continue
        below = f['_down'].get('oneshotAnim') if f.get('_overrideDownAnimation') and isinstance(f.get('_down'), dict) else None
        for value, into in ((f.get('_animKey'), 'attack'), (f.get('_oneshotAnim'), 'attack'), (f.get('_downAnimKey'), 'down'), (below, 'down')):
            for key in group.get(value) or [value]:
                c = clip(key)
                if c and c not in out[into]:
                    out[into].append(c)
        if f.get('_beginAnim') and f.get('_onlyPlayBeginAnimWhenFirstAttack') and 'Reload' not in path.rsplit('/', 1)[-1]:
            out['first'] = out['first'] or clip(f['_beginAnim'])   # (莱伊's ReloadAttack: how she breaks off a reload)
        three = f.get('_default') if isinstance(f.get('_default'), dict) else {}
        if path in at and clip(three.get('loopAnim')) and clip(three['loopAnim']) != out['idle']:
            # an attack that is itself a begin / loop / end set (歌蕾蒂娅 S2; 蕾缪安 S2's aim)
            out['attack'].append(clip(three['loopAnim']))
            out['first'], out['last'] = out['first'] or clip(three.get('beginAnim')), out['last'] or clip(three.get('endAnim'))
        after = clip(f.get('_endAnimKey'))
        if after and after != out['idle'] and 'idle' not in after.lower() and after not in out['attack']:
            out['last'] = out['last'] or after
        if path.endswith('/FirstAttack') and clip(f.get('_animKey')):
            out['opening'] = clip(f['_animKey'])   # the skill's first attack has a clip of its own (折桠 S2)
    return out


def down_twin(modes, main):
    """The mode an operator facing down is in instead of modes[main] (莱伊 S2_Down, 娜仁图亚 S2[Down], 号角 S3(D), 灰毫 S2(LR) → S2(D)), or None."""
    stem = re.sub(r'\(LR\)$', '', modes[main][0])
    return next((m for m in modes if m and re.fullmatch(rf'(?i){re.escape(stem)}(_down|\[down\]|\(down\)|\[d\]|\(d\))', m[0])), None)


def passages(modes, slot, main, keys):
    """(begin clip, end clip) of the modes around a skill's own one (PASSAGE); `main`: that one's index."""
    found = [(i, mode_clips(m, keys)['attack'][:1]) for i, m in enumerate(modes)
             if m and (hit := PASSAGE.match(m[0])) and int(hit[1]) == slot + 1 and i != main]
    found = [(i, c[0]) for i, c in found if c]
    if len(found) == 2:
        return found[0][1], found[1][1]
    if len(found) == 1:
        return (None, found[0][1]) if main is None or found[0][0] > main else (found[0][1], None)
    return None, None


# The modes an operator is redeployed in during a skill (赤刃明霄陈 S2Respawn, 贝洛内 S3_Resapwn / S3_Restore, Mon3tr S3_Reborn)
REDEPLOY = re.compile(r'(?i)^S(\d)_?(Respawn|Resapwn|Reborn|Restore)')

# Skills whose cast is two abilities in a row, each with a clip of its own (艾丽妮 S3: a slash, then her shots).
IN_A_ROW = ('skchr_irene_3', 'skchr_chyue_2')
# a skill whose carrier stands in a mode with clips of its own all along, the skill on or not: the root skill's `_defaultModeIndex`
# with nothing that switches away from it (止颂 S2, 弑君者 leave theirs with the skill's own time), or a mode buff without an end (凯瑟琳 S1)
CARRIED = ('skchr_thorn2_3', 'skchr_wang_2', 'skchr_phatom_2', 'skchr_cathy_1', 'skchr_aglina_2', 'skchr_aglina_3')
# a moment whose mode a later cast switches to for good (重岳 S3's 【变身】: render/units.js FORMS)
CHANGES = ('skchr_chyue_3',)


def skill_row(comps, slot, modes, keys, between, values):
    """(row, evidence) of one skill: see the header. `comps`: [(path, pid, fields)] of its prefab; `values`: its blackboard."""
    clip = lambda key: keys.get(key) if key else None  # noqa: E731
    begin = begin_down = hold = opening = finale = ends = facing = lead = None
    casts, picked, hints, parts, after, below = [], [], [], {}, {}, {}
    for path, _, f in comps:
        if f.get('_playSkillBeginAnim') and f.get('_beginAnim'):
            begin, begin_down = clip(f['_beginAnim']), clip(f.get('_beginAnimDown'))
            lead = begin   # the skill's own start: it runs from the end of this clip on
            ends = clip(f.get('_endAnim'))   # (ToggleSkillWithEndAnimation: 林 S1, 赫德雷 S2)
        three = f.get('_default') if isinstance(f.get('_default'), dict) else None
        under = f['_down'] if f.get('_overrideDownAnimation') and isinstance(f.get('_down'), dict) else {}
        if three and three.get('loopAnim'):
            held = [clip(three.get(k)) for k in ('beginAnim', 'loopAnim', 'endAnim')]
            held_down = {k: clip(under.get(v)) for k, v in (('begin', 'beginAnim'), ('hold', 'loopAnim'), ('end', 'endAnim'))}
            times = []
            for p, _, g in comps:
                if p == path:
                    duration_keys(g, times)
            if 'final' in path.rsplit('/', 1)[-1].lower():
                finale = held       # the last of several abilities (歌蕾蒂娅 S3 stands chanting, then casts her net)
            elif '/' in path and times and times[0] != 'duration' and values.get(times[0], 0) > 0:
                # the first of several, with a time of its own (泥岩 S3 `sleep`, 谬因 S3 `charge_time`, 古米 S2 `disarm`)
                opening = {'begin': held[0], 'hold': held[1], 'end': held[2], 'seconds': round(values[times[0]], 3)}
                facing = {'opening': {**held_down, 'seconds': opening['seconds']}} if held_down['hold'] else None
            else:
                hold = held
                facing = held_down if held_down['hold'] else None
        shown = clip(f.get('_animKey')) or clip(f.get('_oneshotAnim'))
        if shown:
            casts.append((path, shown))
            below[shown] = below.get(shown) or clip(f.get('_downAnimKey'))
        for s in f.get('_settings') or []:   # a clip played on an event of the ability (Mon3tr S3/RespawnEnd)
            if isinstance(s, dict) and clip(s.get('anim')) and re.search(r'(?i)(final|end)$', path):
                casts.append((path, clip(s['anim'])))
        if clip(f.get('_endAnimKey')):
            after.setdefault(path, clip(f['_endAnimKey']))
        if clip(f.get('_oneshotAnim')):   # one cast in three clips (菲亚梅塔 S2)
            parts[clip(f['_oneshotAnim'])] = (clip(f.get('_beginAnim')), clip(f.get('_endAnim')))
            if clip(under.get('oneshotAnim')):   # (莱伊 S1)
                below[shown] = clip(under['oneshotAnim'])
                facing = {'begin': clip(under.get('beginAnim')), 'end': clip(under.get('endAnim'))}
        if f.get('_modeIndex', -1) > 0:
            picked.append(f['_modeIndex'])
        picked += f.get('_extraModeIndex', [])
        blackboard_modes(f, picked)
        hints += [f[k] for k in ('_attackBlackboardModeIndex', '_rangeIdModeIndex') if f.get(k, -1) > 0]
    if not picked:
        # (灰毫 S2 has a mode per direction: left / right is the side view)
        picked = hints or [i for i, m in enumerate(modes) if m and re.fullmatch(rf'[Ss]k?_?{slot + 1}(\(LR\))?', m[0])]
    base = mode_clips(modes[0], keys) if modes and modes[0] else {'attack': [], 'down': [], 'idle': keys.get('Idle')}
    picked = [i for i in dict.fromkeys(picked) if 0 <= i < len(modes) and modes[i]]
    if all(PASSAGE.match(modes[i][0]) for i in picked):   # only a way in or out: the skill's own mode is the one between
        picked = [i for i, m in enumerate(modes) if m and re.fullmatch(rf'(?i)S_?{slot + 1}(_?FlyLoop)?', m[0])] or picked
    main = next((i for i in picked if not PASSAGE.match(modes[i][0])), None)
    # 乌尔比安 S3: its mode lasts until he lands by the anchor, where he fights in another one
    main = next((i for i, m in enumerate(modes) if m and re.fullmatch(rf'S{slot + 1}_Respawn_A', m[0])), main)
    in_mode = mode_clips(modes[main], keys) if main is not None else None
    if in_mode and (twin := down_twin(modes, main)):
        other = mode_clips(twin, keys)
        strike = next((c for c in other['down'] or other['attack'] if c not in in_mode['attack']), None)
        idle = other['idle'] if other['idle'] not in (in_mode['idle'], base['idle']) else None
        facing = {**(facing or {}), 'begin': begin_down if begin_down != begin else None, 'down': strike, 'idle': idle,
                  'end': next((between[(c, base['idle'])] for c in (idle, strike) if (c, base['idle']) in between), None)}
    into, out_of = passages(modes, slot, main, keys)
    final = [(p, c) for p, c in casts if re.search(r'(?i)(final|end)', p.rsplit('/', 1)[-1])]   # (灵知 S3/FinalAttack, 乌尔比安 S3/RespawnEnd)
    closing = final[0][1] if final else None
    casts = [x for x in casts if x not in final] or casts
    evidence = {'begin': begin, 'hold': hold, 'opening': opening, 'finale': finale, 'casts': casts, 'modes': [f'{i} {modes[i][0]}' for i in picked],
                'mode': in_mode, 'base': base, 'around': [into, out_of, closing, ends], 'main': main}
    row = {}
    if finale and in_mode and in_mode['idle'] != base['idle']:
        row = {'begin': begin or next((c for _, c in casts), None), 'hold': in_mode['idle'], 'closing': finale[0], 'end': finale[2]}
        casts = []
    elif hold and hold[1] == (in_mode or {}).get('idle') and [c for c in in_mode['attack'] if c not in base['attack']]:
        # the pose is the mode's idle, and the mode has an attack of its own (杰克 S2: he strikes back out of his stance)
        row = {'begin': hold[0] or begin, 'attack': in_mode['attack'][0], 'idle': hold[1], 'end': hold[2]}
    elif hold and hold[1]:
        row = {'begin': hold[0] or begin, 'hold': hold[1], 'end': hold[2]}
    elif in_mode:
        own = [c for c in in_mode['attack'] if c not in base['attack']]
        idle = in_mode['idle'] if in_mode['idle'] != base['idle'] else None
        if own and in_mode['attack'][0] in base['attack']:
            # its attacks are ordinary ones, some of its turns another action with a clip of its own (琳琅诗怀雅 S1 heals, S2 throws a bomb)
            row = {'cast': own[0]}
        elif own:
            row = {'attack': own[0], 'idle': idle}
        elif idle and casts and casts[0][1] not in base['attack']:
            row = {'cast': casts[0][1]}   # (the mode is the charged stance before the cast: 薇薇安娜 S1)
        elif idle:
            # no attack in the mode: the pose is held; its ordinary attack goes on: the pose stands between those
            row = {'attack': in_mode['attack'][0], 'idle': idle} if in_mode['attack'] else {'hold': idle}
        elif casts and casts[0][1] not in base['attack']:
            row = {'cast': casts[0][1]}
        elif begin:
            row = {'cast': begin}
        if row and 'cast' not in row:
            row['begin'] = begin or into or in_mode.get('opening')
            row['end'] = row.get('end') or out_of
            for k in ('first', 'last'):
                row[k] = in_mode[k] if in_mode[k] != base[k] or 'attack' in row and row['attack'] in base['attack'] else None
    elif casts and casts[0][1] not in base['attack']:
        row = {'cast': casts[0][1], 'begin': begin}
    elif begin or into:
        row = {'cast': begin or into, 'end': out_of}
    if row and 'cast' not in row:
        stay = [c for c in (row.get('idle'), row.get('hold'), row.get('attack')) if c]
        rest = base['idle']
        row['begin'] = row.get('begin') or next((between[(rest, c)] for c in stay if (rest, c) in between), None)
        row['end'] = row.get('end') or next((between[(c, rest)] for c in stay if (c, rest) in between), None) or closing
        own_cast = next((c for _, c in casts if c not in base['attack'] and c not in row.values() and c != closing), None)
        row['begin'] = row['begin'] or own_cast
        if row.get('attack') and in_mode and in_mode['down'] and in_mode['down'][0] not in (row['attack'], *base['down']):
            row['down'] = in_mode['down'][0]
        if row.get('attack') and row.get('idle'):
            row['first'] = row.get('first') or between.get((row['idle'], row['attack']))
            row['last'] = row.get('last') or between.get((row['attack'], row['idle']))
    if row.get('cast') in parts:
        row['begin'], row['end'] = row.get('begin') or parts[row['cast']][0], row.get('end') or parts[row['cast']][1]
    if row.get('cast'):
        # the clip after it: the cast's own (陈 S1, 左乐 S1), the skin's between it and the idle (雪猎 S2), its last blow (锏 S3)
        own_end = next((after[p] for p, c in casts if c == row['cast'] and p in after), None)
        if own_end in (row['cast'], base['idle'], (in_mode or {}).get('idle'), *base['attack']) or 'idle' in str(own_end).lower():
            own_end = None
        row['end'] = row.get('end') or own_end or between.get((row['cast'], base['idle'])) or closing
        row['down'] = below.get(row['cast'])
    if row:
        row['end'] = row.get('end') or ends
    if comps[0][0].split('/')[0] in IN_A_ROW and len(casts) > 1:
        row = {**row, 'begin': casts[0][1], 'cast': casts[-1][1]}
    row = {k: row[k] for k in ('begin', 'cast', 'hold', 'first', 'attack', 'down', 'last', 'idle', 'closing', 'end') if row.get(k)}
    if facing and row:
        facing = {k: {a: b for a, b in v.items() if b} if isinstance(v, dict) else v for k, v in facing.items() if v}
        if facing:
            row['facing'] = facing
    if opening:
        row = {**(row or {'attack': base['attack'][0]}), 'opening': {k: v for k, v in opening.items() if v}}
    if row.get('cast') and picked:
        row['mode'] = 1
    swapped = lambda m, key: clip(m[2][key]) if key in m[2] and m[2][key] != key else None  # noqa: E731
    # (the way back, S3_Restore, comes last whatever the prefab's order: Mon3tr)
    again = [swapped(m, 'Born') for m in sorted((m for m in modes if m), key=lambda m: 'Restore' in m[0]) if (hit := REDEPLOY.match(m[0])) and int(hit[1]) == slot + 1]
    own = {'born': swapped(modes[main], 'Born') if main is not None and not into and not REDEPLOY.match(modes[main][0]) else None,
           'die': swapped(modes[main], 'Die') if main is not None else None, 'again': again if any(again) else None}
    if own['die'] == row.get('end'):   # (Mon3tr S3 leaves for her way back with it)
        own['die'] = None
    own = {k: v for k, v in own.items() if v}
    name = comps[0][0].split('/')[0]
    if name in CHANGES:
        row = {'cast': casts[0][1]}
    if name in CARRIED:
        held = next((f['_defaultModeIndex'] for _, _, f in comps if (f.get('_defaultModeIndex') or -1) >= 0), main)
        evidence['held'] = held
        stance, usual = mode_clips(modes[held], keys), {'attack': base['attack'][0], 'idle': base['idle']}
        stance = {'attack': next(iter(stance['attack']), None), 'idle': stance['idle']}
        if not row.get('hold'):   # (安洁莉娜 keeps the clips of the skill itself; 望's clip is his pieces' order: CastTokenSkill)
            row = {'cast': casts[0][1]} if casts and name != 'skchr_wang_2' else {'plain': 1}
        row['carried'] = {k: v for k, v in stance.items() if v and v != usual[k]}
    if lead and row.get('begin') == lead:
        row['lead'] = 1
    elif into and row.get('begin') == into:
        row['stage'] = 1
    if own:
        row = {**(row or {'plain': 1, **({'mode': 1} if picked else {})}), **own}
    return row or ('mode' if picked else 'attack'), evidence


def cast_row(comps, keys, shots, numbers):
    """The --casts row of one skill, or None. The first ability with a clip that waits for its strike frame is the cast (an enemy's
    and an empty tile's variant play the same one: 锡人 S2)."""
    clip = lambda key: keys.get(key) if key else None  # noqa: E731
    own = next((f['#own'] for _, _, f in comps if '#own' in f), None)
    if own is None:
        return None
    for path, _, f in comps:
        # (or, in an attack's place, one that strikes a time of its own after it starts: 伊芙利特 S2)
        delay = 0 if own or f.get('_waitForAttackEvent') else round(f.get('_preDelay') or 0, 3)
        if not (f.get('_waitForAttackEvent') or delay) or not ('_cooldownKey' in f):
            continue
        parts = next((g for p, _, g in comps if p == path and clip(g.get('_oneshotAnim'))), {})
        shown = clip(f.get('_animKey')) or clip(parts.get('_oneshotAnim'))
        if not shown:
            continue
        mode = f.get('_timeMode')
        row = {'clip': shown, 'begin': clip(parts.get('_beginAnim')), 'own': own, 'by': 'clip' if mode else None}
        if mode in (2, 3):
            row['time'] = round((numbers.get(f['_cooldownKey']) if mode == 3 else None) or f.get('_cooldown') or 0, 3)
        if (not row['by'] or row.get('time')) and f.get('_maxAnimScale') == -1.0 and not parts.get('_fixAnimWhenCooldownSlow'):
            row['fit'] = 'stretch'
        elif not row['by'] and f.get('_maxAnimScale', 1) not in (1, -1):
            row['max'] = round(f['_maxAnimScale'], 3)
        row['aim'] = {1: 'each', 2: 'lost', 3: 'hit'}.get(f.get('_selectTargetTiming'))
        row['delay'] = delay
        if not own and f.get('_allowNoTarget'):
            row['empty'] = 1
        if f.get('_waitAttackEventForAllAttacks'):
            row['events'] = 1
        elif f.get('_additionalTimes'):
            row['more'] = [f['_additionalTimes'], round(f.get('_triggerDelta', 0), 3)]
        row = {k: v for k, v in row.items() if v}
        if f.get('_projectileKey'):
            row.update(shots.get(f['_projectileKey'].lower(), {}))
        elif own == 0 or '_atkScaleKey' in f:
            row['shot'] = 0
        return row
    return None


# when a skill starts the ordinary attack anew (--restarts)
AT_START, AT_END, AT_CAST_END = 1, 2, 4


def template_switches(root, load):
    """{buff template: AT_START | AT_END}: the templates that switch the unit's mode, by the event."""
    from fx import BUFF_EVENTS, BUFF_TEMPLATES, event_name, graph_nodes
    when = {'ON_BUFF_START': AT_START, 'ON_BUFF_FINISH': AT_END, 'ON_BUFF_DISABLE': AT_END, 'ON_SKILL_FINISH': AT_END}
    out = {}
    holder = bundle_paths.resolve(root, BUFF_TEMPLATES)
    if holder is None:
        raise SystemExit(f'no {BUFF_TEMPLATES} in this client')
    for obj in load(holder).objects:
        if obj.type.name != 'MonoBehaviour':
            continue
        for t in obj.read_typetree().get('_templates') or []:
            for item in ((t.get('eventToActions') or {}).get('_items') or []):
                bit = when.get(event_name(BUFF_EVENTS, item.get('key')))
                for kind, n in graph_nodes((item.get('value') or {}).get('SerializedState')) if bit else []:
                    if kind == 'SwitchMode':
                        # (a buff that starts by putting the usual mode, 0, back marks the skill's end: 歌蕾蒂娅 S3)
                        usual = n.get('_restoreDefault') or not (n.get('_loadModeFromBlackboard') or n.get('_modeIndex'))
                        out[t['templateKey']] = out.get(t['templateKey'], 0) | (AT_END if usual else bit)
    return out


def restart_bits(comps, templates):
    """The --restarts number of one skill."""
    bits = 0

    def walk(value):
        nonlocal bits
        if isinstance(value, dict):
            if 'token' in str(value.get('buffKey', '')):   # the mode of the operator's summons (白铁 S1)
                return
            bits |= templates.get(value.get('templateKey') or value.get('buffKey'), 0)
            for key, v in value.items():
                if key != '_unmanagedBuffsWhenToggleOn':   # a stance of the full SP bar, not of the skill (斥罪, 薇薇安娜, 锏 S1)
                    walk(v)
        elif isinstance(value, list):
            for v in value:
                walk(v)

    for path, _, f in comps:
        walk(f)
        if '/' not in path and f.get('_switchToMode', 0) > 0:
            bits |= AT_START | AT_END   # a toggle's own mode (山 S2, 乌有 S2)
        if f.get('_resetAbilityCooldownWhenCastEnd'):
            bits |= AT_CAST_END
    return bits


def game_table(name):
    """The newest cached copy of one game data table."""
    found = sorted((ROOT / '.cache').glob(f'gamedata@*/excel/{name}'), key=lambda p: p.stat().st_mtime)
    if not found:
        raise SystemExit(f'no cached {name}: run npm run data first')
    return json.loads(found[-1].read_text(encoding='utf-8'))


def operator_skills():
    """{char id: [skill id]} of every operator with a model in data/assets.json (its skill list from the cached game data)."""
    chars = json.loads((ROOT / 'data/assets.json').read_text(encoding='utf-8'))['chars']
    tables = {**game_table('character_table.json'), **game_table('char_patch_table.json').get('patchChars', {})}
    return {c: [s['skillId'] for s in tables[c]['skills']] for c in sorted(chars) if c in tables and tables[c].get('skills')}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--game', help='install directory or AB root (default: the known install locations)')
    ap.add_argument('--only', help='character ids, comma separated')
    ap.add_argument('--out', type=Path, required=True)
    ap.add_argument('--raw', type=Path, help='also write what each row came from')
    ap.add_argument('--casts', type=Path, help='also write how each cast is timed')
    ap.add_argument('--restarts', type=Path, help='also write when each skill starts the ordinary attack anew')
    args = ap.parse_args()
    base = locate_client(args.game)
    if not base:
        raise SystemExit('No official client found; pass --game')
    import aklz4  # noqa: F401 (register the client's LZ4 decoder before loading Unity bundles)
    import UnityPy

    load = lambda bundle: UnityPy.load(str(bundle))  # noqa: E731
    wanted = operator_skills()
    if args.only:
        wanted = {c: wanted[c] for c in args.only.split(',')}
    table = game_table('skill_table.json')
    values = lambda skill_id: {b['key']: b['value'] for b in ((table.get(skill_id) or {}).get('levels') or [{}])[-1].get('blackboard', [])}  # noqa: E731
    out, raw, casts, restarts, missing = {}, {}, {}, {}, []
    with client_bundles(base, log=lambda msg: print(msg, file=sys.stderr)) as root:
        skills = {}
        for bundle in bundle_paths.glob_bundles(root / 'battle/prefabs', '[[]uc[]]skills*.ab'):
            for name, objects, node in roots(load(bundle)):
                skills.setdefault(name, tree(objects, node))
        templates = template_switches(root, load) if args.restarts else {}
        shots = projectiles(root, load) if args.casts else {}
        for char_id, ids in wanted.items():
            modes = character_modes(root, char_id, load)
            keys, between = skin_tables(root, char_id, load)
            if not modes or not keys:
                missing.append(char_id)
                continue
            rows, timed, anew = [], [], []
            for slot, skill_id in enumerate(ids):
                comps = skills.get(skill_id) or skills.get(re.sub(r'\[\d+\]$', '', skill_id or ''))
                row, evidence = skill_row(comps, slot, modes, keys, between, values(skill_id)) if comps else (None, None)
                if comps is None:
                    missing.append(skill_id)
                rows.append(row)
                timed.append(cast_row(comps, keys, shots, values(skill_id)) if comps else None)
                anew.append(restart_bits(comps, templates) if comps else None)
                raw[f'{char_id}/{slot}'] = {'skill': skill_id, 'row': row, **(evidence or {})}
            out[char_id] = rows
            if any(timed):
                casts[char_id] = timed
            restarts[char_id] = anew
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text('{\n' + ',\n'.join(f'"{c}": {json.dumps(r, ensure_ascii=False)}' for c, r in out.items()) + '\n}\n', encoding='utf-8')
    if args.casts:
        args.casts.write_text('{\n' + ',\n'.join(f'"{c}": {json.dumps(r, ensure_ascii=False)}' for c, r in casts.items()) + '\n}\n', encoding='utf-8')
    if args.restarts:
        args.restarts.write_text('{\n' + ',\n'.join(f'"{c}": {json.dumps(r)}' for c, r in restarts.items()) + '\n}\n', encoding='utf-8')
    if args.raw:
        args.raw.write_text(json.dumps(raw, ensure_ascii=False, indent=0) + '\n', encoding='utf-8')
    print(f'{len(out)} characters, {sum(len(r) for r in out.values())} skills; without a prefab: {", ".join(dict.fromkeys(filter(None, missing))) or "none"}')


if __name__ == '__main__':
    main()
