// tools/versions/act3autochess-v3_1_2.mjs — build profile of 规程 3.1.2: 「卫戍协议·规程」 (act3autochess) since the
// 2026-12-23 20:30 update (【卫戍协议调整】, https://ak.hypergryph.com/news/6237; §37.551). The client has no sub-version of
// its own for it: versionInfoDict still ends with V3_1_1 (from 2026-12-02 12:00), whose tables the update extended in place
// by the round effects aceffect_enemy_40 – 51. The number 3.1.2 continues the official ones (the maintainer, 2026-12-24:
// 「新的数值作为新版本，这次不用上半下半了，直接用官方的版本号吧」); 规程 3.1.1 (tools/versions/act3autochess-v3_1_1.mjs) stays
// what was played from 12-02 to 12-23. The tables are activity.AUTOCHESS.act3autochess.V3_1_1 of
// Kengxxiao/ArknightsGameData 947d8064 (2026-12-23, Client 2.8.01, data 26-12-17-13-52-54).
//
//   layout    'regulation': every player's field is in one scene, so the stage levels are atlases of three pieces and the
//             round templates the road only; tools/versions/layouts.mjs rebuilds the 盟约 19×21 levels from them
//   adapters  none: the bond and shop schemas are 下半's
//   research  docs/research/versions/act3autochess-v3_1_2/ — not written yet: every research file falls back to
//             docs/research/ (第二期下半) [ASSUMED] with a warning
//   tables    stock: the copies of the community pool test as its authors corrected it — 缪尔赛思 4 (co-op 8) and 16 equipment caps
//             (BV1fDSnzaEtB, §37.551; first BV1QV1czHE9o, §37.357). shopDraft, tacticDraft and bountyDrafts are
//             tools/versions/tables/act3autochess-v3_1.mjs, measured on BV13LWM6BEvY (15 co-op 终极 matches,
//             2026-11-10/11). Each inference is marked [ASSUMED] in that module.
//   config    hiddenCore 350 / 1200 [ASSUMED] (下半's; PRTS 卫戍协议 says only 「满足特定条件」); bondDraw: solo chooses one of two core groups,
//             co-op greys half (owner 2026-11-09, official tutorial); add-on greys 5 of 16 in 险境+ and 2 of 10 below (recordings); rules.equipHand: separate 5-slot equipment row (maxDeckEquipmentChessCnt, 11-08 EQUIP_HAND map areas);
//             untimed solo
//             (PRTS: 独立模拟 各轮次决策时间无限), the merged leader-round HP of co-op (同盟模拟) and the rest are 下半's

const SPECIAL_HAMMERS = Object.freeze(['eff_acarm045', 'eff_acarm043', 'eff_acarm044', 'eff_acarm042', 'eff_acarm140']);

// One entry per round. null = that round adds no global_effect (the cumulative scale carries forward).
const roundEffects = (ids) => Object.freeze(ids.map((id) => (id == null ? null : 'aceffect_enemy_' + id)));

export default Object.freeze({
  id: 'act3autochess@V3_1_2',
  season: 'act3autochess',
  section: Object.freeze(['AUTOCHESS', 'act3autochess', 'V3_1_1']),
  layout: 'regulation',
  pins: Object.freeze({
    default: '947d8064edd40d0b0174d6cb87525d5153944d84', // Kengxxiao, 2026-12-23, Client 2.8.01, data 26-12-17-13-52-54
  }),
  adapters: Object.freeze([]),
  // bandDataDict.unlockDesc in this pin is a string-table key (AutoChessPassModeCnt and eight others) with no
  // parameters and no string table. The same key is several different sentences. Copy that bandId's Chinese
  // from 规程 3.1.0's built bands (the old pin's bandDataDict, already Chinese). A real sentence is left as written.
  unlockDescFrom: 'act3autochess-v3_1',
  research: 'docs/research/versions/act3autochess-v3_1_2/',
  tables: Object.freeze({
    // Copies that differ from their tier's, from the corrected pool conclusions of the community test (黑蓑影卫攻略组,
    // BV1fDSnzaEtB 0:41 – 1:26, 2026-12-24, §37.551; their first version was BV1QV1czHE9o, §37.357). 缪尔赛思 has 4 copies in
    // solo and 8 in co-op, not 阶位Ⅵ's 5 / 10. Every item the video does not name apart keeps its tier's copies 4 / 6 / 7 /
    // 8 / 7 / 3: 伪装服 8, not 第二期下半's 7; 变形同构体 and 人事部文档 3, the other three of 阶位Ⅵ 5.
    stock: Object.freeze({
      chess: Object.freeze({ 缪尔赛思: 4 }),
      items: Object.freeze({
        简易通讯机: 5, 定期存折: 5, 不退者之盾: 6, 寻呼模块: 7, 蜂鸣器: 6, 动能单手弩: 6, 汲取者之喙: 6, 驱逐者警棍: 6,
        天马之盔: 6, 投机骰子: 5, 人事部记录: 5, 驱逐者瓦斯: 5, 不退者力场: 5, 天马之枪: 5, 动能加速器: 5, 汲取者之心: 5,
      }),
    }),
    shopDraft: 'act3autochess-v3_1',
    tacticDraft: 'act3autochess-v3_1',
    bountyDrafts: 'act3autochess-v3_1',
  }),
  // garrison_61 names 幽灵鲨、安哲拉、深巡或斯卡蒂. The shared default is 下半's three (深巡, no 安哲拉).
  pools: Object.freeze({
    pool_chess_glady: Object.freeze(['char_263_skadi', 'char_143_ghost', 'char_4137_udflow', 'char_218_cuttle']),
  }),
  // Pool members follow this season's official trait/bond text. Exact server-side weights are unpublished:
  // [ASSUMED] 小概率 = 10% total, split equally within the common/rare category; specials are uniform.
  equipmentPools: Object.freeze({
    pool_equip_kathe_0: { weighted: [['eff_acarm041', 90], ...SPECIAL_HAMMERS.map(e => [e, 2])], assumed: true },
    pool_equip_rockr: { weighted: [...SPECIAL_HAMMERS.map(e => [e, 18]), ['eff_acarm155', 10]], assumed: true },
    pool_equip_vict: { items: SPECIAL_HAMMERS, assumed: true },
    pool_equip_pasngr: { weighted: [['eff_acarm066', 45], ['eff_acarm050', 45], ['eff_acarm069', 10]], assumed: true },
    pool_equip_kjeragbond2: { items: ['eff_acarm062'] },
    // 承曦格雷伊's trait (garrison_119): 「获得一件灵巧涡轮手套、精准狙击镜或随身身份牌」 — one third each: the pool is the three at
    // ×10 each, and what it gives takes the equipment caps (BV1eLkrzaEE6 04:30–04:40, 黑蓑影卫攻略组 2026-12-03).
    pool_equip_greyy: { items: ['eff_acarm132', 'eff_acarm063', 'eff_acarm124'] },
  }),

  // Official recording BV1FVWN6VEAr 01:15–01:19: a normal communicator on normal Ironhide recruits it at shop II.
  // Only the carrier's own special copy is admitted; this does not relax every hidden operator or recruitment effect.
  // [ASSUMED] Advanced communicators and elite carriers use the same exception; the recording verifies normal on normal only.
  recruitTierExempt: Object.freeze(['chess_char_5_22_a']),
  config: Object.freeze({
    // Per-round added aceffect_enemy_* . 规程 3.1.0's 终极: one new global_effect per round in two CN co-op matches on
    // 2026-11-25 (m06 / m11), §37.353. 绝境 / 险境 / 标准: the same public spawn preview
    // (https://www.lubiao.wiki/tools/garrison-spawn-preview, data script https://www.lubiao.wiki/_nuxt/DQTTtovG.js,
    // key seq1). That file's covenant-lower.mode_multi_abyss matches 下半 co-op 终极 in data/config.json (research 01
    // A3) on ATK, HP and move speed for all 15 rounds. CN co-op measurements reported 2026-11-29 (§37.376) read the
    // same ordinary-enemy HP and ATK as these three lists in every round (标准 R1–R14, 险境 and 绝境 R1–R15, 绝境 R15
    // from a second match whose R1–R14 agree), each round's new factor equal to that suffix's blackboard, and no ASPD
    // or move speed. [ASSUMED] each list applies on every battlefield of that co-op mode (the measurements do not name
    // the battlefields). Solo 规程等级15–20 each have their own measured server lists (below); 规程等级1–14 stay on 下半's
    // stack counts: no source has a list for them. Solo 规程等级15–20 share level_event_1 with co-op 险境/标准, while 绝境
    // and 终极 both use level_event_2 and still differ, so the event id does not give a solo list. 标准 is 14 rounds in
    // the preview (no hidden round).
    enemyRoundEffects: Object.freeze({
      // Solo 规程等级15–19 inherited from 3.1.1 (GitHub #1015; the 12-23 adjustment names co-op 绝境 and 终极 only, and
      // live post-12-23 level-16 matches agree with 3.1.1).
      mode_single_15: roundEffects(['31', '7', null, '7', '2', '2', '24', '11', '32', '2', '7', '7', '7', '18', '2']),
      mode_single_16: roundEffects(['23', '7', null, '7', '2', '19', '2', '11', '11', '19', '7', '11', '27', '18', '2']),
      mode_single_17: roundEffects(['33', '7', null, '7', '2_5', '19', '2_3', '30', '11', '39', '7', '11', '27', '35', '2']),
      mode_single_18: roundEffects(['36', '7', null, '7', '2_3', '19', '11', '28', '16', '21', '7', '11', '21', '35', '2']),
      mode_single_19: roundEffects(['7', '7', null, '7', '2_5', '19', '2', '30', '16', '7', '7', '2_3', '21', '21', '2']),
      // Solo 规程等级20 (2.8.01): the server's per-round global_effects of 20 CN solo matches (12-07 / 12-08, 5 maps,
      // 134 rounds), the same list in every match whatever the map (GitHub #1015, 2026-12-12): co-op 终极's list of that
      // time (§37.513) except R3 and R8, where solo adds nothing. The 12-23 adjustment names co-op 绝境 and 终极 only.
      mode_single_20: roundEffects(['7', '7', null, '7', '2_3', '7', '11', null, '16', '38', '7', '2_3', '27', '27', '2']),
      // Co-op 终极 since the 2026-12-23 20:30 adjustment (§37.551). The curve is the community's measurement (黑蓑影卫攻略组,
      // BV1fDSnzaEtB 0:10, 2026-12-24): HP ×1.2 1.44 1.51 1.81 2.27 2.72 3.27 3.76 4.51 5.86 7.03 8.79 9.67 11.12 13.34, ATK
      // ×1.1 1.21 1.21 1.33 1.33 1.46 1.54 1.61 1.61 1.69 1.86 1.86 1.96 2.15 2.15, attack speed +5 from R1, +10 from R3, +15
      // from R11, move speed +15 % from R3 — every item of the official notice. The same update added aceffect_enemy_40 – 51
      // to the client's table; one effect a round gives all 60 numbers, R3 / R8 / R10 / R13 only with the new ones (48, 49,
      // 42, 50). [ASSUMED] the other rounds use the new ones as well (43 for 7, 40 for 16, 44 for 2_3 …): each old effect of
      // the same numbers was there to be used, and the new ones all spare the 器物 units the HP part, as 补给线 does.
      // Before it (2.8.01, 12-02 to 12-23; 4 live matches, PR #1091, §37.513): 7 7 2 7 2_3 7 11 2 16 38 7 2_3 27 27 2, HP
      // ×11.19, ATK ×2.14, no speeds. 规程 3.1.0's own list ended at HP ×15.96, ATK ×2.14, attack speed +30, move speed +30 %.
      mode_multi_abyss: roundEffects(['47', '43', '48', '43', '40', '43', '41', '49', '44', '42', '47', '40', '50', '51', '44']),
      // 绝境 / 险境 / 标准 keep 规程 3.1.0's lists [ASSUMED]: no 2.8.01 measurement of them yet. The 12-23 notice raises 绝境's HP
      // in R11 – R15 without numbers. Its new effects 45 (ATK +10 %, HP +10 %) and 46 (HP +7 %) are not in 终极's curve, so
      // they are 绝境's: they fit R13 / R14 (21, the same numbers) and R15 (2, HP +8 %) of this list, which would then be
      // within 1 % of the official one.
      mode_multi_hard: roundEffects(['7', '7', null, '7', '2_2', '7', '7', null, '2_2', '2_2', '7', '2_3', '21', '21', '2']),
      mode_multi_normal: roundEffects(['4', '7', null, '7', '2', '2', '12', '14', '13', '2', '13', '13', '20', null, '2']),
      mode_multi_funny: roundEffects(['4', '2', null, null, null, '2', null, null, null, null, null, '3', null, null]),
    }),
    hiddenCore: Object.freeze({ single: 350, multi: 1200 }),
    // Bonds greyed per match, from official recordings (2026-11-12). Add-ons: co-op 终极 greys 5 of 16 in all 15 briefings
    // of BV13LWM6BEvY, 险境 and 绝境 5 of 16 and 标准 2 of 10 (BV11NW869ELq parts 3–5, 10), solo 规程等级20 5 of 16
    // (BV12ZWP6pE7m), solo 规程等级1 2 of 10 (BV1fnWn6QEf9), solo 极速模拟 2 of 10 (BV1MyWn6TEBq); 规程等级2–19 follow
    // their difficulty [ASSUMED]; TRAINING none. Core (co-op only; solo chooses one of two groups of half the core
    // bonds instead): 标准 0 of 8 (two matches), 险境 / 绝境 / 终极 5 of 10.
    bans: Object.freeze({
      FUNNY: { core: 0, addon: 2 }, FAST: { core: 0, addon: 2 },
      NORMAL: { core: 5, addon: 5 }, HARD: { core: 5, addon: 5 }, ABYSS: { core: 5, addon: 5 },
      TRAINING: { core: 0, addon: 0 },
    }),
    rules: Object.freeze({ equipHand: true, bondDraw: 'regulation' }),
    // Boss and hidden fields keep permanent IN_BATTLE layer gains (maintainer 2026-11-19). 联防 stays off.
    // Omitted on the covenant profiles, so their built config.finalAssault.layerGainsEnabled stays false.
    finalAssault: Object.freeze({ layerGainsEnabled: true }),
    // Income per round, read at every prep start on official recordings (round 84; the round-start banner 「获得 +X」
    // equals the counter): base min(3 + round, 11) — R1–R8 4…11, R9 on 11 — on BV1fnWn6QEf9 (solo 规程等级1, all 14
    // rounds, no extra source), BV12ZWP6pE7m (规程等级20) and BV13LWM6BEvY p1 / p8 (co-op 终极); 极速模拟 min(5 + round,
    // 11) on BV1MyWn6TEBq (one match, R1 6 … R6–R9 11). 下半's cap 12 was never measured past R3.
    economy: Object.freeze({ incomeBase: 3, incomeCap: 11, modeIncome: Object.freeze({ mode_single_funny: Object.freeze({ base: 5, cap: 11 }) }) }),
  }),
  // 155 shop chess (310 records) and 465 effects against 下半's 133 / 361: 6.4 MB built, so the limit is 7 MB, not 6
  expect: Object.freeze({ bonds: 26, bands: 61, visibleNonDiy: 142, triggerDeviations: 'present', maxMB: 7 }),
});
