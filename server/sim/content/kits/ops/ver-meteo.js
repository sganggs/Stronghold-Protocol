// server/sim/content/kits/ops/ver-meteo.js — 陨星 (char_219_meteo), 规程·序列Ⅰ.
// 爆破附着改装: one roll per attack, shared by its splash. atk is an ATK +% on THAT attack, added to her other ones (meteo_t_1), before DEF.
// S1 "爆炸范围扩大" has no radius key [ASSUMED: 2 tiles, the PRTS 散射 reading; the branch splash is 1.1].
// S2's duration key is the DEF debuff, not a timed skill. The talent is rolled once, as the cast starts. The cast lasts until the shell
// lands: when she can no longer act before that, the shell strikes its target alone, at once.

import { enemiesInGrid, num, onHitBy, statBuff, talentBb, traitBb, up } from '../shared/tier1.js';
import { aggregateMods } from '../../../buffs.js';
import { chargeKind, kitSkills } from '../shared/version.js';

const S1 = 'skchr_meteo_1';
const S2 = 'skchr_meteo_2';
/** S2's blast (projectile_meteo_s2 Range `m_Radius`), wider than her attacks' splash. */
const S2_SPLASH = 1.2;
const S1_SPLASH = 2;
/** S2's shell (projectile_meteo_s2 `_speed`, tiles/s): it bursts where it arrives. */
const S2_SPEED = 8;

/** Her ATK with `pct` more ATK % on her, as a multiple of what it is now. */
function withAtkPct(unit, pct) {
  const { add } = aggregateMods(unit.buffs);
  const atk = (p) => (unit.base.atk + (add.atkFlat ?? 0)) * Math.max(0, 1 + (add.atkPct ?? 0) + p) + (add.atkFinal ?? 0);
  const now = atk(0);
  return now > 0 ? atk(pct) / now : 1;
}

function meteo(_bb, chess, def) {
  const t0 = talentBb(chess, 0);
  const tb = traitBb(chess);
  const prob = num(t0.prob);
  const bonus = num(t0.atk);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      id, kind: chargeKind(rec),
      attack: { atkScale: num(sbb.atk_scale, 1), splashRadius: S1_SPLASH },
    };
    if (id === S2) return {
      id, kind: chargeKind(rec),
      cast: 'client',   // the shell leaves on the clip's strike frame, at the enemy picked as it starts (§37.548)
      aim: ({ battle, unit }) => enemiesInGrid(battle, unit, null, { n: 1 }),
      onStart({ battle, unit }) { unit.mem.meteoS2Proc = prob > 0 && battle.rng() < prob; },
      onCast({ battle, unit, targets: [primary] }) {
        if (!primary) return;
        const proc = unit.mem.meteoS2Proc, seq = unit.deploySeq;
        const strike = (victims) => {
          const amount = unit.s.atk * num(sbb.atk_scale, 1) * (proc ? withAtkPct(unit, bonus) : 1);
          for (const e of victims) {
            battle.dealDamage({ source: unit, target: e, amount, type: 'phys', isSkill: true, tags: ['skill'] });
          }
          const defCut = num(sbb.def);
          const dur = num(sbb.duration);
          if (defCut && dur > 0) {
            for (const e of victims) {
              // meteo_s_2: `independentCharacterSource`
              if (e.alive) battle.addBuff(e, { key: `meteo:def:${unit.id}`, duration: dur, mods: { defFlat: defCut }, source: unit });
            }
          }
        };
        const shell = battle.addProjectile({
          from: unit, target: primary, speed: S2_SPEED, visual: 'bomb', source: unit, hitDead: true,
          onHit({ x, y }) { strike(battle.foesInRadius(x, y, S2_SPLASH, true).slice()); },
        });
        shell.data = { cut() {
          if (up(unit) && unit.deploySeq === seq && unit.canAct) return false;
          if (shell.target) strike([shell.target]);
          return true;
        } };
      },
    };
    return { id, kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      battle.on('projectileStep', (ctx) => { if (ctx.projectile.source === unit && ctx.projectile.data?.cut?.()) ctx.cancel = true; });
      if (tb.def_penetrate_fixed != null) statBuff(battle, unit, 'meteo:pierce', { defIgnoreFlat: num(tb.def_penetrate_fixed) });
      if (!(prob > 0) || !(bonus > 0)) return;
      onHitBy(battle, unit, ({ dmg }) => {
        if (!dmg?.isAttack) return;
        const id = dmg.attackId ?? 0;
        if (unit.mem.meteoLastId !== id) {
          unit.mem.meteoLastId = id;
          unit.mem.meteoProc = battle.rng() < prob;
        }
        if (unit.mem.meteoProc) dmg.amount *= withAtkPct(unit, bonus);
      });
    },
  };
}

export default { char_219_meteo: meteo };
