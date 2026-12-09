// render/attackVariety.js — the operators whose official swing is not one fixed clip (DESIGN §37.495).
//
// Source: the local client's charpack/<charId>.ab, Modes/<mode>/Body/Attack and the mode's `_combat` ability, with every
// animation key run through chararts/<charId>.ab DefaultSkin._animations (key → clip). Read with UnityPy (tools/local-extract)
// in round 104's animation audit; MonoBehaviour class names were not resolvable, so each rule is named by its fields:
// - `_selectMethod` 0 over `_abilities` = a random child per swing; with `_diffFromLastOneIfNotFirst` 1 never the previous one;
// - `_selectMethod` 1 over `_abilities`, or `_abilityConfigs` with `_selectAbilitySequentially` 1 = each child in turn;
// - `_sourceAnimKey` + `_replaceGroup` (docs/design/vfx-format.md "replace the attack"): `_loopType` 0 in turn, 1 random;
// - a mode `_combat` ability other than `_attack` = the blow while this operator blocks an enemy (`_attack` otherwise);
//   堡垒 号角 / 灰毫 say the same through `_abilityConfigs` children named BlockedMeleeAttack / RangedAttack / MeleeAttack
//   (号角 S2: BlockedRangedAttack / RangedAttack / SelfRangedAttack; [ASSUMED] SelfRangedAttack, which plays the blocked
//   clip too, is folded into it: the snapshot has one blocked bit).
//
// Shape: charId → mode ('Default', 'S1', 'S2', 'S3': the skill slot whose flag is on) → the clip our roles play for a swing
// in that mode (anims.attack / anims.skills[slot] loop, as SpineActor._attackClip resolves it) → `{ free, blocked }`:
// - `free`: the clip, or a pool `{ pick: 'random' | 'turn', clips, noRepeat }`, while the operator blocks nobody;
//   omitted = the clip our roles already play;
// - `blocked`: the same while it blocks at least one enemy (snapshot UF.BLOCKED); omitted = `free`.
// render/spine.js picks once per swing (when its wind-up starts, or when an attack arrives without one); a clip the
// skeleton lacks (a Back model without Attack_B) leaves the pool, and an empty pick keeps the role's clip.
//
// Not in this table, though the round-104 audit found them: a first-swing begin clip (`_beginAnim` with
// `_onlyPlayBeginAnimWhenFirstAttack`, 20 operators), `_downAnimKey` for ordinary attacks (53), a mode whose one clip
// differs from our role (棘刺 S3; 仇白 S2: Attack unblocked where we play Skill_2, Combat_A / B while blocking), a pool
// with no key we play (贝洛内 S3: Attack_A / B like Default, but we play Skill_3_Back), the second action beside a blow (a talent hit, a heal, a token
// shot: 圣约送葬人, 慕斯, 黍, 琳琅诗怀雅, 新约能天使, 涤火杰西卡, 焰尾), modes we never enter (贝洛内 S3_Resapwn, 号角 S3(D),
// 风丸 Stand, 薇薇安娜 S3_1 / S3_2) and 遥 S3, whose pair replaces only two of her S3 children.
// [ASSUMED] A skin uses its operator's rule wherever its skeleton has the named clips (no skin's own table was read).
// [ASSUMED] An in-turn pool starts again from its first clip each time a skill turns on or off.

/** @typedef {string | { pick: 'random' | 'turn', clips: string[], noRepeat?: boolean }} SwingPick */
/** @typedef {{ free?: SwingPick, blocked?: SwingPick }} SwingRule */

const random = (...clips) => Object.freeze({ pick: 'random', clips: Object.freeze(clips) });
const randomNoRepeat = (...clips) => Object.freeze({ pick: 'random', clips: Object.freeze(clips), noRepeat: true });
const inTurn = (...clips) => Object.freeze({ pick: 'turn', clips: Object.freeze(clips) });
const freeze = (o) => Object.freeze(Object.fromEntries(Object.entries(o).map(([mode, rows]) => [mode, Object.freeze(
  Object.fromEntries(Object.entries(rows).map(([clip, rule]) => [clip, Object.freeze(rule)])))])));

/** @type {Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, SwingRule>>>>>>} */
export const ATTACK_VARIETY = Object.freeze({
  // random children (`_selectMethod` 0)
  char_264_f12yin: freeze({ Default: { Attack_A: { free: randomNoRepeat('Attack_A', 'Attack_B') } } }),      // 山
  char_391_rosmon: freeze({ Default: { Attack_A: { free: randomNoRepeat('Attack_A', 'Attack_B') } } }),      // 迷迭香
  char_347_jaksel: freeze({ Default: { Attack_A: { free: randomNoRepeat('Attack_A', 'Attack_B') } } }),      // 杰克
  char_4037_demetr: freeze({ Default: { Attack_A: { free: randomNoRepeat('Attack_A', 'Attack_B') } } }),     // 贝洛内
  char_1045_svash2: freeze({ Default: { Attack_A: { free: random('Attack_A', 'Attack_B', 'Attack_C') } } }), // 凛御银灰
  // children in turn (`_selectMethod` 1 / sequential `_abilityConfigs`)
  char_4010_etlchi: freeze({ S3: { Skill_3_Loop_A: { free: inTurn('Skill_3_Loop_A', 'Skill_3_Loop_B') } } }), // 隐德来希
  char_427_vigil: freeze({ S3: { Skill3_Attack_A: { free: inTurn('Skill3_Attack_A', 'Skill3_Attack_B', 'Skill3_Attack_C') } } }), // 伺夜
  // replace groups (`_replaceGroup`; `_loopType` 0 in turn, 1 random)
  char_1046_sbell2: freeze({ S3: { Skill_3_Attack_A: { free: inTurn('Skill_3_Attack_A', 'Skill_3_Attack_B', 'Skill_3_Attack_C') } } }), // 圣聆初雪
  char_4080_lin: freeze({ S3: { Skill_3_Attack_A: { free: inTurn('Skill_3_Attack_A', 'Skill_3_Attack_B', 'Skill_3_Attack_C') } } }),    // 林
  char_4046_ebnhlz: freeze({ S3: { Skill_3_A: { free: inTurn('Skill_3_A', 'Skill_3_B', 'Skill_3_C') } } }),  // 黑键
  char_1019_siege2: freeze({ Default: { Attack_1: { free: random('Attack_1', 'Attack_2') } } }),             // 维娜·维多利亚
  char_1042_phatm2: freeze({                                                                                 // 酒神
    Default: { Attack_1: { free: random('Attack_1', 'Attack_2') } },
    S2: { Skill_2_Loop_1: { free: random('Skill_2_Loop_1', 'Skill_2_Loop_2') } },
  }),
  char_4133_logos: freeze({ Default: { Attack_1: { free: inTurn('Attack_1', 'Attack_2') } } }),              // 逻各斯 (skin Attack → Attack_1)
  char_4088_hodrer: freeze({ S2: { Skill_2_Loop_A: { free: random('Skill_2_Loop_A', 'Skill_2_Loop_B') } } }), // 赫德雷
  // a blocked blow (mode `_combat`)
  char_140_whitew: freeze({ Default: { Attack: { blocked: 'Combat' } }, S2: { Skill: { blocked: 'Combat' } } }), // 拉普兰德
  char_294_ayer: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                     // 断崖
  char_4087_ines: freeze({                                                                                   // 伊内丝
    Default: { Attack: { blocked: 'Combat' } },
    S2: { Skill_2_Attack: { blocked: 'Skill_2_Combat' } },
    S3: { Attack: { blocked: 'Combat' } },
  }),
  char_172_svrash: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                   // 银灰
  char_193_frostl: freeze({ Default: { Attack: { blocked: 'Combat' } }, S2: { Attack: { blocked: 'Combat' } } }), // 霜叶
  char_194_leto: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                     // 烈夏
  char_4082_qiubai: freeze({ Default: { Attack: { blocked: random('Combat_A', 'Combat_B') } } }),            // 仇白
  // our role is the blocked clip: the unblocked one is another
  char_271_spikes: freeze({ Default: { Combat: { free: 'Attack_01', blocked: 'Combat' } } }),                // 芳汀
  char_293_thorns: freeze({ Default: { Attack_1: { free: 'Attack_2', blocked: 'Attack_1' } } }),             // 棘刺 (skin Attack → Attack_2, Combat → Attack_1)
  // 堡垒: ranged while blocking nobody; while blocking, melee (Default, S3) or the blocked ranged clip (号角 S2)
  char_4039_horn: freeze({                                                                                   // 号角
    Default: { Attack_A: { free: 'Attack_B', blocked: 'Attack_A' } },
    S2: { Skill_2_A_Loop: { free: 'Skill_2_B_Loop', blocked: 'Skill_2_A_Loop' } },
    S3: { Skill_3_A_Loop: { free: 'Skill_3_B_Loop', blocked: 'Skill_3_A_Loop' } },
  }),
  char_431_ashlok: freeze({ Default: { Attack01: { blocked: 'Attack02' } } }),                                // 灰毫
});

/**
 * The swing rules of one operator model, or null (render/units.js hands them to its SpineActor).
 * @param {string|null|undefined} charId
 */
export const attackVarietyOf = (charId) => (charId && Object.hasOwn(ATTACK_VARIETY, charId) ? ATTACK_VARIETY[charId] : null);

/**
 * Every clip those rules can play (render/units.js sizes the impostor box from them, GitHub #542).
 * @param {Record<string, Record<string, { free?: any, blocked?: any }>>|null|undefined} rules
 * @returns {Set<string>}
 */
export function varietyClips(rules) {
  const out = new Set();
  if (!rules || typeof rules !== 'object') return out;
  for (const rows of Object.values(rules)) {
    for (const rule of Object.values(rows || {})) {
      for (const p of [rule?.free, rule?.blocked]) {
        if (typeof p === 'string') out.add(p);
        else if (p && Array.isArray(p.clips)) for (const c of p.clips) out.add(c);
      }
    }
  }
  return out;
}
