// server/sim/content/kits/ops/chess_char_5_16-plosis.js — 白面鸮 (char_128_plosis) kit, tier 5 (hidden).
// Conventions of the tier-5 kits: ../shared/tier5.js; kit contract and rules: ../README.md.

import { num, talent, skillGrid, batPct, mods, spAura, moduleRangeUp, lazySkills } from '../shared/tier5.js';

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 白面鸮 — ringhealer. S2 脑啡肽 (33/36 s): skill range, BAT −1.8/−1.9 s. T1 技力光环: all allies +0.3 SP/s (highest
  // wins). Module (elite): 攻击范围扩大.
  chess_char_5_16_a: (bb, chess, def) => {
    const t0 = talent(chess, 0);
    const s2 = {
      kind: 'duration', heal: true,
      mods: mods({ batPct: batPct(bb.base_attack_time, chess) }),
      targeting: skillGrid(chess, def) ? { rangeGrid: skillGrid(chess, def) } : undefined,
    };
    return {
      // S1 治疗强化·γ型 (skcom_heal_up[3], selectable on 第二期上半 and 第一期): ATK +atk (her heals) for its duration. S2 by id too.
      skills: lazySkills({
        'skcom_heal_up[3]': () => ({ kind: 'duration', heal: true, mods: mods({ atkPct: num(bb.atk) }) }),
        skchr_plosis_2: () => s2,
      }),
      skill: s2,
      talents: [{ install(battle, unit) { spAura(battle, unit, num(t0.sp_recovery_per_sec), () => true); } }],
      install(battle, unit) { moduleRangeUp(battle, unit, chess); },
    };
  },
};
