// server/sim/content/support/operators.js — which unit is a 干员, a 地面干员, a 高台干员 / 远程干员. Pure (kit files import it:
// no data access); support/index.js exports the same functions to the other content modules.

import { meleeOnHighGround } from '../../../../shared/highGround.js';

export const isOp = (u) => !!u && u.kind === 'op';
/**
 * "地面干员": a melee-position (地面位, deploy class MELEE) operator, whatever tile it stands on — the official vocabulary
 * names the deploy class, not the tile (game data: this mode's map card 「可以部署高台干员和地面干员的地面」, 「可将高台干员
 * 部署于其上」, 「所有地面干员阻挡数+2」; PRTS corrected 琴柳's 地面干员 to 地面位干员). Read by 不屈, the 战栗维式重锤 proc and
 * 休谟斯 回收利用 (community report 「不屈盟约效果高台干员也错误的吃到了」, 0.1.3). The tile (`unit.ground`) stays what the
 * enemies' 地面单位 targeting reads.
 */
export const isGroundOp = (u) => isOp(u) && u.def?.position === 'MELEE';
/**
 * "远程干员" / "高台干员" read as the actual deploy type (client CheckBuildableType RANGED with _checkOriginCondition false): a
 * ranged-position (deploy class RANGED) operator, or a MELEE operator whose branch trait lets it stand on a ranged tile
 * (`placeOnRanged` / `meleeOnHighGround`: 推击手 / 钩索师 — 温蒂, 崖心, 歌蕾蒂娅, 见行者), wherever it stands: a live V3_1_1
 * panel showed 温蒂 on a road tile of act3autochess_m10 with 精准's tier-2 buff (PR #1093, DESIGN §37.515). Read by 精准 in
 * every version, 暴雨's and 娜斯提's talents (§37.540). A template with _checkOriginCondition true asks for the original type,
 * `u.def.position` (陈 以己之长, 假日威龙陈's talent). Such an operator is `isGroundOp`'s 「地面干员」 too. Operators only
 * (tokens and devices are not 干员).
 */
export const isRangedOp = (u) => isOp(u) && (
  u.def?.position === 'RANGED' || u.def?.placeOnRanged === true || meleeOnHighGround(u.def?.raw)
);
