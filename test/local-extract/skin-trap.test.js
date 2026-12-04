// tools/local-extract/skin_trap.py (DESIGN §37.456): a theme's shop trap — pure rules only, no Unity bundle and no
// official file. The AnimatorController typetree and the descriptor are synthetic, shaped like trap_2000_acclsr's.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const TOOL = path.join(ROOT, 'tools/local-extract');
const PY = ['python3', 'python'].find((bin) => spawnSync(bin, ['--version']).status === 0);

function py(code) {
  const src = `import sys, json, tempfile, os
sys.path.insert(0, ${JSON.stringify(TOOL)})
import skin_trap as s
${code}`;
  const r = spawnSync(PY, ['-I', '-B', '-c', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

describe('skin_trap (no UnityPy)', { skip: !PY && 'no python3' }, () => {
  test('machine_of: parameters, default state, transitions with their conditions and exit times', () => {
    const out = py(`
H = {'begin': 11, 'rest_loop': 12, 'battle_begin': 13, 'Bool_rest': 21, 'rest_click': 22}
ctrl = {
  'm_TOS': [[v, k] for k, v in H.items()],
  'm_AnimationClips': [{}, {}, {}],
  'm_Controller': {
    'm_Values': {'data': {'m_ValueArray': [{'m_ID': 21, 'm_Type': 4, 'm_Index': 0}, {'m_ID': 22, 'm_Type': 9, 'm_Index': 1}]}},
    'm_DefaultValues': {'data': {'m_BoolValues': [True, False]}},
    'm_StateMachineArray': [{'data': {
      'm_DefaultState': 0,
      'm_StateConstantArray': [
        {'data': {'m_NameID': 11, 'm_Speed': 1, 'm_BlendTreeConstantArray': [{'data': {'m_NodeArray': [{'data': {'m_ClipID': 0}}]}}],
                  'm_TransitionConstantArray': [
                    {'data': {'m_DestinationState': 1, 'm_HasExitTime': True, 'm_ExitTime': 1.0, 'm_TransitionDuration': 0,
                              'm_ConditionConstantArray': [{'data': {'m_ConditionMode': 1, 'm_EventID': 21, 'm_EventThreshold': 0}}]}},
                    {'data': {'m_DestinationState': 2, 'm_HasExitTime': True, 'm_ExitTime': 1.0, 'm_TransitionDuration': 0,
                              'm_ConditionConstantArray': [{'data': {'m_ConditionMode': 2, 'm_EventID': 21, 'm_EventThreshold': 0}}]}}]}},
        {'data': {'m_NameID': 12, 'm_Speed': 1, 'm_BlendTreeConstantArray': [{'data': {'m_NodeArray': [{'data': {'m_ClipID': 1}}]}}],
                  'm_TransitionConstantArray': [
                    {'data': {'m_DestinationState': 0, 'm_HasExitTime': False, 'm_ExitTime': 0.828, 'm_TransitionDuration': 0.246,
                              'm_ConditionConstantArray': [{'data': {'m_ConditionMode': 1, 'm_EventID': 22, 'm_EventThreshold': 0}}]}}]}},
        {'data': {'m_NameID': 13, 'm_Speed': 1, 'm_BlendTreeConstantArray': [], 'm_TransitionConstantArray': []}},
      ],
      'm_AnyStateTransitionConstantArray': []}}],
  },
}
print(json.dumps(s.machine_of(ctrl)))`);
    assert.deepEqual(out.params, [{ name: 'Bool_rest', type: 'bool', default: true }, { name: 'rest_click', type: 'trigger', default: false }]);
    assert.equal(out.defaultState, 'begin');
    assert.deepEqual(out.states.map((x) => [x.name, x.clip]), [['begin', 0], ['rest_loop', 1], ['battle_begin', null]]);
    assert.deepEqual(out.states[0].transitions[0], { to: 'rest_loop', conditions: [{ param: 'Bool_rest', mode: 'if', threshold: 0 }], hasExitTime: true, exitTime: 1, duration: 0 });
    assert.equal(out.states[0].transitions[1].conditions[0].mode, 'ifNot');
    assert.deepEqual(out.states[1].transitions[0], { to: 'begin', conditions: [{ param: 'rest_click', mode: 'if', threshold: 0 }], hasExitTime: false, exitTime: 0.828, duration: 0.246 });
  });

  test('_variants: the facing groups under Graphic/Mesh with their own Animator and clip indices', () => {
    const out = py(`
nodes = [
  {'name': 'root', 'parent': None, 'children': [1]},
  {'name': 'Mesh', 'parent': 0, 'children': [2, 4]},
  {'name': 'left', 'parent': 1, 'children': [3]},
  {'name': 'a', 'parent': 2, 'children': [], 'animator': {'clips': [0, 1]}},
  {'name': 'right', 'parent': 1, 'children': [5]},
  {'name': 'b', 'parent': 4, 'children': [], 'animator': {'clips': [2, 3]}},
]
clips = [{'name': 'begin'}, {'name': 'rest_loop'}, {'name': 'begin'}, {'name': 'rest_loop'}]
print(json.dumps(s._variants({'nodes': nodes, 'clips': clips})))`);
    assert.deepEqual(out, {
      left: { node: 2, animator: 3, clips: { begin: 0, rest_loop: 1 } },
      right: { node: 4, animator: 5, clips: { begin: 2, rest_loop: 3 } },
    });
  });

  test('ab_root_for: the client\'s StreamingAssets/AB/Windows (it holds pkgrps/), else a given root, else None', () => {
    const out = py(`
d = tempfile.mkdtemp()
win = os.path.join(d, 'StreamingAssets', 'AB', 'Windows', 'pkgrps'); os.makedirs(win)
other = tempfile.mkdtemp(); os.makedirs(os.path.join(other, 'pkgrps'))
empty = tempfile.mkdtemp()
print(json.dumps([str(s.ab_root_for(d)).endswith(os.path.join('AB', 'Windows')), str(s.ab_root_for(empty, [other])) == other, s.ab_root_for(empty) is None]))`);
    assert.deepEqual(out, [true, true, true]);
  });
});
