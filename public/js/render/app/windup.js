// The attack wind-up look-ahead of the battle view (render/app.js windUpAttacks): an 'atk' still queued in the snapshot
// buffer starts its Spine clip early enough for the strike frame to land when the event is rendered (the look-ahead is
// the interpolation delay, ~0.2 game s). An attack the sim winds up itself tells when it starts (['swing', id, target, kind, s,
// area]: DESIGN §37.557): its clip plays from there, at the client's speed, and the look-ahead leaves its 'atk' alone.
// Its own module so the queue walk is testable (test/render/enemy-strike-clip).

import { CHAIN_KINDS } from './tune.js';

/** How far the stamps of a swing and of its strike may be off (s): a field's events are drained every 3 ticks under one. */
const BATCH_S = 0.12;

/**
 * `views` (id → UnitView), `woundUp` (a WeakSet of the 'atk' tuples already wound up), `castStart(view, targetView, kind,
 * opts)` (render/vfx/wiring.js castStart: the official cast effects that start with the clip), `areaAtk` (a WeakSet of
 * the 'atk' tuples of area attacks, render/facing.js markAreaAttacks). The 'atk' target view is passed into `windUp` so
 * the model faces it when the clip starts (an enemy by UnitView.onAttack's rule, GitHub #869; an operator unless the
 * attack is an area one, DESIGN §37.329). Returns `run(interp, renderT)`, walking the events queued in
 * (renderT, renderT + 1.5], and `swing(e, renderT)`, a 'swing' event as it is due.
 */
export function createWindUpLookahead({ views, woundUp, castStart, areaAtk = new WeakSet() }) {
  let upcomingT = 0;
  // the look-ahead's skill state: a ['skill', id, on] queued before an 'atk' of that unit (an instant skill sends 1, its
  // attack and 0 in one tick) — the official cast effects of the wind-up are the skill's own then
  const upSkill = new Map();
  // … and its casts: a ['cast', id, slot] in the tick of an 'atk' of that enemy — an attack-class skill cast in the
  // attack's `before` hook; a `strike` slot winds that attack up on the slot's clip (UnitView.onCast, DESIGN §35.48).
  // A cast in the attack's turn (['cast', id, slot, dur, clip]: no 'atk' with it) winds up its own clip, so the clip's
  // strike frame lands with the cast (UnitView.windUpCast, DESIGN §35.57)
  const upCast = new Map();
  const rates = new Map();
  // a unit's swing under way or queued: the game time of its strike (the events of three ticks share one stamp: BATCH_S apart)
  const swinging = new Map(), upSwing = new Map();
  const isStrike = (at, t) => at != null && Math.abs(at - t) < BATCH_S;
  function onUpcoming(e, t) {
    if (e[0] === 'skill') { upSkill.set(e[1], !!e[2]); return; }
    if (e[0] === 'cast') {
      upCast.set(e[1], { slot: e[2] | 0, t });
      if (e.length > 4 && !woundUp.has(e)) {
        const v = views.get(e[1]);
        if (v && v.windUpCast && v.windUpCast(t - upcomingT, e[2] | 0, Number(e[4]) || 0)) woundUp.add(e);
      }
      return;
    }
    if (e[0] === 'swing') { upSwing.set(e[1], t + (Number(e[4]) || 0)); return; }
    if (e[0] !== 'atk' || e[5] || woundUp.has(e) || CHAIN_KINDS.has(e[3])) return;
    const v = views.get(e[1]);
    if (!v || !v.windUp) return;
    // a skill turns on between now and that attack: its swing starts with the skill (server/sim/ai.js checks the skill,
    // then swings), so no ordinary one before it (DESIGN §37.543)
    if (upSkill.get(e[1]) && !v.statuses?.has('skill')) return;
    const cast = upCast.get(e[1]);
    // (the strike slot of a cast made with this attack takes the clip of the swing over)
    if (!(cast && cast.t === t)) {
      if (isStrike(swinging.get(e[1]), t)) { woundUp.add(e); return; }
      if (isStrike(upSwing.get(e[1]), t)) return;
    }
    let interval;
    for (const rate of rates.get(e[1]) || []) {
      if (rate.t > t) break;
      interval = rate.value;
    }
    const target = views.get(e[2]);
    const skillOn = upSkill.has(e[1]) ? upSkill.get(e[1]) : undefined;
    // the blow of the cast whose clip plays: no swing of its own, but the effects that start with a cast start with it
    const carried = v.castCarries?.(t - upcomingT, target, areaAtk.has(e));
    if (carried) { woundUp.add(e); castStart(v, target, e[3], { ...carried, skillOn }); return; }
    if (v.windUp(t - upcomingT, e[3], cast && cast.t === t ? cast.slot : null, interval, target, areaAtk.has(e))) {
      woundUp.add(e);
      const a = v.actor;
      castStart(v, target, e[3], a ? { skip: a.windSkip || 0, left: a.windCastLeft || 0, skillOn } : { skillOn });
    }
  }
  return {
    swing(e, renderT) {
      const v = views.get(e[1]), target = views.get(e[2]), lead = Number(e[4]) || 0;
      if (!v || !v.windUp || !v.windUp(lead, e[3], null, undefined, target, !!e[5], true)) { swinging.delete(e[1]); return; }
      swinging.set(e[1], renderT + lead);
      castStart(v, target, e[3], { skip: 0, left: v.actor?.windCastLeft || 0 });
    },
    run(interp, renderT) {
      upcomingT = renderT;
      upSwing.clear();
      upSkill.clear();
      upCast.clear();
      rates.clear();
      // Rates are emitted after ally attacks, so inspect the entire tick before winding up its attack.
      interp.forEachUpcoming(renderT, renderT + 1.5, (e, t) => {
        if (e[0] !== 'rate') return;
        if (!rates.has(e[1])) rates.set(e[1], []);
        rates.get(e[1]).push({ t, value: e[2] });
      });
      interp.forEachUpcoming(renderT, renderT + 1.5, onUpcoming);
    },
  };
}
