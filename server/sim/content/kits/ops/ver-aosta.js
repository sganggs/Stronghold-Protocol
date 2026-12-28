// server/sim/content/kits/ops/ver-aosta.js — 奥斯塔 (char_346_aosta), 规程·序列Ⅰ.
// The reaperrange front-line scale stays the profession. The bleed says 不受特性影响, so it is a separate arts tick.

import { batMod, isMainHit, num, onHitBy, skillBbOf, talentBb } from '../shared/tier1.js';
import { descOf, kitSkills, posDur } from '../shared/version.js';

const S1 = 'skcom_quickattack[3]';
const S2 = 'skchr_aosta_2';
const BLEED = 'aosta:bleed';

function aosta(_bb, chess, def) {
  const t0 = talentBb(chess, 0);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      kind: 'duration', duration: posDur(rec),
      mods: { atkPct: num(sbb.atk), aspd: num(sbb.attack_speed) },
    };
    if (id === S2) return {
      kind: 'duration', duration: posDur(rec),
      mods: { atkPct: num(sbb.atk), batPct: batMod(sbb.base_attack_time, chess, descOf(rec)) },
      attack: {
        onHit({ battle, unit, target }) {
          const dur = num(sbb['attack@frozen_duration']);
          if (target?.alive && dur > 0) battle.applyStatus(target, 'bind', { duration: dur, source: unit });
        },
      },
    };
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      const scale = num(t0.atk_scale);
      const dur = num(t0.duration);
      if (!(scale > 0) || !(dur > 0)) return;
      // aosta_t_1 (EXTEND, one trigger a second, the first after a second): one bleed per enemy for every 奥斯塔. A further
      // hit renews the time, without moving the beat, and stores the multipliers of that hit with the ATK the bleed's own
      // 奥斯塔 has then; it goes on with him off the field, at the last ATK stored. A tick deals nothing while the target is
      // blocked; the hit applies and renews the bleed all the same. Not an attack, so it cannot re-apply itself, and the
      // front-line scale never multiplies it.
      onHitBy(battle, unit, ({ target, dmg }) => {
        if (!isMainHit(dmg) || !target?.alive) return;
        if (dmg.tags && dmg.tags.includes('aosta:bleed')) return;
        const mul = unit.skill?.active && unit.skill.id === S2 ? num(skillBbOf(chess, S2).talent_scale, 1) : 1;
        const held = target.findBuff(BLEED), by = held?.source ?? unit;
        const there = !held || (by.alive && by.deploySeq === held.data.seq);
        const bleed = battle.addBuff(target, {
          key: BLEED, duration: dur, interval: 1, refresh: 'extend', source: unit,
          tags: ['aosta:bleed', 'dot'],
          onTick({ battle: b, unit: tgt, buff }) {
            if (tgt.blockedBy) return;
            b.dealDamage({
              source: buff.source, target: tgt, amount: buff.data.atk * buff.data.scale, type: 'arts',
              attackType: 'BUFF', isSkill: true, tags: ['aosta:bleed', 'dot'],
            });
          },
        });
        if (bleed) bleed.data = { atk: there ? by.s.atk : held.data.atk, scale: scale * mul, seq: held ? held.data.seq : unit.deploySeq };
      });
    },
  };
}

export default { char_346_aosta: aosta };
