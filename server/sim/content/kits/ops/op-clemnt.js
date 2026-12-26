// 克莱门莎 (char_4231_clemnt), 本源近卫. Official CN tables 2026-10-08 (client 2.7.81),
// PRTS 克莱门莎, 2026-10-09: all skills at ranks 4/7 and both potential-sensitive talents.
// https://prts.wiki/w/克莱门莎 . No module was released with her.
// S2's cabin follows the PRTS 备注 as read on 2026-12-03 (§37.435): who boards (no teleport immunity, not vanished, no
// 自缚, no 放逐 immunity, not a 巨型单位, current weight ≤ the load left — 8 at launch, lowered by each rider's weight),
// 放逐 = 无法行动 + 无敌 + 不可阻挡 (PRTS 异常效果 ISOLATE), only a rider "behind" the cabin is moved onto it, and the stop
// 0.4 tiles before an impassable edge. Still [ASSUMED]: the carriage updates once per sim tick, the vortex ends with the
// skill, a released rider gives back exactly the load it took, launched shots survive skill end.
// These pending confirmations are listed in DESIGN §28.1; keep each assumption local to this kit.
// 方舟测评#77 (BV1CcWA6kEk2) frame charts (§37.520): S2 (5:41) — a 17-frame 前摇, the 黄条 on frame 18, the cabin out on 19 and
// at its farthest on 65, the 放逐 over on 67, the skill hits from 73 every 18 frames, the vortex first on 105 then every 30:
// a 前摇 (skills.js SkillSpec `windup`) of 18 frames — the SP spent at the cast, the 黄条, the cabin and the ASPD from frame
// 18 — and the vortex's first damage 40 frames after the cabin stops (65 → 105), then every 30 frames. S3 (8:38) — a 5-frame
// 前摇, the bullets on frame 6, the first hit on 22, a bombardment every 31 frames after the burst: the bullets from frame 6 (`windup` 6
// frames) and a bombardment's three blasts 31 frames apart, the first 31 frames after the lock [ASSUMED: "爆条后每31帧" read
// from the burst; until round 115 it was 0.5 s, then two more 1 s apart, with no evidence]. The rider moves from the 黄条
// (frame 18, the chart's cabin one frame later) and the first attacks come as the engine makes them (ally attacks have no
// wind-up here).

import { num, talentBb, skillRec, up } from '../shared/tier1.js';
import { absoluteRangeKeys, canTargetEnemy } from '../../../targeting.js';
import { bodyInKeys } from '../../../body.js';
import { dirVec } from '../../../dir.js';
import { COLS } from '../../../constants.js';
import { hasHp } from '../../../attack.js';

const S1 = 'skchr_clemnt_1', S2 = 'skchr_clemnt_2', S3 = 'skchr_clemnt_3';
const GROUND = Object.freeze({ canHitFly: false, groundOnly: true });
const AIR = Object.freeze({ canHitFly: true });
const SPEED = 2, DISTANCE = 3, CATCH_HALF = 0.55, VORTEX_RADIUS = 1.5;
const SPLASH_RADIUS = 1.1; // PRTS 2026-10-10: collision test (foesInColliderRadius); four secondary targets take 100% ATK.
/** S2 / S3 前摇 (header): the 黄条 on frame 18 / 6 of the cast. */
export const S2_WINDUP = 18 / 30;
export const S3_WINDUP = 6 / 30;
/** S2's vortex: its first damage 40 frames after the cabin stops (方舟测评#77: 65 → 105), then every 1 s. */
export const VORTEX_FIRST = 40 / 30;
/** S3: a bombardment's blasts 31 frames apart, the first 31 frames after the lock (header). */
export const BOMB_EVERY = 31 / 30;
const CAST = 'clemnt:cast', CARRY = 'clemnt:carry:';
const skillBb = (raw, id) => skillRec(raw, id)?.bb ?? {};
const tile = (u) => [Math.round(u.y), Math.round(u.x)];
const immunity = (e) => e.def?.raw?.stats?.otherImmunities ?? [];
// PRTS S2 备注: a rider has none of 免疫传送(黍) / 免疫传送(余) / 免疫传送(克莱门莎), is not vanished (the callers' `hidden`), holds
// no 自缚 and no 放逐 immunity and is "非巨型单位" — an enemy with a hit rectangle (body.js `hitArea`). The last rule stands
// on its own: a 失重 假想敌：械 (weight 9 − 1) fitted the 8 load and rode the cabin (owner's match, 2026-12-03). Explicit
// normalized immunity flags of custom data count too.
const cannotCarry = (e) => !!e.hitArea || e.s.flags.selfBound || e.def?.immune?.has('exile') || e.def?.immune?.has('teleport')
  || immunity(e).some((s) => /teleport|transmit|exile/i.test(String(s)));

/** The cabin's 1.1 × 1.1 collision square (a 巨型单位 never rides, so the enemy's position decides). */
function touches(e, x, y) {
  return Math.abs(e.x - x) <= CATCH_HALF + 1e-9 && Math.abs(e.y - y) <= CATCH_HALF + 1e-9;
}

export default {
  char_4231_clemnt: (bb, raw) => {
    const t0 = talentBb(raw, 0), t1 = talentBb(raw, 1);
    const b1 = skillBb(raw, S1), b2 = skillBb(raw, S2), b3 = skillBb(raw, S3);
    const rider = ({ battle, unit, target, dealt }, ratio) => {
      if (dealt > 0 && hasHp(target)) battle.dealDamage(unit, target, {
        amount: dealt * ratio, type: 'element', element: 'erosion', isSkill: true, tags: ['skill', 'clemnt:rider'],
      });
    };
    const freePassengers = (battle, unit) => {
      const c = unit.mem.clemntCabin;
      if (c) for (const e of c.passengers) battle.removeBuff(e, CARRY + unit.id);
      battle.removeBuff(unit, CAST);
    };
    const finishCabin = (battle, unit, c) => {
      if (c.stopped) return;
      c.stopped = true;
      freePassengers(battle, unit);
      // PRTS: vortex at the cabin's actual stopping position, radius 1.5, can hit air; its first damage VORTEX_FIRST later
      c.tick = 1 - VORTEX_FIRST;
      battle.fx('tide', { x: c.x, y: c.y, r: VORTEX_RADIUS, dur: unit.skill.timeLeft, id: unit.id });
    };
    const startCabin = (battle, unit) => {
      const [dr, dc] = dirVec(unit.dir), [r, col] = tile(unit);
      let distance = DISTANCE;
      for (let d = 1; d <= DISTANCE + 1; d++) {
        const rr = r + dr * d, cc = col + dc * d, t = battle.grid.tile(rr, cc);
        if (!battle.grid.groundPassable(rr, cc) || t.height === 'HIGH' || t.key === 'tile_hole') {
          // [ASSUMED] PRTS's provisional rule: stop 0.4 tiles before the impassable edge.
          distance = Math.min(distance, Math.max(0, d - 0.5 - 0.4)); break;
        }
      }
      const c = unit.mem.clemntCabin = { x: col, y: r, ox: col, oy: r, dr, dc, distance, moved: 0,
        mass: num(b2['attack@max_passenger_mass'], 8), load: new Map(), passengers: [], stopped: false, tick: 0 };
      battle.addBuff(unit, { key: CAST, duration: 10, flags: { disarm: true }, tags: ['skill'] });
      battle.fx('anchor', { x: col + dc * distance, y: r + dr * distance, fromX: col, fromY: r, id: unit.id, dur: distance / SPEED });
      if (distance <= 1e-9) finishCabin(battle, unit, c);
    };
    const tickCabin = (battle, unit, dt) => {
      const c = unit.mem.clemntCabin;
      if (!c || !up(unit)) return;
      if (!c.stopped) {
        c.moved = Math.min(c.distance, c.moved + SPEED * dt);
        c.x = c.ox + c.dc * c.moved; c.y = c.oy + c.dr * c.moved;
        // Release before either boarding limit is checked: an invalid rider occupies neither a slot nor load. PRTS: the
        // 放逐 ends at once when the rider's path to the cabin's tile breaks. [ASSUMED] (PRTS only says each boarding
        // lowers the load by the rider's weight): a released rider gives back the load it took — never its current
        // weight, so a 失重 that ends mid-ride cannot raise the load above its launch value.
        for (let i = c.passengers.length - 1; i >= 0; i--) {
          const e = c.passengers[i], [er, ec] = tile(e);
          if (!e.alive || e.hidden || cannotCarry(e)
            || !battle.grid.findPath(er, ec, Math.round(c.y), Math.round(c.x))) {
            battle.removeBuff(e, CARRY + unit.id);
            c.passengers.splice(i, 1);
            c.mass += c.load.get(e) ?? 0;
            c.load.delete(e);
          }
        }
        const cap = num(b2['attack@max_passenger_cnt'], 15);
        for (const e of battle.enemies) {
          if (c.passengers.length >= cap) break;
          if (!e.alive || !e.deployed || e.hidden || e.isFlying || cannotCarry(e) || c.passengers.includes(e)
            || e.weight > c.mass + 1e-9 || !touches(e, c.x, c.y)) continue;
          const [er, ec] = tile(e);
          if (!battle.grid.findPath(er, ec, Math.round(c.y), Math.round(c.x))) continue;
          c.mass -= e.weight;
          c.load.set(e, e.weight);
          c.passengers.push(e);
          battle._unblock(e);
          // 放逐 = 无法行动 + 无敌 + 不可阻挡 (PRTS 异常效果 ISOLATE): `exile` stops walking, attacks and skills (units.js derives
          // `stun`, no 晕眩 icon); 无敌 is the engine's `invulnerable` + `untargetable` pair ("无法被不同阵营选中", no damage).
          battle.addBuff(e, { key: CARRY + unit.id, flags: { exile: true, noMove: true, invulnerable: true, untargetable: true, unblockable: true },
            source: unit, tags: ['skill'] });
        }
        for (const e of c.passengers) {
          if (!e.findBuff(CARRY + unit.id)) continue;
          // PRTS: only a rider "behind" the cabin — its offset from the cabin projected on the flight direction < 0 — is
          // teleported onto the cabin; one still ahead of it waits where it boarded until the cabin passes.
          if ((e.x - c.x) * c.dc + (e.y - c.y) * c.dr >= 0) continue;
          const fromX = e.x, fromY = e.y;
          e.x = c.x; e.y = c.y;
          if (e.route) e.route.pts = null;
          battle.fx('teleport', { x: e.x, y: e.y, fromX, fromY, id: e.id, src: unit.id });
        }
        if (c.moved >= c.distance - 1e-9) finishCabin(battle, unit, c);
        return;
      }
      const foes = battle.enemiesInRadius(c.x, c.y, VORTEX_RADIUS).filter((e) => canTargetEnemy(unit, e, AIR));
      for (const e of foes) battle.addBuff(e, { key: `clemnt:vortex:${unit.id}`, duration: 0.1,
        mods: { moveMul: 1 + num(b2['attack@move_speed'], -0.7) }, source: unit, tags: ['skill'] });
      c.tick += dt;
      if (c.tick < 1 - 1e-9) return;
      c.tick -= 1;
      for (const e of foes) {
        battle.dealDamage(unit, e, { amount: num(b2['attack@water_element'], 200), type: 'element',
          element: 'erosion', isSkill: true, canDodge: false, tags: ['skill', 'dot', 'clemnt:vortex:erosion'] });
        if (hasHp(e)) battle.dealDamage(unit, e, { amount: unit.s.atk * num(b2['attack@physical_atk_scale']),
          type: 'phys', canDodge: false, isSkill: true, tags: ['skill', 'dot', 'clemnt:vortex'] });
      }
    };
    const bombard = (battle, unit, e, m, skill) => {
      const [r, c] = tile(e), key = r * COLS + c;
      if ((m.tiles.get(key) ?? -1) > battle.time) return false;
      // the tile stays locked for the S3 blackboard's projectile_life_time (3.5 s since CN 2.7.91, 5 s before; the
      // fallback only serves a record without the key)
      m.tiles.set(key, battle.time + num(b3.projectile_life_time, 5));
      const keys = new Set([[r, c], [r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]].map(([rr, cc]) => rr * COLS + cc));
      const atk = unit.s.atk;
      battle.fx('lock', { x: c, y: r, id: e.id, src: unit.id, dur: BOMB_EVERY });
      for (let n = 0; n < 3; n++) battle.after(BOMB_EVERY * (n + 1), () => {
        battle.fx('blast', { x: c, y: r, r: 1.5, id: unit.id });
        for (const t of battle.enemies) {
          if (!canTargetEnemy(unit, t, GROUND) || !bodyInKeys(t, keys)) continue;
          battle.dealDamage(unit, t, { amount: atk * num(b3.s3_atk_scale), type: 'phys', canDodge: false,
            isSkill: true, tags: ['skill', 'clemnt:bomb'] });
          if (hasHp(t)) battle.dealDamage(unit, t, { amount: atk * num(b3.ep_damage_scale), type: 'elemental', element: 'erosion',
            canDodge: false, isSkill: true, tags: ['skill', 'clemnt:bomb'] });
        }
      }, { owner: unit, holdsBattle: true, stopWithSource: true });   // projectile_chr_clemnt_s3 `_stopWhenSourceInvalid`
      skill.ammoLeft--;
      battle.emit('ammoUsed', { unit, left: skill.ammoLeft, skill });
      return true;
    };
    return {
      skills: {
        [S1]: { kind: 'instant', attack: { atkScale: num(b1.atk_scale, 1),
          onHit(c) { rider(c, num(b1.ep_damage_ratio)); } } },
        [S2]: {
          kind: 'duration', windup: S2_WINDUP, mods: { aspd: num(b2.attack_speed) },
          targeting: { rangeGrid: skillRec(raw, S2)?.rangeGrid },
          attack: { atkScale: num(b2['attack@aoe_atk_scale'], 1), groundOnly: true,
            onEachHit({ battle, unit, target, kind, attackId }) {
              if (kind !== 'main' || !target) return;
              // Main victim plus at most four neighbours, never every unit in the radius.
              // [ASSUMED] Ties among splash victims follow the engine's stable spawn order.
              const near = battle.foesInColliderRadius(target.x, target.y, SPLASH_RADIUS)
                .filter((e) => e !== target && canTargetEnemy(unit, e, GROUND))
                .slice(0, Math.max(0, num(b2['attack@max_target'], 5) - 1));
              for (const e of near) battle.dealDamage(unit, e, {
                amount: unit.s.atk * unit.s.atkScaleMul, type: 'phys',
                isAttack: true, isSplash: true, isSkill: true, attackId, tags: ['skill', 'clemnt:splash'],
              });
            } },
          onStart({ battle, unit }) { startCabin(battle, unit); },
          onTick({ battle, unit, dt }) { tickCabin(battle, unit, dt); },
          onEnd({ battle, unit }) { freePassengers(battle, unit); unit.mem.clemntCabin = null; },
        },
        [S3]: {
          kind: 'ammo', windup: S3_WINDUP, ammo: num(b3.trigger_time, 10),
          targeting: { rangeGrid: skillRec(raw, S3)?.rangeGrid, maxTargets: num(b3['attack@max_target'], 3) },
          attack: { atkScale: num(b3['attack@atk_scale'], 1), onHit(c) { rider(c, num(b3['attack@ep_damage_ratio'])); } },
          onAttack(c) { c.noAmmo = true; },
          onStart({ unit }) { unit.mem.clemntBombs = { marks: new Map(), tiles: new Map() }; },
          onTick({ battle, unit, skill }) {
            const m = unit.mem.clemntBombs;
            if (!m || !unit.canAct) return;
            const choices = [];
            for (const [e, until] of m.marks) {
              if (until < battle.time - 1e-9 || !e.alive || e.hidden) { m.marks.delete(e); continue; }
              if (canTargetEnemy(unit, e, GROUND)) choices.push(e);
            }
            const dist2 = (e) => { const dx = e.x - unit.x, dy = e.y - unit.y; return dx * dx + dy * dy; };
            choices.sort((a, b) => dist2(a) - dist2(b) || a.spawnSeq - b.spawnSeq);
            for (const e of choices) if (bombard(battle, unit, e, m, skill)) { m.marks.delete(e); break; }
            if (skill.ammoLeft <= 0) skill.end('ammo');
          },
          onEnd({ unit }) { unit.mem.clemntBombs = null; },
        },
      },
      talents: [
        { install(battle, unit) { // 生死定夺: ATK scale BEFORE DEF, per physical damage instance.
          battle.on('hit', ({ source, target, dmg }) => {
            if (source !== unit || dmg.type !== 'phys' || !target || target.side !== 'enemy') return;
            const chance = target.s.def < target.base.def ? num(t0.prob_special) : num(t0.prob_normal);
            if (battle.rng() < chance) dmg.amount *= num(t0.t1_atk_scale, 1);
          }, { owner: unit });
        } },
        { install(battle, unit) { // 习得性防御: source tile in forward half-plane, plus every enemy she blocks.
          battle.on('hit', ({ source, target, dmg }) => {
            if (target !== unit || !source || (dmg.type !== 'phys' && dmg.type !== 'arts')) return;
            const [dr, dc] = dirVec(unit.dir), [r, c] = tile(source);
            if (source.blockedBy !== unit && (r - unit.tileR) * dr + (c - unit.tileC) * dc < 0) return;
            const sea = source.def?.tags?.includes('seamonster');
            dmg.mul *= 1 - num(sea ? t1.damage_resistance_seamonster : t1.damage_resistance_normal);
          }, { owner: unit });
        } },
      ],
      install(battle, unit) {
        if (unit.skill?.id === S2) {
          // Maintainer 2026-10-10 (#467): follow Chen S3 automation. The vortex hits air while normal attacks do not.
          // [ASSUMED] No mode footage establishes a separate auto-cast shape for this new operator; use the expanded
          // skill attack grid with permanent extensions, retaining shared operation cooldown/control checks.
          unit.skill.addTriggerRange(() => [{
            keys: absoluteRangeKeys(skillRec(raw, S2)?.rangeGrid, unit.tileR, unit.tileC, unit.dir, unit.s.baseRangeExtend || 0),
            profile: AIR,
          }]);
        }
        battle.on('elementBurst', ({ target, element }) => {
          if (element !== 'erosion' || target?.side !== 'enemy' || !up(unit) || !unit.skill?.active || unit.skill.id !== S3
            || !canTargetEnemy(unit, target, GROUND)) return;
          unit.mem.clemntBombs?.marks.set(target, battle.time + num(b3.ep_break_duration, 1));
        }, { owner: unit });
      },
    };
  },
};
