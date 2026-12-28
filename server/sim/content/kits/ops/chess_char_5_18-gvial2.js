// server/sim/content/kits/ops/chess_char_5_18-gvial2.js — 百炼嘉维尔 (char_1026_gvial2) kit, tier 5 (hidden).
// Conventions of the tier-5 kits: ../shared/tier5.js; kit contract and rules: ../README.md.

import { num, talent, traitBb, skillGrid, mods, whileOn, selectedId, lazySkills } from '../shared/tier5.js';

/** S2's hook flies at this many tiles/s. */
const HOOK_SPEED = 10;

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 百炼嘉维尔 — S2 链锯强袭 (33/36 s): skill range, ATK/DEF +; hits on unblocked enemies drag them in front of her.
  // T1 战地巨斧: ATK/DEF +10 %, +4 % per extra blocked enemy. T2 医学背景: healing received +20 % (+40 % below 50 %).
  // Module (elite): ×1.1 vs blocked enemies.
  // 第二期上半 sells her at tier 5 with S1 and S3 selectable too (as the tier-4 kit chess_char_4_23): S1 精准痛击 (ATK +,
  // each hit heals her heal_scale × the damage dealt); S3 丛林之魂 (ATK / ASPD / block +; while it runs she takes
  // 1 − damage_resistance of each hit and the rest becomes, at the end, an HP loss spread over final_duration s).
  chess_char_5_18_a: (bb, chess, def) => {
    const t0 = talent(chess, 0), t1 = talent(chess, 1), tb = traitBb(chess);
    const force = num(bb['attack@force'], 1);
    const blockedMul = num(tb.atk_scale);
    const S3 = selectedId(chess, def) === 'skchr_gvial2_3';
    const dr = Math.max(0, Math.min(0.99, num(bb.damage_resistance, 0.5)));
    const fin = num(bb.final_duration, 20), iv = Math.max(1 / 30, num(bb.interval, 0.1));
    const s2 = () => ({
      kind: 'duration',
      mods: mods({ atkPct: num(bb.atk), defPct: num(bb.def), blockCnt: num(bb.block_cnt) }),
      targeting: skillGrid(chess, def) ? { rangeGrid: skillGrid(chess, def) } : undefined,
      attack: {
        onHit({ battle, unit, target }) {
          if (!target || !target.alive || target.side !== 'enemy' || target.blockedBy) return;
          // the hit throws a hook (gvial2_s_2[drag] → projectile_chr_gvial2_s2), which pulls as it arrives, whoever blocks the enemy by then: the official 力度 − 重量
          // pull (Battle.pullToFront)
          battle.addProjectile({ from: unit, target, speed: HOOK_SPEED, visual: 'none', source: unit,
            onHit: ({ target: e }) => { if (e && unit.alive) battle.pullToFront(e, unit, force); } });
        },
      },
    });
    return {
      skills: lazySkills({
        skchr_gvial2_1: () => ({
          kind: 'duration',
          mods: mods({ atkPct: num(bb.atk) }),
          onHit({ battle, unit, dealt }) { if (dealt > 0 && unit.alive) battle.heal(unit, unit, dealt * num(bb.heal_scale, 0.3), { self: true }); },
        }),
        skchr_gvial2_2: s2,
        skchr_gvial2_3: () => ({
          kind: 'duration',
          mods: mods({ atkPct: num(bb.atk), aspd: num(bb.attack_speed), blockCnt: num(bb.block_cnt, 2) }),
          onStart({ battle, unit }) { unit.mem.gvialDebt = 0; battle.fx('jungleSoul', { x: unit.x, y: unit.y, id: unit.id }); },
          onEnd({ battle, unit, reason }) {
            const debt = unit.mem.gvialDebt ?? 0;
            unit.mem.gvialDebt = 0;
            if (reason === 'death' || !unit.alive || !(debt > 0)) return;
            const per = debt * iv / fin;
            battle.addBuff(unit, { key: 'gvial:bleed', refresh: 'independent', maxStacks: 10, duration: fin + 1e-6, interval: iv, visible: true,
              onTick: ({ unit: u }) => battle.loseHp(u, per) });
            battle.fx('gvialBleed', { x: unit.x, y: unit.y, id: unit.id, duration: fin, skill: 'gvial2:bleed' });
          },
        }),
      }),
      skill: s2(),
      trait: blockedMul > 1 ? { dmgMul: (b, u, t) => (t && t.blockedBy ? blockedMul : 1) } : undefined,
      talents: [
        { install(battle, unit) { // 战地巨斧
          const apply = () => {
            const extra = Math.max(0, unit.blocking.length - 1);
            if (unit.mem.axeN === extra && unit.findBuff('gvial2:axe')) return;
            unit.mem.axeN = extra;
            battle.addBuff(unit, { key: 'gvial2:axe', mods: mods({ atkPct: num(t0.atk) + num(t0.atk_add) * extra, defPct: num(t0.def) + num(t0.def_add) * extra }) });
          };
          battle.on('deploy', (c) => { if (c.unit === unit) { unit.mem.axeN = -1; apply(); } }, { owner: unit });
          whileOn(battle, unit, 0.2, apply);
        } },
        { install(battle, unit) { // 医学背景
          battle.on('heal', (c) => {
            if (c.target !== unit) return;
            c.amount *= unit.hpRatio < num(t1.hp_ratio, 0.5) ? num(t1.heal_scale_2, 1) : num(t1.heal_scale_1, 1);
          }, { owner: unit });
        } },
      ],
      install(battle, unit) {
        // module CEN-Y 好锯多磨 「生命值高于50%时受到的物理伤害降低20%」 (trait hp_ratio / damage_resistance; as the tier-4 kit —
        // round 107 kit audit: this tier-5 entry never read it)
        const yr = num(tb.hp_ratio, 0), yd = num(tb.damage_resistance, 0);
        if (yr > 0 && yd > 0) battle.on('hit', (c) => { if (c.target === unit && c.dmg.type === 'phys' && unit.hpRatio > yr) c.dmg.mul *= 1 - yd; }, { owner: unit });
        if (!S3) return;
        // S3: 只受到 1 − damage_resistance of each hit while it runs; the rest is the debt the end turns into HP loss
        const deferred = new WeakSet();
        battle.on('hit', (c) => {
          if (c.target !== unit || !unit.skill?.active) return;
          c.dmg.mul *= 1 - dr;
          deferred.add(c.dmg);
        }, { owner: unit, priority: -5 });
        battle.on('damaged', (c) => {
          if (c.target !== unit || !deferred.has(c.dmg)) return;
          deferred.delete(c.dmg);
          if (c.amount > 0) unit.mem.gvialDebt = (unit.mem.gvialDebt ?? 0) + (c.amount * dr) / (1 - dr);
        }, { owner: unit });
      },
    };
  },
};
