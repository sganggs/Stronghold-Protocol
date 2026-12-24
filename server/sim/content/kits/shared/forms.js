// server/sim/content/kits/shared/forms.js — the mode an operator's or a summon's model is in (docs/SIM.md "form", DESIGN §37.549).

/**
 * `u` is in mode `form` from now on (null: its own clips again): `u.form` goes into its UnitInfo and names the clip its attacks
 * swing with (ai.js allyClip, data `formAnims`); the client is told with a 'phase' fx that shows nothing of its own
 * (render/units.js FORMS, render/summonModes.js). A kit that knows the mode before the unit is deployed may set `u.form` itself.
 * @param {any} battle @param {any} u @param {string|null} form
 */
export function setForm(battle, u, form) {
  const f = form ?? null;
  if ((u.form ?? null) === f) return;
  u.form = f;
  battle.fx('phase', { x: u.x, y: u.y, id: u.id, kind: 'mode', form: f });
}
