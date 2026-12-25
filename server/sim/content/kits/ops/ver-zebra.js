// server/sim/content/kits/ops/ver-zebra.js — 暴雨 (char_304_zebra), 第一期 (DESIGN §35.22.9, §37.540).
// Elite block 4 is already on the stats. Client: char_304_zebra (zebra_t_aura), skchr_zebra_1 / _2 and their templates.
// - T1 条纹迷彩: 「自身和周围8格内的高台干员获得 prob 的物理闪避」 — the template asks for the operator's own deploy type
//   (CheckBuildableType RANGED), not for the tile it stands on, a 推击手 / 钩索师 included (isRangedOp); PRTS 备注 「无视孤立（但只
//   能对实际可部署在远程位的干员生效）」. One dodge per operator (zebra_t_aura[evade] is UNIQUE): the auras of two 暴雨 do not
//   add up [ASSUMED: the higher one counts].
// - S1 应急迷彩 (AUTO): a cast of its own in the place of the attack she is about to make (a ReplacementSkill, as 塞雷娅 S1:
//   PRTS 备注 「仅在周围有符合血量条件的友方单位时可触发，触发时会替换当次攻击」), enemy or not — without a patient she just attacks.
//   Its patient, picked at the cast: an operator of the 3×3 around her, herself included, at or below half its HP and not
//   under the effect already, any 暴雨's (selector: professions, _maxHpRatio 0.5, _buffKeyExcluded zebra_s_1), never a 孤立
//   one; the lowest HP ratio. The clip "Skill" (30 frames, never faster) gives it on its frame 7: 生命回复速度 — no heal, so
//   禁疗 does not matter (PRTS) — and the 迷彩 that is off while it blocks (shared/camou.js, checked every 0.2 s). A patient
//   gone by then: the charge comes back (_recoverSpIfTargetDead).
// - S2 群体迷彩: 缴械, DEF and max HP up; the operators of the cross around her (herself included, 孤立 ones too: PRTS) hold the
//   same 迷彩 check while they stand there and the skill runs — an aura, not a gift at the start.

import { RING1, alliesInGridOf, num, talentBb, up } from '../shared/tier1.js';
import { chargeKind, gridOf, kitSkills } from '../shared/version.js';
import { camouUnlessBlocking } from '../shared/camou.js';
import { isOp, isRangedOp } from '../../support/operators.js';
import { restartAttackCycle } from '../../../ai.js';

const S1 = 'skchr_zebra_1';
const S2 = 'skchr_zebra_2';
const DODGE_KEY = 'zebra:dodge';
const S1_KEY = 'zebra:camou';
const s2Key = (unit) => `zebra:camou2:${unit.id}`;

/** S1's clip: 30 frames, OnAttack on frame 7 (data/assets.json, char_304_zebra "Skill"). */
const S1_CAST = Object.freeze({ time: 30 / 30, hit: 7 / 30 });
const HALF_HP = 0.5;
/** The 迷彩 check of both skills (triggerInterval). */
const CHECK_S = 0.2;

/** S1's patient on `grid` (header), or null. */
function pickPatient(battle, unit, grid) {
  const list = alliesInGridOf(battle, unit, grid).filter((a) => isOp(a) && a.hpRatio <= HALF_HP + 1e-9 && !a.findBuff(S1_KEY));
  list.sort((a, b) => a.hpRatio - b.hpRatio || a.deploySeq - b.deploySeq);
  return list[0] ?? null;
}

/** cosmetic fx (round 87): zebra_buff_01 on a holder `a` whose 迷彩 has just come, for the `left` s it can last at most. */
const showCamou = (battle, by, a, left) => battle.fx('zebraCamou', { x: a.x, y: a.y, id: by.id, target: a.id, skill: 'zebra:camou', duration: left });

function zebra(_bb, chess, def) {
  const t0 = talentBb(chess, 0);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    const grid = gridOf(rec);
    if (id === S1) {
      const dur = rec?.duration > 0 ? rec.duration : 4;
      return {
        kind: chargeKind(rec), cast: S1_CAST,
        trigger: { rule: 'DEFAULT', grid, allies: (battle, unit) => !!pickPatient(battle, unit, grid) },
        onStart({ battle, unit }) {
          restartAttackCycle(battle, unit, { dur: S1_CAST.time }, S1_CAST.time);   // in place of an attack, with a timer of its clip's length
          const p = pickPatient(battle, unit, grid);
          unit.mem.zebraS1 = p ? { unit: p, seq: p.deploySeq } : null;
        },
        onCast({ battle, unit, skill: sk }) {
          const { unit: p, seq } = unit.mem.zebraS1 ?? {};
          if (!p?.alive || !p.deployed || p.deploySeq !== seq) { sk.addCharge(1); return; }
          camouUnlessBlocking(battle, p, { key: S1_KEY, duration: dur, mods: { hpRegen: num(sbb.hp_recovery_per_sec) }, source: unit },
            { every: CHECK_S, onShow: ({ unit: a, left }) => showCamou(battle, unit, a, left) });
        },
      };
    }
    if (id === S2) return {
      kind: 'duration', duration: rec?.duration, flags: { disarm: true },
      mods: { hpPct: num(sbb.max_hp), defPct: num(sbb.def) },
      onTick({ battle, unit, skill: sk }) {
        const key = s2Key(unit);
        const now = new Set(battle.unitsInGrid(unit, grid, { side: 'ally' }).filter(isOp));
        for (const a of battle.allyUnits) if (!now.has(a)) battle.removeBuff(a, key);
        for (const a of now) {
          if (!a.findBuff(key)) camouUnlessBlocking(battle, a, { key, source: unit }, { every: CHECK_S, onShow: () => showCamou(battle, unit, a, sk.timeLeft) });
        }
      },
      onEnd({ battle, unit }) { for (const a of battle.allyUnits) battle.removeBuff(a, s2Key(unit)); },
    };
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      const p = num(t0.prob);
      if (!(p > 0)) return;
      battle.every(0.5, () => {
        if (!up(unit)) return;
        for (const a of battle.alliesInRadius(unit.x, unit.y, RING1)) {
          if (a !== unit && !isRangedOp(a)) continue;
          battle.applyStrongest(a, DODGE_KEY, { duration: 0.7, value: p, mods: (v) => ({ dodgePhys: v }), source: unit });
        }
      }, { owner: unit, immediate: true });
    },
  };
}

export default { char_304_zebra: zebra };
