// server/sim/content/kits/ops/chess_char_4_03-kjera.js — 耶拉 (char_4013_kjera) kit, tier 4 (hidden).
// Conventions of the tier-4 kits: ../shared/tier4.js; kit contract and rules: ../README.md.

import { COLS } from '../../../constants.js';
import { num, tbb, alt, withDefaults } from '../shared/tier4.js';
import { kjeraRelease } from './chess_char_3_20-kjera.js';

export default withDefaults({
  // ===== 耶拉 (funnel, hidden) S2 心随意动 — two drones on her target, ATK up, chance to chill (the tier-3 form's skill,
  // chess_char_3_20-kjera.js); talent 低眉.
  chess_char_4_03_a: (bb, chess, def) => {
    const t0 = tbb(def, 0);
    const rel = kjeraRelease(bb);
    return {
      // S1 攻击力强化·γ型 (skcom_atk_up[3], selectable on 第二期上半): ATK +atk for its duration. S2 by id too.
      skills: alt(def, {
        'skcom_atk_up[3]': () => ({ kind: 'duration', mods: { atkPct: num(bb.atk) } }),
        skchr_kjera_2: () => rel.skill,
      }),
      skill: rel.skill,
      talents: [{ install(battle, unit) { // 低眉: ATK +10 %, +16 % with over 2 LOWLAND tiles in range (kjera_t_1, GT)
        battle.on('deploy', (c) => {
          if (c.unit !== unit) return;
          let low = 0;
          for (const k of unit.rangeKeys || []) if (battle.grid.isLow((k / COLS) | 0, k % COLS)) low++;
          const v = low > num(t0.cnt, 2) ? num(t0['kjera_t_1[high].atk'], num(t0.atk)) : num(t0.atk);
          battle.addBuff(unit, { key: 'kjera:t1', mods: { atkPct: v } });
        }, { owner: unit });
      } }],
      install: rel.install,
    };
  },
});
