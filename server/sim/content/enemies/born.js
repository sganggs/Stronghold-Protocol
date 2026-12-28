// server/sim/content/enemies/born.js — the entrance of the enemies that take a moment to come on.

/**
 * How long (s) an enemy stays in its entrance after it is placed on the field (its prefab's `_delayToBorn`; 0 for every enemy
 * not listed). It neither moves nor attacks meanwhile; it can be blocked, selected and damaged.
 */
export const BORN_DELAY = Object.freeze({
  enemy_10027_vtsk: 1.333,      // “帝国的甲胄”
  enemy_10042_prtrop: 1,        // 架桥船工 / 扶桥老手
  enemy_10042_prtrop_2: 1,
  enemy_10043_sailor: 1,        // 寻险水手
  enemy_1220_dzoms: 1,          // 大君之触 / 仁慈之触
  enemy_1220_dzoms_2: 1,
  enemy_1221_dzomg: 1,          // 大君之赐 / 慷慨之赐
  enemy_1221_dzomg_2: 1,
  enemy_1367_dseed: 1,          // 血珀
  enemy_2123_dyjsww: 0.1,       // 后兽
  enemy_9027_acfnca: 2.5,       // 冲击之械
  enemy_9028_acfncb: 1,         // 量变之械
});

/** Hold enemy `e` in its entrance (BORN_DELAY). Its skills' cooldowns run on [ASSUMED]. */
export function enterBorn(b, e, key) {
  const dur = BORN_DELAY[key];
  if (dur > 0) b.addBuff(e, { key: 'ab:born', duration: dur, persist: true, flags: { noMove: true, disarm: true } });
}
