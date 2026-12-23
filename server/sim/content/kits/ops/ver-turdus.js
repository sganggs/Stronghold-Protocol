// server/sim/content/kits/ops/ver-turdus.js — 乌啾 (char_4224_turdus), 规程·序列Ⅰ.
// The chain-healer trait (hop count and falloff, including an elite module's falloff) stays with the
// profession. This kit heals the primary itself, then continues the chain.
// Talent 久病良医 (projectile_chr_turdus: `_atkScaleUpValidator` / `_freeJumpValidator`, PRTS 备注): a heal of the chain that
// reaches a 乌啾 — she or another one (「可对治疗到的其他乌啾触发」) — is atk_scale_2 times as strong, and so is every later hop of
// that chain (「会影响到本轮跳跃治疗后续的每一次跳跃的治疗」: with ×1.35 and −15 % a hop, first of the chain 135 → 135 → 114.75 →
// 97.54 %, second 100 → 114.75 → 114.75 → 97.54 %); from there one more hop follows without the falloff.
// S2 (client prefab skchr_turdus_2, PRTS 备注): a cast of its own (Skill_2: 1.5 s, the heal on 0.6 s) — she pays the HP at
// its start and picks the heal's primary as it leaves her: the ally of the lowest HP ratio, then the one nearest to her
// (selector 78) — the HP she paid makes her one. Everybody that heal reaches gets for `bonus_duration` s
// - turdus_s2[continues_heal], a heal each second of the ATK she had when it began × heal_scale (「增益治疗Buff开始时记录乌啾此时的攻
//   击力数值」), one per 乌啾 on an ally (independentCharacterSource; a new one ends the old one). A buff of theirs, so it goes
//   on when she leaves the field;
// - turdus_s2[try_camouflage], the 迷彩 that is off while they block (shared/camou.js, checked every 0.1 s), one on an ally
//   whoever gave it.

import { chainHealNext } from '../../../ai.js';
import { powi } from '../../../detmath.js';
import { num, skillBbOf, talentBb } from '../shared/tier1.js';
import { kitSkills, posDur } from '../shared/version.js';
import { camouUnlessBlocking } from '../shared/camou.js';

const S1 = 'skchr_turdus_1';
const S2 = 'skchr_turdus_2';
/** S2's clip Skill_2 (45 frames, its attack event on 18): no attack, no other cast and no SP in it (SkillSpec `cast`). */
const S2_CAST = Object.freeze({ time: 45 / 30, hit: 18 / 30 });
const CAMOU_KEY = 'turdus:camou';
/** S2's 迷彩 check (triggerInterval). */
const CAMOU_CHECK_S = 0.1;

/** S2's primary: the injured ally of her range with the lowest HP ratio, then the nearest to her (selector 78), or null. */
function burstPrimary(battle, unit) {
  const d2 = (a) => (a.x - unit.x) * (a.x - unit.x) + (a.y - unit.y) * (a.y - unit.y);
  const list = battle.injuredAlliesInKeys(unit.rangeKeys, unit);
  list.sort((a, b) => a.hpRatio - b.hpRatio || d2(a) - d2(b) || a.deploySeq - b.deploySeq);
  return list[0] ?? null;
}

/** S2's two buffs on an ally its heal reached (header). */
function giveBurst(battle, unit, ally, dur, healPerSec) {
  if (!(dur > 0)) return;
  if (healPerSec > 0) battle.addBuff(ally, {
    key: `turdus:hot:${unit.id}`, duration: dur, refresh: 'replace', interval: 1, source: unit,
    onTick: ({ battle: b, unit: a }) => {
      b.heal(unit, a, healPerSec, { turdusHoT: true });
      // cosmetic fx (round 86): heal events name only the patient
      b.fx('turdusHot', { x: a.x, y: a.y, id: unit.id, target: a.id, skill: 'turdus:hot' });
    },
  });
  camouUnlessBlocking(battle, ally, { key: CAMOU_KEY, duration: dur, source: unit }, {
    every: CAMOU_CHECK_S,
    // cosmetic fx (round 86): status events are only ['status', id, 'camou', on] and that key is shared
    onShow: ({ battle: b, unit: a, left }) => b.fx('turdusCamou', { x: a.x, y: a.y, id: unit.id, target: a.id, skill: 'turdus:camou', duration: left }),
  });
}

/** Any 乌啾 carries the talent's two marks (turdus[free_jump], turdus[atk_scale_up]). */
const isTurdus = (u) => u?.def?.charId === 'char_4224_turdus';

function healBase(unit) {
  const p = unit.profile || {};
  return unit.s.atk * (p.atkScale ?? 1) * (p.healScale ?? 1) * unit.s.atkScaleMul;
}

function turdus(_bb, chess) {
  const t0 = talentBb(chess, 0);
  const tScale = num(t0['attack@chain.atk_scale_2'] ?? t0['chain.atk_scale_2'], 1);
  const s1extra = num(skillBbOf(chess, S1)['attack@chain.extra_value']);
  const { skills, skill } = kitSkills(chess, null, (id, rec, sbb) => {
    if (id === S1) {
      return {
        kind: 'duration',
        duration: posDur(rec),
        mods: { aspd: num(sbb.attack_speed) },
      };
    }
    if (id === S2) {
      const ratio = num(sbb['turdus_s2[self_damage].hp_ratio']);
      const dur = num(sbb.bonus_duration);
      const healScale = num(sbb['turdus_s2[continues_heal].heal_scale']);
      return {
        kind: 'instant',
        cast: S2_CAST,
        onStart: ({ battle, unit }) => battle.loseHp(unit, unit.hp * ratio),
        onCast({ battle, unit }) {
          const primary = burstPrimary(battle, unit);
          if (!primary) return;
          const reached = [];
          unit.mem.turdusReached = reached;
          try { battle.forceAttack(unit, [primary]); } finally { unit.mem.turdusReached = null; }
          const heal = unit.s.atk * healScale;
          for (const a of reached) if (a.alive && a.deployed) giveBurst(battle, unit, a, dur, heal);
        },
      };
    }
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      const h = unit.profile.heal || { count: 3, falloff: 0.25 };
      const saved = { count: num(h.count, 3), falloff: num(h.falloff, 0.25) };
      unit.profile.heal = { ...h, mode: 'single' };
      const hop = (from, to, amount, opts) => {
        battle._ev(['atk', from.id, to.id, 'chainHeal']);
        battle.heal(unit, to, amount, opts);
      };
      const continueChain = (primary) => {
        if (!primary) return;
        let count = saved.count;
        if (unit.skill?.active && unit.skill.id === S1) count += s1extra;
        let base = healBase(unit);   // × tScale from the first 乌啾 on
        const seen = new Set([primary.id]);
        const reached = [primary];
        let prev = primary;
        /** Hops taken with the falloff so far. */
        let k = 0;
        /** One hop from `prev` with `fall` falloffs; false = nobody to jump to. */
        const jump = (fall) => {
          const next = chainHealNext(battle, unit, prev, seen);
          if (!next) return false;
          if (isTurdus(next)) base *= tScale;
          hop(prev, next, base * powi(1 - saved.falloff, fall), { turdusHop: true });
          seen.add(next.id);
          reached.push(next);
          prev = next;
          return true;
        };
        /** The hop a healed 乌啾 adds, without a falloff — again when it reaches another one. */
        const freeJumps = () => { while (isTurdus(prev) && jump(k)); };   // loop-cap: every hop takes an ally not in `seen`
        if (isTurdus(primary)) base *= tScale;
        freeJumps();
        while (k < count - 1 && jump(k + 1)) { k++; freeJumps(); }   // loop-cap: the hops of the trait, S1's too
        if (unit.mem.turdusReached) unit.mem.turdusReached.push(...reached);
      };
      battle.on('beforeAttack', (ctx) => {
        if (ctx.attacker !== unit) return;
        unit.mem.turdusChain = !!(ctx.targets && ctx.targets.length);
      }, { owner: unit, priority: -50 });
      battle.on('attack', (ctx) => {
        if (ctx.attacker !== unit || !unit.mem.turdusChain) return;
        try { continueChain(ctx.targets && ctx.targets[0]); } finally { unit.mem.turdusChain = false; }
      }, { owner: unit });
      battle.on('heal', (ctx) => {
        // the chain's first heal (doHeal's own): the hops carry the factor already
        if (!unit.mem.turdusChain || ctx.source !== unit || !isTurdus(ctx.target)) return;
        const o = ctx.opts || {};
        if (o.turdusHop || o.regen || o.turdusHoT) return;
        ctx.amount *= tScale;
      }, { owner: unit });
    },
  };
}

export default { char_4224_turdus: turdus };
