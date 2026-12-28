// tools/assets/attack-timing.mjs — how the official client times the ordinary attacks (DESIGN §37.557, §37.558).
//
// attack-timing.json is written by tools/local-extract/attack_timing.py from a local client (numbers and clip names only; the fields are
// described there): prefab id → mode → { attack?, blocked? }, and `speed` { clip: n } where the skin plays a clip at another speed. fetch-assets.mjs puts it on the models of data/assets.json as `anims.timing`; the
// data build turns it into the records' attack clips (server/plugins/officialUnitBuilder.js attackClipsOf) and the page plays by it.
import { readFileSync } from 'node:fs';

/** @typedef {{ max?: number, group?: 1, fill?: 1, first?: string, begin?: string, then?: string, loop?: 1, delay?: number, empty?: 1, late?: 1 | 2, shot?: number, life?: number, next?: 1 | string, gap?: number, same?: 1 }} AttackTiming */
/** @type {Readonly<Record<string, Record<string, { attack?: AttackTiming, blocked?: AttackTiming }> & { speed?: Record<string, number> }>>} */
export const ATTACK_TIMING = Object.freeze(JSON.parse(readFileSync(new URL('./attack-timing.json', import.meta.url), 'utf8')));

/**
 * Puts it on every model of a manifest body that has one: operators (both sides), enemies and summons, web and local-client models. Each
 * entry gets a model object of its own: one that draws another's model (`spineAliasOf`: the same object here) attacks in its own time.
 */
export function addAttackTiming(body, table = ATTACK_TIMING) {
  const own = (id, m) => {
    if (!m?.anims) return m;
    const anims = { ...m.anims };
    delete anims.timing;
    return { ...m, anims: table[id] ? { ...anims, timing: table[id] } : anims };
  };
  for (const [id, c] of Object.entries(body.chars ?? {})) for (const side of ['front', 'back']) if (c?.spine?.[side]) c.spine[side] = own(id, c.spine[side]);
  for (const group of [body.enemies, body.tokens]) for (const [id, e] of Object.entries(group ?? {})) for (const k of ['spine', 'spineLocal']) if (e?.[k]) e[k] = own(id, e[k]);
  return body;
}
