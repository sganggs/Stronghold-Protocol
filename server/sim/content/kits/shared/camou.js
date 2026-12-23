// server/sim/content/kits/shared/camou.js — 迷彩 that is off while its holder blocks an enemy (DESIGN §37.541).
// The 迷彩 of the engine (flag `camou`, targeting.js canTargetAlly) does not end by blocking: PRTS 异常效果 「迷彩与“阻挡时解除”
// 没有直接关系，该机制通常由其他效果实现」. Those other effects are the skills' own: a check buff (PRTS 乌啾 S2 「迷彩检测Buff」) on
// the holder that looks every `every` s, the first time one interval after it began — the holder blocks an enemy: its 迷彩
// goes; it blocks none: the 迷彩 comes (back). Client templates zebra_s_1 / zebra_s_2 (暴雨, 0.2 s), turdus_s2[try_camouflage]
// (乌啾 S2, 0.1 s) and vulpis_s_3[cam] (忍冬 S3, 0.5 s): so every enemy may shoot at a front-line blocker under one of them.
// Not these: 寒芒克洛丝 S1, 琴柳's module, 维什戴尔's 魂灵之影, 伪装服 — their buffs carry the flag itself, blocking or not.

/** The buff key of the 迷彩 a check buff of `key` gives. */
export const camouKey = (key) => `${key}:on`;

/**
 * Put the check buff `buff` (key, duration, mods, source …) on `holder`; the 迷彩 it gives (status 'camou', buff
 * `camouKey(key)`) ends with it. A new application ends the former one, its 迷彩 included (PRTS 乌啾 S2). `onShow({ battle,
 * unit, left })` runs each time the 迷彩 comes, `left` = the seconds the check buff still has.
 */
export function camouUnlessBlocking(battle, holder, buff, { every, onShow = null }) {
  const on = camouKey(buff.key);
  const off = ({ battle: b, unit }) => { b.removeBuff(unit, on); };
  battle.removeBuff(holder, buff.key);
  return battle.addBuff(holder, {
    ...buff, interval: every, onExpire: off, onRemove: off,
    onTick: ({ battle: b, unit, buff: own }) => {
      if (unit.blocking.length) { b.removeBuff(unit, on); return; }
      if (unit.findBuff(on)) return;
      b.addBuff(unit, { key: on, flags: { camou: true }, status: 'camou', source: own.source });
      if (onShow) onShow({ battle: b, unit, left: own.timeLeft });
    },
  });
}
