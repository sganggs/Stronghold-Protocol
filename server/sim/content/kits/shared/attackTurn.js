// server/sim/content/kits/shared/attackTurn.js — an action that takes an attack's turn (DESIGN §37.546).
//
// The client gives such an operator's mode an attack of several abilities tried in order (AbilitySelectableGroup): one with a
// condition of its own first, the plain attack last — 琳琅诗怀雅 S1's heal (HealAlly), S2's bomb (SpawnToken). When her attack is
// ready and the condition holds, the first one is that attack: its own clip, its effect on the clip's strike frame, the next
// attack or action one attack interval after its start.

import { strikeFrames } from '../../../ai.js';

const up = (u) => u.alive && u.deployed;

/**
 * @param {any} battle
 * @param {any} unit
 * @param {{ due: () => any, act: (picked: any) => void }} turn `due` returns what the action is for when its condition holds
 *   (null / undefined / false: her attack is an ordinary one); `act` runs with it on the strike frame
 * @returns {{ due: () => boolean }} for the kit's `canAttack`: her attack waits while an action is due or under way
 */
export function attackTurn(battle, unit, { due, act }) {
  const none = (x) => x == null || x === false;
  battle.on('tick', () => {
    let t = unit.mem.attackTurn;
    if (t && t.seq !== unit.deploySeq) t = unit.mem.attackTurn = null;   // of an earlier deployment (back in the same step)
    const free = up(unit) && unit.canAct && !unit.s.flags.disarm;
    if (t) {
      if (!free) {   // cut short, as a swing is (ai.js cutSwing): no effect, ready again
        unit.mem.attackTurn = null;
        unit.atkCd = 0;
      } else if (battle.tickCount >= t.at) {
        unit.mem.attackTurn = null;
        act(t.picked);
      }
      return;
    }
    if (!free || unit.swing || unit.atkCd > 1e-9) return;   // (this hook runs after the attacks of the tick)
    const picked = due();
    if (none(picked)) return;
    const c = unit.def?.skillAnims?.[String(unit.def.skill?.index ?? 0)];
    unit.atkCd = Math.max(unit.atkCd, unit.s.interval);
    unit.skill?.showCast?.(c ? Math.max(1, c.dur / unit.s.interval) : 1);
    if (c?.hit == null) { act(picked); return; }   // no clip known: at once
    unit.mem.attackTurn = { at: battle.tickCount + strikeFrames(c.hit, c.dur, unit.s.interval), picked, seq: unit.deploySeq };
  }, { owner: unit });
  return { due: () => unit.mem.attackTurn?.seq === unit.deploySeq || !none(due()) };
}
