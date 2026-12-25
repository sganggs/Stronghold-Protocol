// server/sim/content/kits/shared/channel.js — the strikes of a channelled skill (维持技能状态), timed as the official client times them
// (DESIGN §37.559).

import { clipTicks, reachTicks, waitTicks } from '../../../ai.js';
import { TICK } from '../../../constants.js';

/**
 * The client's ChannelingMeleeAttack (力之锯, 沸腾爆裂, 灼地, 荒时之锁): its first strike comes `delay` s after the cast (`_preDelay`), or on the
 * strike frame `hit` s into the clip it opens with; then one every `every` s (`_triggerDelta`) whatever the attack speed, as long as more
 * than `tail` s (`_postDelayChecker`) of the skill's `duration` are left when one is made.
 * @returns {() => boolean} asked once in each tick after the cast (a kit's `onTick`): whether it brings a strike
 */
export function channelStrikes({ delay = 0, hit = null, every = 1, tail = 0, duration }) {
  let t = 0, next = hit != null ? reachTicks(clipTicks(hit)) : waitTicks(delay);
  return () => {
    if (++t !== next) return false;
    if (duration - t * TICK > tail + 1e-6) next += waitTicks(every);
    return true;
  };
}
