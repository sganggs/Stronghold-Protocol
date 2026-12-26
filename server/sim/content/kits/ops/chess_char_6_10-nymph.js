// server/sim/content/kits/ops/chess_char_6_10-nymph.js — 妮芙 (char_4146_nymph) kit, tier 6 (hidden).
// Conventions of the tier-6 kits: ../shared/tier6.js; kit contract and rules: ../README.md.

import { bodyInRange } from '../../../body.js';
import { num, tbb, live, elementDmg } from '../shared/tier6.js';
import { delayedSplash } from './chess_char_5_22-nymph.js';

// ------------------------------------------------------------------------------------------------------------------
// 妮芙 chess_char_6_10 (本源术师, hidden tier-6 entry) — S2 怵然震爆; 失魂; 窥心钥; module 心声

function nymph(bb, chess, def) {
  const t0 = tbb(def, 0), t1 = tbb(def, 1), tb = def?.traitBb || {};
  const sid = def?.skill?.id ?? null;
  // 规程 module 003 restates the DoT period; the base talent has no interval key (one second).
  const soulIv = Math.max(0.1, num(t0['nymph_t_1[ep_damage].interval'], 1));
  const soul = (battle, unit, t, scale) => {
    const burst = t.findBuff('apoptosisBurst');
    if (!burst || !(scale > 0)) return;
    const key = `nymph:soul:${unit.id}`;
    const cur = t.findBuff(key);
    if (cur) { cur.data.scale = Math.max(cur.data.scale, scale); cur.timeLeft = Math.max(cur.timeLeft, burst.timeLeft); return; }
    battle.addBuff(t, {
      key, duration: Math.max(0.1, burst.timeLeft), interval: soulIv, source: unit, data: { scale },
      // 元素伤害 = the 'elemental' damage type (no DEF/RES, × elementalTakenMul)
      onTick: ({ unit: e, buff }) => { if (e.findBuff('apoptosisBurst')) battle.dealDamage(unit, e, { amount: unit.s.atk * buff.data.scale, type: 'elemental', element: 'apoptosis', canDodge: false, tags: ['talent', 'elementDmg'] }); },
    });
  };
  const grid = def?.skill?.rangeGrid;
  const S1 = sid === 'skchr_nymph_1', S3 = sid === 'skchr_nymph_3';
  // S1 笞心击 / S3 心防溃决 are selectable wherever this record is sold (第二期上半, 规程). Until round 107 they were
  // authored for 规程 only, and there S1's riders never fired (they keyed on dmg.isSkill, which a timed skill without an
  // attack override never sets) — see T1 below. S2 by id too.
  const build = {
    skchr_nymph_1: () => ({ kind: 'duration', mods: { atkPct: num(bb.atk) } }),
    skchr_nymph_2: () => s2,
    skchr_nymph_3: () => ({
      kind: 'duration',
      mods: { atkPct: num(bb.atk), aspd: num(bb.attack_speed) },
      targeting: {
        ...(grid?.length ? { rangeGrid: grid } : {}),
        maxTargets: Math.max(1, num(bb['attack@max_target'], 2)),
      },
      attack: { atkScale: num(bb['attack@split_atk_scale'], 1) },
    }),
  };
  const s2 = {
    kind: 'charges',
    cast: 'client',   // a shot of its own beside her attacks (§37.548)
    attack: {
      atkScale: num(bb.atk_scale, 1),
      stopWithSource: true,   // projectile_chr_nymph_s2 `_stopWhenSourceInvalid`
      onHit({ battle, unit, target, x, y }) {   // fear and the main hit at the impact, the radius 10 frames later (§37.520)
        if (target && target.alive && num(bb.fear) > 0) battle.applyStatus(target, 'fear', { duration: num(bb.fear), source: unit });
        battle.fx('shockBlast', { x: target ? target.x : unit.x, y: target ? target.y : unit.y, id: unit.id });
        delayedSplash(battle, unit, target, x, y, num(bb.projectile_range, 1.5), unit.s.atk * num(bb.atk_scale, 1));
      },
    },
  };
  return {
    skills: sid && build[sid] ? { [sid]: build[sid]() } : {},
    skill: s2,
    talents: [
      { install(battle, unit) { // skill apoptosis (per damaged target) + 失魂
        battle.on('damaged', (ctx) => {
          const t = ctx.target;
          if (ctx.source !== unit || !t || t.side !== 'enemy' || ctx.type === 'element' || !ctx.dmg?.isAttack) return;
          const skillHit = !!ctx.dmg.isSkill;
          if (t.alive) soul(battle, unit, t, skillHit ? num(bb.element_atk_scale, num(t0.element_atk_scale)) : num(t0.element_atk_scale));
          if (skillHit && t.alive) elementDmg(battle, unit, t, 'apoptosis', ctx.amount * num(bb.ep_damage_ratio));
          // S1 (no attack override: its attacks are ordinary attacks while it runs): 攻击附带造成法术伤害N%的凋亡损伤, and on a
          // target already in an apoptosis burst 额外造成相当于攻击力N%的元素伤害 (elemental damage, not 损伤 — as the tier-5 kit)
          if (S1 && unit.skill?.active && t.alive) {
            elementDmg(battle, unit, t, 'apoptosis', ctx.amount * num(bb['attack@ep_damage_ratio']));
            const extra = num(bb['attack@extra_ep_damage_scale']);
            if (extra > 0 && t.alive && t.findBuff('apoptosisBurst')) {
              battle.dealDamage(unit, t, { amount: unit.s.atk * extra, type: 'elemental', element: 'apoptosis', canDodge: false, tags: ['skill', 'element', 'nymphLash'] });
            }
          }
        }, { owner: unit });
        // S3: an attack on a target in an apoptosis burst deals elemental damage.
        if (S3) battle.on('hit', (c) => {
          if (c.source !== unit || !unit.skill?.active || !c.dmg?.isAttack || !c.target?.findBuff('apoptosisBurst')) return;
          if (c.dmg.type !== 'arts' && c.dmg.type !== 'phys') return;
          c.dmg.type = 'elemental';
          c.dmg.element = 'apoptosis';
          c.dmg.canDodge = false;
        }, { owner: unit, priority: -10 });
      } },
      { install(battle, unit) { // 窥心钥 (elite module: field-wide, 心声: potential raises the ATK cap only)
        const atk = num(t1.atk), max = Math.max(1, Math.floor(num(t1.max_stack_cnt, 10)));
        const threshold = num(t1.stack_cnt_check, max); // nymph_e_002_t_2: FilterByBuffStackCount GE
        const fieldWide = t1.stack_cnt_check != null, as = num(t1.attack_speed);
        battle.on('deploy', ({ unit: u }) => { if (u === unit) unit.mem.nymphKey = 0; }, { owner: unit });
        battle.on('elementBurst', ({ target, element }) => {
          if (element !== 'apoptosis' || !live(unit) || !target || target.side !== 'enemy') return;
          if (!fieldWide && !bodyInRange(target, unit.rangeKeySet)) return;
          unit.mem.nymphKey = Math.min(max, (unit.mem.nymphKey || 0) + 1);
          const n = unit.mem.nymphKey;
          battle.addBuff(unit, { key: 'nymph:key', mods: { atkPct: atk * n, aspd: fieldWide && n >= threshold ? as : 0 } });
        }, { owner: unit });
      } },
      { install(battle, unit) { // elite module: ×1.1 vs targets in an element burst
        const ds = num(tb.damage_scale, 1);
        if (ds > 1) battle.on('hit', (ctx) => { if (ctx.source === unit && ctx.target.s.flags.burstLock) ctx.dmg.mul *= ds; }, { owner: unit });
      } },
    ],
  };
}

export default {
  chess_char_6_10_a: nymph,
};
