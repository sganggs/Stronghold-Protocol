// server/sim/content/kits/ops/chess_char_5_22-nymph.js — 妮芙 (char_4146_nymph) kit, tier 5.
// Conventions of the tier-5 kits: ../shared/tier5.js; kit contract and rules: ../README.md.

import { hasHp } from '../../../attack.js';
import {
  num, on, inRange, talent, traitBb, maxCharges, mods, selectedId, lazySkills, skillRange, burstSpUp, elementHit,
  burstDamageUp,
} from '../shared/tier5.js';

/**
 * 妮芙 S2's splash (§37.520): 方舟测评#42 (BV15S411w73e) 4:52 — the 恐惧 and the damage to the main target first, the 1.5
 * radius part 0.33 s later — the radius part 10 frames after the impact, around the impact point, with the impact's ATK [ASSUMED].
 */
export const SPLASH_DELAY = 10 / 30;
/** The delayed splash of her S2 impact at (x, y): every other enemy within `r` (not untargetable; flyers only if she hits air). */
export function delayedSplash(battle, unit, main, x, y, r, amount) {
  battle.after(SPLASH_DELAY, () => {
    battle.fx('aoe', { x, y, id: unit.id, r, skill: 'nymph' });
    for (const e of battle.foesInRadius(x, y, r, true)) {
      if (e === main || e.s.flags.untargetable || (e.isFlying && !unit.profile?.canHitFly)) continue;
      battle.dealDamage(unit, e, { amount, type: unit.profile?.dmgType ?? 'arts', isAttack: true, isSplash: true, isSkill: true, tags: ['skill', 'nymph:splash'] });
    }
  }, { owner: unit });
}

/** Ticks until an enemy that could not be selected as it came into the aura of 窥心钥 is looked at again. */
const KEY_RETRY = 10;
/** Ticks between two looks of the field-wide aura (uniequip_002_nymph). */
const KEY_FIELD_LOOK = 15;
/**
 * Who carries 窥心钥's mark (nymph_t_2, an aura of `unit`) → `(enemy) => boolean`. In range (`inside(e)`): marked as it comes in if it
 * can be selected then, else looked at again every KEY_RETRY ticks; marked, it stays so until it leaves. Field-wide (no `inside`):
 * every KEY_FIELD_LOOK ticks, all that can be selected then.
 */
export function keyAura(battle, unit, inside = null) {
  const held = new Map();   // enemy → true, or the tick of the next look
  let seq = null, next = 0;
  battle.on('tick', () => {
    const now = battle.tickCount;
    if (seq !== unit.deploySeq) { held.clear(); seq = unit.deploySeq; next = 0; }
    if (!on(unit)) return;
    if (!inside) {
      if (now < next) return;
      next = now + KEY_FIELD_LOOK;
      held.clear();
      for (const e of battle.enemies) if (e.alive && !e.s.flags.untargetable) held.set(e, true);
      return;
    }
    for (const e of battle.enemies) {
      if (!e.alive || !inside(e)) { held.delete(e); continue; }
      const at = held.get(e);
      if (at !== true && !(now < at)) held.set(e, e.s.flags.untargetable ? now + KEY_RETRY : true);
    }
  }, { owner: unit });
  return (e) => held.get(e) === true;
}

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 妮芙 — S2 怵然震爆 (1/2 charges): next attack 270/300 % ATK arts + 4/5 s fear on the target and an equal arts splash
  // (projectile_range), every hit adding 18/22 % of its damage as apoptosis; targets in an apoptosis burst raise T1 to 70/85 %.
  // T1 失魂: hitting an enemy in an apoptosis burst → 40 % ATK elemental damage per second until the burst ends.
  // T2 窥心钥: an apoptosis burst in range → ATK +2 % (×10). Module (elite): ×damage_scale vs enemies in a burst.
  // S1 笞心击 (duration): ATK +; attacks add attack@ep_damage_ratio of their damage as 凋亡损伤 and, on a target in an
  // apoptosis burst, attack@extra_ep_damage_scale × ATK elemental damage. S3 心防溃决 (duration): skill range, ATK +,
  // ASPD +, 2 targets; attacks on a target in an apoptosis burst deal elemental damage (split_atk_scale × ATK, no arts).
  // Module PRI-Y (elite): SP +0.2/s while an enemy in range is in an element burst.
  chess_char_5_22_a: (bb, chess, def) => {
    const t0 = talent(chess, 0), t1 = talent(chess, 1), tb = traitBb(chess), tm = talent(chess, -1);
    const sid = selectedId(chess, def);
    const ep = num(bb.ep_damage_ratio, num(bb['attack@ep_damage_ratio'])), skillSoul = num(bb.element_atk_scale), soulBase = num(t0.element_atk_scale);
    const soul = (battle, unit, e, scale) => {
      const burst = e.findBuff('apoptosisBurst');
      if (!burst || !(scale > 0)) return;
      const key = `nymph:soul:${unit.id}`;
      const cur = e.findBuff(key);
      if (cur) { cur.data.scale = Math.max(num(cur.data.scale), scale); return; }
      battle.addBuff(e, {
        key, duration: Math.max(0.1, burst.timeLeft), interval: 1, data: { scale },
        onTick: ({ unit: x, buff }) => {
          if (!x.findBuff('apoptosisBurst')) { battle.removeBuff(x, buff); return; }
          elementHit(battle, unit, x, unit.s.atk * num(buff.data.scale), 'nymphSoul', 'apoptosis');
        },
      });
      battle.fx('soul', { x: e.x, y: e.y, id: e.id });
    };
    return {
      skills: lazySkills({
        skchr_nymph_1: () => ({ kind: 'duration', mods: mods({ atkPct: num(bb.atk) }) }),
        skchr_nymph_3: () => ({
          kind: 'duration', mods: mods({ atkPct: num(bb.atk), aspd: num(bb.attack_speed) }),
          targeting: skillRange(chess, def, { maxTargets: Math.max(1, num(bb['attack@max_target'], 2)) }),
          attack: { atkScale: num(bb['attack@split_atk_scale'], 1) },
        }),
      }),
      skill: {
        kind: maxCharges(chess, def) > 1 ? 'charges' : 'instant',
        attack: {
          atkScale: num(bb.atk_scale, 1),
          onHit({ battle, unit, target, x, y }) {   // fear and the main hit at the impact, the radius SPLASH_DELAY later
            if (target && target.alive) battle.applyStatus(target, 'fear', { duration: num(bb.fear), source: unit });
            delayedSplash(battle, unit, target, x, y, num(bb.projectile_range, 1.5), unit.s.atk * num(bb.atk_scale, 1));
          },
        },
      },
      talents: [
        { install(battle, unit) { // 失魂 (+ the skill's apoptosis rider and 70 % upgrade)
          battle.on('damaged', (c) => {
            if (c.source !== unit || c.type === 'element' || c.target.side !== 'enemy' || !c.target.alive || !c.dmg) return;
            // (S1 has no attack override: its attacks are the skill's while it runs)
            const skillAtk = c.dmg.isSkill || (sid === 'skchr_nymph_1' && !!unit.skill?.active);
            // (not on a killing blow: the target is at 0 HP here — no burst on the corpse)
            if (skillAtk && c.dmg.isAttack && ep > 0 && c.amount > 0 && hasHp(c.target)) {
              battle.dealDamage(unit, c.target, { type: 'element', element: 'apoptosis', amount: c.amount * ep, tags: ['skill', 'nymph'] });
            }
            if (c.dmg.isAttack && c.target.alive) soul(battle, unit, c.target, c.dmg.isSkill ? Math.max(skillSoul, soulBase) : soulBase);
          }, { owner: unit });
        } },
        { install(battle, unit) { // 窥心钥
          const marked = keyAura(battle, unit, (e) => inRange(unit, e));
          battle.on('elementBurst', (c) => {
            if (c.element !== 'apoptosis' || !on(unit) || !marked(c.target)) return;
            battle.addBuff(unit, { key: 'nymph:key', refresh: 'stack', maxStacks: Math.max(1, num(t1.max_stack_cnt, 10)), mods: { atkPct: num(t1.atk) } });
          }, { owner: unit });
        } },
      ],
      install(battle, unit) {
        burstDamageUp(battle, unit, num(tb.damage_scale));
        burstSpUp(battle, unit, 'nymph:module', num(tm.sp_recovery_per_sec));
        if (sid === 'skchr_nymph_1') { // S1: extra elemental damage on burst targets (the 凋亡 rider is T1's `ep`)
          const extra = num(bb['attack@extra_ep_damage_scale']);
          battle.on('damaged', (c) => {
            if (c.source !== unit || !unit.skill?.active || !c.dmg?.isAttack || c.type === 'element' || c.type === 'elemental') return;
            const e = c.target;
            if (e.side !== 'enemy' || !e.alive || !e.findBuff('apoptosisBurst') || !(extra > 0)) return;
            elementHit(battle, unit, e, unit.s.atk * extra, 'nymphLash', 'apoptosis');
          }, { owner: unit });
        }
        if (sid === 'skchr_nymph_3') { // S3: attacks on a burst target become elemental damage
          battle.on('hit', (c) => {
            if (c.source !== unit || !unit.skill?.active || !c.dmg.isAttack || !c.target || !c.target.findBuff('apoptosisBurst')) return;
            if (c.dmg.type !== 'arts' && c.dmg.type !== 'phys') return;
            c.dmg.type = 'elemental';
            c.dmg.element = 'apoptosis';
            c.dmg.canDodge = false;
            (c.dmg.tags ||= []).push('nymphBreak');
          }, { owner: unit, priority: -10 });
        }
      },
    };
  },
};
