// server/sim/content/kits/ops/chess_char_4_02-mostma.js — 莫斯提马 (char_213_mostma) kit, tier 4.
// Conventions of the tier-4 kits: ../shared/tier4.js; kit contract and rules: ../README.md.

import { TICK } from '../../../constants.js';
import { bodyInRange } from '../../../body.js';
import { channelStrikes } from '../shared/channel.js';
import { installHeldAura } from '../shared/heldAura.js';
import {
  num, tbb, grid, spAura, skillActive, isSel, alt, applyModuleRange,
  withDefaults,
} from '../shared/tier4.js';
import { up } from '../shared/tier1.js';

/**
 * S2 荒时之锁, a 维持技能状态 (the client's skchr_mostma_2; PRTS 备注 「技能期间的逻辑实际为攻击间隔固定为1.0秒（不受攻击速度影响），每次攻击不溅射、
 * 攻击力倍率更改、并造成1秒晕眩」): no ordinary attack while it runs; its first strike is the attack event of its Begin clip (frame 17),
 * the next ones a second apart (`_triggerDelta`) while more than one is left (`_postDelayChecker`): seven in its 7 s.
 */
const LOCK = { hit: 17 / 30, every: 1, tail: 1 }, LOCK_STUN = 1;
/**
 * … and one frame more: a status of 1 s ends here in the buffs phase of the tick whose strike renews it, before the enemies act —
 * they would move and strike on that frame each second, where the client keeps them stunned (「攻击范围内的敌人全部晕眩」).
 */
const LOCK_HOLD = LOCK_STUN + TICK;
/**
 * Knock-back of 力度 `force` away from `from` (a radial push, Battle.push: the official 力度 − 重量 distance — PRTS 推与拉;
 * user playtest #6 item 14). Returns the tiles moved.
 */
function shove(battle, e, from, force) {
  return e && e.alive ? battle.push(e, num(force, 0), { from }) : 0;
}

export default withDefaults({
  // ===== 莫斯提马 (splashcaster) S3 序时之匙 — ripple hits all in range, +ATK, talent 2 ×3, small knock-back
  //       S1 攻击力强化·γ型; S2 荒时之锁 (no attack; every second 100 %/120 % ATK arts and a stun of 1 s to every
  //       enemy in range — LOCK above); module SPC-X (资深万国信使定制斗篷): 攻击范围扩大
  chess_char_4_02_a: (bb, chess, def) => {
    const t0 = tbb(def, 0), t1 = tbb(def, 1);
    const g = grid(def.skill?.rangeGrid);
    const force = num(bb['attack@force'], num(bb.force, 0));
    const S3 = isSel(def, 'skchr_mostma_3');
    return {
      skills: alt(def, {
        'skcom_atk_up[3]': () => ({ kind: 'duration', mods: { atkPct: num(bb.atk) } }),
        skchr_mostma_2: () => ({
          kind: 'duration',
          attack: { noAttack: true },
          onStart({ battle, unit, skill }) {
            unit.mem.timeLock = channelStrikes({ ...LOCK, duration: skill.duration });
            battle.fx('zone', { x: unit.x, y: unit.y, id: unit.id, duration: skill.duration, key: `mostma:lock:${unit.id}` });
          },
          onTick({ battle, unit, skill }) {
            if (!unit.mem.timeLock) return;
            if (!unit.canAct) { skill.end('interrupted'); return; }   // 维持技能状态: a hard control ends it at once
            if (!unit.mem.timeLock() || unit.s.flags.disarm) return;   // PRTS 备注 「此攻击会受到缴械制约」
            // an attack: the enemies she can select — no 隐匿, no 无法选中, no sleeper; air units too
            for (const e of battle.enemiesInKeys(unit.rangeKeys, unit, unit.profile)) {
              if (!unit.alive || !skill.active) return;   // (a hit on her for this one knocked her out)
              battle.dealDamage(unit, e, { amount: unit.s.atk * num(bb.atk_scale, 1), type: 'arts', isSkill: true, tags: ['skill', 'timeLock'] });
              if (e.alive) battle.applyStatus(e, 'stun', { duration: LOCK_HOLD, source: unit });
              // cosmetic fx (round 86): the channel hit on each enemy this second damages
              battle.fx('fxHit', { x: e.x, y: e.y, id: unit.id, target: e.id, skill: 'mostma:s2' });
            }
          },
          onEnd({ battle, unit, reason }) {
            unit.mem.timeLock = null;
            if (reason !== 'duration') battle.fx('zone', { x: unit.x, y: unit.y, id: unit.id, duration: 0.1, key: `mostma:lock:${unit.id}` });   // its circle fades
          },
        }),
      }),
      install(battle, unit) { applyModuleRange(battle, unit, def); }, // module SPC-X: 攻击范围扩大 (module range grid)
      skill: {
        kind: 'duration',
        mods: { atkPct: num(bb.atk) },
        targeting: { ...(g ? { rangeGrid: g } : {}), allInRange: true },
        attack: { projectile: 'none', splashRadius: 0, onHit({ battle, unit, target }) { if (target && target.alive) shove(battle, target, unit, force); } },
        onAttack({ battle, unit }) { battle.fx('ripple', { x: unit.x, y: unit.y, id: unit.id }); },
      },
      talents: [
        { install(battle, unit) { spAura(battle, unit, num(t0.sp_recovery_per_sec, 0.4), (a) => a.def?.profession === 'CASTER'); } },
        { install(battle, unit) { // 主观缓时: enemies in range −15 % move speed (×talent_scale during S3)
          // mostma_e_t[slow]: one per enemy; without a `priorityBBKeys` the first 莫斯提马 to reach it keeps it (even
          // beside another's S3), module 锁与匙之家 stage 2+ ranks by the slow. Her S3 is another mode of hers: the slow of
          // the old mode goes and the new one's comes behind the other copy's
          const slow = () => num(t1.move_speed, -0.15) * (S3 && skillActive(unit) ? num(bb.talent_scale, 3) : 1);
          const ranked = t1['mostma_e_t_2[global].move_speed'] != null;
          installHeldAura(battle, unit, {
            key: 'mostma:slow', targets: () => battle.enemies,
            covers: (e) => up(unit) && e.alive && !e.hidden && bodyInRange(e, unit.rangeKeySet),
            effect: () => ({ mods: { moveMul: Math.max(0, 1 + slow()) }, status: 'slow', visible: true }),
            rank: () => (ranked ? Math.abs(slow()) : 0),
            restarts: () => S3,
          });
        } },
      ],
    };
  },
});
