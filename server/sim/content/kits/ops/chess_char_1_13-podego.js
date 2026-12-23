// server/sim/content/kits/ops/chess_char_1_13-podego.js — 波登可 (char_258_podego) kit, tier 1.
// Conventions of the tier-1 kits: ../shared/tier1.js; kit contract and rules: ../README.md.

import {
  num, talentBb, moduleBb, up, enemiesInGrid, enemyInRange, installAura, spTimeBonus, skillBbOf,
} from '../shared/tier1.js';

// =================================================================================================================
// tier-local constants that exist nowhere in data

/**
 * 波登可's spore cloud is the bottle's own hit circle once it has landed (client projectile_chr_podego_s2, battle/prefabs/
 * [uc]projectiles: CircleCollider2D `m_Radius` 0.9, `m_Offset` −0.03 / +0.02, `_hitAfterReached` 1; no blackboard key; PRTS
 * 波登可 备注 "孢子群范围半径为0.9，可对空") — a collider, so it takes every enemy whose own circle touches it.
 */
const SPORE_RADIUS = 0.9;
const SPORE_OFFSET = Object.freeze({ x: -0.03, y: 0.02 });
/** The bottle's flight, tiles per second (ParacurveMovement `_speed`). */
const BOTTLE_SPEED = 10;
/** S2's cast clip (her Skill clip: 33 frames, OnAttack at 21; `_maxAnimScale` 1 — ASPD does not speed it up). */
export const S2_CAST = Object.freeze({ time: 33 / 30, hit: 21 / 30 });

/** The enemy S2 throws at: the first of her range by the usual order, ground or air. */
const sporeTarget = (battle, unit) => enemiesInGrid(battle, unit, null, { n: 1 })[0] || null;

/**
 * The landed bottle: for `duration` s it hits every enemy touching the cloud on contact and then once a second, each on its
 * own timer (`_keepAlreadyHitTime` 1 — leaving and coming back does not reset it), and keeps 停顿 and 沉默 on it from a hit
 * until it leaves (both buffs INFINITY, `_detachBuffsWhenTargetLeave` 1: no duration, so 抵抗 has nothing to shorten).
 * It outlives the caster. `amount()` is read at every hit: the projectile's `_useCachedAtkOnly` is 0, so the damage follows
 * her ATK of the moment, and the ATK cached at the throw only once she has left the field (PRTS 特殊机制 缓存攻击力).
 * [ASSUMED] The first contact is checked on the tick after the landing, before enemies move.
 */
function sporeCloud(battle, unit, x, y, duration, amount) {
  const end = battle.time + duration;
  const contacts = new Map();
  battle.fx('zone', { x, y, radius: SPORE_RADIUS, dur: duration, id: unit.id, skill: 'spores' });
  battle.every(battle.dt, (b, timer) => {
    for (const e of b.foesInColliderRadius(x + SPORE_OFFSET.x, y + SPORE_OFFSET.y, SPORE_RADIUS)) {
      if (!e.alive) continue;
      const old = contacts.get(e);
      if (old && b.time < old.next - 1e-9) {
        // still inside since the last tick: carry this cloud's own buffs over one more tick — never shortening a longer
        // silence / slow of another source, never bringing back a cleansed one. Back inside after leaving: nothing until
        // the next hit attaches them again.
        if (old.tick === b.tickCount - 1) {
          old.tick = b.tickCount;
          for (const buff of old.buffs) if (e.buffs.includes(buff)) buff.timeLeft = Math.max(buff.timeLeft, 2 * b.dt);
        }
        continue;
      }
      const buffs = [];
      for (const key of ['sluggish', 'silence']) {
        if (b.applyStatus(e, key, { duration: 2 * b.dt, source: unit, resistApplied: true })) buffs.push(e.findBuff(key));
      }
      contacts.set(e, { next: b.time + 1, tick: b.tickCount, buffs });
      b.dealDamage(unit, e, { amount: amount(), type: 'arts', isSkill: true, canDodge: false, tags: ['dot', 'zone'] });
    }
    if (b.time >= end - 1e-9) timer.cancel();
  });
}

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 1_13 波登可 孢子扩散 (MANUAL, DEFAULT; §37.535): never cast without an enemy in range (client trigger `_minTargetNum` 1);
  // it picks that enemy at the cast (`_selectTargetTiming` 0), throws a bottle at it on frame 21 of a 33-frame clip — no
  // attack and no SP until the clip ends — and the bottle bursts where it lands into a projectile_delay_time s spore cloud
  // (sporeCloud): atk_scale × ATK arts a second, 停顿 and no abilities (沉默) while inside. A target lost before the throw
  // leaves the bottle to its place at the cast (`_emitToInputPosWhenTargetIsInvalid` 1), one lost in flight to its last
  // place; a stun over frame 21 or a retreat before it loses the throw, a retreat after it does not.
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
        if (unit.skill?.id !== S1) return;
        battle.on('tick', () => {
          const sk = unit.skill;
          if (!up(unit) || !unit.canAct || !sk.ready || sk.active || sk.opCooling || unit.s.flags.silence) return;
          if (battle.injuredAlliesInKeys(unit.baseRangeKeys || unit.rangeKeys, unit).length) sk.activate('DEFAULT');
        }, { owner: unit });
      },
      skill: {
        kind: 'instant',
        cast: S2_CAST,
        castIf: ({ battle, unit }) => !!sporeTarget(battle, unit),
        onStart({ battle, unit }) {
          const target = sporeTarget(battle, unit);
          unit.mem.podegoAim = target ? { target, x: target.x, y: target.y } : null;
        },
        onEnd({ unit }) { unit.mem.podegoAim = null; },
        onCast({ battle, unit }) {
          const aim = unit.mem.podegoAim;
          if (!aim) return;
          const live = aim.target.alive && !aim.target.hidden;
          // her ATK as it is at each hit; the ATK cached at the throw once she is gone (sporeCloud) — a 【移动】 too, in essence
          // a retreat and redeploy (PRTS 术语释义「移动」, §37.49): it starts another deployment, as a real one
          const seq = unit.deploySeq, cached = unit.s.atk;
          const amount = () => (up(unit) && unit.deploySeq === seq ? unit.s.atk : cached) * num(bb.atk_scale);
          battle.addProjectile({
            from: unit, target: live ? aim.target : null, to: live ? null : { x: aim.x, y: aim.y }, hitDead: true,
            visual: 'bomb', speed: BOTTLE_SPEED, source: unit,
            onHit(p) { sporeCloud(battle, unit, p.x, p.y, dur, amount); },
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
