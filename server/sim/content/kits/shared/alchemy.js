// server/sim/content/kits/shared/alchemy.js — the 炼金单元 the operators throw (锡人, 旅骨, 引星棘刺), counted battle-wide.
// One is on the field from the throw until its time on the ground is up, whoever threw it and whether or not its thrower is still there.

const LANDED = new WeakMap();   // battle → how many lie on the ground

/** Throw one from `unit` to `to` ({ x, y }) at `speed` tiles/s; `onLand` runs where and when it lands. */
export function throwAlchemyUnit(battle, unit, to, speed, onLand) {
  battle.addProjectile({ from: unit, to, speed, visual: 'bomb', source: unit, data: { alchemyUnit: true }, onHit: onLand });
}

/** One lies on the ground for `duration` s from now. */
export function alchemyUnitLanded(battle, duration) {
  LANDED.set(battle, alchemyUnitsOnGround(battle) + 1);
  battle.after(duration, () => LANDED.set(battle, alchemyUnitsOnGround(battle) - 1));
}

/** How many lie on the ground now. */
export const alchemyUnitsOnGround = (battle) => LANDED.get(battle) ?? 0;

/** Is any 炼金单元 on the field, in flight or on the ground (the modules' 「场上有炼金单元时」)? */
export const alchemyUnitOut = (battle) => alchemyUnitsOnGround(battle) > 0 || battle.projectiles.list.some((p) => p.data?.alchemyUnit);
