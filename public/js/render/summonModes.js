// render/summonModes.js — the clips of the modes a summon changes to in battle (DESIGN §37.549).
//
// Source: the official client's summon prefabs (pkgrps/btl_pfb_tokens_*.ab: the `_modes`, a mode's own attack ability and
// its `_replaceAnimPairs`) and their skins' key → clip tables (skinpack/token_*.ab). The clips of the mode a summon is
// deployed in are its own roles (data/assets.json; tools/assets/spine.mjs LOCAL_SPINE_ROLES where the names mislead);
// operators have tools/assets/operator-clips.json.
//
// Shape: token id → form (the sim's `unit.form`, server/sim/content/kits/shared/forms.js setForm) → the clips in place of
// its own: `idle`, `deploy` (its landing), `die`, `stun`, `attack` (its ordinary attacks — the sim's strike frame goes with
// it: data `formAnims`, server/plugins/officialUnitBuilder.js attackClipsOf), `change` / `leave` (once, as the form starts
// / ends). Pure data: units.js FORMS and the data build read it.

const freeze = Object.freeze;

/** @type {Readonly<Record<string, Readonly<Record<string, Readonly<{ idle?: string, deploy?: string, die?: string, stun?: string, attack?: string, change?: string, leave?: string }>>>>>} */
export const SUMMON_MODES = freeze({
  // 凯尔希's Mon3tr while her S2 / S3 runs
  token_10002_kalts_mon3tr: freeze({ S2: freeze({ attack: 'Skill' }), S3: freeze({ attack: 'Skill_2' }) }),
  // 傀影's 镜中虚影 with his S2 (all along, as his own: §37.543) / S3 (its landing is the blast)
  token_10007_phatom_twin: freeze({ S2: freeze({ attack: 'Attack_2' }), S3: freeze({ deploy: 'Skill' }) }),
  // 令's “弦惊” in its 高级形态, and the one it takes in
  token_10020_ling_soul3: freeze({
    Evolution: freeze({ change: 'Start_02', idle: 'Idle_02', attack: 'Attack_02', die: 'Die_02', stun: 'Stun_02' }),
    Absorbed: freeze({ die: 'Die_Skill' }),
  }),
  // 鸿雪's “打字机” deployed facing down (modes Default[D] / S3[D])
  token_10026_bgsnow_subbow: freeze({ Down: freeze({ idle: 'Idle_Down', deploy: 'Start_Down', attack: 'Attack_Down' }) }),
  // 渡桥's 樱桃三号: the wreckage it leaves around it
  token_10037_mitm_trshrb: freeze({ Trash: freeze({ idle: 'Waste', deploy: 'Waste', stun: 'Stun_3' }) }),
  // 死芒's 悲叹的仆役: the special form of her S3 (the ordinary ones have the *_2 set, their own roles)
  token_10043_necras_skeltn: freeze({ Dragon: freeze({ idle: 'Idle', deploy: 'Start', attack: 'Attack', die: 'Die', stun: 'Stun' }) }),
  // 电弧's 赛柯 while her S2 runs, 桑特拉 while her S3 does
  token_10052_radian_tower2: freeze({ S2: freeze({ idle: 'Skill_Idle' }) }),
  token_10053_radian_tower3: freeze({ S3: freeze({ change: 'Skill_Begin', idle: 'Skill_Idle', attack: 'Skill_Loop', leave: 'Skill_End' }) }),
  // 娜斯提's “质检专员” while her S1 runs
  token_10059_nasti_nstdef: freeze({ S1: freeze({ change: 'Skill_Begin', idle: 'Skill_Loop', leave: 'Skill_End' }) }),
  // 机械师's 结构性原理 on its charge (modes Rush_Begin / Rusn_End): off its tile, down on the other
  token_10069_mcnist_mcgraf: freeze({ Rush: freeze({ die: 'Skill_Begin', deploy: 'Skill_End' }) }),
});
