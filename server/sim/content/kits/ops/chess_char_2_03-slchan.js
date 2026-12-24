// server/sim/content/kits/ops/chess_char_2_03-slchan.js — 崖心 (char_173_slchan) kit, tier 2 (hidden).
// Conventions of the tier-2 kits: ../shared/tier2.js; kit contract and rules: ../README.md.

import { num, talentBb, traitBb, enemiesInGrid, toggleBuff, instantKind } from '../shared/tier1.js';

/**
 * S2 束缚链's clip in the client (skchr_slchan_2, DESIGN §37.548): the chains leave on frame 35 of Skill_Start at the enemies picked
 * as it starts; she stands there until they are back and 1 s more (`_minPostDelayWhenProjectileInvalid`) [ASSUMED: their flight,
 * which the simulation does not have, is not counted].
 */
export const S2_CAST = Object.freeze({ time: 65 / 30, hit: 35 / 30 });

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 2_03 崖心 (hidden) 束缚链: up to max_target enemies in the large front grid are dragged (force 1 = 中力; Battle.pullToFront:
  // the official 力度 − 重量 pull — weight ≤ 1 all the way in front of her, 2 a third of the way, 3 barely, ≥ 4 not at all),
  // take atk_scale × ATK true damage and are stunned `stun` s. 雪境猎手: ATK/DEF +atk/+def while not blocking.
  // Elite module (HOK-X, trait value/dist): dragged enemies take `value` arts per `dist` tiles travelled.
  chess_char_2_03_a: (bb, chess, def) => withS2(slchan(bb, chess, def)),
};

/** The kit with its default skill (S2 束缚链) also under its id, so a version that defaults to S1 keeps S2 authored. */
function withS2(k) { return { ...k, skills: { ...k.skills, skchr_slchan_2: k.skill } }; }

function slchan(bb, chess, def) {
    const t = talentBb(chess, 0);
    const tb = traitBb(chess);
    const force = num(bb.force, 1);
    // dragged enemies take the elite module's `value` arts per `dist` tiles travelled (HOK-X: any of her skills' drags)
    const dragDmg = (battle, unit, e, moved) => {
      if (moved > 0 && num(tb.value) > 0 && e.alive) {
        battle.dealDamage(unit, e, { amount: num(tb.value) * moved / Math.max(0.01, num(tb.dist, 1)), type: 'arts', isSkill: true, canDodge: false, tags: ['drag'] });
      }
    };
    return {
      skills: {
        // S1 锁链勾爪 (selectable on 第二期上半): the next attack drags its target in front of her (force 1 = 中力, the same
        // Battle.pullToFront as S2) and deals atk_scale × ATK arts instead of her physical hit
        skchr_slchan_1: {
          kind: instantKind(def),
          attack: {
            atkScale: num(bb.atk_scale, 1.25), dmgType: 'arts',
            onHit({ battle, unit, target }) {
              if (!target || !target.alive || target.side !== 'enemy') return;
              const sx = target.x, sy = target.y;
              const moved = battle.pullToFront(target, unit, force);
              battle.fx('pull', { x: target.x, y: target.y, id: target.id, fromX: sx, fromY: sy });
              dragDmg(battle, unit, target, moved);
            },
          },
        },
      },
      skill: {
        kind: 'instant',
        cast: S2_CAST,
        aim: ({ battle, unit }) => enemiesInGrid(battle, unit, def?.skill?.rangeGrid ?? null, { n: Math.max(1, Math.floor(num(bb.max_target, 1))) }),
        onCast({ battle, unit, targets }) {
          for (const e of targets) {
            const sx = e.x, sy = e.y;
            const moved = battle.pullToFront(e, unit, force);
            battle.fx('pull', { x: e.x, y: e.y, id: e.id, fromX: sx, fromY: sy });
            dragDmg(battle, unit, e, moved);
            if (!e.alive) continue;
            battle.dealDamage(unit, e, { amount: unit.s.atk * num(bb.atk_scale), type: 'true', isSkill: true, tags: ['skill'] });
            if (e.alive) battle.applyStatus(e, 'stun', { duration: num(bb.stun), source: unit });
          }
        },
      },
      talents: [{ install(battle, unit) {
        if (num(t.atk) || num(t.def)) toggleBuff(battle, unit, 'slchan:hunter', () => unit.blocking.length === 0, { atkPct: num(t.atk), defPct: num(t.def) });
      } }],
    };
}
