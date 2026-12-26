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
 */
export function installHeldAura(battle, source, { key, covers, effect, rank = 0, targets = () => battle.allyUnits }) {
  const sync = (target) => {
    if (!covers(target)) { releaseEffect(battle, source, target, key); return; }
    holdEffect(battle, source, target, key, typeof effect === 'function' ? effect(target) : effect, typeof rank === 'function' ? rank(target) : rank);
  };
  const syncAll = () => { for (const target of targets()) sync(target); };
  for (const event of ['deploy', 'death', 'tick']) battle.on(event, syncAll, { owner: source });
  for (const event of ['skillStart', 'skillEnd']) battle.on(event, (c) => { if (c.unit === source) syncAll(); }, { owner: source });
  // Movement or another hook can change coverage within the same tick.
  battle.on('hit', (c) => { if (c.target) sync(c.target); }, { owner: source });
  syncAll();
}
