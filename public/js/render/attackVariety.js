// render/attackVariety.js — the operators and enemies whose official swing is not one fixed clip (DESIGN §37.495).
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
// in that mode (anims.attack / anims.skills[slot] loop, as SpineActor._attackClip resolves it) →
// `{ free, blocked, down, blockedDown }`:
// - `free`: the clip, or a pool `{ pick: 'random' | 'turn', clips, noRepeat }`, while the operator blocks nobody;
//   omitted = the clip our roles already play;
// - `blocked`: the same while it blocks at least one enemy (snapshot UF.BLOCKED); omitted = `free`;
// - `down` / `blockedDown`: optional facing-DOWN overrides when the skeleton has them (e.g. 维什戴尔 Attack_Down_A–C,
//   or the 领主 `Combat_Down` melee clip whose unblocked ranged attack has no downward variant).
// render/spine.js picks once per swing (when its wind-up starts, or when an attack arrives without one); a clip the
// skeleton lacks (a Back model without Attack_B / Skill2_2 / *_Down) leaves the pool, and an empty pick keeps the role's clip.
//
// Alongside ATTACK_VARIETY, this module exports two per-mode official allowlists from the same charpack audit:
// - `ATTACK_DOWN_MODES` (47 operators): modes whose ordinary attack ability sets `_downAnimKey` to our `anims.attackDown`
//   (so skeletons with an unused `Attack_Down` clip — 煌, W, 幽灵鲨, 归溟幽灵鲨 Default, 森蚺, 克莱门莎, 云迹 Default — do not play it);
// - `FIRST_ATTACK_BEGIN_MODES` (20 operators): modes whose attack animator has `_beginAnim` with
//   `_onlyPlayBeginAnimWhenFirstAttack: 1` (so operators with `Attack_Begin` in the skeleton but plain `Attack_Loop` in
//   charpack — 耀骑士临光, 提丰, 远牙, 阿 — do not play a begin clip).
//
// The skill clips our roles play come from the client too (tools/assets/operator-clips.mjs, §37.543): a rule's key is that
// clip. A skill that keeps the client's default mode (`stay`) uses the 'Default' rules and lists.
//
// Not in this table, though the round-104 audit found them: the second action beside a blow (a talent hit, a heal, a token
// shot: 圣约送葬人, 慕斯, 黍, 琳琅诗怀雅, 新约能天使, 涤火杰西卡, 焰尾), modes we never enter (号角 S3(D),
// 风丸 Stand, 薇薇安娜 S3_1 / S3_2) and 遥 S3, whose pair replaces only two of her S3 children.
// A skin uses its operator's rule wherever its skeleton has the named clips (the client's skin tables name the same ones,
// read 2026-12-24; one adds a pool of its own that is not here: 夜莺 sightseer#1, Attack_A / _B / _C).
// [ASSUMED] An in-turn pool starts again from its first clip each time a skill turns on or off.

/** @typedef {string | { pick: 'random' | 'turn', clips: string[], noRepeat?: boolean }} SwingPick */
/** @typedef {{ free?: SwingPick, blocked?: SwingPick, down?: SwingPick, blockedDown?: SwingPick }} SwingRule */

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
  char_4037_demetr: freeze({                                                                                 // 贝洛内
    Default: { Attack_A: { free: randomNoRepeat('Attack_A', 'Attack_B') } },
    S3: { Skill_3_Loop_A: { free: randomNoRepeat('Skill_3_Loop_A', 'Skill_3_Loop_B') } },                    // (S3_Resapwn)
  }),
  char_1035_wisdel: freeze({                                                                                 // 维什戴尔
    Default: {
      Attack_A: {
        free: randomNoRepeat('Attack_A', 'Attack_B', 'Attack_C'),
        down: randomNoRepeat('Attack_Down_A', 'Attack_Down_B', 'Attack_Down_C'),
      },
    },
  }),
  char_1502_crosly: freeze({                                                                                 // 弑君者
    Default: { Attack_A: { free: random('Attack_A', 'Attack_B') } },
    S1: { Skill_1_A: { free: random('Skill_1_A', 'Skill_1_B') } },
  }),
  char_1045_svash2: freeze({ Default: { Attack_A: { free: random('Attack_A', 'Attack_B', 'Attack_C') } } }), // 凛御银灰
  // children in turn (`_selectMethod` 1 / sequential `_abilityConfigs`)
  char_2024_chyue: freeze({ Default: { Attack_A: { free: inTurn('Attack_A', 'Attack_B') }, Skill_3_Loop_A: { free: inTurn('Skill_3_Loop_A', 'Skill_3_Loop_B') } } }), // 重岳 (the second after S3's 【变身】: units.js FORMS)
  char_4132_ascln: freeze({ Default: { Attack_A: { free: inTurn('Attack_A', 'Attack_B') } } }),              // 阿斯卡纶
  char_4010_etlchi: freeze({ S3: { Skill_3_Loop_A: { free: inTurn('Skill_3_Loop_A', 'Skill_3_Loop_B') } } }), // 隐德来希
  char_427_vigil: freeze({ S3: { Skill3_Attack_A: { free: inTurn('Skill3_Attack_A', 'Skill3_Attack_B', 'Skill3_Attack_C') } } }), // 伺夜
  // replace groups (`_replaceGroup`; `_loopType` 0 in turn, 1 random)
  char_2027_wang: freeze({                                                                                   // 望 (S2 replace Attack_A/B → Attack_2_A/B)
    Default: { Attack_1_A: { free: inTurn('Attack_1_A', 'Attack_1_B') } },
    S1: { Attack_1_A: { free: inTurn('Attack_1_A', 'Attack_1_B') } },
    S2: { Attack_2_A: { free: inTurn('Attack_2_A', 'Attack_2_B') } },
  }),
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
  char_4229_aphris: freeze({                                                                                 // 谬因
    S1: {
      Skill_1_Loop_A: {
        free: random('Skill_1_Loop_A', 'Skill_1_Loop_B'),
        down: random('Skill_Down_1_Loop_A', 'Skill_Down_1_Loop_B'),
      },
    },
  }),
  // a blocked blow (mode `_combat`)
  char_140_whitew: freeze({ Default: { Attack: { blocked: 'Combat' } }, S2: { Skill: { blocked: 'Combat' } } }), // 拉普兰德
  char_294_ayer: freeze({ Default: { Attack: { blocked: 'Combat', blockedDown: 'Combat_Down' } } }),         // 断崖
  char_4087_ines: freeze({                                                                                   // 伊内丝
    Default: { Attack: { blocked: 'Combat' } },
    S2: { Skill_2_Attack: { blocked: 'Skill_2_Combat' } },
    S3: { Attack: { blocked: 'Combat' } },
  }),
  char_172_svrash: freeze({ Default: { Attack: { blocked: 'Combat', blockedDown: 'Combat_Down' } } }),       // 银灰
  char_193_frostl: freeze({                                                                                  // 霜叶
    Default: { Attack: { blocked: 'Combat', blockedDown: 'Combat_Down' } },
    S2: { Attack: { blocked: 'Combat', blockedDown: 'Combat_Down' } },
  }),
  char_194_leto: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                     // 烈夏
  char_4082_qiubai: freeze({                                                                                 // 仇白
    Default: { Attack: { blocked: random('Combat_A', 'Combat_B') } },
    S2: { Attack: { blocked: random('Combat_A', 'Combat_B') } },
  }),
  char_1015_aglna2: freeze({ S3: { Skill_3_Loop: { blocked: 'Skill_3_Combat' } } }),                         // 予愿安洁莉娜
  char_617_sharp2: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                   // Sharp
  // our role is the blocked clip: the unblocked one is another
  char_271_spikes: freeze({ Default: { Combat: { free: 'Attack_01', blocked: 'Combat' } } }),                // 芳汀
  char_293_thorns: freeze({ Default: { Attack_1: { free: 'Attack_2', blocked: 'Attack_1' } } }),              // 棘刺 (skin Attack → Attack_2, Combat → Attack_1)
  // 堡垒: ranged while blocking nobody; while blocking, melee (Default, S3) or the blocked ranged clip (号角 S2)
  char_4039_horn: freeze({                                                                                   // 号角
    Default: { Attack_A: { free: 'Attack_B', blocked: 'Attack_A' } },
    S2: { Skill_2_A_Loop: { free: 'Skill_2_B_Loop', blocked: 'Skill_2_A_Loop' } },
    S3: { Skill_3_A_Loop: { free: 'Skill_3_B_Loop', blocked: 'Skill_3_A_Loop' } },
  }),
  char_431_ashlok: freeze({ Default: { Attack01: { blocked: 'Attack02' } } }),                                // 灰毫
});

/**
 * The same for enemies, by model id: those whose battle prefab plays another clip in its `_combat` ability — the blow at the operator
 * that blocks them — than in its `_attack`, every animation key run through the skeleton's `_animations`. The data build writes them into
 * data/enemies.json `attackAnim.blocked` (tools/build-data.mjs enemyAttackAnim), which the sim strikes by.
 * @type {Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, SwingRule>>>>>>}
 */
export const ENEMY_ATTACK_VARIETY = Object.freeze({
  enemy_10027_vtsk: freeze({ Default: { Attack_A: { free: 'Attack_B', blocked: 'Attack_A' } } }),            // “帝国的甲胄”
  enemy_10123_uareap: freeze({ Default: { F_Attack: { blocked: 'F_Combat' } } }),                            // 破城者
  enemy_10124_uashld_2: freeze({ Default: { Attack_A: { free: 'Attack_B', blocked: 'Attack_A' } } }),        // 集团军中坚盾卫
  enemy_1111_ucommd_2: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                               // 乌萨斯突击者队长
  enemy_1213_mtrsnp: freeze({ Default: { Attack: { blocked: 'Attack_2' } } }),                               // 寻路者狙击手
  enemy_1272_nhtank: freeze({ Default: { Attack: { blocked: 'Attack2' } } }),                                // 萨卡兹枯朽战车
  enemy_1272_nhtank_2: freeze({ Default: { Attack: { blocked: 'Attack2' } } }),                              // 尖端萨卡兹枯朽战车
  enemy_1360_dfello: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                 // 新生血裔
  enemy_1364_spnaxe_2: freeze({ Default: { Attack: { free: 'Attack_2', blocked: 'Attack' } } }),            // 萨卡兹骸骨拷打者
  enemy_1500_skulsr: freeze({ Default: { Attack: { blocked: 'Combat_NoPre' } } }),                           // 碎骨 (key Combat → Combat_NoPre)
  enemy_1512_mcmstr: freeze({ Default: { Attack_1: { free: 'Attack_2', blocked: 'Attack_1' } } }),           // “巨大的丑东西”
  enemy_2005_axetro: freeze({ Default: { Attack_1: { blocked: 'Attack_2' } } }),                             // “遗弃者”
  enemy_2008_flking: freeze({ Default: { Attack_1: { blocked: random('Attack_3', 'Attack_2') } } }),         // “墓碑”
  enemy_2048_smgrd: freeze({ Default: { Attack: { blocked: 'Combat' } } }),                                  // “邪魔的利刃”
});

/**
 * The swing rules of one operator or enemy model, or null (render/units.js hands them to its SpineActor).
 * @param {string|null|undefined} id
 */
export const attackVarietyOf = (id) => {
  for (const table of [ATTACK_VARIETY, ENEMY_ATTACK_VARIETY]) if (id && Object.hasOwn(table, id)) return table[id];
  return null;
};

const DEFAULT_ONLY = Object.freeze(['Default']);
const modes = (...list) => Object.freeze(list);

/**
 * Operators and modes whose ordinary attack ability sets `_downAnimKey` to our manifest's `anims.attackDown` (47
 * operators, verified from charpack). Skeletons whose `Attack_Down` is unused by the official ability (煌, W, 幽灵鲨,
 * 归溟幽灵鲨 Default, 森蚺, 克莱门莎, 云迹 Default) stay out of this table; a skill that attacks with a clip of its own
 * names that clip's downward twin in its role (`down`, DESIGN §37.543).
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const ATTACK_DOWN_MODES = Object.freeze({
  char_1013_chen2: modes('Default', 'S1', 'S2', 'S3'),
  char_1015_aglna2: DEFAULT_ONLY,
  char_1032_excu2: modes('Default', 'S1', 'S2', 'S3'),
  char_1034_jesca2: modes('Default', 'S1', 'S2'),
  char_1035_wisdel: DEFAULT_ONLY,
  char_1041_angel2: DEFAULT_ONLY,
  char_1052_kalts2: modes('Default', 'S1'),
  char_134_ifrit: DEFAULT_ONLY,
  char_136_hsguma: DEFAULT_ONLY,
  char_194_leto: DEFAULT_ONLY,
  char_2012_typhon: DEFAULT_ONLY,
  char_222_bpipe: DEFAULT_ONLY,
  char_225_haak: DEFAULT_ONLY,
  char_279_excu: modes('Default', 'S1'),
  char_290_vigna: DEFAULT_ONLY,
  char_308_swire: modes('Default', 'S1', 'S2'),
  char_4036_forcer: DEFAULT_ONLY,
  char_4051_akkord: DEFAULT_ONLY,
  char_4055_bgsnow: DEFAULT_ONLY,
  char_4065_judge: modes('Default', 'S3'),
  char_4078_bdhkgt: modes('Default', 'S1'),
  char_4098_vvana: modes('Default', 'S1'),
  char_4100_caper: DEFAULT_ONLY,
  char_4117_ray: DEFAULT_ONLY,
  char_4137_udflow: DEFAULT_ONLY,
  char_4138_narant: DEFAULT_ONLY,
  char_4165_ctrail: modes('S1', 'S2'),
  char_4166_varkis: DEFAULT_ONLY,
  char_4177_brigid: DEFAULT_ONLY,
  char_4193_lemuen: DEFAULT_ONLY,
  char_4203_kichi: DEFAULT_ONLY,
  char_4211_snhunt: DEFAULT_ONLY,
  char_4228_closur: DEFAULT_ONLY,
  char_4229_aphris: modes('Default', 'S1'),
  char_4230_mcnist: DEFAULT_ONLY,
  char_4232_hbound: DEFAULT_ONLY,
  char_423_blemsh: modes('Default', 'S2'),
  char_4244_tocka: DEFAULT_ONLY,
  char_4245_alga: DEFAULT_ONLY,
  char_427_vigil: DEFAULT_ONLY,
  char_430_fartth: modes('Default', 'S1', 'S2'),
  char_431_ashlok: DEFAULT_ONLY,
  char_440_pinecn: DEFAULT_ONLY,
  char_446_aroma: DEFAULT_ONLY,
  char_485_pallas: DEFAULT_ONLY,
  char_496_wildmn: DEFAULT_ONLY,
  char_498_inside: DEFAULT_ONLY,
});

/**
 * Modes in which this operator plays its ordinary `attackDown` clip when striking DOWN, or null.
 * @param {string|null|undefined} charId
 */
export const attackDownModesOf = (charId) => (charId && Object.hasOwn(ATTACK_DOWN_MODES, charId) ? ATTACK_DOWN_MODES[charId] : null);

/**
 * Operators and modes whose attack animator carries `_beginAnim` with `_onlyPlayBeginAnimWhenFirstAttack: 1` (20
 * operators, verified from charpack). Operators whose manifest has `attack.begin` without that flag (耀骑士临光, 提丰,
 * 远牙, 阿) and enemies (`clipPerAttack`) do not play a first-attack begin clip.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const FIRST_ATTACK_BEGIN_MODES = Object.freeze({
  char_102_texas: DEFAULT_ONLY,
  char_1041_angel2: DEFAULT_ONLY,
  char_1045_svash2: DEFAULT_ONLY,
  char_1052_kalts2: modes('Default', 'S1'),
  char_107_liskam: DEFAULT_ONLY,
  char_133_mm: DEFAULT_ONLY,
  char_2014_nian: modes('Default', 'S1'),
  char_222_bpipe: DEFAULT_ONLY,
  char_340_shwaz: modes('Default', 'S2'),
  char_362_saga: DEFAULT_ONLY,
  char_367_swllow: DEFAULT_ONLY,
  char_4036_forcer: DEFAULT_ONLY,
  char_4055_bgsnow: DEFAULT_ONLY,
  char_4117_ray: DEFAULT_ONLY,
  char_4193_lemuen: DEFAULT_ONLY,
  char_4194_rmixer: DEFAULT_ONLY,
  char_4211_snhunt: DEFAULT_ONLY,
  char_4228_closur: DEFAULT_ONLY,
  char_4244_tocka: DEFAULT_ONLY,
  char_498_inside: DEFAULT_ONLY,
});

/**
 * Modes in which this operator plays its first-attack begin clip (`attack.begin` / `attackDown.begin`), or null.
 * @param {string|null|undefined} charId
 */
export const firstAttackBeginModesOf = (charId) => (charId && Object.hasOwn(FIRST_ATTACK_BEGIN_MODES, charId) ? FIRST_ATTACK_BEGIN_MODES[charId] : null);

/**
 * Every clip those rules can play (render/units.js sizes the impostor box from them, GitHub #542).
 * @param {Record<string, Record<string, { free?: any, blocked?: any, down?: any, blockedDown?: any }>>|null|undefined} rules
 * @returns {Set<string>}
 */
export function varietyClips(rules) {
  const out = new Set();
  if (!rules || typeof rules !== 'object') return out;
  for (const rows of Object.values(rules)) {
    for (const rule of Object.values(rows || {})) {
      for (const p of [rule?.free, rule?.blocked, rule?.down, rule?.blockedDown]) {
        if (typeof p === 'string') out.add(p);
        else if (p && Array.isArray(p.clips)) for (const c of p.clips) out.add(c);
      }
    }
  }
  return out;
}
