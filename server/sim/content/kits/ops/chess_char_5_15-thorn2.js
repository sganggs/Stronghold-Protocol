// server/sim/content/kits/ops/chess_char_5_15-thorn2.js — 引星棘刺 (char_1039_thorn2) kit, tier 5.
// Conventions of the tier-5 kits: ../shared/tier5.js; kit contract and rules: ../README.md.

import { COLS } from '../../../constants.js';
import { bodyTileReach } from '../../../body.js';
import { sortEnemyTargets } from '../../../targeting.js';
import { toLocal } from '../../../dir.js';
import {
  AURA_IV, AURA_DUR, RING1, num, on, talent, talentRec, traitBb, skillGrid, maxCharges, mods, dist, isOp, selectedId, lazySkills,
  instantKind, whileOn, permBuff,
} from '../shared/tier5.js';
import { hypot } from '../../../detmath.js';

function farthestAhead(battle, unit) {
  let best = null, farthest = 0;
  for (const k of unit.rangeKeys || []) {
    const y = Math.floor(k / COLS), x = k % COLS;
    const [lat, d] = toLocal(y - unit.tileR, x - unit.tileC, unit.dir);
    if (lat === 0 && d > farthest && battle.grid.inRect(y, x)) {
      best = { x, y };
      farthest = d;
    }
  }
  return best;
}

// PRTS S3 notes: the outermost landing points enclose one area per cast. Ignore interior and collinear points.
const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
function seaBoundary(points) {
  const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y)
    .filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
  if (sorted.length <= 2) return sorted;
  function half(vertices) {
    const hull = [];
    for (const p of vertices) {
      while (hull.length >= 2 && cross(hull.at(-2), hull.at(-1), p) <= 0) hull.pop(); // loop-cap: each point is pushed once, popped at most once
      hull.push(p);
    }
    hull.pop(); // the other half starts with this endpoint
    return hull;
  }
  return half(sorted).concat(half(sorted.reverse()));
}

function insideSea(boundary, p) {
  const [a, b] = boundary;
  // one landing point (a single operator, the 视界 unit on it or none): the disc every sea draws (RING1) [ASSUMED] — an
  // exact point hit only an enemy standing on that very spot
  if (!b) return hypot(p.x - a.x, p.y - a.y) <= RING1;
  // PRTS: a line is 0.65 tiles wide; each edge of a polygon shifts outwards by 0.325.
  const margin = 0.325;
  if (boundary.length === 2) {
    // [ASSUMED] The strip ends flush with the two landing points.
    const dx = b.x - a.x, dy = b.y - a.y;
    const along = (p.x - a.x) * dx + (p.y - a.y) * dy;
    return along >= 0 && along <= dx * dx + dy * dy && Math.abs(cross(a, b, p)) <= margin * hypot(dx, dy);
  }
  return boundary.every((v, i) => {
    const next = boundary[(i + 1) % boundary.length];
    return cross(v, next, p) >= -margin * hypot(next.x - v.x, next.y - v.y);
  });
}

/** Straight-road length through each tile (max of the horizontal and vertical runs of ground-passable tiles). */
const ROAD_CACHE = new WeakMap();
function straightRun(battle, r, c) {
  let m = ROAD_CACHE.get(battle);
  if (!m) {
    m = new Map();
    const g = battle.grid, R = battle.rect;
    const pass = (rr, cc) => g.groundPassable(rr, cc, true);
    for (let rr = R.r0; rr <= R.r1; rr++) {
      for (let cc = R.c0; cc <= R.c1; cc++) {
        if (!pass(rr, cc)) continue;
        let h = 1, v = 1;
        for (let k = cc - 1; k >= R.c0 && pass(rr, k); k--) h++;
        for (let k = cc + 1; k <= R.c1 && pass(rr, k); k++) h++;
        for (let k = rr - 1; k >= R.r0 && pass(k, cc); k--) v++;
        for (let k = rr + 1; k <= R.r1 && pass(k, cc); k++) v++;
        m.set(rr * COLS + cc, Math.max(h, v));
      }
    }
    ROAD_CACHE.set(battle, m);
  }
  return m.get(r * COLS + c) ?? 0;
}

/**
 * Her S1 / S3 throws (§37.520): 方舟测评#49 (BV14uqvY5ESv) 7:26 「该技能持续19秒，投掷阻回等于自身攻击间隔，为43帧」, 17:36 「配合攻速提升
 * 带来的阻回下降，可以实现一秒双丢」 — a cast clip as long as her attack interval at the cast (skills.js SkillSpec `cast`): no
 * attack, no other cast and no SP until it ends. The unit leaves her hand on the clip's strike frame, its target chosen then
 * (the client's skchr_thorn2_1 / _3: `_waitForAttackEvent`, `_selectTargetTiming` 1; Skill strikes on frame 18, Skill_3_Loop on
 * 21; §37.547 — at the cast before). S2 (the shop's skill) has no such line and stays a moment.
 */
const throwCast = (frame) => Object.freeze({ time: ({ unit }) => unit.s.interval, hit: ({ unit }) => Math.min(frame / 30, unit.s.interval) });
export const S1_THROW = throwCast(18), S3_THROW = throwCast(21);

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 引星棘刺 — S2 解构涌潮 (instant / 2 charges elite): throws an alchemy unit at the target: for 12/15 s ground enemies
  // around it get healing ×0.5, take 120/140 % ATK arts per second, allies recover 12/15 % ATK per second; the unit drifts
  // along the throw direction and its radius grows. T1 心相: ATK +10 %, +3 s when another op is in range.
  // T2 视界: double ASPD on long roads. ALC-X grants SP while a skill unit is out. ALC-Y also doubles 视界 near
  // its deployment unit, which can become a vertex of S3, and boosts the cached ATK of its throws.
  // S1 度算浪波 (instant): an alchemy unit thrown at the ally in her range with the lowest HP ratio: for
  // projectile_delay_time s (+3 s 心相) allies on the landing tile and the 8 around it get DEF +def and recover
  // hp_recovery_per_sec_ratio × ATK per second. The recovery of S1 / S2 ("每秒回复/恢复相当于攻击力…的生命") is 生命回复速度,
  // an hpRegen buff per alchemy unit set at each 1 s pulse until the next — the wording and blackboard key of 锡人 S2, whose
  // PRTS 备注 says "生命恢复的提供方式为增加目标的“生命回复速度”属性，不受治疗加成和禁疗影响" (the only other 炼金师): 不屈者 and
  // 禁疗 units recover too (community report: 炼金单元无法给不屈者等禁疗的干员提供生命恢复; it was a heal up to 0.2.1).
  // S3 “我的海疆”: passive — her range is the skill range; active
  // (instant) — alchemy units on the max_target_token operators with the lowest block count: for projectile_delay_time s
  // the enemies around each of them (RING1, following it) get ATK/DEF/RES −, one strongest instance (不叠加), and take
  // atk_scale × ATK arts per second, everything ramping +per_interval each `interval` s up to max_stack_cnt steps.
  chess_char_5_15_a: (bb, chess, def) => {
    const t0 = talent(chess, 0), t1 = talent(chess, 1), tm = talent(chess, -1);
    const throwScale = num(traitBb(chess).atk_up);
    const upgradedVision = talentRec(chess, 1)?.fromModule;
    // ALC-Y boosts cached ATK only. Other loadouts keep their existing live-ATK settlement.
    const throwAtk = (unit) => throwScale > 0 ? unit.s.atk * throwScale : undefined;
    function pulseDamage(battle, unit, target, z, scale, tag) {
      const amount = (z.atk ?? unit.s.atk) * scale;
      const hit = { amount, type: 'arts', isSkill: true, tags: ['skill', tag] };
      if (throwScale > 0) {
        // the ATK of the throw (「不受投出后攻击力变动影响」): precomputed, so no calculation event re-derives it from her live
        // ATK; still her damage — her damage-dealt multipliers, RES ignore and "damage dealt by" hooks apply, as on the
        // other modules' pulses (a source-less hit dropped them; PR #1041 review, §37.449)
        battle.dealDamage({ ...hit, source: unit, credit: unit, target, calculation: 'precomputed' });
      } else {
        battle.dealDamage(unit, target, hit);
      }
    }
    const sid = selectedId(chess, def);
    const baseDur = num(bb.projectile_delay_time, num(bb.remaining_time, 12));
    const r0 = num(bb.projectile_range, 1.1), grow = num(bb.value), speed = num(bb.projectile_move_speed);
    const healMul = Math.max(0, num(bb.heal_scale, 1));
    const regenMul = Math.max(0, 1 + num(bb.hp_recovery_per_sec, 0)); // the flat and max-HP-ratio keys are both −0.5 in data
    const extend = (battle, unit) => (battle.alliesInGrid(unit).some((a) => a !== unit && isOp(a)) ? Math.min(num(t0.projectile_extend), num(t0.projectile_extend_max, Infinity)) : 0);
    // S3 ramp: value after `steps` intervals, clamped towards the max ("效果逐渐提升…15秒后达到最大")
    const ramp = (base, per, max, steps) => {
      const v = num(base) + num(per) * steps;
      return num(max) < num(base) ? Math.max(num(max), v) : Math.min(num(max, v), v);
    };
    /** One tick (AURA_IV) of an S1 guard zone / S3 sea zone. */
    const tickSpecial = (battle, unit, z, seaHits) => {
      if (z.type === 'guard') {
        const inZone = (a) => Math.abs(a.tileR - z.r) <= 1 && Math.abs(a.tileC - z.c) <= 1;
        const allies = battle.alliesFor(unit).filter(inZone);
        // one DEF buff per alchemy unit, so two units on one ally add up (+60 +60; PRTS 度算浪波 备注 「效果均可叠加」,
        // GitHub #388 — one shared key let the last unit's buff replace the other's)
        z.defKey ??= `thorn2:bastion:${unit.id}:${unit.mem.bastionSeq = (unit.mem.bastionSeq ?? 0) + 1}`;
        for (const a of allies) battle.addBuff(a, { key: z.defKey, duration: AURA_DUR, mods: mods({ defFlat: num(bb.def) }) });
        if (z.acc >= 1 - 1e-9) {
          z.acc -= 1;
          const regen = (z.atk ?? unit.s.atk) * num(bb.hp_recovery_per_sec_ratio);   // 生命回复速度 (see the header)
          if (regen > 0) for (const a of allies) battle.addBuff(a, { key: z.key, duration: 1 + 2 * battle.dt, source: unit, mods: { hpRegen: regen } });
        }
        return;
      }
      // sea: follows its operator while it stands on the field; the first burn lands with the unit, then one per
      // `interval` (so the 15th step — the max — is reached 15 s after the throw, for the debuff and the damage alike)
      if (z.anchor && z.anchor.alive && z.anchor.deployed) { z.x = z.anchor.x; z.y = z.anchor.y; }
      const iv = Math.max(0.1, num(bb.interval, 1));
      const steps = Math.min(Math.max(0, num(bb.max_stack_cnt, 15)), Math.floor((z.t - AURA_IV + 1e-9) / iv));
      const foes = z.boundary
        ? battle.foesInRadius(z.x, z.y, Infinity).filter(e => insideSea(z.boundary, e)
          || (e.blockedBy && e.blockedBy.kind !== 'device' && insideSea(z.boundary, e.blockedBy)))
        : battle.foesInRadius(z.x, z.y, RING1);
      for (const e of foes) seaHits.set(e, Math.max(seaHits.get(e) ?? -1, steps));
      if (z.acc >= iv - 1e-9) {
        z.acc -= iv;
        const scale = ramp(bb.atk_scale, bb.atk_scale_per_interval, bb.max_atk_scale, steps);
        z.burn = { foes, scale }; // dealt after the debuffs of this tick are on
      }
    };
    return {
      skills: lazySkills({
        skchr_thorn2_1: () => ({
          kind: instantKind(chess, def),
          cast: S1_THROW,
          // an AUTO skill (skill_table 自动触发) that throws at an ally: it fires as soon as its SP is full, with or
          // without an enemy — the basic DEFAULT rule waited for an attack, so with no enemy around it sat at 7/7
          // (GitHub #124 「引星棘刺一技能不会在满技力时自动释放」)
          trigger: { rule: 'SP_FULL' },
          onCast({ battle, unit }) {
            // PRTS 备注 「※优先选择生命比例最低>最晚部署的我方单位（不含装置职业单位）」: the lowest HP ratio, a tie to the
            // latest deployment (alliesInGrid has no devices); until 0.2.2 a tie went to more blocking, then the nearer
            const t = battle.alliesInGrid(unit).filter((a) => a.hp > 0).sort((a, b) => a.hpRatio - b.hpRatio || b.deploySeq - a.deploySeq || a.id - b.id)[0];
            if (!t) return;
            const key = `thorn2:guard:${unit.id}:${unit.mem.zoneSeq = (unit.mem.zoneSeq ?? 0) + 1}`;   // its regen buff ("效果均可叠加")
            const z = { type: 'guard', atk: throwAtk(unit), r: t.tileR, c: t.tileC, x: t.x, y: t.y, t: 0, acc: 0, dur: num(bb.projectile_delay_time, 6) + extend(battle, unit), key };
            (unit.mem.zones ??= []).push(z);
            battle.fx('zone', { x: z.x, y: z.y, id: unit.id, r: RING1, duration: z.dur });
          },
        }),
        skchr_thorn2_3: () => ({
          kind: instantKind(chess, def),
          cast: S3_THROW,
          onCast({ battle, unit }) {
            const ops = battle.allies(unit.ownerId).filter((a) => isOp(a) && a.hp > 0)
              .sort((a, b) => a.s.blockCnt - b.s.blockCnt
                || (upgradedVision ? b.deploySeq - a.deploySeq : dist(a, unit) - dist(b, unit)) || a.id - b.id)
              .slice(0, Math.max(1, num(bb.max_target_token, 3)));
            const dur = num(bb.projectile_delay_time, 19) + extend(battle, unit);
            const acc = Math.max(0.1, num(bb.interval, 1)) - AURA_IV;
            if (upgradedVision && ops.length) {
              const points = ops.map(a => ({ x: a.x, y: a.y }));
              const visionAnchor = unit.mem.visionAnchor;
              if (visionAnchor) points.push(visionAnchor);
              // Each cast retains its own landing points until it expires, including a special unit left behind.
              const boundary = seaBoundary(points);
              (unit.mem.zones ??= []).push({ type: 'sea', boundary, visionAnchor, atk: throwAtk(unit), x: unit.x, y: unit.y, t: 0, acc, dur });
              for (const p of points) battle.fx('zone', { x: p.x, y: p.y, id: unit.id, r: RING1, duration: dur });
              return;
            }
            for (const a of ops) {
              (unit.mem.zones ??= []).push({ type: 'sea', anchor: a, atk: throwAtk(unit), x: a.x, y: a.y, t: 0, acc, dur });
              battle.fx('zone', { x: a.x, y: a.y, id: unit.id, r: RING1, duration: dur });
            }
          },
        }),
      }),
      skill: {
        kind: maxCharges(chess, def) > 1 ? 'charges' : 'instant',
        // 白铁's 铁钳号·原型机 (a registered ally target) is a target like an enemy when no enemy is in her range — the owner's
        // rule of 2026-10-08: the unit lands on it and its pulses hit it (cancelled by its kit) [ASSUMED] (skills.js allyTargetsOk)
        allyTargets: true,
        cast: 'client',   // the throw on the clip's strike frame, at whoever is there then (§37.548)
        onCast({ battle, unit }) {
          const list = battle.enemiesInKeys(unit.rangeKeys, unit, unit.profile);
          sortEnemyTargets(battle, unit, list, null);
          const t = list.find((e) => !e.isFlying) ?? list[0] ?? battle.allyTargetsInKeys(unit.rangeKeys, unit)[0] ?? farthestAhead(battle, unit);
          if (!t) return;
          const extra = battle.alliesInGrid(unit).some((a) => a !== unit && isOp(a)) ? Math.min(num(t0.projectile_extend), num(t0.projectile_extend_max, Infinity)) : 0;
          // it drifts away from her deployment tile ("移动方向始终为远离棘刺部署位置中心的方向")
          const dx = t.x - unit.x, dy = t.y - unit.y, len = hypot(dx, dy) || 1;
          // `key`: the fx re-sent every second as the unit drifts and grows is this one zone — the client updates it in
          // place instead of stacking a new layer each second (render/fx/zones.js; community report of 2026-10-06)
          const key = `thorn2:${unit.id}:${unit.mem.zoneSeq = (unit.mem.zoneSeq ?? 0) + 1}`;
          const z = { atk: throwAtk(unit), x: t.x, y: t.y, vx: (dx / len) * speed, vy: (dy / len) * speed, t: 0, acc: 0, dur: baseDur + extra, key };
          (unit.mem.zones ??= []).push(z);
          battle.fx('zone', { x: z.x, y: z.y, id: unit.id, r: r0, duration: z.dur, key });
        },
      },
      talents: [
        { install(battle, unit) { permBuff(battle, unit, 'thorn2:mind', { atkPct: num(t0.atk) }); } },
        { install(battle, unit) { // 视界
          const cnt = num(t1.cnt, 6);
          const ally = num(t1.attack_speed_ally), allyX = num(t1.attack_speed_ally_extra), foe = num(t1.attack_speed_enemy), foeX = num(t1.attack_speed_enemy_extra);
          if (upgradedVision) {
            battle.on('deploy', ({ unit: deployed }) => {
              if (deployed !== unit) return;
              // Tested in-game: with no forward tile inside the field, the special unit lands on the caster's tile.
              unit.mem.visionAnchor = farthestAhead(battle, unit) ?? { x: unit.tileC, y: unit.tileR };
            }, { owner: unit });
            battle.on('death', ({ unit: departed }) => {
              if (departed !== unit) return;
              unit.mem.visionAnchor = null; // an active S3 keeps its own copy
              for (const u of [...battle.allyUnits, ...battle.enemies]) {
                const buff = u.findBuff('thorn2:vision');
                if (buff?.source === unit) battle.removeBuff(u, buff);
              }
            }, { owner: unit });
          }
          function applyVision(target, r, c, base, extra) {
            const nearAnchor = p => p && bodyTileReach(target, p.y, p.x) <= 1;
            // [ASSUMED] On an early redeploy, a special unit retained by a previous S3 still counts for 视界.
            const doubled = straightRun(battle, r, c) >= cnt || (upgradedVision && (nearAnchor(unit.mem.visionAnchor)
              || unit.mem.zones?.some(z => z.visionAnchor !== unit.mem.visionAnchor && nearAnchor(z.visionAnchor))));
            const v = base + (doubled ? extra : 0);
            const old = target.findBuff('thorn2:vision');
            if (old?.source && old.source !== unit && Math.abs(old.mods.aspd) > Math.abs(v)) return;
            if (v) battle.addBuff(target, { key: 'thorn2:vision', source: upgradedVision ? unit : null, duration: AURA_DUR, mods: { aspd: v } });
          }
          whileOn(battle, unit, AURA_IV, () => {
            for (const a of battle.alliesFor(unit)) applyVision(a, a.tileR, a.tileC, ally, allyX);
            for (const e of battle.enemies) {
              if (!e.alive || e.hidden) continue;
              applyVision(e, Math.round(e.y), Math.round(e.x), foe, foeX);
            }
          });
        } },
      ],
      install(battle, unit) {
        const sp = num(tm.sp_recovery_per_sec);
        if (sid === 'skchr_thorn2_3') { // S3 被动效果：攻击范围扩大 (her own range, so also the DEFAULT trigger range)
          const g = skillGrid(chess, def);
          if (g) { unit.rangeGrid = g; battle.refreshRange(unit); }
        }
        // An ALC-Y throw keeps pulsing even if the caster permanently leaves the field.
        battle.every(AURA_IV, (_battle, timer) => {
          const zones = unit.mem.zones;
          if (!zones?.length) {
            if (unit.removed) timer.cancel();
            return;
          }
          const R = battle.rect;
          const seaHits = new Map();
          for (const z of zones) {
            z.t += AURA_IV;
            z.acc += AURA_IV;
            if (z.type) { tickSpecial(battle, unit, z, seaHits); continue; }
            z.x = Math.max(R.c0, Math.min(R.c1, z.x + z.vx * AURA_IV));
            z.y = Math.max(R.r0, Math.min(R.r1, z.y + z.vy * AURA_IV));
            const r = r0 + grow * z.t;
            const foes = battle.foesInRadius(z.x, z.y, r).filter((e) => !e.isFlying);
            // 受到的治疗和回复效果降低50%: heals ×heal_scale and 生命回复速度 ×(1 + hp_recovery_per_sec); one buff per zone, so
            // overlapping zones multiply (PRTS S2 备注 「其中治疗/回复降低效果乘算叠加」 — round 107 kit audit: one shared key, no 回复 cut)
            for (const e of foes) battle.addBuff(e, { key: `thorn2:rot:${z.key}`, duration: AURA_DUR, mods: { healingTakenMul: healMul, hpRegenMul: regenMul } });
            if (z.acc >= 1 - 1e-9) {
              z.acc -= 1;
              for (const e of foes) pulseDamage(battle, unit, e, z, num(bb.atk_scale), 'alchemy');
              // (白铁's 铁钳号 too, like a ground enemy — its kit cancels the hit)
              for (const a of battle.allyTargetsInRadius(z.x, z.y, r, unit)) pulseDamage(battle, unit, a, z, num(bb.atk_scale), 'alchemy');
              const regen = (z.atk ?? unit.s.atk) * num(bb.hp_recovery_per_sec_ratio_chr);   // 生命回复速度 (see the header)
              if (regen > 0) {
                for (const a of battle.alliesInRadius(z.x, z.y, r, null)) {
                  if (battle.allySelectable(a, unit)) battle.addBuff(a, { key: `${z.key}:regen`, duration: 1 + 2 * battle.dt, source: unit, mods: { hpRegen: regen } });
                }
              }
              battle.fx('zone', { x: z.x, y: z.y, id: unit.id, r, duration: Math.max(0, z.dur - z.t), key: z.key });
            }
          }
          for (const [e, steps] of seaHits) { // S3 debuff: 不叠加 — the strongest zone wins
            if (!e.alive) continue;
            battle.addBuff(e, { key: 'thorn2:sea', duration: AURA_DUR, visible: true, mods: mods({
              atkPct: ramp(bb.atk, bb.atk_per_interval, bb.max_atk, steps),
              defPct: ramp(bb.def, bb.def_per_interval, bb.max_def, steps),
              resMul: 1 + ramp(bb.magic_resistance, bb.magic_resistance_per_interval, bb.max_magic_resistance, steps),
            }) });
          }
          for (const z of zones) {
            if (!z.burn) continue;
            for (const e of z.burn.foes) if (e.alive) pulseDamage(battle, unit, e, z, z.burn.scale, 'mySea');
            z.burn = null;
          }
          unit.mem.zones = zones.filter((z) => z.t < z.dur - 1e-9);
          if (chess?.isGolden && sp > 0 && on(unit) && unit.mem.zones.length) battle.addBuff(unit, { key: 'thorn2:module', duration: AURA_DUR, mods: { spRecoveryFlat: sp } });
        }, { owner: throwScale > 0 ? null : unit });
      },
    };
  },
};
