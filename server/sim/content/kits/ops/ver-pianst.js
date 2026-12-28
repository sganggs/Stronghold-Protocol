// server/sim/content/kits/ops/ver-pianst.js — 车尔尼 (char_4047_pianst), 规程·序列Ⅰ.
// 回声 reflects atk_scale × his current ATK when he takes arts. magic_resistance on S1 is a multiplier (0.65 → ×1.65),
// not +65 RES. S2's fxbound keys are VFX and are not simulated. `interval` s (18.6) into S2 he stops attacking and starts his
// closing blow (pianst_s_2_buff_2: a mode without attacks, then FinalAttack), which lands `_preDelay` later, before the skill's
// end at 20 s. Whether he can attack is asked once, as the blow starts (`_checkCanUseAblityFlag`): a stun after that stops nothing. A skill
// ended before the hit has none. Its targets are those in the 3×3 he stands in as it starts, wherever they are at the hit
// [ASSUMED: 周围 includes his own tile; the 8-neighbour ring would miss an enemy he is blocking].

import { enemiesInGrid, num, statBuff, talentBb, traitBb } from '../shared/tier1.js';
import { kitSkills, posDur } from '../shared/version.js';
import { reachTicks, waitTicks } from '../../../ai.js';
import { canTargetEnemy } from '../../../targeting.js';
import { TICK } from '../../../constants.js';

const S1 = 'skchr_pianst_1';
const S2 = 'skchr_pianst_2';
const STACK = 'pianst:stack';
const FINAL = 'pianst:final';
/** Ticks from the start of S2's closing blow to its hit (FinalAttack `_preDelay` 0.5 s, no strike frame awaited). */
const FINAL_WIND = waitTicks(0.5);
const ANY = Object.freeze({ canHitFly: true });
const GRID3 = Object.freeze([[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 0], [0, 1], [1, -1], [1, 0], [1, 1]]);

function artsAttack() {
  return { dmgType: 'arts' };
}

function pianst(_bb, chess, def) {
  const t0 = talentBb(chess, 0);
  const echo = num(t0.atk_scale);
  const traitScale = num(traitBb(chess).atk_scale);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      id, kind: 'duration', duration: posDur(rec),
      mods: { atkPct: num(sbb.atk), resMul: 1 + num(sbb.magic_resistance) },
      attack: artsAttack(),
    };
    if (id === S2) return {
      id, kind: 'duration', duration: posDur(rec),
      mods: { hpPct: num(sbb.max_hp), taunt: num(sbb.taunt_level) },
      attack: artsAttack(),
      onStart({ battle, unit }) { unit.mem.pianstFinal = { at: battle.tickCount + reachTicks(num(sbb.interval, 18.6) / TICK), targets: null }; },
      onTick({ battle, unit }) {
        const f = unit.mem.pianstFinal, t = battle.tickCount - f.at;
        if (t === 0) {
          if (unit.canAct && !unit.s.flags.disarm) f.targets = enemiesInGrid(battle, unit, GRID3);
          battle.addBuff(unit, { key: FINAL, flags: { disarm: true }, tags: ['skill'] });
        }
        if (t !== FINAL_WIND || !f.targets) return;
        const amount = unit.s.atk * num(sbb.atk_scale, 1);
        for (const e of f.targets) {
          if (!e.alive || !canTargetEnemy(unit, e, ANY)) continue;
          battle.dealDamage({ source: unit, target: e, amount, type: 'arts', isSkill: true, tags: ['skill'] });
        }
      },
      onEnd({ battle, unit }) { battle.removeBuff(unit, FINAL); battle.removeBuff(unit, STACK); },
    };
    return { id, kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      statBuff(battle, unit, 'pianst:echo', { resFlat: num(t0.magic_resistance) });
      const per = num(skillBbOfStack(chess));
      const cap = Math.max(1, Math.floor(num(skillBbOfCap(chess), 10)));
      battle.on('hit', (ctx) => {
        const d = ctx.dmg;
        if (!d) return;
        const tags = d.tags;
        if (tags && (tags.includes('pianst:echo') || tags.includes('pianst:trait'))) return;
        if (ctx.target === unit && d.type === 'arts' && ctx.source?.side === 'enemy' && ctx.source.alive && echo > 0) {
          battle.dealDamage({
            source: unit, target: ctx.source, amount: unit.s.atk * echo, type: 'arts', isSkill: true, tags: ['pianst:echo'],
          });
        }
        if (!(traitScale > 0)) return;
        const sk = unit.skill;
        if (!sk?.active) return;
        const mine = ctx.source === unit && d.isAttack;
        // `hit` carries the incoming amount on dmg (there is no ctx.amount; that field is the later `damaged` event).
        const taken = ctx.target === unit && ctx.source?.side === 'enemy' && d.type !== 'element' && d.amount > 0;
        if (!mine && !taken) return;
        const other = mine ? ctx.target : ctx.source;
        if (!other?.alive) return;
        battle.dealDamage({
          source: unit, target: other, amount: unit.s.atk * traitScale, type: 'arts', isSkill: true, tags: ['pianst:trait'],
        });
      }, { owner: unit });
      battle.on('damaged', (ctx) => {
        const sk = unit.skill;
        if (ctx.target !== unit || !sk?.active || sk.id !== S2) return;
        if (ctx.source?.side !== 'enemy' || ctx.type === 'element' || !(ctx.amount > 0)) return;
        if (!(per > 0)) return;
        battle.addBuff(unit, { key: STACK, refresh: 'stack', maxStacks: cap, mods: { atkPct: per } });
      }, { owner: unit });
    },
  };
}

function skillBbOfStack(chess) {
  const s = (chess?.skills ?? []).find((x) => x && x.skillId === S2);
  return s?.bb?.atk;
}

function skillBbOfCap(chess) {
  const s = (chess?.skills ?? []).find((x) => x && x.skillId === S2);
  return s?.bb?.max_stack_cnt;
}

export default { char_4047_pianst: pianst };
