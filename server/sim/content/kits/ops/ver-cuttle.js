// server/sim/content/kits/ops/ver-cuttle.js — 安哲拉 (char_218_cuttle), 第一期 (DESIGN §35.22.9).
// 优先攻击防御力最低 is the longrange profile. The distance scale is the elite trait blackboard (same shape as 伊芙利特).
// 天赋「编入队伍时…」 is a deck buff (disableOverride): every 【深海猎人】 operator on the field has it all battle, she and
// they standing or not, a teammate's too, and each 安哲拉 of a squad, on the board or in the 整备区, adds her own.

import { hypot } from '../../../detmath.js';
import { num, talentBb, traitBb, up } from '../shared/tier1.js';
import { isAbyssal, isOp } from '../shared/tier5.js';
import { kitSkills } from '../shared/version.js';

const S1 = 'skcom_atk_up[3]';
const S2 = 'skchr_cuttle_2';

function cuttle(_bb, chess, def) {
  const tb = traitBb(chess);
  const aspd = num(talentBb(chess, 0).attack_speed);
  const { skills, skill, sid } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return { kind: 'duration', duration: rec?.duration, mods: { atkPct: num(sbb.atk) } };
    if (id === S2) return {
      kind: 'duration', duration: rec?.duration,
      mods: { atkPct: num(sbb.atk) },
      attack: {
        onHit({ battle, unit, target }) {
          const slow = Math.abs(num(sbb['attack@move_speed']));
          const dur = num(sbb['attack@duration']);
          if (target?.alive && slow > 0 && dur > 0) battle.applyStatus(target, 'slow', { value: slow, duration: dur, source: unit });
        },
      },
    };
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    squad(battle, piece) {
      if (!aspd) return;
      const key = `cuttle:abyss:${piece}`;
      const give = (a) => {
        if (!isOp(a) || !isAbyssal(a) || a.findBuff(key)) return;
        battle.addBuff(a, { key, mods: { aspd }, persist: true, allowDead: true, tags: ['talent'] });
      };
      const all = () => battle.allyUnits.forEach(give);
      if (battle.started) all();
      else battle.on('battleStart', all);
      battle.onArrival(give);
    },
    install(battle, unit) {
      const ds = num(tb.damage_scale);
      if (ds > 0 && tb.max_dist != null) {
        const lo = num(tb.min_dist), hi = num(tb.max_dist, 4);
        battle.on('hit', (c) => {
          const e = c.target;
          if (c.source !== unit || !e || e.side !== 'enemy' || c.dmg?.type === 'element' || !up(unit)) return;
          const d = hypot(e.x - unit.x, e.y - unit.y);
          c.dmg.mul *= 1 + ds * (hi > lo ? Math.max(0, Math.min(1, (d - lo) / (hi - lo))) : 1);
        }, { owner: unit });
      }
      if (sid === S2) battle.on('beforeAttack', (ctx) => {
        if (ctx.attacker !== unit || !unit.skill?.active) return;
        // [ASSUMED] when every enemy is below half health she holds the shot; there is no fallback target.
        ctx.targets = (ctx.targets || []).filter((t) => t && t.hpRatio >= 0.5);
      }, { owner: unit });
    },
  };
}

export default { char_218_cuttle: cuttle };
