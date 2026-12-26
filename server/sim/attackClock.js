// server/sim/attackClock.js — when an ordinary attack starts, strikes and is over, as the official client runs it (DESIGN §37.557).
// Pure functions over a unit's clock; ai.js drives them for operators, summons and enemies alike.
//
// The client's battle advances 0.0333333 s at a time (its Fixed Timestep), a hair less than our 1/30 — so what lies n whole ticks away is
// reached a tick later, and a time of n and a half ticks counts as n + 1. In each tick a unit's state machine looks first, then the
// interval timers of its abilities run, its swings (coroutines) last. One attack (read from the client's own code: docs/research/15):
//   - its timer is set to the attack time T — exact, not whole ticks — as the swing starts, and runs in every later tick whatever
//     happens to the unit: a stun, a cast, a swing that was cut do not stop it nor set it back;
//   - the clip takes D = its length × min(`max`, T / length): sped up when the attacks come quicker than it; slowed down only where
//     the client lets it (`max` 1.1 … 2 times, −1 without a limit; most attacks: 1, never);
//   - it strikes on the first tick that reaches the clip's strike frame (frame 16 of the clip: the 17th tick), at the latest as D is over — or, with a time of its own (`delay`),
//     that long after its start — and is over after D;
//   - as it is over, a timer with less than half a tick to go is ready, if the clip filled the whole interval (D = T), and the next
//     attack starts in that very tick: T to the nearest tick. Otherwise the state machine sees the timer ready a tick after it ran
//     out: T rounded up, plus one. (Measured in the game by players long before: 「动画时间 < 攻击间隔 → 攻击间隔 + 1 帧」.)
//   - a change of the attack time keeps the timer's progress, not its seconds; the attack under way strikes and is over when it would have.
//
// A unit's clock (units.js): `atkCd` the timer (s; 0 = ready), `atkEnd` the tick its attack is over (−1: none under way), `atkFull`
// whether the half tick counts for it, `atkHeld` whether its timer was hurried meanwhile (the attack is still played out), `altCd` the
// timer of the other of its two attacks (ai.js changeBlow: a blow of its own at the enemies it blocks), `atkOpen` an enemy's attack
// with nobody blocking it (foeDue), `atkFixed` a timer the attack speed does not change, `_cdTick` the last tick the timers ran in, `dueAt` the last one an attack was due in.

import { TICK } from './constants.js';

/** The client's tick in s (its Time Manager: 0.0333333 as a 32-bit float), and its tolerance as it compares times. */
const STEP = Math.fround(0.0333333), EPS = 1e-5;

/** Ticks the client waits for a time in s: the nearest, at least one. */
export const waitTicks = (s) => Math.max(1, Math.round(s / STEP));

/** The tick that reaches the `n`th of our ticks (a clip's frame): the next one, for a whole number too. */
export const reachTicks = (n) => Math.max(1, Math.ceil((n * TICK) / STEP - 1e-9));

/** A clip's time in ticks: the data has three decimals of what are whole ticks in most clips. */
export const clipTicks = (s) => { const n = Math.round(s / TICK); return Math.abs(s / TICK - n) < 0.02 ? n : s / TICK; };

/** How much longer than its own a clip `dur` s long takes in attacks `T` s apart; `max`: how far it may be slowed down (−1: no limit). */
export const clipScale = (dur, T, max = 1) => Math.max(0.1, max < 0 ? T / dur : Math.min(max, T / dur));

/**
 * One attack with the clip `c` ({ dur, hit?, max?, delay?, group?, fill?, lead?, then?, loop?, shot?, life? }: simdata.js normAttackAnim) at the
 * attack time `T` s → `wind` ticks to its strike (0: no clip known, it strikes as it starts), `end` ticks until it is over, `full`: it
 * lasts the whole interval, and the half tick counts (not for a `group` of abilities).
 *   - `fill`: an ability without a clip of its own always lasts the whole interval; `lead` s of a begin clip come before the first attack
 *     after a pause (`first`: 德克萨斯, 黑, 莱伊 …): both clips share that interval, so both play in the scale of their whole length, and the
 *     begin clip is waited for in whole ticks; `then` is the clip of the others where that is another one;
 *   - `loop`: its clip runs on by itself at its own speed (the ability has none to speed up), `phase` ticks into it now: it strikes on the
 *     next strike frame to come, or as the time is up;
 *   - a clip without a strike frame, of an attack the client's data covers: it waits for one in vain and strikes as the time is up.
 * An attack of several hits (`more` [s, …], the clip's later strike frames, or `gap` s) → `later`: the ticks from the strike to each of
 * the other hits, or from one hit to the next; absent: they all come with the strike.
 */
export function swingPlan(c, T, first = false, phase = 0) {
  if (!c || !(c.dur > 0)) return { wind: 0, end: waitTicks(T), full: true };
  const clip = !first && c.then ? c.then : c, lead = first && c.lead ? clipTicks(c.lead) : 0;
  const dur = (lead + clipTicks(clip.dur)) * TICK, scale = clipScale(dur, T, c.max);
  const D = c.fill ? T : dur * scale, all = waitTicks(D);
  let wind = c.shot != null || c.life != null ? all : 0, later;
  if (c.delay != null) wind = Math.min(all, waitTicks(c.fill ? c.delay : c.delay * scale));
  else if (clip.hit != null) {
    const hit = clipTicks(clip.hit), long = clipTicks(clip.dur), from = lead ? waitTicks(lead * TICK * scale) : 0;
    const at = c.loop ? (((hit - phase) % long) + long) % long : hit * scale;
    wind = Math.min(all, from + reachTicks(at));
    if (clip.more) later = clip.more.map((s) => Math.max(0, Math.min(all, from + reachTicks(c.loop ? at + clipTicks(s) - hit : clipTicks(s) * scale)) - wind));
  }
  if (c.gap > 0) later = waitTicks(c.gap * (c.fill ? 1 : scale));
  return { wind, end: Math.max(all, wind + 1), full: !c.group && Math.abs(D - T) < EPS, ...(later ? { later } : null) };
}

/** Ticks from the start of a swing to its strike (攻击前摇): `hit` s into a clip `dur` s long, the attacks `interval` s apart. */
export const strikeFrames = (hit, dur, interval, max = 1) => swingPlan({ dur, hit, max }, interval).wind;

/** One tick off a countdown (`dt` s; a unit's own timers run by the client's tick); what is left within the client's tolerance is nothing. */
export function attackCountdown(cd, dt = STEP) {
  const left = cd - dt;
  return left > EPS ? left : 0;
}

/** The unit's timers run for one tick. */
export function runClock(u, tick) {
  u._cdTick = tick;
  if (u.atkCd > 0) u.atkCd = attackCountdown(u.atkCd);
  if (u.altCd > 0) u.altCd = attackCountdown(u.altCd);
}

/** Asked before the timers run (runClock): may `u` start an attack in this tick? */
export function attackDue(u, tick) {
  if (u.atkHeld && tick < u.atkEnd) return false;
  if (u.atkCd <= 0) return true;
  if (tick !== u.atkEnd) return false;
  return nearlyOver(u, u.atkCd - STEP);
}

/**
 * … and may an enemy? Its blows at its blocker follow one another as an operator's attacks do (the client's COMBAT state); after an attack
 * with nobody blocking it (`atkOpen`: ATTACK) it is back in MOVE a tick later, and looks for a target from the tick after that on.
 */
export function foeDue(e, tick) {
  return e.atkOpen && e.atkEnd >= 0 ? e.atkCd <= 0 && tick >= e.atkEnd + 2 : attackDue(e, tick);
}

/** As its attack ends: is the timer, with `left` s to go, over (a filled interval: with less than half a tick)? */
export const nearlyOver = (u, left) => left <= EPS || (u.atkFull && left < STEP / 2 - EPS);

/** Is `u`'s interval over once this tick's countdown has run, whether it has yet or not? */
export const intervalOver = (u, tick) => u.atkCd - (u._cdTick === tick ? 0 : STEP) <= EPS;

/**
 * `u` starts an attack now: its timer from T s, over after `plan.end` ticks. When the countdown of this tick is still to come (a cast or
 * a kit's action before the unit's turn) that is not the attack's.
 */
export function startClock(u, tick, T, plan) {
  u.atkCd = Math.max(u.atkCd, T + (u._cdTick === tick ? 0 : STEP));
  u.atkEnd = tick + plan.end;
  u.atkFull = plan.full;
  u.atkHeld = false;
  u.atkFixed = false;
}

/** A fresh unit on the field, from `tick` on: no attack under way, the first one at once; the clip it stands in begins. */
export function resetClock(u, tick = 0) {
  leaveAttack(u);
  u.loopAt = tick;
  u.atkCd = 0;
  u.altCd = 0;
  u.fights = false;
}

/** The unit left its attack: nothing of it is played out any more, nor are the hits it had still to make (ai.js volley). The timer runs on. */
export function leaveAttack(u) {
  const v = u.volley;
  u.swing = u.volley = null;
  u.atkEnd = -1;
  u.atkHeld = false;
  if (v) v.over();
}

/** The unit's attack time changed from `from` to `to` s: the timers keep their progress. */
export function rescaleClock(u, from, to) {
  if (!(from > 0) || !(to > 0) || Math.abs(from - to) < 1e-9 || u.atkFixed) return;
  if (u.atkCd > 0) { u.atkCd *= to / from; if (to < from) u.atkHeld = true; }
  if (u.altCd > 0) u.altCd *= to / from;
  u.atkFull = false;
}
