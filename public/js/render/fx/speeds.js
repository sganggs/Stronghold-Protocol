// public/js/render/fx/speeds.js — sim projectile speeds (one module-level table) and the flight-time lookup.

import { PROJ } from '../style.js';
import { currentEngineLoad } from '../../battle/engine.js';

/**
 * Use the room's verified simulation bundle for the visual timing. Until it arrives (or with no room,
 * as in a preview), style.js PROJ speeds stand in.
 */
let simSpeeds = null;

/**
 * Use the sim's speeds (tiles per game second): `table` = PROJECTILE_SPEEDS by kind, `boomerangReturn` =
 * BOOMERANG_RETURN_SPEED (the sim's visual kind of a boomerang flying back); null = style.js PROJ only.
 */
export function setSimProjectileSpeeds(table, boomerangReturn = null) {
  if (!table || typeof table !== 'object') { simSpeeds = null; return; }
  simSpeeds = Object.assign({}, table);
  if (Number(boomerangReturn) > 0) simSpeeds.boomerangReturn = Number(boomerangReturn);
}

currentEngineLoad()?.then(({ values }) => {
  if (values?.PROJECTILE_SPEEDS) setSimProjectileSpeeds(values.PROJECTILE_SPEEDS, values.BOOMERANG_RETURN_SPEED);
}, () => {});

/**
 * Tiles per game second of a projectile kind ('boomerangReturn': a boomerang's way back): the sim's value, else
 * style.js PROJ (`speed`; the boomerang's `back`), else 15 for a boomerang (the sim's outbound speed) / 12.
 */
export function projSpeed(kind) {
  const v = simSpeeds ? Number(simSpeeds[kind]) : NaN;
  if (v > 0) return v;
  if (kind === 'boomerangReturn') return PROJ.boomerang?.back > 0 ? PROJ.boomerang.back : projSpeed('boomerang');
  const f = PROJ[kind]?.speed;
  return f > 0 ? f : kind === 'boomerang' ? 15 : 12;
}
