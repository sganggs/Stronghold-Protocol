// server/sim/content/kits/ops/ver-chnut.js — 褐果 (char_4041_chnut), 规程·序列Ⅰ.
// 行医 heals element as well as HP (the profession). 脚踏实地 multiplies that element recovery on allies standing on a low-ground
// tile (client template chnut_t_1: CheckHeightTypeOfCharacterRootTile LOWLAND on the target; PRTS 备注 「部署在高度类型为低地的地块
// 的单位」) — every element heal of hers, S1's too. An operator on 高台 gets the plain amount (§37.537).
// S1 is a cast of its own (client prefab skchr_chnut_1): the "Skill" clip at a fixed length, the heal on its OnAttack frame
// (`S1_CAST`), no attack and no SP meanwhile; it neither replaces a normal heal nor starts that heal's interval. Never cast
// without a patient (`_useTriggerInManualMode` 1, `_minTargetNum` 1: castIf). The patient is picked at the cast
// (`_selectTargetTiming` 0) by selector 38: the heaviest element damage first, then the lowest HP ratio (PRTS 备注 「优先治疗元素损伤
// 最严重的目标」) — her normal heals and S2's use 37, the HP ratio first (Battle.injuredAlliesInKeys).
// S2 "连续治疗同一目标" raises both from the second heal of that target onward (the client's S2 heal keeps a second projectile
// for a repeated target).

import { num, skillBbOf, talentBb, traitBb } from '../shared/tier1.js';
import { chargeKind, elemLoad, gridOf, kitSkills } from '../shared/version.js';

const S1 = 'skchr_chnut_1';
const S2 = 'skchr_chnut_2';

/** S1's clip: 28 frames, OnAttack on frame 14 (data/assets.json, char_4041_chnut "Skill"). */
const S1_CAST = Object.freeze({ time: 28 / 30, hit: 14 / 30 });

/** S1's patient: an ally of her range (herself included) missing HP or element, by selector 38 (header). Null: nobody. */
function pickPatient(battle, unit) {
  const list = battle.injuredAlliesInKeys(unit.rangeKeys, unit, true);
  list.sort((a, b) => elemLoad(b) - elemLoad(a) || a.hpRatio - b.hpRatio || a.deploySeq - b.deploySeq);
  return list[0] ?? null;
}

function chnut(_bb, chess, def) {
  const t0 = talentBb(chess, 0);
  const tb = traitBb(chess);
  const gscale = num(t0.ep_heal_scale, 1);
  const groundScale = (a) => (a.ground ? gscale : 1);
  const ratio = num(tb.ep_heal_ratio, 0.5);
  const s2bb = skillBbOf(chess, S2);
  const cont = num(s2bb['attack@heal_continuously_scale'], 1);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      id, kind: chargeKind(rec),
      cast: S1_CAST,
      castIf: ({ battle, unit }) => !!pickPatient(battle, unit),
      onStart({ battle, unit }) {
        const p = pickPatient(battle, unit);
        unit.mem.chnutS1 = p ? { unit: p, seq: p.deploySeq } : null;
      },
      onCast({ battle, unit }) {
        const { unit: patient, seq } = unit.mem.chnutS1 ?? {};
        // the patient fell or left (a 【移动】 is a new deployment) before the heal: it is lost, as an attack on a lost target
        if (!patient?.alive || !patient.deployed || patient.deploySeq !== seq) return;
        unit.mem.chnutDirect = true;
        try {
          battle.heal({ source: unit, target: patient, amount: unit.s.atk });
          // 「回复量提升至」 multiplies the trait's base ep_heal_ratio, then the low-ground talent.
          battle.healElement({ target: patient, amount: unit.s.atk * ratio * num(sbb.trait_scale, 1) * groundScale(patient) });
        } finally {
          unit.mem.chnutDirect = false;
        }
      },
    };
    if (id === S2) return {
      id, kind: 'duration', duration: rec?.duration > 0 ? rec.duration : undefined,
      mods: { aspd: num(sbb.attack_speed) },
      targeting: { rangeGrid: gridOf(rec) },
      onStart({ unit }) { unit.mem.chnutPrev = null; },
    };
    return { id, kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      battle.on('heal', (ctx) => {
        if (ctx.source !== unit || ctx.opts?.regen || unit.mem.chnutDirect || !ctx.target) return;
        const sk = unit.skill;
        const s2on = !!(sk && sk.active && sk.id === S2);
        const repeat = s2on && ctx.target.id === unit.mem.chnutPrev;
        if (repeat && cont !== 1) ctx.amount *= cont;
        const applied = unit.s.atk * ratio;
        const extra = applied * groundScale(ctx.target) * (repeat ? cont : 1) - applied;
        if (extra > 0) battle.healElement({ target: ctx.target, amount: extra });
        if (s2on) unit.mem.chnutPrev = ctx.target.id;
      }, { owner: unit });
    },
  };
}

export default { char_4041_chnut: chnut };
