// server/sim/content/kits/ops/op-morphs.js — 莫菲丝 (char_4152_morphs) 自选 operator kit: 6★ 塑灵术师 (术师).
// An owned-6★ pick of the tier-5 and tier-6 自选 slots on 第三期下半 only (data/versions/act3autochess-v3_1_1).
// Kit contract: ../README.md ("How to add an operator (自选)").
//
// Soulcaster reach (summon on a knock-out, the cap, attacking an enemy her summon blocks) uses the same battle APIs as
// 死芒 (op-necras.js: setExtraRange, spawnToken, a 0.1 s queue). That file is not modified.
//
// Sources: backups units.char_4152_morphs forms 2/1/4/0, 2/60/7/1, 2/60/7/3 (skills, talents, SOC-X 低语时光
// uniequip_002_morphs) and tokens.token_10073_morphs_ghost (卡尔顿: melee arts, block 1, no skill). This pin has no
// morphs prefab or buff template. Full potential is already the form blackboard (owner decision 2026-10-07).
// The mechanics follow the PRTS 莫菲丝 / 卡尔顿 / 异常效果 notes (备注) and 方舟测评#80 (BV1ZEkfzpEUG, frame data), DESIGN
// §37.511:
//   卡尔顿 (PRTS 卡尔顿 备注): 禁疗; attacks and damages sleeping units.
//   T1 卡尔顿一箩筐: an enemy knocked out on her range summons one (cap 4); past the cap one 卡尔顿 is stacked instead —
//     block +1, every attack one more melee arts hit, full HP at once; a stacked one never stacks again. 「重生」 is no new
//     summon: a lethal hit is cancelled and the 卡尔顿 is back at full HP (68 %; always when 莫菲丝 dealt it). A lethal
//     hit on a stacked one that does not roll the rebirth turns it back to a normal 卡尔顿 the same way (降级), also at
//     full HP. A rebirth, a 降级 and a knock-out are each 「击倒」 for S1's count and T2's crash.
//   T2 碰碰撞圆舞曲: the crash is a projectile (speed 3.0) at a random enemy on the 12 tiles around; its DoT does not stack
//     — a second crash restarts it; every damage of a 卡尔顿 and of a crash gives the target one 【圆舞曲】 (her 法穿).
//     A forced knock-out (an operator deployed on the 卡尔顿, S3) crashes twice.
//   S1 群星高高挂: a 49-frame cast (skills.js SkillSpec `cast`), the damage on frame 17; ATK × 500 % × (1 + 0.15 × the
//     stacks spent at the cast); every 卡尔顿 on the range is hit, whoever owns it.
//   S2 闹钟静悄悄: a sleep becomes 噩梦 (PRTS 异常组合 NIGHTMARE: 无法行动 only — not 无敌, blockable), a fixed 6 s, ended
//     early by damage worth 40 % of the max HP the enemy had on entering; no sleep meanwhile. The wake hits radius 1.0
//     at 300 % of the ATK she had when it entered.
//   S3 美梦无尽时: the 4 opening summons from 4 frames after the cast, one every 3 frames; splash radius 1.5.
//
// [ASSUMED] where the sources do not settle a choice — see the markers below.

import { isHpLoss, reserveTransfer } from '../../../attack.js';
import { absoluteRangeKeys } from '../../../targeting.js';
import { bodyInRange } from '../../../body.js';
import { COLS } from '../../../constants.js';
import { num, talentBb, traitBb, skillRec, up } from '../shared/tier1.js';

const CHAR = 'char_4152_morphs';
const S1 = 'skchr_morphs_1';
const S2 = 'skchr_morphs_2';
const S3 = 'skchr_morphs_3';
/** 卡尔顿. Exported so a test can name the token without a second literal. */
export const GHOST = 'token_10073_morphs_ghost';
/** The summon queue steps every 0.1 s: 方舟测评#80 12:16 「在第三帧开始召唤新的召唤物，随后每三帧一次」. */
const QUEUE_EVERY = 0.1;
/**
 * S1 is a cast clip (skills.js SkillSpec `cast`): 方舟测评#80 7:56–8:16 (frame chart: 开技能 0帧 / 出伤 17帧 / 可以回复sp
 * 50帧, 「技能持续49帧（不吃攻速固定为1.63333s）」). The model's Skill_1 is 1.6 s with its OnAttack at 0.533 s.
 */
export const S1_CAST = Object.freeze({ time: 49 / 30, hit: 17 / 30 });
/** T2 crash: PRTS 备注 「随机撞击的索敌范围为周围十二格，弹道飞行速度3.0」. */
const CRASH_SPEED = 3;
const CRASH_STEPS = 2;
/** S3 splash: PRTS 备注 「攻击溅射半径1.5，额外附带一次相同半径的、伤害自己的卡尔顿的独立溅射」. */
const SPLASH_RADIUS = 1.5;
/** S2 wake: PRTS 备注 「伤害效果半径1.0（中点判定，存疑）」. */
const WAKE_RADIUS = 1;
/** 噩梦: PRTS 备注 「噩梦持续时间固定6秒」; 方舟测评#80 9:22 「受到相当于最大生命值百分40的伤害时会惊醒」. */
const NIGHT_TIME = 6;
const NIGHT_WAKE = 0.4;
/** S3 opening summons: 方舟测评#80 11:57 「在12帧进入黄条…在第16帧召唤召唤物，后续每三帧召唤一个」 (the 12: her Skill_3_Begin, §37.550). */
const S3_FIRST = 4 / 30;
const S3_EVERY = 3 / 30;
const STACK_KEY = 'morphs:stack';
const CRASH_KEY = 'morphs:crash';
const NOHEAL_KEY = 'morphs:noheal';

const bbOf = (chess, id) => skillRec(chess, id)?.bb ?? {};
const tileKey = (r, c) => r * COLS + c;
const stateOf = (unit) => unit.mem.morphs ?? (unit.mem.morphs = { queue: [], ghosts: [], s1: 0, s1Cast: 0, timer: null });
const ghostsUp = (unit) => stateOf(unit).ghosts.filter((g) => up(g));
/** Every living 卡尔顿 on the field, whoever owns it (PRTS: S1 / S3 「不检查卡尔顿所属」). */
const allGhosts = (battle) => battle.allyUnits.filter((g) => g.defId === GHOST && up(g));
const ownRange = (unit) => new Set(absoluteRangeKeys(unit.liveRangeGrid ?? unit.rangeGrid ?? [[0, 0]], unit.tileR, unit.tileC, unit.dir, 0));
const nightKey = (unit) => `morphs:nightmare:${unit.id}`;
const nightOf = (e) => e?.buffs?.find((b) => typeof b.key === 'string' && b.key.startsWith('morphs:nightmare')) ?? null;
const isNight = (e) => !!nightOf(e);
const isMorphs = (u) => !!u && u.def?.charId === CHAR;
const stacked = (g) => (g.mem.morphsStacks ?? 0) > 0;

/** Battles whose 噩梦 rules are in place. */
const NIGHT_RULES = new WeakSet();
/**
 * The 噩梦 rules, once per battle and with no owner: the 噩梦 is the enemy's own (buff_table nightmare counts the damage its
 * holder takes and refuses 沉睡; morphs_s_2[nightmare_listener] keeps the ATK on the same unit), so both hold on after 莫菲丝
 * has left the field.
 */
function installNightRules(battle) {
  if (NIGHT_RULES.has(battle)) return;
  NIGHT_RULES.add(battle);
  // a 噩梦 ends early once the damage since its start reaches 40 % of the max HP its holder had then
  battle.on('damaged', (c) => {
    if (!c.source || !c.target || c.target.side !== 'enemy' || !(c.amount > 0) || !c.dmg) return;
    if (c.type === 'element' || isHpLoss(c.dmg)) return;
    const night = nightOf(c.target);
    if (!night || !night.data || night.data.woken) return;
    night.data.taken += c.amount;
    if (night.data.taken < night.data.wakeAt - 1e-9) return;
    night.data.woken = true;
    battle.removeBuff(c.target, night);
    if (c.target.alive) night.data.wake(c.target);
  });
  // no sleep lands meanwhile, so no second 噩梦 (方舟测评#80 9:25)
  battle.on('beforeStatus', (c) => {
    if (c.status === 'sleep' && c.target?.side === 'enemy' && isNight(c.target)) c.cancel = true;
  });
}
const s2On = (unit) => !!(unit.skill && unit.skill.id === S2 && unit.skill.active && up(unit));
const s3On = (unit) => !!(unit.skill && unit.skill.id === S3 && unit.skill.active && up(unit));

export default {
  [CHAR]: (bb, chess) => {
    const t0 = talentBb(chess, 0);
    const t2 = talentBb(chess, 1);
    const traitScale = num(traitBb(chess).atk_scale, 1);
    const b1 = bbOf(chess, S1);
    const b2 = bbOf(chess, S2);
    const b3 = bbOf(chess, S3);
    const s3 = skillRec(chess, S3);
    const baseCap = num(t0.max_token_cnt, 4);
    const blockPer = num(t0.block_cnt, 1);
    const rebirthP = num(t0.spawn_prob);
    const rebirthByHer = num(t0.spawn_prob_morphs, 1);

    /** Cap while a skill that raises it is running. Existing summons stay when the skill ends. */
    const capOf = (unit) => {
      let n = baseCap;
      const sk = unit.skill;
      if (sk && sk.active && sk.id === S2) n += num(b2['talent@skill_token_cnt_add']);
      if (sk && sk.active && sk.id === S3) n += num(b3['talent@skill_token_cnt_add']);
      return n;
    };

    /** Free low melee tiles of her own attack range, enemy tiles first (the 死芒 selector). */
    const spawnTiles = (battle, unit, avoid = null) => {
      const keys = ownRange(unit);
      const free = [];
      const withEnemy = [];
      for (const k of keys) {
        if (avoid != null && k === avoid) continue;
        const r = Math.floor(k / COLS);
        const c = k % COLS;
        if (!battle.grid.inRect(r, c) || battle.isReservedTile(r, c) || !battle.grid.canStand(r, c, { ranged: false })) continue;
        free.push([r, c]);
        if (battle.enemies.some((e) => e.alive && !e.hidden && Math.round(e.y) === r && Math.round(e.x) === c)) withEnemy.push([r, c]);
      }
      return withEnemy.length ? withEnemy : free;
    };
    /** `anywhere`: S2's 噩梦 summon, which PRTS lets land outside her range (「可以召唤在自身的攻击范围外」). */
    const tileOk = (battle, unit, r, c, anywhere = false) => Number.isInteger(r) && Number.isInteger(c) && battle.grid.inRect(r, c)
      && (anywhere || ownRange(unit).has(tileKey(r, c))) && !battle.isReservedTile(r, c) && battle.grid.canStand(r, c, { ranged: false });

    /** Full HP by a write: 卡尔顿 holds 禁疗, and PRTS says 「回复全部生命值」 of a stack, a rebirth and a 降级 alike. */
    const refill = (g) => {
      g.markDirty?.();
      g.hp = g.s.maxHp;
    };

    const makeGhost = (battle, unit, r, c) => {
      const g = battle.spawnToken(unit, GHOST, r, c, { dir: unit.dir, anySource: true });
      if (!g) return null;
      // PRTS 卡尔顿 备注: 「持有禁疗」, 「可以攻击沉睡的单位，自己的伤害亦可以伤害沉睡单位」
      g.profile = { ...g.profile, hitSleep: true };
      battle.addBuff(g, { key: NOHEAL_KEY, flags: { noHeal: true, healFree: true }, persist: true, tags: ['talent'] });
      stateOf(unit).ghosts.push(g);
      battle.fx('summon', { x: g.x, y: g.y, id: g.id, src: unit.id });
      return g;
    };

    /**
     * T1 「使一只卡尔顿额外堆叠一只」: block +1, one more melee arts hit per attack, full HP. A stacked 卡尔顿 has no second
     * stack (PRTS: the stack is one set of effects that a 降级 removes). [ASSUMED] the target is the unstacked summon with
     * the lowest HP, then the earliest deploySeq; with every one stacked nothing happens.
     */
    const stackOne = (battle, unit) => {
      const list = ghostsUp(unit).filter((g) => !stacked(g));
      if (!list.length || !(blockPer > 0)) return false;
      const g = list.slice().sort((a, b) => a.hp - b.hp || a.deploySeq - b.deploySeq)[0];
      g.mem.morphsStacks = 1;
      battle.addBuff(g, {
        key: STACK_KEY, mods: { blockCnt: blockPer }, persist: true, allowDead: true, refresh: 'replace', tags: ['talent'],
      });
      refill(g);
      return true;
    };
    const unstack = (battle, g) => {
      g.mem.morphsStacks = 0;
      battle.removeBuff(g, STACK_KEY);
    };

    /** One queued summon. 'extra' (S3) does not stack when the only miss is a tile. */
    const step = (battle, unit) => {
      const st = stateOf(unit);
      if (!up(unit)) { st.queue.length = 0; return; }
      if (!st.queue.length) return;
      const job = st.queue.shift();
      const live = ghostsUp(unit);
      if (live.length < capOf(unit)) {
        const hinted = job.hint && job.avoid !== tileKey(job.hint[0], job.hint[1])
          && tileOk(battle, unit, job.hint[0], job.hint[1], !!job.anywhere) ? job.hint : null;
        let tile = hinted;
        if (!tile) {
          const opts = spawnTiles(battle, unit, job.avoid ?? null);
          tile = opts.length ? battle.rng.pick(opts) : null;
        }
        if (tile && makeGhost(battle, unit, tile[0], tile[1])) return;
        if (job.kind !== 'summon') return;
      }
      stackOne(battle, unit);
    };
    const queue = (battle, unit, job) => {
      const st = stateOf(unit);
      st.queue.push(job);
      if (st.timer) return;
      st.timer = battle.every(QUEUE_EVERY, (b, sc) => {
        if (!up(unit) || !st.queue.length) { st.queue.length = 0; sc.cancel(); st.timer = null; return; }
        step(b, unit);
      }, { owner: unit });
    };

    /** One S3 opening summon. Past the cap it becomes a stack. */
    const summonOne = (battle, unit) => {
      if (!up(unit)) return;
      if (ghostsUp(unit).length >= capOf(unit)) { stackOne(battle, unit); return; }
      const opts = spawnTiles(battle, unit);
      const tile = opts.length ? battle.rng.pick(opts) : null;
      if (!(tile && makeGhost(battle, unit, tile[0], tile[1]))) stackOne(battle, unit);
    };

    /**
     * T2: a projectile from the 卡尔顿 at a random enemy on the 12 tiles around it (two steps; [ASSUMED] its own tile too —
     * the enemy it blocked). On arrival the DoT starts again if one is on (不可叠加; 方舟测评#80 6:47 — a second crash
     * 10 frames later makes the DoT 26 frames long).
     */
    const crash = (battle, unit, from) => {
      const scale = num(t2.damage_scale);
      const every = num(t2.interval, 0.1);
      const dur = num(t2.damage_duration, 0.5);
      if (!(scale > 0) || !(dur > 0) || !up(unit)) return;
      const r0 = Math.round(from.y), c0 = Math.round(from.x);
      const foes = battle.foesInRadius(from.x, from.y, CRASH_STEPS + 1)
        .filter((e) => e.alive && Math.abs(Math.round(e.y) - r0) + Math.abs(Math.round(e.x) - c0) <= CRASH_STEPS);
      if (!foes.length) return;
      const target = battle.rng.pick(foes);
      if (!target) return;
      battle.addProjectile({
        from: { x: from.x, y: from.y }, target, speed: CRASH_SPEED, visual: 'none', source: unit,
        onHit: ({ target: e }) => {
          if (!e || !e.alive || !up(unit)) return;
          battle.addBuff(e, {
            key: CRASH_KEY, source: unit, duration: dur, interval: every, refresh: 'replace', tags: ['talent'],
            onTick: ({ battle: btl, unit: tgt }) => {
              if (!tgt.alive || !up(unit)) return;
              // PRTS 备注 「随机撞击…产生的伤害为法术普通伤害，来源于莫菲丝，可以伤害沉睡单位」
              btl.dealDamage(unit, tgt, { amount: unit.s.atk * scale, type: 'arts', ignoreSleep: true, tags: ['talent', 'morphs:crash'] });
            },
          });
        },
      });
    };

    /** A rebirth, a 降级 or a knock-out of one of her 卡尔顿: S1's count and T2's crash (twice when forced). */
    const knocked = (battle, unit, g, crashes = 1) => {
      if (unit.skill?.id === S1) {
        const max = num(b1.max_stack_cnt, 5);
        stateOf(unit).s1 = Math.min(max, stateOf(unit).s1 + 1);
      }
      const at = { x: g.x, y: g.y };
      for (let i = 0; i < crashes; i++) crash(battle, unit, at);
    };

    /** The wake of a 噩梦: radius 1.0 at 300 % of the ATK recorded on entry, whether 莫菲丝 is still on the field or not. */
    const wakeSplash = (battle, unit, enemy, atk) => {
      const scale = num(b2['attack@wake_atk_scale']);
      if (!(scale > 0)) return;
      const amount = atk * scale;
      for (const e of battle.foesInRadius(enemy.x, enemy.y, WAKE_RADIUS, true)) {
        if (e.alive) battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:wake'] });
      }
      battle.fx('aoe', { x: enemy.x, y: enemy.y, radius: WAKE_RADIUS, id: unit.id, skill: 'morphs:wake' });
    };

    /**
     * S2: the enemy got a sleep — it is a 噩梦 instead: the sleep goes (噩梦 holds 沉睡 immunity, PRTS / 方舟测评#80 9:25;
     * [ASSUMED] it does not come back when the 噩梦 ends early), a fixed 6 s of 无法行动, one more 卡尔顿 on its tile.
     */
    const enterNight = (battle, unit, enemy) => {
      if (!enemy?.alive || isNight(enemy)) return;
      for (const b of enemy.buffs.slice()) if (b.key === 'sleep') battle.removeBuff(enemy, b);
      const data = {
        atk: unit.s.atk, wakeAt: NIGHT_WAKE * enemy.s.maxHp, taken: 0, woken: false,
        wake: (tgt) => wakeSplash(battle, unit, tgt, data.atk),
      };
      battle.addBuff(enemy, {
        key: nightKey(unit), source: unit, duration: NIGHT_TIME, refresh: 'keep', flags: { nightmare: true }, tags: ['skill'],
        data,
        onExpire: ({ unit: tgt }) => {
          if (data.woken || !tgt?.alive) return;
          data.woken = true;
          data.wake(tgt);
        },
      });
      queue(battle, unit, { kind: 'summon', hint: [Math.round(enemy.y), Math.round(enemy.x)], anywhere: true });
    };

    return {
      skills: {
        [S1]: {
          // Charged: data maxChargeTime 2. One charge per cast (skills.js activate).
          kind: 'charges',
          cast: S1_CAST,
          onStart({ battle, unit }) {
            // PRTS 备注 「开启技能时莫菲丝消耗全部【击倒的卡尔顿】」: the stacks are spent at the cast, the damage comes on frame 17
            const st = stateOf(unit);
            st.s1Cast = st.s1;
            st.s1 = 0;
            const keys = new Set(unit.rangeKeys ?? []);
            st.s1Ghosts = allGhosts(battle).filter((g) => keys.has(tileKey(g.tileR, g.tileC)));   // whom it hits is picked now too
          },
          aim: ({ battle, unit }) => battle.enemiesInKeys([...(unit.rangeKeys ?? [])], unit, { ...unit.profile, hitSleep: true }),
          aimAs: { canHitFly: true, hitSleep: true },
          onCast({ battle, unit, targets }) {
            const stacks = stateOf(unit).s1Cast;
            // PRTS 备注: 「技能所述倍率 × (1 + 0.15×消耗层数)」 (方舟测评#80 8:05: the stacks add, two are 1 + 0.15 + 0.15)
            const scale = num(b1.base_atk_scale) * (1 + num(b1.extra_atk_scale) * stacks);
            if (!(scale > 0)) return;
            const amount = unit.s.atk * scale;
            for (const e of targets) {
              battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:s1'] });
            }
            for (const g of stateOf(unit).s1Ghosts ?? []) {
              if (up(g)) battle.dealDamage(unit, g, { amount, type: 'arts', isSkill: true, tags: ['skill', 'morphs:s1'] });
            }
          },
        },
        [S2]: {
          kind: 'duration',
          mods: { atkPct: num(b2.atk), aspd: num(b2.attack_speed) },
          // acquireTargets slices before beforeAttack. 99 lets the kit keep 噩梦 first, then cut to attack@max_target.
          targeting: { maxTargets: 99 },
          onStart({ battle, unit }) {
            unit.profile.hitSleep = true;
            // [ASSUMED] sleep already on an enemy becomes 噩梦 at the cast, and that entry also summons.
            for (const e of battle.enemies) {
              if (e.alive && e.findBuff('sleep')) enterNight(battle, unit, e);
            }
          },
          // [ASSUMED] a 噩梦 that started in the skill runs its 6 s and wakes after it too (the buff holds the recorded ATK)
          onEnd({ unit }) { unit.profile.hitSleep = false; },
        },
        [S3]: {
          kind: 'duration',
          mods: { atkPct: num(b3.atk) },
          targeting: {
            rangeGrid: s3?.rangeGrid ?? null,
            maxTargets: Math.max(1, Math.floor(num(b3['attack@max_target'], 2))),
          },
          attack: {
            atkScale: num(b3['attack@atk_scale'], 1),
            maxTargets: Math.max(1, Math.floor(num(b3['attack@max_target'], 2))),
            dmgType: 'arts',
            onHit({ battle, unit, target }) {
              const scale = num(b3['attack@splash_atk_scale']);
              if (!(scale > 0) || !target) return;
              const amount = unit.s.atk * scale;
              const r2 = SPLASH_RADIUS * SPLASH_RADIUS + 1e-9;
              for (const e of battle.foesInRadius(target.x, target.y, SPLASH_RADIUS, true)) {
                if (e !== target && e.alive) {
                  battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:s3splash'] });
                }
              }
              for (const g of allGhosts(battle)) {
                const dx = g.x - target.x;
                const dy = g.y - target.y;
                if (dx * dx + dy * dy <= r2) {
                  battle.dealDamage(unit, g, { amount, type: 'arts', isSkill: true, tags: ['skill', 'morphs:s3splash'] });
                }
              }
            },
          },
          onStart({ battle, unit }) {
            // 「技能期间……可以攻击沉睡的敌人」: only while S3 runs (S2 does the same with its own cast)
            unit.profile.hitSleep = true;
            const n = Math.max(0, Math.floor(num(b3.spawn_cnt_start)));
            for (let i = 0; i < n; i++) battle.after(S3_FIRST + i * S3_EVERY, () => summonOne(battle, unit), { owner: unit });
          },
          onEnd({ unit }) { unit.profile.hitSleep = false; },
        },
      },
      talents: [
        { install(battle, unit) {
          // T1: an enemy knocked out on her own attack range (anyone's kill; stealth is not consulted).
          battle.on('death', (ctx) => {
            const e = ctx.unit;
            if (!e || e.side !== 'enemy' || ctx.reason !== 'killed' || !up(unit)) return;
            if (!bodyInRange(e, ownRange(unit))) return;
            queue(battle, unit, { kind: 'summon', hint: [Math.round(e.y), Math.round(e.x)] });
          }, { owner: unit });
          // A lethal hit on one of her 卡尔顿: the rebirth roll (PRTS 「被莫菲丝击倒则必定重生」: any 莫菲丝's damage), else a
          // stacked one turns back (降级). Both cancel the hit and refill it. [ASSUMED] 68 % on every other lethal hit.
          battle.on('fatal', (ctx) => {
            const g = ctx.unit;
            if (ctx.prevented || !g || !stateOf(unit).ghosts.includes(g) || !up(unit)) return;
            const p = isMorphs(ctx.credit) ? rebirthByHer : rebirthP;
            if (p >= 1 || (p > 0 && battle.rng.chance(p))) {
              ctx.prevented = true;
              refill(g);
              knocked(battle, unit, g);
              return;
            }
            if (stacked(g)) {
              ctx.prevented = true;
              unstack(battle, g);
              refill(g);
              knocked(battle, unit, g);
            }
          }, { owner: unit });
          // 卡尔顿 knocked out (no rebirth, not stacked): S1 stack, crash, S3's extra summon. An operator deployed on it (S3,
          // deploy.js yieldsDeployTile) is a forced knock-out: two crashes (PRTS 「被强制击倒时触发两次随机撞击」).
          battle.on('death', (ctx) => {
            const g = ctx.unit;
            if (!g || !stateOf(unit).ghosts.includes(g) || ctx.reason !== 'killed' || !up(unit)) return;
            const forced = !!ctx.killer && ctx.killer.side === 'ally' && ctx.killer.kind === 'op' && !isMorphs(ctx.killer);
            knocked(battle, unit, g, forced ? 2 : 1);
            if (s3On(unit)) {
              const extra = num(b3['talent@skill_spawn_prob']);
              if (extra >= 1 || (extra > 0 && battle.rng.chance(extra))) {
                queue(battle, unit, { kind: 'extra', avoid: tileKey(g.tileR, g.tileC) });
              }
            }
          }, { owner: unit });
          // A stacked 卡尔顿's second melee arts hit on every attack (PRTS 「每次攻击额外造成一次近战途径的法术伤害」).
          battle.on('attack', (ctx) => {
            const g = ctx.attacker;
            if (!g || g.defId !== GHOST || !stacked(g) || !stateOf(unit).ghosts.includes(g) || !up(g)) return;
            const t = ctx.targets?.[0];
            if (t && t.alive) battle.dealDamage(g, t, { amount: g.s.atk, type: 'arts', ignoreSleep: true, tags: ['talent', 'morphs:double'] });
          }, { owner: unit });
          // Summons leave with her (塑灵术师). Retreat is not a knock-out, so nothing is counted.
          battle.on('death', (ctx) => {
            if (ctx.unit !== unit) return;
            const st = stateOf(unit);
            st.queue.length = 0;
            for (const g of ghostsUp(unit)) battle.retreat(g, { reason: 'expired', permanent: true });
          }, { owner: unit });
        } },
      ],
      install(battle, unit) {
        // S1's 「可以攻击沉睡的敌人」 is the skill's own damage (PRTS 备注 「携带此技能时，自身由技能直接或间接输出的伤害均可以伤害
        // 沉睡的单位」): its cast reaches sleepers, her normal attacks do not (round 109: they did while S1 was selected).
        // S3's sits inside 「技能期间」 and is set by its onStart / onEnd.
        const blockedKeys = () => {
          if (!up(unit)) return [];
          const keys = [];
          for (const g of ghostsUp(unit)) {
            for (const e of g.blocking) {
              if (e.alive && e.blockedBy === g) keys.push(tileKey(Math.round(e.y), Math.round(e.x)));
            }
          }
          return [...new Set(keys)].sort((a, b) => a - b);
        };
        if (unit.skill?.id === S1 || unit.skill?.id === S2) {
          unit.skill.addTriggerRange(() => [{ keys: blockedKeys(), profile: unit.profile }], { attackOnly: true });
        }
        battle.on('tick', () => {
          if (!up(unit)) return;
          const uniq = blockedKeys();
          const cur = unit.extraRangeKeys ?? [];
          if (uniq.length === cur.length && uniq.every((k, i) => k === cur[i])) return;
          battle.setExtraRange(unit, uniq.length ? uniq : null);
        }, { owner: unit });
        // SOC-X: damage vs an enemy a 卡尔顿 of hers blocks × atk_scale. T2 pen is her later hits, not the 卡尔顿's.
        battle.on('hit', (ctx) => {
          if (ctx.source !== unit || !ctx.target || ctx.target.side !== 'enemy') return;
          if (traitScale !== 1 && ctx.target.blockedBy && stateOf(unit).ghosts.includes(ctx.target.blockedBy)) ctx.dmg.amount *= traitScale;
          const stacks = ctx.target.mem.morphsPen?.[unit.id] ?? 0;
          const per = num(t2.pen_per_stack);
          if (stacks > 0 && per > 0) ctx.dmg.resIgnoreFlat = (ctx.dmg.resIgnoreFlat ?? 0) + stacks * per;
        }, { owner: unit });
        if (unit.skill?.id === S2) installNightRules(battle);
        battle.on('damaged', (c) => {
          const src = c.source;
          if (!src || !c.target || c.target.side !== 'enemy' || !(c.amount > 0) || !c.dmg) return;
          if (c.type === 'element' || isHpLoss(c.dmg)) return;
          const mine = stateOf(unit).ghosts.includes(src);
          // 【圆舞曲】: every damage of one of her 卡尔顿 and every crash tick that lands (PRTS 备注)
          if (mine || (src === unit && c.dmg.tags?.includes('morphs:crash'))) {
            const max = num(t2['morphs_t_2[penetrate].max_stack_cnt'], 18);
            if (max > 0) {
              const mem = c.target.mem.morphsPen ?? (c.target.mem.morphsPen = {});
              mem[unit.id] = Math.min(max, (mem[unit.id] ?? 0) + 1);
            }
          }
          if (!s2On(unit)) return;
          if (src !== unit && !mine) return;
          if (c.type !== 'phys' && c.type !== 'arts') return;
          const p = num(b2['attack@sleep_prob']);
          const dur = num(b2['attack@sleep']);
          if (!(p > 0) || !(dur > 0) || !c.target.alive) return;
          if (p < 1 && !battle.rng.chance(p)) return;
          battle.applyStatus(c.target, 'sleep', { duration: dur, source: unit });
        }, { owner: unit });
        battle.on('statusApplied', (c) => {
          if (!s2On(unit) || c.status !== 'sleep' || c.target?.side !== 'enemy') return;
          enterNight(battle, unit, c.target);
        }, { owner: unit });
        // S2: 噩梦 first, then the engine order, cut to attack@max_target. Priority -100 runs after other rewrites.
        battle.on('beforeAttack', (ctx) => {
          if (ctx.attacker !== unit || !s2On(unit)) return;
          const max = Math.max(1, Math.floor(num(b2['attack@max_target'], 4)));
          const night = [];
          const rest = [];
          for (const t of ctx.targets ?? []) (isNight(t) ? night : rest).push(t);
          ctx.targets = night.concat(rest).slice(0, max);
        }, { owner: unit, priority: -100 });
        // S3: 90% of the phys / arts HP she would lose moves to the lowest-HP 卡尔顿 (any 莫菲丝's: PRTS 「不检查卡尔顿所属」).
        // No 卡尔顿 ⇒ she takes it all.
        const share = num(b3.damage_morphs_resistance);
        const ghostScale = num(b3.damage_ghost_scale);
        if (share > 0) {
          battle.on('hpDamage', (ctx) => {
            if (ctx.target !== unit || !s3On(unit) || !(ctx.amount > 0)) return;
            const type = ctx.dmg?.type;
            if (type !== 'phys' && type !== 'arts') return;
            if (ctx.dmg?.tags?.includes('morphs:transfer')) return;
            const list = allGhosts(battle);
            if (!list.length) return;
            const g = list.slice().sort((a, b) => a.hp - b.hp || a.deploySeq - b.deploySeq)[0];
            reserveTransfer(ctx, share, 'morphs:transfer', (amount, tags) => {
              const dealt = ghostScale > 0 ? amount * (ghostScale / share) : amount;
              battle.dealHPLose({
                source: ctx.source, credit: ctx.credit, target: g, amount: dealt, type: 'true', origin: ctx.dmg,
                tags: [...tags, 'morphs:transfer'],
              });
            });
          }, { owner: unit, priority: -2000 });
        }
      },
    };
  },
};
