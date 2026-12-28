# DESIGN §5, §7 — The battle engine (server/sim) and content modules

Part of [DESIGN.md](../DESIGN.md) (the index; section numbers are global).

## 5. Simulation (server/sim) — engine contract

联防 restoration (§30.13): the initial setup establishes buffs and devour attributes before restoring living
operators' exact HP ratio and total SP; summons restore SP only. Opening Egir devour does not damage a carried
survivor a second time. Forced-down carry stays out without spending an Egir revival; subsequent real knock-outs
and redeploys are unchanged. No 1% / 1-HP floor is added to a positive carried ratio.

Expanded automatic skill areas (§30.11) include 司霆惊蛰 S2's current low-terrain flood when it strictly contains the
initial area, 斩业星熊 S3's selectable air targets, and 予愿安洁莉娜 S3's initial 3-9 ∪ x-4.
Permanent range extension, control/operation cooldown and targetability still apply; normal attacks are unchanged.

Prepared 外勤医疗 map characters (§30.22) keep an earlier aggro order than ordinary initial operators. Preparation
can open their detail card and board-space range. Their `deploySeq` is still the later runtime spawn. The retained
team grant (§30.14) is unchanged.

Historical core (0.3.2 M2, history §35.22.7): `config.version.rules` is authoritative for deployment order and boss
mirror branches. First-season deployments order rows bottom to top, then columns left to right (mirrored halves use
local column order). Explicit BattleSpec version identity must match its DataSource. Historical AUTO_STOP closes
manually after half duration when the running range contains an enemy. Paid deployments compose `costMul` (default 1).
Historical content uses its own blackboards/text; gaps and assumptions are enumerated in the version audit review.

### 5.1 Battle API (implemented by the sim-core owner; consumed by match & content)

```js
import { Battle } from './sim/Battle.js'
const b = new Battle({
  seed,                       // uint32
  kind,                       // 'normal' | 'unite' | 'boss' | 'hidden'
  modeId, round,
  stage,                      // data/stages.json entry (full 19×21 grid)
  rect: { r0, r1, c0, c1 },   // inclusive field bounds
  timeLimit,                  // game seconds; boss/hidden: Infinity (overtime handled by match)
  players: [ PlayerBattleInput ],   // 1 (normal), 1–2 (unite, boss)
  spawns: [ SpawnSpec ],            // enemy schedule for this field
  routes: [ RouteSpec ],            // from the wave template, resolved to this field
  sharedBoss: SharedBossPool | null,// { hp, maxHp, damage(playerId, amount) } for boss rounds
  flags: { layerGainsEnabled: bool, dpInit: 10, dpPerSec: 1, dpMax: 99 },
})
b.step()                 // advance exactly one TICK
b.finished               // true when: all enemies dead & no spawns pending, or time limit reached, or all players' LP pools say stop (boss: match decides via b.forceEnd())
b.forceEnd(reason)
b.time                   // game seconds elapsed
b.result()               // BattleResult (below), valid once finished
b.snapshot()             // compact full snapshot (§8.4) of this field
b.drainEvents()          // array of client-facing events since last drain (§8.4)
b.on(event, fn, { priority=0, owner } ) / b.off(...)   // hook bus (§5.4)
```

`PlayerBattleInput`:
```js
{ playerId, seat, side: 'L'|'R',
  colOffset,                 // 0 for own field; +8 for the right half in unite/boss
  units: [ { uid, kind: 'chess'|'token', chessId /* golden id if elite */, tokenId?, row, col,
             items: [itemId...],                  // equipped items (golden ids when merged)
             carryState?: { hpPct, sp } | { sp } | { down: true } } ],   // unite: an operator keeps its end-of-combat HP ratio + SP, a summon its SP (no running skill);
                                                  // { down: true } = knocked out at its end: deployed, then forced out (§19.3)
  tempLayers?: { [bondId]: n }, // unite only: frozen balance inherited from own combat
  bonds: { [bondId]: { count, active, tier, layers } },   // snapshot from bondsMeta at combat start (联防: with the layers the
                                                          // helper's own combat reached, PlayerState.bondsView — §20.15)
  bandId, playerEffects: [ EffectRef ],                   // active band/choice/team effects with battle parts
  lpForBoss?: number }
```

`SpawnSpec`: `{ time, enemyKey, routeIndex, count=1, interval=0, mods: { hpMul, atkMul, defMul, speedMul }, sourcePlayerId?, bounty?: { coins, ownerPlayerId } , tag?: 'escort'|'boss'|'bounty' }`

`BattleResult`:
```js
{ time, reason: 'cleared'|'timeout'|'forced',
  perPlayer: { [playerId]: {
     killed, total,                       // enemies attributed to this player's field/half
     leaked: [ { enemyKey, mods, lpr, sourcePlayerId } ],   // for unite aggregation & LP
     perfect: bool,                       // no leaks
     layerGains: { [bondId]: n },         // IN_BATTLE gains (0 if flags.layerGainsEnabled false); what was added — capped at
                                          // the bond's room under BOND_LAYER_CAP 999 (§6.3, §20.12). 规程 boss/hidden set the flag true;
                                          // SETTLE and _finishFinal both keep the map. 盟约 boss/hidden and every 联防 leave it empty.
     coins: n,                            // bounty coins earned
     damageDealt: n, bossDamage: n, healingDone: n, deaths: n,
     unitsEnd: [ { uid, hpPct, sp, alive } ] } },   // operators + board summon pieces; sp = 技力 incl. stored charges
  bossHpLeft? }
```

### 5.2 Units & stats

`Unit` fields (minimum): `id` (int, unique per battle), `side` ('ally'|'enemy'), `kind` ('op'|'token'|'enemy'|'device'), `defId`, `ownerId` (playerId; enemies: the field owner / source), `x, y`, `tileR, tileC` (ops), `dir` (allies: UP|RIGHT|DOWN|LEFT deploy direction, §3; `sim/dir.js`), `facing` (derived horizontal sign +1 / −1: LEFT ⇒ −1), `hp`, `alive`, `sp`, `buffs[]`, `statusFlags`, `blocking[]` (ops), `blockedBy` (enemies), `liveRangeGrid` (allies: the 攻击范围 the detail card shows — the running skill's grid, else the unit's own, plus `rangeExtend`; never a kit's target-selection grid, §21.16), `form` (the model form it is in — an enemy's mode, §21.4, a 傀儡师's 替身 `'doll'`, §22.11 — UnitInfo `form`), `skin` (the owning player's skinId, display only: copied from the battle input onto the unit and published on UnitInfo; no rule reads it, and a battle's result does not include it — docs/SKINS.md, §34.23).

Base stats (from data): `maxHp, atk, def, res` (0–100), `aspd` (100 base), `bat` (base attack time, s), `blockCnt`, `rangeGrid` (ops) / `rangeRadius` (enemies, 0 = melee), `moveSpeed`, `massLevel`, `weight`, `lpr` (enemies), `dmgType` ('phys'|'arts'|'heal'|'true'), `motion` ('WALK'|'FLY'), `cost`, `respawnTime`, `spRecovery`.

**Aggregation** (`units.js`, recomputed lazily when buffs change):
- `ATK = ((base + Σflat) × (1 + Σpct) + ΣatkFinal) × Πmul` — `atkFinal` is the 最终加算 (阿戈尔's devoured base ATK, §24.7); `maxHp` the same with `hpFinal` (§37.555), `def` without one; the 卫戍 systems' "+X%" ATK / DEF / max HP (盟约, 策略, 装备, 机变 cards, per-layer 特质) are 直接乘算 and go into `Σpct` with the skills' "+X%" (`sim/constants.js DIRECT_BONUS_STACKING 'add'`, content/support `directMods`; PRTS 盟约记录 / 游戏数据基础, §20.10) — "提升至X%" effects (炎佑 ×1.5) and the char_attribute_mul 特质 stay in `Πmul`; `res = clamp((base + Σflat) × Πmul, 0, 100)`; `aspd = clamp((100 + Σaspd + base-100) × ΠaspdMul, 20, 600)` (`constants.js ASPD_MIN` 20: PRTS 数值范围 "ATTACK_SPEED 默认下限 20", §20.3; `aspdMul` = 直接乘算, 畸变恶性瘤 ×0.2, §37.514). A 规程 co-op round may add `aspdAdd` onto the data attack speed before this clamp (`spawns.js`). Skill-driven leaders whose data attack speed is 0 (铳 / 管 / 弦) keep that bonus on top of the floor of 20 (`bosses.js` `aspdFloor`, §37.353). [ASSUMED] 同盟标准 / 险境 / 绝境 take their added effects from the 路标档案馆 spawn preview (https://www.lubiao.wiki/tools/garrison-spawn-preview, data script https://www.lubiao.wiki/_nuxt/DQTTtovG.js); those lists add 0 attack speed. 同盟终极 remains the recorded list. Solo stays on the 下半 stack table.
- `interval = bat × (1 + ΣbatPct) × 100 / aspd` (blackboard `base_attack_time` is treated as `batPct`, e.g. −0.3 → 70%).
- Changing `maxHp` keeps the HP **ratio**.
- Stats are rounded only for display; the sim keeps floats.

**Elite (精锐) chess** have their own stats in data (golden chess id). The module bonus is already folded into data stats by build-data.

### 5.3 Buffs & statuses

`Buff = { key, source, duration /*s, Infinity*/, stacks=1, maxStacks=1, refresh: 'replace'|'extend'|'stack', mods, flags, onTick?, onExpire?, tags[] }`

- `removeBuff(unit, key|buff)` snapshots matching instances in reverse order, re-finds each by object identity in
  the current list, and removes/calls `onRemove` only while it is present. Its return value counts only this call's
  actual removals; nested removals are counted by their own calls. Each removal retains dirty stats, flags and
  last-instance status events; it does not invoke `onExpire`. New instances added by callbacks wait for a later call.
  [ASSUMED] Re-entrant extension API policy, not an official gameplay rule (§35.5; SIM §3).
- `mods` keys (all optional, additive within a key): `atkFlat, atkPct, atkFinal (最终加算: after the percentages), atkMul, defFlat, defPct, defMul, hpFlat, hpPct, hpFinal, hpMul, resFlat, resMul, aspd, batPct, blockCnt, rangeExtend (tiles), moveMul, dmgDealtMul (multiplicative, e.g. 1.2), dmgTakenMul, physTakenMul, artsTakenMul, trueTakenMul, defIgnoreFlat, defIgnorePct, resIgnoreFlat, resIgnorePct, dodgePhys, dodgeArts, healingDealtMul, healingTakenMul, spRecoveryFlat, spRecoveryMul, maxTargets (+n), shield (absorbs damage; consumed)`.
- `flags`: `stun, freeze, sleep, silence (no skills), disarm (no attacks), stealth (untargetable by enemies/ops unless blocked or revealed — an operator's radius area damage skips it too, `Battle.foesInRadius`, PRTS 作战机制 §AOE伤害判定, §21.19, and so do an enemy's area effects and buff auras unless the 隐匿 ally blocks that enemy, `targeting.js areaSelectable` / `auraSelectable`, §22.12; an enemy's 隐匿 returns only 3 s after a block ends, or after its PRTS page's "（解除阻挡N秒后恢复）" — `stealthOff` buffs, `targeting.js enemyStealthed`, §22.8; an enemy's b.snap stealth bit is set only while its 隐匿 is on, §21.4), camou (an ally's 迷彩: like stealth for enemy targeting and on screen, but not 隐匿 for 隐匿 conditions — 叙拉古, 家族徽章; §20.2 — and an enemy's splash and other area effects still hit it, ba.camou "无法躲避溅射类攻击", §22.12), liftoff (an ally's 起飞, 蒂比's skills: it blocks flyers only and has 对地规避 — no ground enemy selects it, so no selected damage or status of one lands, while what selects nobody still does: `ignoreSelect` / 无来源 — 无视无法选择 abilities, direct picks, flying units' blasts, a debuff's ticks; it stays a ground unit on its tile; `targeting.js evadesGround`, §21.22), invulnerable, unblockable, levitate, fear (enemy: cannot attack, unblockable, runs to random tiles of the ±45° fan away from the source; no source or itself as source = inside its own tile — `fear.js`, §20.4), taunt (+aggro), cold, noHeal (no heals from others: 禁疗 summons and 孤立 units; an HP-regen attribute still applies — PRTS 安洁莉娜 备注), healFree (禁疗 that stops the unit's own heals too, shown as the status 'healFree': 史尔特尔's 余烬 sets it with noHeal — only an HP-regen attribute and her S3's "无视禁疗" start heal pass, §22.7), isolated (孤立: no friendly selector picks it — no heal, buff, aura or talent of an ally, `Battle.allySelectable`; §20.3)`.
- **Status catalogue** (`buffs.js`, keys used by content): `stun`, `freeze` (stun + res −15), `cold` (aspd −30; a second cold while cold ⇒ freeze for the longer of the two unless immune — on an enemy the pair becomes the freeze, no cold left; SIM.md), `sleep` (stun; ends on damage? no: in AK sleep = untargetable & unable to act; keep AK: untargetable & inactive), `slow` (moveMul), `bind` (moveMul 0), `fragile` (dmgTakenMul), `artsFragile` (artsTakenMul), `silence`, `fear` (the 恐惧 walk, `fear.js`), `burnGauge`/`necrosis`/`neural` element gauges (see damage), `stealth`, `camou` (迷彩, its own keys: 寒芒克洛丝 S1; off while the holder blocks, `kits/shared/camou.js`, §37.541: 忍冬 S3 `vulpis:camou` until her next cast, 暴雨 S1 / S2, 乌啾 S2), `reveal`.
- Immunities from enemy data (`stunImmune`, `silenceImmune`, `sleepImmune`, `frozenImmune`, `levitateImmune`) are honoured by `applyStatus`; a unit both `invulnerable` and `untargetable` (a 重生, a 永久无敌 leader part) takes no status from the other side at all (PRTS 无敌 "无法被不同阵营选中", §21.19). Flag `selfBound` = 自缚 (守墓石像's 转换模式, the 自缚 leaders) beside its `noMove`: 余 S2 never teleports such a unit (束缚 sets `noMove` only).
- Same-named debuffs on an enemy (奥术's arts damage taken, 灵知 坚冰, the 莱恩哈特 / 缄默德克萨斯 RES cuts): one instance per target whoever applies it, the strongest wins (`Battle.applyStrongest`; PRTS 作战机制 "同名buff…只能表现出一个" — strongest rather than latest [ASSUMED], §20.10). PRTS 盟约记录's current 奥术 note fits this under the default overlap; an equal re-hit refreshes the instance (an earlier PRTS wording forbade re-applying while one's own lasts) [ASSUMED, slightly stronger] (§21.7).

### 5.4 Hook bus (the only way content plugs in)

`battle.on(name, handler, { priority, owner })`; handlers run in descending priority, then registration order. Handlers receive a mutable `ctx`. Events:

| name | ctx | notes |
|---|---|---|
| `battleStart` | `{}` | after initial deployment |
| `deploy` | `{ unit, initial }` | ops/tokens/enemies spawn |
| `tick` | `{ dt }` | every tick after movement & attacks |
| `beforeAttack` | `{ attacker, targets }` | may modify `targets` |
| `attack` | `{ attacker, targets, isSkill }` | an attack was performed |
| `hit` | `{ source, target, dmg }` | before mitigation; mutate `dmg` (DamageInfo) |
| `damaged` | `{ source, target, amount, type, dmg }` | after application |
| `heal` | `{ source, target, amount }` | before application (mutable amount) |
| `fatal` | `{ unit, source, credit, dmg, amount, prevented }` | HP would reach 0 — fired by every HP loss of a unit without a boss pool (hits of any type, element bursts, 无来源 damage, `loseHp`); set `prevented`. Order: kits' own savers (10 … −60) → items' 不死 (坚固维式重锤, once per deployment) `PRIO_REVIVE` −100; a running 坚固 window's hook sits at `PRIO_UNDYING_HELD` −99, before a 傀儡师's switch to its 替身 (−100, ahead of the lock — a 本体 holding 不死 does not switch, §22.11). The 复活 are no `fatal` savers since 0.2.0: they answer the knock-out (`death`, below) |
| `kill` | `{ killer, victim }` | victim hp reached 0; a `killed` ability that keeps the enemy alive (a knock-out into a 重生 / form change, §21.4) hides it from every later handler, the kill count, credit and the bounty |
| `death` | `{ unit }` | unit removed (ops may redeploy later); the `die` event and the death hooks fire only on removal. Knock-out revives redeploy the operator at once inside it, free, where it lies (PRTS "“复活”的实现方式为：…下次部署的再部署时间和费用归零": the 被击倒时 and 部署时 effects both run, a deploy-timed skill (`activateOnDeploy`) started anew: §25.17.5): items' 复活 (M3茧甲) `PRIO_RESPAWN` 13 → 埃芒加德 `PRIO_BAND_REVIVE` 12 (both `items/battle.js reviveNow`, ctx `revivedBy`) → 阿戈尔 5's first-knock-out revive 11 (a knock-out by the battle-start devour waits for the last devour pass, then the knocked-out members go by board position: §25.22.5) → 不屈 10, which does not stand the operator up inside `death`: it banks a free deploy (`indomFreeDeploy`), sets the respawn timer to 0 and claims the death (`revivedBy`), and the redeploy phase of the same tick stands it up where it lies (the official card buff `UNTIL_NEXT_SPAWN`, respawn time and cost 0), so a second lethal hit in the same tick rolls again (§37.491) |
| `skillStart` / `skillEnd` | `{ unit, skill }` | |
| `ammoUsed` | `{ unit, left }` | per ammo consumed |
| `spGain` | `{ unit, amount }` | mutable |
| `statusApplied` | `{ source, target, status, duration }` | after immunity check |
| `blocked` | `{ blocker, enemy }` | enemy became blocked |
| `unblocked` | `{ blocker, enemy }` | a block ended, before the allies' attacks of that tick (`Battle._blockEnded`: displacement, hiding, removal, the blocker's death / retreat, a block count drop; §37.514) |
| `enemySpawn` / `enemyLeak` | `{ enemy }` | |
| `battleEnd` | `{ result }` | may add layer gains / coins |

Settlement operations take object requests; [short examples](../../server/sim/AGENTS.md) and
[request types](../../types/attack.js) define their supported options. `source` is actual source; `credit` defaults
to it and independently owns damage/kill statistics. HP damage (`phys/arts/true/elemental`), element-gauge intake,
typed HP loss, healing and gauge recovery are separate operations. `DamageInfo` is the normalized instance;
native class (`attackType`), instance route (`applyWay`) and attack behavior (`isAttack`) are independent.
Legacy positional calls remain supported; true damage does not replace HP loss.
The ignoreSelect (no selection) option bypasses the relevant selection-immunity guard for direct or existing effects.

DamageInfo: `{ amount (pre-mitigation), type: 'phys'|'arts'|'true'|'elemental'|'element', element?: 'burn'|'necrosis'|'neural'|'apoptosis', atkScale, defIgnoreFlat, defIgnorePct, resIgnoreFlat, resIgnorePct, mul (multiplier), canDodge, attackType ('NONE'|'NORMAL'|'SPLASH'|'BUFF'|'ADDITION', PRTS 伤害分类), applyWay ('NONE'|'MELEE'|'RANGED'|'ALL'), dodgeMode?, calculation? ('base'|'precomputed'|'resolved'), isSkill, isSplash, isAttack (attack behaviour only), ignoreSelect (no selection — a 无视无法选择 ability, a direct pick, a debuff's tick: it reaches an airborne 起飞 ally, §21.22), tags[] }` (server/sim/attack/helpers.js makeDamageInfo; object requests: types/attack.js).

Engine helpers (content must use these, never touch internals): `battle.dealDamage({ source, credit?, target, amount, type, … })` (or the positional `battle.dealDamage(source, target, dmgInfo)`), `battle.dealElementDamage({ source, target, amount, element })`, `battle.dealHPLose({ source, target, amount, type? })` (流失; positional `(target, amount, opts)`, `opts.type` likewise), `battle.heal({ source, target, amount, mode? })` / `battle.heal(source, target, amount, {overheal=false})`, `battle.healElement({ target, amount, element? })`, `battle.applyStatus(target, key, { duration, source, value })`, `battle.addBuff(unit, buff)`, `battle.removeBuff(unit, key)`, `battle.spawnToken(ownerUnit|playerId, tokenId, row, col, opts)`, `battle.spawnEnemy(enemyKey, { routeIndex, pos, mods, tag })`, `battle.addProjectile({ from, to|target, speed, onHit, visual })`, `battle.push(e, force, { from, dir, fixed, fixedAngle, inward, effect })` / `battle.pull(e, force, { to, center, stop })` / `battle.pullToFront(e, unit, force)` / `battle.forceLevel(e, force)` / `battle.pushDistance(e, force, { effect })` (the official 力度 − 重量 tables, §20.3; a 静态刚体 — data `staticBody` — is never moved, §21.9; a push / pull then holds the enemy in its 失衡 state — no walking, normal attack or skill — for the PRTS 位移时间 / force window, 0.2.2, SIM.md §6; `battle.displace(e, dir, distance)` is the raw mover), `battle.allySelectable(a, by)` / `battle.alliesFor(by, ownerId)` (friendly selection, skipping 孤立 units, §20.3), `battle.unitsInGrid(unit, grid)`, `battle.enemiesInRadius(x, y, r)` (every enemy: enemy-side auras / heals, collisions), `battle.foesInRadius(x, y, r)` (the enemies an operator's area effect can select — no untargetable, no unblocked unrevealed 隐匿 enemy; PRTS 作战机制 §AOE伤害判定, §21.19), `battle.alliesInRadius(x, y, r, ownerId?)`, `battle.addLayers(playerId, bondId, n, reason)` (no-op when gains disabled; at most the room left under `BOND_LAYER_CAP` 999 — `shared/constants.js layerGainRoom`, §20.12; records into result), `battle.loseHp(target, amount, { source, from, sourceless })` (流失 — it skips the damage events: no 受击回复, TAKE_DAMAGE, shield or counter, `attack.js isHpLoss`; only for what the official calls 流失 — "N 真实伤害 per second" effects such as 源石溶剂 are `periodicDamage` damage, §21.12; a 物理流失 is first reduced by the target's DEF, 阿戈尔's devour, §21.19; `sourceless` = 无来源, `source` keeps the credit — leader parts pass damage on 1:1 with it, §20.10), `battle.addCoins(playerId, n)`, `battle.fx(kind, params)` (client VFX event), `battle.rng()` (never `Math.random`), `battle.getPlayer(playerId)` (bonds/band/effects view), `battle.redeploy(unit)` (on its rest tile: where a knocked-out operator lies, else its home; `battle.isReservedTile(r, c)` = a tile no automatic placement takes, `battle.downOn(r, c)` = the knocked-out operator lying there, whose tile no ally deploys or moves onto — §21.24), `battle.after(seconds, fn)` (scheduled callbacks), `battle.every(seconds, fn)`.

Wild Mane S2 (`skchr_wildmn_2`, force 1 in the official skill table) uses the directional push correction
even behind her: >45° off deployment or <0.25 tile becomes radial away with force level −2 (client
`knockback[dir]`, `_useSourceDirection: true`, `_decreaseForceLevelWhenNotInDirection: 2`; PRTS 推与拉).
The maintainer's 2026-10-19 official recordings (#782, §35.10) supersede §32.14.9's `keepDir` exception;
no other kit used it. Rear means a negative dot product against her field deployment direction, including the
mirrored right boss half; attack animation turns never change it. Rear weight-1 hits measure about 0.09 tile,
matching `PUSH_TILES_EFFECT[-2] = 0.085`; weight 0 uses 0.374, weight ≥2 moves zero.
**[ASSUMED]** This change preserves front/side/near-front distances by task scope and selects the effect column
only for rear hits. The footage also suggests a 1.56-tile front push; it does not establish an official
rear-only effect classification. Other weights and unrecorded rear angles use the same PRTS column [ASSUMED].

### 5.5 Combat rules (engine)

- **莱塔尼亚's enemy-shaped summons** (`content/bonds/lethania.js`, §37.140): NOTE and CHORUS are allied tokens with explicit adapters, since `normalizeToken` would give these enemy records generic token defaults. A killed enemy creates one summon at the center of its death tile: NOTE normally, or CHORUS in place of NOTE at the six-operator tier according to the bond probability. At that tier, a qualifying own operator's knock-out also triggers one summon, using the same NOTE-or-CHORUS probability. The version bond blackboard supplies the probability and summon caps. The summoned owner is the bond's player, independent of the death position. [ASSUMED] On a shared field, every installed player's bond observes every enemy knock-out; the local rules do not filter by killer or field owner. These marked tokens are continuous entities: they may overlap another unit or non-deployable road, never own an `_occ` deployment slot, and are scanned separately by the blocker using their actual coordinates. A NOTE born with attackable enemies on its birth tile enters a local mode: candidates must occupy that tile and be within the selector's 0.5 raw radius plus the target collider. A target blocked by another ally remains attackable and is never stolen. If an unblocked local target is in contact and NOTE has capacity, NOTE takes the nearest eligible one through the normal block-capacity check [ASSUMED nearest tie]; without capacity it still attacks. `acquireTargets` and the attack-commit snapshot use only current birth-tile candidates until that set empties, after which NOTE returns permanently to global selection. A NOTE with no local birth candidate starts globally; CHORUS always uses global selection. CHORUS uses a strict 2.4 raw radius plus the target collider, so its blocked-target exception does not extend that range. They use four-neighbour ground BFS through terrain only, with real movement speed; friends, other pursuers and downed bodies do not block the route. Both pause while unable to act, under `noMove`, during their attack clip, or while holding an enemy. The shortest route to a selectable target and its fixed direction tie order are [ASSUMED]. When no living deployed enemy remains, each summon captures its own current tile center at the first empty-field tick (or when the field transitions from enemies present to none) and returns there. A new enemy clears that per-unit idle target. Capture happens before movement-state gates, while movement itself still respects them; both summon types are created at the death tile center before any empty-field tick. A living but unselectable enemy is not an empty field. Spawns on a non-ground death tile remain at its center, but the helper does not infer how to walk off it. The ranged record lacks an anti-air selector field, so CHORUS is allowed to select flying enemies [ASSUMED]. Each living CHORUS grants every owned 莱塔尼亚 operator +20 ASPD across the field (stacking per CHORUS; §37.257), not to itself. After 3 attacks (`Sk1`, `spCost: 3`), CHORUS's next attack strikes twice (two 100% ATK arts hits sharing `attackId`), then resets; [ASSUMED] both hits resolve back-to-back on projectile impact and silence does not block the cadence (§37.350). Both NOTE and CHORUS hold 禁疗 (`abnormal: ['healFree']`, permanent `noHeal` + `healFree` flags per PRTS): healing abilities cannot select or directly heal them, while HP regeneration (`hpRegen`) still restores their HP.

- **Prepared 外勤医疗 slot**: 预备干员-医疗 is visible on the field during preparation. At `battleStart`, the elite count
  chooses either that medic or its Touch replacement for the same slot. [ASSUMED] This replacement does not move the
  slot behind the ordinary starting operators in effective deployment priority: both variants receive an earlier
  `aggroSeq`, while their actual `deploySeq` still records the later runtime creation and guards deployment-scoped
  effects. On a shared field, prepared slots follow player order [ASSUMED]. An ad-hoc map-character spawn during
  combat retains ordinary summon priority. See §30.22 and SIM.md §1.
- **Initial deployment** at t=0, free: operators by column — the left column first, top to bottom within a column (right-side boss player: from its own left, the highest field column) — then the summons (PRTS 卫戍协议/帮助 "按从上到下>从左到右的顺序部署。优先部署干员，随后为召唤物", read as a scan: down each column, the columns left to right — the order PRTS gives the 阿戈尔 devour, "更靠左和靠上"; row-major until 0.1.3, §23.23; `aggroSeq` ranks every start-of-battle summon after all operators) — a skill's placed summon (赫默 医疗探机, 巫恋 诅咒娃娃) included, once and free ("所有手动部署的召唤物，无视所属干员的持有状态…作战开始时立即部署一次"; afterwards it re-appears on its tile each time the owner's skill gives one, §20.1); on a shared field (联防, boss) the players' i-th operators deploy together [ASSUMED]. Deploy effects fire (`deploy` with `initial: true`). Then operators carried into 联防 knocked out (`carryState.down`) are forced out (`FORCED_EXIT`, HP 0, §19.3). Then `battleStart`, after which the forced-out operators' timers are re-read (redeploy-time effects that start with the battle, e.g. 机变 征召, cover them too).
- **全自动造型仪** (罗比菈塔, `kits/ops/ver-robrta.js`). The pieces the player put on the board, under 白铁's craftsman rules: they deploy free at the start, her stock is full after each of her deployments, a piece that left is back on its own tile after its redeploy time for its cost and one of the stock, and all leave with her. No piece on the board, no device; the one 技能2 gives at its end goes to the stock. A device has 无敌 and 禁疗, stands 25 s (its talent's `duration`) and withdraws. While it stands, the operator or summon on a 近战位 tile of its 1-1 has DEF +33 % (one bonus whatever the number of devices) and its 护盾: 2 layers that belong to the device, spent by whoever stands there one after another, before any other shield (client prefab `token_10018_robrta_mach`, PRTS 备注; §37.536, PR #1102).
- **DP**: per player, start 10, +1/s, cap 99; used only for auto-redeploy (dead op: after `respawnTime`, if the tile it lies on is free and DP ≥ cost ⇒ redeploy there with full HP, SP = initSp). A knocked-out operator (and, since 0.1.2, one forced out by its own effects, §22.15) stays **down** on the tile it fell on — its own home when it fell on another board piece's home (that piece on the field or not) and its home is free, and 乌尔比安 knocked out while his S3 has moved him always on his deployment tile when it is free (the owner's deviation of 2026-10-07, `Unit.downAtHome`, §25.17.3) — until it redeploys there, and no ally deploys or moves onto that tile meanwhile (PRTS 卫戍协议/帮助 §作战阶段 单位部署; `Battle.downOn` / `restTile` / `_layBody`, §21.24; b.snap `down`, §18.3: counting / waiting for DP / its tile taken, a safeguard) — also one that entered 联防 knocked out (`FORCED_EXIT`, its full redeploy timer — confirmed by the user — with the battle-start redeploy effects, §19.3); summons, devices and enemies leave at once.
- **Blocking** (contact radius, PRTS 游戏数据基础 §阻挡半径 / 作战机制 "中点判定…案例：阻挡"; `constants.js BLOCK_RADIUS`, `Battle._checkBlock`, §19.2): an operator with free capacity blocks an unblocked, blockable enemy whose position lies within its block radius of its centre — ground 0.7071 (squared 0.49999037), 0.8944 × the blocker's 阻挡半径倍率 for blockFly units vs flyers (起飞; mod `blockRadiusScale` = 倍率 − 1 — PRTS 游戏数据基础 "飞行阻挡半径 = 0.8944 × 阻挡半径倍率", 凯尔希·思衡托 +0.23), devices 0.4472 (阻隔工事 / 障碍物); air units (FLY, 近地悬浮, 浮空) only by blockFly units. A ground enemy is never blocked by a unit standing on a tile ground units cannot pass (围墙 / 围栏: PRTS 地形机制 "部署在其中的单位，若当前阻挡类型为'地面阻挡'则无法阻挡敌人" — an enemy pushed or pulled against the fence walks on; air blocking there stays [ASSUMED], §21.23) nor by an airborne (起飞) unit, which blocks flyers only (§21.22). An enemy holding 不可阻挡 (PRTS 异常效果 BLOCK_FREE 「无法阻挡/被阻挡，自动解除阻挡」) — `unblockable` (恐惧, 诱导, enemy abilities), 浮空, and 沉睡 (SLEEPING = 无法行动+无敌+不可阻挡) — is never blocked and is released at once: a sleeping enemy frees its blocker's slot, stays where it is and, once awake, is blocked again only by a blocker with room (§24.9). The nearest such operator wins (ties: scan order [ASSUMED]). It is re-checked every tick, moving or not, so another operator in contact with room takes the enemy over when its blocker dies, is withdrawn or is stunned, and an operator whose capacity frees up grabs an overlapping enemy; one that finds no room walks on. A stunned or frozen enemy is checked too — 晕眩 / 冻结 hold no 不可阻挡 (PRTS 异常效果: the STUN / FROZEN state machines stop its moves and attacks) —, so an operator redeployed beside a held enemy blocks it where it stands and lifts its 隐匿; one held short of contact is blocked once it walks in after the status (GitHub #232; until 0.2.0 the check waited for the status to end). A head-on enemy stops at contact (≈ 0.71 tile), outside the blocker's tile. Enemy uses `blockCnt` capacity (default 1). Blocked enemies stop moving and attack their blocker if melee (or anyone in range if ranged, blocker first). **Every blocker** — melee units (重装要塞 / 领主 / 哨戒铁卫 included), summons and a ranged operator on a melee tile alike — whose attack hits enemies may always target the enemies it blocks, in range or not, whatever its facing, and targets them first — a 速射手's air priority (优先攻击空中单位) excepted, which comes before the enemy it blocks (the owner's decision of 2026-10-08, GitHub #220) — ("可以选择且优先选择阻挡单位", PRTS 选择器; the user's rule after playtest #6, "阻挡了就一定要能打到", where the enemy stands; `Battle.blockedTargets`, `targeting.js sortEnemyTargets`; §20.3 — it replaces the playtest #5 QA's melee-only restriction of §19.2). A healer (dmgType `heal`, or a skill attack turned into a heal) selects injured allies only and keeps healing while it blocks (PRTS 卫戍协议/帮助 "对于医疗干员（咒愈师分支除外），攻击目标为需要治疗的单位"; §21.17); 咒愈师 follow the blocker rule. The huge leaders are 自缚 + unblockable (§7).
- **Operator attacks**: every `interval` s if a valid target exists; targets = up to `maxTargets` (default 1) from `unitsInGrid(rangeGrid)` (a `rangeAoe` profile — 阵法术师, 轰击术师 — takes every selectable enemy in range, §21.18; 「同时攻击阻挡的所有敌人」 — 强攻手 / 重剑手 / 推击手 and the skills worded so, `hitAllBlocked` — up to the block count, never fewer than 1, since 0.2.0: PRTS 分支特性信息 "普通攻击最大目标数等于阻挡数（不会低于1）"), priority: (1) the enemies it blocks (every blocker, in range or not, §20.3), (2) profession/trait priorities (e.g. fly-first snipers, `trait` text parsed by build-data into `targetPriority`), (3) enemy with the **least remaining path distance** to its goal, ties → earliest spawned. Melee (no ranged trait) and ground-only attacks cannot hit air units (`Unit.isFlying`: FLY, or a 近地悬浮 / 浮空 enemy — PRTS "算作空中单位", §19.1). Stealthed enemies can't be targeted unless blocked or revealed — or within 3 s of a block's end (§22.8). Ranged ops fire projectiles (speed ~12 tiles/s, instant for melee/arts-beam classes as data indicates); damage applies on impact; a 锁定攻击范围 AoE (`rangeAoe`) strikes every selectable enemy on its range at once with instant hits (§21.18). When an attack starts, strikes and is over follows the official client (`attackClock.js`, §37.557: the clip's wind-up, the interval counted from the swing's start, 空A); how its hit gets there too (`flightOf`, §37.558). An attack that is due on this tick is committed before enemies move (`noteAttackCommit`, §32.14.9): if the search after that move is empty, it still starts at the committed target and the projectile chases. `rangeAoe`, `allInRange` and heals still select at the strike. A target that died or became unselectable is dropped.
- **Healers** (`dmgType heal`): target the ally in range with the lowest HP% below 100%, never a 禁疗 / 孤立 unit (tokens.json `abnormal`, `noHeal`; §20.3; 史尔特尔 during 余烬, §22.7), and never the enemies they block — also while blocking (§21.17); do nothing otherwise (SP still regenerates).
- **Enemy AI**: follow the route (checkpoints; WALK paths recomputed on the grid when devices change); when blocked stop & fight (`dmgType 'none'` enemies never attack unless content arms them through `e.profile` — 转译基底's armed forms, §21.4); ranged enemies (`rangeRadius > 0`) attack ops whose 0.25 collider touches their radius (centre distance ≤ `rangeRadius` + 0.25, §3, §20.4): the enemy's own target rule filters the candidates first (`profile.canTarget`: 只攻击地面单位 …), then priority blocker → special priority → highest taunt → **latest deployed** (`aggroSeq`) — PRTS 索敌 "阻挡→特殊优先级→仇恨值→最早出现"; a stealthed ally is attacked only by the enemy it blocks (§19.1) — and not even by that one when its 索敌不受阻挡影响 (自制投石机, `profile.blockFree`: it selects as if unblocked, §25.18) —, and an enemy's area effects — splash, blasts, area skills, zones, jumps — and buff auras skip it unless it blocks that enemy, while 迷彩 does not protect from splash and the other area effects (`targeting.js areaSelectable` / `auraSelectable`, §22.12); an airborne (起飞) ally is never a ground enemy's selection — picks, area damage, zones and statuses skip it, while 无视无法选择 abilities, direct picks, debuff ticks and flying units still reach it (§21.22); unblocked, they stand for each attack's clip (enemies.json `attackAnim`: its wind-up before the strike and the rest of the clip after it, shortened when the attacks come quicker than the clip; `ATTACK_PAUSE = 0.35 s` after the strike when no clip is known; a 「不停止移动」 attacker never stops; §22.14); any enemy whose block ends after its strike (its blocker stunned by it, knocked out, retreated) stands for the rest of that clip too — PRTS 状态机: the enemy's COMBAT state ends with its attack — and a displacement ends a stand (0.2.0) and holds the enemy in its 失衡 state (0.2.2: no walking, no attack started, no skill — PRTS 失衡位移机制). A 持续施法 (狂欢式演奏, 死亡之眼: the `ab:channel` buff) holds only the walking for the whole channel, like an attack clip's stand — route waits, the leak and a 恐惧 go on — and the skill's cooldown restarts at the channel's end (§37.56). Every enemy attack strikes at its clip's damage frame after its swing starts — the first one of a contact too —, and a stun / freeze / sleep / 浮空, hiding, 缴械, 恐惧 or 战栗 (blocked) before that frame cuts the swing: no strike, the next swing starts from its wind-up (0.2.0, `ai.js attackWindup`; PRTS 状态机 / 异常效果 STUNNED; no clip known: no wind-up). The swing locks the allies it had when it started (PRTS 作战机制 §AOE伤害判定: a locked attack still hits them when the wind-up ends, §32.14.9). Leaving range does not cut it: melee settles on the locked ally, a ranged shot chases. A dead or unselectable target (隐匿, 沉睡, 无法选择) is skipped and the cooldown still elapses. FLY enemies ignore ground obstacles (only blockFly units block them) and follow their checkpoint route. A feared enemy runs between random 恐惧可达地块 away from the source (PRTS 诱发移动; `fear.js`); 恐惧 outranks 诱导; the 恐惧 / 诱导 walks re-plan from where the enemy stands after a push or an obstacle change, and the route re-plans when they end (§20.4).
- **枯朽之种 self-destruct** (`enemy_1269_nhfly`): within its data range of 2 tiles it locks an operator and becomes an enemy projectile moving at 10 tiles/s (PRTS 枯朽之种). Its model follows the projectile and is not selectable, blockable or damageable during that flight. The hit deals its cached physical ATK and removes the seed. 逻各斯 S3 slows the projectile to 5% while it is in his attack range and clears it when the skill ends (PRTS 逻各斯 S3). [ASSUMED] If the locked operator leaves before impact, the seed bursts harmlessly at the last position.
  枯朽萃聚使徒's BornBugs releases three 枯朽之种 0.7 s after casting, where it cast and one tile to either side,
  also when it is knocked out in between. It stands for the 0.833 s of the cast, and the cooldown runs from the end of it.
- **Damage** (the ordered settlement, 0.3.2: §35.30–§35.32; SIM §4): phys `max(A − (1 − defIgnorePct)·max(0, D − defIgnoreFlat), 0.05·A)`; arts `max(A × (1 − R′/100), 0.05·A)` with `R′ = min(100, (1 − resIgnorePct)·max(0, R − resIgnoreFlat))` — fixed penetration before the percentage (PRTS 游戏数据基础 伤害公式); true = A; 元素伤害 ('elemental') `max(A × (1 − 元素抗性/100), 0.05·A)`; `A` already carries the caller's attack scale and, for arts, the target's 法术攻击加算 (`artsAttackAddition`, target calculation). The stages: `hit` → the source's calculation (`damageCalculate`; not for `calculation: 'precomputed'` / `'resolved'` requests) → the target's (`damageCalculateTarget`) → the formula × `dmg.mul` × the source's `dmgDealtMul` (× phys / artsDealtMul) → `damageOutput` → `damageBeforeApply` (source) → `damageApplying` (target) → **限伤** → the target's injury effects in priority, then acquisition order (PRTS 伤判效果: 脆弱 / 庇护 and the other damage-taken multipliers — 元素伤害 takes 元素脆弱 (`elementalTakenMul`) alone, not `dmgTakenMul`, 脆弱 = "受到的物理、法术、真实伤害提升" —, fixed reductions — the strongest per name and HP type; differently named ones stack (name = `reductionGroup`, else the buff key) —, barriers and count shields (a typed one only its types), held dodge / block effects; a cancellation stops the later defences, observers still run) → `hpDamage` and transfer reservations → the HP step (special HP maps only the HP delta). **限伤**: on a leader (`isBoss` — the 10 bossInfoDict enemyIds and their mirrored copies; never parts, drones or escorts) in a `'boss'` / `'hidden'` battle a hit whose estimate (after the source multipliers and the target's damage-taken multipliers) has `ceil(estimate) ≥ 300000` is cancelled — no HP or pool loss, no credit, no damage number, no `damaged` / kill (`shared/constants.js BOSS_HIT_LIMIT`, `attack/health.js leaderHitCancelled`, before the injury effects, its exact position [ASSUMED]; `dealHPLose` too — a part's 传递, but not 胄's drone link, a share of the pool that is no hit (`noHitLimit`, §25.13.4); the client's `MAX_BATTLE_DAMAGE`, §20.12). Typed HP loss applies its mitigation once and skips the injury effects. The red number compares that final damage, after barriers and `hpDamage`, with the expected damage (PRTS 作战机制 「伤害红字」). Element damage fills a gauge (1000; enemy leaders 2000) × `elemTakenMul` × max(0.05, 1 − 损伤抵抗/100), 损伤抵抗 = data `epResistance` (PRTS 元素; the 5 % floor of DMG_e, PRTS 游戏数据基础). An element fill on a target with no HP left is refused (attack.js `hasHp`: no burst on a corpse). A full gauge bursts with the official effects of the unit's entity class — enemy-class allies keep the enemy burst and the leader capacity, independent of the current side (§35.32) —, as **无来源** damage (no damage-dealt multiplier or penetration of the unit that filled the gauge, which keeps the kill and the stats; §19.5) of the ordinary kind — on an operator a phys / arts dodge or an injury dodge cancels the burst's HP damage while the burst status and cooldown stay (native `ep_break_*` NoSourceDamage without a cancellation mask; v0.3.1 made it undodgeable, §35.32) (sim/constants.js `ELEMENT`; operators: 灼燃 1200 arts + RES −20, 神经 stun 10 s then 1000 true, 凋亡 15 s of 阻回 (`noSp`: no SP gain of any kind) + 静默 with −1 SP/s and 100 arts/s, 侵蚀 DEF −100 then 800 phys; enemies: the "·我方" terms). Every burst starts a **爆发冷却** = its duration (灼燃 / 神经 / 侵蚀 10 s — enemies' 侵蚀 8 s — 凋亡 15 s) during which NO element of the unit fills or can be recovered; when it ends every gauge of the unit resets (§18.3).
  萨卡兹悖谬暴虐兵长 uses `AOEAttack.atk_scale` before DEF on the opening strike for both its primary target and adjacent allies. A stun that cuts
  that first swing loses it.
- **搏命养家者** (`enemy_10196_ubba`, act3, §37.528, PR #1106): multiply physical and arts damage to enemies within
  1.7 tiles by `1 − Talent1.damage_resistance` at `damageApplying`. [ASSUMED] Once per hit however many sources cover
  the target (same-key buffs override each other, `disableOverride` false, as 庇护). [ASSUMED] Include self, use current centre
  distance and suspend hidden or carried sources. No warning mark provider was found in either act3 dataset,
  so pursuit remains inactive [ASSUMED]. The separate `_2` variant is unchanged.
- **水遁忍者** (`enemy_10116_ymgtop`) 漩涡形态: each tick deals 100% ATK physical. The hit buff `ymgtop_m1_t[rotate_attack]` reads a
  plain `atk_scale` (absent, default 1); `RotateDamage.attack@atk_scale` 1.2 belongs to the ability borrowed to select targets,
  so PRTS's 120% is not used (two in-game rounds match 100%).
- **Leak**: an enemy reaching its goal is removed, counted as leaked for its field owner (`sourcePlayerId` for unite). LP accounting is done by the match, not the battle.
- **Results**: `damageDealt` / a unit's `dmg` count only HP removed from the other side — a unit's own drain or 流失 and friendly damage are the target's `taken` only (§21.12).
- **End**: all spawns done and no enemies alive ⇒ `cleared`; `time ≥ timeLimit` ⇒ `timeout` (remaining enemies = leaked). Boss battles end when the shared boss pool reaches 0 (victory) or the match forces an end (team LP 0). A pool holding less than 1 HP is empty (`constants.js BOSS_POOL_MIN_HP`: the hit, or the per-player credit, that would leave less takes the rest; §20.5).

### 5.6 Skills (skills.js + kits)

SP: `spType` `INCREASE_WITH_TIME` (+`spRecovery`/s), `INCREASE_WHEN_ATTACK` (+1 per attack), `INCREASE_WHEN_TAKEN_DAMAGE` (+1 per hit taken); starts at `initSp`; no SP gain while a duration skill is active. `maxChargeTime > 1` ⇒ charges.

波登可 S2 (§37.535, PR #1113, every version) selects on activation. The cast holds SP for the 1.1 s clip and throws at
0.7 s. Only the bottle's arrival creates the 5 s cloud — the bottle's own hit circle, so enemies are taken by collider
contact. Each enemy has its own one-second hit interval. Leaving the cloud ends its silence and slow without resetting
that interval; 抵抗 does not shorten them (they have no duration while in contact). The damage follows her ATK of the
moment; once she has left the field, the ATK at the throw.

Timed deployment skills use `kind: 'duration'`, `activateOnDeploy: true`, `spCost: 0`, `spType: 'none'`, `trigger: 'NEVER'`.
Deployment sets landing state, then `reset()` consumes one charge through `activate('deploy')`, then emits `deploy`;
`skillStart` fires before deploy hooks. In 联防 this is a fresh deployment activation; no previous active skill state is restored.
Duration end cleans the window and emits `skillEnd`; it leaves zero charges and `ready=false`, even after SP gifts.
Redeployment opens a new full window. Permanent passives retain `passive`; first-kill recasts of 缄默德克萨斯 explicitly
restart a full window. Special timed kits and their effect rules are described in SIM §7.2.

Auto-trigger rules (`skillTrigger.rule` in data — the official 技能策略, PRTS 卫戍协议/帮助 §作战阶段 技能操作; §20.2): `DEFAULT` (SP ready AND about to attack/heal AND an enemy/injured ally inside the **initial** range, or an enemy the unit blocks; with `trigger.allies` + `hpAtMost`, attack cadence ready and a healable ally of the skill grid at or below that HP ratio suffice without an enemy — 塞雷娅 / 黍 S1 (§28.10), whose cast replaces that attack and is withdrawn with its charge if the ally recovers first), `SKILL_RANGE` (a MANUAL skill with a 技能范围 of its own, not an attack-range change: any living enemy, stealthed ones included, on the skill range, checked every tick — "仅在技能范围内存在敌人（无视其不可选中）时释放技能"; 13 skills / 26 records by the official rule, 14 / 28 in the data with 余 S2's deviation, §22.10), `ACTIVE_RANGE` (the owner's deliberate deviation of 2026-10-05, 0.2.0: a MANUAL skill on the basic strategy — or, by the owner's further decisions of the same day, on the `SEARCH` row, and 深巡 S2 on top of its §21.29 DEFAULT — whose attack range while it runs strictly contains the operator's own range — its rangeId grid, or the own range grown by `ability_range_forward_extend` — checks the DEFAULT condition on that running range every tick, no attack needed; `customRangeGrid` = the running range, `rawRule` the official row (DEFAULT, SEARCH, 深巡's TAKE_DAMAGE); 39 skills / 78 records, of them 薄绿 S1, 蜜蜡 S1, 卡涅利安 S3, 玛恩纳 S2 and 安洁莉娜 S3 from SEARCH; 烛煌 S2 / S3, whose ranges do not contain her 3-1, keep DEFAULT), `TAKE_DAMAGE` (on taking damage — any damage, 无来源 included, never a 流失; every MANUAL 重装 skill, §21.12 — but the six of the deliberate deviation, §21.29: 深巡 / 雷蛇 S2, 号角 S2 / S3 and 灰毫 S1 / S2 are `DEFAULT`, `rawRule` keeping the official TAKE_DAMAGE — 深巡 S2 then `ACTIVE_RANGE` on its 3-2; and 余 S2, `SKILL_RANGE` on its x-1 (§22.10); the 重装 of data/backups.json — the 补位 stand-ins 预备干员-重装 / Mechanist and every 自选 重装 — cast with an enemy in range, `DEFAULT` (or `ACTIVE_RANGE` when the skill's running range is larger), by the owner's decisions of 2026-10-05), `SP_FULL` (immediately — 执旗手 / 战术家 / 吟游者 MANUAL skills, AUTO DP skills such as 焰尾 S1, 凛御银灰 S1 (伺夜 S1 / S2 too, but only while his pack is on the field — PRTS 备注 「仅场上存在狼群时可触发技能」, the kit's own cast; the owner's decision of 2026-10-05 for S1; S1 also while the pack sits in its 战术点形态, which the cast ends — S2 too since 0.2.0: its DP at once, its gift kept for the returning pack [ASSUMED: S2's 备注 uses S1's words]; 黑键 S2 荒芜回响 likewise only while one placeable tile of his range is free, no enemy needed — PRTS 备注 「攻击范围内不存在可部署位时，技能不会被触发」, its kit's cast, 0.2.0), and, by their kits, AUTO skills whose effects act on allies only: 引星棘刺 S1, 浊心斯卡蒂 S2, 纯烬艾雅法拉 S1 — the owner's decision of 2026-10-05 for the last), `CUSTOM_RANGE` (enemy inside the custom grid), `SEARCH` (an enemy inside the initial range, checked every tick — no attack needed; 解放者 / 阵法术师 MANUAL skills and 安洁莉娜 S2, those without a larger running range), `GDGLOW_SKILL_2` (a valid target anywhere on the field: 荒芜拉普兰德, 纯烬艾雅法拉 S3), special ids. In every enemy condition a registered ally target (白铁's 铁钳号·原型机, an enemy-camp summon our attacks select) counts like an enemy for a skill that acts on it (the owner's rule of 2026-10-08): one acting through the unit's own attacks, or whose kit flags `allyTargets` (its selectors take the device too — 蕾缪安 S3, 艾丽妮 S3, 陈 S2, 引星棘刺 S2); [ASSUMED] a skill that picks enemies only is not opened by it. The class rows cover **every MANUAL skill** of the class and never an AUTO skill (AUTO skills keep their own rule — an inference: PRTS names whole classes; the data's `skillIndex 0` / `-1` sentinel argues the other way, §20.2). **Operation cooldown**: the engine auto-casts a MANUAL skill no sooner than `AUTO_OP_COOLDOWN` (3 s) after its previous cast and after the unit's battle-start deployment ("自动操作具有3s冷却，在完成一次操作或作战开始时部署的单位将进入冷却"; `Battle._deploy` initial, `battle.flags.startOpCooldown`); kits with an automatic cast of their own check `skill.opCooling`; a pending "next attack" never takes a second charge. Permanent passive skills are always on; finite deployment effects use the duration lifecycle above.

琳琅诗怀雅 S3 千金一掷 (§34.32) is a permanent toggle with double attacks and coin gains from kills / 大买家
payments up to blackboard `sp` (10). It never automatically closes, spends coins, bursts or pushes, even at the cap
with an enemy in range. Sources: `skill_table skchr_swire2_3` (infinite duration, spending only on 主动关闭),
[PRTS 卫戍协议/帮助 技能操作](https://prts.wiki/w/卫戍协议/帮助) (通常不会自动关闭技能); maintainer 2026-10-17
withdrew the 2026-10-04 cap-close deviation (§23.34). S1 healing and S2 champagne coin uses are unchanged.

瑕光 S2 keeps attacking sleepers: `trait.hitSleep` admits them to target search and damage for her alone; 仁慈
prioritizes them and uses the form's `atk_scale` (`character_table char_423_blemsh talents[1]`). Sleep releases blocks
(§24.9), so her S2-only extra sleeper tiles remain necessary [ASSUMED, §32.14.8]; neither S2 nor sleep disables her own
attack. `gamedata_const ba.sleep` means invincible and unable to act for the sleeping target, not its caster.
The deterministic own-sleep / actual-block / four-facing regressions and replay event checks are in §34.32.

**SkillSpec** (authored per chess in `sim/content/kits/tierN.js`; values come from the chess's skill blackboard at its level — normal Lv4, elite Lv7 — so a spec is a *function of the blackboard*):
```js
// kits map: baseChessId -> (bb, chess) => Kit
export default {
  chess_char_1_01: (bb, chess) => ({
    skill: {
      kind: 'duration' | 'ammo' | 'instant' | 'charges' | 'passive' | 'toggle',
      activateOnDeploy: false,         // optional boolean: consume a deployment charge synchronously in reset
      duration: bb.duration,            // duration kind
      ammo: bb['attack@trigger_time'],  // ammo kind
      mods: { atkPct: bb.atk, batPct: bb.base_attack_time },    // applied while active
      targeting: { maxTargets, rangeGrid, priority: 'fly'|'ranged'|'lowestHp'|'highestHp'|..., noRangeExtend, showOwnRange },  // noRangeExtend: the range ignores 攻击距离; showOwnRange: the grid only selects targets (the card keeps the unit's own, §21.16)
      attack: { dmgType, atkScale, splashRadius, hits, projectile: 'arrow'|'bolt'|'none'|'beam', onHit(ctx) },
      onStart(ctx) {}, onEnd(ctx) {},    // bursts, summons, heals, statuses (use engine helpers only)
    },
    talents: [ { install(battle, unit) {} } ],   // passive/conditional talents via hooks
    trait: { ... }                              // optional overrides of profession trait behaviour
  }),
}
```
The kit loader passes `bb` = flattened blackboard `{ key: value }` of the chess's skill (normal or elite), and `chess` = data record (for talents' blackboards). Missing kit ⇒ a **generic kit** derived from blackboard keys (atk/attack_speed/def/max_hp/base_attack_time/atk_scale/max_target/duration/ammo) so every chess always works.

P1b data plugins (DESIGN §32.5): kit lookup resolves the empty extension seam, DSL seam, JSON SkillSpec, official `kitRef`, then the normal official registry and generic fallback. JSON fields are allowlisted; no third-party function runs. Explicit test-kit injection retains its precedence.

Profession traits (default behaviours implemented once in the engine, keyed by `subProfessionId`): e.g. `fastshot` (fly priority), `aoesniper`/`splashcaster` (splash 1.1 tiles around the target; 格雷伊 1.0), `bombarder` (ground splash 0.9 + aftershock), `chain` caster (bounce ×3, −15%, 1.7-tile jumps — PRTS 溅射半径一览, §21.19), `phalanx`/`blastcaster` (`rangeAoe`: every selectable enemy in range at once, instant; §21.18), `funnel`, `physician` (single heal), `ringhealer` (aoe heal), `bard` (aura heal, no attack), `slower` (slow on hit), `loopshooter` (回环射手: a boomerang out to the target and back, attacks again only once it is caught — §17.4), `underminer`, `instructor`, `lord` (ranged attack ×0.8 when not melee), `centurion`/`fighter`/`musha`/`swordmaster`/`reaper` etc., `protector`/`guardian`/`fortress`/`duelist`, `pioneer`/`charger`/`tactician`/`bearer`/`agent`, `executor`, `merchant`, `hookmaster`, `pusher`, `stalker`, `geek`, `dollkeeper`, `traper`, `craftsman`, `summoner` … (build-data provides the list of subprofessions present in the pool; the sim-core owner implements all present ones with simplified faithful behaviour).

In 规程, 渡桥's **樱桃三号** is her single reinforcement. A placed piece selects the tactical point and carries the
car's talent and skill effects. Without a piece the kit selects a tactical point. Wrecks are separate non-attacking
remnants and never count as the active car.

---

Unreleased funnel drones deal additional arts damage alongside the ordinary attack (PRTS 分支特性信息 驭械术师, §30.24).
The engine keeps a 100 % ATK body instance and a separate drone instance, each through mitigation and shields.
`funnelMul` holds only the drone ramp; the attack's `dmgMul` (至简's talent) is shared once. Extra attached drones
raise `hits`, not the body count; 至简's charged S2 sets `funnelBodyHits` to two. Both share one `attackId`, attack
hook and SP / charge use; additions have `addition` and `funnel` tags and do not count as `isAttack`. [ASSUMED] Body
instances precede additions at the existing projectile impact; consecutive hits keep one ramp per volley. A skill
that only buffs or retargets the normal attack keeps the body; `isSkill` is not the switch. `funnelBodyHits === 0`
is drone-only (荒芜拉普兰德 S2): the ramp stays inside those hits.

Funnel ramps return to the initial scale on a normal deployment, including automatic revival against the same living
target (§30.25). The reset clears the current target, the scale and any per-target ramp map, and leaves other trait
state alone. A free move (`moveRedeploy`, the same carry as a 秘术师's stored energy and 乌尔比安 S3) keeps the ramp.
An in-flight shot recomputes the ramp when it lands, so a projectile launched before the reset can still step the new
ramp.

Released drones (「释放浮游单元锁定敌人攻击」: 卡达 S2, 洛洛 S2, 耶拉 S2, 澄闪 S1–S3) follow one rule for the branch,
`content/kits/shared/drones.js` (§37.539; PRTS 分支特性信息, the client's FunnelRemoteAttack modes). Her own attack goes
on without the unreleased addition (澄闪 S3 attacks without a shot), and each time it strikes it sends every drone that
is with her to lock its target. A released drone hits in the next tick and then once per attack interval of hers, in
range or not, stunned or disarmed or not; one that cannot attack its lock any more comes back and leaves with her next
attack. The first drone is the trait's own — its ramp goes on through the skill —, the extra ones have their own ramps
from init and vanish at the end. (§30.24 and §30.26 had the drones pick their enemies themselves, one enemy each for
耶拉, and 澄闪 standing still in every skill.)

---

## 7. Content modules (server/sim/content + match/effectsMeta handlers)

Each domain file `server/sim/content/{tokens,bonds,garrisons,items,bands,enemies,bosses,devices,choices}.js` exports `install(battle)` (battle side; called once per Battle by `content/index.js → installContent`) and `registerMeta(registry)` (prep side; called once at server boot by `match/effectsMeta.js`, API documented in `docs/META.md`). Kits live one per file in `content/kits/ops/` (`export default { [baseChessId]: (bb, chess, def) => Kit }`), listed in `content/kits/index.js` (guide: `content/kits/README.md`). Content must be **data-driven from blackboards** (numbers never hard-coded when a blackboard key exists). Every effect gets at least one unit test in `test/content/*.test.js` using the `test/helpers/battleHarness.js` harness (provided by sim-core).

- kits: all 112 visible chess + hidden ones used by effects (盟约·辅助干员), default skill + talents + trait specifics; tokens. The 75 non-collaboration 6★ DIY operators include 克莱门莎 (§28.1) and, from CN 2.7.91, 冻河, 国度 and 塔露拉 (§37.91); their launch-day provisional mechanics are local to their kits. 黍 GUA-Y and 乌尔比安 CRU-Y (§28.2), and 号角 ISW-A, 凛御银灰 CSR-X, 缪尔赛思 TAC-D and 溯光星源 DEC-X (§37.91) follow the generated module blackboards and existing module-level rules.
  忍冬's 追凶 adds arts damage on the first qualifying instance too; the per-enemy window starts on that instance,
  and repeated hits do not extend it. The addition keeps its own tag and re-entrancy guard (§30.3).
  克莱门莎 S2 removes dead, hidden, self-bound / teleport-immune and unreachable passengers before checking new
  boarding in the same tick. Each released passenger gives back the load it took at boarding and frees its slot
  (§28.27); neither corpses nor failed carries reserve capacity. Per the PRTS 备注 (history §37.435): no 巨型单位
  boards, riders are 放逐 (无法行动 + 无敌 + 不可阻挡) and only a rider behind the cabin is moved onto it.
- bonds: 23 (battle + meta), exact per-layer formulas from research 02.
  规程 奥术's RES cut (−1 per hit, down to −30 − 0.05 × the battle's max layers) only adds to RES under the 0–100 clamp,
  so arts damage stops rising once RES reaches 0 (`act3autochess_bond_eff_arcane_power[enemy]`, PRTS 数值范围).
  An operator fielded during the battle by a 规程 bench or garrison switch is an ordinary operator: the piece the player has
  (loadout, equipment, 特质), a member of its bonds like the opening ones, with every bond, strategy and card bonus of the
  battle; a 卡西米尔 or 阿戈尔 one knocked out later is replaced from the bench in turn (§37.552, §37.555).
- garrisons: 43 effect keys (IN_BATTLE via hooks; SERVER_* via meta registry).
  远牙's granted `garrison_108_a/b` additionally gains on both directions of `dollSwap`, sharing its deployment
  cap and active-bond checks (player-confirmed, §28.5). This extra trigger is specific to that granted trait.
- items: 56 equipment (+golden) + 3 Arts; 变形同构体 bond grant; VI-tier set/combos.
- bands: 40 strategies (meta + battle). 鸭爵 “神秘顾客” swaps 0–2 ground enemies (not the leader, its parts or bounties; on a pair boss field only the player's half — the boss / hidden `onBattleStart` event carries `routes` and `side`) in every teammate's normal / Final Assault / Hidden Core battle from R5 into the act2 鸭爵 / 高普尼克 / 流泪小子 / 圆仔 (lpr 1, 1 fund to the killer, 联防 included) (§21.5); the swaps carry the spawn tag `'duck'`, and the swapped 流泪小子 hides again 1 s after a block ends, not the official 0 s (the owner's decision of 2026-10-07, §25.22.6).
- **假想敌：镜膜** (#481): 折射 gives +70 RES while not silenced and returns after silence ends. Its +100% max HP bonus is permanently removed by the first silence; current HP keeps its ratio. The fan permanently switches to the stopped B animation set, including for late observers. Source: [PRTS 假想敌：镜膜](https://prts.wiki/w/假想敌：镜膜), which corrects the game text: the HP bonus cannot recover.
- enemies: special-type behaviours (FLY, TIMES, ELEMENT, DOT, INVISIBLE, REFLECTION, SPECIAL) and notable individual abilities from `data/enemies.json`; 血珀 (`enemy_1367_dseed`) is 自缚, 失衡免疫, 不攻击 and 无法被阻挡, and with no 唤血祭坛 or 沥血王座 in this mode it loses `Passive.hp_ratio` (10%) of max HP each second as true 流失 until it dies — the torturer still leaves the two uncounted, and the altar rebirth is not modelled (`Passive.damage_resistance` 0 is unused) (#720, §35.107); 心虚设计师 (`enemy_10097_crshd`) while blocked faces its blocker, otherwise its walk, and that sign is also `b.snap` `face` so the model turns with the front cut (display only, outside the golden tuple; a blocker on the same column keeps the last sign [ASSUMED]) (#869, §35.108); bosses 1–10 scripted — the huge leaders (假想敌：胄 ×2, 假想敌：管 ×2, 盐风主教昆图斯, 阿利斯泰尔, “萨米的意志”) are 自缚 + 无法被阻挡 (PRTS 天赋; `content/bosses.js SELF_BOUND`: a persistent noMove + unblockable buff from spawn) with their hit area (§19.4); 圆仔 and 鸭爵 are 无法被阻挡 (PRTS 天赋, §21.5); the knock-out forms follow PRTS — 深池逐火 余烬 (5 / 10 hits, 隐匿, blockable, back after 10 s), 转译基底·α (damage cancelled until its 2 s change into 寻仇者 / 特战术师 / 幽灵), the leaders' 重生, 守墓石像's statue and flight — and every 重生 clears what operators put on the enemy and restarts its skills from their initial cooldown (§21.4, §21.19); the mode's air units are 静态刚体, never moved (§21.9); leader parts (斩胄之剑 / 破胄之锤 / 碎铳之簧) pass every damage they take to their leader 1:1 as 无来源 HP loss (`PART_TRANSFER` 1, PRTS "等量"), a 假想敌：胄 drone that dies costs it 2 % of the pool (`DRONE_LINK_BASE 'pool'`) (§20.10, §20.13); 盐风主教昆图斯's attack-class 大潮 / 崩坍 take the place of a normal attack, 断裂生殖 / 物种爆发 also take an attack turn with their own no-target trigger (§35.55), every one of its skills is ready again its cooldown after its clip's end (the clip not stretched by a slow [ASSUMED]: past a 5.167 s attack interval — 寒冷 plus any further cut — the third-form tide takes every turn), and 断裂生殖 stops once its level branch's 7 squad actions are used (§35.19); devices/terrain.
- choices: 机变 families (悬赏决策 bounties, 道具补给, 机密商店, 战术决策 team/personal buffs). 悬赏决策 = the official structure of its round (choices.json `bountyDrafts`, 86 drafted cards: R3 a fixed set of six 两场 cards, R9 6 of a boss group's list, R11 6 of a seen 7-card list; §21.2); 机密商店 (R11 the official composition) and 战术决策 can offer the same card twice (`shopDraft` / `tacticDraft`); bounty cards carry `descRaw`; no draft offers a multi-round card, and 教鞭's lasts two battles (`choices.js MULTI_ROUND_BOUNTY_BATTLES`, §20.6). Pointing Stick (教鞭) offers up to three private Tactical Training cards during PREP; the owner confirms one through `g.choice` with its `choiceId`, with Ready blocked until confirmation or the existing prep deadline's auto-pick. “神秘顾客” remains random (META §2.5).

假想敌：茧's normal / hidden-core HP-ranked attacks and 淤困捕食 first exclude unselectable allies through
`allTargets`, then apply HP order and the unchanged per-player / total target caps. 裁度's six-member 叙拉古
stealth therefore prevents selection. The official Attack / Net selectors keep `_ignoreTargetFree:0` and
`_forceIgnoreCamouflage:0`; AcidRain's separate damage / debuff uses `ignoreTargetFree:1`, and existing poison
continues ticking without a fresh selection (SIM.md targeting rules; `test/sim/cocoon-targeting.test.js`).

At half HP or less, enemy W can place up to three C4 charges on separate targets within range. The two forms keep separate C4
cooldowns: the one she is not in stands still, and the low-HP one is ready the first time she enters it.

[假想敌：茧](https://prts.wiki/w/假想敌：茧) gains physical and Arts dodge the first time its HP falls **below**
75%, 50% and 25%. Both forms use the enemy record's `Evade.hp_ratio`, `Evade.duration` (15 s) and `Evade.prob`
(50% normal, 80% hidden). Each new threshold refreshes one non-stacking buff. [ASSUMED] One hit that crosses
multiple thresholds consumes them together and starts a single window.

Both 茧 forms and both 械 forms use the official prefab's 4.95×2.95 hit rectangle, offset one row upward, generated by
`HIT_AREAS`. Every one of the 15 tiles participates in attacks and body queries; preparation preview uses the same
data. 后兽 has a centred 2.95×2.95 body (nine tiles) and still moves; a rectangle does not imply `SELF_BOUND`.
Attack origins / model anchors, movement, blocking and centre-based splash remain unchanged. All 39 shipped Boss
prefabs were checked against root colliders in the official client; 28 retain ordinary bodies, including 矩兽 and 鳍.
See [audit](../research/boss-hit-areas-20261112.md), `test/sim/cocoon-body.test.js` and `test/sim/boss-hit-areas.test.js`.

假想敌：淤困 (`enemy_9007_acelem`) is an exception to the usual block-contact position: on attachment it blinks to
the blocker's tile centre and holds 自缚 until the block ends (PRTS 假想敌：淤困). Its content kit clears the cached
route from that new position and emits a `teleport` fx with `kind: 'parasite'`; the client snaps only this sub-tile
attachment blink instead of sliding it.

---

蕾缪安's wanted tiles extend both attacks and the existing content skill-trigger range (§28.4). New detection
requires selectability; an attached timer needs continuous detection range, and each on-field source owns its timers
and marks. Leaving clears that source's state without clearing another still-deployed source's marks.
With DEA-X 胜算 at stage 3, detection includes operators of the Laterano faction. At full potential an elite or leader
becomes Wanted after 4 s. Laterano hits then deal ×1.25 damage and the module holder's own hits deal ×1.35. Below
data rank 4 (潜能 1–4), these values are 6 s, ×1.22 and ×1.32. With multiple sources each hit uses the strongest
applicable multiplier, with the personal bonus belonging to its source.

凯尔希·思衡托 S2 uses its mixed attack/heal target condition for automatic activation: either an injured, healable ally
or a selectable enemy in its expanded running range; operation cooldown and other controls still apply (§28.10).

### Regulation · 遮天面包机 (§37.523, PR #1103)

While unblocked, 遮天面包机 drops a bomb every 2.5 s; 0.5 s later it deals 200 % ATK physical damage to the ground units
within 1.0 of the drop (plus their 0.25 collider), also after the bomber has fallen. Silence does not stop it; a stun
pauses its clock. [ASSUMED] The bomb keeps the position and ATK of its release; a blocked interval skips its drop.

### Regulation / act1 · 残党乐团圆号手 / 巫王乐团圆号手 (§37.524, PR #1104)

Every third attack strikes two targets in its range (`attackTwoTarget`, spCost 2, +1 per normal attack); a full charge
is kept through silence and fires after it. [ASSUMED] No 激昂变奏 signal in these modes: the attacks stay physical.

### Regulation · 赏金猎人“骑士” (§37.526, PR #1105)

In both halves, `enemy_1413_mmstck` starts a rush when unblocked (`listener[b]`) and then gains +50% move
speed every 0.5 s, up to 25 additive stacks — including while blocked until the first normal hit, matching
萨卡兹穿刺手's `kitRush` (§25.18.6). The rush and first hit are immune to silence. The listener clears the rush
on 晕眩 or 束缚 only (`STUNNED` / `UNMOVABLE`). Freezing, sleep and levitation alone keep the stacks. Losing
the block can start another rush even if the blocker survived.

[ASSUMED] Check the listeners each tick and on status and block release. The bonus is melee arts damage equal
to 550 times the knight's own move speed at impact, before the map movement factor. It gives no extra SP and
gets no separate dodge roll.

### Enemy passengers (§32.14.4, #564)

伊利昂的木驮兽 / “越长尘” load up to 5 / 4 non-leader, non-machine ground enemy units within 0.5 tiles
(PRTS 载客半径; ordinary and elite enemies of any faction and mass qualify). Hidden enemies cannot board. A carrier
cannot pick up while hidden, unbalanced, stunned, frozen, sleeping or levitated. Silence does not stop it.
Passengers disappear (existing `hidden`: omitted from the snapshot, skipped by targeting), retain their identity,
HP and bounty, and stop moving, attacking and running their enemy-kit tick. They are pinned to the carrier so they
do not stay on the boarding tile. [ASSUMED] While hidden they also take no new damage (the attack/ pipeline returns 0).
Removal (kill or leak, both `death`) unloads surviving passengers; they then walk and settle on their own. Timeout
does not unload them: each living unit is counted once.
The camel loses 20% movement speed per passenger, added in one `moveMul` (`max(0, 1 + n · bus.move_speed)`), then
an absolute 0.1 floor (`unit.mem.moveSpeedFloor`, after every other modifier). It unloads inside a 0.4-side square
at its position, drawing x then y from the battle RNG in boarding order, and gives each passenger an independent
copy of its remaining route. “越长尘” unloads at the centre of its tile and draws nothing.
Both skip a current wait checkpoint on unloading. [ASSUMED] That skip, the spawn-order priority when seats run
out, and “越长尘” keeping each passenger's own remaining route (PRTS names a replacement only for the camel).
[ASSUMED] Stun, freeze, sleep, 浮空, 失衡 and fear on the passenger do not block boarding.
`bus.half_cnt` is the PRTS model threshold (≥2, and at the cap). No snapshot field selects a Spine skin, so it is
not applied. No shipped stage has 云梯, so “越长尘” does not unload early and does not permanently lose pickup;
no substitute tile is used. `enemy_10159_mntrjn_2` is not this kit.

### Additional DEFAULT trigger targets (§28.13)

`addTriggerRange(fn, { attackOnly: true })` extends the DEFAULT target check at the owner's next attack opportunity.
It does not create a per-tick trigger. 蕾缪安 S1–S3 use only their own wanted targets; 死芒 S1/S2 use targets blocked by
living summons owned by that operator. Sleeping or otherwise unselectable enemies do not count. This only changes
the condition for activation: 死芒 S2 still links inside its own effect range. Other registered summon areas retain
the existing per-tick behavior. The optional flag defaults to false for compatibility.

赤刃明霄陈 S3 also registers selectable air targets in its expanded attack grid for `ACTIVE_RANGE` automation
(§28.26): its sword wave can hit flyers while its normal attacks remain ground-only. The existing operation cooldown,
silence and control checks apply. [ASSUMED] The activation area is that grid plus permanent attack-range extension,
not every tile the roaming wave might eventually reach.

凛御银灰 S3 变革已至 does the same for its skill grid (§35.84): PRTS 备注：技能期间由丹增进行攻击判定，允许空中目标 — the attacks are the
eagle's. The same content range on his attack grid with an air profile, and `targeting.canHitFly` so those attacks and the
enemies they add on the target's line reach flyers. [ASSUMED] The same activation area — the grid plus permanent range
extension.


0.2.3 echo/counter interaction (DESIGN §28.24): recursively earned “余音” pulses are drained FIFO by that echo in the
same call, retaining the earned attack value and the lethal-hit pulse. [ASSUMED] This local order avoids exhausting
the hook-depth guard on scaled hit-count HP; the guard remains unchanged for other recursive handlers.

### Community corrections (2026-10-10, §28.25)

- A normal enemy attack's post-hit status belongs to the target's deployment at the strike. If lethal damage
  revives the target (不屈 stands it up in the redeploy phase of the same tick, §37.491), that old attack cannot stun the
  new deployment.
- Bard continuous regeneration, including 浊心斯卡蒂's replacement trait, continues through stun; leaving the field
  stops refreshing its aura. Stun still prevents attacks and skill use.
- 黄沙罗盘 SP ignores both an active skill's recovery lock and `noSp`, including the caster and other 萨尔贡 recipients
  of the 浓茶 combination. Other SP gifts retain their existing restrictions.
- 克莱门莎's 崇高牺牲 strategy requires 阿戈尔 to be active before a knock-out grants layers.
- 隐秘核心 铳 takes 20% physical/arts damage while another gun or spring remains. The condition is checked on each hit
  as well as by its aura tick, including the first hit and immediately after the last companion leaves.

Sources and the feedback items requiring no simulation change are recorded in [§28.25](../history/0.2.3.md#2825-community-feedback-of-2026-10-10).

Community corrections in §29 are normative: Raid's one reselect after a revive uses taunt then route distance and jumps while unblocked, after refreshing contact on the current tile; ordinary polls stay on route distance and the empty-range rule. Healing cast conditions include curable elemental injury; Pinecone S2 growth restarts per deployment; crest consumption is checked on damage. Mixed Skadi/Stead redirects preserve ancestry and reserve shares from one post-barrier amount; Skadi receives HP loss; Stead recipients receive resolved true damage without repeating calculation. The combined parallel-sharing policy is [ASSUMED], including Stead/barrier order; see §35.32. Clementia S2 secondary splash is 100% ATK within a 1.1 collision radius (four additional ground targets), while its main hit and 1.5-radius vortex keep their own coefficients. Final-mode leaders retain their erosion immunity, explicitly stated in the PRTS mode tips. 整备 does not upgrade a purchase when the golden's second copy would exceed shared item stock, and it does not spend its charge in that case.

Raid alone may land on an empty deployment half in multiplayer (`mode_multi_*`) Final Assault / Hidden Core battles
(#475, maintainer-approved, §29.13): rows 2–5, cols 2–18, subject to the existing field rect, terrain, occupied/downed
tile and attack-reach checks. Hand/temp rows, empty halves in single-player mode or lone-helper 联防 stay excluded.
The general `onOwnBoard`/`onFieldBoard` contracts, other movement, summons and preparation placement remain unchanged.

Raid's landing search window is measured to the tiles the enemy occupies (`body.js`; a huge unit's `hitArea`), not to the
tile the enemy's position rounds to: a leader's `hitArea` offset and its route anchor may split one and the same body
differently (假想敌：管 stands at `dx` 0 in the Final Assault and one column left at `dx` 1 in the Hidden Core — the same
rectangle either way), and an anchor-relative window lost the landings on the far side of that body, which stopped the
Hidden Core's 管 from being jumped to at all (community report of 2026-10-13). The landing preference, the block
preference and their tie-breaks stay relative to the position's tile.

香槟炸弹 also rejects ordinary allied auras and inspiration as a device, through its shared internal selection barrier (§29.11). This does not isolate other unhealable summons or alter its detonation. When 琳琅诗怀雅 leaves, her bombs withdraw with `expired` (`champagneLeavesWithOwner`). Detonation and `champagneHold` stay as they are. [ASSUMED] the token has no owner-exit field.

§30.3 corrections: fortress targeting is blocked → ordinary range → own tile (selectable ground targets only).
Automatic skill checks include that extra tile. Melee attacks are single-target unless the skill explicitly gives
melee splash (Horn S2). Each shot retains its launch-time melee mode while flying. The bounty catapult's normal
triple attack is three physical attacks `hit_interval` (0.3 s) apart, each splashing at radius 1.5 (PRTS 天赋; the
blackboard `projectile_range` 0.5 is the 入戏 stone). Each stone passes DEF, shields and 「每次受到攻击」 on its own.
The volley still finishes if the target is lost, and a scheduled stone still lands if the catapult dies. 入戏(敌方)
is an `inPlay` flag this mode never grants (§32.14.9). Clementia S3 accepts enemy erosion bursts only.
Kjerag Ice and Tear Gas proc on actual carrier damage to enemies, including DoT/skill/splash; elemental gauge fill,
HP loss, bare attack events and zero damage do not qualify. These changes do not alter other items' attack hooks.

Xi alone opts into hostile selection immunity during its ten-second post-rebirth invincibility (§30.8).
The generic `invulnerable` flag remains damage protection only; other rebirth kits retain their existing choices.
Presence-only and SP-only skill triggers are not suppressed merely because their enemies are unselectable.


P3a script registrations (DESIGN §32.10; PLUGINS §13) fill C2's first kit-dispatch branch only for script compositions.
The ordered extension registry also installs enemy/battle modules and prep handlers. Script hooks/actions share the
DSL plugin budget and attribution. Vanilla registrations remain empty; no official kit or golden behavior changes.

The same SDK and scriptGuard apply inside SES in sandbox mode (DESIGN §32.11); the evaluator consumes verified
script descriptors. SDK-owned results are frozen copies; live Battle/Unit objects are not hardened.

### Settlement consumers and evidence

The damage pipeline and event contracts are specified in [SIM §4](../SIM.md#4-damage--heal-pipeline).
Injury effects follow priority then acquisition order; cancellation stops later defensive resource consumption
while eligible observers retain their position. Fixed reduction applies at its injury position, after source
scaling. Special HP changes the final HP delta, not barrier consumption or damage-based riders.
Sources: [伤判效果](https://prts.wiki/w/伤判效果), [伤害分类](https://prts.wiki/w/伤害分类),
[游戏数据基础](https://prts.wiki/w/游戏数据基础), and the fixed
[buff templates](https://github.com/yuanyan3060/ArknightsGameResource/blob/9bf239661e37766fba585806fb9fa67e79bb679e/gamedata/battle/buff_template_data.json).

| Consumer | Rule and reference |
|---|---|
| Defense/counters | Each held effect owns its injury filter, priority and lifetime. Enemy-source filters inspect actual source, not credit or counter/reflect tags. Ordinary reflection observers may run after cancellation; success-only effects may not. Template examples: `inverse_damage`, `bubble_s_2`, `judge_t_2`, `hsgma2_s_1`. |
| Eyjafjalla the Hvít Aska | Her module grants its attack speed while a unit in range has any gauge filled, including anger. |
| Profession healing | Musha uses source output; reaper output admits up to block count in a 0.05 s window and delivers heals at 0.12 s intervals. Incantationmedic uses successful HP damage amount, not actual HP removed; HP loss and gauge intake do not qualify. Templates: `helage_trait`, `excu2_trait[heal_fake]/[heal]`, `vendla_tr/reed2_tr/titi_tr`. |
| [纯烬艾雅法拉](https://prts.wiki/w/纯烬艾雅法拉) S2 | Reapplication from one source resets its shared elemental pool and duration; different sources keep independent pools. Absorption has priority −2000. |
| 愧悔魂灵圣杯 | Priority −3000; split what is left after DEF, RES, fragile and shields, and deal the transferred share to the chalice as true damage. An execution is not shared. |
| [浊心斯卡蒂](https://prts.wiki/w/浊心斯卡蒂) S1 | Priority −2000; reserve a share after the patient's barriers, then apply HP loss to Skadi. Ordinary HP loss cannot be transferred again. |
| [锡人](https://prts.wiki/w/锡人) | Cached ATK produces source-less, precomputed BUFF arts damage with independent statistical credit and ordinary dodge. The talent uses its authored injury type/position and strongest applicable source. Templates: `tinman_t_2`, `tinman_s_1[dot]`, `tinman_s_2[buff]`. |
| [逻各斯](https://prts.wiki/w/逻各斯) | Source calculation, target arts addition and successful arts-damage riders use separate stages; HP loss does not generate the damage rider. S1 checks execution death before the talent and inherited-HP follow-up. Templates: `logos_t_2/core`, `logos_s_1`. |
| [娜仁图亚](https://prts.wiki/w/娜仁图亚) | Attribute theft follows calculation but precedes target injury; it does not recalculate this instance's already computed base damage. |
| Lord additions | Use each operator's template inputs and eligibility; precomputed ADDITION skips the source calculation event, retains target calculation and DEF/RES, and remains distinct from attack behavior. No profession-wide guess replaces per-template filters. |
| 予愿安洁莉娜 T1 | Each eligible hit, including 伊比利亚骨刺刀's arts hit, produces one arts ADDITION. Incoming ADDITION cannot trigger T1. The knife hit stays NORMAL, so 卡西米尔 still follows it (§37.427). [PRTS talent notes](https://prts.wiki/w/予愿安洁莉娜#天赋) |
| 遥 S2 | [ASSUMED] 汲取者之喙 and 汲取者之镰 return HP to 遥 when her splash deals damage. Their lifesteal cannot trigger S2. Other eligible self-heals splash around 遥 (§37.427). |
| [棘刺](https://prts.wiki/w/棘刺) | Fixed BUFF poison is precomputed and ordinarily dodgeable; S2 filters native type and counters after 0.5 s; Delta derives gauge intake from source output. |
| [仇白](https://prts.wiki/w/仇白) | Check control after the authored 0.1 s delay, then issue precomputed ADDITION; first-hit marks are deployment-local. |
| Weakness selection | The 混乱 trait (`garrisons/battle.js weaknessType`): at each source calculation of phys / arts damage (not precomputed or source-less damage), compare the theoretical phys and arts damage from attack input/scales, the target's arts input addition, penetration and DEF/RES only — no damage multiplier or injury effect, no speculative event; near-equal keeps the type. 双模机械臂, 以己之长 and 赤刃明霄陈 still decide in `hit` with the mitigation-only comparison (`items/battle.js weaknessRetype`). Sources: [术语释义 弱点伤害](https://prts.wiki/w/术语释义), [下半盟约记录](https://prts.wiki/w/卫戍协议：盟约_下半/PRTS盟约记录) (混乱 备注). |
| [“碎铳之簧”](https://prts.wiki/w/“碎铳之簧”) | Ordered barriers/count shields; permanently unblockable, including after shield loss. The arts variant's physical counter filters NORMAL and issues source-less ADDITION. Each variant uses its modifier-application/injury filter; ordinary healing and elemental modifiers may qualify, HP loss/regen/restoration do not. Select the highest-hatred gun; apply erosion only after successful counter damage. Templates: `actrpa/b/c_t_1`, `actrpa/b/c_passive`. |
| [弧光镜卫](https://prts.wiki/w/弧光镜卫) / 弧光镜卫长 | Each damage instance adds one layer after DEF / RES. Layers count only from the second on: the first hit lowers nothing, the second applies two layers at once. |

[ASSUMED] Mode hit-limit placement, Stead/barrier order and mixed parallel sharing, initial acquisition/reapplication
ties, some inherited cancellation masks, literal-zero dispatch, exact 30 Hz deadlines and projectile sampling remain
qualified in code. Template filters and delays do not prove every client frame; Skadi's sourced split rule does not
establish the native algorithm for combining it with Stead. Regression tests under `test/sim/attack-*.test.js` and
`test/content/` specify the implemented edge cases.

Enemy skill turns (§35.54): after a cast the engine's attack cooldown is max(attack interval, skill clip), counted
from the cast, so a longer clip holds the next strike [ASSUMED: the ability occupies the unit]. “自在”'s two 破桎而出
need an attack target (`own: false`); skills with their own selectors may take a ready turn without a swing, subject
to the normal attack's 恐惧 / 缴械 / blocked 战栗 refusals. 管 / 弦 and “萨米的意志”'s custom attack loops hold
until the cast clip ends too. `attackTurnSkill` returns the selected ability or null.

瑕光 S3 先贤化身 is a sourced guardian exception (§35.91, #789): DEFAULT activates with an attackable enemy in her
attack range, even at full HP. The official TAKE_DAMAGE row remains rawRule for provenance. The maintainer accepted
the author video BV1UdAHzNEVj and their recall on 2026-10-24; other guardian skills keep their class rule.

“暴躁铁皮” S1 大丑的愤怒 (规程, `ver-acrbot.js`) is the same exception for a 重装 skill (§37.393): DEFAULT, with an enemy in
her attack range, not the data's TAKE_DAMAGE row (kept as rawRule). Sources: an official 规程 screenshot on PR #1007 (every
enemy melee, the 大丑 nobody could reach had cast) and the owner's playtest of 2026-11-30 (in 联防 her full bar never
dropped). Other 重装 skills keep the class rule, but the six of §21.29.

### Regulation MAP09 concealment tiles

The existing four-tile L on each normal/joint half and both Boss groups uses `tile_duel_grassland`, not plain floor.
Both sides' ground units gain Stealth while on it. Blocking suppresses the enemy's terrain Stealth; release restores it
after `special.duelGrass.enemyStealthRestoreSec` seconds (fallback 0; the official value 0 is immediate). Leaving removes only this terrain's buff. Existing reveal, targeting and other Stealth sources retain
their rules; flying units receive no ground terrain buff. No coordinates, routes or deployment masks change.
Source: pinned levels `6f63c14e` and official client `26-11-06-12-42-25-70182449` tiles/buff-template prefabs;
[field receipt](../research/regulation-map09-20261112.json). Basic 2D/3D/fallback markers are remake presentation,
not a claim of native particles or map-model fidelity.

### Regulation Sarkaz death replacements

Child soldiers / mechanics and both bombardiers now register their data-defined death summons; the bone defender
leaves two stationary Blood Ambers using the existing torturer path (the 新生血裔 leaves one the same way). Chain
casters and hatred collectors retain existing handlers. Delayed replacement callbacks explicitly hold battle completion
until they fire; immediate punisher replacement has no artificial one-second delay. A leak does not count as a kill and
silence does not suppress these death talents. Sources, exact ids and retained placement assumptions:
[Regulation death-summon investigation](../research/sarkaz-death-spawns-20261113.md).

### Regulation death-spawn accounting

Walking runtime children use their spawned enemy record for `counted`: death replacements, the parasite's nearby-death
summon, giant rock spiders' recurring SummonToken, breeders' weighted death spawn, and the 集养者 self-split.
During normal rounds each counted leak costs 1 LP if it survives 联防 or nobody intercepts it. Leader rounds use
the enemy's `lpr`. The scheduled wave counter remains unchanged, and 联防 bills surviving leaks brought in from the
normal field. Client result validation recognizes explicit same-key splits and periodic SummonToken offspring.
See [§37.444](../history/0.4.0.md#37444-规程亡语子体计入漏怪pr-1035) and
[§37.496](../history/0.4.0.md#37496-规程移动召唤子体计入漏怪).

### Regulation 矩兽 block slots

Its 最终攻势 fields override `blockVolume` to 2. 【非命】 (once, below half HP) adds `Overload.block_volume` 1, so it then
takes 3 slots and an operator without that room lets it go (`enemy_dyjsfg_t[overload]` AddEnemyBlockVolume).

### Regulation companion abilities

The companions the round-83 audit left on their stats follow their PRTS pages and buff templates
(`server/sim/content/enemies/regulation.js`, 规程 keys only): 速射轻弩手 / 劲弩手 直击 (an attack-class skill: three bolts
0.1 s apart at the first ally in its row or column), 无畏掷弹兵 (once, its first damage while unsilenced and unblocked:
four line bombs, then speed +0.7 and weight −2), 补给车 / 改装补给车 (per kind, one ATK +10 % stack and one 10 % 凋亡
share per living unsilenced cart, at most 5, on every 重生造物 — 大君之触, 仁慈之触, 大君之赐, 慷慨之赐), 新生血裔 (attack
scale 1 + 0.2 × the enemies its target blocks, 220 % lifesteal), the bombardiers' shell (it blows up 4 s after landing),
骸骨卫士长 (its damager loses 40 ASPD for 5 s, not stacked or restarted), 狂暴凶豕兽 (weight 2, rush layers, crash and
first-hit damage from its current move speed, precomputed), 乌萨斯突击者队长 (`enemy_1111_ucommd_2`, weight 2 [ASSUMED] from the
handbook line 「只能被阻挡数大于等于2的单位阻挡」; the pinned row has no blackboard and `blockCnt` stays 1; the line that
names 乌萨斯平民 and 斗士塔露拉 has no such unit in this mode), 神勇的帕拉杜利斯 (the initial mode's mark and charge; the 入戏
branch needs a field state 规程 has not) and 诡核 / 异光体集养者 (one split below half HP). The kits mark their
assumptions.

### Regulation 引星棘刺 ALC-Y

In 第三期下半, 引星棘刺's “边界感” module scales the ATK cached by each alchemical throw to 115%.
On deployment, 视界 places a special unit on the farthest tile straight ahead in his current attack range.
While he is on the field, 视界 grants allies +10 ASPD and enemies −10. The effect doubles once on the
landing tile and its eight neighbours or on a straight road of at least five tiles. An active S3 includes
the special unit in its boundary until that cast expires, even if 引星棘刺 leaves.
A caster facing out of the field lands the unit on his own tile (tested in-game). [ASSUMED] After an early
redeployment, a special unit retained by the previous cast counts for 视界 until that cast expires.
[PRTS skill and module notes](https://m.prts.wiki/w/引星棘刺)

### Nymph — 窥心钥 (tier 6, every version; §37.529, PR #1108)

With 心声, enemy apoptosis bursts count across the field. `stack_cnt_check` gates the ASPD bonus independently
of `max_stack_cnt`. At module stage 3, potential can raise the ATK cap from 10 to 12 without delaying +12 ASPD.

### Regulation Nymph fear garrison

The enemy-status garrison event reads `check_ab_flag`: 16 means freeze, 33 means fear. Regulation Nymph's
`garrison_99_a/b` grants active Swift 4/8 layers on a new fear entry inside her attack range, capped at 20/40
per battle. Refreshing an existing fear, freezing an enemy, or fearing an enemy outside her range grants nothing.

### Bonds without layers

`DataSource.rawBond(id)` resolves the active content set’s bond metadata. In 规程 (`config.version.family ===
'regulation'`), `noStack` input layers are
zeroed and inherited temporary balances are omitted. Permanent and temporary grants return 0 before hooks or
receipts; effective layers stay 0. This applies to normal, boss, hidden and unite battles.

Covenant versions retain hidden permanent and temporary balances, highest-layer targeting, totals and helper
ranking as recorded by PRTS. The existing covenant 余 strategy still skips `noStack` targets.

The Yan bond maps the fifth client RandomSetter interval to ANGER, with the same RNG draw and eligible hit filters as the other four elements.

### Temporary bond layers

Battle owns a temporary-layer ledger keyed by player and bond, separate from the permanent count in
`getPlayer(pid).bonds[id].layers`. Permanent layers retain their 999 cap; temporary layers have a separate
10000 cap per player/bond. Bond, garrison and equipment sources use the same ledger. Each equipment effect tracks
its data-defined per-battle limit across repeated borrowing. Expiring a borrowed effect stops future grants while
earned layers remain in the round pool until the next prep.

`addTempLayers` and `removeTempLayers` return the actual positive amount added or removed. `tempLayers` reads one
temporary count; `tempLayersSnapshot()` returns a detached copy of the whole ledger for hosts and Workers.
`effectiveBondLayers` and the content helper `bondLayers` read permanent + temporary layers. A committed gain emits
`tempLayerGain`; gains and removals emit `tempLayerChange`. Both permanent and temporary writes emit `bondLayersChanged` with `{ playerId, bondId, n }` after a nonzero committed change. Standing bond and garrison modifiers coalesce refreshes
after these changes; periodic effects, equipment and devices read the effective count. Temporary changes neither
consume permanent cap room nor invoke permanent `layerGain` modifiers.

The ledger lasts from the end of prep until entry into the next prep. Normal, boss and hidden-core battles may gain
temporary layers and report their remaining balance through `tempLayerGains`. Ending the player's own battle or
entering SETTLE preserves that balance. Boss and hidden-core battles do not enter unite.

Unite copies each helper's own-battle balance into `PlayerBattleInput.tempLayers` and restores it before content
installation. This carried ledger is frozen: kills, garrisons, equipment and effect disposal cannot change it.
Unite results do not report the inherited balance as a new gain.

At the next `enterPrep`, `onPrepStart` converters consume a shared pool containing all temporary sources; any
unconverted remainder is then discarded. Each new personal battle starts with an empty ledger. Only unite restores
a carried ledger.

### Salt cannon boarding and landing

MAP10's fixed enemy-side cannon retains its stage stats and −1 taunt. It holds at most one selectable ground
enemy of weight ≤3 within 1.1 tiles (Eat radius 1.0 plus enemy collision radius 0.1). A speed-5 point projectile
hits the landing tile's 3×3 grid and releases the passenger within a ±0.2 square onto the device's original
extraRoute; reboarding is blocked for 0.1 seconds. The first lethal hit leaves 1 HP. The next hit destroys an empty
cannon without operator kill credit, or fires a final shot and waits for that final shot to land or be removed.
Only final-projectile cancellation kills the passenger. [ASSUMED] An ordinary cancelled shot leaves the passenger
inside Eat for the next shot. Excluding sleeping enemies from boarding and clearing displacement unbalance on
release are also [ASSUMED]. See the [source notes](../research/cannon-projectile-20261120.md).

The ANGER element uses the shared 1000 / leader 2000 thresholds and all-gauge burst lock. Its target-side effects follow the enemy and operator records on the PRTS Caleido page. The legacy necrosis gauge remains available for existing content.
