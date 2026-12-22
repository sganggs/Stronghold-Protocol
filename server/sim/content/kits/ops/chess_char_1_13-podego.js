// server/sim/content/kits/ops/chess_char_1_13-podego.js — 波登可 (char_258_podego) kit, tier 1.
// Conventions of the tier-1 kits: ../shared/tier1.js; kit contract and rules: ../README.md.

import {
  num, talentBb, moduleBb, up, enemiesInGrid, enemyInRange, installAura, spTimeBonus, makeZone, skillBbOf,
} from '../shared/tier1.js';

// =================================================================================================================
// tier-local constants that exist nowhere in data

/** Radius (tiles) of 波登可's spore cloud. No blackboard key; PRTS 波登可 备注 "孢子群范围半径为0.9，可对空". */
const SPORE_RADIUS = 0.9;

// V3.1.1 multiplayer waves. The Skill clip throws at OnAttack, then finishes independently of the bottle.
// The projectile's MultiHitBehaviour starts on arrival. _keepAlreadyHitTime is per enemy, not one pulse
// timer for the whole field. [ASSUMED] Sample contacts at the next scheduled phase, before enemy movement.
function sporeCloud(battle, unit, x, y, duration, amount) {
  const end = battle.time + duration;
  const contacts = new Map();
  battle.fx('zone', { x, y, radius: SPORE_RADIUS, dur: duration, id: unit.id, skill: 'spores' });
  battle.every(battle.dt, (b, timer) => {
    // [ASSUMED] Map the prefab's local circle offset directly to the two battle axes.
    for (const e of b.foesInColliderRadius(x - 0.03, y + 0.02, SPORE_RADIUS)) {
      if (!e.alive) continue;
      const old = contacts.get(e);
      if (old && b.time < old.next - 1e-9) {
        // The projectile detaches its buffs on exit or stop. Bridge just this tick and the upcoming buff
        // phase, without removing a longer silence / slow from another source, or reviving a cleansed one.
        // Re-entry still checks the projectile's hit record before attaching buffs again.
        if (old.tick === b.tickCount - 1) {
          old.tick = b.tickCount;
          for (const buff of old.buffs) if (e.buffs.includes(buff)) buff.timeLeft = Math.max(buff.timeLeft, 2 * b.dt);
        }
        continue;
      }
      const buffs = [];
      for (const key of ['sluggish', 'silence']) {
        // [ASSUMED] Resistance does not shorten the contact itself. Keep immunity checks.
        if (b.applyStatus(e, key, { duration: 2 * b.dt, source: unit, resistApplied: true })) buffs.push(e.findBuff(key));
      }
      contacts.set(e, { next: b.time + 1, tick: b.tickCount, buffs });
      b.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, canDodge: false, tags: ['dot', 'zone'] });
    }
    if (b.time >= end - 1e-9) timer.cancel();
  });
}

function throwSporeSkill(unit, duration, scale) {
  const clip = unit.def.skillAnims?.[unit.def.skill.index];
  const pick = (battle) => enemiesInGrid(battle, unit, null, { n: 1 })[0];
  let lock;
  return {
    kind: 'instant',
    cast: { time: clip?.dur ?? 1.1, hit: clip?.hit ?? 0.7 },
    castIf({ battle }) { return !!pick(battle); },
    onStart({ battle }) {
      // RangedAttack selects at the beginning. Invalid targets still allow emission at the input position.
      const target = pick(battle);
      lock = { target, x: target.x, y: target.y };
    },
    onEnd() { lock = null; },
    onCast({ battle }) {
      if (!lock) return;
      const { target, x, y } = lock;
      // ParacurveMovement tracks the target at speed 10. [ASSUMED] Use tile centres in the simulation,
      // the cast-start position if lost before release, and the last known point if lost during flight.
      const live = target.alive && !target.hidden;
      const amount = unit.s.atk * scale; // [ASSUMED] snapshot at release
      battle.addProjectile({
        from: unit, target: live ? target : null, to: live ? null : { x, y }, hitDead: true,
        visual: 'bomb', speed: 10, source: unit,
        onHit(p) { sporeCloud(battle, unit, p.x, p.y, duration, amount); },
      });
    },
  };
}

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 1_13 波登可 孢子扩散: a vial bursts on the current target into a projectile_delay_time s spore cloud (radius 0.9,
  // PRTS 备注, 可对空): enemies inside are 停顿 and lose their abilities (silence) and take atk_scale × ATK arts per second.
  // 园丁: every 【辅助】 operator on the field ATK +atk. Elite module (DEC-X): +sp_recovery_per_sec SP/s with an enemy in range.
  // Alternate S1 花香疗法: ATK +atk, normal attacks heal the most injured ally in range instead (ATK per attack). A heal
  // skill: DEFAULT fires it with an injured ally inside her initial range (research 03 §1.4) — also checked every tick,
  // since she is only "about to attack" with an enemy in range.
  chess_char_1_13_a: (bb, chess) => {
    const t = talentBb(chess, 0);
    const spBonus = num(moduleBb(chess).sp_recovery_per_sec);
    const dur = num(bb.projectile_delay_time, 5);
    const S1 = 'skchr_podego_1';
    return {
      skills: {
        [S1]: { kind: 'duration', heal: true, mods: { atkPct: num(skillBbOf(chess, S1).atk) }, attack: { dmgType: 'heal', heal: { mode: 'single' } } },
      },
      install(battle, unit) {
        if (unit.skill?.id === 'skchr_podego_2' && battle.kind === 'normal' && battle.modeId === 'mode_multi_abyss'
            && battle.data.raw?.config?.version?.id === 'act3autochess@V3_1_1'
            && Number.isInteger(battle.round) && battle.round >= 1 && battle.round <= 13) {
          unit.skill.spec = throwSporeSkill(unit, dur, num(bb.atk_scale));
          return;
        }
        if (unit.skill?.id !== S1) return;
        battle.on('tick', () => {
          const sk = unit.skill;
          if (!up(unit) || !unit.canAct || !sk.ready || sk.active || sk.opCooling || unit.s.flags.silence) return;
          if (battle.injuredAlliesInKeys(unit.baseRangeKeys || unit.rangeKeys, unit).length) sk.activate('DEFAULT');
        }, { owner: unit });
      },
      skill: {
        kind: 'instant',
        onStart({ battle, unit }) {
          const tgt = enemiesInGrid(battle, unit, null, { n: 1 })[0];
          const x = tgt ? tgt.x : unit.x + unit.fwd[1], y = tgt ? tgt.y : unit.y + unit.fwd[0];
          const atk = unit.s.atk;
          makeZone(battle, unit, {
            x, y, radius: SPORE_RADIUS, duration: dur, skill: 'spores', onPulse(b) {
              for (const e of b.foesInRadius(x, y, SPORE_RADIUS)) {
                if (e.s.flags.untargetable) continue;
                b.applyStatus(e, 'sluggish', { duration: 1.05, source: unit });
                b.applyStatus(e, 'silence', { duration: 1.05, source: unit });
                b.dealDamage(unit, e, { amount: atk * num(bb.atk_scale), type: 'arts', isSkill: true, canDodge: false, tags: ['dot', 'zone'] });
              }
            },
          });
        },
      },
      talents: [{ install(battle, unit) {
        const v = num(t.atk);
        if (v) installAura(battle, unit, { key: 'talent:podego', value: v, select: (a) => a.kind === 'op' && a.def.profession === 'SUPPORT', mods: { atkPct: v } });
        spTimeBonus(battle, unit, spBonus, () => enemyInRange(battle, unit));
      } }],
    };
  },
};
