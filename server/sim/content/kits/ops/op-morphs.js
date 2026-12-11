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
//
// [ASSUMED] where the tables do not settle a choice — see the markers below. 噩梦 is a kit-local buff, not a new STATUS.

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
/** [ASSUMED] the summon / rebirth queue steps every 0.1 s, the 死芒 client interval. This pin has no morphs prefab. */
const QUEUE_EVERY = 0.1;
const STACK_KEY = 'morphs:stack';
const CRASH_KEY = 'morphs:crash';

const bbOf = (chess, id) => skillRec(chess, id)?.bb ?? {};
const tileKey = (r, c) => r * COLS + c;
const stateOf = (unit) => unit.mem.morphs ?? (unit.mem.morphs = { queue: [], ghosts: [], s1: 0, timer: null });
const ghostsUp = (unit) => stateOf(unit).ghosts.filter((g) => up(g));
const ownRange = (unit) => new Set(absoluteRangeKeys(unit.liveRangeGrid ?? unit.rangeGrid ?? [[0, 0]], unit.tileR, unit.tileC, unit.dir, 0));
const nightKey = (unit) => `morphs:nightmare:${unit.id}`;
const isNight = (e) => !!e?.buffs?.some((b) => typeof b.key === 'string' && b.key.startsWith('morphs:nightmare'));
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
    const crashRadius = num(t2.range_radius, 1.5);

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
    const tileOk = (battle, unit, r, c) => Number.isInteger(r) && Number.isInteger(c) && battle.grid.inRect(r, c)
      && ownRange(unit).has(tileKey(r, c)) && !battle.isReservedTile(r, c) && battle.grid.canStand(r, c, { ranged: false });

    const makeGhost = (battle, unit, r, c) => {
      const g = battle.spawnToken(unit, GHOST, r, c, { dir: unit.dir, anySource: true });
      if (!g) return null;
      stateOf(unit).ghosts.push(g);
      battle.fx('summon', { x: g.x, y: g.y, id: g.id, src: unit.id });
      return g;
    };

    /**
     * [ASSUMED] one stack adds block_cnt only (no HP / ATK key on the talent). The target is the summon with the
     * fewest stacks, then the lowest HP, then the earliest deploySeq. No stack cap is in the tables.
     */
    const stackOne = (battle, unit) => {
      const list = ghostsUp(unit);
      if (!list.length || !(blockPer > 0)) return false;
      const g = list.slice().sort((a, b) => (a.mem.morphsStacks ?? 0) - (b.mem.morphsStacks ?? 0)
        || a.hp - b.hp || a.deploySeq - b.deploySeq)[0];
      const n = (g.mem.morphsStacks ?? 0) + 1;
      g.mem.morphsStacks = n;
      battle.addBuff(g, {
        key: STACK_KEY, mods: { blockCnt: n * blockPer }, persist: true, allowDead: true, refresh: 'replace', tags: ['talent'],
      });
      return true;
    };

    /** One queued summon. `kind` 'rebirth' never becomes a stack; 'extra' does not stack when the only miss is a tile. */
    const step = (battle, unit) => {
      const st = stateOf(unit);
      if (!up(unit)) { st.queue.length = 0; return; }
      if (!st.queue.length) return;
      const job = st.queue.shift();
      const live = ghostsUp(unit);
      if (live.length < capOf(unit)) {
        const hinted = job.hint && job.avoid !== tileKey(job.hint[0], job.hint[1]) && tileOk(battle, unit, job.hint[0], job.hint[1])
          ? job.hint : null;
        let tile = hinted;
        if (!tile) {
          const opts = spawnTiles(battle, unit, job.avoid ?? null);
          tile = opts.length ? battle.rng.pick(opts) : null;
        }
        if (tile && makeGhost(battle, unit, tile[0], tile[1])) return;
        if (job.kind !== 'summon') return;
      }
      if (job.kind === 'rebirth') return;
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

    /** S3 opening summons are immediate (立即). Further ones past the cap become stacks. */
    const summonNow = (battle, unit, n) => {
      for (let i = 0; i < n; i++) {
        if (ghostsUp(unit).length >= capOf(unit)) { stackOne(battle, unit); continue; }
        const opts = spawnTiles(battle, unit);
        const tile = opts.length ? battle.rng.pick(opts) : null;
        if (!(tile && makeGhost(battle, unit, tile[0], tile[1]))) stackOne(battle, unit);
      }
    };

    /**
     * [ASSUMED] 碰碰撞圆舞曲 radius is also the S2 wake splash and the S3 splash (no radius key on those skills).
     * Centre check, Euclidean. The crash does not refresh a crash already on that enemy (不可叠加).
     */
    const crash = (battle, unit, ghost) => {
      const scale = num(t2.damage_scale);
      const every = num(t2.interval, 0.1);
      const dur = num(t2.damage_duration, 0.5);
      if (!(scale > 0) || !(dur > 0) || !(crashRadius > 0)) return;
      const foes = battle.foesInRadius(ghost.x, ghost.y, crashRadius, true);
      if (!foes.length) return;
      const e = battle.rng.pick(foes);
      if (!e || e.findBuff(CRASH_KEY)) return;
      battle.addBuff(e, {
        key: CRASH_KEY, source: unit, duration: dur, interval: every, refresh: 'keep', tags: ['talent'],
        onTick: ({ battle: btl, unit: tgt }) => {
          if (!tgt.alive || !up(unit)) return;
          // PRTS 备注 「随机撞击…产生的伤害为法术普通伤害，来源于莫菲丝，可以伤害沉睡单位」 (round 109: it reached a sleeper only while
          // her profile had hitSleep)
          btl.dealDamage(unit, tgt, { amount: unit.s.atk * scale, type: 'arts', ignoreSleep: true, tags: ['talent', 'morphs:crash'] });
        },
      });
    };

    const wakeSplash = (battle, unit, enemy) => {
      const scale = num(b2['attack@wake_atk_scale']);
      if (!(scale > 0) || !(crashRadius > 0)) return;
      const amount = unit.s.atk * scale;
      for (const e of battle.foesInRadius(enemy.x, enemy.y, crashRadius, true)) {
        if (e.alive) battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:wake'] });
      }
      battle.fx('aoe', { x: enemy.x, y: enemy.y, radius: crashRadius, id: unit.id, skill: 'morphs:wake' });
    };

    /** Marker tracks the sleep. `entered` queues one extra 卡尔顿 on that enemy's tile. Skill end removes the marker only. */
    const syncNight = (battle, unit, enemy, duration, entered) => {
      if (!enemy?.alive || !(duration > 0)) return;
      const key = nightKey(unit);
      const prev = enemy.buffs.find((x) => x.key === key && x.source === unit);
      if (prev) {
        prev.timeLeft = Math.max(prev.timeLeft, duration);
        prev.duration = Math.max(prev.duration, duration);
        return;
      }
      battle.addBuff(enemy, {
        key, source: unit, duration, refresh: 'keep', flags: { sleep: true, noBlock: true }, tags: ['skill'],
        onExpire: ({ battle: btl, unit: tgt }) => {
          if (!tgt?.alive || !up(unit)) return;
          wakeSplash(btl, unit, tgt);
        },
      });
      if (entered) queue(battle, unit, { kind: 'summon', hint: [Math.round(enemy.y), Math.round(enemy.x)] });
    };

    const mineGhost = (unit, src) => !!src && stateOf(unit).ghosts.includes(src);

    return {
      skills: {
        [S1]: {
          // Charged: data maxChargeTime 2. One charge per cast (skills.js activate).
          kind: 'charges',
          onStart({ battle, unit }) {
            // [ASSUMED] the whole knockdown stack is spent on this cast, then deaths during the cast count for the next one.
            const st = stateOf(unit);
            const stacks = st.s1;
            st.s1 = 0;
            const scale = num(b1.base_atk_scale) + num(b1.extra_atk_scale) * stacks;
            if (!(scale > 0)) return;
            const amount = unit.s.atk * scale;
            const keys = new Set(unit.rangeKeys ?? []);
            const prof = { ...unit.profile, hitSleep: true };
            for (const e of battle.enemiesInKeys([...keys], unit, prof)) {
              battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:s1'] });
            }
            for (const g of ghostsUp(unit)) {
              if (keys.has(tileKey(g.tileR, g.tileC))) {
                battle.dealDamage(unit, g, { amount, type: 'arts', isSkill: true, tags: ['skill', 'morphs:s1'] });
              }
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
              if (!e.alive) continue;
              const sl = e.findBuff('sleep');
              if (sl) syncNight(battle, unit, e, sl.timeLeft, true);
            }
          },
          onEnd({ battle, unit }) {
            unit.profile.hitSleep = false;
            const key = nightKey(unit);
            for (const e of battle.enemies) {
              const marker = e.buffs?.find((x) => x.key === key && x.source === unit);
              if (marker) battle.removeBuff(e, marker);
            }
          },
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
              const r2 = crashRadius * crashRadius + 1e-9;
              for (const e of battle.foesInRadius(target.x, target.y, crashRadius, true)) {
                if (e !== target && e.alive) {
                  battle.dealDamage(unit, e, { amount, type: 'arts', isSkill: true, ignoreSleep: true, tags: ['skill', 'morphs:s3splash'] });
                }
              }
              for (const g of ghostsUp(unit)) {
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
            if (n > 0) summonNow(battle, unit, n);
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
          // 卡尔顿 knocked out: S1 stack, rebirth, crash, S3's extra summon.
          battle.on('death', (ctx) => {
            const g = ctx.unit;
            if (!g || !mineGhost(unit, g) || ctx.reason !== 'killed' || !up(unit)) return;
            if (unit.skill?.id === S1) {
              const max = num(b1.max_stack_cnt, 5);
              stateOf(unit).s1 = Math.min(max, stateOf(unit).s1 + 1);
            }
            // [ASSUMED] spawn_prob_morphs when the killer is this 莫菲丝 (or any char_4152_morphs). A transfer kill keeps the original credit.
            const byHer = ctx.killer === unit || ctx.killer?.def?.charId === CHAR;
            const p = byHer ? num(t0.spawn_prob_morphs, 1) : num(t0.spawn_prob);
            if (p >= 1 || (p > 0 && battle.rng.chance(p))) {
              queue(battle, unit, { kind: 'rebirth', hint: [g.tileR, g.tileC] });
            }
            crash(battle, unit, g);
            if (s3On(unit)) {
              const extra = num(b3['talent@skill_spawn_prob']);
              if (extra >= 1 || (extra > 0 && battle.rng.chance(extra))) {
                queue(battle, unit, { kind: 'extra', avoid: tileKey(g.tileR, g.tileC) });
              }
            }
          }, { owner: unit });
          // Summons leave with her (塑灵术师). Retreat is not a knock-out, so it does not rebirth.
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
        // 沉睡的单位」): its onStart reaches sleepers, her normal attacks do not (round 109: they did while S1 was selected).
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
          if (traitScale !== 1 && ctx.target.blockedBy && mineGhost(unit, ctx.target.blockedBy)) ctx.dmg.amount *= traitScale;
          const stacks = ctx.target.mem.morphsPen?.[unit.id] ?? 0;
          const per = num(t2.pen_per_stack);
          if (stacks > 0 && per > 0) ctx.dmg.resIgnoreFlat = (ctx.dmg.resIgnoreFlat ?? 0) + stacks * per;
        }, { owner: unit });
        battle.on('damaged', (c) => {
          const src = c.source;
          if (!src || !c.target || c.target.side !== 'enemy' || !(c.amount > 0) || !c.dmg) return;
          if (c.type === 'element' || isHpLoss(c.dmg)) return;
          if (mineGhost(unit, src)) {
            const max = num(t2['morphs_t_2[penetrate].max_stack_cnt'], 18);
            if (max > 0) {
              const mem = c.target.mem.morphsPen ?? (c.target.mem.morphsPen = {});
              mem[unit.id] = Math.min(max, (mem[unit.id] ?? 0) + 1);
            }
          }
          if (!s2On(unit)) return;
          if (src !== unit && !mineGhost(unit, src)) return;
          if (c.type !== 'phys' && c.type !== 'arts') return;
          const p = num(b2['attack@sleep_prob']);
          const dur = num(b2['attack@sleep']);
          if (!(p > 0) || !(dur > 0) || !c.target.alive) return;
          if (p < 1 && !battle.rng.chance(p)) return;
          battle.applyStatus(c.target, 'sleep', { duration: dur, source: unit });
        }, { owner: unit });
        battle.on('statusApplied', (c) => {
          if (!s2On(unit) || c.status !== 'sleep' || c.target?.side !== 'enemy') return;
          const sl = c.target.findBuff('sleep');
          syncNight(battle, unit, c.target, sl ? sl.timeLeft : c.duration, !!c.entered);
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
        // S3: 90% of the phys / arts HP she would lose moves to the lowest-HP 卡尔顿. No 卡尔顿 ⇒ she takes it all.
        const share = num(b3.damage_morphs_resistance);
        const ghostScale = num(b3.damage_ghost_scale);
        if (share > 0) {
          battle.on('hpDamage', (ctx) => {
            if (ctx.target !== unit || !s3On(unit) || !(ctx.amount > 0)) return;
            const type = ctx.dmg?.type;
            if (type !== 'phys' && type !== 'arts') return;
            if (ctx.dmg?.tags?.includes('morphs:transfer')) return;
            const list = ghostsUp(unit);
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
