// render/spine.js — Spine battle chibi wrapper + animation state machine (research 07 §5.4–5.5, ASSETS.md Roles).
//
// SpineActor owns one PIXI.spine.Spine built from cached skeleton data (assets.spine LRU; the instance never
// owns the atlas, so destroying it never frees shared textures). Animation roles come from the manifest
// (`anims`: idle, deploy, attack{begin,loop,end}, attackDown, skill{begin,loop,end,idle}, die, move, stun).
//
// Driving (units.js calls these; the sim is authoritative, the actor only visualises):
//   setBase('idle'|'move'|'stun')        the resting state from the snapshot anim code
//   attack(interval, once)                one attack happened now (b.ev 'atk'): consumes its wind-up or starts at
//                                         OnAttack, once, then base — at the client's speed (_clipScale, DESIGN §37.557): its
//                                         own, faster when the attacks come quicker than the clip, slower only as far as the
//                                         mode's `anims.timing` `max` lets it (−1: to fill the interval);
//                                         `once` (a one-off cast, style.js PROJ[kind].once — 暴鸰's bomb drop): the
//                                         clip plays once at its own speed; `clipPerAttack` (enemies, GitHub #58): then
//                                         Move while the sim walks it (it stands for that clip, server/sim/ai.js attackStand)
//   setVariety(rules, seed)               the operator's official swing choices (render/attackVariety.js, DESIGN §37.495):
//                                         the clip a swing plays may be one of a pool (random / in turn) or the blow
//                                         while it blocks (blockedNow); chosen once per swing — when its wind-up starts,
//                                         else when the attack arrives — and carried over a Front ⇄ Back swap
//                                         (adoptVariety); no rules = the role's one clip, as before
//   setSkill(on)                          skill begin once, then the loop for the whole skill when the clip is a
//                                         begin/loop/end set with no idle of its own (DESIGN §34.4: 白面鸮 S2 holds
//                                         Skill_Loop through every heal). An attack during that skill plays the skill's
//                                         own attack clip when the skeleton has one (焰影苇草 Skill_3_Attack), or that
//                                         loop when it has OnAttack (送葬人 S2: scaled to the interval, strikePose on
//                                         that frame), then the loop again. A loop with no OnAttack is not restarted.
//                                         A stun returns to the held loop; Begin waits until the stun ends if the skill
//                                         turned on during it. A skill with an
//                                         idle clip of its own (skill.idle, not its loop) stands in that idle between
//                                         attacks and plays its loop only on attacks (community report #23: 折桠's S2
//                                         jump). End on stop. A skill clip with NEITHER a Begin nor an own Idle
//                                         (德克萨斯 剑雨 and the other 58 instant skills: anims.skill {begin:null,
//                                         loop:'Skill', end:null}) plays that clip once for its own length: an instant
//                                         skill's flag is off again within the same 0.5 s window (sim skills.js), so
//                                         without this the actor fell through to its idle and played no skill clip at
//                                         all (player report).
//   deploy()                              'Start' once, then base
//   die()                                 die clip once (callers fade out afterwards); a skeleton without one holds its
//                                         idle clip's first frame (GitHub issue #25: the attack loop went on)
//   stunned (setBase('stun'))             stun clip, or the current track frozen at timeScale 0
//   setForm(roles, change, end)           another clip set of the skeleton (an enemy's mode, a 傀儡师's 替身), after a change clip
//                                         (no attack cuts the change clip short); `end` = { clip, in, roles? }: a
//                                         closing clip timed to end `in` s from now (a 重生's last clip ends with the
//                                         重生), landing in `roles`
//   update(dt)                            advances the skeleton (autoUpdate is off: one clock for everything); a
//                                         model frozen before it was ever posed (built while stunned without a stun
//                                         clip, or dead without a death or idle clip) shows its clip's first frame,
//                                         never its setup pose (GitHub #542: the impostor box covers the clips only)
//   poseHeld()                            true while the pose cannot change (render/units.js then neither re-poses nor
//                                         redraws the model, only advances `clock`)
//   clipBounds(names)                     skeleton-space bounds of those clips (sampled once per skeleton data, see
//                                         "clip bounds" below; render/units.js sizes the impostor box from them)
// Each attack plays its clip once, then the end clip (if any) and base — except a skill that holds its loop
// (begin/loop/end and no idle of its own: the loop stays up, and a dedicated attack clip returns to that loop) and a
// skill with its own idle clip (those attacks go straight back to that idle). The skill's end clip closes the skill,
// not each attack while it runs.

const clampN = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Longest wind-up compression (× the rhythm speed) when the look-ahead is shorter than the natural wind-up. */
export const MAX_WIND_SPEEDUP = 2.5;

/** Floor for the one-shot window of a skill clip with no Begin / own Idle (a very short clip still gets frames). */
const SKILL_CLIP_MIN = 0.2;

/** How long after its clip's last strike frame an attack still is the cast's own blow (s): the sim strikes on the frame after it. */
const CAST_BLOW_SLACK = 0.1;

/**
 * Attack clip timing (pure). `loopDur` / `hit` are clip seconds (strike frame at `hit`), `time` (how long the clip takes) and
 * `lead` game seconds. The clip plays at `ts = loopDur / time`; started `lead` before the attack it
 * reaches the strike frame on time: from `start = hit − lead·ts` at `ts` when little of the wind-up is lost,
 * otherwise from (nearly) the beginning at up to MAX_WIND_SPEEDUP × ts (`tsWind`). `now`: the swing starts here, so the clip does,
 * and `tsWind` brings its strike frame to the strike.
 * @returns {{ ts: number, tsWind: number, start: number }}
 */
export function windUpPlan(loopDur, hit, time, lead, now = false) {
  const ts = clampN(loopDur / Math.max(0.08, time), 0.1, 4);
  const L = Math.max(0, lead);
  if (now) return { ts, tsWind: hit > 0 && L > 0 ? clampN(hit / L, 0.1, 10) : ts, start: 0 };
  let start = Math.max(0, hit - L * ts), tsWind = ts;
  if (start > hit * 0.15 && L > 0) {
    tsWind = Math.min(ts * MAX_WIND_SPEEDUP, hit / L);
    start = Math.max(0, hit - L * tsWind);
  }
  return { ts, tsWind, start };
}

/** A clipping attachment (pixi-spine AttachmentType.Clipping = 6). */
const isClip = (a) => !!a && (a.type === 6 || a.constructor?.name === 'ClippingAttachment' || ('endSlot' in a && 'vertices' in a && !('uvs' in a)));

/** Whether any skin of the skeleton data has a clipping attachment. */
export function hasClipping(data) {
  try {
    for (const skin of data?.skins || []) {
      const list = typeof skin.getAttachments === 'function' ? skin.getAttachments() : [];
      for (const e of list) if (isClip(e && e.attachment)) return true;
    }
  } catch { /* unknown runtime shape: assume none */ }
  return false;
}

/**
 * Is (x, y) inside the polygon of `n` points `pts` (flat [x0, y0, x1, y1, …])? Ray casting (PR #384 by @Convey123).
 */
/**
 * PIXI texture of a named attachment of a slot in a pixi-spine skeleton (null without one). The region pixi-spine
 * prepared (`RegionAttachment.region.texture`, already rotated / trimmed to the atlas frame) is preferred; an atlas
 * region without one is cut out of its page's base texture.
 * @param {any} spineData pixi-spine skeleton data (`spine.spineData`)
 * @param {string} slotName slot name, e.g. 'C_Eff_Moire_B'
 * @param {string} attachmentName attachment name, e.g. 'C_Eff_Moire_B'
 * @param {any} [PIXI] the PIXI namespace (defaults to globalThis.PIXI)
 * @returns {any} a PIXI Texture, or null
 */
export function attachmentTexture(spineData, slotName, attachmentName, PIXI = globalThis.PIXI) {
  try {
    const i = spineData?.slots?.findIndex((s) => s.name === slotName) ?? -1;
    const skin = spineData?.skins?.[0];
    const att = i >= 0 && typeof skin?.getAttachment === 'function' ? skin.getAttachment(i, attachmentName) : null;
    const region = att?.region;
    if (!region || !PIXI?.Texture) return null;
    if (region.texture) return region.texture;              // pixi-spine's own cut (rotated regions included)
    const page = region.page;
    const base = page?.baseTexture;
    if (!base || region.rotate || !PIXI.Rectangle) return null;
    const w = base.width || page.width || 0, h = base.height || page.height || 0;
    if (!w || !h) return null;
    return new PIXI.Texture(base, new PIXI.Rectangle(Math.round(region.u * w), Math.round(region.v * h), region.width, region.height));
  } catch { return null; }
}

export function pointInPolygon(x, y, pts, n) {
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2], yi = pts[i * 2 + 1], xj = pts[j * 2], yj = pts[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The eyelid fallback's cut (SpineActor._eyeMaskFallback, GitHub #647): a covered slot is hidden when less than
 * CLIP_HIDE_SHARE of its drawn area lies inside the clip polygon, kept when at least CLIP_KEEP_SHARE does, and in
 * between its centre decides (the 0.2.2 rule, GitHub #177). [ASSUMED] both shares.
 */
const CLIP_HIDE_SHARE = 0.25, CLIP_KEEP_SHARE = 0.5;

/**
 * World geometry of what a slot draws, into `buf.v` (grown to fit): a vertex attachment's world vertices (a mesh), else
 * a region's quad — its attachment rectangle (width × height × scale, rotated, at x / y) through the bone, corners in
 * order. Returns the number of floats written, 0 when nothing is measurable. pixi-spine keeps a bone's world transform
 * in `bone.matrix` (a PIXI Matrix, whose b / c are spine's c / b); spine-ts's a…d / worldX / worldY are read only when
 * there is no matrix — 0.2.2 read those alone, undefined on pixi-spine's bones, so no region was ever measured.
 */
function drawnVerts(slot, att, buf) {
  const n = att.worldVerticesLength | 0;
  if (n >= 2 && typeof att.computeWorldVertices === 'function') {
    if (buf.v.length < n) buf.v = new Float32Array(n);
    att.computeWorldVertices(slot, 0, n, buf.v, 0, 2);
    return n;
  }
  const b = slot.bone;
  if (att.region === undefined || !b || !Number.isFinite(att.x) || !Number.isFinite(att.y) || !(att.width > 0) || !(att.height > 0)) return 0;
  const m = b.matrix;
  const a = m ? m.a : b.a, bb = m ? m.c : b.b, c = m ? m.b : b.c, d = m ? m.d : b.d, tx = m ? m.tx : b.worldX, ty = m ? m.ty : b.worldY;
  const hw = (att.width * (Number.isFinite(att.scaleX) ? att.scaleX : 1)) / 2, hh = (att.height * (Number.isFinite(att.scaleY) ? att.scaleY : 1)) / 2;
  const rad = ((att.rotation || 0) * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
  const v = buf.v;
  for (let q = 0; q < 4; q++) {
    const px = q === 0 || q === 3 ? -hw : hw, py = q < 2 ? -hh : hh;
    const lx = px * cs - py * sn + att.x, ly = px * sn + py * cs + att.y;
    v[q * 2] = a * lx + bb * ly + tx; v[q * 2 + 1] = c * lx + d * ly + ty;
  }
  return 8;
}

/** Twice the signed area of the polygon of `n` points `p` (flat). */
function area2(p, n) {
  let s = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) s += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  return s;
}

/**
 * Area of the polygon `poly` (`pn` points) inside the convex polygon `win` (`wn` points): Sutherland–Hodgman with the
 * clip polygon as the subject, so a concave one is measured exactly (the bridge edges a concave subject leaves along the
 * window's border add no area). `buf.a` / `buf.b` are scratch buffers, grown to fit (each pass at most doubles the points).
 */
function clippedArea(poly, pn, win, wn, buf) {
  const w2 = area2(win, wn);
  if (!(Math.abs(w2) > 1e-9)) return 0;
  const sg = w2 > 0 ? 1 : -1, cap = pn * 2 * 2 ** wn;
  if (buf.a.length < cap) { buf.a = new Float64Array(cap); buf.b = new Float64Array(cap); }
  let src = buf.a, dst = buf.b, m = pn;
  for (let i = 0; i < pn * 2; i++) src[i] = poly[i];
  for (let e = 0; e < wn && m >= 3; e++) {
    const ax = win[e * 2], ay = win[e * 2 + 1], k = (e + 1) % wn, ex = win[k * 2] - ax, ey = win[k * 2 + 1] - ay;
    let o = 0;
    for (let i = 0; i < m; i++) {
      const j = i + 1 < m ? i + 1 : 0;
      const px = src[i * 2], py = src[i * 2 + 1], qx = src[j * 2], qy = src[j * 2 + 1];
      const dp = sg * (ex * (py - ay) - ey * (px - ax)), dq = sg * (ex * (qy - ay) - ey * (qx - ax));
      if (dp >= 0) { dst[o++] = px; dst[o++] = py; }
      if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); dst[o++] = px + (qx - px) * t; dst[o++] = py + (qy - py) * t; }
    }
    m = o >> 1;
    const s = src; src = dst; dst = s;
  }
  return m >= 3 ? Math.abs(area2(src, m)) / 2 : 0;
}

/**
 * Does the eyelid fallback hide covered slot `slot` (drawing `att`) under the clip polygon `poly` of `pn` (≥ 3) points?
 * By the share of its drawn area inside the polygon — what the stencil would keep: each mesh triangle (a region: its
 * quad) clips the polygon — and in the middle band (CLIP_HIDE_SHARE … CLIP_KEEP_SHARE), or when no area is measurable
 * (a path, a collapsed mesh), by its centre (mesh: the mean of its vertices; region: its quad's centre).
 */
function clipHides(slot, att, buf, poly, pn) {
  const n = drawnVerts(slot, att, buf);
  if (!n) return false;
  const v = buf.v, tri = att.triangles;
  let total = 0, inside = 0;
  if ((att.worldVerticesLength | 0) < 2) { total = Math.abs(area2(v, 4)) / 2; inside = clippedArea(poly, pn, v, 4, buf); }
  else if (tri && tri.length >= 3) {
    const w = buf.w;
    for (let k = 0; k + 2 < tri.length; k += 3) {
      const i0 = tri[k] * 2, i1 = tri[k + 1] * 2, i2 = tri[k + 2] * 2;
      if (i0 + 1 >= n || i1 + 1 >= n || i2 + 1 >= n) continue;
      w[0] = v[i0]; w[1] = v[i0 + 1]; w[2] = v[i1]; w[3] = v[i1 + 1]; w[4] = v[i2]; w[5] = v[i2 + 1];
      const a = Math.abs(area2(w, 3)) / 2;
      if (!(a > 0)) continue;
      total += a;
      inside += clippedArea(poly, pn, w, 3, buf);
    }
  }
  const share = total > 1e-6 ? inside / total : NaN;
  if (share < CLIP_HIDE_SHARE) return true;
  if (share >= CLIP_KEEP_SHARE) return false;
  let cx = 0, cy = 0;
  for (let k = 0; k < n; k += 2) { cx += v[k]; cy += v[k + 1]; }
  cx /= n >> 1; cy /= n >> 1;
  return Number.isFinite(cx) && Number.isFinite(cy) && !pointInPolygon(cx, cy, poly, pn);
}

// ---- clip bounds (GitHub #542) ------------------------------------------------------------------------------------
// What a skeleton can draw, in skeleton space (pixi-spine's y-down world; rects are [x0, y0, x1, y1]): each clip, sampled
// once per skeleton data and shared by every actor built from it (the setup pose is never shown: SpineActor.update poses
// even a model frozen before its first update at its clip's first frame). render/units.js sizes a unit's
// impostor slot from the clips the unit plays — a slot sized from the first pose drawn (plus a margin) cut 野鬃's idle
// flag and 浊心斯卡蒂's head in her S3 flight, and 598 of the roster's 681 skeletons play a clip that leaves a slot sized
// that way from their idle's first frame. A clip is posed on a scratch skeleton of the same runtime (never an actor's
// own) CLIP_SAMPLE_HZ times a second, at most CLIP_SAMPLE_MAX + 1 times (a longer clip is sampled more sparsely); every
// slot that is drawn (alpha > 0) counts — a region with its whole attachment rectangle (the atlas trim only makes the
// drawn sprite smaller), a mesh with its world vertices. (Skeleton.getBounds() cannot be used: pixi-spine never computes
// the RegionAttachment offsets it reads, its sprites do not need them.) Requests are queued; `stepClipBounds(ms)`, called
// by render/app.js once per frame, samples within that time budget: the clips a unit plays take ≈ 9 ms per skeleton on
// the current roster (53 ms at most), so a model is measured a few frames after it loads, long before a crowd needs its
// impostor. [ASSUMED] the rate, the cap and the budget (a pose between two samples is covered by the box's padding,
// units.js IMP_BOX, and anything past it is cut by the atlas slot's scissor, never left behind). A record is queued only
// while an actor uses its skeleton data: when the last one is destroyed (a model swap, a battlefield torn down) its pending
// clips and its scratch skeleton are dropped — nothing holds a skeleton the Spine store let go, and nothing stale is
// measured ahead of the next scene's models —, and a later actor queues what was never measured again. A clip whose
// sampling throws is recorded as not measurable (false): units.js draws it directly while it plays, never as empty.
export const CLIP_SAMPLE_HZ = 60;
export const CLIP_SAMPLE_MAX = 48;
export const CLIP_BOUNDS_BUDGET_MS = 2.5;
const ATT_REGION = 0, ATT_MESH = 2;      // pixi-spine AttachmentType
const boundsOf = new WeakMap();          // skeleton data → { data, Skeleton, skel, rects: Map<clip, rect|null|false>, todo, job, users, failed }
const boundsQueue = [];                  // records with clips still to sample, oldest request first
const downHoldOf = new WeakMap();        // skeleton data → Map(death clip → downHoldTime)

/** Drawn alpha of `skel`'s pose: Σ slot alpha × attachment alpha over its region and mesh slots (poseRect's test). */
function poseAlpha(skel) {
  let a = 0;
  for (const slot of skel.drawOrder) {
    if (!slot.bone || slot.bone.active === false) continue;
    const att = typeof slot.getAttachment === 'function' ? slot.getAttachment() : slot.attachment;
    if (att && (att.type === ATT_REGION || att.type === ATT_MESH)) a += (slot.color ? slot.color.a : 1) * (att.color ? att.color.a : 1);
  }
  return a;
}

/**
 * The time of death clip `name` a knocked-down operator lies in (SpineActor.holdDown, render/units.js): the clip's end,
 * unless that frame draws less than 90 % of the clip's first frame — then the last frame (30 Hz, from the end) that still
 * does. 2 of the 275 death clips fade the whole model out: 暴躁铁皮's robot breaks apart and is gone at 0.93 s of 0.967 s
 * (held at 0.80 s), 魔王 dissolves after 0.13 s (held there). Measured once per skeleton data on a scratch skeleton of the
 * runtime (`Skeleton`, as the clip bounds); the end when it cannot be posed. [ASSUMED] the 90 %.
 */
export function downHoldTime(data, name, Skeleton) {
  const anim = data && name && typeof data.findAnimation === 'function' ? data.findAnimation(name) : null;
  const d = anim && Number.isFinite(anim.duration) ? anim.duration : 0;
  if (!(d > 0)) return d;
  let held = downHoldOf.get(data);
  if (!held) downHoldOf.set(data, (held = new Map()));
  if (held.has(name)) return held.get(name);
  let t = d;
  try {
    const skel = new Skeleton(data);
    const alphaAt = (x) => { skel.setToSetupPose(); anim.apply(skel, x, x, false, null, 1, 0, 0); return poseAlpha(skel); };
    const full = alphaAt(0);
    if (full > 0 && alphaAt(d) < 0.9 * full) { t = 0; for (let x = d; x > 0; x -= 1 / 30) if (alphaAt(x) >= 0.9 * full) { t = x; break; } }
  } catch { t = d; }
  held.set(name, t);
  return t;
}
const nowMs = () => (globalThis.performance ? globalThis.performance.now() : Date.now());
const emptyRect = () => [Infinity, Infinity, -Infinity, -Infinity];
const rectOk = (r) => !!r && Number.isFinite(r[0]) && Number.isFinite(r[1]) && Number.isFinite(r[2]) && Number.isFinite(r[3]) && r[0] <= r[2] && r[1] <= r[3];

/** Grow `r` by everything `skel` draws in its current pose (see "clip bounds"); `buf.v` is a scratch vertex buffer. */
function poseRect(skel, r, buf) {
  const grow = (x, y) => { if (x < r[0]) r[0] = x; if (x > r[2]) r[2] = x; if (y < r[1]) r[1] = y; if (y > r[3]) r[3] = y; };
  for (const slot of skel.drawOrder) {
    const bone = slot.bone;
    if (!bone || bone.active === false) continue;
    const att = typeof slot.getAttachment === 'function' ? slot.getAttachment() : slot.attachment;
    if (!att || (slot.color ? slot.color.a : 1) * (att.color ? att.color.a : 1) <= 0.004) continue;
    if (att.type === ATT_MESH && typeof att.computeWorldVertices === 'function') {
      const n = att.worldVerticesLength | 0;
      if (n < 2) continue;
      if (buf.v.length < n) buf.v = new Float32Array(n);
      const v = buf.v;
      att.computeWorldVertices(slot, 0, n, v, 0, 2);
      for (let k = 0; k < n; k += 2) grow(v[k], v[k + 1]);
    } else if (att.type === ATT_REGION && bone.matrix) {
      // the attachment rectangle (width × height × scale, rotated, at x / y) through the bone (a PIXI matrix)
      const m = bone.matrix;
      const hw = (att.width * att.scaleX) / 2, hh = (att.height * att.scaleY) / 2;
      const rad = (att.rotation * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
      for (let q = 0; q < 4; q++) {
        const px = q === 0 || q === 3 ? -hw : hw, py = q < 2 ? -hh : hh;
        const lx = px * c - py * s + att.x, ly = px * s + py * c + att.y;
        grow(m.a * lx + m.c * ly + m.tx, m.b * lx + m.d * ly + m.ty);
      }
    }
  }
  return r;
}

/** The scratch skeleton of a bounds record (made on demand, dropped once its queued clips are sampled). */
function scratchSkeleton(rec) {
  if (rec.skel) return rec.skel;
  const Skeleton = rec.Skeleton;
  if (typeof Skeleton !== 'function' || Skeleton === Object) throw new Error('no Spine runtime');
  const skel = new Skeleton(rec.data);
  if (!Array.isArray(skel.drawOrder) || typeof skel.setToSetupPose !== 'function' || typeof skel.updateWorldTransform !== 'function') throw new Error('no Spine runtime');
  rec.skel = skel;
  return skel;
}

/** The bounds record of skeleton data `data`; `failed` when this runtime cannot be posed here (tried at once). */
function boundsRecord(data, Skeleton) {
  let rec = boundsOf.get(data);
  if (rec) return rec;
  rec = { data, Skeleton, skel: null, rects: new Map(), todo: [], job: null, users: 0, failed: false, buf: { v: new Float32Array(256) } };
  try {
    const skel = scratchSkeleton(rec);
    skel.setToSetupPose();
    skel.updateWorldTransform();
  } catch {
    rec.failed = true;
    rec.skel = null;
  }
  boundsOf.set(data, rec);
  return rec;
}

/**
 * Start sampling clip `name`: { name, anim, d, n, i, r } (posed at t = d·i/n for i = 0…n; `r` grows), or null when the
 * skeleton has no such clip.
 */
function startClip(rec, name) {
  const anim = typeof rec.data.findAnimation === 'function' ? rec.data.findAnimation(name) : null;
  if (!anim || typeof anim.apply !== 'function') return null;
  const d = Number.isFinite(anim.duration) && anim.duration > 0 ? anim.duration : 0;
  const n = d > 0 ? Math.min(CLIP_SAMPLE_MAX, Math.max(1, Math.ceil(d * CLIP_SAMPLE_HZ))) : 0;
  scratchSkeleton(rec).setToSetupPose();
  return { name, anim, d, n, i: 0, r: emptyRect() };
}

/**
 * Queue clips `names` of skeleton data `data` (pixi-spine runtime class `Skeleton`) for sampling — those neither sampled
 * nor queued yet — and return its record (`rects`, `failed`).
 */
export function requestClipBounds(data, Skeleton, names) {
  const rec = boundsRecord(data, Skeleton);
  if (rec.failed) return rec;
  let added = false;
  for (const n of names) {
    if (typeof n === 'string' && !rec.rects.has(n) && !rec.todo.includes(n) && !(rec.job && rec.job.name === n)) { rec.todo.push(n); added = true; }
  }
  if (added && !boundsQueue.includes(rec)) boundsQueue.push(rec);
  else if (!boundsQueue.includes(rec)) rec.skel = null;   // nothing to sample: no scratch skeleton kept
  return rec;
}

/**
 * One actor more (+1, SpineActor.clipBounds) or less (−1, SpineActor.destroy) measures record `rec`; with none left, the
 * record leaves the queue with its pending clips (todo and the clip in progress) and its scratch skeleton — a later actor
 * queues what was never measured again (a todo left behind would read as queued and never be measured).
 */
function useBounds(rec, delta) {
  rec.users = Math.max(0, rec.users + delta);
  if (rec.users > 0) return;
  const i = boundsQueue.indexOf(rec);
  if (i >= 0) boundsQueue.splice(i, 1);
  rec.todo.length = 0;
  rec.job = null;
  rec.skel = null;
}

/**
 * Sample queued clips for up to `budgetMs` (render/app.js calls it once per frame): pose after pose, a clip resumed on the
 * next call when the budget runs out inside it; at least one pose per call.
 * @returns {number} clips finished
 */
export function stepClipBounds(budgetMs = CLIP_BOUNDS_BUDGET_MS) {
  if (!boundsQueue.length) return 0;
  const end = nowMs() + budgetMs;
  let finished = 0, posed = 0;
  while (boundsQueue.length) {
    const rec = boundsQueue[0];
    if (!rec.job) {
      const name = rec.todo.shift();
      if (name === undefined) { boundsQueue.shift(); rec.skel = null; continue; }
      let broken = false;
      try { rec.job = startClip(rec, name); } catch { rec.job = null; broken = true; }
      // no such clip: it never plays (null); a clip that could not be set up: not measurable (false)
      if (!rec.job) { rec.rects.set(name, broken ? false : null); finished++; continue; }
    }
    const j = rec.job;
    try {
      const skel = scratchSkeleton(rec);
      while (j.i <= j.n) {
        const t = j.n ? (j.d * j.i) / j.n : 0;
        j.anim.apply(skel, t, t, false, null, 1, 0, 0);   // MixBlend.setup, MixDirection.mixIn: the clip's own pose at t
        skel.updateWorldTransform();
        poseRect(skel, j.r, rec.buf);
        j.i++;
        posed++;
        if (nowMs() >= end) break;
      }
    } catch { j.i = j.n + 1; j.broken = true; }
    if (j.i > j.n) {
      // a pose that threw: the clip is not measurable (false) — drawn directly while it plays, not taken as empty
      rec.rects.set(j.name, j.broken ? false : rectOk(j.r) ? j.r : null);
      rec.job = null;
      finished++;
    }
    if (posed && nowMs() >= end) break;
  }
  return finished;
}

/** Clips still waiting to be sampled, the one in progress included (dev / tests). */
export function pendingClipBounds() { return boundsQueue.reduce((s, r) => s + r.todo.length + (r.job ? 1 : 0), 0); }

// Spine 3.8 colour timeline (pixi-spine `_ColorTimeline`): property id high byte 5, frames [time, r, g, b, a].
const COLOR_TIMELINE = 5;
const COLOR_ENTRIES = 5;

/**
 * True when `anim` paints every slot with one colour key, white at alpha 0. False when it does not: a real fade has
 * two keys, a partly hidden pose does not cover every slot.
 * @param {any} anim
 * @param {number} slotCount
 */
function flatWhiteHide(anim, slotCount) {
  const timelines = anim && anim.timelines;
  if (!timelines || typeof timelines.length !== 'number') return false;
  let n = 0;
  const seen = new Set();
  for (const tl of timelines) {
    const id = tl && typeof tl.getPropertyId === 'function' ? tl.getPropertyId() : -1;
    if ((id >> 24) !== COLOR_TIMELINE) continue;
    n += 1;
    const slot = tl.slotIndex | 0;
    if (slot < 0 || slot >= slotCount || seen.has(slot)) return false;
    seen.add(slot);
    const frames = tl.frames;
    if (!frames || frames.length !== COLOR_ENTRIES) return false;
    if (Math.abs(frames[1] - 1) > 1e-3 || Math.abs(frames[2] - 1) > 1e-3 || Math.abs(frames[3] - 1) > 1e-3) return false;
    if (!(frames[4] <= 0.004)) return false;
  }
  return n === slotCount && seen.size === slotCount;
}

/**
 * Put setup alpha back on a clip that hides the whole skeleton with one white key at alpha 0.
 *
 * 卡尔顿 (`token_10073_morphs_ghost`) is the one skeleton in the extracted roster whose Idle, Attack, Start and Die
 * do this on all 31 slots, while the setup pose and the zero-length Default clip stay opaque and the bone curves
 * still differ between Idle and Attack. The client's `Torappu/Spine/Skeleton-AlphaSplit (Z-Distorted)` writes
 * `alpha = tex.a * vertex.a` and `rgb = tex.rgb * tex.a * vertex.rgb` (fragment of the `_USEALPHATEX_OFF` +
 * `_USEBLEED_ON` variant). The Front renderer has `pmaVertexColors` on, so a vertex alpha of 0 also zeros the rgb
 * the mesh uploads: the body draws no pixels. [ASSUMED] the battle `SpineAnimator` puts the setup alpha back after
 * that first-frame key (`_ResetSetAlphaInFirstFrame`); the decompiled body of that method is not in the client
 * assets. A one-slot model is left alone: 战术锚点's Idle hides its only attachment and the manifest plays Default.
 * A slot that is already transparent in the setup pose is left alone, so a form that fades out (a colour curve, or
 * one slot born at alpha 0) is not opened.
 *
 * Mutates the shared skeleton data once. Returns whether any clip changed. Safe on a test double with no slots.
 * @param {any} data pixi-spine skeleton data
 */
export function restoreFlatHiddenAlpha(data) {
  const slots = data && data.slots;
  const anims = data && data.animations;
  if (!Array.isArray(slots) || slots.length < 2 || !Array.isArray(anims)) return false;
  for (const slot of slots) {
    const a = slot && slot.color ? slot.color.a : 1;
    if (!(a > 0.9)) return false;
  }
  const hidden = [];
  let visible = false;
  for (const anim of anims) {
    if (flatWhiteHide(anim, slots.length)) hidden.push(anim);
    else visible = true;
  }
  // A skeleton whose every clip is hidden has no pose that shows it was meant to be seen.
  if (!visible || hidden.length === 0) return false;
  for (const anim of hidden) {
    for (const tl of anim.timelines) {
      const id = tl && typeof tl.getPropertyId === 'function' ? tl.getPropertyId() : -1;
      if ((id >> 24) === COLOR_TIMELINE) tl.frames[4] = 1;
    }
  }
  return true;
}

export class SpineActor {
  /**
   * @param {any} spineData PIXI.spine skeleton data
   * @param {object} entry manifest Spine entry (anims, animations, hits, bounds, pma)
   */
  constructor(spineData, entry) {
    const P = globalThis.PIXI;
    // before the runtime copies slot colours into the mesh (see restoreFlatHiddenAlpha)
    try { restoreFlatHiddenAlpha(spineData); } catch { /* a test double is not a skeleton */ }
    this.entry = entry;
    this.roles = entry.anims || {};
    this.durations = entry.animations || {};
    this.spine = new P.spine.Spine(spineData);
    this.spine.autoUpdate = false;
    this.names = new Set((spineData.animations || []).map((a) => a.name));
    /**
     * Clipping attachments render as stencil masks (≈1.5 ms of GPU each per frame on tiled GPUs): such skeletons
     * are drawn through the impostor atlas while clipping is on, and clipping is switched off when too many of them
     * share a field (app.js budget) — then _eyeMaskFallback hides what a closed eyelid would cut (GitHub #177).
     */
    this.clipped = hasClipping(spineData);
    this.clipOn = true;
    this._clipHidden = new Set(); // slot indexes the eyelid fallback hid in its last pass (_eyeMaskFallback)
    if (this.clipped) {
      const sp = this.spine;
      const orig = typeof sp.createGraphics === 'function' ? sp.createGraphics.bind(sp) : null;
      if (orig) sp.createGraphics = (slot, att) => { const g = orig(slot, att); if (!this.clipOn && slot.clippingContainer) { slot.clippingContainer.mask = null; g.renderable = false; } return g; };
    }
    try { this.spine.stateData.defaultMix = 0.12; } catch { /* ignore */ }
    this.base = 'idle';
    this.mode = 'base';           // base | attack | skillBegin | deploy | die | stun | change
    this.endClip = null;          // setForm's closing clip, played as a change clip once the clock reaches endAt,
    this.endAt = 0;               // landing in endRoles (the next form's) when given
    this.endRoles = null;
    this.skillIndex = null;       // the skill slot whose clip `skill` plays (setSkillIndex), null = the manifest's primary
    this.deployedDown = false;    // the unit's deploy direction is down (setDeployedDown)
    this.strike = null;           // the attack-class skill clip the next / current attack plays (castStrike)
    this.runMode = false;         // move on the model's own Run cycle (setRunMode)
    this.formRoles = null;        // the clip set of the form in force (setForm), over the unit's own roles
    this.skillOn = false;
    this.skillClipOnce = false;    // skillBegin: the skill's own clip plays once (a clip with no Begin / own Idle)
    this.castSpeed = 1;            // … how fast
    this.castClip = null;          // … that clip: a cast's, or its downward one
    this.landings = 0;             // redeployments since the skill turned on (`again`)
    this.skillOffAt = -Infinity;   // when it turned off
    this.skillOpening = null;      // skillBegin: the pose the skill opens with ({ begin, loop, end, seconds }), while it lasts
    this.skillBeginAt = null;      // when the running skill's Begin / own clip started, null = it played none
    this._skillSeen = null;        // … how long ago on the model a Front ⇄ Back swap replaced (adoptVariety)
    this.skillEndPending = false;  // … and the skill turned off inside it: play its End clip / base when it ends
    this.skillBeginPending = false; // setSkill(true) during a stun: Begin plays when the stun ends (§34.4.1)
    this.attackUntil = 0;
    this.clock = 0;
    this.current = '';
    this.frozen = false;
    this.dead = false;
    this.interval = 1;
    /**
     * Enemies (render/units.js, GitHub #58): each attack plays the attack clip once — at its own speed, faster only when
     * the attacks come quicker than the clip — and then the resting state; the sim stands the enemy for exactly that
     * clip (server/sim/ai.js attackStand). An operator's plays the same since §37.557 (_clipScale), but for its begin clip
     * and what a late strike shows (attack).
     */
    this.clipPerAttack = false;
    this.wound = false;           // wound up for the coming attack (windUp → attack)
    // Official swing choices (render/attackVariety.js, DESIGN §37.495; setVariety): the operator's rules, the swing in
    // flight ({ from: the role clip, loop: the clip it plays }), the next swing planned by a wind-up that is still too
    // early (kept, so waiting frames neither re-draw a random pick nor advance a pool), each in-turn pool's next index,
    // each pool's last pick (noRepeat), and whether this operator blocks an enemy now (render/units.js: UF.BLOCKED).
    this.variety = null;
    this.downModes = null;
    this.beginModes = null;
    this._swing = null;
    this._planned = null;
    this._turns = Object.create(null);
    this._lastPick = Object.create(null);
    this._seed = 0x9e3779b9;
    this.blockedNow = null;
    this.downNow = null;          // striking DOWN (render/units.js: target dir === 'DOWN' or deploy dir), for attackDown / downward variety picks
    this.resumeSwing = null;      // a Front ⇄ Back swap's swing in flight (adoptVariety), for the attack it resumes
    this._beginLoop = null;       // first-attack begin clip in flight: the loop clip to enter at _beginUntil
    this._beginUntil = null;
    this._beginTs = 1;
    this._resumeBeginLeft = null; // a Front ⇄ Back swap's remaining begin time (s), or null
    this._skipResumeBegin = false; // swapped mid-attack past begin: do not replay begin on the resumed swing
    this._applied = false;        // an update has posed the skeleton since its clip last changed (poseHeld)
    this._posed = false;          // the skeleton was ever posed (a model frozen before that shows its clip's first frame)
    this._appliedTint = undefined; // the tint that update put on the slots (pixi-spine applies `tint` in update)
    this._play(this._idleName(), true);
  }

  /** Enable / disable the skeleton's clipping masks. */
  setClipping(on) {
    on = !!on;
    if (!this.clipped || on === this.clipOn) return;
    this.clipOn = on;
    if (on) this._showClipHidden();   // the stencil takes over from the eyelid fallback
    for (const slot of this.spine?.skeleton?.slots || []) {
      if (!slot.clippingContainer) continue;
      slot.clippingContainer.mask = on ? slot.currentGraphics || null : null;
      // PIXI makes a released mask renderable again: the clip polygon must never draw as a white shape
      if (slot.currentGraphics) slot.currentGraphics.renderable = false;
    }
  }

  /**
   * The equipped skill (DESIGN §16 loadout, UnitInfo.skillIndex): its own Spine clip when the model has one per skill
   * index (`anims.skills`), else the primary skill's clip.
   * @param {number|undefined} index 0-based skill index
   */
  setSkillIndex(index) {
    this.skillIndex = Number.isInteger(index) ? index : null;
    this._applyRoles();
  }

  /** Deployed facing down (render/units.js `dir`): a skill with a set of its own for that plays it (`facing`, §37.543). */
  setDeployedDown(on) {
    if (this.deployedDown === !!on) return;
    this.deployedDown = !!on;
    this._applyRoles();
  }

  /**
   * The operator's official swing rules (render/attackVariety.js ATTACK_VARIETY[charId], DESIGN §37.495) and a seed for
   * its random picks (render/units.js: the unit id, so a unit's sequence does not depend on frame timing), plus the
   * verified per-mode allowlists for ordinary `attackDown` and first-attack `attack.begin`; null = one clip per state.
   * @param {Record<string, Record<string, { free?: any, blocked?: any, down?: any, blockedDown?: any }>>|null} rules
   * @param {number|string} [seed]
   * @param {{ downModes?: readonly string[]|null, beginModes?: readonly string[]|null }} [opts]
   */
  setVariety(rules, seed = 0, { downModes = null, beginModes = null } = {}) {
    this.variety = rules && typeof rules === 'object' ? rules : null;
    this.downModes = Array.isArray(downModes) && downModes.length ? downModes : null;
    this.beginModes = Array.isArray(beginModes) && beginModes.length ? beginModes : null;
    let h = 0x811c9dc5;
    for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
    this._seed = h >>> 0 || 0x9e3779b9;
    this._swing = null;
    this._planned = null;
    this._turns = Object.create(null);
    this._lastPick = Object.create(null);
  }

  /** mulberry32 over the actor's own state: render-only, never the sim's random stream. */
  _rand() {
    let t = (this._seed = (this._seed + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** The official mode a swing belongs to: the skill slot whose flag is on (S1–S3; not a skill that keeps the default mode, `stay`), else Default. */
  _varietyMode() {
    const sk = this.roles.skill;
    const i = sk?.carried || (this.skillOn && !sk?.stay) ? sk?.index : null;
    return Number.isInteger(i) && i >= 0 ? `S${i + 1}` : 'Default';
  }

  /** Whether a swing pick names at least one clip present on this skeleton. */
  _hasPick(sel) {
    if (typeof sel === 'string') return this.has(sel);
    return !!sel && Array.isArray(sel.clips) && sel.clips.some((n) => this.has(n));
  }

  /**
   * The clip the next swing of `base` (`_attackClip`'s clip) plays under the official rules, without committing it:
   * { key, loop, turn } or null (no rule, or nothing playable — the role's clip then). Planned once and kept until
   * `_commitSwing` takes it or the situation (mode, role clip, blocking, facing) changes.
   */
  _swingPlan(base) {
    const mode = this._varietyMode();
    const isAttackDown = base === this.roles.attackDown;
    const rows = base && this.variety ? this.variety[mode] : null;
    const rule = rows
      ? (rows[base.loop] || (isAttackDown && this.roles.attack ? rows[this.roles.attack.loop] : null))
      : null;
    const ownDown = base === this.roles.skill && this.has(base.down) ? base.down : null;   // the skill's own (§37.543)
    if (!rule && !ownDown) return null;
    const down = !!this.downNow?.();
    const useBlockedDown = down && this._hasPick(rule?.blockedDown);
    const useBlocked = (useBlockedDown || this._hasPick(rule?.blocked)) && !!this.blockedNow?.();
    const downPick = rule && this._hasPick(rule.down) ? rule.down : ownDown;
    const useDown = !useBlocked && down && !!downPick;
    const sel = useBlocked ? (useBlockedDown ? rule.blockedDown : rule.blocked)
      : (useDown ? downPick : (isAttackDown ? null : rule?.free));
    if (sel == null) return null;
    const key = `${mode}|${base.loop}|${useBlocked ? 'b' : 'f'}${useBlockedDown || useDown ? 'd' : ''}`;
    const p = this._planned;
    if (p && p.key === key) return p;
    let loop = null;
    const turn = typeof sel === 'object' && sel.pick === 'turn';
    const resumed = this.resumeSwing;
    this.resumeSwing = null;
    if (resumed && this.has(resumed) && (sel === resumed || (typeof sel === 'object' && sel.clips?.includes(resumed)))) {
      // the swing a swap resumes keeps its clip; its pool already moved on when the previous model chose it
      return (this._planned = { key, loop: resumed, turn: false });
    }
    if (typeof sel === 'string') loop = sel;
    else if (sel && Array.isArray(sel.clips)) {
      const pool = sel.clips.filter((n) => this.has(n));
      if (turn) loop = pool.length ? pool[(this._turns[key] || 0) % pool.length] : null;
      else {
        const last = this._lastPick[key];
        const cands = sel.noRepeat && pool.length > 1 && last ? pool.filter((n) => n !== last) : pool;
        loop = cands.length ? cands[Math.min(cands.length - 1, Math.floor(this._rand() * cands.length))] : null;
      }
    }
    if (!this.has(loop)) return null;
    return (this._planned = { key, loop, turn });
  }

  /** This swing starts: it plays `pick` (a `_swingPlan` result) or the role's clip; returns the clip object to play. */
  _commitSwing(base, pick) {
    this._planned = null;
    if (!pick) { this._swing = null; return base; }
    if (pick.turn) this._turns[pick.key] = (this._turns[pick.key] || 0) + 1;
    this._lastPick[pick.key] = pick.loop;
    this._swing = { from: base.loop, loop: pick.loop };
    return pick.loop === base.loop ? base : { ...base, loop: pick.loop };
  }

  /**
   * A Front ⇄ Back swap (render/units.js): this new model continues the previous one's choices — pool positions, last
   * picks and random stream —, carries over any first-attack begin clip in flight (or skips begin if already mid-volley),
   * goes on where the running skill's Begin or own clip was (setSkill `restored`: played out, it does not play again),
   * and a swing it resumes (units.js _resumeAttack) keeps the clip it was playing when this skeleton has it.
   * @param {SpineActor|null|undefined} prev
   */
  adoptVariety(prev) {
    if (!prev) return;
    this._skillSeen = prev.skillOn && prev.skillBeginAt != null ? prev.clock - prev.skillBeginAt : null;
    if (prev.mode === 'attack') {
      const left = prev._beginLoop && prev._beginUntil != null ? Math.max(0, prev._beginUntil - prev.clock) : 0;
      if (left > 1e-6) {
        this._resumeBeginLeft = left;
        this._skipResumeBegin = false;
      } else {
        this._resumeBeginLeft = null;
        this._skipResumeBegin = true;
      }
    }
    if (!this.variety || prev.variety !== this.variety) return;
    this._turns = Object.assign(Object.create(null), prev._turns);
    this._lastPick = Object.assign(Object.create(null), prev._lastPick);
    this._seed = prev._seed;
    this.resumeSwing = prev.mode === 'attack' && prev._swing ? prev._swing.loop : null;
  }

  /**
   * How the client times the attack of the present mode (the model's `anims.timing`, tools/assets/attack-timing.mjs; DESIGN §37.557): a
   * carried stance has rows of its own (`S<n>~`), a blow at a blocked (an enemy: at its blocker) one too, an enemy's form the row
   * of its prefab's mode (`timingMode`: units.js FORMS). {} when it is not known.
   */
  _how() {
    const all = this.roles.timing, mode = this.roles.timingMode ?? this._varietyMode();
    const rows = all && ((!this.skillOn && all[`${mode}~`]) || all[mode] || all.Default);
    return (this.blockedNow?.() && rows?.blocked) || rows?.attack || {};
  }

  /**
   * How much longer than its own the `loopDur` s long attack clip `clip` takes in attacks `iv` s apart: the client's rule, by which the
   * sim times its strike (server/sim/attackClock.js clipScale), and the speed its skin plays the clip at (`timing.speed`).
   */
  _clipScale(clip, loopDur, iv) {
    const max = this._how().max ?? 1, speed = this.roles.timing?.speed?.[clip] || 1, q = iv * speed / Math.max(0.01, loopDur);
    return Math.max(0.1, max < 0 ? q : Math.min(max, q)) / speed;
  }

  /** The clip a swing of `base` already in flight plays (its committed pick), else the role's own. */
  _swingClip(base) {
    const s = this._swing;
    if (!base || !s || s.from !== base.loop || s.loop === base.loop) return base;
    return { ...base, loop: s.loop };
  }

  /**
   * A fast mover walks on its model's own Run cycle (`anims.run`; PR #275 by @xcdoge): 猎狗pro (moveSpeed 1.9, 行动速度很快)
   * ships Move_Loop 0.80 s next to Run_Loop 0.53 s. Composes with setSkillIndex; a model without a Run cycle is unchanged.
   */
  setRunMode(on) {
    this.runMode = !!on;
    this._applyRoles();
  }

  /** The unit's own roles (the manifest's, its skill slot's clip and the Run cycle applied) under the form in force. */
  _applyRoles() {
    const anims = this.entry?.anims || {};
    let clip = Number.isInteger(this.skillIndex) && anims.skills ? anims.skills[String(this.skillIndex)] : null;
    const below = this.deployedDown ? (clip || anims.skill)?.facing : null;
    if (below) clip = { ...(clip || anims.skill), ...below };
    const run = this.runMode && anims.run ? anims.run : null;
    const base = clip || run ? { ...anims } : anims;
    if (clip) base.skill = clip;
    if (run) base.move = run;
    // the stance of a skill that is there as long as the skill is carried, on or not (引星棘刺 S3, 望 S2, 傀影 S2, 安洁莉娜 S2: §37.543)
    const stance = clip?.carried;
    if (stance?.attack) {
      base.attack = { ...base.attack, begin: null, loop: stance.attack, end: null };
      base.attackDown = null;
    }
    if (stance?.idle) base.idle = stance.idle;
    this.baseRoles = base;
    this.roles = this.formRoles ? { ...base, ...this.formRoles } : base;
  }

  /** The unit's own roles: the manifest's with its skill slot's clip (setSkillIndex) and Run cycle — what a form ends in. */
  _baseRoles() { return this.baseRoles || this.entry?.anims || {}; }

  /**
   * Another clip set of the same skeleton — an enemy's mode (render/units.js FORMS: 掠海漂移体's 爬行模式 plays its *_02
   * clips), a 傀儡师's 替身: `roles` override the unit's own roles (null = back to them — the equipped skill's clip
   * included); `change` = a transition clip played once first (also while stunned: the pose it ends in is the one a stun
   * then holds). `end` = { clip, in, roles? } (game s): a closing clip played the same way so that it ends `in` s from
   * now, landing in `roles` — a leader's 重生 ends on its last clip while the sim still holds it, and the next form
   * starts on its own clips.
   */
  setForm(roles, change = null, end = null) {
    const anims = this._baseRoles();
    this.formRoles = roles || null;   // kept over a later skill slot (_applyRoles)
    this.roles = roles ? { ...anims, ...roles } : anims;
    this.endClip = null;
    if (this.dead) return;
    if (end && this.has(end.clip) && end.in > 0) {
      this.endClip = end.clip;
      this.endAt = this.clock + Math.max(0, end.in - this.dur(end.clip));
      this.endRoles = end.roles || null;
    }
    if (change && this.has(change)) this._change(change);
    else if (this.mode === 'base') this._play(this._baseName(), true);
    else if (this.mode === 'stun' && this.has(this.roles.stun?.loop)) this._play(this.roles.stun.loop, true);
  }

  /**
   * Re-pose on the clip set in force right after an immediate form switch (render/units.js STEALTH_FORMS: 假想敌：骨刺's
   * stealth bit; PR #365): a running attack goes on in the new set's attack clip at the same point relative to its
   * strike frame (a pending wind-up still strikes at windUntil), a stun / the resting state restarts on the new set's
   * clip without a crossfade, and the skeleton is posed at once — also while a freeze holds it (`frozen`).
   */
  syncFormPose() {
    if (this.dead) return;
    if (this.mode === 'attack') {
      this._beginLoop = null;
      this._beginUntil = null;
      const track = this.spine.state.tracks[0];
      const clip = this._swingClip(this._attackClip());
      if (!track || !clip) return;
      const dur = this.dur(clip.loop);
      const oldHit = this._hitTime(this.current, this.dur(this.current));
      const hit = this._hitTime(clip.loop, dur);
      const start = clampN(track.trackTime + hit - oldHit, 0, dur);
      const lead = this.wound && this.windUntil != null
        ? Math.max(0, this.windUntil - this.clock) : 0;
      const ts = lead > 0 ? Math.max(0, hit - start) / lead : track.timeScale;
      const tailTs = lead > 0 ? this.windTs : ts;
      this._play(clip.loop, track.loop, { start, timeScale: ts, mix: 0 });
      this.attackUntil = this.clock + lead +
        Math.max(0, dur - (lead > 0 ? hit : start)) / tailTs;
    } else if (this.mode === 'stun') {
      const name = this.has(this.roles.stun?.loop) ? this.roles.stun.loop : this._baseName();
      this._play(name, true, { mix: 0 });
    } else if (this.mode === 'base') {
      this._play(this._baseName(), true, { mix: 0 });
    } else {
      return;
    }
    // Apply the new attachments even when normal updates are frozen.
    this.spine.update(0);
    this._posed = true;
  }

  /** Play a form's transition clip once; attacks and the resting state wait for it (mode 'change'). */
  _change(clip) {
    if (this.mode !== 'change') this.stunWanted = this.mode === 'stun';
    this.frozen = false;
    this._beginLoop = null;
    this._beginUntil = null;
    this.mode = 'change';
    this._play(clip, false, { mix: 0.08 });
    this.changeUntil = this.clock + this.dur(clip);
  }

  has(name) { return !!name && this.names.has(name); }
  dur(name) { const d = this.durations[name]; return typeof d === 'number' && d > 0 ? d : this._durFromData(name); }

  _durFromData(name) {
    try { const a = this.spine.spineData.findAnimation(name); return a && a.duration > 0 ? a.duration : 1; } catch { return 1; }
  }

  _idleName() {
    const sk = this.roles.skill;
    // [ASSUMED] DESIGN §34.4.1: the resting clip of a held skill is its loop. Idle here is the stand-up a stun
    // used to leave behind for the rest of the skill (白面鸮 S2).
    if (this._skillLoopHeld()) return sk.loop;
    if (this.skillOn && sk && this.has(sk.idle)) return sk.idle;
    return this.has(this.roles.idle) ? this.roles.idle : (this.has('Idle') ? 'Idle' : [...this.names][0]);
  }

  _baseName() {
    if (this.base === 'move') {
      const mv = this.roles.move;
      if (mv && this.has(mv.loop)) return mv.loop;
    }
    return this._idleName();
  }

  _play(name, loop, { timeScale = 1, mix, track = 0, start = 0 } = {}) {
    if (!this.has(name)) return false;
    const st = this.spine.state;
    const e = st.setAnimation(track, name, loop);
    if (e) {
      e.timeScale = timeScale;
      if (mix != null) e.mixDuration = mix;
      if (start) e.trackTime = start;
    }
    this.current = name;
    this._applied = false;
    return true;
  }

  _queue(name, loop, timeScale = 1) {
    if (!this.has(name)) return false;
    const e = this.spine.state.addAnimation(0, name, loop, 0);
    if (e) e.timeScale = timeScale;
    this._applied = false;
    return true;
  }

  /** Resting state from the snapshot. */
  setBase(base) {
    if (this.dead) return;
    const b = base === 'move' || base === 'stun' ? base : 'idle';
    // a mode change clip plays out first; the resting state it lands in is remembered
    if (this.mode === 'change') { this.stunWanted = b === 'stun'; if (b !== 'stun') this.base = b; return; }
    if (b === 'stun') { this._enterStun(); return; }
    if (this.mode === 'stun') this._leaveStun();
    if (b === this.base && this.mode !== 'stun') return;
    this.base = b;
    if (this.mode === 'base') this._play(this._baseName(), true);
  }

  _enterStun() {
    if (this.mode === 'stun') return;
    this._beginLoop = null;
    this._beginUntil = null;
    this.mode = 'stun';
    const s = this.roles.stun;
    if (s && this.has(s.loop)) {
      if (this.has(s.begin)) { this._play(s.begin, false); this._queue(s.loop, true); }
      else this._play(s.loop, true);
    } else {
      this.frozen = true;
    }
  }

  _leaveStun() {
    this.frozen = false;
    this.mode = 'base';
    if (this.skillOn && this.skillOpening) {   // stunned out of the pose the skill opens with: back to it, or on to its end
      if (this.clock >= this.skillBeginUntil) { this._endOpening(this.skillOpening); return; }
      this.mode = 'skillBegin';
      this._play(this.skillOpening.loop, true);
      return;
    }
    if (this.skillClipOnce && (this.skillOn || this.skillEndPending) && this.clock < this.skillBeginUntil) { this._resumeCast(); return; }
    // [ASSUMED] DESIGN §34.4.1: Begin cannot play under a stun. A skill that turned on during it plays Begin
    // now and queues the loop. A skill that was already on resumes the loop through _idleName (no second Begin).
    if (this.skillBeginPending && this._skillLoopHeld() && this.has(this.roles.skill.begin)) {
      this.skillBeginPending = false;
      const sk = this.roles.skill;
      this.mode = 'skillBegin';
      this._play(sk.begin, false, { mix: 0.08 });
      this.skillBeginUntil = this.clock + this.dur(sk.begin);
      if (this.has(sk.loop)) this._queue(sk.loop, true);
      return;
    }
    this.skillBeginPending = false;
    this._play(this._baseName(), true);
  }

  /**
   * An attack is due in `lead` game seconds (the renderer sees it ahead in the snapshot buffer): start the attack
   * clip from its wind-up so the strike frame lands when the attack event is rendered. Returns true once started;
   * false when it is still too early (call again next frame) or there is nothing to wind up. `now`: the sim starts the swing
   * here ('swing' event) — the clip plays from its first frame (after its begin clip, when the sim counted one in).
   */
  windUp(interval, lead, once = false, now = false) {
    if (this.dead || this.mode === 'stun' || this.mode === 'die' || this.mode === 'change' || !(lead >= 0)) return false;
    if (this._castBlow(lead)) return false;   // the cast's own clip carries it
    const base = this._attackClip();
    if (!base) return false;
    // One queued attack owns one wind-up. A later attack may begin while the previous recovery is still playing.
    const curSwing = this._swingClip(base).loop;
    const inFlight = this._beginLoop || this.current;
    const sameFamily = inFlight === curSwing
      || ((base === this.roles.attack || base === this.roles.attackDown)
        && (inFlight === this._swing?.loop || inFlight === this.roles.attack?.loop || inFlight === this.roles.attackDown?.loop));
    if (!now && this.mode === 'attack' && sameFamily && (once || this.wound)) return false;
    // the official choice for this swing (§37.495), planned now and committed only when the wind-up starts below; a clip of its own for
    // the attacks that follow one another (`then`: 萨卡兹大剑手; the events of a few ticks come in one batch: app/windup.js BATCH_S)
    const how = this._how(), follows = now && this.has(how.then) && this.attackUntil > 0 && this.clock <= this.attackUntil + 0.12;
    const pick = follows ? { key: 'then', loop: how.then, turn: false } : this._swingPlan(base);
    const clip = pick && pick.loop !== base.loop ? { ...base, loop: pick.loop } : base;
    const loopDur = this.dur(clip.loop);
    // a one-off cast plays at the clip's own speed (one loop per clip length), whatever the attack rhythm
    const iv = once ? loopDur : clampN(Number.isFinite(interval) && interval > 0 ? interval : this.interval, 0.08, 8);
    const hit = now && how.delay != null ? how.delay : this._hitTime(clip.loop, loopDur);
    const plan = windUpPlan(loopDur, hit, once ? iv : loopDur * this._clipScale(clip.loop, loopDur, iv), lead, now);
    // First-attack begin clip (_beginAnim with _onlyPlayBeginAnimWhenFirstAttack: the timing's `first`, FIRST_ATTACK_BEGIN_MODES): played
    // once when entering an attack volley from idle (mode === 'base'), handing over to clip.loop at _beginUntil so the
    // strike lands on time. Enemies (clipPerAttack) and unverified operators never play it.
    const own = base === this.roles.skill;   // a skill's attack clip: its `first`, when the client has one (§37.543)
    const canBegin = !this.clipPerAttack && !once && !this._skipResumeBegin
      && this.mode === 'base' && base !== this.strike
      && (this.has(how.first) || (own ? this.has(base.first) : !!this.beginModes?.includes(this._varietyMode())));
    const begin = !canBegin ? null : own && this.has(base.first) ? base.first
      : this.has(clip.begin) ? clip.begin
        : (base === this.roles.attackDown && this.has(this.roles.attack?.begin) ? this.roles.attack.begin : this.has(how.first) ? how.first : null);
    const beginDur = begin ? this.dur(begin) : 0;
    const resumeLeft = this._resumeBeginLeft;
    // (`now`: nearer the first swing's strike — both clips in one interval, attackClock.js swingPlan — than that of the others)
    const least = now ? (hit / plan.ts + (beginDur + hit) * this._clipScale(clip.loop, beginDur + loopDur, iv)) / 2 : hit / plan.ts;
    const playBegin = beginDur > 0 && lead > least + 1e-6
      && (resumeLeft != null ? resumeLeft > 1e-6 : now || lead <= (beginDur + hit) / plan.ts + 1e-6);
    if (!playBegin && !now && (!(hit > 0) || lead * plan.ts > hit + 1e-6)) return false;
    this._resumeBeginLeft = null;
    this._skipResumeBegin = false;
    if (!once) this.interval = iv;
    this._commitSwing(base, pick);
    this.skillOpening = null;
    this.mode = 'attack';
    this.attackUntil = this.clock + lead + Math.max(0, loopDur - hit) / plan.ts;
    // (`windSkip`, `windCastLeft`: for the official effects that start with the cast, render/vfx/wiring.js castStart — how far into
    // its clip the wind-up started and when the cast ends, in game s at the clip's speed)
    if (playBegin && now) {
      const ts = clampN((beginDur + hit) / lead, 0.1, 10);
      this._play(begin, false, { timeScale: ts, start: 0, mix: 0.06 });
      this._beginLoop = clip.loop;
      this._beginUntil = this.clock + beginDur / ts;
      this._beginTs = ts;
    } else if (playBegin) {
      const beginStart = resumeLeft != null
        ? clampN(beginDur - Math.min(resumeLeft, lead - hit / plan.ts) * plan.ts, 0, beginDur)
        : Math.max(0, beginDur + hit - lead * plan.ts);
      this._play(begin, false, { timeScale: plan.ts, start: beginStart, mix: 0.06 });
      this._beginLoop = clip.loop;
      this._beginUntil = this.clock + (beginDur - beginStart) / plan.ts;
      this._beginTs = plan.ts;
    } else {
      this._beginLoop = null;
      this._beginUntil = null;
      this._play(clip.loop, false, { timeScale: plan.tsWind, start: plan.start, mix: 0.06 });
    }
    // [ASSUMED] During a first-attack begin clip (lead > hit / ts, so plan.start === 0), ON_CAST_START effects start
    // with the begin clip rather than waiting for clip.loop (render/vfx/wiring.js does not apply delayIfFirstAttack).
    this.windSkip = plan.start / plan.ts;
    this.windTs = plan.ts;
    this.windUntil = this.clock + lead;
    this.windCastLeft = lead + Math.max(0, loopDur - hit) / plan.ts;
    this.wound = true;
    return true;
  }

  /**
   * An attack happened now. `interval` = seconds between attacks (game time already scaled to real); `once` = a one-off
   * cast (no rhythm): the clip plays once at its own speed from its strike frame, then the resting state.
   */
  attack(interval, once = false) {
    if (this.dead || this.mode === 'stun' || this.mode === 'die' || this.mode === 'change') return;   // a form change plays out
    if (!once) this.interval = clampN(Number.isFinite(interval) && interval > 0 ? interval : this.interval, 0.08, 8);
    const cast = this._castBlow();
    if (cast) { this._skipCast(cast.first - cast.at); return; }
    const base = this._attackClip();
    if (!base) return;
    // (a clip-per-attack actor still playing the previous attack's clip was not wound up for this one)
    const wound = this._swingClip(base);
    const wasBegin = this.mode === 'attack' && this.wound && this._beginLoop === wound.loop;
    const wasAttacking = this.mode === 'attack' && this.current === wound.loop && this.wound;
    // a wound-up swing strikes with the clip its wind-up chose; one seen without a wind-up chooses now (§37.495)
    const clip = (wasAttacking || wasBegin) ? wound : this._commitSwing(base, this._swingPlan(base));
    const loopDur = this.dur(clip.loop);
    const per = this.clipPerAttack && !once;
    const ts = once ? 1 : clampN(1 / this._clipScale(clip.loop, loopDur, this.interval), 0.1, 4);
    const hit = this._hitTime(clip.loop, loopDur);
    this.skillOpening = null;
    this.mode = 'attack';
    this.attackUntil = this.clock + Math.max(0, loopDur - hit) / ts;
    this.windUntil = null;
    this.wound = false;
    this._beginLoop = null;
    this._beginUntil = null;
    this._resumeBeginLeft = null;
    this._skipResumeBegin = false;
    if (!wasAttacking) {
      // not wound up (no look-ahead, e.g. a batch that arrived late): the sim already resolved the hit, so show the
      // strike frame now — unless a clip-per-attack actor's rhythm leaves room for the whole clip (interval ≥ clip):
      // then the clip plays complete from its wind-up at its own speed, the strike a little late (重犯's iron ball
      // lifts before the slam; #246 by @TsangAsuna, accepted by the owner on 2026-10-07)
      const whole = per && this.interval >= loopDur;
      if (whole) this.attackUntil = this.clock + loopDur / ts;
      this._play(clip.loop, false, { timeScale: ts, start: whole ? 0 : hit, mix: wasBegin ? 0.04 : 0.06 });
    } else {
      const e = this.spine.state.tracks[0];
      if (e) {
        e.timeScale = ts;
        // Preserve operator hit-phase correction when a coarse/batched update crossed windUntil.
        // This adjusts the prepared single clip; it does not start another visual swing.
        if (!once && !per) {
          const t = e.trackTime % loopDur;
          let d = hit - t;
          if (d > loopDur / 2) d -= loopDur; else if (d < -loopDur / 2) d += loopDur;
          e.trackTime += d * 0.8;
        }
      }
    }
  }

  /**
   * Begin / loop / end, and no idle of its own: the loop is the stance for the whole skill (DESIGN §34.4).
   * A distinct skill.idle (折桠 Skill_2_Idle) is the stance between attacks, so the loop stays the attack clip.
   * via:'attack' (远牙: the role is the normal attack triple) is not a skill stance.
   * A role that carries the client's own `kind` (tools/assets/operator-clips.mjs, DESIGN §37.543) says it itself.
   */
  _skillLoopHeld() {
    const sk = this.roles.skill;
    if (!this.skillOn || !sk || sk.via === 'attack') return false;
    if (sk.kind) return sk.kind === 'hold' && this.has(sk.loop);
    if (!this.has(sk.begin) || !this.has(sk.loop) || !this.has(sk.end)) return false;
    if (sk.idle && sk.idle !== sk.loop && this.has(sk.idle)) return false;
    return true;
  }

  /** Skill_3_Begin → Skill_3, Skill_Start → Skill, Skill1_Loop → Skill1. */
  _skillPrefix() {
    const sk = this.roles.skill;
    const name = (sk && (sk.begin || sk.loop)) || '';
    return String(name).replace(/_(?:Begin|Start|Loop|End|Idle)$/i, '').replace(/(?:Begin|Start|Loop|End|Idle)$/i, '');
  }

  /**
   * This skill's own strike clip, which the resolver drops when a Loop exists (anim-roles skillFamily: loop =
   * P_Loop before P_Attack). 焰影苇草 S3 is Skill_3_Attack beside Skill_3_Begin/Loop/End.
   * [ASSUMED] (DESIGN §34.4.1): no table says which clip an atk plays during a held loop. Only a same-prefix
   * `<prefix>_Attack` (or `<prefix>_Attack_*`, not Down / Begin / End / Idle) counts — not the normal Attack and
   * not another skill's Attack_2 (塞雷娅). A loop that itself contains OnAttack is not a separate clip: `_attackClip`
   * returns the skill role so the existing per-attack scale and strikePose path plays that loop.
   */
  _skillOwnAttack() {
    const sk = this.roles.skill;
    if (!sk || /attack/i.test(sk.loop || '')) return null;
    const prefix = this._skillPrefix();
    if (!prefix) return null;
    const used = new Set([sk.begin, sk.loop, sk.end, sk.idle]);
    const head = `${prefix}_Attack`;
    const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_Attack(?:_|$)`, 'i');
    const hits = (this.entry && this.entry.hits) || {};
    const cands = [];
    for (const n of this.names) {
      if (used.has(n) || /down/i.test(n) || /_(?:begin|start|end|idle)(?:_|$)/i.test(n)) continue;
      if (!re.test(n)) continue;
      cands.push(n);
    }
    if (!cands.length) return null;
    if (cands.includes(head)) return head;
    cands.sort();
    const withHit = cands.find((n) => Array.isArray(hits[n]) && hits[n].length);
    return withHit || cands[0];
  }

  /**
   * The clip of the attack-class skill the next attack is (render/units.js UnitView.onCast: an enemy's `strike` slot,
   * `anims.skills[slot]` — 杰斯顿·威廉姆斯's C1_Skill): that attack plays it in place of its attack clip, then the clip's end
   * restores the attack role; null = a plain attack. A clip the model lacks is ignored.
   * @param {{ begin: string|null, loop: string, end: string|null }|null} clip
   */
  castStrike(clip) {
    this.strike = clip && this.has(clip.loop) ? clip : null;
  }

  /**
   * Whether an attack `lead` s from now is a blow of the cast whose clip plays (§37.543): the next attack the skill takes
   * the place of strikes in that clip — until its last strike frame, and CAST_BLOW_SLACK beyond (the sim strikes on the
   * frame after it) — any later one is an ordinary attack. A clip without a strike frame has those of its first moment.
   * @returns {{ at: number, first: number } | null} the cast's time then and its first strike's (s, its begin clip counted)
   */
  _castBlow(lead = 0) {
    const sk = this.roles.skill;
    if (sk?.kind !== 'cast' || this.mode !== 'skillBegin' || !this.skillClipOnce) return null;
    const hits = this.entry.hits?.[this.castClip]?.map((h) => h / this.castSpeed);
    const from = hits?.length && this.has(sk.begin) ? this.dur(sk.begin) / this.castSpeed : 0;
    const at = this.clock - this.skillBeginAt + lead;
    return at <= from + (hits?.at(-1) ?? 0) + CAST_BLOW_SLACK ? { at, first: from + (hits?.[0] ?? 0) } : null;
  }

  /** { skip, left }: s into the cast's clip and s left of it, when an attack `lead` s from now is its blow; else null. */
  castCarries(lead) {
    return this._castBlow(lead) ? { skip: this.clock - this.skillBeginAt, left: Math.max(0, this.skillBeginUntil - this.clock) } : null;
  }

  /** The cast's blow lands `s` s before its clip strikes (a quick attacker): the clip goes on from the strike frame. */
  _skipCast(s) {
    if (!(s > 0)) return;
    const loop = this.castClip;
    this.skillBeginAt -= s;
    this.skillBeginUntil -= s;
    if (this.spine.state.tracks[0]?.animation?.name !== loop) { this._play(loop, false, { mix: 0, timeScale: this.castSpeed }); this.spine.state.tracks[0].trackTime += this.entry.hits[loop][0]; }
    else this.spine.state.tracks[0].trackTime += s * this.castSpeed;
  }

  /**
   * The normal-attack role clip, using `attackDown` when striking DOWN in a verified mode (`ATTACK_DOWN_MODES`) —
   * except `via: 'combat'` (银灰 / 霜叶 / 断崖: `Combat_Down` belongs to the blocked melee blow in `attackVariety.js`,
   * not unblocked ranged attacks).
   */
  _normalAttackClip(down) {
    const ad = down && this.downModes?.includes(this._varietyMode()) ? this.roles.attackDown : null;
    if (ad && ad.via !== 'combat' && this.has(ad.loop)) return ad;
    const a = this.roles.attack;
    return a && this.has(a.loop) ? a : null;
  }

  _attackClip() {
    if (this.strike) return this.strike;
    const sk = this.roles.skill;
    // (a cast by the client's own table plays its clip once: the attacks after it are ordinary ones, §37.543)
    if (this.skillOn && sk && this.has(sk.loop) && sk.via !== 'attack' && sk.kind !== 'cast' && !this._skillIsBuffOnly()) {
      if (this._skillLoopHeld()) {
        // A loop the client lets run on by itself (its strike frames are the attacks: 安洁莉娜 S2 / S3, 风絮 S1) is not started over.
        if (this._how().loop) return null;
        // A dedicated strike clip (焰影苇草 Skill_3_Attack) wins. Otherwise a loop that itself has OnAttack is
        // the strike: return the skill role so windUp / attack scale it and strikePose is that frame. The attack
        // end already returns to the looping loop and skips End. A loop with no OnAttack stays put — returning
        // the normal attack would stand her up (白面鸮 S2). [ASSUMED] DESIGN §34.4.1.
        const atk = this._skillOwnAttack();
        if (atk) return { begin: null, loop: atk, end: null };
        const hits = this.entry && this.entry.hits && this.entry.hits[sk.loop];
        if (Array.isArray(hits) && hits.length) return sk;
        return null;
      }
      // the client's attack clip, or — a role by name alone — the skill clip, even a lone one without OnAttack
      return sk;
    }
    return this._normalAttackClip(!!this.downNow?.());
  }

  // Skill loops that are pure stances (no OnAttack in the loop) are still valid attack visuals during a skill;
  // only an idle-typed skill loop is treated as buff-only.
  _skillIsBuffOnly() {
    const sk = this.roles.skill;
    return !!sk && sk.loop === this.roles.idle;
  }

  /**
   * The running skill's own idle clip when its attacks are its loop clip (anims skill.idle ≠ skill.loop: 折桠's
   * Skill_2_Idle beside the Skill_2_Loop jump attack, 史尔特尔's Skill_3_Idle, 耀骑士临光's Skill_3_Idle …): the pose
   * between its attacks. null otherwise — no skill on, no idle clip, or the loop is that idle (蕾缪安's S2 / S3).
   */
  _skillIdle() {
    const sk = this.roles.skill;
    if (!this.skillOn || !sk || sk.idle === sk.loop || !this.has(sk.idle)) return null;
    return this._attackClip() === sk ? sk.idle : null;
  }

  /**
   * The strike frame of the attack clip playing now — { anim (the spine Animation), time (its first hit, s) } — or null
   * when no attack clip plays (render/units.js boneOffset: a shot leaves the muzzle as that frame poses it).
   */
  strikePose() {
    const cast = this.mode === 'skillBegin' && this.skillClipOnce && this.roles.skill?.kind === 'cast';
    if ((this.mode !== 'attack' && !cast) || this.dead) return null;
    const tr = this.spine && this.spine.state ? this.spine.state.tracks[0] : null;
    const anim = tr && tr.animation;
    if (!anim || anim.name !== (cast ? this.castClip : this.current)) return null;
    return { anim, time: this._hitTime(anim.name, this.dur(anim.name)) };
  }

  _hitTime(anim, dur) {
    const hits = this.entry.hits && this.entry.hits[anim];
    if (Array.isArray(hits) && hits.length && Number.isFinite(hits[0])) return clampN(hits[0], 0, dur);
    return dur * 0.5;
  }

  /**
   * Skill active flag changed. `restored`: not a change — a new model takes over a skill that was already on
   * (render/units.js after a Front ⇄ Back swap), so the in-turn pools it adopted keep their place (§37.495) and the
   * Begin or own clip the old model began is not started over (§37.543).
   * @param {boolean} on
   * `speed`: how fast a cast's clip plays (a skill timed by the attack interval, §37.548).
   * @param {{ restored?: boolean, speed?: number }} [opts]
   */
  setSkill(on, { restored = false, speed = 1 } = {}) {
    on = !!on;
    if (on === this.skillOn || this.dead) return;
    this.skillOn = on;
    if (on) this.castSpeed = this.roles.skill?.kind === 'cast' && speed > 0 ? speed : 1;
    if (on) this.landings = 0; else this.skillOffAt = this.clock;
    this.skillBeginAt = null;
    // [ASSUMED] (§37.495) an in-turn pool starts from its first clip whenever a skill turns on or off
    if (!restored) this._turns = Object.create(null);
    this._planned = null;
    const sk = this.roles.skill;
    if (this.mode === 'stun' || this.mode === 'die') {
      // [ASSUMED] DESIGN §34.4.1: Begin waits out a stun. A skill that is already on keeps its loop via _idleName.
      if (on && this.mode === 'stun' && this._skillLoopHeld()) this.skillBeginPending = true;
      if (!on) this.skillBeginPending = false;
      this.skillOpening = on && this.mode === 'stun' && this.has(sk?.opening?.loop) ? sk.opening : null;   // (its time runs on)
      if (this.skillOpening) {
        this.skillBeginAt = this.clock;
        this.skillBeginUntil = this.clock + this.skillOpening.seconds;
      }
      return;
    }
    this.skillBeginPending = false;
    // a skill that ends as the unit (re)deploys — 乌尔比安's 【返回】 is a 【移动】 (sim Battle.moveRedeploy) right before
    // his S3's 'skill' off event — lets the deploy clip play out (then the plain idle) instead of cutting it with the End
    if (!on && this.mode === 'deploy') return;
    this.skillOpening = null;
    if (on && sk) {
      this.skillEndPending = false;
      this.skillClipOnce = false;
      this.castClip = this.downNow?.() && this.has(sk.down) ? sk.down : sk.loop;
      if (this.has(sk.opening?.loop)) {   // a pose of its own first (泥岩 S3 asleep), then the clips of its attacks (§37.543)
        const o = sk.opening;
        this._beginLoop = null;
        this._beginUntil = null;
        this.mode = 'skillBegin';
        this.skillBeginAt = this.clock;
        this.skillBeginUntil = this.clock + o.seconds;
        this.skillOpening = o;
        if (this.has(o.begin)) { this._play(o.begin, false, { mix: 0.08 }); this._queue(o.loop, true); }
        else this._play(o.loop, true, { mix: 0.08 });
      } else if (this.has(sk.begin)) {
        this._beginLoop = null;
        this._beginUntil = null;
        this.mode = 'skillBegin';
        this.skillBeginAt = this.clock;
        this._play(sk.begin, false, { mix: 0.08, timeScale: this.castSpeed });
        this.skillBeginUntil = this.clock + this.dur(sk.begin) / this.castSpeed;
        if (sk.kind === 'cast') {   // the cast follows its begin clip, once, then its end clip (锏 S3)
          this.skillClipOnce = true;
          this.skillBeginUntil += this.dur(this.castClip) / this.castSpeed;
          this._queue(this.castClip, false, this.castSpeed);
          this._queueCastEnd(sk);
        } else {
          // then the skill's own idle until an attack plays its loop (community report #23); without one, the loop — or,
          // when the client's data says the loop is its attack clip (§37.543), the ordinary idle
          const next = this._skillIdle() || (sk.kind === 'attack' ? this._baseName() : this.has(sk.loop) ? sk.loop : null);
          if (next) this._queue(next, true);
        }
      } else if (sk.kind ? sk.kind === 'cast' && this.has(sk.loop)
        : !this.has(sk.idle) && this.has(sk.loop) && sk.via !== 'attack' && sk.loop !== this.roles.attack?.loop && !this._skillIsBuffOnly()) {
        // No Begin and no own Idle: the skill's clip IS its animation (德克萨斯 剑雨 — anims.skill {begin:null,
        // loop:'Skill', end:null}, the 2.17 s clip; 58 instant skills in all). Play it once for its own length. An
        // instant skill turns the flag off inside the same tick (sim skills.js fires 'skill' 1 and 0 together and only
        // holds the anim code SKILL for 0.5 s), so this window is what keeps it on screen: the actor used to fall
        // through to the base clip and show no skill animation at all (player report).
        this._beginLoop = null;
        this._beginUntil = null;
        this.mode = 'skillBegin';
        this.skillBeginAt = this.clock;
        this.skillClipOnce = true;
        this._play(this.castClip, false, { mix: 0.08, timeScale: this.castSpeed });
        this.skillBeginUntil = this.clock + Math.max(SKILL_CLIP_MIN, this.dur(this.castClip) / this.castSpeed);
        if (sk.kind === 'cast') this._queueCastEnd(sk);
      } else if (this.mode === 'base') this._play(this._baseName(), true);
      if (restored && this._skillSeen > 0 && this.mode === 'skillBegin') this.update(this._skillSeen);
      this._skillSeen = null;
    } else if (!on && sk) {
      // an instant skill switches off while its own one-shot clip runs: let the clip finish — the state machine plays
      // its End clip (or the base) when the window ends — instead of cutting it with End / base right now
      if (this.skillClipOnce && this.clock < this.skillBeginUntil) {
        this.skillEndPending = true;
        return;
      }
      this.skillClipOnce = false;
      // (a skill whose attacks are ordinary ones: a swing under way goes on)
      if (this.mode === 'attack' && (sk.kind === 'plain' || sk.kind === 'cast')) return;
      this._beginLoop = null;
      this._beginUntil = null;
      if (this.has(sk.end) && sk.kind !== 'cast') {
        this.mode = 'skillEnd';
        const closing = this.has(sk.closing) ? sk.closing : null;   // (歌蕾蒂娅 S3's net, then her end clip)
        this._play(closing || sk.end, false, { mix: 0.08 });
        if (closing) this._queue(sk.end, false);
        this.skillEndUntil = this.clock + (closing ? this.dur(closing) : 0) + this.dur(sk.end);
      } else {
        this.mode = 'base';
        this._play(this._baseName(), true);
      }
    }
  }

  /** The opening pose is over: its end clip leads into the pose between the attacks (an attack cuts in). */
  _endOpening(opening) {
    this.skillOpening = null;
    this.mode = 'base';
    if (this.has(opening.end)) { this._play(opening.end, false, { mix: 0.08 }); this._queue(this._baseName(), true); }
    else this._play(this._baseName(), true);
  }

  /** Out of a stun in the middle of a cast's clip: it goes on where it would be by now, as the sim's cast does (skills.js). */
  _resumeCast() {
    const sk = this.roles.skill, v = this.castSpeed;
    let at = (this.clock - this.skillBeginAt) * v;
    this.mode = 'skillBegin';
    const begin = this.has(sk.begin) ? this.dur(sk.begin) : 0;
    if (at < begin) { this._play(sk.begin, false, { mix: 0.08, timeScale: v, start: at }); this._queue(this.castClip, false, v); }
    else if ((at -= begin) < this.dur(this.castClip)) this._play(this.castClip, false, { mix: 0.08, timeScale: v, start: at });
    else if (!this._play(sk.end, false, { mix: 0.08, start: (at - this.dur(this.castClip)) / v })) this._play(this._baseName(), true);
    if (at < this.dur(this.castClip) && sk.kind === 'cast' && this.has(sk.end)) this._queue(sk.end, false);
  }

  /** A cast's end clip follows its own at once, whether the skill is still on or not (陈 S1, 左乐 S1; an attack cuts in). */
  _queueCastEnd(sk) {
    if (!this.has(sk.end)) return;
    this._queue(sk.end, false);
    this.skillBeginUntil += this.dur(sk.end);
  }

  deploy() {
    if (this.dead) return;
    // a landing that belongs to the skill (§37.543): each deployment of one that starts with it (缄默德克萨斯 S2), a 【移动】 inside
    // the others (赤刃明霄陈 S2, 贝洛内 S3: there and back)
    const sk = this.roles.skill;
    const own = this.skillOn && sk?.again ? sk.again[this.landings++] : sk?.born;
    const d = this.has(own) ? own : this.roles.deploy;
    if (this.has(d) && d !== this.roles.idle) {
      this._beginLoop = null;
      this._beginUntil = null;
      this.mode = 'deploy';
      this._play(d, false, { mix: 0 });
      this.deployAt = this.clock;
      this.deployUntil = this.clock + this.dur(d);
    }
  }

  /** Seconds into the deploy clip while it plays, else null (a model swapped mid-deploy carries it over: units.js). */
  deployElapsed() {
    return this.mode === 'deploy' ? Math.max(0, this.clock - (this.deployAt || 0)) : null;
  }

  /** The skeleton's death clip, or null. */
  dieClip() {
    // (a skill's own while it is on — it may end with the death itself, in the same tick)
    const own = this.skillOn || this.clock - this.skillOffAt < 0.1 ? this.roles.skill?.die : null;
    const d = this.has(own) ? own : this.roles.die || (this.has('Die') ? 'Die' : null);
    return d && this.has(d) ? d : null;
  }

  /**
   * Play the death clip; returns its duration (0 when there is none). A skeleton without one (131 of the 135 Back
   * models, GitHub issue #25; a few idle-only summons and enemies) stops whatever looped — an attack, a skill or the idle —
   * and holds the first frame of its idle clip (frozen when it has none either) [ASSUMED look]: a dead unit never goes on attacking. A
   * knocked-out operator shows its fall with the Front model instead (render/units.js _wantsBack).
   */
  die() {
    if (this.dead) return 0;
    this.dead = true;
    this.frozen = false;
    this.skillBeginPending = false;
    this._beginLoop = null;
    this._beginUntil = null;
    this.mode = 'die';
    const d = this.dieClip();
    if (d) { this._play(d, false, { mix: 0.05 }); return this.dur(d); }
    const idle = this.has(this.roles.idle) ? this.roles.idle : this.has('Idle') ? 'Idle' : null;
    if (idle) this._play(idle, false, { mix: 0.1, timeScale: 0 });
    else this.frozen = true;
    return 0;
  }

  /**
   * True while an update would draw the same pixels: a frozen model, or a dead one whose only clip — track 0, not
   * looping, not mixing — has played out (the held end of a death clip; a skeleton without one holds its idle at
   * timeScale 0). Only once an update has posed the current clip and put the current tint on the slots (pixi-spine applies
   * `tint` in update: the grey of a knocked-out operator, a hit flash). Never while a form's closing clip or a wind-up is
   * pending: those act on the clock.
   */
  poseHeld() {
    if (!this._applied || this.spine.tint !== this._appliedTint || this.endClip || this.windUntil != null) return false;
    if (this.frozen) return true;
    if (this.mode !== 'die') return false;
    const tracks = this.spine.state.tracks;
    for (let i = 1; i < tracks.length; i++) if (tracks[i]) return false;
    const e = tracks[0];
    if (!e || e.loop || e.mixingFrom) return false;
    return e.timeScale === 0 || e.trackTime >= e.animationEnd - e.animationStart;
  }

  /** Knocked down (render/units.js): the death clip stops at downHoldTime instead of its end (no-op once it does). */
  holdDown() {
    const e = this.mode === 'die' ? this.spine.state.tracks[0] : null;
    if (!e || e.loop || !e.animation || e.animation.name !== this.dieClip()) return;
    const t = downHoldTime(this.spine.spineData, e.animation.name, this.spine.skeleton.constructor);
    if (t < e.animationEnd - 1e-6) { e.animationEnd = t; this._applied = false; }
  }

  /** Revive (redeploy after death). */
  revive() {
    this.dead = false;
    this.frozen = false;
    this.mode = 'base';
    this.skillOn = false;
    this.skillBeginPending = false;
    this._beginLoop = null;
    this._beginUntil = null;
    this._play(this._baseName(), true);
  }

  update(dt) {
    this.clock += dt;
    if (this.endClip && this.clock >= this.endAt) {
      const clip = this.endClip;
      this.endClip = null;
      if (this.endRoles) { this.formRoles = this.endRoles; this.roles = { ...this._baseRoles(), ...this.endRoles }; }
      if (!this.dead) this._change(clip);
    }
    if (this.windUntil != null && this.clock >= this.windUntil) {
      // a compressed wind-up reached its strike frame: back to the rhythm speed (attack() also does it)
      this.windUntil = null;
      const e = this.spine.state.tracks[0];
      if (e && this.mode === 'attack') e.timeScale = this.windTs;
    }
    switch (this.mode) {
      case 'attack':
        if (this.clock > this.attackUntil) {
          this.mode = 'base';
          this.wound = false;
          this._beginLoop = null;
          this._beginUntil = null;
          // a held begin/loop/end skill: the dedicated attack clip (if the skeleton has one) returns to the
          // looping loop. Skill_End and Idle would stand her up between heals (DESIGN §34.4).
          if (this._skillLoopHeld() && this.has(this.roles.skill.loop)) {
            this._play(this.roles.skill.loop, true, { mix: 0.15 });
            break;
          }
          const clip = this._attackClip() || this.roles.attack;
          this.strike = null;   // a strike attack is over (castStrike)
          // a skill with its own idle: back to that idle (its end clip is for the end of the skill, setSkill(false))
          const toSkillIdle = clip === this.roles.skill && !clip.kind && !!this._skillIdle();
          // (a skill role with the client's `kind`: `end` closes the skill, `last` a volley of its attacks, §37.543)
          const end = clip === this.roles.skill && clip.kind ? (this.has(clip.last) ? clip.last : null)
            : clip && this.has(clip.end) ? clip.end
            : (clip === this.roles.attackDown && this.has(this.roles.attack?.end) ? this.roles.attack.end : null);
          if (end && !toSkillIdle) { this._play(end, false); this._queue(this._baseName(), true); }
          else this._play(this._baseName(), true, { mix: 0.15 });
        } else if (this._beginLoop && this._beginUntil != null && this.clock >= this._beginUntil) {
          const next = this._beginLoop;
          const ts = this._beginTs;
          const overshot = Math.max(0, (this.clock - this._beginUntil) * ts);
          this._beginLoop = null;
          this._beginUntil = null;
          this._play(next, false, { timeScale: ts, start: Math.min(overshot, this.dur(next)), mix: 0.04 });
        }
        break;
      case 'skillBegin':
        if (this.clock >= this.skillBeginUntil) {
          const sk = this.roles.skill;
          const once = this.skillClipOnce;
          const pending = this.skillEndPending;
          const opening = this.skillOpening;
          this.skillClipOnce = false;
          this.skillEndPending = false;
          this.skillOpening = null;
          this.mode = 'base';
          if (opening) this._endOpening(opening);
          else if (pending && this.has(sk?.end) && sk.kind !== 'cast') {
            // the skill switched off inside its own clip: its End clip closes it now
            this.mode = 'skillEnd';
            this._play(sk.end, false, { mix: 0.08 });
            this.skillEndUntil = this.clock + this.dur(sk.end);
          } else if (once || pending || !this.has(sk?.loop)) {
            // the one-shot clip is over (or the skill has no loop clip at all): rest. A Begin clip with a queued next
            // clip (the loop, or the skill's own idle) needs no play here — it is already on the track
            this._play(this._baseName(), true);
          }
        }
        break;
      case 'skillEnd':
        if (this.clock >= this.skillEndUntil) { this.mode = 'base'; this._play(this._baseName(), true); }
        break;
      case 'deploy':
        if (this.clock >= this.deployUntil) { this.mode = 'base'; this._play(this._baseName(), true); }
        break;
      case 'change':
        if (this.clock >= this.changeUntil) {
          this.mode = 'base';
          if (this.stunWanted) { this.stunWanted = false; this._enterStun(); } else this._play(this._baseName(), true);
        }
        break;
      default: break;
    }
    // frozen (a stun without a stun clip, a death without a death or idle clip): the pose holds — but a model frozen before
    // it was ever posed (built while its unit is stunned or dead) is posed once at the current clip's first frame, never
    // left in its setup pose, which no clip shows and the impostor box does not cover (GitHub #542: 隐现's Back model
    // stands 900 units to the right of its feet in the setup pose)
    if (!this.frozen || !this._posed) {
      try {
        this.spine.update(this.frozen ? 0 : dt);
        this._posed = true;               // (a first update that threw is tried again: no setup pose left on screen)
      } catch { /* a broken skeleton must not stop the frame */ }
    }
    if (this.clipped && !this.clipOn) this._eyeMaskFallback();
    this._applied = true;
    this._appliedTint = this.spine.tint;
  }

  /**
   * The eyelids without the stencil masks (GitHub #177; PR #384 by @Convey123, re-implemented). On this roster the
   * clipping attachments are eyelids: the polygon is the eye's opening and the eyeball / eye-white meshes drawn after
   * it are clipped to it, so a closing eye (a blink, a knock-down) is hidden by the mask, not by the art. The masks
   * are off on a crowded field or below high quality (render/app.js pickClipping), and the eyeballs showed through
   * the closed lids (佩佩, 仇白, 隐德来希, 琳琅诗怀雅 …). While they are off, every slot a clip covers — walked in draw
   * order from the clipping slot to its endSlot, with the attachments in force (any skin), as pixi-spine does — is
   * hidden for the frame when the clip would cut most of it (clipHides: less than a quarter of its drawn area inside the
   * polygon, or less than half with its centre outside; GitHub #647 — 纯烬艾雅法拉's eyeballs are regions, never measured
   * before, and her lids close to a slit through their centres) [ASSUMED: all or nothing per slot, an approximation of
   * the mask's cut]. pixi-spine shows every attached slot container again on each update.
   */
  _eyeMaskFallback() {
    const sp = this.spine, skel = sp && sp.skeleton, boxes = sp && sp.slotContainers;
    if (!skel || !Array.isArray(skel.drawOrder) || !boxes) return;
    this._showClipHidden();   // undo the last pass (a pixi-spine update re-shows them anyway; a frozen one does not)
    try {
      const buf = this._clipBuf || (this._clipBuf = { v: new Float32Array(64), poly: new Float32Array(16), w: new Float32Array(6), a: new Float64Array(256), b: new Float64Array(256) });
      let pn = -1, end = null;   // pn: points of the clip in force (−1: none; < 3: degenerate, hides nothing)
      for (const slot of skel.drawOrder) {
        const att = typeof slot.getAttachment === 'function' ? slot.getAttachment() : slot.attachment;
        if (isClip(att)) {
          const n = att.worldVerticesLength | 0;
          if (buf.poly.length < n) buf.poly = new Float32Array(n);
          if (n >= 6) att.computeWorldVertices(slot, 0, n, buf.poly, 0, 2);
          pn = n >> 1;
          end = att.endSlot && att.endSlot !== slot.data ? att.endSlot : null;
          continue;
        }
        if (pn < 0) continue;
        const box = boxes[slot.data.index];
        if (pn >= 3 && att && box && clipHides(slot, att, buf, buf.poly, pn)) {
          box.visible = false;
          this._clipHidden.add(slot.data.index);
        }
        if (end && slot.data === end) { pn = -1; end = null; }
      }
    } catch { /* an unknown runtime shape must never stop the frame */ }
  }

  /** Show the slot containers the fallback hid (those still drawing an attachment). */
  _showClipHidden() {
    if (!this._clipHidden.size) return;
    const slots = this.spine?.skeleton?.slots, boxes = this.spine?.slotContainers;
    for (const i of this._clipHidden) {
      const slot = slots && slots[i];
      if (boxes && boxes[i] && slot && (typeof slot.getAttachment === 'function' ? slot.getAttachment() : slot.attachment)) boxes[i].visible = true;
    }
    this._clipHidden.clear();
  }

  /**
   * Skeleton-space bounds of clips `names` ("clip bounds" above; render/units.js _impBox): a Map name → rect (null: draws
   * nothing / no such clip; false: its sampling threw, not measurable) once every clip is sampled; null while some still
   * wait — they are queued here and render/app.js samples them (stepClipBounds); false when this runtime cannot be posed
   * off-screen (a test double). The actor counts as a user of its skeleton's record until it is destroyed.
   * @param {string[]} names
   */
  clipBounds(names) {
    const sp = this.spine;
    const data = sp && sp.spineData;
    if (!data) return false;
    let rec = boundsOf.get(data);
    if (!rec || names.some((n) => !rec.rects.has(n))) rec = requestClipBounds(data, sp.skeleton && sp.skeleton.constructor, names);
    if (rec.failed) return false;
    if (this._bounds !== rec) {
      if (this._bounds) useBounds(this._bounds, -1);
      this._bounds = rec;
      useBounds(rec, 1);
    }
    const clips = new Map();
    for (const n of names) {
      if (!rec.rects.has(n)) return null;
      clips.set(n, rec.rects.get(n));
    }
    return clips;
  }

  /**
   * PIXI texture of a named attachment of a slot of this model (null without one) — the official effect art a kit
   * attaches at runtime: 魔王's three 「微尘」 live in the slots `C_Eff_Moire_B` / `B2` / `B3` (all sharing the region
   * `C_Eff_Moire_B`), but every animation leaves those slots empty, so render/motes.js draws them itself and needs the
   * region. The texture is cached per (slot, attachment).
   * @param {string} slotName e.g. 'C_Eff_Moire_B'
   * @param {string} attachmentName e.g. 'C_Eff_Moire_B'
   * @returns {any} a PIXI Texture, or null (no such slot / attachment, no region, no PIXI)
   */
  effectTexture(slotName, attachmentName) {
    const key = `${slotName}|${attachmentName}`;
    if (this._effectTex?.has(key)) return this._effectTex.get(key);
    const out = attachmentTexture(this.spine?.spineData, slotName, attachmentName, globalThis.PIXI);
    (this._effectTex || (this._effectTex = new Map())).set(key, out);
    return out;
  }

  /** Model height in skeleton units (setup-pose bounds, else a chibi default). */
  get height() {
    const b = this.entry.bounds;
    if (b && Number.isFinite(b.height) && b.height > 20) return Math.min(b.height, 900);
    return 380;
  }

  destroy() {
    if (this._bounds) { useBounds(this._bounds, -1); this._bounds = null; }   // the last user gone: its queue entry goes
    try { this.spine.destroy({ children: true, texture: false, baseTexture: false }); } catch { /* ignore */ }
    this.spine = null;
  }
}
