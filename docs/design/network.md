# DESIGN §8, §14 — The network protocol and client-side combat

Part of [DESIGN.md](../DESIGN.md) (the index; section numbers are global).

## 8. Network protocol (shared/protocol.js is normative)

Transport: one WebSocket per tab at `/ws`, JSON text frames `{ t: '<type>', ...payload }`. Client requests may carry `rid` (request id); the server's direct reply echoes `rid` (`ok` or `error`). Server pushes have no `rid`. Max frame 64 KB inbound (a compressed frame counts its inflated size); rate limit 40 msgs/s per connection (excess dropped with `error RATE`). Frames from 1 KB up are compressed with permessage-deflate (RFC 7692; `server/http/websocket.js WS_DEFLATE`: server context takeover — the deflate window is kept from one frame to the next —, an 8 KB server window (windowBits 13), zlib memLevel 7, about 105 KB of zlib state per connection); smaller frames go out plain — decided at the send site on the frame's UTF-8 length, because ws applies its own `threshold` only when the extension negotiated `*_no_context_takeover` — and a client that offers no compression, or caps the server window below 8 KB, gets plain frames. A measured 4-player match (one client's stream, a real ws round trip: 3,339 KiB of frames in 1,127 messages, the median of three runs): 284 KiB on the wire, against 809 KiB with per-message deflate and a 2 KB window (windowBits 15 would reach about 160 KiB at about 140 KiB more state per connection).

### 8.1 Session & lobby
C→S: `hello {name, token?, version}` · `room.create {mode:'solo'|'coop', difficulty?, test?:true}` (no difficulty: the room starts at 标准, server/lobby.js `DEFAULT_DIFFICULTY` [ASSUMED: the event's 联合模拟 creates the room first and its starting difficulty is not recorded; the event room of research 06 §3.2 shows ♜ 标准模拟 in its footer pill], and the host changes it in the room; the game's lobby sends the remembered one) · `room.join {code, testAck?:true}` · `room.leave` · `room.ready {ready}` · `room.setDifficulty {difficulty}` (host) · `room.setPlugins {plugins:[{id, settings?}]}` (host, before the match — the room's cosmetic and gameplay plugins, §8.4; un-readies the other humans like a difficulty change) · `room.setMode {modeId}` (host, before the match: an official mode of the room's type sets the difficulty, a mode the room's content set adds becomes its mode, §8.4) · `room.contentReady {cs, ok?}` (a member's page loaded and checked the room's content set — or not, `ok: false`; §8.4) · `room.setAiPicksLast {on}` (host, co-op, before the match — `ROOM_STARTED` during it, `BAD_TARGET` in a solo room; un-readies the other humans like a difficulty change; the match takes it as `opts.aiPicksLast`: humans draft before AI seats, off by default, no extra random draw) · `room.setSoloUnlimited {on}` (host, before the match, a solo room of a version whose solo is timed — otherwise `BAD_TARGET`; `SPECTATOR`, `NOT_HOST`, `ROOM_STARTED` as the other host settings; off by default; `room.state` omits `soloUnlimited` unless it is true; the match takes `true` as `opts.soloUnlimited`) · `room.addBot` / `room.removeBot {seat}` (host) · `room.kick {seat, playerId}` (host, before the match: another human leaves the room and gets `room.closed {reason:'kicked'}`; may join again; `playerId` = the player the host confirmed, a seat that changed hands meanwhile → `BAD_TARGET`) · `room.start` (host) · `room.loadout {entries, ops?}` (§16: any time in the lobby / room and during INFO_CHECK, then `WRONG_PHASE`; heavy rate-limit bucket; the match exposes it as `m.private.loadout`; `ops` — 0.2.2 — the per-operator 潜能 / 练度 `{ [charId]: { potential?: 1–6, cultivate?: 0–3 } }` of the 干员调配 roster and the 自选 owned pool, ≤ 256, checked strictly with the entries, `m.private.ops`; absent = none set: every operator 潜能 6, 精英2 Lv.60) · `room.ownership {notOwned}` (0.2.0 补位, the 干员持有 tab: the base chess ids marked as not owned — ≤ 160 ids, kept leniently: anything but a droppable NORMAL chess is dropped; stored on the session and the seat, a match takes the seat's list when it starts and never changes it — during a match `ROOM_STARTED` 'stored for the next match'; heavy bucket; the match exposes it as `m.private.standIns`) · `room.diy {picks}` (0.2.0 自选编队: `{ [slotBaseId]: { charId, skillIndex?, uniEquipId? } | null }` for the four DIY slots — ≤ 8 entries, kept leniently: shared/protocol.js `checkDiyPicks` drops an illegal pick (an operator without a kit, another tier's prototype, a prototype off its locked skill, a module of another game mode (集成战略 / 生息演算), an owned operator's second slot, the same operator twice in a tier, an unknown slot), only malformed picks are `BAD_MSG`; stored on the session and the seat like the not-owned list, a match takes the seat's picks when it starts — during a match `ROOM_STARTED` 'stored for the next match'; heavy bucket; the match exposes them as `m.private.diy`) · `room.card {charId}` (名片干员: the operator whose portrait fills the player's seat card in the waiting room — `server/lobby.js cardAllowed`, the picker's list: an operator of the cross-period roster `data/card-roster.json` (every official period's card candidates — visible, non-自选 chess operators and the 自选编队 pool —, DESIGN §37.325; asked first, so a card of another period loads no version's data) or a card candidate of the room's own content (its visible, non-自选 chess records and `backups.diy.ownedPool` — a plugin operator; outside a room the server's default version's; #877), anything else `BAD_MSG` 'unknown operator'; `''` clears it; stored on the session and the seat, so it follows the player into the next room — checked again when the player takes a seat, when the room switches version and when its plugins change (DESIGN §37.326): a card neither the roster nor the room's content has is left off or taken off that seat, the session keeps it; cosmetic, any phase; heavy bucket; shown to every member as `room.state.seats[].card`; the client sends it through `ui/loadoutSync.js installCardSync`, which retries RATE / TIMEOUT / OFFLINE) · `room.chat {text}` (opt-in 同盟 text chat, below) · `room.skins {skins}` (docs/SKINS.md: `{ [charId]: skinId }`, the outfit each operator wears — public, any phase, heavy bucket; a charId neither the room's operators nor the 名片干员 roster has is dropped — a seat card of another period wears its outfit, DESIGN §37.325; a match takes it as `m.public.players[].skins`, keeping only the operators of its data, a waiting room shows a changed map as `room.state.seats[].skins`) · `ping {c}`
S→C: `welcome {playerId, token, name, serverNow}` · `room.state {code, hostId, mode, difficulty, aiPicksLast, seats:[{seat, playerId, name, isBot, ready, connected}|null ×4]}` · `room.closed {reason}` · `pong {c, s}` · `error {rid?, code, msg}` · `ok {rid}` · `m.chat {playerId, name, text, at}` (the room's text chat when the server enables it, below)

Platform additions (implemented): `welcome.{resumed, version}`, `welcome.testMode` (only when this process enabled test rooms, DESIGN §34.8; omitted otherwise), `welcome.diyKitted` (0.2.0: the operators a 自选 slot may field — server/sim/content/kits/index.js `KITTED_CHARS`, the picker's list), `welcome.content` and `room.state.content` (0.3.0: the content identity, §8.4), `room.state.inMatch`, `room.state.seats[].card` (a human seat's `room.card` operator — possibly another official period's, from the roster (DESIGN §37.325), which a page without the roster draws as its default; omitted for a bot or a seat without one), `room.state.seats[].skins` (a human seat's `room.skins` map, the same public map a match publishes as `m.public.players[].skins`: the waiting room's 名片干员 seat card wears the outfit of the operator it shows — the maintainer's decision 4 of 2026-10-21, docs/SKINS.md; omitted for a bot or an empty map; a changed map re-broadcasts `room.state` while the room waits), `error.detail`; `room.closed.reason ∈ 'timeout'|'kicked'|'empty'|'shutdown'` (`kicked`: room.kick / room.removeSpectator; `empty`: a spectator whose room lost its last player); WebSocket close codes 4001 (session taken over by another socket — client must not auto-reconnect), 4002 (no hello in time), 1008 (flooding), 1001 (shutdown). The host's `room.start` counts as the host being ready. After any (re)`hello` the server pushes `room.state` and, if a match runs, the match resends `m.public`/`m.private` (+`m.field`, or the field's `b.start` under client-side combat). **Reconnect window:** a dropped session stays resumable for 10 min (`net.js NET_DEFAULTS.reconnectWindowMs`; co-op seats keep playing their last lineup meanwhile, §6.6); a session that drops while its **solo** room's match runs stays resumable for the official `config.constants.singleReconnectTime` (86 400 s = 24 h; lobby option `soloReconnectWindowMs`; research 01 §1 "24小时内随时返回") — the untimed solo run simply waits. Only when the window expires does the drop become `match.onLeave` (co-op: 中途退出 = elimination; solo: the run ends `'abandoned'`). The client keeps its token in sessionStorage plus a recent-token list in localStorage, so reopening the tab resumes. Everything lives in server memory: a server restart ends every room and run. The lobby⇄match interface (constructor opts, `start/handle/onDisconnect/onReconnect/onLeave/dispose`) is documented verbatim at the top of `server/match/Match.js` and is normative. `server/data.js` provides `getData()` + index getters (`getChess`, `getBond`, `getGarrison`, `getItem`, `getBand`, `getEffect`, `getEnemy`, `getWave`, `getStage`, `getBoss`, `getToken`, `getConfig`, `getMode`). Note: the skill trigger rule lives at `chess.skill.trigger.rule` in data.

**Client heartbeat** (`public/js/net.js`). The 4 s heartbeat still reconnects after an unanswered ping with
no inbound frames for over 15 s. Pushes rule out silence but do not prove a round trip. While online and visible,
the client also reconnects after 20 s without a matched `pong` or request reply if at least three scheduled pings
went unanswered and two requests sent at least 4 s apart timed out. Each must have had at least 8 s left when sent.
These thresholds are client heuristics [ASSUMED]. A matching `ok` or `error` counts even after local timeout in
the same observation. Visibility changes and heartbeat gaps over 8 s discard the evidence. After this recovery,
another requires a request reply, not just `welcome`. Sent requests are never replayed by the transport.

**Optional alliance chat** (#125). With `SP_ROOM_CHAT=1` the server advertises `welcome.roomChat: true`.
Otherwise the flag is omitted and `room.chat` returns `BAD_MSG`. A human player in a co-op room can send
`room.chat {text}` from the waiting room through the match. The lobby validates the current seat and
broadcasts `m.chat {playerId, name, text, at}` to that room, including the sender and read-only spectators.
Identity and time (Unix ms) come from the server. See [META](../META.md) for limits and retention.

**Spectator seats** (a remake feature — the official room has none; community report #26, owner's decision 2026-10-04; the spectator-seat subsection of §23): `room.spectate {code, testAck?:true}` takes one of a co-op room's spectator seats (default `MAX_SPECTATORS` = 2; `SP_MAX_SPECTATORS` sets 1–8, carried on `welcome.maxSpectators` and `room.state.maxSpectators` only when it is not 2, so a default server's frames stay identical; 0 does not turn spectating off), in its lobby or during its match; `room.removeSpectator {playerId}` (host, at any time — the room screen's strip and, once the match runs, the game screen's 观战席 capsule in the top bar, GitHub #120) frees one (`room.closed {reason:'kicked'}` to it, no match frame after it); `room.state.spectators: [{playerId, name, connected}]` (still pushed while the match runs; `room.state.maxSpectators` is the cap). With more than three spectators the waiting room shows the count and opens the same roster as the in-match capsule; the host's remove control stays on each row. A spectator is never a player (not in `seats`, not counted for the start, never host, keeps no room alive — `room.closed {empty}` when the last human leaves), receives the room's broadcasts and watches like an eliminated player (`Match.addSpectator`: `b.start` watch / `m.field`, never `m.private`); it may only `g.watch`, `g.peek`, leave, and store a `room.loadout` — anything else answers `error SPECTATOR`. Its seat is kept and given back on reconnect like a player's. Before a co-op match, a seated player may use the same `room.spectate` request to switch roles atomically, provided a spectator seat is free and another connected human remains seated (a disconnected seat and AI seats do not count; the switch is refused rather than handing the host to a disconnected seat). The spectator record keeps the seat's `content` and `contentGen`, so a setting sent while watching a needsContent room stays stamped with the room's cs when that page had already reported the content ready. This cancels an open version vote; the host role passes by the normal host-migration rule. The session and its loadout, ownership, DIY and skin choices are retained. `room.join` of the same room takes a free player seat again with readiness and content consent reset (the new seat's content is not ready until the page reports it again). A running match refuses this role change (`ROOM_STARTED`); a solo room refuses it with `ROOM_FULL` detail `solo room`; a full spectator strip refuses it with `ROOM_FULL` detail `no free spectator seat`; no other connected human refuses it with `NOT_READY` detail `at least one player must remain seated`. The room UI asks for confirmation and explains host handover, and disables the button on the same conditions (#76).

Local recovery arbitration (0.2.3, §28.27): `hello` also accepts optional `noReplace:boolean` and
`claimAt:number` (finite, nonnegative ms). A shared-token candidate sends `noReplace:true`; a tab with a saved
welcome stamp sends `claimAt`. When that session is already connected to a different socket, `noReplace` or a later
stamp than the attached holder causes `SESSION_IN_USE` before the old socket is touched. A same-stamp own reconnect
can still replace its previous socket. Omitted hints retain legacy behavior; they are not authentication. Client
selection/stamp rules live in design/client.md. In-flight protection requires the updated server as well as client.

### 8.2 Match
C→S (all carry `rid`): `g.infoReady {setupRevision?}` · `g.bondGroup {idx:0|1, setupRevision}` (regulation SINGLE, INFO_CHECK only: the briefing opens on group 0 and the player switches until ready — the active group again changes nothing, a ready player is refused; the other core group is greyed) · `g.band {bandId}` · `g.bandSkip` · `g.bandFocus {bandId?}` (the strategy highlighted in the draft screen — what a timed-out turn takes; absent / null clears it; `WRONG_PHASE` outside BAND_DRAFT, `ALREADY` after the pick, `BAD_TARGET` for a band not allowed; §18.2) · `g.buy {slot}` · `g.refresh` · `g.freeze` · `g.levelUp` · `g.sell {uid}` · `g.move {uid, to:{area:'board', row, col}|{area:'hand', idx}, dir?}` · `g.equip {itemUid, targetUid, replaceUid?}` (`replaceUid`: which equipped item a third one replaces, §6.2) · `g.art {itemUid, row, col, dir?}` (`dir` ∈ UP|RIGHT|DOWN|LEFT from the deploy wheel, §3; absent ⇒ `to.dir`, then RIGHT; `g.move` onto the piece's own tile re-orients it; board pieces in `m.private` / `m.field {prep:true}` carry `dir`) · `g.destroy {uid}` (hand / temp items only; equipped items are locked, §6.2) · `g.reward {idx}` · `g.choice {idx, choiceId?}` (with an ID: the recipient's PREP personal choice; without one: the public SP_DRAFT; stale or wrong IDs never fall through to the public draft) · `g.ready {ready}` · `g.emote {id}` · `g.watch {fieldId, playerId?}` (`playerId`: the player tapped — a shared 联防 / boss pair field shows two; what an eliminated viewer follows, §25) · `g.peek {open}` (the 「同盟盟约速查」 flyout, round 84 / §37.347: `true` subscribes the asking seat for the current round and phase and is answered by `m.peek`, `false` drops it; a spectator seat gets `SPECTATOR`; docs/META.md §5) · `g.autoplay {on}` · `g.pause {on}` (solo battles only, §14 Solo pause) · `g.unitStats {seq?}` (ROUND_START / SP_DRAFT / PREP, else `WRONG_PHASE`; eliminated: `ELIMINATED`) → push `m.unitStats` (§18.5) · `g.leave` · `g.test {cmd, args?}` (the current host of a test match only, DESIGN §34.8; a normal match answers `TEST_FORBIDDEN`, a guest `NOT_HOST`, a spectator `SPECTATOR`; `args` omitted is `{}`)
S→C:
- `m.public` — full public state on every change (throttled ≤ 10/s): `{ phase, round, lastRound, deadline, serverNow, modeId, difficulty, stageId, factions, disabledBonds, bannedChess, bossId, hiddenBossId?, teamLp?, bossHp?:{hp,max}, leaderTop? /* while a leader fight's pool runs, every version (§37.149; 规程 only from §37.124): up to 3 {pid,uid,chess,tier,dmg,diy?} of the operators that dealt the most to it; diy is the owner’s server-resolved pick */, overtimeAt? /* FA / HC: ms epoch the overtime drain starts, §4 */, paused /* solo pause, §14 */, draft?:{order,turn,picks,skipsLeft,turnDeadline,turnSeconds /* one turn's length, 0 untimed; deadline = turnDeadline (§18.2) */,untimed}, sp?:{family,cards /* bounty cards carry descRaw?, §20.6 */,turn,picks}, players:[{playerId, seat, name, isBot, connected, alive, lp, bandId, shopLevel, boardCount, ready, bonds:[{bondId,count,active,tier,layers,harmony? /* 调和's +1 is in count, §21.26 */,effectId? /* 规程: the effect commandBondOverrides uses; absent otherwise */}], fieldId, status, pendingLp? /* COMBAT / 联防 of a normal round: the LP the player's own battle will cost at settlement so far, min(lpCapPerRound, counted leaks) — in 联防 min(lpCapPerRound, uniteLeft) — omitted when 0 and in every other phase (§17.5 live LP) */, uniteLeft? /* 联防: the leaker's enemies still standing — not spawned yet + alive + counted leaks, uncapped, live (§20.6) */, winStreak?, winStreakLevel? /* 完美连胜, every version: the rounds in a row settled without an LP loss, once they reach the first of gd.winStreakThresholds (规程 constData [3, 5] → level 1–2; §37.148) */, bossDamageLevel? /* 领袖伤害: while a leader pool runs (FA / HC), the player's share of it ≥ gd.bossDamageThresholds (20 / 50 / 80 % → 1–3) */}] , fields:[{fieldId, kind, players:[playerId...], progress?:{killed, resolved, total, done} /* §14 顶栏胶囊: resolved = the field's own scheduled enemies knocked down or leaked, null while unknown */}] }` · `m.public.uniteResult` — SETTLE after a 联防 only, its outcome as data: `{ through /* the leakers' enemies that still got through, uncapped */, helpers:[playerId...], leakers:[playerId...], losses:{playerId: the LP settlement charged this round — every alive player} }`; absent when no 联防 resolved (the client's result box then reads the round's own battle; GitHub #235, PR #112)
- `m.private` — the recipient's full PlayerState view (§6.2 minus server-only data) on every change; in a boss round's prep also `bossMate { playerId, side, units }` — the pair partner's board on its half of the boss field (UnitInfo, mirrored on the right half), re-sent when the partner moves (0.2.0, community report item 51).
- `m.field` — field meta when watching starts: `{ fieldId, kind, rect, stageId, units: [UnitInfo], effects? }` (the units on the field, knocked-out operators waiting to redeploy included — `Battle.fieldMeta`, §18.3). The prep-scouting field (`Match.prepFieldMeta`) puts the scouted player's **hand (整备区) and 临时整备区 into `units` as well**: held pieces as units on the hand row (row 7, col = hand slot) and temp pieces on the temp row (row 8, cols 4..8 = the temp slots; PRTS 帮助 counts the temp area with the hand; a held item is a `kind: 'item'` unit the client draws as its floating plate) — the scout renders exactly like the own prep bench, for every watcher alike, the spectator seat's copy equal to a teammate's (§23.19's "never a private view" stays the no-`m.private` rule); the scout signature `_prepScoutSig` carries the hand / temp slots, so a piece moved to another slot is a change — and carries `effects`: the scouted player's effects view (策略 / 机变 / 悬赏 …), the watched player's effects column ready-made
- NOTE: game time in `b.snap`/`b.ev` is carried as **`gt`** (the frame's `t` is the message type).
- Active finite zero-SP timed skills display `sp=timeLeft`, `spMax=duration` and `UF.SKILL`; after end they display
  `0/0`. Snapshot display capacity does not change runtime SP/cost.
- `b.snap` — `{ fieldId, gt, units: [[id, x, y, hp, maxHp, sp, spMax, flags, anim]] , dp, killed, total, resolved, down?, elem?, ammo?, coins?, energy?, wolves?, neg?, layers?, charges?, motes?, stand?, standCut?, face? }` 20 Hz (a countdown summon's `hp` is maxHp × the share of its life left, §25.16.5). Optional, only when non-empty (§18.3): `down: [[id, respawnAt (game s), respawnTime (s), state, row, col]]` — knocked-out operators waiting to redeploy, `state` 0 counting | 1 timer done, waiting for DP | 2 timer done, its tile taken — a safeguard, no ally deploys there (sim/constants.js `DOWN_STATE`); `row, col` = the tile it lies on and comes back on (§21.24); `elem: [[id, element, fill, cooldownEnd (game s), cooldown (s)]]` — the one gauge a unit shows: the fullest (ties by the official element id 神经 < 侵蚀 < 灼燃 < 凋亡), fill with 2 decimals rounded DOWN and kept at 0.01–0.99 outside a burst (§20.8); during a 爆发冷却 the bursting element with fill 1 and the cooldown numbers (else 0, 0); the three HP-bar readouts (0.2.2, GitHub PR #303 / #378 / #383, display only — no sim state reads them, the nine-field tuples and the SP fraction an ammo skill still puts in them are unchanged; `render/interp.js` keeps them per snapshot and `sample()` hands them out from the older snapshot like `flags`, so they step with the skill flag; a malformed entry or an id the snapshot does not list is dropped, a snapshot without the list clears the readout): `ammo: [[id, rounds left, rounds in the magazine]]` — an ally's running ammo skill, whole rounds, the magazine being the activation's real total (extra bullets and refills included; 隐现's S2 holds 14, skill_table `attack@trigger_time`) — the client draws yellow cells in place of the SP bar (the count, not a pixel copy of the official magazine widget — its art is in no game data we have), and UnitInfo `ammoSkill: true` (an ally whose skill is an ammo magazine, known from its first appearance) tells it to draw no standing skill aura; `wolves: [[id, 狼影 left, the talent's maximum]]` — 伺夜's 狼群 (`mem.shadows` / `mem.wolfCapacity`, both the placed and the automatic pack), one diamond per slot under the HP bar (plain diamonds: no official counter art is known, the portrait of PR #378 was not taken), nothing in the 战术点形态; `neg: [[id, fill]]` — the share (0.01–1) of its cap a negative-HP pool holds (斩业星熊's 我执, `unit.negFill`), drawn as the red bar over her drained HP bar; `motes: [[id, count, wide]]` — 魔王's T1 过往尘埃 (`unit.moteRing`): how many 「微尘」 circle her right now and whether S2's 旋转半径扩大 is up, drawn by `render/motes.js` as that many sprites of her model's own `C_Eff_Moire_B` region (the official slots `C_Eff_Moire_B` / `B2` / `B3` are attached at runtime in the real client and every animation leaves them empty), the count dropping as motes touch an operator and coming back after the cooldown; two the official effects read (0.3.0 round 46, display only, kept and sampled the same way): `layers: [[id, n]]` — the hit-negating 护盾 layers a unit holds (the sum of its buffs' `shieldHits`: 泥岩's; DESIGN §33.16 per-layer loops) and `charges: [[id, stored, maximum]]` — the charges an ally's charge skill stores (maxCharges > 1: 卡涅利安's sand armour, §33.16 `[eff_cond]`). These show only for a living, deployed, visible unit and only when it has one
  Optional, only when non-empty (PR #381; display metadata, SIM §9): `stand: [[id, until]]` — the game time an enemy's
  attack recovery ends (`atkStandUntil`; enemies alive, deployed, visible, neither feared nor stunned): when it falls
  between two snapshots the renderer holds the position until then and interpolates the rest (HP / SP unchanged), and
  extrapolates nothing while the newest snapshot still holds a stand; `standCut: [[id, at]]` — the latest time each
  listed enemy's recovery was cut or ignored (失衡, fear, stun, hiding, leaving): an interval with a cut inside it stays
  linear. A newest snapshot showing a death, a stun or a block is not extrapolated. Old snapshots without them
  interpolate linearly; nothing is inferred from the attack animation. `face: [[id, ±1]]` (only when non-empty; display
  only, not in the golden tuple, #869) is the horizontal sign 心虚设计师 uses for its front cut: `sample()` hands it
  out from the older snapshot, and the model applies it only while it is not sliding.
- `b.ev` — `{ fieldId, ev: [ ... ] }` event tuples: `['spawn', UnitInfo]`, `['atk', srcId, tgtId, projKind]`, `['dmg', tgtId, amount, type]`, `['heal', tgtId, amount]`, `['skill', id, on:0|1, speed?]` (`speed`: of the clip of a cast squeezed into or stretched over the attack interval, absent at its own, §37.548), `['die', id, reason]` (reason `'killed'`, `'retreat'`, `'expired'` …; only `'killed'` plays an operator's knock-down sound), `['status', id, key, on]`, `['fx', kind, x, y, extra]` (`'hitCap' {id, n}` = a cancelled 限伤 hit, drawn as nothing, §20.12; `extra.form` = the unit's model form from then on (an enemy's mode, a 傀儡师's 替身 §22.11) — `shared/protocol.js fxForm`, state like a spawn: never dropped by the client, §21.4), `['layer', playerId, bondId, n]`, `['bounty', playerId, coins]`, `['deploy', id]`, `['cast', id, slot, dur?, clip?]` (display only: an enemy's skill by the slot of its data record's `skills[]`, `dur` its blackboard duration; an attack-turn cast appends `clip` in seconds, 0 for an ability with no named clip, so the client plays the skill clip or attack clip in place of the attack (§35.57) — SIM.md; a cosmetic event the client may drop when stale, `render/interp.js COSMETIC_EVENTS`)
- `m.toast {kind, text}` · `m.ticker {text, id, type, priority, playerId}` (the strip plays the highest priority first, §21.10) · `m.emote {playerId, id}` · `m.result {...}`
- A test match (DESIGN §34.8) adds `m.public.test: true`, `testActions` (successful `g.test` commands), `testTimers`, and `testLog` (the last 12 audit rows: seq, playerId, cmd, args, at, ok, code?). `m.result` adds `test: true` and `testActions`. `room.state` adds `test: true`. All of these keys are omitted on a normal room, so an old client ignores them and a normal snapshot does not grow. `g.test` is an input: re-sim applies the recorded platform calls and timer order (`server/match/testReplay.js`). It cannot name another player, another room, a file, or a plugin script.
- `m.layer {playerId, bondId, add}` — a positive prep layer gain, sent only to that player in ROUND_START / SP_DRAFT /
  PREP for audio feedback. No replay on reconnect/resync and no settlement backfill; battle audio uses `layer` tuples
  from the displayed field. Older clients can ignore this notification without changing gameplay.
- `m.peek {seq, ops: {[playerId]: [{id, golden?, eq?}]}}` — the answer to `g.peek {open: true}` (the requester only): every
  other seat's on-field operators (all seats for a spectator) as `m.private boardOps` has them (board chess only, the field-record char id + the
  elite bit + `eq`, the kinds of the items it carries in order: 0 a normal item, 1 a fused one — never an item id; `[]`
  for an eliminated seat). While the flyout stays open, `m.peek {seq, seat, ops}` replaces one seat when its layout
  changes (an operator added / removed / made elite, an item equipped or taken off; a move sends nothing). The subscription ends on
  `open: false`, a disconnect, a leave and the next round / phase boundary. Never in `m.public`, never on disk
  (docs/META.md §5, §37.347).
- `m.unitStats {seq, round, units: [unitStatsEntry]}` — the answer to `g.unitStats` (`seq` echoed): every own board operator / summon by uid with `{id, uid, defId, hp, alive, maxHp, atk, def, res, interval, blockCnt, moveSpeed, range?, base: {…same}}` and `dir?` (shared/protocol.js `unitStatsEntry`; `range` = an ally's live range grid, facing RIGHT, never a target-selection grid, §21.16; `dir` = the unit's facing now, UP|RIGHT|DOWN|LEFT — the snapshot tuples carry none and UnitInfo `dir` is the facing at send time — which the detail card's range overlay rotates by, GitHub PR #281) as its next battle starts (§18.5)

`UnitInfo = { id, kind, side, ownerId, defId, name, tier, golden, spine, avatar, x, y, facing, dir, maxHp, skillIndex?, moduleId?, items?, form?, skin? }` (`skin` = the owner's skinId, omitted when absent; display only, no sim rule reads it, docs/SKINS.md; `dir` = the ally's deploy direction; the renderer picks the model (Back for UP, mirrored for LEFT) and the ground wedge from it; `skillIndex` = the ally's equipped skill (§16): the renderer plays that skill's Spine clip (`anims.skills[i]`) and the audio its own ON_SKILL_START sound; `moduleId` = an elite ally's equipped module (uniEquipId | 'none'); `items` = an ally operator's equipped item ids (absent without any; never on enemies or summons): the bond popup lists a 变形同构体 wearer from them and the detail card shows its 同构 chip and 装备 (§21.11); all three also on the prep-scouting `m.field` units (`Match.prepFieldMeta`, the held pieces included), so a teammate's unit shows its owner's loadout in the detail card and its equipped items as item pips on the unit (prep surfaces; user playtest #2 item 3); `form` = the unit's current model form (an enemy's mode §21.4, a 傀儡师's 替身 §22.11; a view built mid-battle starts in it)).

Content-plugin rule addition (0.3.1, §34.15): `g.unequip { itemUid }` is validated like other uid intents;
only unequip=allow permits it in PREP before ready. `room.loadout` keeps its existing shape and can merge named
operators in PREP under prepLoadout=prep. Room content summaries add `rules` only when declared. No protocol version
bump; clients without these controls keep their existing messages.

### 8.3 Exact view shapes (normative for match ⇄ UI)

`m.private`:
```js
{ playerId, seat, alive, lp, funds, bandId, ready, canReady /* false during pending personal/command choices; temp overflow blocks Covenant only */,
  personalChoice: null | { id, round, sourceItemId, cards: [ { kind: 'bounty', id, name, desc, descRaw, ... } ] }, // recipient only, including reconnect; absent from public / scout views
  shop: { level, maxLevel: 6, upgradePrice, refreshPrice /* effective (0 when a free refresh is available) */, freeRefreshes,
          refreshSeq, // server roll sequence: the slots panel plays whole_card_refresh_normal/special only when it changes
          specialRefresh, // this roll consumed a special-refresh charge (佩佩's manual refresh, or a garrison bondRefresh); one-shot, set by rollShop / markSpecialRefresh. A 指挥 shop refresh does not set it and does not spend bondRefresh [ASSUMED] (rollShop skipBondRefresh: the row shown is the command's own picks)
          specialRefreshArmed, // a charge is waiting for its roll: 佩佩's 2/4/6 level-up arms or a queued garrison
                               // bondRefresh; boolean, true while at least one is pending — drives the refresh button's
                               // special state (isSpecRefresh), while specialRefresh only marks the row that spent one.
                               // A 指挥 refresh and the round start leave a queued bondRefresh armed: it waits for the
                               // player's own refresh, whether or not the shop was frozen.
          layout: { chess, item }, // actual slot counts, including empty slots; old saved frames may omit this (§36.1)
          frozen, slots: [ { kind: 'chess'|'item', id, price, basePrice, sold, frozen } | null ],  // slot.frozen: the 冻结 toggle copies onto every unsold slot, and 梓兰's 猎头顾问 freezes ONE card of an active refresh with the toggle off — every card draws its own flag (GitHub #354)
          rewardOffer: null | { tier, source: 'merge'|'special', label, queued, slots: [ { kind: 'chess'|'item', id, price: 0, sold } ] } },  // §21.2
  hand:  [ Piece | null ],   // length 10, index = hand slot
  temp:  [ Piece | null ],   // length >= 5: visible slots 0..4, queued overflow at 5+; render only the first five
  board: [ Piece & { row, col, dir } ],   // dir ∈ UP|RIGHT|DOWN|LEFT (§3; bench pieces carry none)
  boardOps: [ { id, golden?: 1, eq?: [0|1] } ],   // the 「同盟盟约速查」 flyout's own row (§37.347): the board's chess pieces only, as the field-record char id + the elite bit + the kinds of their items (0 normal / 1 fused, §37.386); [] once eliminated. The other seats' rows come from m.peek (§8.2); m.public players[] never carries one
  deployCap, deployCount,
  bonds: [ { bondId, count, active, tier, layers, harmony? /* 调和's +1 is in count, §21.26 */, thresholds, countsHand, effectId? } ],   // sorted: active first, then layers desc; an `off` entry (a bond the mode never activates, with members: count only, never active — the strip's grey 本局禁用 disc, bondsMeta.offBondCounts) comes last. `effectId` only when a 规程 command replaces that bond's effect (the same id the battle input uses). A mapped bond with no members is an extra `{ count: 0, active: false, tier: 0, layers: 0, effectId }` row (not `off`); the strip hides it. Default seasons omit `effectId` and that row.
  effects: [ { id, name, desc, iconKind: 'band'|'choice'|'team'|'item'|'garrison', iconId, counter?, counterText?, progress?: {current,total}, roundProgress?: {current,total} /* read-only preparation counters; a bounty's counterText: 还剩 N 场作战, §20.6 */ } ],
  nextEnemies: [ { enemyKey, count, tag, start? } ],   // preview of the upcoming round's wave (after waves.js generation); `start` = a leader's spawn tile [row, col] on the boss field (the boss-field prep shows it standing there, community report #12)
  loadout: { [baseChessId]: { skill, module } },   // §16: the effective loadout (chess not listed: defaults)
  standIns: [ baseChessId ],   // 0.2.0 补位: the chess this player fields as their stand-ins in this match (sorted; [] = everything owned)
  diy: { [slotBaseId]: { charId, skillIndex, uniEquipId } },   // 0.2.0 自选编队: this player's picks in this match ({} = none)
  diyBanned: [ slotBaseId ],   // 0.2.0: slotted slots out of the shop this match (every bond of the operator 本局禁用)
  stats: { dmgDealt, kills, leaks, gold, refreshes, merges } }
Piece = { uid, kind: 'chess'|'item'|'token', id, golden: bool, tier, items: [ { uid, id } ] /* chess only */, count /* token stacks */, ownerUid /* token */,
          showTag?: [n] /* item: the live number of its text's {showtag_value_1} — 定期存折's pay now; §37.201 */,
          garrisonTags?: { [garrisonId]: [n] } /* operator: its 特质 texts' live numbers — the round's operators gained / refreshes / funds spent, an upgrading 特质's next grant (server/match/showTags.js); only records with such a text */ }
```
`m.public.players[].status` ∈ `'acting' | 'ready' | 'deciding' | 'combat' | 'done' | 'helping' | 'left' | 'dead'`.
`m.public.fields[]`: `{ fieldId, kind: 'normal'|'unite'|'boss'|'hidden', players: [playerId…], live: bool }` — `fieldId` is `'n:<playerId>'` for normal fields, `'u'` for the unite field, `'b1'`/`'b2'` for boss fields. Clients `g.watch` a fieldId; default = own field (or the unite/boss field they are in).
`flags` bitmask: 1 blocked, 2 stunned, 4 frozen, 8 stealth (an ally's 隐匿 or 迷彩 — §20.2; an enemy's only while its 隐匿 is on: not blocked, not revealed — drawn solid otherwise, §21.4), 16 skillActive, 32 shielded, 64 invulnerable, 128 cold, 256 sleep, 512 flying.
`anim` small int: 0 idle, 1 move, 2 attack, 3 skill, 4 die, 5 stun, 6 deploy.

### 8.4 Content identity (0.3.0, the plugin system — §32)

Every server names the content its rooms play with the content hash **`cs`** (64 lowercase hex digits;
`shared/plugins/identity.js` the composition, `server/plugins/identity.js` this server's vanilla content, computed once
at start from the bytes it serves: `/sim/**.js` but `nodeData.js`, `/shared/**.js`, the `/data.js` stand-in and every
gameplay `data/*.json` — not `assets`, `local-assets`, `emotes`, `data/i18n/`). A room plays the vanilla set unless its
host switches gameplay plugins on (P1c, the block "Gameplay plugins" below: a content set of its own, its own `cs`);
cosmetic plugins (P1a) change its art only, named by the visual hash **`vs`**:

- S→C `welcome.content` = `{ vanilla: <cs> }` (the lobby's `welcomeInfo`, beside `diyKitted`) — `{ vanilla, plugins: <n> }`
  when the server has n > 0 unofficial plugins (every class but a language: the title screen's count; a page fetches the
  catalogue only then);
- S→C `room.state.content` = `{ cs, vanilla: true, plugins: [] }` (the room's content set) — with cosmetic plugins
  `{ cs, vanilla: true, vs, plugins: [{ id, version, class: 'cosmetic', hash, auto? }], warnings: [{ code, params }],
  bytes }`: `cs` stays the vanilla one (art never changes a battle); `vs` = sha256(canonical({ v: 2, assets: <SHA-256 of
  data/assets.json>, overlays: [{ id, version, files, writes }] })) names the art (`shared/plugins/visual.js`; `writes`:
  the SHA-256 of the plugin's writes as served, which a browser hashes again — `checkVisualDoc`); `plugins` in load
  order (`hash`: 16 hex of the plugin's part, `auto`: switched on because another requires it); `warnings`:
  `override { path, plugins: [earlier, later] }` (the later applies), `app { id, app }` (made for other game versions —
  a cosmetic plugin is still allowed); `bytes`: the art the set serves. An empty set is exactly the vanilla shape;
- C→S `plugins.preview { version?, plugins? }` (same `plugins` shape as below; heavy bucket) — the lobby resolves a set without
  holding it; `ok { content, policy: { rooms, default } }`. `room.create` takes the same optional `plugins` (left out: the
  server owner's defaults) (PR #949, DESIGN §37.267).
- C→S `room.setPlugins { plugins: [{ id, settings? }] }` (≤ 32 plugin ids; `settings` scalar values, ignored by the
  cosmetic class) — host-only (`NOT_HOST`), before the match (`ROOM_STARTED`), in the heavy rate-limit bucket (`RATE`); it
  un-readies the other humans; the same set again changes nothing (only changed 「自动」 marks are broadcast, without
  un-readying). The server closes the set over the plugins' `requires` and sorts it (requires / optional / loadAfter /
  loadBefore, priority, id: `shared/plugins/order.js`); refused with `PLUGIN_UNKNOWN` (not installed), `PLUGIN_BLOCKED`
  (not a loaded cosmetic plugin of scope `room` in this version), `PLUGIN_DEPENDENCY` (a requirement missing or out of
  range, a load-order cycle), `PLUGIN_CONFLICT`, `PLUGIN_LIMIT` (over 300 MB of art, or references copying over 4 MB of
  the art manifest) (`server/lobby.js setPlugins`, `server/plugins/visualSet.js resolve`). The host's result replay is
  dropped only when the set (its `vs` or its 「自动」 marks) changed;
- S→C `m.toast { kind: 'warn', msgid: '房间插件「{names}」的文件在服务器上变了，请在插件面板中点「重新应用」', params:
  { names } }` to the host of a room whose set holds a plugin that changed on disk (the registry read the folders again:
  `server/plugins/visualSet.js onStale`), once per set — during a match, once the room is back in its lobby; the host's
  「重新应用」 sends the same `room.setPlugins`, which makes the set of the files as they are now (a new `vs`);
- the match receives `opts.cs` from the lobby and copies it into every BattleSpec as `cs` (§14) — so `b.start.spec.cs`;
- C→S `b.result.cs?` — optional, its form checked (`isContentHash`); a vanilla room's match does not compare it, a
  room with gameplay plugins refuses a missing or different one (below);
- `GET /healthz` adds `content: { vanilla: <cs>, sets: <n> }` (`sets`: the content sets with gameplay plugins rooms hold
  now), and `plugins: <n>` when the server has n > 0 unofficial plugins (a page reads it before any hello: its build
  guard's first check, `public/js/ui/buildGuard.js` onHealth);
- `GET /cs/<first 16 hex digits>/index.json` — the content set's manifest (`{ v, cs, app, vanilla, sim, simFiles:
  { <path>: sha256 }, data: { <name>: { url, sha256, bytes } }, plugins, settings }`, data URLs `/data/<file>?v=<8 hex>`),
  `Cache-Control: immutable`; a content set with gameplay plugins below; any other `cs` → 404;
- `GET /plugins/index.json` — the plugin catalogue (`{ version, app, api, content: { vanilla }, plugins: [entry …] }`,
  every plugin and language pack by class with its status and the `unofficial` mark, and what the load order reads of
  it when set — `requires`, `optional`, `conflicts`, `loadAfter`, `loadBefore`, `priority` (a browser orders a player's
  personal plugins with it); a loaded cosmetic plugin's entry adds `vs`, the set of it alone, and `artBytes`), never
  cached;
- `GET /vs/<first 16 hex digits of vs>/overlay.json` — a visual set: `{ visual: { v, vs, assets, overlays: [{ id,
  version, files, writes }] }, writes: [{ id, ops }] }` — its composition, which a browser hashes to check it against the
  room's `vs` (a player's personal plugin: the set of it alone, the catalogue's `vs`), and each plugin's writes (paths of
  its folder and references — no URL), which it hashes against their part of the composition (a mismatch: the document
  is refused, the room keeps the installation's art). The browser composes the art on the manifest it loaded (`/data/assets.json`): every
  plugin URL built from the file table, every reference copied out of its own manifest, a write that does not fit left
  out (`shared/plugins/visual.js` prepareVisualDoc / layVisualOps). `no-cache` with the body's hash as ETag; 404 for a
  set the server does not know;
- `GET /p/<id>/<hash8>/<path>` — a file a loaded cosmetic plugin's overlay names (nothing else of its folder; never
  through a symbolic link put in later); `<hash8>` the first 8 hex digits of its SHA-256 (of its Spine model's files'
  SHA-256s for a model's skeleton, atlas and pages): `immutable` at that hash while the file keeps the size, mtime,
  inode and ctime it was hashed with, the current file with `no-cache` otherwise; an audio file also without its
  extension (`/p/<id>/<hash8>/voice/s1` — how the page fetches it, for the download managers `/media/` avoids);
- the client keeps `welcome.content` in its store; a diagnostic report's second line is `content: vanilla cs=<64 hex>`
  (`public/js/diag.js contentLine`; with cosmetic plugins `vanilla cs=… cosmetic vs=… plugins=id@version(hash),…`, the
  player's own after ` personal=`; a room with gameplay plugins: `MODDED cs=… plugins=id@version(hash)…`).

**Gameplay plugins** (P1c, DESIGN §32.6, PLUGINS.md §11). A vanilla room's messages and the vanilla manifest are byte
for byte what they were; everything below appears only in a room whose host switched content plugins on:

- C→S `room.setPlugins` takes content plugins (class `content`, scope `room`) beside the cosmetic ones; `settings` are
  normalised by the plugin's declared settings and part of the content set. Refused as above, and with
  `PLUGIN_INCOMPATIBLE` (a gameplay plugin made for other game versions or another plugin API, unless the server owner
  allows it), `PLUGIN_BUSY` (one content set more than the server runs at once — `plugins/config.json` `limits.maxSets`,
  default 4), `PLUGIN_BLOCKED` also for the server owner's policy (rooms `off` or `fixed`, not in `allow`, the class
  switched off) and for a set whose merged data does not validate (`detail`: the builder's first problems). Every such
  request of a room — and every other request of a room whose match runs in a match host — is answered in order, on the
  room's own queue (`server/lobby.js` serial; `server/net.js` answers a Promise when it settles);
- S→C `room.state.content` = `{ cs, vanilla: false, plugins: [{ id, version, class: 'content' | 'cosmetic', hash, auto?
  }], warnings, bytes, dataBytes, vs?, modes?, modeId?, kittedExtra? }`: `cs` the content set's own (its manifest
  below); `vs` when cosmetic plugins, or a content plugin's own art, are on too; `dataBytes` the bytes a member downloads
  beyond the vanilla files; `modes: [{ id, name, roomMode: 'solo' | 'coop', difficulty }]` the modes its plugins add;
  `modeId` the one the host chose (the match's mode); `kittedExtra` the operators it adds to a 自选 slot's list (beside
  `welcome.diyKitted`); `warnings` add `{ code: 'app', params: { id, app } }` for a gameplay plugin the server owner lets
  through and the content set's own (`override { path: 'data:…', plugins }`);
- S→C `room.state.seats[].content` and `spectators[].content` = `'loading' | 'ready' | 'failed'` (human seats only):
  `'loading'` when the set changes and when the member's socket drops;
- C→S `room.contentReady { cs, ok? }` — the member's page downloaded and checked the room's set (`ok: false`: its check
  failed); a `cs` other than the room's is accepted and ignored (an older set). `room.ready { ready: true }` waits for
  the player's own `'ready'` and `room.start` for every player's (the host's too): `CONTENT_NOT_READY`;
- C→S `room.setMode { modeId }` — host-only (`NOT_HOST`), before the match (`ROOM_STARTED`), any room: an official mode
  of the room's type sets the difficulty (and leaves a plugin mode); a mode of `content.modes` of the room's type becomes
  `content.modeId` and its difficulty the room's (until the host picks a difficulty or the set loses it); any other id →
  `BAD_TARGET`; un-readies the other humans like a difficulty change (nothing when nothing changes);
- the match runs in the content set's match host (a child process; a worker thread with `SP_MATCH_HOST=worker`)
  with `opts.cs` = the set's `cs`, `opts.requireCs` and `opts.vs`: every BattleSpec carries that `cs` and, optionally, the
  room's `vs` (the sim reads neither); C→S `b.result` must name the spec's `cs` — a missing or different one is refused
  like an implausible result and the server simulates the battle (`verifyStats.rejected`). A page that does not hold the
  set a spec names is never the authority of that battle (no `b.progress`, no `b.result`: the server takes the field over
  at its deadline);
- when the match host stops (no heartbeat for 10 s, a crash, out of memory, a set that does not boot): S→C `m.toast {
  kind: 'error', msgid }` — `房间的插件内容长时间无响应，本局模拟已结束` · `房间的插件内容出错，本局模拟已结束` ·
  `房间的插件内容无法启动模拟` — and the room is back in its lobby (`summary.reason` 'plugin-hang' / 'plugin-crash' /
  'plugin-start'); a request the host leaves unanswered for 15 s → `INTERNAL`;
- `GET /cs/<cs16>/index.json` of such a set — `{ …the vanilla shape…, cs, vanilla: false, plugins: [{ id, version,
  files: { <path>: sha256 } }], settings, data: { <name>: { url, sha256, bytes } }, i18n: { <lang>: { url, sha256, bytes
  } } }`: a data file the set did not change at its plain `/data/<file>?v=<8 hex>` URL, a changed one (and a changed
  translation) at `/cs/<cs16>/data/<name>.json` / `/cs/<cs16>/i18n/<lang>.json`, served from memory with `Cache-Control:
  immutable` while a room holds the set (and for the last 8 sets nobody holds); `cs` = sha256(canonical({ v, app, sim,
  data: { <name>: sha256 }, plugins, settings, i18n: { <lang>: sha256 } })) — the page checks every body's bytes against
  its entry before decoding and the composition against the room's `cs`, and follows no URL but `/data/` and
  `/cs/<cs16>/`;
- A non-default gameplay set adds `version` to the manifest and hash input. Its unchanged files use that official
  version's `/data/versions/<slug>/` base. It uses the plugin host pool and remains unofficial (PLUGINS §11).
- errors (`shared/constants.js` ERR, text in ERR_TEXT): `PLUGIN_INCOMPATIBLE`, `PLUGIN_BUSY`, `CONTENT_NOT_READY`,
  `VERSION_UNSUPPORTED` (an unsupported official version in a gameplay plugin or its requirements).

### 8.5 Official version messages (M1, §35.23)

A server offers the official versions its owner enables (docs/DATA.md "Serving the versions (M1)"). Nothing set enables
all four, so `welcome.versions` lists them and the default version stays 第二期下半 / `act2autochess` (§35.23.11).
`welcome.versions` is omitted only when the live list is exactly that one version (`SP_VERSIONS=act2autochess`). A room
plays one version; `act2autochess` is a code constant: a message or a record without a version means it, whatever the
server's default.

- S→C `welcome.versions?` = `[{ id, cs, family, label, roomModes, i18n?: ['en'], default?: true }]` in registry order (`label`: the
  registry msgid; `i18n`: the game-text packs a non-default version ships, `['en']` when `i18n/en.json` exists — the
  version picker shows its "Chinese-only" note unless the UI language is covered, `en` covering en / ja / ko; `default`
  on the server's default only) — present only when more than one version is enabled or the only
  one is not `act2autochess`; a version whose data failed to load at run time is left out of later welcomes (when it
  was the server's default, `default` moves to `act2autochess`, else to the first version left — the version a
  `room.create` without `version` then gets);
- C→S `room.create { mode, difficulty?, test?, version?, soloUnlimited? }` — `version` omitted: the server's default.
  `soloUnlimited: true` is stored only for a solo room of a version whose `rules.soloTimed` is true; a co-op room or a
  version whose solo is not timed ignores the key (it is not an error). Refused
  `VERSION_UNKNOWN` (not enabled), `VERSION_UNSUPPORTED` (not one of its `roomModes`; its data failed to load — 'the data
  of this version is not available'; or the server owner's fixed plugins — plugins/config.json `rooms: fixed` — cannot
  play it). A difficulty the version lacks is lowered: the highest it offers
  below, else its lowest (终极 → 绝境);
- `room.setDifficulty` / `room.setMode`: a difficulty or official mode the room's version lacks → `BAD_TARGET` 'not a mode
  of this version'; `room.setMode` during an open vote → `VERSION_VOTE` (`room.setDifficulty` is allowed);
- C→S `room.proposeVersion { version }` (the host, before the match). Refused, in this order: `NOT_IN_ROOM`, `SPECTATOR`,
  `NOT_HOST`, `ROOM_STARTED`, `VERSION_UNKNOWN`, `VERSION_UNSUPPORTED` (the room mode), `ALREADY` (the room's own version), `VERSION_VOTE` (a vote is open), `RATE` (300 ms since the last
  proposal, or 5 s after a declined or expired vote [ASSUMED]), `NOT_READY` (a seated human offline), `VERSION_UNSUPPORTED`
  when the target's data failed to load, and `VERSION_UNSUPPORTED` again when the room's plugins do not resolve
  on the target (each gameplay plugin must list it in `versions`, absent = act2autochess). With exactly one active human
  the room switches at once; otherwise a vote opens — voters: the seated, non-departed humans then, in seat order (AI seats
  and spectators never vote); the host counts as agreed; 60 s to answer [ASSUMED];
- C→S `room.versionVote { voteId, agree }` (a voter): `NOT_IN_ROOM`, `SPECTATOR`, `WRONG_PHASE` (no vote), `BAD_TARGET`
  ('vote changed', 'not a voter'). `agree: false` cancels the vote; the last agreement switches;
- C→S `room.cancelVersionVote { voteId }` (the host): `NOT_IN_ROOM`, `SPECTATOR`, `NOT_HOST`, `WRONG_PHASE`, `BAD_TARGET`;
- the vote is void when a human takes a player seat (a join, a spectator sitting down), a player seat is freed (leave, kick,
  grace timeout, expiry), the host changes, a voter's socket drops, or a match starts — not when spectators come or go or
  AI seats are added or removed. While it is open `room.start`, `room.setPlugins` and `room.setMode` → `VERSION_VOTE`;
- a switch: `room.version`; the difficulty lowered as at create; 「不限时」 cleared unless the room stays a solo of a version
  whose solo is timed (switching between the two 第一期 versions keeps it); the content the version's base with the room's cosmetic
  plugins applied again (dropped when they no longer resolve); every human seat and spectator back to content `'loading'`;
  the other humans un-readied; the whole result replay dropped; every human seat's loadout / 潜能 / 干员持有 / 自选 cleared
  (the pages send them again) and a seat card the version lacks dropped;
- S→C `room.state` (a default room is byte-identical): `version?` (only when not `act2autochess`); `soloUnlimited?: true`
  (only while a timed solo's 「不限时」 is on); `versionVote?: { id,
  proposerId, version, voters, agreed, remainingMs }` while a vote is open (`id` 1, 2, … per room; `remainingMs` a duration
  at send time by the lobby's clock, never a wall clock); a version room's `content` = `{ cs: <the version's cs>, vanilla:
  true, version, plugins: [...cosmetic], vs?, warnings?, bytes? }` without gameplay plugins; with supported gameplay plugins,
  it is the composed §8.4 shape (`vanilla: false`, unofficial), also carrying `version`;
  `seats[].content` / `spectators[].content` ('loading' | 'ready' | 'failed') appear whenever the room needs its pages to
  load content (gameplay plugins, or a version other than `act2autochess`);
- existing messages in a version room: `room.ready { true }` and `room.start` wait for every player's `content: 'ready'`
  (`CONTENT_NOT_READY`); `room.contentReady { cs, ok? }` names the version's cs; `room.setPlugins` with a content / script /
  trusted plugin that does not list the room's version → `VERSION_UNSUPPORTED` (cosmetic plugins work); `room.loadout` / `room.ownership` / `room.diy` /
  `room.card` / `room.skins` are checked against the version's data (after the 名片干员 roster, which they take first:
  DESIGN §37.325 — a card of another period stays through a version switch) — a setting a page sends before it reported the
  room's content ready is kept unverified (chess ids name other operators across versions): a version room's match drops
  that loadout's skill / module choices and that 干员持有 list whole, while its 潜能 / 练度 (`ops`) and 自选 picks, keyed
  by charId, are checked again against the version's data and the legal ones kept (`server/lobby.js seatSettings`);
  outside a room the server's default version's data and `cs` apply;
- S→C `m.toast { t, kind, text, msgid, params }` to the room: `{name}拒绝了切换版本` `{ name }` (warn, every member),
  `切换版本投票已超时，房间版本未改变` (warn, every member), `同盟成员有变动，切换版本投票已取消` (warn, every member),
  `创建者取消了切换版本投票` (info, everyone but the host). The page toasts a successful switch itself, on a change of
  `room.version`. When a version's match host stops: `本局模拟长时间无响应，已结束` · `该版本的模拟无法启动` ·
  `本局模拟出错，已结束` (`summary.reason` 'version-hang' / 'version-start' / 'version-crash');
- `GET /cs/<cs16>/index.json` of a version (`Cache-Control: no-cache`, ETag of the body): `{ v: 1, cs, app, vanilla: true, version, sim, simFiles, data: {
  <name>: { url: '/data/versions/<slug>/<name>.json?v=<sha8>', sha256, bytes } }, plugins: [], settings: {}, bounds: {
  official: { url: '/cs/<cs16>/bounds/official.json', sha256, bytes } } }` with `cs === contentHashOf({ app, sim, data: {
  <name>: sha256 } })`, plus an optional `i18n: { <lang>: { url: '/data/versions/<slug>/i18n/<lang>.json?v=<sha8>',
  sha256, bytes } }` — presentation only (game-text overlays, never part of `cs`, so a changed overlay does not change
  the room's content identity; the index is revalidated so a browser that cached a pre-overlay manifest still picks it
  up). Data files and `bounds/official.json` stay `immutable`. The page accepts the index only when `cs` and `version`
  are the expected ones, `vanilla` is true, plugins and settings are empty, every data URL lies under
  `/data/versions/<slug>/` without `..`, every `i18n` URL under `/data/versions/<slug>/i18n/`, the bounds URL under
  `/cs/<cs16>/`, and every file's bytes and sha256 match; a cached set is shown at once and the index is re-fetched with
  `cache: 'reload'` in the background, calling `setContent` again only when the `i18n` entry changed;
- errors: `VERSION_UNKNOWN`, `VERSION_UNSUPPORTED`, `VERSION_VOTE` (ERR_TEXT: 本服务器没有启用该版本 ·
  该版本不能用于当前房间（例如房间开着改变玩法的插件） · 切换版本投票进行中，请等投票结束).
- match frames: `m.public` and `m.result` carry `version` (the registry id) in a non-default version's match only, so a
  page that never saw the room — the lobby's result replay after a kick or a grace timeout, also to a reloaded page —
  records the settlement under that version and draws it with that version's data; the default's frames are
  byte-identical (no key).
- tools: Match opts `version` (non-default only, forwarded by the match host's wireOptions), the test journal's
  `init.options.version`, the external AI observation's `context.gameVersion` (its `public` is `m.public`, so it carries
  `version` too) and the knowledge pack's `gameVersion` (non-default only), `/healthz` `versions` (only when a non-default version is enabled). BattleSpec is unchanged (`cs`
  already names the content).


### 8.6 The optional peer relay path (§8.1 `p2p.*`)

**Opt-in, off by default.** `server/peerRelay.js` (server) and `public/js/p2p.js` (browser) add ONE optional path
for co-op `m.public` broadcasts; every other frame keeps using the WebSocket. The lobby only builds a peer plan
for a room when `SP_P2P` is explicitly `1` / `true` and at least two members' browsers have both opted in
(`p2p.enable { enabled: true }` after their `welcome`) — otherwise the lobby's own fanout serves every member,
exactly as before. A browser that opts in while the switch is off is answered `p2p.config { enabled: false }`.

**The path.** One member's browser is picked as the relay. On each broadcast the server signs the already-encoded
`m.public` bytes once (ECDSA P-256 / SHA-256, 64-byte IEEE P1363, Base64, over UTF-8
`JSON.stringify([epoch, seq, payload])`) and sends `p2p.frame { epoch, seq, payload, signature }` to the relay over
its own authenticated WebSocket — deliberately bypassing the state-delta transport, because the relay forwards these
exact bytes to each ready receiver over a reliable, ordered `public-state` data channel. Signalling (`p2p.signal`) stays on
the WebSocket: the server authenticates the sender, keeps it to current room members and star edges, applies the network and
signalling limits, and forwards with a server-selected `from`. No peer payload is ever a game command, a private view or a
reply.

**Coexistence with the state-delta transport.** A member the peer route does not serve (not ready, solo room, no
WebRTC / WebCrypto, opted out) keeps receiving `m.state` frames over its own socket
(`server/stateTransport.js`, `shared/stateDelta.js`), and its per-connection baseline is never advanced by snapshot
bytes it did not receive: while peer delivery serves a receiver, the server sends that socket no `m.state` frame at all, so
when the route is abandoned the stream simply resumes from the baseline it already had (an exact patch, or a full frame
after a reset). The room-wide `deliveryEpoch` / `deliverySeq` stamps ride inside every `m.public` — peer and WebSocket
alike — so a delayed copy from either transport can never overwrite newer state, even where two snapshots share a
`serverNow`.

**Readiness and the fallback gap.** A receiver renews a 3 s lease with `p2p.ready { epoch, ready, seq }` once a second;
`seq` is the watermark of the snapshot it APPLIED (or that the state it already holds supersedes), never the last frame it
merely received. The server keeps only the newest pending snapshot per receiver behind a 2.5 s watchdog
(`P2P_ACK_MS`) that a newer snapshot cannot postpone and an acknowledgement cannot cancel: a self-reported
sequence is a hint, not proof. On timeout the server re-sends those signed bytes over the receiver's own WebSocket, and
— only if that receiver confirmed nothing at all since the snapshot was armed — marks the frame `fallback`, blocks the
route and closes that receiver's channel. A relay whose channel stays open but silently stops forwarding therefore costs
at most one 2.5 s window of stale state. A channel close reports `ready: false` immediately.

**What the path exposes.** Direct peer connections exchange ICE candidates, and host candidates are the machine's own
addresses on its networks — typically private ranges such as `192.168.x.x` / `10.x.x.x`. They go to the other members of
that room that are negotiating, which is the same as telling them your LAN address. The default `[]` adds no external
STUN / TURN service; where the operator configures one, its credentials reach the browsers and are never logged. Use
it the way you would share your network with friends, and leave `SP_P2P` unset where you would not.
Deployment details: [DEPLOY.md](../../DEPLOY.md#26-p2p-公共状态转发).

---

## 14. Client-side combat (v2 architecture — supersedes the combat-streaming parts of §4, §8.2, §9)

**Why:** like the official client, each player's browser simulates its own battle locally and uploads the result. The server no longer paces battles in real time nor streams `b.snap`/`b.ev` for combat, so a low-power host (e.g. a Windows mini PC) is enough, and combat rendering has no network jitter. Measured (4 human seats, HARD, real sim, in-process): server CPU per combat round ≈ 170–360 ms → ≈ 1 ms; server→client traffic ≈ 2–3.3 MB → ≈ 0.25 MB per round. Browser cost ≈ 0.05–0.1 ms per tick (≈ 3–6 ms per real second at 2×) on the main thread (no worker needed).

**Modes.** `Match` option `clientCombat` (default **on**; env `SP_COMBAT=server` → the legacy server-run + streaming mode, kept as a fallback). `m.public.combatMode` = `'client' | 'server'` tells the UI which one runs.

**Shared deterministic sim.** `server/sim/**` is pure ESM runnable in both Node and browsers. Node-only code (reading `data/*.json` from disk, research fallbacks) lives in `server/sim/nodeData.js`, imported dynamically by `simdata.js` under Node only; the browser injects its own frozen copies of `/data/{chess,enemies,tokens,stages,waves,bonds,items,garrisons,bands,effects}.json` via `setSimData(data)` (`getSimData()` serves them). The HTTP server serves `server/sim/**` read-only at `/sim/` (`.js` only, no listings, `nodeData.js` excluded under any spelling — the on-disk name decides, for case-insensitive hosts) and a generated `/data.js` stand-in of `server/data.js` (the content support module imports `../../../data.js`; in the browser it returns `getSimData()`). `/data/versions/<slug>/` (another official version's data, §35.22) is served only for a version the server enables (M1, §35.23; §8.5) and answers 404 otherwise under any spelling, decided by the on-disk path; the build tag (`server/http/buildTag.js`) counts only the served version directories, so rebuilding a version the server does not offer is no new build. A battle is fully described by a JSON **BattleSpec** (`server/sim/spec.js buildBattleSpec`: `{ v, battleId, fieldId, kind, seed, modeId, round, stageId, rect, timeLimit|null, players:[PlayerBattleInput], spawns, routes, flags, enemyOverrides, waveId, bossId, content, boss?: { poolHp, poolMax }, cs? }` — the JSON round trip of the Battle options; ±Infinity → ±1e308, spawns at time Infinity dropped; `cs` (0.3.0, §8.4): the room's content hash, kept when well-formed, never read by the sim) and constructed with `createBattleFromSpec(spec, dataSource, { sharedBoss? })` identically on both sides; **the server builds its own battles from the spec too**, so both run exactly the same input. No wall-clock or `Math.random` inside the sim. Verified: spec-built battles give identical result digests (`resultDigest`) in any construction order; whole client-combat matches are outcome-identical to server-run matches (same seed).

**Authority per field.**
- Normal field: the owning human's client is **authoritative** (if connected).
- Unite field (联防) and boss/hidden pair fields: the lowest-seat **connected human** in that field is authoritative; every other human in (or watching) that field receives the same spec and simulates it locally **for display only**.
- Bots, departed/disconnected players, fields with no connected human: the **server** simulates. Normal and 联防 fields headlessly (`fields.js HeadlessJob`, with a `[gt, killed, total, resolved(, left)]` progress timeline — `resolved`: the capsule's numerator on the field clock (the maintainer's review of PR #157: a bot field has no authority reporting `b.progress`), `left`: the 联防 leakers' enemies still standing, §20.6) in wall-clock slices of `headlessSliceMs` (8 ms) per callback on a real host — never one blocking run per field (3 bot fields ≈ 0.2–0.5 s of CPU at COMBAT start here, seconds on a mini PC); at once in virtual time; the result is released at the battle's natural end on the field clock (so round pacing and the teammates' progress look live). Boss fields in real time without snapshots (`HeadlessPacer`); when no field of a boss round has a connected human the whole round runs server-side as before (FieldRunner with streaming off).
- Takeover: an authority that disconnects or leaves, or misses its deadline (`timeLimit / speed` real s + 15 s grace, normal/联防) loses the field: normal/联防 → the server re-simulates the spec from t = 0 (deterministic: the same result); boss → the partner's replica is promoted (`b.start authoritative: true`), else the server runs it, fast-forwarded to the field clock through a `CreditPool` that only credits damage beyond what the client already reported (the fast-forward is spread over the pacing intervals, ≤ 240 extra ticks each). A boss authority silent for 12 s is handed over the same way. The former authority gets `b.end { reason: 'takeover' }` and keeps displaying.

**Host rehearsal (optional, `Match.botRehearsalDelegate` / `SP_BOT_REHEARSAL=host`, off unless the value is exactly `host`).** The room host's
browser can test **AI teammates'** layouts during prep (META §1.5). Human seats under AI 托管 still use the server.
The server builds the candidate list from the 0.3.0 preview inputs (normal field seed, start effects, layer gains,
detached board — the live board, funds, layers and the room's script budget are not touched) and keeps the board.
The host runs the same `/sim/rehearsal.js` in a same-origin module Worker (`/js/battle/rehearsalWorker.js`; the site
CSP stays `script-src 'self'`, and this worker is not given `eval` or a `blob:` URL), using the supplied battle
specs and seeds, and returns its choice. Only the current connected human host may answer a live task. The server
accepts that index once and applies the layout without simulating it again. An answer never changes another player's state.

A gameplay-plugin room (`requireCs`) does not delegate. Those matches run in a content-set host; the browser has
only the official data pack and must not run the room's scripts. The server rehearses them on that content. A spec
that still names a `cs` is answered `error: true` and is not simulated in the page worker.

If there is no connected human host, the server runs the rehearsal. A host change, disconnect, error, invalid or
out-of-range index, or answer timeout (`botRehearsalDelegateMs`, default 3 s) also returns the work to the server,
using the same candidates. The old browser task is cancelled and late, repeated or forged answers are ignored
(an answer after the match ended is `ok` and changes nothing). If prep ends first, the task is cancelled and the
default layout stays. Actual battles, round timing and prep deadlines are unchanged.

**Plug-in point.** The task, the index answer, the timeout and the server fallback are the interface a later local
or external compute can implement (including the existing sandboxed sim worker). This version adds no external
network call: the worker only imports same-origin `/sim/` modules and receives the page's already-loaded official data.

The browser stops a running task by terminating its Worker and creates another when needed. Queued tasks are simply
removed. It also clears tasks when leaving the match or losing its connection.

**Protocol (additions; `shared/protocol.js` is normative).**
- `battleId` = `<prefix>.<round>.<seq>.<fieldId>` (`Match._ccField`; `<prefix>` = the match seed in base 36 plus `-<matchNo>`, the room's match number the lobby passes as `opts.matchNo`; `<seq>` counts every battle of the match; the informational `.<fieldId>` is dropped when the id would exceed the protocol's 64 chars): unique for the whole match although field ids repeat (`n:<pid>` every round, `u`, `b1`/`b2` in both boss rounds), and across the matches of one room. The client runner keys its local battles by it (the same id again = the same battle, no rebuild) and the server matches reports by it, so a late `b.progress` / `b.result` of a finished battle — or one that crossed into the room's next match on the same socket — is ignored instead of being credited to another battle.
- S→C `b.start { battleId, fieldId, kind, spec, authoritative, startAt, serverNow, elapsed, speed, watch, done }` — sent at COMBAT/UNITE/FINAL_ASSAULT/HIDDEN start to every human in the field (联防: to every human; COMBAT and boss rounds: eliminated humans and spectator seats get the field of the player they follow as a display replica — the one they last watched with `g.watch`, else the first player still in; research 09 "keep-watching auto-observes the first available field", 0.2.0 item 56), on `g.watch`, and on reconnect/resync. `elapsed` = game seconds on the field clock (a finished field: its end time); the client fast-forwards to it. `speed` = game seconds per real second (2; tests/tools may speed up).
- C→S `b.progress { battleId, gt, killed, total, resolved?, leaks?, left?, bossDmg?, by?, leaksBy?, ops?, done? }` — authoritative clients, ~1 Hz (boss fields 4 Hz). `resolved` = the HUD capsule's numerator of this field (below; omitted by a client that cannot count it — the teammate UI then falls back to `killed`); `killed` / `total` are the field's own counters: `killed` counts every `counted` knock-out (a runtime split / summon included) and may exceed `total`, which counts only the enemies the round scheduled. Normal/联防: `leaks` = counted leaks so far; 联防: `left` = per leaker its enemies still standing (`spec.js uniteLeft`, clamped by the server to what the escaped wave sent (`fields.js uniteBillBounds`, `keySourceCounts`); §20.6). Boss: `bossDmg` = cumulative damage of this field to the shared pool, `by` = the same per player, `leaks` = the field's cumulative LP cost (leaks × `lpr` + leader "扣除目标生命" effects; `spec.js attachLpMeter`), `leaksBy` = its split per player (the LP the enemies that reached that player's goal cost: every leak entry the result will show × its `lpr`; `leaks` minus its sum is the leader's effects; `spec.js battleProgress`) — the server keeps the highest value per player and, before a perfect-payout bounty pays in a client-reported field, requires the result's leaked list of that player to show at least that much and the LP asked for to have been split at all (`Match._bossLeaksAgree`, the boss path does not re-simulate). Every version publishes `m.public.leaderTop` during a leader fight (up to 3 `{ pid, uid, chess, tier, dmg }`; §37.149); `ops` is up to 48 `{ uid, pid, chess, tier, dmg }` rows, this field's cumulative per-operator damage. The server credits no operator beyond that player's already-budget-clamped `by`. The server applies deltas (never twice). Stale reports (unknown battle, not the authority, after the match ended) are ignored, never answered with an error; the platform never answers a rid-less `b.progress` with an error frame (it would surface as a toast).
- C→S `b.result { battleId, result, cs? }` — authoritative client at battle end (`cs`: §8.4); `result` = `compactResult(BattleResult)` (the fields the match consumes; ≤ 4 players, ≤ 400 leaks, ≤ 64 unitsEnd, ≤ 160 unitStats, ≤ 40 layer gains; `fitResult` keeps the frame ≤ 60 KB: unit statistics, then leak mods, then — boss only — leak entries go first). Structural checks in `isBattleResult`; `server/net.js` routes `b.*` frames to the match (lobby `routeGame`).
- S→C `b.pool { hp, max, teamLp, acked: { [fieldId]: cumulative damage counted } }` (boss rounds, ≤ 4 Hz; exact numbers, never rounded) — clients reconcile their `LocalBossPool`: displayed pool = server hp − (local cumulative damage − acked). Pools never hold less than 1 HP (`BOSS_POOL_MIN_HP`: `SharedBossPool` and `LocalBossPool`; a browser pool reads any finite rest below 1 as 0 — §20.5); the 'cleared'-result dust rule (a boss field whose client result is `'cleared'` while < 1 HP is left on the server empties the pool) only catches noise at that boundary.
- S→C `b.rehearsal { taskId, playerId, cap, specs, limits? }` — ask the host to test AI teammate `playerId`'s layouts when
  host rehearsal is enabled. `specs` contains one BattleSpec per candidate; `cap` is the per-candidate simulation tick limit.
  Optional `limits: { stage, tickBudget }` selects adaptive stopping and a strict total tick budget shared by server
  and Worker. Omission preserves legacy behavior. See [BOT_STRATEGIES](../BOT_STRATEGIES.md).
  `taskId` is `<prefix>.<round>.<seat>.<seq>` and identifies this prep task.
- C→S `b.rehearsalResult { taskId, choice?, error? }` — return the chosen candidate's index, or `error: true` if the
  task failed. Only a valid index for the current host's live task is accepted. No answer within the configured
  timeout returns the work to the server.
- S→C `b.rehearsalCancel { taskId }` — stop this task after the server takes over or prep ends. The browser removes
  a queued task or terminates the Worker running it. Other task IDs are ignored; accepted answers are not cancelled.
- S→C `b.end { battleId, fieldId, reason }` — `'cleared'` (pool 0) / `'forced'` (team LP 0): the client calls `battle.forceEnd` and reports; `'takeover'`: stop reporting, keep displaying. Both also reach a battle the client is still preparing (the sim loading, the silent catch-up): Client runner below.
- `m.public.fields[]` gains `progress: { killed, resolved, total, done }`; `m.public.combatMode`; `m.public.paused: boolean` (always present; solo pause below).
- `b.snap` / `b.ev` are **not sent for combat** in client mode. `g.watch` rules: see Spectating.

**顶栏胶囊 (the top bar's 击倒 / 漏掉 counter; PR #157, official reading).** The capsule shows `resolved / total`:
- `total` = the enemies **this field itself scheduled** (`Battle` `total`: the `spawns` the match built, `inTotal`) that count — `countInTotal: false`, `tag: 'boss'` / `'part'` and data `notCountInTotal` entries stay out, like the 领袖 of a boss field.
- `resolved` = `min(total, killedInTotal + leakedInTotal)` (`Battle.resolved`): that same set's enemies that are 已解决 — knocked down (`killedInTotal`) **or** leaked (`leakedInTotal`). Official: 开局 0/3 → 漏一个 1/3 → 打死一个 2/3 → 打死会分裂的 3/3.
- Everything spawned while the battle runs is in **neither** part: a split child (磨砻's 木制瑞印), a summon (枯朽萃聚使徒's 枯朽之种, a boss's 余音 / 妖怪 / 不祥幻影 / 王权号令 equipment), a 变身 copy, a part. On a normal field they still count for LP, 完美作战 and `killed` exactly as master did (`counted`): a leaked split child costs its `lpr` and breaks 完美作战, it just moves no capsule number. **On a 联防 field the field tags them `uniteRuntime` (sim/battle/spawns.js)**, so a runtime spawn is no LP charge there either and no 完美作战 consequence (that reading settles from the player's own battle) — only the enemies the escaped wave sent in are billable (`uniteSurvivors`) — while `counted` and the knock-out credit stay exactly as master's (a helper still counts the kill); they stay out of the capsule on both kinds of field.
- `killed` (`Battle.killed`, per player too) keeps the official `counted` reading — a runtime split / summon knocked down counts — so it may **exceed** `total` (4 磨砻 killed plus one of their 8 children reads `killed` 5 with `total` 4 while the capsule reads 4/4). Nothing clamps it: the match's stats and the bot's scoring read those knock-outs.
- Carried by `b.snap`, `BattleResult` (battle level and per player, the per-player `resolved` clamped to the player's `total`), `b.progress` and `m.public.fields[].progress`. **A finished field publishes the field's own number, never the sum of the players':** in a two-half field (the 联防 lane, the boss pair's crossing routes) an enemy that spawns on one half and leaks on the other is billed to one player's `total` and to the other's `leakedInTotal`, so each player's own `min(total, …)` reads 0 for an enemy the field resolved (capsule 1/1, players 0 and 0). `validateClientResult` therefore keeps the result's field-level `resolved` (the client's `Battle.resolved`, clamped to the field's `total`) and `_fieldProgress` publishes it — for a server-run field too, whose `Battle.result()` carries the same number; the per-player numbers are only the fallback of a result that has none, and with none at all `progress.resolved` is `null`. A bot / server-run field has no authority reporting `b.progress`, so its capsule reads the battle's own counters through the `HeadlessJob` timeline sample (`[gt, killed, total, resolved(, left)]`), never the report-driven `progress.leaks` (which stays 0 there); `progress.resolved` starts at `null` and is only adopted from a real reported integer — a reported `0` is a value, "not reported" is not.
- The HUD reads it as `resolved ?? killed` (`ui/hud.js` two capsules, `ui/combatHud.js` teammates' rows, `ui/gameLogic/format.js snapHud`, `battle/observe.js teammateProgress`), so a server that does not send `resolved` displays master's numbers unchanged.

**Result validation (server, `fields.js validateClientResult`).** A client result is accepted only if structurally valid and plausible for its spec: every spec player reported and nobody else; finite numbers; `killed ≤ maxTotal` and `total ≤ maxTotal` (`4·spawns + 100`, the content-spawn allowance — `killed ≤ total` no longer holds, see the capsule above) and the field-level `resolved ≤ total`; every leaked `enemyKey` is in the spec's spawns (multiset bound) or a key the spawned enemies' data mentions (content summons/splits, bounded by the total) — boss fields excepted (their leaks cost team LP through `b.progress`); `counted: false` only for enemies that never count (data `notCountInTotal`, schedule `countInTotal: false`, boss/part entries, content spawns); 联防: leaks + `unspawned` per (enemy, leaker) ≤ what that leaker sent in (nobody's survivors are billed to a teammate); per-bond `layerGains ≤ min(60 + 4·round, 999 − the bond's starting layers)` (§20.12) — the flat part raised by what the player's layer 特质 can add to that bond (their per-battle caps; an uncapped one leaves only the 999 room, §21.26) —, none when the spec disables gains, bonds must exist and be named by the player's bond snapshot, band, effects, units or items; `coins ≤ Σ bounty coins of the spawns`; `perfect` consistent with the counted leaks; unit states only for the player's own board uids with hpPct ∈ [0, 1]. The accepted result is **rebuilt** from whitelisted fields (leak mods/tags/sources from the spec — a content-spawned enemy (split, summon) keeps the mods of the schedule entry they equal, i.e. its parent's round multipliers and bounty id, so its 联防 re-entry and bounty match the server run; unit names from server data; the leak's own `counted` is kept as reported; `uniteRuntime` is stored only on a 联防 spec, and only after the leak spends that leaker's offspring budget (`takeDerived`) — a flagged leak without offspring budget is refused and the server re-simulates, and a forged flag on any other field is dropped). Otherwise (or on any exception) the server re-simulates (normal/联防); a boss field is **handed over** instead (below). `SP_VERIFY=all|sample|off` (default `off`): `all` re-simulates every accepted normal/联防 result before accepting it (the server result wins on a digest mismatch); `sample` checks ~1 battle in 8 in a later callback and logs mismatches. `Match.verifyStats = { checked, mismatches, rejected, takeovers }`. Desync between display-only clients and the authority is tolerated: the authoritative outcome is what counts and is broadcast at settlement.

Declarative operator traits (0.3.1, §34.26) contribute their referenced bonds and per-holder/action/bond caps to that same result allowance. The holder uses the fighting body and normal/elite form, including DIY; uncapped nodes retain the room ceiling. No trait records means no additional allowance.

[ASSUMED] This offspring-budget check proves plausibility, not origin: a key that is both a scheduled body and another enemy's child (27 such keys in the current tables) can still be flagged within the offspring cap; only `SP_VERIFY=all` closes that residual (§34.19). The budget comes from the official `levels/enemydata/enemy_database.json` talent blackboards (`DeadSpawn.enemy_key` / `DeadSpawn.cnt`: 磨砻 2, 烹泉 4); the runtime billing exemption follows the player report in PR #675, not an explicit table rule.

**Boss rounds.** The shared pool (`SharedBossPool`, size = `bloodPoint[difficulty]` × the players alive when the fight starts, solo × 1 — the owner's decision of 2026-10-06 adopting PR #209, which replaces the fixed pool of 「保持固定血量」, §25.13.4) lives on the server and is fed by the authorities' `b.progress` damage deltas (attributed per player through `by`; BOSS_HIT tickers from each player's damage to that round's pool, §21.10) and by server-run fields; a server clock (250 ms) applies the overtime drain (−`bossOvertimeDrainPerSec` team LP per whole **real** second past `bossOvertimeAfter` real s, measured on the field clock — `gamedata.js bossOvertimeDue`, §4), the silence watchdog and the end checks: pool 0 → `b.end cleared` (victory), team LP 0 → `b.end forced` (defeat) — the first one the server registers decides the verdict (`Match._finalEnding`) and after a forced end no report (an in-flight `b.progress`, the final `b.result`) credits the pool (§20.5); results are awaited ≤ 6 s (× timerScale) after a forced end. `b.pool` is the live channel for the pool and the team LP: a boss `b.progress` (4 Hz per field) and the team-LP losses never re-mark the whole public state — `m.public` (`bossHp`, `teamLp`, `fields[].progress`) and the players' merged-LP shares (`_syncTeamLp`) refresh at ~1 Hz (`Match._bossPublic`, `BOSS_PUBLIC_MS`), and at once when the round ends. A boss field's `b.result` ends it only when the shared pool is empty or after that `b.end` — except a `'cleared'` result whose cumulative report covers what the pool still holds (within its 1 HP floor) while the plausibility budget (one field credits ≤ the pool per `BOSS_MIN_CLEAR_GS` 5 game s) has not caught up: it is **held** (`f.heldResult`; 999-layer boards kill a leader in 2–4 game s, §20.14) — the boss clock keeps crediting the report at the budget's rate, the silence watchdog and handovers skip the field, a re-sent copy is ignored, and the pool's end (`_endFinal`) completes the field with it; a forged report gains nothing a `b.progress` could not already get. Any other result — `'forced'` / `'timeout'` at t = 0, `'cleared'` while the pool still holds more than the report covers — and any result failing validation would stop the pair's fight (and, with every field done, end the Final Assault as a defeat), so the field is **handed over** (`Match._bossHandover`) to the partner's display replica (promoted with `b.start authoritative: true`) or, without one, to the server (fast-forwarded to the field clock); the sender gets `b.end takeover` and is never that field's authority again (`f.demoted`). There is no synthetic zero result for a running boss field: a stats-only stand-in (`fields.js syntheticResult`, carrying the damage already credited, never charging LP) only fills a result that cannot be had otherwise — the Final Assault already ending (no result, or an invalid one, within the grace) or a server-run battle whose `result()` threw.

**Solo pause (official `PauseUp` / `ResumeUp`; `Match.setPause`).** C→S `g.pause { on }`: solo matches only (co-op → `WRONG_PHASE 'co-op battles never pause'`), and `on: true` only while a battle runs (COMBAT / FINAL_ASSAULT / HIDDEN_CORE with a live field, not once the Final Assault is ending — else `WRONG_PHASE 'no battle running'`); `on: false` is always accepted. While `m.public.paused` is true everything of the battle is frozen: the field clock (`b.start elapsed`, the boss plausibility budgets and the overtime drain), the authority deadline and the server-run release timers, the boss clock, the HUD `deadline` / `overtimeAt` (shifted by the paused time on resume) and the server-run pacers (FieldRunner / HeadlessPacer skip their intervals); the browser's runner stops its local clock. In solo battles the top bar shows a 暂停 / 继续作战 button (`ui/hud.js PauseButton`, `ui/matchStatus.js pauseAvailable`; `Space` toggles it), a paused overlay offers 继续作战 / 放弃模拟, and the HUD clocks freeze at the pause moment. A disconnect or leave resumes (the server takes the field over — nobody is left to resume it); the battle phase ending drops the pause.

**Spectating (research 09 §3.1 / §6.3).** Live viewing of an existing teammate normal field is allowed while the own battle continues independently (QoL). After your own battle ends you see "⌛ 作战结束，等待队友完成作战" with each teammate's live progress (`m.public.fields[].progress`); tapping a teammate's avatar expands **前往查看** → `g.watch` → `b.start` (display replica fast-forwarded to the field clock); the own row shows **返回战场**. Prep: the same flow shows the teammate's board (`m.field` with `prep: true`) and sends it again when that board changes (GitHub #87). In a boss round's prep that board is built on the boss field — the player's half (rows − 7, the right half mirrored with RIGHT ↔ LEFT, `server/match/finalAssault.js bossFieldPlacement`), `kind: 'boss'`, `side`, the leader in `nextEnemies` at its spawn tile — and framed by the boss-field prep camera of that side, so a watcher sees the leader as the players do (0.2.0, community report item 55). The scout is framed by the prep camera in its shop-folded form and renders the teammate’s hand (整备区) and 临时整备区 as units on their rows — the own prep bench’s exact look (user playtest #2 item 1, the GitHub #44 suggestion; the spectator seat's scout view is the same, §23.19's never-a-private-view staying the no-`m.private` rule). While scouting, the 本局信息 drawer shows the watched player's 策略 in place of one's own (`game.js scoutPid` → `enemyDrawer.js InfoTab bandId / bandOwner`, labelled "X 的策略"; user playtest #2 item 2), and the right effects column follows the watched field too: the scout meta carries the player's effects view, a display-replica battle derives it from the spec's `playerEffects` (`battle/observe.js spectateEffects`) — undefined (empty column, never one's own) for 联防 / boss pair fields and server-run watched fields. 联防: every human receives the unite spec (helpers + observers). Final Assault / Hidden Core: either existing pair field can be viewed; switching never changes simulation authority. In 联防/FA fields the ‹ › pill switches the camera LEFT half / 全景 / RIGHT half ("你自己" / "👁 name" / "全景" / "无人在家"); there is **no** view switcher during normal combat. Eliminated players and spectator seats follow a player through every phase reset (0.2.0, community report item 56; the official DeadAutoObDn { obIndex, state, preparation }; the idea of PR #189): the player they last watched with a manual `g.watch` (`Match.watchPref`; a shared field records the `playerId` tapped, else nobody), else the first player still in (seat order, AI seats included) — the round start pushes that player's prep board (`Match._followScout`, adopted by the screen like a 前往查看 tap: `battle/observe.js followedScout`; kept through 机变 and 休整期), each battle starts on that player's field, a resync / a spectator joining in prep gets the board again; they may watch any field.

**Client runner.** `public/js/battle/runner.js` owns the local simulation clocks via C4 hosts (DESIGN §32.11): vanilla uses InPageSimHost, every gameplay content set uses WorkerSimHost with data and official bounds sent by postMessage. A Worker RPC silent for 2 s [ASSUMED, configurable] is terminated and requests server takeover; successful b.result retains its simulated cs. The worker owns its Battle and the page caches wire state. Pacing stays: fixed-step clock at the battle speed (60 ticks per real second at 2×, at most `max(8, 4·speed)` ticks per frame, bounded fast-forward of ≤ 240 ticks per frame when far behind; a new battle is caught up silently before it is shown), feeds the existing renderer through the same `snapshot()`/`drainEvents()` wire formats every frame (`view.setLocalFeed` shrinks the interpolation buffer to ~2 frames), publishes the field meta (m.field shape + `local`, `battleId`, `players`, `sides`, `speed`) into `store.match.field` and its state into `store.match.battle` (with `leaks: { [fieldId]: counted leaks so far }` of every normal field it simulates and, while the 联防 field is on screen, `uniteLeft` per leaker (§20.6), authoritative or display replica — the settle rule's count, `/sim/spec.js battleProgress`; published in the frame a count changes: the live LP of §17.5), sends `b.progress`/`b.result` when authoritative (results retried once on timeout; a result lost with the socket — the request failed `DISCONNECTED` / `OFFLINE` or timed out twice — is kept and sent again when the session is back online and whenever a `b.start` still names that finished battle `authoritative: true`; the server answers a duplicate `ok` and changes nothing; a server refusal is final), follows `m.public.paused` (solo pause: every local clock stands still, resume shifts it by the paused time), handles `b.pool`/`b.end`, fast-forwards on reconnect/observe, and survives tab backgrounding (a 250 ms interval pump keeps authoritative battles on their clock while hidden; the server deadline + takeover cover extreme cases). A `b.start` is registered as pending the moment it arrives — while the sim module still loads and while the new battle is built and caught up — so what comes for that battle meanwhile is applied to it in order once it exists (0.2.1, PR #266 by @siruimei07; before, such messages were dropped): `b.end takeover` stops its reports; a forced / timeout `b.end` (the first end counts) ends it as soon as the Battle is built, without catching up, and an authority reports it; a second `b.start` of the same battle updates its flags (one Battle per `battleId`); `b.pool` and the solo pause reach it. A `b.start` of another field supersedes it: an authority, or a battle the server already ended, is still built and kept (a superseded authority catches up in the background), a display replica is dropped; the next prep's clear drops it (nothing of it is built, stepped or reported afterwards). Catch-up frames keep the state events and every enemy form fx (`keepsState`); while hidden, the battle on screen holds them for the first frame back (`hold`; past `HELD_MAX` the superseded status / skill toggles are dropped, `compactHeld`, and only a backlog still past it re-enters the view from the field meta), and a battle that ended while hidden delivers them when the tab is shown; a catch-up frame or a hidden step drains its events every `EV_SLICE` (15) ticks, each batch stamped with its own game time (`gt`), so a late form fx reaches the render engine as late as it is; the game screen's pre-entry buffer (`keepEarly`, also while a re-sent field meta re-enters the field on screen) and the render engine's event queue (`render/interp.js isCosmeticEvent`) never drop a form fx either (§21.4). Sim content errors are logged as console warnings (the server logs its own). The sim loader fetches the ten data files (one retry each) and fails when any is missing — a battle on partial data would report a plausible wrong result — so the next `b.start` retries and the server's deadline covers the field meanwhile. `public/js/battle/observe.js` holds the observing rules and labels.

**Corrections from research 08/09 (normative):**
- Waves: official generator (research 08 §2): 3 of 6 types, each owns exactly 3 of the 15 round slots, SPECIAL the rest (shuffled per match); per round one type + one weighted special entry (half by round); each template SPAWN **action** becomes `clamp(roundHalfEven(n·P(t)/P(new)), 1, 5)` units over the same window; placeholder actions of the other movement class are skipped. Stage per match from the mode's list (标准 = 战场#01 only, §6.5). No custom balance multipliers (`data/tuning.json` keeps only titles); co-op boss pool = `bloodPoint[difficulty]` unscaled.
- Ground pathing: official SPFA-style 4-direction search from the goal with crates as cost-1000 tiles, then straight-line smoothing (research 08 §3.4). act1 m02 crates #001–#004 inactive in 下半. Remake refinement (user playtest #2, narrowed by §21.15): route lengths and routes stay the official ones unless 0.1.0's road-over-floor preference route crosses strictly fewer non-blockable (floor / gate / 深水区) tiles and no more 深水区 (GitHub #375) — a corner touch is not a crossing; ties keep the official route. E.g. 战场#01's lower-gate enemies take the col-8 road, while 战场#04's keep the official diagonal from row 9 into row 10 (server/sim/grid.js header; test/sim/pathing-official.test.js, pathing-blockable.test.js).
- Observing: tap a teammate → 前往查看 during the own battle, after it, or in prep (local replica, fast-forwarded). Boss groups can view each other; ‹ › switches halves inside shared fields. Eliminated players retain their existing permissions.
- Prep interactions: tap a unit → underframe with 出售 +1 (and 撤退 on board); items/Arts → 销毁; shop and upgrade are two-tap (select → confirm; the remake's 机变 cards too, §18.2); strategy draft forbids a strategy already taken by a teammate (队友已选).
- Emotes: 6 themes × 6 battle emotes (research 09 §4.2), image-only bubbles beside the sender avatar, 1 s cooldown, 3 s bubble; `g.emote {id}` with the official emoji id.

---

### Opening reroll messages and local seat recovery

C→S adds `room.rerollSetup {setupRevision}` / `room.cancelReroll {voteId}`, accepted from any seated player (a
spectator gets `ERR.SPECTATOR`), and participant `g.rerollVote {voteId, agree}`. One start per seat per 30 s is refused
with `ERR.RATE`; a completed reroll clears that cooldown, cancelling a vote does not. `room.rerollSetup` also draws
from the heavy bucket (`HEAVY_TYPES`), the only throttle once a single-human start completes at once (§35.47).
`m.public` carries `setupRevision` and nullable `rerollVote {id, proposerId, voters, agreed}`.
Ready must reference the current revision; omission means revision 0 for old clients. The server blocks Ready while
voting, refuses stale ids and cancels on disconnect/leave; DESIGN §28.21 / META.md describe the complete contract.

Explicit local recovery (§28.20) reuses saved hello tokens after a fresh live-tab claim check. Display names and room
codes are UI metadata only, never authentication. No new network message or nickname/IP matching is introduced.

Optional `coins: [[id, balance, cap]]` is an integer skill-currency readout (§29.6), separate from ammo. It includes zero, is stepped between snapshots and clears when omitted. Result-validation names for board operators are resolved from the server's DIY/stand-in selections, never a supplied display name.

Optional `energy: [[id, stored, cap]]` is the 秘术师 trait's stored-attack-energy readout (§29.6, GitHub #633), display only: the count (`trait.stored`) against the trait's own `storeMax` (3, 4 with 深靛's MSC-X module), including zero, stepped between snapshots and cleared when omitted. A kit whose store is its own (维伊's 转置能量, 黑键's elite energies) keeps no `trait.stored` and sends no row.

Optional `bondTimers: [[unitId, [{ id, count, remaining }]]]` (#746, §35.3) supplies the selected-unit convenience
readout for declared Siracusa/Sargon effects. `count` is active instances; `remaining` is next expiry in simulation
seconds, rounded up to 0.1. Only living, deployed, visible allies have rows, and omission clears previous values.
The same snapshot travels through server combat, in-page combat and Worker packets; no events, stats RPC or client
wall-clock countdown are required. `tools/golden.mjs` already excludes optional display fields from its canon.
[ASSUMED] Numeric HUD and rounding are presentation choices (maintainer decision 2026-10-18); effect semantics are
from official `activity_table` bond descriptions and `server/sim/content/bonds/core.js` (SIM.md).

Preparation state carries read-only `prepMapChars` for 外勤医疗. The owner's entries can be clicked for a detail card
and board-space range preview without adding a placement intent or a combat entity. Boss-mate and scouting metadata
include them in displayed field coordinates. Draft cards expose optional `soldOut` when equipment stock is unavailable; the client
disables picking and the server checks again before consumption.

`m.public.bossPairs: [[playerId, playerId?], …] | null` publishes the preparation pairing, first member left and
second right. It is drawn once per match and retained for Hidden Core; intact pairs survive departures, singles
pair up. Clients use it for preparation camera/placement/team frames; only older servers lacking the field use
the legacy seat-order fallback. Viewing or reconnecting never draws a new pair.

[ASSUMED] Touch's confirmed initial team grant persists for this match after its holder is eliminated or leaves.
The maintainer explicitly approved retaining this policy on 2026-10-12; its official-game lifetime remains unverified.
The preparation medic and future battle's medic/Touch use the same entitlement; the receiving player must still be
alive. A mere draft focus grants nothing; another match starts without it. Only `band_amedic` is retained in
`contentInfo.matchBands`; `teammates` and other team strategies still filter eliminated players. The official text
and initial/unlimited-round data do not explicitly settle the holder-elimination case (§30.14).


P3a trusted script consent (DESIGN §32.10): `room.consent { cs, accept }` records only the sender's seat for the current
content hash; a reconnect keeps it, a cs change clears it. `room.state.content.trusted` carries full lock hashes,
permissions/authors and a seat-number-to-boolean consent map. `room.start` refuses PLUGIN_CONSENT until every active
human accepts; bots and spectators do not gate starting. Client execution also needs that browser's own local consent.


### Plugin authoring follow-up (§32.9.1)

`room.setPlugins` continues to accept `{id, settings?}`. Resolved `room.state.content.plugins[]` includes `settings`
only when declared settings normalize to a nonempty object. All members see the normalized values; the host's panel
edits them only before a match. Selecting/toggling/reapplying another plugin preserves the current settings. Editing
an automatically enabled dependency makes it an explicit selection. Invalid raw values still fall back to defaults.
Content-set disk changes use the same host-only reapply toast as cosmetics, with separate content/visual keys per held composition. During a match, changed plugin names are merged and deferred until it ends. Pure content sets do not need `vs` to receive it. Reapply follows the existing cs/readiness/consent rules.
No message or field is added to a room with no plugins.
P3b integration (DESIGN §32.11): sandbox script sets require valid locked bytes but no per-seat consent [ASSUMED].
`content.execution` and each script's badge identify sandbox mode; only native trusted compositions carry
`content.trusted`. Execution mode is bound to cs through the hashed script descriptors. Mixed script/trusted sets
are entirely native and require consent [ASSUMED]; trusted classes cannot load in sandbox mode. The page verifies
same-origin native script responses before import; all gameplay battle simulations run in Workers.

Test-room admission requires `testAck:true` for both join and spectate; otherwise `TEST_CONFIRM` precedes any membership/state delivery. `g.test bond` accepts `{id,layers,count?}` (count is 0–99 extra members). All host attempts consume their per-command rate bucket, including malformed args. `[test-input ROOM]` init/call/timer JSON lines and `[test-audit ROOM]` results use the server logger. Test results have null titles and zero trophies/rewards and never enter browser records.

Attack pacing (PR #729): UnitInfo carries the actual attack interval in game seconds. A `rate` event after the ally
phase and before projectiles carries changes; its baseline is seeded by birth info. The renderer looks ahead through
the queued timestamp, including a rate later in that batch, without borrowing a later timestamp’s value. A b.ev batch may contain several simulation ticks; [ASSUMED] its latest interval per unit paces that timestamp, including batches without an attack (§35.101). Its 0.2–6 second display
window is [ASSUMED]; damage, attack timing and targeting are unchanged.

Server rehearsal offload (§35.86) is opt-in via SP_WORKERS; plugin and historical-version match hosts retain their own
data and execution. No socket or authoritative combat operation moves to this pool.

Public-state deltas (#772, §35.89): hello.delta opts a socket into m.state for m.public only. Unnegotiated clients
keep full messages; private views retain their current encoding. Commit a baseline only after a successful reliable
send; malformed pre-encoded JSON falls back to ordinary m.public and advances no baseline. state.resync is rate
limited and sends a full baseline. Clear both endpoints on room change, retain same-room repeated-hello baselines,
and keep full replay records. Version negotiation/votes and hello identity ownership remain unchanged.

### Spectator AI handover (PR #691, §35.100, [ASSUMED])

The host may opt in before the match with `room.setAiTakeover {on}` (default off, co-op only); changing it clears human ready flags. Off, both option/vote keys are omitted from room.state, the client hides the panel, and requests/votes/transfers are refused.
In an enabled original-content co-op room during PREP, a spectator may send `room.aiRequest {botId}`. A non-default official version uses the same vote; its match host answers the eligibility read and the seat mutation.
`room.aiVote {voteId, approve}` records one replaceable vote per online, non-autoplay human teammate.
Strict majority accepts/rejects; an online host decides if there are no eligible human teammates.
Requests expire after 30 seconds and cannot transfer a seat during combat or after match disposal.
`room.state.aiTakeoverVotes` exposes the applicant, AI seat, eligible IDs, yes/no votes and expiry.
Successful transfer retains the AI player ID, funds and inventory, rebinds the applicant's existing session token,
and sends `welcome.takeoverFrom` followed by ordinary room/match resynchronization. Test-room admission still
requires the existing acknowledgement before spectating. Isolated gameplay-plugin matches are unsupported.
These remake-only cooperation rules were accepted by the maintainer on 2026-10-24 with the default-off host toggle; ordinary battle goldens are unaffected.

The [0.3.2 AI handover revision](../history/0.3.2/ai-handover.md) binds requests to a match, round and
unchanged electorate; disconnect/leave, autoplay eligibility, target elimination, phase changes and expiry cancel
and clear timers. No shrinking-electorate auto-approval. `aiTakeoverRound` is optional in public/private and result
player rows; local history retains it. [ASSUMED] inherited seat totals do not grant personal awards or aggregates.

The internal welcome preserves the socket’s negotiated delta version and clears its public baseline for a full resync. The inherited seat’s pending pool/delegated rehearsal is cancelled; other seats continue.

### Resource-number display events (#657)

Live display hosts opt into Battle `resourceNumbers`; optional `b.ev` tuples are
`['resource', unitId, 'cost'|'sp', actualSignedDelta, reason]`. They carry post-settlement receipts, never mutable
SP requests or bar differences sampled by the renderer. These cosmetic events may be dropped when stale; they
change no gameplay state and are absent from headless/golden observation. See [§37.3](../history/0.4.0.md).


`PlayerBattleInput.tempLayers`（可选，联防）：每位协防者本人战斗结束时的临时盟约余额（bondId → 层数）。
服务端从已接受结果复制，BattleSpec JSON／摘要与重演保留此字段；模拟在内容安装前恢复，联防禁止增减且不把继承量再当新收益。
普通／Boss 结果的 `tempLayerGains` 保留到下一次进入休整期，自己与队友的盟约视图条目在转换前携带 `tempLayers` 显示值。

### Dynamic display tags in scouting and battle metadata

Preparation UnitInfo carries optional `garrisonTags: {garrisonId: number[]}` and item `showTag: number[]` using the owner’s existing showTags API. Battle input captures trait values at preparation end, clones them into UnitInfo, and keeps them out of logical snapshot tuples and RNG. Scouting details read these snapshots; shop and reward card descriptions retain their existing initial-value policy. No new upgrade formula or payout behavior.
