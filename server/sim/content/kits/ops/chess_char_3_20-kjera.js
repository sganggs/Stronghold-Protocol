// server/sim/content/kits/ops/chess_char_3_20-kjera.js — 耶拉 (char_4013_kjera) kit, tier 3.
// Conventions of the tier-3 kits: ../shared/tier3.js; kit contract and rules: ../README.md.

import { COLS } from '../../../constants.js';
import { releasedDrones } from '../shared/drones.js';
import { num, defOf, talentBb, altSkills, statSkill } from '../shared/tier3.js';

export const DRONE_TAG = 'kjera:drone';

/**
 * 心随意动 (skchr_kjera_2): ATK +atk and `1 + attack@cnt` drones released (../shared/drones.js, the branch's rule); her own
 * attack and each drone hit chill the enemy with attack@prob for attack@cold s. Both 耶拉 forms.
 */
export function kjeraRelease(bb) {
  const n = 1 + Math.max(0, Math.floor(num(bb['attack@cnt'], 0)));
  const prob = num(bb['attack@prob'], 0), cold = num(bb['attack@cold'], 0);
  const chill = (battle, unit, target) => {
    if (cold > 0 && target.alive && battle.rng.chance(prob)) battle.applyStatus(target, 'cold', { duration: cold, source: unit });
  };
  return {
    skill: {
      kind: 'duration', mods: { atkPct: num(bb.atk) },
      ...releasedDrones({ n, tag: DRONE_TAG, onHit: ({ battle, unit, target }) => chill(battle, unit, target) }),
    },
    install(battle, unit) {
      // 自身攻击: one roll on the ordinary body hit; the drones roll with their own hits
      battle.on('damaged', (ctx) => {
        if (!unit.mem.released || ctx.source !== unit || !ctx.target || !ctx.dmg?.isAttack || ctx.dmg.isSkill) return;
        const tags = ctx.dmg.tags || [];
        if (!tags.includes('addition') && !tags.includes('funnel')) chill(battle, unit, ctx.target);
      }, { owner: unit });
    },
  };
}

export default {
  // ---- 3_20 耶拉 · 驭械术师 — S2 心随意动: two drones on her target, ATK +, cold procs; 低眉: ATK + (more with
  //      over cnt LOWLAND tiles in range: kjera_t_1, GT). S1 攻击力强化·γ型: ATK + only (one unreleased drone, the trait ramp).
  chess_char_3_20_a: (bb, chess, def) => {
    const d = defOf(chess, def);
    const t0 = talentBb(d, 0);
    const rel = kjeraRelease(bb);
    return {
      skill: rel.skill,
      skills: altSkills(chess, d, bb, { 'skcom_atk_up[3]': statSkill }),
      install: rel.install,
      talents: [{ install(battle, unit) {
        battle.on('deploy', (ctx) => {
          if (ctx.unit !== unit) return;
          let low = 0;
          for (const k of unit.baseRangeKeys || []) {
            const r = (k / COLS) | 0, c = k % COLS;
            if (battle.grid.inRect(r, c) && battle.grid.isLow(r, c)) low++;
          }
          const atk = low > num(t0.cnt, 2) ? num(t0['kjera_t_1[high].atk'], num(t0.atk)) : num(t0.atk);
          battle.addBuff(unit, { key: 'talent:kjera_brow', mods: { atkPct: atk } });
        }, { owner: unit });
      } }],
    };
  },
};
