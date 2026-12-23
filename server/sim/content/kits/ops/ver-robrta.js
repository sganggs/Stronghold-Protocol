// server/sim/content/kits/ops/ver-robrta.js — 罗比菈塔 (char_484_robrta), 规程·序列Ⅰ (§37.536).
// Her 全自动造型仪 are the pieces the player put on the board, under the craftsman rules of 白铁 (op-ironmn.js): they deploy with the
// board for free, her stock is full after each of her deployments, a piece that left comes back on its own tile for its cost and
// one of the stock, and all of them leave with her. No piece on the board: no device in the battle, as with 白铁. The end of S2 only
// adds to the stock (client buff charge_token[refresh]).
// A device (client prefab token_10018_robrta_mach, talent "1+"; PRTS 全自动造型仪, 罗比菈塔 备注) stands for its talent's `duration`,
// then withdraws (withdraw_target_as_dead_when_buff_finish). While it stands, whoever is on a 近战位 tile of its 1-1 — an operator
// of any class or a summon (selector `professionMask` 767, tile `buildableType` 1) — has the DEF bonus and the device's 护盾.
// The DEF and the duration are the token's talent blackboard, the layers its sentence; the chess's own blackboard is the stock.

import { alliesInGridOf, num, talentBb, traitBb, up } from '../shared/tier1.js';
import { kitSkills, posDur } from '../shared/version.js';
import { deviceAura, deviceReturn, deviceState, devicesLeaveWithOwner, rechargeDevices } from './op-ironmn.js';

const S1 = 'skchr_robrta_1';
const S2 = 'skchr_robrta_2';
const TOKEN = 'token_10018_robrta_mach';
/** "防御加成不叠加": one buff however many devices reach the unit (client buff robrta_mach_t[def], `disableOverride` 0). */
const DEF = 'robrta:def';
/** PRTS 罗比菈塔 备注 "该护盾的优先级为+1000": its layers go before every other 护盾 / 屏障 of the unit. */
const SHIELD_PRIORITY = 1000;

/** The 护盾 layers of the talent sentence ("并获得2层护盾"): no blackboard key holds them. */
function shieldLayers(chess) {
  const m = /(\d+)层/.exec(String((chess?.talents ?? []).find((t) => t?.index === 0)?.desc ?? ''));
  return m ? +m[1] : 2;
}

/**
 * The device's 护盾 on the units `served` returns. The layers belong to the device (client buffs robrta_mach_t[count_1] /
 * [count_2] on it): a unit leaving its tile hands what is left to the next one there, and a spent device has none to give until it is
 * deployed again (PRTS "护盾来源基于装置，总次数可分别作用于先后部署于其作用格的多个单位"). Every type of damage; two devices on
 * one unit are spent one after the other.
 */
function deviceShield(battle, dev, layers, served) {
  let left = 0;
  const held = new Map();   // unit → its buff
  const sync = () => {
    for (const b of held.values()) left = Math.min(left, b.shieldHits);
    const want = up(dev) && left > 0 ? served() : [];
    for (const [a, b] of held) if (!want.includes(a) || !a.buffs.includes(b)) { battle.removeBuff(a, b); held.delete(a); }
    for (const a of want) {
      const b = held.get(a);
      if (b) { b.shieldHits = left; continue; }
      held.set(a, battle.addBuff(a, { key: `robrta:shield:${dev.id}`, shieldHits: left, injuryPriority: SHIELD_PRIORITY, visible: true, source: dev, tags: ['talent', 'device'] }));
    }
  };
  battle.on('deploy', (ctx) => { if (ctx.unit === dev) left = layers; }, { owner: dev });
  battle.on('tick', sync, { owner: dev });
  battle.on('block', (ctx) => { if (held.has(ctx.target)) sync(); }, { owner: dev });
  battle.on('death', (ctx) => { if (ctx.unit === dev || held.has(ctx.unit)) sync(); }, { owner: dev, priority: 10 });
}

function machineKit(dev, layers) {
  const bb = (dev.def?.talents ?? []).find((t) => t?.bb?.duration != null)?.bb ?? {};
  const defPct = num(bb.def), duration = num(bb.duration);
  return {
    trait: { noAttack: true },
    install(battle) {
      // PRTS 备注 "持有禁疗、无敌": tile damage (活性源石) cannot hurt it either
      battle.addBuff(dev, { key: 'robrta:device', flags: { noHeal: true, invulnerable: true }, persist: true, allowDead: true });
      const served = () => alliesInGridOf(battle, dev, dev.def?.rangeGrid ?? [[0, 0], [0, 1]])
        .filter((a) => a !== dev && a.ground && battle.grid.blockable(a.tileR, a.tileC));
      let life = 0;
      battle.on('deploy', (ctx) => {
        if (ctx.unit !== dev || !(duration > 0)) return;
        const n = ++life;
        battle.after(duration, () => { if (up(dev) && life === n) battle.retreat(dev, { reason: 'expired' }); }, { owner: dev });
      }, { owner: dev });
      if (defPct > 0) deviceAura(battle, dev, { key: DEF, select: served, mods: () => ({ defPct }) });
      deviceShield(battle, dev, layers, served);
    },
  };
}

function robrta(_bb, chess, def) {
  const stockCap = Math.max(1, Math.floor(num(talentBb(chess, 0).cnt, 3) + num(traitBb(chess).cnt)));
  const layers = shieldLayers(chess);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      kind: 'duration', duration: posDur(rec),
      mods: { atkPct: num(sbb.atk), defPct: num(sbb.def) },
    };
    if (id === S2) return {
      kind: 'duration', duration: posDur(rec),
      mods: { blockCnt: num(sbb.block_cnt), defPct: num(sbb.def) },
      attack: { noAttack: true },
      // 「技能结束时获得一个造型仪」: into the stock, for a later return of a board piece
      onEnd({ unit }) { if (up(unit)) rechargeDevices(unit, num(sbb['robrta_s_2[recharge].cnt'])); },
    };
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      const st = deviceState(unit);
      st.cap = stockCap;
      // as 白铁's: her board pieces are set up before the initial deployment (operators precede tokens)
      for (const dev of battle.allyUnits) {
        if (dev.kind !== 'token' || dev.defId !== TOKEN || dev.ownerUnit !== unit || dev.alive || dev.deployed) continue;
        if (dev.kit) battle.offOwner(dev);
        battle._setupUnit(dev, machineKit(dev, layers));
        deviceReturn(battle, dev, unit);
        st.devices.add(dev);
      }
      battle.on('deploy', (ctx) => { if (ctx.unit === unit) st.stock = stockCap; }, { owner: unit });
      devicesLeaveWithOwner(battle, unit);
    },
  };
}

export default { char_484_robrta: robrta };
