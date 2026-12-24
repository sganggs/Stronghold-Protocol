// server/sim/content/kits/shared/castTargets.js — the targets a cast picks as it starts (DESIGN §37.547).
//
// A client ability picks its targets either when its clip starts (`_selectTargetTiming` 0) or on the clip's strike frame (1).
// SkillSpec `cast` runs `onCast` on the strike frame, which is the second; a kit whose ability is the first picks in `onStart`,
// keeps them here and strikes them in `onCast`: one that died or can no longer be selected meanwhile is missed, one that
// left the range is still hit — as with an attack's swing (ai.js stillLocked, §37.522).

import { stillLocked } from '../../../ai.js';

/** `onStart`: the targets picked now. */
export function lockTargets(unit, targets) { unit.mem.castTargets = targets; }

/** `onCast`: those of them it still hits; `prof` = the attack profile they were picked with. */
export function lockedTargets(battle, unit, prof = unit.profile) {
  const list = unit.mem.castTargets ?? [];
  unit.mem.castTargets = null;
  return list.filter((t) => stillLocked(battle, unit, prof, t));
}
