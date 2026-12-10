// server/sim/content/kits/ops/chess_char_3_15-vodfox.js — 巫恋 (char_254_vodfox) kit, tier 3 (hidden).
// Conventions of the tier-3 kits: ../shared/tier3.js; kit contract and rules: ../README.md.

import { releaseSkillSummon } from '../../tokens.js';
import { num, defOf, talentBb, aura, selectedId } from '../shared/tier3.js';

export default {
  // ---- 3_15 巫恋 · 削弱者 (hidden) — S2 诅咒娃娃 "获得一个诅咒娃娃（最多可库存1个）": the doll is a hand piece the player
  //      places (user playtest #6; PRTS 卫戍协议/帮助); each cast gives one and the placed piece takes the field on its
  //      own tile (tokens.js releaseSkillSummon: not at the battle start; not placed ⇒ no doll); its token kit keeps the
  //      3×3 ATK/DEF aura (the token skill's bb) for 15 s; 溃败暗示: low-HP enemies fragile
  chess_char_3_15_a: (bb, chess, def) => {
    const d = defOf(chess, def);
    const t0 = talentBb(d, 0);
    const tokenId = chess?.skill?.overrideTokenKey ?? (d.tokens || []).find((t) => /doll/.test(String(t))) ?? 'token_10006_vodfox_doll';
    // S1 病入膏肓 (skchr_vodfox_1, selectable on 第二期上半): 「攻击力+30%，天赋的伤害加成提升至1.4倍；持续时间无限」 — once on it stays on
    // (toggle); 溃败暗示's fragile bonus (damage_scale − 1, the 「伤害加成」) is scaled by scale_delta_to_one while it runs, as the
    // key names it (1.33 → 1 + 0.33 × 1.4). [ASSUMED] that reading over replacing the multiplier with 1.4.
    const S1 = selectedId(chess, d) === 'skchr_vodfox_1';
    const base = num(t0.damage_scale, 1);
    const boosted = 1 + (base - 1) * num(bb.scale_delta_to_one, 1);
    const s2 = {
      kind: 'instant',
      onStart({ battle, unit }) { releaseSkillSummon(battle, unit, tokenId); },
    };
    return {
      skills: {
        skchr_vodfox_1: { kind: 'toggle', mods: { atkPct: num(bb.atk) } },
        skchr_vodfox_2: s2,
      },
      skill: s2,
      talents: [{ install(battle, unit) {
        aura(battle, unit, {
          key: 'talent:weak_fragile', side: 'enemy', tiles: () => unit.rangeKeySet, filter: (e) => e.hpRatio < num(t0.hp_ratio, 0.4),
          mods: () => ({ dmgTakenMul: S1 && unit.skill?.active ? boosted : base }), interval: 0.1,
        });
      } }],
    };
  },
};
