// server/sim/content/kits/ops/ver-robrta.js — 罗比菈塔 (char_484_robrta), 规程·序列Ⅰ.
// Board 造型仪 follow the craftsman rules of 白铁 (op-ironmn.js): the placed pieces deploy with the board for free, her stock is
// full after each of her deployments, and a piece that left comes back on its own tile for one of it. [ASSUMED] A lineup with no
// device pieces gets one placed at each of her deployments instead. The device S2 gives at its end is placed at once either way.
// Every device runs the same machine kit.
// The def% / shield duration are the token talent; the chess talent blackboard is only the carried count.

import { offsetTile } from '../../../dir.js';
import { num, summonTileFree, talentBb, traitBb, up } from '../shared/tier1.js';
import { kitSkills, posDur } from '../shared/version.js';
import { deviceReturn, deviceState, devicesLeaveWithOwner, devicesUp, rechargeDevices } from './op-ironmn.js';

const S1 = 'skchr_robrta_1';
const S2 = 'skchr_robrta_2';
const TOKEN = 'token_10018_robrta_mach';

function shieldLayers(desc) {
  const m = /(\d+)层/.exec(String(desc || ''));
  return m ? +m[1] : 0;
}

function faceOwner(r, c, owner) {
  const tr = owner.tileR, tc = owner.tileC;
  if (tr === r + 1 && tc === c) return 'UP';
  if (tr === r - 1 && tc === c) return 'DOWN';
  if (tc === c + 1 && tr === r) return 'RIGHT';
  if (tc === c - 1 && tr === r) return 'LEFT';
  return owner.dir;
}

function deviceTile(battle, unit) {
  for (const [dr, dc] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) {
    const [r, c] = offsetTile(unit.tileR, unit.tileC, dr, dc, unit.dir);
    if (summonTileFree(battle, r, c)) return [r, c];
  }
  return null;
}

function tokenTalent(battle, owner) {
  const td = battle.tokenDef(TOKEN, owner);
  const list = td?.talents ?? [];
  return list.find((t) => t?.bb && (t.bb.def != null || t.bb.duration != null)) ?? null;
}

function machineKit(owner) {
  return {
    trait: { noAttack: true },
    install(battle, dev) {
      // PRTS 全自动造型仪: 禁疗、无敌. Untargetable alone does not stop tile damage.
      battle.addBuff(dev, { key: 'robrta:device', flags: { noHeal: true, invulnerable: true }, persist: true, allowDead: true });
      battle.on('deploy', (ctx) => {
        if (ctx.unit !== dev) return;
        const talent = tokenTalent(battle, owner);
        const defPct = num(talent?.bb?.def);
        const dur = num(talent?.bb?.duration);
        let layers = shieldLayers(talent?.desc) || shieldLayers(talent?.descRaw);
        // [ASSUMED] 2 only when the token sentence has no 层 count. The built sentence says 2层.
        if (!(layers > 0)) layers = 2;
        const [r, c] = offsetTile(dev.tileR, dev.tileC, 0, 1, dev.dir);
        const a = battle.unitAt(r, c);
        if (!a || a.kind !== 'op' || a.side !== 'ally') return;
        if (a.def?.position !== 'MELEE' && a.profile?.attack !== 'melee') return;
        if (!(dur > 0)) return;
        if (defPct > 0) battle.addBuff(a, { key: 'robrta:def', mods: { defPct }, duration: dur, refresh: 'replace', source: dev, tags: ['talent'] });
        if (layers > 0) battle.addBuff(a, { key: 'robrta:shield', shieldHits: layers, duration: dur, refresh: 'replace', visible: true, source: dev, tags: ['talent'] });
      }, { owner: dev });
    },
  };
}

function placeDevice(battle, unit) {
  const st = deviceState(unit);
  // the field cap counts the board pieces waiting to come back to their own tiles too: they return without asking it
  const waiting = (unit.mem.robrtaBoard ?? []).filter((d) => !up(d)).length;
  if (st.stock <= 0 || devicesUp(unit).length + waiting >= (unit.mem.robrtaField || 1)) return null;
  const tile = deviceTile(battle, unit);
  if (!tile) return null;
  const [r, c] = tile;
  st.stock -= 1;
  const dev = battle.spawnToken(unit, TOKEN, r, c, {
    dir: faceOwner(r, c, unit), untargetable: true, kit: machineKit(unit),
  });
  if (!dev) { st.stock += 1; return null; }
  st.devices.add(dev);
  battle.fx('summon', { x: dev.x, y: dev.y, id: dev.id, src: unit.id });
  return dev;
}

function robrta(_bb, chess, def) {
  const stockCap = Math.max(1, Math.floor(num(talentBb(chess, 0).cnt, 3) + num(traitBb(chess).cnt)));
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return {
      kind: 'duration', duration: posDur(rec),
      mods: { atkPct: num(sbb.atk), defPct: num(sbb.def) },
    };
    if (id === S2) return {
      kind: 'duration', duration: posDur(rec),
      mods: { blockCnt: num(sbb.block_cnt), defPct: num(sbb.def) },
      attack: { noAttack: true },
      onEnd({ battle, unit }) {
        if (!up(unit)) return;
        rechargeDevices(unit, num(sbb['robrta_s_2[recharge].cnt']));
        // 「技能结束时获得一个造型仪」. [ASSUMED] It is deployed at once with no separate DP payment — this battle has no placement
        // phase for unplaced stock —, up to the field cap; over it the stock alone grows.
        placeDevice(battle, unit);
      },
    };
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      const td = battle.tokenDef(TOKEN, unit);
      unit.mem.robrtaField = Math.max(1, Math.floor(num(td?.stats?.deployLimit ?? td?.deployLimit, 3)));
      const st = deviceState(unit);
      st.cap = stockCap;
      // As for 白铁, bind the actual board pieces before the initial deployment (operators precede tokens).
      for (const dev of battle.allyUnits) {
        if (dev.kind !== 'token' || dev.defId !== TOKEN || dev.ownerUnit !== unit || dev.alive || dev.deployed) continue;
        if (dev.kit) battle.offOwner(dev);
        battle._setupUnit(dev, machineKit(unit));
        deviceReturn(battle, dev, unit);
        st.devices.add(dev);
      }
      const board = unit.mem.robrtaBoard = [...st.devices];
      battle.on('deploy', (ctx) => {
        if (ctx.unit !== unit) return;
        st.stock = stockCap; // as 白铁's: the opening pieces are free, each return spends one (deviceReturn)
        // [ASSUMED] Without board pieces, place one behind her if possible, facing her.
        if (!board.length) placeDevice(battle, unit);
      }, { owner: unit });
      devicesLeaveWithOwner(battle, unit);
    },
  };
}

export default { char_484_robrta: robrta };
