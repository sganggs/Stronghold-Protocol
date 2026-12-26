// tools/assets/operator-clips.mjs — the clips of an operator's skills as the official client plays them (DESIGN §37.543).
//
// operator-clips.json is written by tools/local-extract/skill_clips.py from a local client (names only, one row per skill).
// tools/assets/spine.mjs applies it over the name rules of anim-roles.mjs, which stay for whatever has no row: enemies,
// tokens, outfits and plugin models. A skill role with a row carries its `kind`:
//   plain   no clip of its own, its attacks are the ordinary ones (`via: 'attack'`)
//   cast    `loop` plays once when the skill is cast (after `begin`; `end` as it ends); ordinary clips before and after
//           (plain, cast: `stay` when the client keeps the default mode, its attack pool and first-attack clips with it)
//   hold    `loop` is held for the whole skill (after `begin`, before `end`; `closing` plays before `end`: 歌蕾蒂娅 S3)
//   attack  `loop` is the clip of its attacks, `idle` the pose between them; `begin` / `end` open and close the skill,
//           `first` / `last` play before the first and after the last attack of a volley, `down` toward a target below,
//           `opening` { begin, loop, end, seconds } is a pose held first (泥岩 S3 sleeps for 10 s, then fights)
//   any     `down` a cast's or an attack's clip toward a target below; `facing` { begin, loop, down, idle, end, opening } the
//           clips in place of those on an operator deployed facing down (莱伊 S2: mode S2_Down); `carried` { attack, idle }
//           the clips of its ordinary attacks as long as the skill is carried (引星棘刺 S3, 望 S2, 傀影 S2); `born` in place of the deploy
//           clip (缄默德克萨斯 S2 / S3), `again` [clip | null] of a redeployment inside the skill (贝洛内 S3), `die` of the death clip
//           while it is on (耀骑士临光 S2)
import { readFileSync } from 'node:fs';

/** @typedef {'attack' | 'mode' | Record<string, any>} ClipRow */
/** @type {Readonly<Record<string, ReadonlyArray<ClipRow | null>>>} character id → a row per skill (0-based; null: no prefab found) */
export const OPERATOR_CLIPS = Object.freeze(JSON.parse(readFileSync(new URL('./operator-clips.json', import.meta.url), 'utf8')));

/**
 * How the client times the skills that play one clip once (DESIGN §37.548; the fields: tools/local-extract/skill_clips.py, --casts):
 * character id → a row per skill, null where it does not. The skill role carries it as `timing`: the data build turns it into the
 * record's `skillCasts` (server/plugins/officialUnitBuilder.js castClipsOf), the simulation casts by it.
 * @type {Readonly<Record<string, ReadonlyArray<{ clip: string, begin?: string, own?: 1, by?: 'clip', fit?: 'stretch', max?: number, aim?: 'each' | 'lost' | 'hit', delay?: number, empty?: 1, events?: 1, more?: [number, number] } | null>>>}
 */
export const OPERATOR_CASTS = Object.freeze(JSON.parse(readFileSync(new URL('./operator-casts.json', import.meta.url), 'utf8')));

/**
 * When the client starts the ordinary attack anew (重置普攻, DESIGN §37.556; skill_clips.py --restarts): character id → a number per
 * skill, the sum of 1 as it starts, 2 as it ends, 4 as its cast ends (null: no prefab found). The skill role carries it as `restart`,
 * the record as `skillRestarts`.
 * @type {Readonly<Record<string, ReadonlyArray<number | null>>>}
 */
export const OPERATOR_RESTARTS = Object.freeze(JSON.parse(readFileSync(new URL('./operator-restarts.json', import.meta.url), 'utf8')));

/**
 * One skill's role from its row, on a skeleton whose own name for a clip `find` gives (null: it has none); null when the
 * skeleton lacks the row's own clip (a Back model without it: the Front model turns round, render/units.js _skillFacesFront).
 * @param {ClipRow} row
 * @param {(name: string|undefined) => string|null} find
 */
function skillRole(row, find) {
  const pick = (k) => find(row[k]);
  const own = Object.fromEntries(['born', 'die'].filter(pick).map((k) => [k, pick(k)]));
  if (row.again?.some(find)) own.again = row.again.map(find);
  if (row.carried && Object.values(row.carried).every(find)) own.carried = Object.fromEntries(Object.entries(row.carried).map(([k, n]) => [k, find(n)]));
  if (typeof row === 'string' || row.plain) return { kind: 'plain', ...(row === 'mode' || row.mode ? {} : { stay: true }), ...own };
  const kind = row.hold ? 'hold' : row.cast ? 'cast' : 'attack';
  const loop = pick(kind);
  if (!loop) return null;
  const role = { begin: pick('begin'), loop, end: pick('end'), idle: pick('idle'), kind, ...own };
  for (const k of ['first', 'last', 'down', 'closing']) if (pick(k)) role[k] = pick(k);
  const pose = (o) => (o && find(o.hold) ? { begin: find(o.begin), loop: find(o.hold), end: find(o.end), seconds: o.seconds } : null);
  if (pose(row.opening)) role.opening = pose(row.opening);
  if (row.facing) {
    const f = { begin: find(row.facing.begin), loop: find(row.facing.hold), down: find(row.facing.down), idle: find(row.facing.idle), end: find(row.facing.end), opening: pose(row.facing.opening) };
    const own = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
    if (Object.keys(own).length) role.facing = own;
  }
  if (kind === 'cast' && !row.mode) role.stay = true;
  if (row.lead && role.begin) role.lead = true;   // the skill's own start: it runs from the end of this clip on (§37.550)
  if (row.stage && role.begin) role.stage = true;   // … a mode of its own before the skill's: only the attacks wait
  return role;
}

/**
 * `roles` (anim-roles.mjs resolveRoles) with the skills of one operator model as the client plays them.
 * @param {any} roles
 * @param {string|null} charId
 * @param {Record<string, number>} durations the skeleton's clips
 */
export function operatorSkillRoles(roles, charId, durations) {
  const rows = charId ? OPERATOR_CLIPS[charId] : null;
  if (!rows || !roles) return roles;
  // exactly, then without the case (老鲤's Back has Skill_2_start), then its upward twin (灰毫's Back: Skill_Loop_Up, mode S2(U))
  const lower = new Map(Object.keys(durations || {}).map((n) => [n.toLowerCase(), n]));
  const find = (name) => (typeof name !== 'string' ? null
    : Object.hasOwn(durations || {}, name) ? name : lower.get(name.toLowerCase()) ?? lower.get(`${name.toLowerCase()}_up`) ?? null);
  const casts = OPERATOR_CASTS[charId], restarts = OPERATOR_RESTARTS[charId];
  const plain = roles.attack ? { begin: null, loop: roles.attack.loop, end: null, via: 'attack', idle: null } : null;
  const of = (role) => {
    const r = timed(role), n = role ? restarts?.[role.index] : null;
    return r && n != null ? { ...r, restart: n } : r;
  };
  const timed = (role) => {
    const r = shown(role), t = role && casts?.[role.index];
    if (!r || !t || !find(t.clip)) return r;
    // a cast of its own on the ordinary attack's clip (流星 S2, 华法琳 S2) is one all the same: the clip plays as it is cast
    if ((t.own || t.delay) && r.kind === 'plain') return { ...r, begin: find(t.begin), loop: find(t.clip), end: null, idle: null, kind: 'cast', stay: true, via: undefined, timing: t };
    return { ...r, timing: t };
  };
  const shown = (role) => {
    const row = role ? rows[role.index] : null;
    if (!row) return role;
    const r = skillRole(row, find);
    if (r && r.kind !== 'plain') return { ...r, index: role.index };
    // no `kind` on a borrowed clip: the operator has a clip of its own for this skill, this skeleton lacks it
    return plain ? { ...plain, index: role.index, ...r } : role;
  };
  const out = { ...roles, skill: of(roles.skill) };
  if (roles.skills) out.skills = Object.fromEntries(Object.entries(roles.skills).map(([i, role]) => [i, of(role)]));
  return out;
}
