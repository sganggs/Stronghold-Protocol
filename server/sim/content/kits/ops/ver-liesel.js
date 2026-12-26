// server/sim/content/kits/ops/ver-liesel.js — 复奏 (char_4031_liesel), 规程·序列Ⅰ.
// Splash-caster radius stays with the profession. The talent multiplies an attack (main and splash) when
// enough enemies stand in that splash. S2 is an instant cast, so the same check is done per strike, as it lands.

/** [ASSUMED] 溅射范围扩大 has no radius in the chess blackboard. 夕 S1 uses 1.7 for the same words (PRTS 溅射半径扩大至1.7). */
const LIESEL_SPLASH = 1.7;
/** S2's strikes land this long after they leave, whatever the distance (projectile_chr_liesel_s2_1 … _3 `_lifeTime`); the last two leave a tick later. */
const LIESEL_FLIGHT = Object.freeze([1.2, 1.6 + TICK, 2 + TICK]);

import { TICK } from '../../../constants.js';
import { enemiesInGrid, num, talentBb, up } from '../shared/tier1.js';
import { chargeKind, kitSkills } from '../shared/version.js';

const S1 = 'skchr_liesel_1';
const S2 = 'skchr_liesel_2';

function liesel(_bb, chess) {
  const t0 = talentBb(chess, 0);
  const hasTalent = t0.damage_scale != null;
  const boost = num(t0.damage_scale, 1);
  const minN = num(t0.min_target_cnt, 3);
  const { skills, skill } = kitSkills(chess, null, (id, rec, sbb) => {
    if (id === S1) {
      return {
        kind: chargeKind(rec),
        attack: { atkScale: num(sbb.atk_scale, 1), splashRadius: LIESEL_SPLASH },
      };
    }
    if (id === S2) {
      const scale = num(sbb.atk_scale, 1);
      const n = Math.max(1, Math.floor(num(sbb.max_target_cnt, 1)));
      const dotScale = num(sbb['liesel_s_2[dot].atk_scale']);
      const dotDur = Math.round(num(sbb['liesel_s_2[dot].duration']));
      return {
        kind: 'instant',
        cast: 'client',   // the three strikes leave on the clip's strike frame, at whoever is there then (§37.548)
        aim: ({ battle, unit }) => enemiesInGrid(battle, unit, null, { n }),
        onCast({ battle, unit, targets }) {
          // one DoT an enemy (liesel_s_2[dot]: overrideType EXTEND, takeSnapshotWhenExtend): another strike prolongs it and takes her ATK
          // anew. [ASSUMED] it stops when she leaves. The first tick is one second after the first strike.
          const burn = (foe) => {
            if (!(dotDur > 0) || !(dotScale > 0) || !foe.alive) return;
            const dot = battle.addBuff(foe, {
              key: `liesel:dot:${unit.id}`, duration: dotDur, interval: 1, refresh: 'extend', source: unit,
              onTick({ battle: b, unit: f, buff }) {
                if (!up(unit)) { b.removeBuff(f, buff); return; }
                b.dealDamage(unit, f, { amount: buff.data.atk * dotScale, type: 'arts', isSkill: true, tags: ['skill', 'liesel:dot', 'dot'] });
              },
            });
            if (dot) dot.data.atk = unit.s.atk;
          };
          const seq = unit.deploySeq;
          targets.forEach((e, i) => {
            if (!e?.alive) return;
            battle.addProjectile({
              from: unit, target: e, life: LIESEL_FLIGHT[Math.min(i, LIESEL_FLIGHT.length - 1)], visual: 'none', source: unit, hitDead: true,
              onHit({ target, x, y }) {
                if (!up(unit) || unit.deploySeq !== seq) return;   // _stopWhenSourceInvalid
                const cluster = battle.foesInRadius(x, y, LIESEL_SPLASH, true);
                // [ASSUMED] the expanded radius applies to this instant cast, and one enemy can take several strikes' splashes.
                const amount = unit.s.atk * scale * (hasTalent && cluster.length >= minN ? boost : 1);
                for (const o of target ? [target, ...cluster.filter((c) => c !== target)] : cluster) {
                  if (!o.alive) continue;
                  battle.dealDamage(unit, o, { amount, type: 'arts', isSkill: true, isSplash: o !== target, tags: ['skill', 'liesel:cast'] });
                  burn(o);
                }
              },
            });
          });
        },
      };
    }
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      if (!hasTalent) return;
      battle.on('beforeAttack', (ctx) => {
        if (ctx.attacker !== unit) return;
        unit.mem.lieselBoost = false;
        const primary = ctx.targets && ctx.targets[0];
        if (!primary) return;
        const r = ctx.profile?.splashRadius || unit.profile?.splashRadius || 1.1;
        if (battle.foesInRadius(primary.x, primary.y, r, true).length >= minN) unit.mem.lieselBoost = true;
      }, { owner: unit });
      battle.on('hit', (ctx) => {
        if (ctx.source !== unit || !unit.mem.lieselBoost || !ctx.dmg?.isAttack) return;
        const tags = ctx.dmg.tags || [];
        if (tags.includes('dot') || tags.includes('liesel:dot') || tags.includes('liesel:cast')) return;
        ctx.dmg.mul *= boost;
      }, { owner: unit });
    },
  };
}

export default { char_4031_liesel: liesel };
