import { cleanNum } from '../../server/plugins/officialUnitBuilder.js';

// The runtime reads the first buff of excludeEffect for common exclusions. The additional
// HP exclusions are the ones used by this season's 补给线, regardless of the buff's other stats.
function exclusions(buff) {
  const value = buff?.blackboard.find((entry) => entry.key === 'enemy_exclude')?.valueStr ?? '';
  return value.split('|').filter(Boolean).sort().join('|');
}

/** Fold the supplied effect IDs in order. null carries the previous round's scale forward. */
export function measuredEnemyScale(act, schedule) {
  const scale = { atk: 1, hp: 1, speed: 1, kAtk: 0, kHp: 0 };
  let aspdAdd = 0, supplyHp = 1;
  const buffsById = act.effectBuffInfoDataDict;
  const commonId = 'aceffect_enemy_3';
  const common = exclusions(buffsById[commonId]?.[0]);
  const supply = exclusions(buffsById.aceffect_enemy_2?.[0]);
  const first = schedule.find((id) => typeof id === 'string' && id) ?? null;
  const excludeEffect = first && exclusions(buffsById[first]?.[0]) !== common ? commonId : first;
  const snap = () => ({
    ...scale, atk: cleanNum(scale.atk), hp: cleanNum(scale.hp), speed: cleanNum(scale.speed), aspdAdd, excludeEffect,
    ...(supplyHp !== 1 ? { supplyHp: cleanNum(supplyHp) } : {}),
  });
  return schedule.map((id) => {
    if (id == null) return snap();
    const buffs = act.effectBuffInfoDataDict[id];
    if (!Array.isArray(buffs) || !buffs.length) throw new Error(`Missing enemy round effect: ${id}`);
    for (const buff of buffs) {
      const bb = Object.fromEntries(buff.blackboard.map((x) => [x.key, x.valueStr ?? x.value]));
      if (buff.key === 'enemy_attribute_mul') {
        if (bb.atk != null) { scale.atk *= bb.atk; scale.kAtk++; }
        if (bb.max_hp != null) { scale.hp *= bb.max_hp; scale.kHp++; }
        if (bb.max_hp != null && supply !== common && exclusions(buff) === supply) supplyHp *= bb.max_hp;
      } else if (buff.key === 'enemy_attribute_add' && bb.attack_speed != null) {
        aspdAdd += bb.attack_speed;
      } else if (buff.key === 'env_gbuff_new' && bb.key === 'enemy_move_speed_mul') {
        scale.speed *= 1 + bb.move_speed;
      } else {
        throw new Error(`Unmodelled enemy round buff ${id} ${buff.key}`);
      }
    }
    return snap();
  });
}
