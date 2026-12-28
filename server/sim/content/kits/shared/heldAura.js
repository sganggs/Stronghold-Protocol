// Effects a source holds on units for exactly as long as a condition lasts (an aura, an aura of a running skill).
//
// Two copies of one operator: the client gives each buff an override key. Without `independentCharacterSource` the copies
// share the key, and one of their buffs works at a time: the highest `priority`, the first of equal ones; the next takes
// over when it ends. That is the rule here, under one buff `key`. A buff that is `independentCharacterSource` is each
// copy's own: the kits put the source's id in its key.

const sameMods = (a, b) => {
  const x = a ?? {}, y = b ?? {}, keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => x[k] === y[k]);
};

/** battle → key → the held auras of that key. */
const AURAS = new WeakMap();
function aurasOf(battle, key) {
  let byKey = AURAS.get(battle);
  if (!byKey) AURAS.set(battle, (byKey = new Map()));
  if (!byKey.has(key)) byKey.set(key, new Set());
  return byKey.get(key);
}

/** Hold `effect` (buff fields) of `source` on `target` under `key`, unless another source's of the same or a higher `rank` is there. */
export function holdEffect(battle, source, target, key, effect, rank = 0) {
  const held = target.findBuff(key);
  if (held && (held.source === source ? sameMods(held.mods, effect.mods) : held.data.rank >= rank)) return;
  battle.addBuff(target, { ...effect, key, source, data: { rank } });
}

/** End `source`'s own effect `key` on `target`. */
export function releaseEffect(battle, source, target, key) {
  const held = target.findBuff(key);
  if (held?.source === source) battle.removeBuff(target, held);
}

/**
 * Hold an effect on each of `targets()` while `covers(target)`: it comes with the coverage and goes in the tick the
 * coverage ends, the source's own exit included. `effect` and `rank` may be functions of the target.
 * `restarts(skill)`: starting and ending such a skill of the source puts its aura on anew, behind the other copies'.
 * `unique` (`overrideType` UNIQUE): offered to a target once per coverage and refused while another copy's is there; it
 * does not take over later.
 */
export function installHeldAura(battle, source, { key, covers, effect, rank = 0, targets = () => battle.allyUnits, restarts = null, unique = false }) {
  const offered = new Set();
  const sync = (target) => {
    if (!covers(target)) { offered.delete(target); releaseEffect(battle, source, target, key); return; }
    if (unique) {
      if (offered.has(target)) return;
      offered.add(target);
      if (target.findBuff(key)) return;
    }
    holdEffect(battle, source, target, key, typeof effect === 'function' ? effect(target) : effect, typeof rank === 'function' ? rank(target) : rank);
  };
  const syncAll = () => { for (const target of targets()) sync(target); };
  for (const event of ['deploy', 'death', 'tick']) battle.on(event, syncAll, { owner: source });
  const auras = aurasOf(battle, key);
  auras.add(syncAll);
  for (const event of ['skillStart', 'skillEnd']) battle.on(event, (c) => {
    if (c.unit !== source) return;
    if (restarts?.(c.skill) && auras.size > 1) {
      for (const target of targets()) releaseEffect(battle, source, target, key);
      for (const other of auras) if (other !== syncAll) other();
    }
    syncAll();
  }, { owner: source });
  // Movement or another hook can change coverage within the same tick.
  battle.on('hit', (c) => { if (c.target) sync(c.target); }, { owner: source });
  syncAll();
}
