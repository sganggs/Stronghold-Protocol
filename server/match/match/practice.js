import { N_ } from '../../../shared/i18n.js';
// Test matches use the existing server field stream. Clients render the same snapshots as server-owned battles.
import { FieldRunner } from '../fields.js';

export function canTest(m, ps) {
  return m.test === true && !!ps?.alive && !ps.isBot && !ps.left && !ps.spectator && ps.playerId === m.hostId;
}

export function panelView(m, ps) {
  const field = m.fields.find((f) => f.practiceOwner === ps.playerId && f.live);
  const v = {
    version: 1,
    enemyPlan: { ...ps.testEnemies },
    funds: !!ps._testInfFunds,
    mode: ps.practiceMode || 'off',
    round: m.nextTestRound || 0,
    boss: m.gd.bossRound,
    hidden: m.hiddenBossId ? m.gd.hiddenRound : 0,
    last: m.gd.lastRound,
    sp: m.gd.spRounds(),
    layers: { ...ps.layers },
  };
  if (field) {
    const tally = damage(field);
    const elapsed = Math.max(0, field.battle.time - field.zero.time);
    const units = tally.map((u) => ({ ...u, dmg: Math.max(0, u.dmg - (field.zero.units.get(u.id) || 0)) }));
    const total = Math.max(0, field.battle._pp(ps.playerId).damageDealt - field.zero.total);
    v.live = { field: field.fieldId, round: m.round, elapsed, total, units, mode: field.practiceMode };
  }
  return v;
}

function damage(f) {
  const units = f.battle.players.find((p) => p.playerId === f.practiceOwner)?.units || [];
  // The result screen reads these same stats. Attribute summons to their owner where the engine supplies one.
  const grouped = new Map();
  for (const unit of units) {
    const parent = unit.summoner || unit.ownerUnit;
    const owner = parent?.kind === 'op' ? parent : unit;
    let row = grouped.get(owner.id);
    if (!row)
      grouped.set(
        owner.id,
        (row = { id: owner.id, defId: owner.defId, charId: owner.def?.charId, name: owner.name, dmg: 0 })
      );
    row.dmg += unit.stats?.dmg || 0;
  }
  return [...grouped.values()];
}

export function resetDamage(f) {
  f.zero = {
    time: f.battle.time,
    total: f.battle._pp(f.practiceOwner).damageDealt,
    units: new Map(damage(f).map((u) => [u.id, u.dmg])),
  };
}

export function beginPractice(m) {
  const seats = new Set(
    m
      .alivePlayers()
      .filter((ps) => canTest(m, ps) && ps.practiceMode && ps.practiceMode !== 'off')
      .map((ps) => ps.playerId)
  );
  if (!seats.size) return;
  m.practiceRound = { clientCombat: m.clientCombat, seats };
  m.clientCombat = false;
}

export function restoreCombat(m) {
  if (!m.practiceRound) return;
  m.clientCombat = m.practiceRound.clientCombat;
  delete m.practiceRound;
}

export function practiceGroups(groups, seats) {
  return groups.flatMap((group) => {
    const regular = group.filter((p) => !seats.has(p.playerId));
    const test = group.filter((p) => seats.has(p.playerId));
    return [...(regular.length ? [regular] : []), ...test.map((p) => [p])];
  });
}

function targetTile(b) {
  const anchor = b.players[0]?.units.find((u) => u.kind === 'op');
  const r = b.rect;
  const row = anchor?.tileR ?? Math.round((r.r0 + r.r1) / 2);
  const col = anchor?.tileC ?? Math.round((r.c0 + r.c1) / 2);
  const offset = { UP: [1, 0], DOWN: [-1, 0], LEFT: [0, -1], RIGHT: [0, 1] }[anchor?.dir] || [0, 1];
  let best = null,
    score = Infinity;
  for (let y = r.r0; y <= r.r1; y++)
    for (let x = r.c0; x <= r.c1; x++) {
      if (!b.grid.walkable(y, x)) continue;
      const dist = (y - row - offset[0]) ** 2 + (x - col - offset[1]) ** 2;
      if (dist < score) {
        score = dist;
        best = [y, x];
      }
    }
  return best || [row, col];
}

export function practiceField(m, ps, opts) {
  const mixed = ps.practiceMode === 'mixed';
  const battle = m.newBattle({
    ...opts,
    sharedBoss: null,
    autoFinish: false,
    timeLimit: Infinity,
    spawns: mixed ? opts.spawns : opts.spawns.filter((x) => x.testAdded),
  });
  if (battle.finished) return { fieldId: opts.fieldId, kind: opts.kind, players: [ps.playerId], battle, live: false, practiceOwner: ps.playerId };
  // Only this instance opts out of victory and timeout. Explicit errors and manual stops still use forceEnd.
  battle._checkEnd = () => {};
  const key = m.gd.enemy('enemy_1007_slime')
    ? 'enemy_1007_slime'
    : opts.spawns.find((s) => m.gd.enemy(s.enemyKey))?.enemyKey || Object.keys(m.data.enemies)[0];
  const base = battle.data.getEnemy(key);
  const def = {
    ...base,
    name: N_('训练木桩'),
    moveSpeed: 0,
    atk: 0,
    def: 0,
    res: 0,
    maxHp: 100000,
    massLevel: 99,
    rangeRadius: 0,
    skills: [],
    traits: [],
    talents: [],
    lpr: 0,
  };
  const dummy = battle.spawnEnemy(key, {
    def,
    pos: targetTile(battle),
    countInTotal: false,
    ownerPlayerId: ps.playerId,
  });
  dummy.mem.practiceTarget = true;
  dummy.mem.noLeak = true;
  dummy.pauseUntil = Infinity;
  for (const method of ['kill', 'leak', '_remove', '_displaceable']) {
    const original = battle[method].bind(battle);
    battle[method] = (unit, ...args) => (unit === dummy ? false : original(unit, ...args));
  }
  if (!mixed && !opts.spawns.some((x) => x.testAdded)) {
    // Preserve the empty training field until an explicit live addition enables enemy summons.
    const spawn = battle.spawnEnemy.bind(battle);
    battle.spawnEnemy = (...args) => (battle.practiceAdds ? spawn(...args) : null);
  }
  const f = {
    fieldId: opts.fieldId,
    kind: opts.kind,
    players: [ps.playerId],
    battle,
    live: true,
    practiceOwner: ps.playerId,
    practiceMode: ps.practiceMode,
  };
  resetDamage(f);
  return f;
}

// Only these rounds opt out of the live runner's wall-clock hard stop, and only for the individual dummy fields.
export class PracticeRunner extends FieldRunner {
  start() {
    if (!this.m.sched.instant) return super.start();
    this.last = this.m.sched.now();
    this.interval = this.m.sched.setInterval(() => this.m.guard(() => this._pump()), 50);
  }
  _forceAll(reason) {
    if (reason !== 'timeout') return super._forceAll(reason);
    for (const f of this.fields) if (f.live && !f.practiceOwner) this._forceField(f, reason);
  }
  _tick() {
    super._tick();
    const now = this.m.sched.now();
    if (now - (this.lastSample ?? -Infinity) < 500) return;
    this.lastSample = now;
    for (const f of this.fields)
      if (f.practiceOwner && f.live) {
        const ps = this.m.players.get(f.practiceOwner);
        if (!canTest(this.m, ps) || ps.connected === false) {
          this._forceField(f, 'forced');
          this._emit(f);
          this.m.markPublic();
          continue;
        }
        if (ps.connected) this.m.markPrivate(ps);
      }
    this.m.flush();
  }
}

export function endPractice(m, ps) {
  const f = m.fields.find((x) => x.live && x.practiceOwner === ps.playerId);
  if (!f || !m.runner) return false;
  m.runner._forceField(f, 'forced');
  m.runner._emit(f);
  m.markPrivate(ps);
  m.runner._checkDone();
  return true;
}

export function jumpPending(m) {
  const r = m.nextTestRound;
  if (!r) return false;
  m.nextTestRound = 0;
  m.bossPool = null;
  m.teamLp = null;
  m._finalEnding = null;
  m.hiddenReached = r === m.gd.hiddenRound && r !== m.gd.bossRound;
  m.startRound(r, () => {
    if (m.hiddenReached && m.teamLp == null) m._openTeamLp();
  });
  return true;
}

// Only explicit test seats contribute additions. The source is the version catalogue,
// independent of stage, wave, bounty eligibility and the scout preview.
export function extraEnemies(m, ps, spawns, routes, right = false) {
  if (!ps.testEnemies || !canTest(m, ps)) return spawns;
  const idx = (routes || []).findIndex((r) => r?.motion !== 'FLY' && r?.start?.[1] >= 11 === right);
  const extra = Object.entries(ps.testEnemies).map(([enemyKey, count]) => ({
    enemyKey,
    count,
    time: 0,
    interval: 0.6,
    routeIndex: Math.max(0, idx),
    ownerPlayerId: ps.playerId,
    mods: { ...m.gd.enemyScale(m.round) },
    testAdded: true,
  }));
  return spawns.concat(extra);
}

export function setEnemies(m, ps, { action, key, count }) {
  if (action === 'clear') {
    ps.testEnemies = {};
    return true;
  }
  if (!Object.hasOwn(m.data.enemies, key) || !m.gd.enemy(key)) return false;
  if (action === 'spawn') {
    const f = m.fields.find((x) => x.live && x.practiceOwner === ps.playerId);
    if (!f || f.battle.finished || f.battle.aliveEnemies().length + f.battle._pending.length + count > 600)
      return false;
    const b = f.battle;
    b.practiceAdds = true;
    const idx = b.routes.findIndex((r) => r?.motion !== 'FLY');
    b._queueSpawn(
      {
        time: b.time,
        enemyKey: key,
        count,
        interval: 0.6,
        routeIndex: Math.max(0, idx),
        ownerPlayerId: ps.playerId,
        mods: { ...m.gd.enemyScale(m.round) },
        countInTotal: false,
      },
      false
    );
    b._pending.sort((a, b) => a.time - b.time || a.seq - b.seq);
    return true;
  }
  const next = { ...ps.testEnemies };
  if (count) next[key] = count;
  else delete next[key];
  if (Object.values(next).reduce((a, b) => a + b, 0) > 100) return false;
  ps.testEnemies = next;
  return true;
}
