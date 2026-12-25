// server/sim/content/kits/shared/drones.js — 「释放浮游单元锁定敌人攻击」: the drones a 驭械术师's skill releases (卡达 S2, 洛洛
// S2, 耶拉 S2, 澄闪 S1–S3). One rule for the branch (DESIGN §37.539), from PRTS 分支特性信息 驭械术师 and the client's skill
// modes, whose attack is a FunnelRemoteAttack / MultiFunnelRemoteAttack with one drone ability per drone:
//   - Her own attack goes on, without the trait's addition: its drone is out. (澄闪 S3 「停止攻击」 is the one attack without a
//     shot of its own: `shotless`.) Each time it reaches its target it sends every drone that is with her to lock that
//     target: 「自己每次攻击到目标时，会释放当前未锁定目标的浮游单元锁定当前目标」 — all of them the same enemy.
//   - A released drone attacks as it locks and then once per 实际攻击间隔 of hers (live ASPD): 「浮游单元会在锁定时及后续每隔一轮
//     干员的实际攻击间隔向锁定目标发起一次攻击」 (projectile FunnelHitbehaviour, `_waitFirstPeriod` 0). It is a projectile her
//     attack launched, so its hits follow hers: the first in the tick after her strike, the next in step with her attacks — one
//     that comes back in that moment leaves with her next attack. Nothing that happens to her stops it (晕眩, 缴械 …) but
//     leaving the field (`_stopWhenSourceInvalid`).
//   - It keeps its target outside her range too, and comes back once it can no longer attack it (fallen, gone, unselectable:
//     「会在无法再攻击到锁定目标时取消锁定」), to leave again with her next attack. All of them come back as the skill ends.
//   - Each drone has its own 特性 ramp: +delta per attack on the enemy it attacked last, init on another. The first drone is
//     the trait's own, whose ramp simply goes on; the extra ones (浮游单元+N) vanish with the skill and so do their ramps
//     (PRTS 耶拉 S2 / 澄闪 S3 备注 「其攻击力倍率不会继承到下一次技能」).
// Their hits are arts 技能直接伤害: no normal attack, no 附加伤害. 荒芜拉普兰德's skills pick their enemies otherwise: her own kit.

import { acquireTargets, attackCountdown, attackDue, restartAttackCycle, stillLocked } from '../../../ai.js';

const RAMP = Object.freeze({ init: 0.2, delta: 0.15, max: 1.1 });

/**
 * The trait's own drone with her (`mul`: the profile's funnelMul) or released (null): from now on, a swing under way too.
 * A new profile object: a shot in flight keeps the one it was launched with.
 */
function attachDrone(unit, mul) {
  unit.profile = { ...unit.profile, funnelMul: mul };
  if (unit.swing) unit.swing.prof = { ...unit.swing.prof, funnelMul: mul };
}

/**
 * The SkillSpec callbacks { onStart, onAttack, onTick, onEnd } of a skill that releases `n` drones (the trait's one
 * included). `tag`: the damage tag of their hits. `onHit({ battle, unit, target, drone })` after each hit: `drone.i` is its
 * slot, `drone.lock = null` calls it back. `shotless`: her attack has no shot (the spec's `noAttack`) — it only sends the
 * drones, once per attack interval, as its cycle starts [ASSUMED: the client's clip has no strike frame].
 * State: `unit.mem.released` = { mul, drones: [{ i, lock, cd, … }] } while the skill runs, else null.
 */
export function releasedDrones({ n = 1, tag, onHit = null, shotless = false }) {
  /** One attack of drone `d` on its lock; a lock it cannot attack any more sends it back. */
  const strike = (battle, unit, d) => {
    const t = d.lock;
    if (!stillLocked(battle, unit, unit.profile, t)) { d.lock = null; return; }
    const f = unit.profile.funnel || RAMP;
    const r = d.i ? d : unit.trait;   // whose ramp: the first drone is the trait's own
    r.funnelScale = r.funnelTarget === t.id ? Math.min(f.max, (r.funnelScale ?? f.init) + f.delta) : f.init;
    r.funnelTarget = t.id;
    d.cd = unit.s.interval;
    battle.fx('drone', { x: t.x, y: t.y, id: unit.id, i: d.i });
    battle.dealDamage(unit, t, { amount: unit.s.atk * unit.s.atkScaleMul * r.funnelScale, type: 'arts', isSkill: true, isAttack: false, tags: ['skill', 'drone', tag] });
    if (onHit) onHit({ battle, unit, target: t, drone: d });
  };

  /** Her attack reached `target`: the drones that are with her lock it, to attack from the next tick on (onTick). */
  const send = (battle, unit, target) => {
    const free = unit.mem.released?.drones.filter((d) => !d.lock);
    if (!free?.length || !stillLocked(battle, unit, unit.profile, target)) return;
    for (const d of free) { d.lock = target; d.cd = 0; }
    battle.fx('droneLock', { x: target.x, y: target.y, id: target.id, src: unit.id });
  };

  return {
    onStart({ battle, unit }) {
      unit.mem.released = {
        mul: unit.profile.funnelMul,
        drones: Array.from({ length: n }, (_, i) => ({ i, lock: null, cd: 0, funnelTarget: null, funnelScale: null })),
      };
      attachDrone(unit, null);
      battle.fx('drones', { x: unit.x, y: unit.y, id: unit.id, n });
    },
    onAttack({ battle, unit, targets }) {
      if (!shotless) send(battle, unit, targets?.[0]);
    },
    onTick({ battle, unit, dt }) {
      const rel = unit.mem.released;
      if (!rel) return;
      for (const d of rel.drones) {
        if (!d.lock) continue;
        d.cd = attackCountdown(d.cd, dt);
        if (d.cd > 0 && stillLocked(battle, unit, unit.profile, d.lock)) continue;
        strike(battle, unit, d);
        if (unit.mem.released !== rel) return;   // (the hit ended the skill: she fell to a reflected blow)
      }
      // the skill ticks before the attack countdown of its step: this tick is what is left of a cycle that ends now. On the
      // skill's last tick the attack that is due is her ordinary one again (the skill is over by the attack check)
      if (!shotless || !unit.canAct || unit.s.flags.disarm || !attackDue(unit, battle.tickCount)) return;
      if (unit.skill.kind === 'duration' && unit.skill.timeLeft <= dt + 1e-9) return;
      const t = acquireTargets(battle, unit, unit.profile)[0];
      if (!t) return;
      restartAttackCycle(battle, unit);
      send(battle, unit, t);
    },
    onEnd({ unit }) {
      const rel = unit.mem.released;
      unit.mem.released = null;
      if (rel && unit.profile) attachDrone(unit, rel.mul);
    },
  };
}
