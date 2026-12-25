// server/sim/content/kits/ops/ver-bdhkgt.js — 截云 (char_4078_bdhkgt), 第三期下半.
// 探前路 is attack and attack speed from its own blackboard. The record's DEFAULT rule is unchanged
// (she is not a 重装; PLAYING.md autos a manual when she is about to attack).
// 初出荒野: the ATK bonus is the first deployment of this life only. [ASSUMED] runtime_cost has no battle
// effect — this mode does not charge a deploy fee the talent can reduce (same reading as 历阵锐枪芬).
// Module 小石头: trait.bb.def_penetrate_fixed is flat DEF ignore while the key is present (陨星).
// 掷旧尘 stops her attacks and throws a wheel (skchr_bdhkgt_2, projectile_chr_bdhkgt_s2; §37.559): it leaves her 0.367 s after the cast for the
// middle of the tile three ahead, less near the map's edge (PRTS 备注 「飞轮始终以截云正前方第3格地块（因靠近地图边界而距离不足时相应缩进）
// 中心为目标被掷出，并停留在该格中心」), at 11 tiles a second, and stays there for projectile_delay_time s, the skill with it. All the
// way it slows, then hits every enemy within its 1.3 tiles, each once a second (「飞轮会每秒对敌人施加持续1秒的减速BUFF与伤害」). It ends when
// the skill ends or she leaves.

import { num, statBuff, talentBb, traitBb } from '../shared/tier1.js';
import { kitSkills, posDur } from '../shared/version.js';
import { waitTicks } from '../../../ai.js';
import { TICK } from '../../../constants.js';

const S1 = 'skchr_bdhkgt_1';
const S2 = 'skchr_bdhkgt_2';

/** The wheel: the ticks from the cast to its throw, its speed (tiles / s) and how far it goes (tiles). */
const WHEEL_AT = waitTicks(0.367), WHEEL_SPEED = 11, WHEEL_REACH = 3;

function wheelTile(battle, unit) {
  const fr = unit.fwd?.[0] ?? 0, fc = unit.fwd?.[1] ?? 1, { r0, r1, c0, c1 } = battle.rect;
  let n = WHEEL_REACH;
  const at = (k) => [unit.tileR + fr * k, unit.tileC + fc * k];
  while (n > 0 && !(at(n)[0] >= r0 && at(n)[0] <= r1 && at(n)[1] >= c0 && at(n)[1] <= c1)) n--; // loop-cap: WHEEL_REACH
  return at(n);
}

function bdhkgt(_bb, chess, def) {
  const tb = traitBb(chess);
  const t0 = talentBb(chess, 0);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      kind: 'duration', duration: posDur(rec),
      mods: { atkPct: num(sbb.atk), aspd: num(sbb.attack_speed) },
    };
    if (id === S2) return {
      kind: 'duration', duration: posDur(rec),
      attack: { noAttack: true },
      // wheel: { t (ticks since the cast), shot (the projectile, x / y where it is), hits (enemy id → the tick it was last hit in) }
      onStart({ unit }) { unit.mem.bdhkgtWheel = { t: 0, shot: null, hits: new Map() }; },
      onTick({ battle, unit, skill }) {
        const st = unit.mem.bdhkgtWheel;
        if (!st) return;
        const life = num(sbb.projectile_delay_time, rec?.duration), radius = num(sbb.projectile_range, 1.3);
        if (++st.t === WHEEL_AT) {
          const [y, x] = wheelTile(battle, unit), far = Math.abs(x - unit.x) + Math.abs(y - unit.y);
          battle.fx('zone', { x, y, radius, dur: far / WHEEL_SPEED + life, id: unit.id, skill: 'bdhkgt:wheel' });
          st.shot = battle.addProjectile({ from: unit, to: { x, y }, speed: WHEEL_SPEED, visual: 'none', source: unit,
            onHit: () => { if (unit.mem.bdhkgtWheel === st) skill.extend(st.t * TICK); } });
        }
        if (!st.shot) return;
        const every = waitTicks(Math.max(0.05, num(sbb.interval, 1))), slow = Math.abs(num(sbb.move_speed));
        for (const e of battle.foesInRadius(st.shot.x, st.shot.y, radius, true)) {
          if (!e.alive || battle.tickCount - (st.hits.get(e.id) ?? -Infinity) < every) continue;
          st.hits.set(e.id, battle.tickCount);
          if (slow > 0) battle.applyStatus(e, 'slow', { value: slow, duration: num(sbb.slow_down_duration, 1), source: unit });
          if (e.alive) battle.dealDamage({ source: unit, target: e, amount: unit.s.atk * num(sbb.atk_scale, 1), type: 'phys', isSkill: true, tags: ['skill'] });
        }
      },
      onEnd({ unit }) { unit.mem.bdhkgtWheel = null; },
    };
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      if (tb.def_penetrate_fixed != null) {
        statBuff(battle, unit, 'bdhkgt:pierce', { defIgnoreFlat: num(tb.def_penetrate_fixed) });
      }
      const atk = num(t0.atk);
      if (!(atk > 0)) return;
      battle.on('deploy', (c) => {
        if (c.unit !== unit || c.move || unit.mem.bdhkgtFirst) return;
        unit.mem.bdhkgtFirst = true;
        battle.addBuff(unit, { key: 'bdhkgt:first', mods: { atkPct: atk }, tags: ['talent'] });
      }, { owner: unit });
    },
  };
}

export default { char_4078_bdhkgt: bdhkgt };
