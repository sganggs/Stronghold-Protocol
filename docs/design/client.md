# DESIGN §9, §10, §13, §15 — Rendering, UI, local-client art, the 3D board

Part of [DESIGN.md](../DESIGN.md) (the index; section numbers are global).

## 9. Client rendering contract (public/js/render)

Resting operators in the hand use 90% body scale about their feet and a downward visual offset corresponding to
0.15 tile toward the front of their existing pad (UI tuning, 2026-11-17). Shadows follow; head markers and equipped-item
icons follow the adjusted head height at their original sizes. Own and scouted prep views share this presentation.
Dragging / deployment restores normal presentation. Tile geometry, logical coordinates, tile picking, loose equipment,
temporary reserves, summons and battle operators keep their existing behaviour.

Loose equipment in the hand, the temporary row and 规程's equipment row is its shop icon without the plate's frame and
black backing (GitHub #993, §37.335): the icon's longer side is `BENCH_ITEM.size` 0.62 tile, the official world size of
the 坚守盾牌 model (228 skeleton units × 0.01 × 0.27), inside the box the plate took, so the drawn rect, the drag point
and tile picking are unchanged. A soft glow in the tier / 精锐 colour replaces the frame's colour; the framed '?' plate
shows until the icon loads, and equipped-item pips keep their frame. [ASSUMED] One size for every item, the existing
0.12-tile float, and the glow (the official model carries no tier mark).

Normal healing ranges use cyan-blue battlefield highlights; damaging ranges keep orange. Placement previews and
inspected operators / healing summons resolve the same loadout record (dmgType heal or attackKind heal).
The solid fill, Pixi stripes and SVG stripes share that choice, preserving highlight groups and orientation.

选中干员与部署朝向共用 `RangeStripes`：3D 斜纹位于棋盘与干员画布之间，覆盖 Boss 受击区时仍然可见。
范围沿 BOARD 坐标投影，裁剪整备／暂存行及渲染器返回的空投影；关闭详情、重选或开始拖动时清理。
详情打开期间切换 2D／3D，斜纹随画布重新挂载；2D／DOM 使用原有纹理。

This does not recolour the card mini-map or infer a healing range from profession, incidental healing, regen, or skill
text. Special skills that change the displayed ability need separate verified display metadata. Colour families follow
[PRTS combat mechanics](https://prts.wiki/w/%E4%BD%9C%E6%88%98%E6%9C%BA%E5%88%B6#%E6%94%BB%E5%87%BB%E8%8C%83%E5%9B%B4);
the exact RGB values are this UI's palette, not extracted official constants.

**Match transition cues.** A round start has one `RoundPopup` (round, income and spectator state). Entering rest,
ordinary combat or an Improv draft adds no central phase banner; the top bar still identifies the phase. A shared
multiplayer draft reaching the viewer's unpicked turn plays one `轮到你选` cue and its sound. Solo simulation,
spectators and personal 教鞭 choices do not play that cue (official solo recording in PR #946, history §37.230,
revising the solo rule retained in §37.225). `screens/game.js` owns the cue, using the installed theme's
existing banner or the default disc, never both; the choice overlay keeps its persistent turn status and countdown.
A queued or visible cue expires when that turn ends, its card is picked or the phase changes, and loading theme art
does not replay a consumed turn. The round plate may finish before the cue; it never causes a second round plate.
Source: player report and confirmed acceptance criteria, 2026-11-14; [official solo recording](https://github.com/sganggs/Stronghold-Protocol/pull/946#issuecomment-6881541711),
2026-11-15 (round 3, about 36.5 s); no gameplay or simulation changes.

Match-information bond entries (#915, history §37.98) open the existing `BondPopup` directly: the in-game chips,
briefing discs and strategy information discs share its effects, member list and ban marks. `MatchBondDialog` shares
Modal's focus stack; Escape or its backdrop closes the card alone and restores its trigger. A strategy-turn change
or leaving preparation also removes it. In-game ownership, live layers, morph rules and member skins use the existing
view data; opening a member closes the information overlays before showing its operator card. Before combat the
member grid is informational. Mode activation bans and drawn incomplete lineups keep their existing distinct meanings.
On 规程, when the owner's bond entry carries `effectId`, the popup and the strip tier read that effect
(`effectDescParams`, `displayThresholds`, `params`, and `phaseType` / `phaseCounts` for the stage numeral, §37.341)
instead of the bond's own effect. The effects column shows the
current command line, each replacement the battle uses, and a retained opening passive when that buff is still the
opening band's. A zero-count mapped row is popup data only; the strip does not draw it. A mode-off bond stays the
grey disc and does not take the replacement text.

**Operator skins (§34.23, [SKINS.md](../SKINS.md)).** [ASSUMED] Retain received skin IDs separately from displayed
skins so the other-player switch restores loaded units when re-enabled, including boss prep partners. Any-phase
`room.skins` refreshes owner/private and existing scout views; public seat choices update current battle rendering
without restarting playback or changing the sim / BattleSpec. Resolve every surface's skin from the effective
operator body (official `activity_table` `charShopChessDatas.backupCharId` for stand-ins, the pick for DIY slots).
Outfits following that body and live refresh timing are cosmetic UI assumptions; gameplay and golden results stay unchanged.

**Studio test console (0.3.1).**

The maintainer's standalone battle sandbox is `/studio/console.html` (history §34.8; format and limits in
[PLUGINS.md](../PLUGINS.md#test-console)). Its options/build API uses the existing local-network studio gate and key.
The server validates and builds a vanilla BattleSpec using match wave/placement helpers; the browser's real sim and
field view run it without rooms or result submissions. Editing resets to tick zero, runs start paused, stepping is
one or thirty fixed ticks, speed is 0.25×–8×, and a hidden tab pauses. JSON saves the setup and seed; the last valid
setup persists in this browser. Official/prep effects outside that single battle are named as unsupported.
A full match is a separate host test room (history §34.8): the sandbox does not open one and does not send `g.test`.
The lobby only offers creation when `welcome.testMode` is true. Joining/watching requires a test acknowledgement;
recent room chips, room/briefing headers, HUD/watch views and settlement keep the test mark. The host dock sends
validated commands and renders the public audit tail. Test results and quits never enter local history, awards,
statistics or badges; the live marker latches until the match is cleared.

`createFieldView(host, { …, playbackTime: () => gameSeconds })` optionally drives visual animation time from the
caller's simulation clock, allowing exact pauses/steps in the console. Ordinary views omit it and retain their
wall-clock/interpolation timing. Official effects still follow the snapshot clock; the console observes only its
own renderer's loaded instances/procedural calls. These diagnostic counts depend on assets and rendering, never
participate in simulation results, and are distinct from damage/heal totals. Match test commands are not part of this page.

Bond-layer audio (#482): live own preparation gains arrive as `m.layer`; the displayed battle's `layer` tuples
play the same `bondUp` cue. A gain of several layers plays once, including gains to inactive bonds. The official
`ON_ACT1AUTOCHESS_ADD_BOND` bank allows one sound and replaces the oldest; there is no added cooldown. Existing
bond activation cues use this same channel. State snapshots, settlement backfill and buffered field-entry events
do not generate layer cues. Field entry, leaving the game and muting cancel playing or still-decoding layer audio.

Pending generic battle sounds (leak alarms, heals, deploys and deaths without bank-pool metadata) also belong to
their field: replacement, return to preparation and game-screen cleanup invalidate them before playback or a failed
plugin's fallback can start. UI clicks keep their pending feedback across a field change. Sounds already playing
retain their existing lifetime; this does not change official bank limits, pitch, delay or the remake's cooldowns.

`import { createFieldView } from './render/app.js'`

```js
const view = await createFieldView(canvasHost /* HTMLElement */, { data, assets, audio })
view.setStage(stage)                         // draw tiles (procedural), devices
view.setCamera(kind /* 'prep'|'normal'|'unite'|'boss' */, { rect, side, shop, ms })  // animates camera; shop: false = the
                                             //   folded shop's prep camera (official shop-collapsed framing, §21.27);
                                             //   ms overrides the flight duration — the shop fold / unfold zoom takes
                                             //   the short FOLD_CAMERA_MS (render/app/tune.js, GitHub #602).
                                             //   设置「部署时收起商店」 (prepDeployFold, default true) is that zoom;
                                             //   'partial' keeps a 70% shop and halfway official offsets [ASSUMED] (§37.4).
                                             //   off, a pickup changes neither the shop fold nor the camera (§34.3).
                                             //   Opening 敌方情报 during a held drag leaves that one-shot restore owed
                                             //   until the pen closes [ASSUMED] (§34.3).
                                             //   'pen' pans to the enemy preview pen in 0.25 s (see below)
view.setPrep(privateState, { editable })     // render hand/temp/board pieces as chibis (spine or fallback); editable enables drag;
                                             //   a merge's new elite on the board plays fx.promote instead of fx.deploy (render/promote.js, §20.11),
                                             //   also after a battle (a merge between two preps: the last prep state is kept, §20.14);
                                             //   an operator new on the bench, a merge's elite and a piece put on another board tile land (§31.8)
view.replayDeploys(uids)                     // the round start: the own board's pieces land one after another, 50 ms apart (§31.8)
view.enterBattle(fieldMeta)                  // switch to battle rendering for m.field
view.pushSnapshot(snap) ; view.pushEvents(ev)   // interpolated rendering (100 ms buffer)
view.highlightTiles(tiles, style)            // legal/illegal placement, range preview
view.on('pieceDragStart'|'pieceDrop'|'pieceDragEnd'|'pieceClick'|'pieceHover'|'tileHover', fn)
   // pieceDrop: { uid, target: {area:'board',row,col}|{area:'hand',idx}|{area:'outside', clientX, clientY} }
   // area 'outside' lets the DOM UI decide: released off the grid or over DOM covering the canvas (the shop bar), mouse
   //   and touch alike — there is no drag-to-sell, the piece goes back
   // the drop target, its highlight and tileHover while dragging = the tile under the POINTER; an item dropped on a
   //   tile equips the unit standing on it (§18.1); a dragged unit is drawn standing on that tile while it is a legal
   //   target — a board tile or a bench slot (render/drag.js dragStandTile), the official deploy drag — and held under
   //   the pointer elsewhere (DRAG_HOLD_TILES), an item plate on the pointer (§27.62)
view.pieceScreenRect(uid)                    // the drawn body's rect { left, top, right, bottom, width, height, x, y } (tooltips / overlays)
view.tileScreen(row, col)                    // { x, y, s, poly } client px of a tile top (direction wheel geometry)
view.holdPiece(uid, {row,col}|null)          // keep a dropped piece on a tile while its direction is chosen
view.setPieceDir(uid, dir)                   // show a prep piece facing UP|RIGHT|DOWN|LEFT (wheel preview / stored dir)
view.resize() ; view.destroy()
```

`SnapshotBuffer` uses only the `teleport` fx with `kind: 'parasite'` and a unit id as an attachment position cut,
including moves shorter than the usual 2.5-tile snap threshold (假想敌：淤困). The cut survives cosmetic event
consumption and prevents the new position from being extrapolated as walking until the next snapshot confirms
movement. Other teleport effects retain the normal distance-threshold interpolation rule.

`createFieldView(host, { …, signal })` takes an `AbortSignal` (0.2.2, GitHub PR #302 by @siruimei07): an abort during the build — the Pixi load, the manifest, the fonts, the board art and the 3D board waits — destroys what the attempt made (the canvas, the ticker, the listeners, the observers) and rejects, a failure while it is built releases the same partial resources, and `view.destroy()` is idempotent. `ui/fieldHost.js mountFieldView(host, { signal })` aborts that signal when the engine fails, times out (12 s) or the owner unmounts, disposes a view a factory returns after that, and never clears the other children of `host` — the simplified view and a newer mount share it.

Asset URLs (0.2.6, host bandwidth layer 1): the client takes every art, model and audio URL from `data/assets.json` and `data/local-assets.json` and builds none itself, so the content-hash segment the server puts in front (`/assets/~<hash>/…`, docs/ASSETS.md "The committed manifest and the served manifests") needs nothing on this side: `validSpine` still sees `.skel`, pixi-spine finds the atlas and its pages under the same segment (a model shares one hash), audio is fetched as `/media/~<hash>/…`. The two URLs the client derives from another file's — the 3D board's `tiles.json` beside the atlas and the token death sound beside `charDie` — are served `no-cache` (the board) or drop the segment (`shared/assetPaths.js unhashedUrl`, the sound).

Enemy preview pen (`render/pen.js`, `render/app/view.js`; research 09 §2): in prep the next round's enemies (`m.private.nextEnemies`; a scouted teammate's from their `m.field`) idle in the pen, rows 14–18 × cols 7–13, no bars, facing left. The pen shows with the prep camera — the own board, its shop-folded framing (the deploy fold included), a scouted teammate's board (their pen), back from the pen view (返回战场) — and with the pen camera (🔍▶▶, `setCamera('pen')`): the 3D board builds the pen block (`boardArea` → `AREAS.normal`: rows 13–18 × cols 6–14, the pen's two red gates (15, 7) / (18, 7) also present), the 2D board draws its rows (`bandFor` / `fieldRows` 6–18: the same pen in both, only the lit rect moves) and its figures show (`showsPen` / `penShown`; `view.stats().penHidden`). At the official prep framing its front rows stand at the top right of the view, beyond the board behind the upper gate, as in the official 休整期 (research 09 §2.1; the maintainer's recording, decision of 2026-10-15), so 🔍▶▶ pans to what is already in view. The battle, 联防, boss and hidden cameras never show it, nor does the Final Assault / Hidden Core prep (its frame ends far below the pen; the round's leader stands on the boss field instead, `leaderShown`). A camera flight keeps both ends' areas and rows and shows the pen when either end does (`restView` / `flightView`), except a flight from the prep camera into a battle camera: the pen goes with the battle start (`enterBattle` also empties its figures) and comes back as the next prep's flight begins. Superseded: user playtest #2 item 6 (2026-09-29) kept the pen to the pen camera ("the battlefield with the waiting enemies above it looked wrong — after 返回战场 and in every battle"); the maintainer's decision of 2026-10-15 reversed that for the prep camera, battles stay as they were (DESIGN §32.14.30). The DOM fallback (simplified view) still shows its pen only behind 🔍▶▶. Gate collection is independent of the pen block and figures: the 3D board keeps S/E gates from the whole grid across ordinary battle cameras (PR #595, §35.69 / §35.110); only `AREAS.boss` limits gates to its own arena. The 2D fallback keeps collecting its wire boxes from drawn rows.

Visuals: oblique perspective board (tilted ~30°, trapezoid tiles), raised highland blocks with side faces, road/floor/forbidden styles per research 07 §7, pulsing red gates, blue objective (3D board: `materials.js gateMaterial` after the client's `Torappu/Particles/Additive` / `AlphaBlend` — 2 · _TintColor · texture on the texture's stored values, alpha clamped; the start box tinted red (1, 0, 0) with alpha 0.134 → 0.229, the objective's additive part blue (0, 0.0897, 1) with 0.16 → 0.097, its alpha-blended part (1, 1, 1, 1), from the client's 2 s clip, `scene.js GATE_TINT` — the clip's keys are cubic segments with flat ends, a smoothstep between the two values (`gatePulse`); before, an untinted texture × a gain tuned by eye left the red box's dashes and glyph white, GitHub PR #571 comments; **[ASSUMED]** which of the clip's two renderers is which box, and white vertex colours), dashed hand pads. Units: Spine (Front/Back rule, feet anchored — flying units hover `FLY_HOVER` 1.3 tiles up, the client's 0.35 in character space, research 12, §25.13.5 — an enemy flyer from the road whatever tile it crosses (GitHub #277) —, shadow sprite on the ground), elite gold outline glow, tier chip, HP bar (green ally / red enemy), SP bar (skill ready glow; while an ammo skill runs it is the magazine instead — a yellow cell per round, emptying from the right, `b.snap ammo`, and the skill draws no standing aura, UnitInfo `ammoSkill`; with 设置「弹药数量」 on, its count `left/magazine` under it, §31.9), 斩业星熊's 我执 pool as a red bar over her drained HP bar (`b.snap neg`), 伺夜's 狼群 count as a row of diamonds under the bars, the lit ones the 狼影 left (`b.snap wolves`; 0.2.2, GitHub PR #303 / #378 / #383), 魔王's 「微尘」 as that many sprites of her own `C_Eff_Moire_B` region circling her at 1.15 tiles and 30°/s (the hidden 5★'s own orbit; S2's `outside_radius` widens it to 2 tiles, `b.snap motes`: 3, six while S2 runs, one less for six seconds after a mote touches an operator — a decoration only: the 4★'s collision is a whole-circle check, and the hidden 5★'s ring is not drawn yet), status icons, the element gauge row under the bars — icon + white bar of the remaining 元素值, element-coloured refill during a 爆发冷却 (§18.3, §20.8); enemies drawn × their official prefab factor (enemies.json `modelScale`, §20.4); an enemy's mode — the `form` of a sim fx (`shared/protocol.js fxForm`), or UnitInfo `form` for a view built later through `render/app/info.js renderInfo` — switches clip sets (`render/units.js FORMS`: 掠海漂移体 crawl, 暴鸰 bombed, 转译基底's forms, the 逐火 embers, the leaders' 重生, 守墓石像, the 孤岛风云 prisoners' warning and 解放; closing clips timed from the fx `dur`), a one-off cast (`PROJ[kind].once`) plays once, and a local-only model's web alias is tinted (`ALIAS_TINT`: 灼热 / 炽焰源石虫, §21.14); damage numbers (phys orange-white, arts purple, true white, heal green); projectiles drawn per kind, hit sparks and melee slashes, skill activation bursts and auras (§17.3); death fade for enemies, summons and devices — a knocked-out operator stays on its tile in its held Die pose under a redeploy ring (§18.3); leak flash at the objective. Fallback when Spine missing/failed: avatar in a rarity-coloured diamond with bob/lunge tweens — a failed or timed-out model is loaded again (bounded), and a view re-resolves its model and avatar when the asset manifest arrives late or the tab is shown again (§21.27). 60 fps target with ≤ 120 units (a crowd draws its Spine units through the cached atlas, `render/impostor.js`, each refreshed every k-th frame: the refresh turns follow this frame's update order — `ctx.impostorSlot()`, a counter reset at the start of every frame — so a frame refreshes ⌊n/k⌋ or ⌈n/k⌉ of n units instead of whatever random per-unit phases gave, and a unit not refreshed for 2k frames is refreshed regardless; GitHub PR #334 by @Cloudnyco, issue #327 step 1 — its step 2, a time budget by priority, is not done; a model whose pose cannot change — `SpineActor.poseHeld()`: a knocked-out operator in the held end of its Die clip, a frozen model — is neither re-posed nor redrawn, only its clock runs, until a new clip, a revive, a wind-up, a form's closing clip, a clipping switch or a zoom past the impostor's rescale threshold; an impostor's slot is sized from every clip the unit can play — measured once per skeleton, a few frames after the model loads (`render/spine.js clipBounds`, sampled within a 2.5 ms frame budget; until then the unit is drawn directly); no model shows its setup pose (one frozen before its first update — built while stunned without a stun clip — shows its clip's first frame) —, a clip too large for that box (`render/units.js impostorBox`: mostly a deploy drop from above) is drawn directly while it plays, and the atlas draws every slot clipped to its own rectangle (a scissor rect; every batch flush gets its own vertex buffer, which Apple GPUs need), so no pose is cut and nothing is left in another unit's slot (GitHub #542, §31.6); the redeploy rings draw one shared rasterised label per number, `render/textures.js downLabel`, the same pixels as a Text of their own). Picking (which unit a press / hover / dropped item is on) and the drag target follow one rule, `render/pick.js` — the tile under the pointer (§18.1); the Spine store never hands out a skeleton whose unload is in flight (§17.1).

A clip that paints every slot with one colour key of white at alpha 0, on a skeleton whose setup pose is opaque and that still has another clip, is drawn at the setup alpha (`render/spine.js restoreFlatHiddenAlpha`, before the mesh is built). 卡尔顿 (`token_10073_morphs_ghost`) is the extracted case: Idle, Attack, Start and Die are that key on all 31 slots, Default (duration 0) is already opaque, and the bone curves still move. The client's `Torappu/Spine/Skeleton-AlphaSplit (Z-Distorted)` writes output alpha as texture alpha times vertex alpha, and the Front renderer has `pmaVertexColors` on, so those keys upload a zero vertex colour and the body draws no pixels. [ASSUMED] the battle `SpineAnimator` puts the setup alpha back after that first-frame key (`_ResetSetAlphaInFirstFrame`); the method body is not in the shipped assets. A one-slot model is left alone (战术锚点's Idle hides its only attachment and the manifest plays Default). A slot born transparent, and a real fade (two keys, or one form such as `enemy_1269_nhfly` Die_2), stay as authored.

Enemy skill clips (§35.19, §35.48): a sim ['cast', id, slot] swaps the unit's `skill` role to its slot's clip
(`anims.skills[slot]`, `UnitView.setSkillSlot`), which the SKILL anim code right after plays. A slot marked `strike` is an
attack-class skill the sim casts inside one of its attacks (its `before` hook, no skill window: 杰斯顿·威廉姆斯, “碎铳之簧”):
the 'atk' of that tick plays the slot's clip in place of the attack clip (`UnitView.onCast` within `STRIKE_WINDOW`; the
wind-up look-ahead `app.js onUpcoming` passes a cast of the attack's tick to `windUp`; `SpineActor.castStrike`), the next
plain attack its attack clip again. A form's clip set without a `skill` role (锏's second form) keeps the slot clips.

An attack-turn cast (§35.57) instead sends `['cast', id, slot, dur, clip]`, with no accompanying 'atk'. `clip` is the
official ability's clip length in seconds; `UnitView.onCast` plays `anims.skills[slot]` (else `anims.skill`) once at its
own speed through `SpineActor.castStrike` / `attack`. When `clip` is 0 the ability names no animation and the model
plays its attack clip [ASSUMED]. `app/windup.js` / `UnitView.windUpCast` start the clip ahead of the cast so its strike
frame aligns with the event; rendering consumes that wind-up without restarting it. Subsequent plain attacks keep
their attack clip.

A normal attack's wind-up (`UnitView.windUp`, started by `app/windup.js` ahead of the 'atk') turns an enemy toward
that attack's target with the same rule as `onAttack` (|dx| > 0.1) the moment the clip starts (#869, DESIGN §37.54).
Operators turn by their own rule below. The clip's start time is unchanged.

An attack the simulation winds up tells when it starts (§37.557): `['swing', id, target, kind, s, 1 for several targets]`. `app/windup.js`
`swing` starts the clip there from its first frame (`SpineActor.windUp(…, now)`), at the client's speed (`_clipScale`, by the `anims.timing` row
of the mode the model is in: sped up by a shorter interval, slowed down only as far as that row lets it), and its strike frame comes `s` seconds
later; the look-ahead leaves that attack's 'atk' alone. It stays for casts, for attacks without a swing and for recordings from before. A shot is
drawn for the time its 'atk' event carries (the 5th element) and arrives with its damage (§37.558).

Operator attack facing (PR #730 by @Seals-awa, DESIGN §37.329; `render/facing.js`, `UnitView._faceTurn`): an operator's or
summon's **model** turns toward the target of an attack when that attack starts — the look-ahead's wind-up once
`SpineActor.windUp` accepted it, or, for an attack no wind-up started (a late batch, a lead too short), its strike in
`onAttack` (`woundUp` tells the two apart) — and keeps that facing until the next attack starts. Nothing else turns it:
not the end of the attack clip, not the target's death or departure, not a delay (the maintainer's frame-by-frame
measurement of the official recordings, 2026-10-21: the model turned back exactly on the frame the next attack started,
and stayed turned ~1.7 game s with nothing in range); a long idle keeps it too [ASSUMED]. The direction is the
official one disassembled by the contributor (docs/research/10-face-logic.md): `ParseDirection` with the 0.25
horizontal bias picks UP / RIGHT / DOWN / LEFT, the mirror keeps its side inside the ±0.2 dead zone — on the raw x
offset, |dx| ≤ 0.2 tile [ASSUMED: the method compares the x it is given, and the caller, whose body was not read, runs
a TOO_CLOSE test on |v|² that only fits a raw offset] —, and closer than 0.25 tile nothing is judged; UP asks for the
Back model, DOWN for the Front one, a horizontal target keeps the skeleton and only mirrors [ASSUMED: the contributor's
comparison with the official game]. The turn lasts `FaceSwitcher._switchTime` = 0.15 game s (all 471 operator art
bundles, `tools/local-extract/face_switcher.py`; ~0.13 measured by the maintainer): the model is squeezed edge-on, the
mirror flips there and the Front ⇄ Back swap is asked for there; the attack it started with goes on on the new model
(`_holdAttack` / `_resumeAttack`; only a swap the turn asked for, so #786's skill swap still shows its skill clip). The
official effects place by the side the running turn ends on (`UnitView.settledFacing`, read by `FxWiring.pose` and
`boneOffset`): the wind-up's cast effects and a late strike's shot spawn in the turn's first frame; the skeleton they
read stays the one loaded. An area attack — more than one distinct target of one source in a `b.ev` batch, marked once
at ingestion (`markAreaAttacks`), so a late batch is grouped too — does not turn [ASSUMED: the PR's rule the maintainer
asked for]; nor does a stunned, frozen or sleeping model. A batch is a server field's 3-tick drain (one `gt`); a field
the local runner plays (`battle/runner.js`) sends one batch per rendered frame, so its tick count follows the frame
rate, and a catch-up frame keeps only the state-bearing events (`keepsState`: no `atk`, so nothing turns then). The
official per-ability face modes (`render/faceModes.js`, the contributor's extraction: 109 operators with a non-`Target`
row) pick the row of the clip being played (the running skill's first, its first attack's `FirstCastTarget` row apart
from the later ones); rows that still disagree on what the model does (none / deploy / target: the nameless default
rows of 新约能天使, 阿米娅, 夕 and others, the `Attack` rows of 百炼嘉维尔, char_4126_fuze and char_4182_oblvns — 13
operators, listed in test/render/face-modes.test.js) resolve to `Target` [ASSUMED: the table's order is the
extraction's, not a priority]. `none` keeps the facing, `Default` goes back to the deployed facing at the attack's start
[ASSUMED timing], `FirstCastTarget` keeps the running skill's first target, `Front` only mirrors; the direction clips of
`ForceToDirection` / `CheckDownAttack` are not played and `escapeTime` is not read. Operators without rows (7 of the
pool's, and summons) use `Target` [ASSUMED]. #786's skill model rule reads the turned facing (`_facesUp`). A
(re)deployment and `setDir` settle on the deploy direction, and so does every view that is built again — a reconnect,
watching another field, the local runner's hidden-tab backlog re-entered from the field meta — until its next attack:
the facing is no part of the snapshot. Display only: `dir`, the range, targeting, blocking, the ground wedge, the sim,
the protocol and the goldens are unchanged.

The pre-game text fit (§35.56): while a strategy status shows, the draft's step name gives way at 大 / 特大 at any
width, and at heights ≤ 640 px; 小 / 中 retain it in taller windows. The guide button keeps its width. On short screens
(≤ 520 px tall), the briefing's step name may wrap, its header grows, and the 机变 timing line sits below its title.
Korean card text wraps between words; Japanese follows strict line breaking. [ASSUMED] font caps and the briefing
reroll banner's bottom margin follow the measured header / footer geometry (history §35.56).

Picture-only outfits (B6, §35.4): per the maintainer's 2026-10-18 option A, a `skins` record with pictures and no
Spine is wearable, labelled 「仅更换头像与立绘」. Owner-specific cards / panels / results read that seat's choice;
missing pictures and the battle model use the effective operator's defaults. The canvas shop's cards follow the shop
owner's choice too, through `cardModelFromSlot`'s `ownerSkin` resolver (§37.240). #686's visibility switch and
stand-in / DIY resolution remain in force. [ASSUMED] E2 picture and illustration fields count too; metadata alone
does not. Official field separation and the exact fallback / live-update contract: [SKINS.md](../SKINS.md).

Outfit voices (#733, §37.330): an operator skin's `voice` / `voiceJp` / `voiceEn` / `voiceKr` / `voiceNative` replace
the operator's lines per dub and slot while it is worn (`audio.js voiceLine`'s `outfit`; a missing slot or an empty list
is the operator's own); the player's 语音语言 still picks the dub. Which outfit: the speaking unit's own seat by
`render/app.js skinOf`'s rule (`audio.js wornSkinKey`; `installAudio` feeds the seats and `me`, `ui/settings.js`
显示其他玩家的皮肤), the detail panel's 选中 the card's (`selectVoiceOutfit`), the settlement this seat's. Details:
[SKINS.md](../SKINS.md).

### Official battle effects (官方特效; render/vfx, 0.3.0)

`public/js/render/vfx/` plays the official battle effect prefabs that `tools/local-extract/fx.py` extracts from the
player's own client (the format: DESIGN §33, docs/design/vfx-format.md) on the 3D board. It is client-only: it draws
events the field view already receives, and the simulation, the protocol and the golden results do not change. The
history and the open points: DESIGN §32.14.25.

- **Files.** `available.js loadFxList` fetches `data/local-fx.json` once per page (the served view carries hashed URLs;
  an empty `{ groups: {} }` or a 404 means none; without it the Phase 1a `fx` groups of `data/local-assets.json` serve).
  `library.js FxLibrary` loads `index.json`, `textures.json`, the descriptors (compiled once per prefab:
  `effect.js compileEffect`), meshes (`normalizeMesh`: colours written as bytes are read as 0…1) and the WebP textures
  (`tex/half/` on the light tier) as they are needed. At the prep → battle switch the battle's units' keys are loaded
  (`wiring.js begin`; a unit that joins later, at its spawn event: `more`) and their programs and textures go to the
  GPU a few per frame (`system.js warm`, `WARM_MS` 2 ms); a texture on the GPU is not decoded again.
- **Simulation.** `psys.js` interprets Unity's ParticleSystem: the main module, emission (rate over time and distance,
  bursts with cycles and probability), the shapes, velocity / limit velocity / force / inherit velocity / noise /
  rotation / size / colour over lifetime and by speed, texture sheets, trails, sub-emitters, prewarm, start delay,
  simulation spaces and scaling modes (a particle's size × the scaling mode's scale per axis, a local-space one's as it
  is now: DESIGN §33.5), in fixed sub-steps of at most 1/30 s with a seeded generator. `clips.js` samples
  the prefabs' clips (transforms, active flags, material, renderer and system properties). `effect.js Effect` runs the
  hierarchy and the behaviours: ParticleEffect (delays, loop and stop fade, max lifetime, direction helpers, spawn
  location), ProjectileEffect, FxDelay, FxUVTweener(Advance), FxUVRotation, FxLODSetting, FollowMountPoint /
  FollowOwner, FollowDirection, OnPlay / OnFinish emitters, the Switchable*Effect variants, ColorModifier and
  PauseEffectIf (its CheckType conditions that a view can answer: facing, abnormal flags, sleep).
- **Clock.** The battle clock: the advance of the interpolated render time each frame (`app.js frameBody`, at most
  0.25 s), so the effects follow the game speed and stop with a paused or stalled battle.
- **Drawing.** Two passes in the Pixi stage, `vfxGround` (renderers lying flat within 0.25 of the ground, and those
  the client sorts before the units — a lower sorting layer, or the Default layer with a negative order: DESIGN §33.6
  — under the units) and `vfxOver` (the rest, over the units and the procedural fx), drawn with raw WebGL2 in Pixi's
  context
  (`gl.js FxGL`; Pixi's state is reset after the pass) and the board's camera: `system.js unityViewProj` maps the
  Unity battle frame (board frame through C = diag(1, 1, −1) about the centre (10, 9)) through `projection.js`'s
  camera, pixel for pixel. The entries of every live effect are sorted as Unity sorts them (sorting layer, order,
  render queue, distance back to front) and contiguous draws of one material are merged; a ZTest material tests
  against a depth pre-pass of the board's tile heights. The Pixi canvas is transparent over the three.js board, so the
  blend factors are rewritten for premultiplied compositing: a straight alpha blend becomes (One, OneMinusSrcAlpha),
  additive blends keep the destination alpha, and the Multiply family darkens through (Zero, SrcColor).
- **Shaders.** `glsl.js` holds GLSL ES 3.0 programs written for the client's particle shader families (no official
  source is in the repository): basic, legacy premultiplied / alpha-blended, standard unlit, dissolve (tween, vertex
  colour, double, custom data), disturb (origin, anchor, custom data, ramp), ramp, mask, rim, flipbook and multiply,
  with `_Time` on the battle clock, the custom vertex streams and FxUVRotation as DESIGN §33.6 / §33.11 resolve them.
  A shader of no ported family (GrabPass distortion, RGB split, blur, toon, matcap, outline, …) draws with the basic or
  dissolve program by its name and is logged once (`materials.js fallbackLog`).
- **Wiring** (`wiring.js FxWiring`, from index.json §33.12). An attack: its cast rows on the attacker — the
  ON_CAST_START ones when the attack's wind-up starts its Spine clip (`app.js onUpcoming` → `castStart`, as far into the
  effect as the clip started), the ON_SPELL_ON ones at the 'atk' event; a NONE row's first slot, a directional row's
  slot for the facing, `hookEffectAfterFirstAttack` / `onlyOnce` by the unit's attack count; a looping row, and a
  looping prefab on a one-shot row, stops at the cast's end: the clip's end at its own speed, else after 0.6 s —, its
  `castTarget` / `inputTarget` rows on the target, its projectile's flying effect (the projectile class's own, not a
  chain line or a harpoon's rope: `flight.js projectileParts`) flown from the muzzle — the bone where the model draws it
  at the attack clip's strike frame — to the target's HitPoint in the sim's flight time (homing, the client's Paracurve
  arc and AmiyaS2 wobble) with `onHit` on arrival — a harpoon's rope stretched from the shooter's point to the head
  (its LineRenderers' end points: `effect.js linkLines`), its `toTargetOnStart` / `toTileOnStart` on the target and
  its tile as it starts, a timer projectile's hit at the end of its life (§33.16) —, its hit rows when a melee or
  direct blow's damage lands (else the generic hit by damage type) — a projectile attack's with its projectile's hit, the
  damage or heal the sim lands for a shot before its drawn hit covered by it (round 46, §33.16 "Hits against the sim's
  timing") —; a direct ranged attack with official rows draws no procedural shot; a chain's bounces after an official
  shot of a chain projectile draw its line and hit (`wiring.chain`); an 'atk' of kind 'mortar' (帝国炮火先兆者's shell,
  which the sim lands with the kit's 'bombard' 3 s later) plays its cast rows only — the kit's 'bombardShell' and
  'bombard' place its projectile's start, trail and reached effects (§33.16 Enemies' areas; GitHub #143). One attack on
  several targets — the sim sends an 'atk' per target in one tick — casts once (its target rows play on each). Index version 2 (0.3.0 Phase 3c, §33.16): a
  melee blow of a unit that is blocked or blocks (UF.BLOCKED), and every attack of a mode without `attack`, plays the
  mode's `combat` (so does a 领主's ranged-kind 'atk' on the enemy it blocks, round 46); a group ability plays the sub-abilities that fire (a Parallel group all, a Random group one picked by
  a seed of the unit's id and attack count, the others the one that fits the attack's kind) and flies the first one's
  projectile; a MultiHit emitter's hit groups play by the hit's order in the blow's frame (group min(k, last); in turn
  with `useLoopHitEffect`, seeded with `useRandomHitEffect`, the first only with `oncePerTarget`) and its rows without a
  group on every hit; an UberAnimation replace group's rows play with their animation (index v3: `loopType` 0 in turn, 1
  a seeded pick); an InCertainMode emitter's rows only in its mode; a VigilWolf row bound to a buff of its owner never.
  Index version 3 (Phase 3d): a group's `select` picks its sub-ability (parallel all with its main first, random seeded
  and never the previous one with `diffFromLast`, loop / sequential in turn, the first of the attack's kind else, a
  burst attack left out); a shot leaves from its ability's `mount` (a `mountGroup`'s points in turn or at random) and a
  multi attack flies its `additionalTimes` follow-up shots every `triggerDelta` s. Also the generic heal hit, the status
  loops (`generic.status` by the sim's status names) on the unit's mount point while they last, and the unit's own death
  / deploy effect or the generic one. A drawn official hit replaces the procedural spark and slash and a splash
  attacker's ground ring (the numbers stay; the ring until GitHub #143);
  what index.json does not drive — a unit it does not list, a chain no official shot opened, an enemy skill no signal opens (Skills,
  below), a talent no signal binds (Talents) — stays procedural. `mounts.js` reads the skin's points (HitPoint, Muzzle,
  HeadPoint, Special points; front / back skeleton, mirrored for a unit facing left) at the unit's feet — a point a
  BoneFollower keeps on a Spine bone where the model draws that bone (`UnitView.boneOffset`) —; an effect with a
  FollowMountPoint follows its point, a weapon effect (and a MUZZLE_POINT / Special-point spawn) with the point's
  rotation; a mode's facing variant plays for the unit's facing (DESIGN §32.14.36). A prefab root's authored position is
  dropped and its rotation is the spawn location's — the unit's Graphic tilt at FOOT / HIT / HEAD (`mounts.js
  spawnRotation`, `graphicRotation`), none at MUZZLE_POINT_WITHOUT_ROTATION, NONE, the ground spawns and a point of the
  ground — so an effect authored standing stands facing the camera (荒芜拉普兰德 S3's seal, 能天使 S3's light bars); a shot
  whose movement comes back (跃跃's boomerang) flies back to the thrower's HitPoint after its hit (DESIGN §34.6). An
  effect played before its prefab loaded is placed by index.json's summary (`prefabs[key].spawn`, its FollowMountPoint's
  `follow` point from the first frame) and takes up its rotation, direction and pause behaviours once loaded (round 46).
- **Skills** (0.3.0 Phase 3b – 3d, `skillfx.js SkillFx`, owned by the wiring; the plans of `skills.js`, DESIGN §33.12
  and §33.16). A battle unit resolves once to its official skill and plan (its data record: `ctx.lookupDef`) and its
  秘术师 charge plan. ['skill', id, 1] plays the plan's `start` and `range` and starts its `loop` (held for the skill:
  stopped with the effect's own fade on ['skill', id, 0], the unit's death, leak or retreat, the battle's reset); 0
  plays `end`. A view built mid-battle (a reconnect, a watched field) starts the loops from the snapshot flag UF.SKILL;
  a passive loops while the unit is deployed (its start one-shots once per deployment; a PASSIVE skill its kit runs
  as a timed one — UF.SKILL seen — follows its events); `ready` loops while sp ≥ spMax > 0 and the skill is off. While
  the skill is on its attacks use the plan's mode (`modeName`; the old `S<n>` rule without a plan): a skill with an
  attack ability of its own replaces the mode's rows with its own for an attack of its kind (a heal, a shot, a blow — 斩业星熊
  S2's shield throw is no melee blow) — cast and range on the owner (ON_CAST_START rows with
  the wind-up: `app.js onUpcoming` sees a ['skill', id, 1] queued before the 'atk'), `aim` on the target, its hit
  groups on the target (the k-th HP 'dmg' — or 'heal' — on it in that frame plays group k; an element gauge fill is
  no hit), its own projectile for a ranged one —, else its `each` rows join the mode's; the buffs of its attacks loop
  on their targets for the blackboard's duration (a status loop of the same key takes over); `trigger` plays on the
  owner's damage (once a frame). An instant skill whose kit made no attack between 1 and 0 plays its attack's cast
  once. 深靛's stored energies (b.snap `energy`, sent whatever 设置「显示弹药与能量数量」 says): each store plays its one-shot and
  lights the next slot's loop at its Special point; an attack flies one projectile per stored energy from its slot
  beside the shot (the sim's 1 + n hits) and the slots go dark; a death or redeploy dims them. When the official layer
  shows a skill, its procedural activation burst and aura are not drawn, and neither are the kit 'fx' it stands for
  (`simFx`): a cast flash on the owner in the frame of the skill start or, tagged with the skill, while its loops play;
  a skill-tagged fx standing for the plan's `pulse` rows (its buff's ticks on the owner, its other hits away from it),
  which play there; and `skills.js FX_BINDINGS` (克莱门莎 S3's 'lock': her skill projectile's mark and three strikes on
  the tile, which also stand for her 'blast's there). A skill with nothing official (no plan, or none of its rows
  extracted) keeps the procedural burst and aura. An effect a plan reaches two ways (a buff's `_buffs` and
  `_extraBuffs`) plays once. A skill attack flies its ability's projectile (index v3 `projectileKey`, else the naming
  rule) and the buffs of its attacks last their `life` (LIMITED: its time or the record's blackboard key; INFINITY: the
  skill; IMMEDIATELY: once). Enemies (index version 2): an enemy's skills by its data record's `skills[].prefabKey`
  (the slots); a skill's window opens on ['cast', id, slot, dur?] (the sim sends it since 0.3.0 Phase 3d: SIM.md) or,
  for an enemy whose record has a single skill, when the snapshot's anim turns SKILL (the sim holds it 0.5 s after an
  ability fires): its start, range and loops play and the enemy's attacks in it use the skill's attack rows (with no
  attack in its first frame, its attack's cast plays); it ends once the anim leaves SKILL and its `dur` (else 0.3 s) is
  over, or on the enemy's death or leak. An enemy in a form whose name is one of its modes' attacks in that
  mode and plays that mode's copies of its skills. A summon's skill — its record's, else the only one its unit has —
  plays like an operator's.
- **Talents and abilities** (0.3.0 Phase 3d, `talentfx.js TalentFx`, owned by the wiring; the bindings of `talents.js`,
  DESIGN §33.16, index v3 §33.17). A battle unit's talents in force — an operator's by its record's talents through
  `talentKeys` (a module's with its module, the trait's always, a node valid with one skill only with it), an enemy's
  all — and its common / general abilities and trait play by `when`: deploy talents at the 'deploy' (an enemy's or a
  summon's 'spawn'; render/app.js `wiring.spawned`) once per life, with their loops while the unit stands; passive ones
  while it stands (a mode's copy, a general ability, while that mode is on); toggles while their checkers hold on the
  snapshot (HP ratio, UF.BLOCKED, the 隐匿 UF.STEALTH, a blocked checker's restore delay); an enemy's 重生 from the
  knock-out form fx (the handler's loop) to the stand-up fx (its end, the 无敌 loop for the enemy record's blackboard
  time, the buffs it leaves) — render/app.js hands every form fx to `wiring.form`, which also sets the unit's attack
  mode from the data (`talents.js formModes`: a 重生's second form, a husk's, 风丸's 替身 → Stand); a node a template casts on
  the sim's fx (a fatal blow's 'substitute' / 'undying', the stand-in's end 'swap' / 'dollEnd', the skill start, the
  deploy); a talent attack on the kit's 'extraAttack'; an arts barrier's talent until 'shieldBreak'. One effect plays
  once per spot whichever binding wants it. When the official rows draw a kit fx's or a form fx's moment, its procedural
  fx is skipped.
- **Floating units** (0.3.0 round 46, `funnelfx.js FunnelFx`, owned by the wiring; the plans of `funnels.js`, DESIGN
  §33.18). The 驭械术士's units are effect prefabs the official attack abilities show at the operator's Special points: at
  home their loops (a mode attack's FunnelEffectEmitter idle — its back and overload variants —, or a funnel shot's
  passive look, which TalentFx leaves to FunnelFx) follow the point where the model draws its bone, with the point's
  rotation (their FollowMountPoint, as the wiring places every one: `mounts.js`, DESIGN §32.14.36); with the owner's
  'atk' the attached units (荒芜拉普兰德) leave home and each lands with its 'dmg' after the body hit (the wolf's lunge),
  then comes back; a funnel shot flies from its mount (洛洛, 至简, 耶拉, 澄闪, 至简 S2's own);
  the kit's 'drone' fx are the remote units' hits (卡达 S2, 洛洛 S2, 耶拉 S2, 澄闪's skills: the unit beside the enemy, its groups in
  turn, the overload look; it returns after 2 s without a hit or at the skill's end); 荒芜拉普兰德 S3's 'drones' /
  'droneLock' / 'drone' drive her dispersed wolves (spread, chase, latch, hits, the trace and latched marks). Those kit
  fx (the light pillar, the reticle, the overload chevrons) are not drawn procedurally while the units' effects are
  there; without them the procedural look stays.
- **Budget.** Tier 完整 (`full`: up to 220 effects and 6,000 particles, full-size textures) and 精简 (`lite`: 90 and
  2,500, half-size textures, half the emission, the prefabs' FxLODSetting nodes off, no rim or distortion lookups).
  Past the caps a new one-shot is dropped (loops and projectiles always start), and so is a one-shot whose prefab
  loads more than 0.6 s late; a one-shot nobody stops ends after its authored duration, a looping prefab nobody owns
  after 8 s at the latest, and an OnPlayEmitter's looping effect with the effect that played it; finished instances
  are pooled per prefab (up to its `_preloadCnt`, at most 12).
- **Setting.** 设置「官方特效」 (`officialFx`: auto / off / lite / full; `tier.js resolveOfficialFx`: auto is 完整 on a
  desktop and 精简 on a touch device) shows only when the served list names effects. The files are the server owner's
  extraction (`tools/local-extract`), served to every player of that server: a remote player sees the host's effects,
  whatever client they have. The effects draw on the 3D board with WebGL2 only; the 2D board and the simplified board
  keep the procedural effects. A tier switch clears the effects; the skill loops that should run start again quietly.
- **Plugin effects** (0.3.1, [§34.18](../history/0.3.1.md#3418-plugin-operator-effects)). Explicit `fx.unit` requires
  an exact index key for both skills and attack/talent wiring; a miss skips `fx.skills` and keeps the old fallback.
  [ASSUMED] Borrowed talents use the borrower's equipped indices and active module. Author flipbooks draw on both
  boards; compiled prefabs remain 3D-only. The browser rechecks unit ownership and prefab bodies before merge.
  [ASSUMED] Only an identified source whose custom hit draws replaces that damage spark: ranged arrivals are
  estimated and cannot claim source-less damage on the target. Owner/target death cancels pending arrivals.
  Replacing the visual set or destroying the player releases flipbook base textures after their sprites.
- **Dev.** `public/dev/fx-viewer.html` plays any effect key (`?key=`, on a unit's mount points with `&unit=`, turned as
  the wiring turns it for its spawn location;
  `?attack=<unit id>` repeats that unit's attack from index.json through the wiring; `?skilldemo=<unit id>&s=<slot>`
  cycles its skill through the wiring — on, an attack a second, off — with `&instant=1`, `&passive=1`, `&charge=<n>`,
  `&ready=1`, `&hits=<n>` (damage events per blow: a MultiHit attack's groups); an enemy's opens its window with the
  snapshot's SKILL anim and the 'cast' slot, `&block=1` for its combat, `&form=<form>` for a form's mode (skillCmd also
  drives talents: spawn, hp, flags, form, kitfx); `&tier=`,
  `&stress=<loops>,<hits per s>`); `public/dev/battle-perf.html` takes `&fx=off|lite|full|auto`
  and `tools/perfbench.mjs --fx`; `tools/vfx-skill-coverage.mjs` prints the roster's plan coverage and what the battle
  view plays of it.

### The regulation shop canvas (§37.240)

A regulation shop may be painted on a canvas instead of the DOM shop bar (`public/js/ui/shop/` + `public/js/render/shop/`).
The gate is a capability, not a flag: `ui/shop/gate.js shopCapability` requires an `OFFICIAL_THEMES` id whose installed
local group carries `prefabs.json`, `card.json` and `shop.json`, and `shopWebglGate` then requires a ready preload only: a spectator seat has no `m.private` and gets no shop at all, while a stand-in or
DIY row renders like any other card (the model composes its record); a seat that may not buy (`ROUND_START`, 已准备, `SP_DRAFT`,
a pending personal choice or plugin offer) still mounts the canvas, but `ShopCanvas` publishes `locked: !editable`: the cards take the prefab's
`disable_matte` and `aria-disabled`, and a tap opens the detail instead of arming (the panel is not folded into `state_disable`);
a promotion or special reward keeps the canvas and
draws every `offer.slots` card at price 0 in the same row instead (a 6-slot offer grows the row, a 2/3-slot offer keeps
the last positions, the item slot is hidden; 稍后 returns to the normal row, and the in-canvas control then names the
pending offer — 选择{title} (选择晋升奖励 / 选择定向投放 / 选择见者有份 / 选择寻呼模块 / 选择松果 / 选择特殊招募 /
选择装备补给): the seven known names are six glyphs at most in zh, while any other title (a plugin's or a custom
strategy's) names the offer too, and the prefab's `bestFit` shrinks the face to the pill as the other
languages' templates do (en drops the verb). The hotspot's aria-label carries the offer's title in both states
(including 稍后), and no separate header strip is drawn on the canvas. Card marks (skill badge,
替补 / 自选, owned-copy pips, 可晋升) are a DOM overlay inside the card hotspot, in the DOM shop's own wording and
colours: they follow the card box every frame, keep their `title` tooltips, enter the card's accessible name, and
grow to the right so the four languages fit. Positions are the owner's PSD percentages of the visible card box
(156 × 200 design units) converted to the overlay's own box — the card prefab's root, 157 × 207 — with
`x' = (0.5 + x·156)/157` and `y' = y·200/207`. 设置 → 外观 has `shopSkillIcon` (卡面技能图标展示: the skill badge, off by
default since 2026-11-29 — the official cards have none — and shared with the DOM bar, so offered with every theme) and
two canvas-only switches (`shopMarkStandIn`, `shopMarkProgress` — 可晋升 and the owned-copy pips share the last — on by
default). The marks never take the two
taps or the right-click detail away. A folded shop folds the reward control away with refresh/freeze; 设置 → 操作 → 折叠商店时保留奖励按钮
(default off) keeps a copy of the same prefab pill on the folded tab while an offer is pending, and clicking it
unfolds and shows the reward row.
No config value takes part; choosing a theme without the documents is the rollback, and `ShopBar` is unchanged.
`ui/prefab/shopDocs.js` reads the three documents from that group (an imported official pack's documents come from
its stored bytes — the page's `connect-src 'self'` forbids fetching a blob) and `ui/shop/adapter/model.js` turns
`m.private` into the render model; the canvas only paints it. The row clock is the server's
`shop.refreshSeq`: the slots clip plays when it changes (not on the first frame, nor on a purchase, freeze, price or level
change); a push without the field (an older server) falls back to a client counter over `shopSignature`. A failed mount, update or
WebGL context falls back to `ShopBar` once: `ShopCanvas` reports the failure and stops pushing. The runtime and the theme's
`@font-face` sheet are preloaded only for a seat that can own a shop (`seatHasShop = !!priv && alive`): a spectator seat and an
eliminated seat install nothing, and the sheet is removed when the seat or the match ends (a later mount installs it again);
the canvas itself still mounts by `showShop`'s phase condition. The operator cards'
portraits follow the shop owner's outfit through the model's `ownerSkin` resolver, the same selection the DOM card's
`OperatorImage` reads (§37.240). Fonts come from the manifest's `fonts` group — an optional local-extract group like
`ui/cursor` (a full extraction attempts it; a missing install or a pinned-byte mismatch only warns, and an absent key
is not stale) — only the families the documents draw are awaited, and a missing face falls back like the DOM shop
bar's text (a packaged host drops the group and draws with the system stack). Mobile / touch and desktop Firefox have
no dedicated check and are not a support promise.

---

## 10. Client UI (screens & components)

Look & feel: research 06 §11–§12 (near-black green-grey panels, mint `#4ed8af` accents, gold prices, bracket frames, hexagon badges, bond discs, 7-segment countdown). Fonts: Noto Sans SC (Google Fonts with local fallback), Bender/Novecento self-hosted for numerals and Latin micro-labels.

Screens: **Entry film** (once per full page load, including a reload into the lobby, and not again on the way back from a match, `ui/entryFilm.js` / `ui/allianceScene.js`: the event's opening rebuilt from a 30 fps recording with its own sprites and sound — the entry cue `act1autochess_g_ui_load` and the lobby music from its top, as the recording mixes them; the player's own lobby music is not taken over, and a file that arrives while the film holds the music is handed to audio.js at once; a 点击进入 card first while the page may not play sound, a tap skips; none under reduced motion, without the art pack, or when a sprite file fails to load or is not in within 1.2 s (the title is already on screen; the sprites stay cached for the next load); whether it plays is decided when the title is entered, so a phone that is portrait then does not start it after a later rotation. [ASSUMED] The bars, cables, INPUT slab, glyph line and the lock-on box's contour rings have no sprite and are flat shapes drawn to the recording; the Latin labels inside the film are part of the picture in every language, and only 卫戍协议: 盟约 goes through t()), **Title** (the event's lobby scene behind it — the night map `entry/bkg_01` giving way to the dusk `entry/bkg_02` on a 20 s cycle, the moment the film ends on — once those sprites have loaded, and `entry/season_logo` at the film's size; while that scene is up the old haze, radar, TARGET POINT, bottom glow and corner reticles stay hidden, and the film's logo and the login box remain; the season art backdrop, or the CSS radar and ridgelines, when a sprite is missing or its file fails to load; 开始 → nickname), **Lobby** (laid out like the event's entry, PR #643 split 6: the same night / dusk scene behind it once those sprites have loaded — without them, or when a file fails to load, the official entry backdrop `entry/entry_bkg_01` / `entry_bkg_02` and emblem `entry/season_logo` in radar rings — a dark field and the title's dot emblem without the art pack —, or one of the generated 大厅场景 (夜巡 / 霜原 / 烬野 / 静默, `ui/hubScene.js`, original drawings) and the player's own picture / video over it with its 暗度 (大厅背景与音乐, `ui/lobbyMedia.js`, PR #643 split 8 — the same dialog sets the player's own lobby music: `audio.setLobbyTrack`, every screen whose BGM key is `lobby`, decoded from the file's bytes; the files stay in this browser's IndexedDB, and the site CSP's `media-src 'self' blob:` is that video) —, the 成就统计 card — the lobby's statistics entry, the top bar has no 统计数据 chip (the maintainer's decision of 2026-10-21) — (a dusk scene with the emblem, the official trophy medal `medalIcon/*` and count — the same trophy number as 统计数据's 获得奖杯 — and the LV, counted from this browser's records as the settlement counts it; read without writing, again whenever 统计数据 closes; it opens the 成就统计 window — `screens/stats.js` AchievementDialog, a `Modal` under an orange banner with the profile, bond and strategy records of this browser, no gameplay-plugin match in its peak or strategy marks (`ui/stats.js` achievementRecords, also 统计数据's unless 含插件对局), loading chess / items / backups for the lineup, 查看完整统计 → 统计数据; on screens ≤ 520 px tall, where the left column gives way, a 成就统计 plate under the right column's two opens it [ASSUMED: remake layout]), the 密钥加入 tile (a remake shortcut to 选择同盟方式 [ASSUMED]) and 作战提示 at the left, the light S.W.E.E.P.报告 / 干员调配 plates at the right, the 独立模拟 / 同盟模拟 entries at the bottom right (规程 outside 设置「经典界面」: the official switch, slabs, 请选择模拟难度 and 物资调配处 instead — "规程 lobby: the official screens" below; the cards follow 文字大小 as a whole — 2.3 × 1.34 `--t`, the icon .42 `--t`, the names .3 `--t` wrapping between words (Korean between words only, `word-break: keep-all`), the text below the icon (the card's top padding; on a short screen the decorative line beside it, .44rem), both cards one height; Japanese never starting a line with a small kana or ー (`line-break: strict`); on a short screen the entries are at least 128 px wide and their text is its 中 size plus a pixel a step (`--t-step`, theme.css); a plate's label wraps beside its glyph rather than an ellipsis; the title follows 文字大小 while it fits on one line clear of the side columns [ASSUMED: the sizes, §35.18 text-fit review and its review]); 独立模拟 opens 选择模拟协议 — a full-screen `Modal`: the selected difficulty's scene and brief at the left (`ui/protocolScene.js`: the official `modeChoice/*_rhodes_island` picture as an SVG `<image>`; around it original drawings [ASSUMED: no official source] — a survey grid, two squares of defenders (more with the difficulty, decoration only), a cable with a light running down it, a callout; the drawn hull when the picture fails to load; it comes up dark, then in the new colour, on each change), the four difficulty cards down the right (a 5.6rem column, at least 300 px [ASSUMED]; the chosen one slides out with the 已选定 stamp; where they do not fit their column — 大 / 特大, a small window, a long language — they drop their descriptions, then show their names only, the brief adding the chosen difficulty's effects and rounds: `pickCardFit`, `data-fit` [ASSUMED]), the test-room box in test mode, 开始独立模拟 —; 同盟模拟 (or 密钥加入) opens 选择同盟方式 — a full-screen `Modal`: a radar (original drawing, `ui/allyArt.js`; its read-outs hold still with reduced motion) with 玩法说明, the 创建同盟 card, which creates the room at once at the remembered difficulty, changed by the host in the room (the event's 联合模拟, research 06 §3.2; the maintainer's decision of 2026-10-21 — `room.create` without a difficulty also starts at 标准, server/lobby.js `DEFAULT_DIFFICULTY` [ASSUMED]), the test-room box under it in test mode, and the 加入同盟 card: the key field (the project's `TextField`: IME-safe Enter, the normalised key written back, no length cap before `normalizeCode`, so a long pasted invite link keeps its key; its placeholder the field's name 同盟密钥 on a short screen and wherever the whole 输入同盟密钥 / 粘贴邀请链接 does not fit the field — `TextField placeholderShort`) with 观战, the recent keys, which only fill it, 加入同盟; the difficulty is remembered (`sp.pref.lobby.difficulty`: 独立模拟's pick and the host's room pick once the server took it); 转场 (PR #643): the hub and both dialogs come up from black, their panels sliding in one after another, and the 已选定 ring is drawn on each pick — none with reduced motion; a 设置 button left of 玩法说明 opens the title screen's settings dialog, GitHub #238; the S.W.E.E.P. plate opens the read-only **S.W.E.E.P.报告** — `screens/sweep.js`, a full-screen `Modal`: 盟约报告 / 策略报告 / 敌方资料 after the event's report screen, and the enemy codex whose per-stat letter grades are the official handbook bands, factions.json `handbookLevels` from enemy_handbook_table `levelInfoList`, the enemy's own number beside each), **Room** (laid out like the event's room: 4 tall seat cards — P#, 创建者, the ready state at the bottom, the name plate under the card; a doctor's card shows its 名片干员 portrait: the player's pick from 更换立绘 on one's own card (the project's `Modal`: its tiles in groups — 「本房间版本 · X」 first, 默认 its first tile, with the room version's visible chess operators plus its 自选编队 pool (#877), then 「其他时期 · Y」 newest first from the cross-period roster `/data/card-roster.json`, loaded with the screen (`ui/seatArt.js rosterOperators` / `cardGroups`: each operator once, in the newest other period that lists it — one the room's version lists but its plugins hide stays in the room's group [ASSUMED]; DESIGN §37.325) —, the rarity tabs and the search (`cardMatches`: the shown name, the Chinese one — the room's records, localized in another language, carry it too, `withCardZh` over data.js `listRaw` —, the appellation) over every group, under the grid a line while the roster loads, one with 重试 when it failed and one when the pick cannot show here (on a short screen the note gives way to them), its tiles in one's own outfits, at least 6.6em of the names' font so the names wrap whole; a pref — `ui/seatArt.js cardStore` — sent as `room.card` by `ui/loadoutSync.js installCardSync`, which retries RATE / TIMEOUT / OFFLINE, and which the room sees as `room.state.seats[].card`) [ASSUMED: a pick kept in this browser stands in for the event's account assistant, 名片形象], else one of the 5★/6★ operators chosen by the player id, the same on every client (`ui/seatArt.js`; from the room's own list only, so it never waits for the roster — a pick of another period resolves through the roster and shows the avatar frame while it loads) [ASSUMED: a remake rule]; the portrait wears the player's outfit (the maintainer's decision 4 of 2026-10-21, docs/SKINS.md: one's own card this browser's choice at once, another doctor's the map that seat published — `room.state.seats[].skins` — unless 「显示其他玩家的皮肤」 is off, the default art when this page lacks the appearance; `ui/seatArt.js seatCardSkin`, also on the draft's name cards); without the art pack the avatar frame; the card's text in flow — the badge, 更换立绘 and the tags at the top, the operator's name and the state at the bottom —, wrapping (Korean between words only, `word-break: keep-all`), capped on a short screen at their 中 size plus half a pixel a step above it (`--t-step`, theme.css), the avatar frame (2rem at 小, less as the text grows) shrinking first; the 连接中断 band in flow, hidden on a short screen where the state says it, as is a modded room's 插件内容就绪 tag and your plate's 你 tag (the corner mark says it, `role="img"` named 你 for screen readers); the state as wide as the card (it takes the art's side padding back); Japanese never starting a line with a small kana or ー (`line-break: strict`), and no last line of a single character where a line above can give it one (`text-wrap: pretty` on the paragraphs — the room's status line, 独立模拟's briefing, the hub's tips, 选择模拟协议's description and hint —, `pretty` on 选择模拟协议's big button label too, which grows with it, while the room's big button wraps plainly, since Safari's `pretty` broke its Japanese 「シミュレー|ション開始」 inside the word; `balance` on the short labels — 添加 AI 队友, 等待博士加入, the picker's names —, since WebKit's `pretty` adds lines to short labels; `balance`: Chrome 114+, Safari 17.5+, Firefox 121+; `pretty`: Chrome 117+, Safari 26+, Firefox wraps as before; Japanese strict in every dialog too, and Japanese phrase breaks — `word-break: auto-phrase`, Chrome 119+ — on 添加 AI 队友 and 选择同盟方式's note); on a phone an AI teammate's plate drops the name's 「AI·」 prefix (the avatar's badge and the AI 队友 tag say it) and English 「Copy」 sits higher in its button above 中 (2 px at 特大); 独立模拟's card 2.7 × `--t`, on a short screen at most 3.4rem as a co-op one, its briefing there up to `min(11rem, 62vw)` and tighter above 中 so it does not scroll, the difficulty's code in its title on one line [ASSUMED: the order and caps, §35.18 text-fit review and its reviews]; an empty seat: 邀请 (copies the key) and the host's 添加 AI 队友 (it wraps); the host's 移出 / 移除 AI 队友 at a card's top right —, the 同盟密钥 with 复制 / the link and 干员调配 at the top right, the bottom: the ready count and status, the difficulty pill and ⚙ 同盟设置 — the room's settings, since a co-op room is created before its difficulty is chosen: the host's pill (or ⚙'s 模拟难度 row) opens 选择模拟协议 with 确认, which sends `room.setDifficulty` and closes only once the server took it, its hint giving the server's rules (the other doctors ready again; a plugin mode is left); ⚙ lists the 模拟难度 and the co-op 「AI 队友最后选择」 switch (host, off by default; a switch the server took is this browser's default for the next co-op room it creates, `sp.pref.lobby.aiPicksLast`: 创建同盟 sends a remembered on as `room.setAiPicksLast` right after `room.create` succeeds, never on a join, a host handover or the room's next match — #995, §37.334); the others open both read-only (the cards disabled, 由创建者选择 / 由创建者设置) and get a toast when the host changes the difficulty [ASSUMED: a remake aid] —, the big 开始模拟 / 准备就绪 button (its label wraps onto a second line and the button grows rather than cutting it — its own rules in `css/screens/room.css`, 18–20 px on a short screen at 小 / 中 and a pixel more a step above [ASSUMED] —; never squeezed by the status line beside it, a spectator's 观战中 with its eye in the mark's place; a disabled reason in the project's Tooltip; ⚙ takes the event's 快速搜寻 place — matchmaking is dropped, PR #643 keep / drop list of 2026-10-15; a plugin mode shows as an orange chip beside the mode name); the same 设置 button; 转场 (PR #643, [ASSUMED]: the design and timings are the PR's, not a recording of the event): the room comes up from black, the seats rise one after another, and a seat that turns ready (or an AI teammate added while the room is open) flashes once — `ui/transitions.js` useRise, none with reduced motion), **Briefing** (INFO_CHECK, laid out like the event's, PR #643, video 6:29–7:51: a step header — exit and ping, the difficulty, 1/2 确认本局信息 — over one column of sections that come up one after another: 本局遭遇敌方 (the boss art, name, final-assault round, abilities, the stage and the special enemies with icon, name and description — the shared `ui/matchEnemies.js` block, §35.6; the name under each icon and the description in PR #828's Tooltip — hover, keyboard focus on the icon (focusable, named by the type, `aria-describedby` an `.sr-only` copy of the text) or a long press (≥ 450 ms) on touch, with a 10 px floor on phones —, the maintainer's decision of 2026-10-22 (decision 8 of 2026-10-21, variant (b)); [ASSUMED] the layout, no official screenshot of the screen), 核心盟约, 附加盟约 with the legend, 本局禁用干员; 已就绪 x/4 (no colon, research 06 §4.1) and 准备就绪 at the bottom; the setup reroll strip when it applies), **Band draft** (2/2 选择策略: the step header with 本局信息 beside the difficulty and the turn line at the right — 👆 请选择策略 with 跳过选择 / 无法跳过, X 正在选择策略… with an hourglass, 策略选择完成 · 正在进入模拟…; the order as name cards — the doctor's 名片干员 art from `ui/seatArt.js` (a teammate's card of another period too: the screen loads the roster, and the outfit comes from the room's seats for an operator the match's data lacks, `m.public` deciding alone for its own — `cardSkinPlayers`, the match keeping only its own operators' outfits and the room's seats holding the map from before the start; DESIGN §37.325; the short row crops portraits at `object-position: 50% 40%` to retain faces; [ASSUMED] shared framing from the shipped art, #886, §37), the avatar, the best trophy medal of this browser, the state box, a ✓ that flashes in on a pick; a 4-wide wall of strategy portraits with 已被选择 / SELECTED and the official orange corner badge (`statistics/strategyBadge`) on a strategy with its `bands.victorCount` of clears — `ui/stats.js` strategyBadgeIds, the stats page's rule, via `bandDraft.js` draftRecords, read in an idle callback after the screen is up — and 已通过模拟 N 次 in the detail pane [ASSUMED: local records in place of account data]; a tap opens the detail pane from the right — the order narrows —, 确认选择; after the own pick 已选定策略 replaces the wall; the official 请选择策略 band (`ui/turnBanner.js`) with the 轮到你 sound when the pick becomes the player's, co-op and solo alike (the maintainer's decision of 2026-10-21; [ASSUMED] for solo, the footage shows co-op turns only), once its art is in — the sprites are fetched as a room is entered (`main.js warmGameData`), the match screen opens and the draft mounts; a turn whose art is still loading plays the band as soon as it arrives (it never takes a click), up to 5 s (`TURN_BANNER_LATE_MS`, [ASSUMED]) after the turn began; 本局信息 opens the briefing's leader (name, abilities and final-assault round), battlefield, special enemies (icon, name and description), bond rows, legend and banned operators again in a read-only dialog — shared `ui/matchEnemies.js` and `ui/matchInfo.js` blocks, §21.28, §35.6; when the draft is over the screen stays `DRAFT_HOLD_MS` 0.7 s on 已选定策略 from the last draft snapshot — `gameLogic/draft.js` heldDraftPub —, inert, and goes to black), **协议启动！** (BATTLE_CHECK: the official battleReady/* boot screen as in the event's footage, video 7:43.3–7:46 — the Rhodes Island ship builds up near white out of the screen, shrinks into the ring as it darkens (transform and opacity only, so it stays smooth while the match screen sets up under it), the panel comes with a teal wash, the cards per doctor open out from their avatars with lines into the ship, 协议启动！ settles from large, 正在连接… last (in by 2.1 s); shown from the match screen's first frame and at least `BOOT_MIN_MS` 2.3 s — once its sprites are loaded, else the 协议启动 banner; `ui/protocolBoot.js`. The held draft and this minimum together are the official 3 s BATTLE_CHECK (activity_table enterStepList 协议启动 time 3, `timers.battleCheck`; the maintainer's decision of 2026-10-21), so it starts to leave as 回合开始 begins and the round-1 plate comes in under its 350 ms fade, inside 回合开始's 2 s — [ASSUMED] the 0.7 / 2.3 s split; PR #643 held 1.6 s + at least 3 s off the footage, where the event's client presumably also loads the battle behind 协议启动！), **Game** (Pixi field + DOM HUD: top bar laid out like the event's (PR #643 / #827, §35.18, video 8:01: [🔍] and [🔍▶▶] in bracket frames, + marks, one long band with 回合 N — the number flips on a change — on its left half and the LP tower on its right half — white in a normal round, never over the pending-leak red of GitHub #479 —, the phase capsule as a bevelled plate in the middle with its scenes kept on the pill inside it, and the official deco type above — `hudPanel/frame_deco_txt1` / `txt3` RHODES ISLAND TERMINAL SERVICE over the halves, `frame_deco_txt2` STRONGHOLD PROTOCOL over the plate, aria-hidden, the same words as text without the art pack — a text that gives way under 768 px, where it is wider than the narrowed band — (`ui/hud.js` DecoType); [ASSUMED] the deco placement, the colours, the flip and the second + mark, and the CSS frames, halves, round chip and plate standing in for the unpainted hudPanel `bg_check_btn` / `frame_mid_normal` / `frame_mid_boss` / `bg_round`; under 768 px the halves shrink to their content so a boss round's capsule clears the corners; the HUD waits hidden only while 协议启动！ shows and comes in as soon as it leaves — the plate drops in, the band opens to both sides, the frames slide out, the corners, the team column and the shop follow, ~1.2 s, order and timings [ASSUMED] —, `screens/game.js` hudIn; a capsule scene due meanwhile waits for it, so the round-1 回合开始 kettles and plate play over the visible bar (the maintainer's decision of 2026-10-21); never held behind a plugin window, none with reduced motion) with round/phase capsule (the kill counter reads 已解决 / the round's own enemies: a leak counts, a split child or summon is in neither number, §14; at each phase change the capsule plays a 2–3 s scene of the official hudPanel/trans_* sprites — kettles at 回合开始, the robot meeting the enemy at 作战 / 联防 — none with reduced motion or without the art pack, `ui/hud.js` capsuleFxKind)/LP (live during the own battle, §17.5)/timer/ready, and beside the latency a 观战席 capsule (eye + count, a roster with the host's ✕) while the room has spectators (GitHub #120); bond strip + popups; left team panel with LP/status/emote bubbles, click to watch (a boss round frames the viewer's pair in green, §15); bottom shop bar (level card, 3–5 chess cards — a slot the upgrade just opened is a bare frame until the next refresh, GitHub #332 —, item card, funds, refresh, freeze, collapse; 准备就绪 folds it and cancelling unfolds it, GitHub #138; picking up a piece on the own prep board — 部署干员 / 装备 / reposition, and a legal drop's direction wheel — folds it and zooms to the shop-collapsed prep camera for the interaction's duration, then restores the player's own fold state (the drag never writes it), GitHub #602); detail panel on click/hover (header with bonds, then 特质 — the operator's own effect — right under it, 特性, stats (live: the battle's own numbers / the start-of-battle ones in prep, §18.5), skill, module, equipped items, talents: §17.5); enemy preview drawer (next round enemies with counts, factions; its 本局信息 tab lists the briefing's disabled bonds and banned operators, §21.28); 机变 overlay (the official 悬赏决策 look, the event's video 9:59 – 10:16: the header 「name | description」 over the timing line, the player deciding or 当前轮到你决策 and the countdown at the right — the pick order is no list of its own but a ✓ (picked) / ••• (deciding) on the team panel's portraits, `choiceOverlay.js spMarks`; the official card: a charcoal card in a light frame, framed icon + name, the effect text — data `descRaw` — under it, the taker's round avatar on the top-right corner, a taken card flat grey; two taps — the armed card in a white frame with a ☑ 确认选择 strip, §18.2, §20.7; when a shared draft's pick comes round to the player, and as a solo draft opens (the maintainer's decision of 2026-10-22, decision 7 extended; [ASSUMED] for solo), the official 轮到你选 disc — effectChoose/* sprites, `ui/turnPopup.js` — pops over it for 1.2 s with the 轮到你 sound, after the round plate and the 机变阶段 banner when a draft opens on the player's turn (the wait restarts as each mounts: at most 2 s for the plate, 1.8 s for the banner; [ASSUMED] the order and the bounds), none without the art pack or with reduced motion); merge reward overlay (the promotion reward, or a special offer — 凯瑟琳's 定向投放 … — as item / chess cards under its source's label, with the count of offers queued behind it, §21.2); phase banners, and the official round plate at 回合开始 (`ui/matchPopups.js`, the `roundStartDialog` sprites: the robot · 回合 NN · 获得 +N, the income as m.private.funds rose since the phase before; a watcher — eliminated or a spectator seat — gets 观战中 under it and no 获得, GitHub #236; the 剩余 N 回合 strip from three rounds before the final assault; inside 回合开始's 2 s — in round 1 it comes in as 协议启动！ starts to leave, with the HUD's entry, never over the hidden top bar) and, for 联防, the same plate in orange with the official 联防 faces (`hudPanel/trans_coop4` / `trans_coop3`) and the banner's words; and, once their official art is in, 最终攻势 opens with the merged-LP plate and 隐秘核心 with 隐秘核心已解锁, and the run's end (击败了全部领袖！ / 未能击破隐秘核心 / 模拟中断) shows inside the server's pause before RESULT, never delaying it (`ui/bossPlates.js`); the round's result box at SETTLE (the official 「作战结束」 + 「完美作战！」 / 「生命值减少 −N」 for the viewer's own LP — the line of every period's recordings, §37.404 — after a 联防 the server's charge, `m.public.uniteResult.losses` — with the matching BATTLEOVER sound; none in the boss rounds or for a viewer not in the round; GitHub #235, PR #112); ticker (by broadcast priority, highest first; a leader-damage line plays only in its round and a player's newer one replaces the older, §21.10); toasts; the 协议已失效 dialog when the player's own LP runs out while the team plays on (the project's Modal over the official map, an original pixel face — no sprite exists —, 继续观战 / 离开模拟; `ui/downedPlate.js`); emote wheel; settings (volume, quality, show damage numbers, the optional ammo count)), **Result** (the official settlement flow in the official `settle/*` art, each sprite with a text / CSS fallback, `screens/settle.js`: a radar intro; 个人战报 — the viewer's own outcome (模拟完成 / 模拟中断), rounds, leader medals, the ten lineup slots, bonds, trophies and the level settlement against the official 60 cumulative 卫戍认证 levels (`config.rewards.milestones`) with 每日防卫目标 (`config.rewards.daily`), counted from this device's official records [ASSUMED]; 同盟 — a card per seat, the team's rounds, time and date, the 「非官方」 mark and the `result.tab` plugin slot, 数据详情 = the full report `screens/result.js ResultView` (victory/defeat, rounds, per-player lineup, stats, titles), back to room; a spectator opens on 同盟).

In narrow desktop windows (width ≤ 900 px, height > 520 px), the hub's simulation descriptions wrap in full; both
reserve at least two lines to keep the cards aligned ([ASSUMED] layout, §35.60). Phones keep the short descriptions
specified above.

**Data readiness.** `data.js useData` subscribes and starts its loads, then schedules a render to re-read their
statuses: a warm-up that settles between the initial render and the subscription must not leave a resumed match on
正在载入模拟数据… (§35.59). Later settlements notify the same subscription.
S.W.E.E.P. also waits for the selected official version to match the checked set on the page: settled files can still
belong to the previous version while the new set downloads. During that interval it shows 正在读取报告…; a failed
version check shows 版本数据校验失败 and 重试 (§35.112).

**S.W.E.E.P. animation independence (§35.113).** The report, enemy codex, their detail panels and their Modal veils
show content immediately, with no opacity entry animation. Paused or disabled animations must leave the report,
its loading/error state, all tiles and newly selected details visible. Ready-data notifications keep the mounted
report and detail nodes; an ordinary update must not restart entry effects. Nothing in the report loops: the mist is
still, because an endless transform animation kept the mist, the survey lines, the body and the right column on GPU
layers of their own, and at a phone's pixel density those tiles outran the GPU tile memory (blank bands with a sharp
edge). While the report is open the lobby under it is not drawn (a full-screen cover, next paragraph). Reduced motion
stops the tile hover transitions. Other screens' entry effects are inventoried in §35.113; this fix changes only
S.W.E.E.P.

**Overlays and GPU tile memory (§37.413).** A phone or tablet gives the page a fixed budget of GPU tile memory (Chrome
on Android: at most 256 MB, less under memory pressure, and the same for a tablet's 2.3× the pixels of a phone); a
composited layer that gets no tiles stays blank or flickers while the DOM is right. Every overlay registers with
`ui/cover.js`: every Modal through `useModalFocus` (`cover` 'dim' by default; 'full' for a dialog that fills the screen
with an opaque veil — S.W.E.E.P. and its codex, 选择模拟协议, 请选择模拟难度, 选择同盟方式), the theme screen ('full'),
干员调配 and 统计数据 ('full', `useCover`) and 玩法说明 ('dim'). Under the topmost full overlay everything else under
`.app-root` that it covers gets `data-covered` (visibility hidden, no transitions inside; layout and state are kept). While any overlay is
open every endless CSS animation outside the overlays gets `data-held` (animation none — a paused animation keeps its
GPU layer; its transform and opacity are kept inline unless a script owns them) and resumes at the time it was held when
the last overlay closes; JS loops listen (`onCoverChange`: the 盟约 scene holds and its cycle clock waits). While an
overlay is open `.app-root`'s children are watched, so a route screen mounted under it is covered and held at once;
`useModalFocus` reads the focus before it registers and gives it back after the cover is gone. The toasts, the connection banner, the trusted-plugin banner, the floating
version vote and the tooltip layer are never covered (`COVER_KEEP`; a plugin's element can opt in with `data-cover-keep`). The always-on
backdrops stay small: 规程's turning rays are the visible disc only and hold still on touch devices, the 盟约 scene keeps
`will-change` only while it fades (`data-still`), `.app-bg` is not drawn under a screen that paints all of itself (the
lobby, the settlement, a match on the opaque 3D field), and touch devices draw no backdrop blur. `overlay-cover.e2e`
checks covered / held / restored and the layer budgets at 1280×854 × 2.5 with touch.

The room footer's version and difficulty pills share their height, padding, font size and radius, including the
short-screen text rules. The version's Tooltip wrapper carries the footer height so the child's percentage height
resolves correctly. [ASSUMED] The existing book glyph denotes the archived event period, also in the lobby switch
and room settings; the lobby retains its own top-bar sizing (§35.111).

Strategy-draft match information (§35.6): the read-only modal reuses the briefing's announced leader,
battlefield and special enemy blocks alongside the existing bonds and banned operators. Its body scrolls within
the viewport while the close button and turn status stay in view. The selected strategy is preserved, the turn
countdown keeps running, and a turn change closes the dialog. Background strategy controls become available
again after closing; the modal interaction is unchanged.

Settlement layout (§35.1, #745): preserve #698's official art and positions. Both translated outcome headings fit
inside bounded boxes; button backgrounds/inset decoration are missing-or-failed-sprite fallbacks only (keyboard
focus remains visible). Each of the two equipment slots constrains its icon with `object-fit: contain`.
The 下一步 button maps the face of its 297×86 art (rows 1–68, columns 1–268) onto its box; label and icon use layout rem, with the label registered as a text-size exception (§35.94).
[ASSUMED] Browser title budgets and uniform shrinking accommodate translation and text-size expansion; they are
not measurements of the official client.

盟约栏支持「收起／展开盟约」（GitHub #142）：收起时隐藏完整列表并关闭由列表打开的浮层，让原图标区域的指针事件到达棋盘，只保留至少 44×44 CSS px 的恢复按钮。折叠状态在本局阶段变化、观看队友时保留；展开后仍按当前观看对象显示最新盟约。按钮支持 Enter / Space，聚焦按钮时 Space 不触发准备或暂停。

A bond the mode never activates (标准: official `inactiveBondIdList`) reads 本局禁用 on shop / reward cards (struck through), detail chips and the popup — no 在场 count, no 当前效果 (§21.7); a strategy built around one carries a 本局禁用 tag and note in the strategy draft and stays selectable (bands.json `bondIds`, §21.26).

Banned operators are shown under greyed bonds only (drawn or never activated). 规程 bans through the cores alone (§37.211: every core
grey, whatever the add-ons), so in a co-op match nearly every lit add-on has banned members; the official briefing still marks no lit
bond (recording BV1hmWL6fEmQ). `matchInfoModel` counts banned members for greyed bonds only (`perBond`): a lit disc in the briefing's
rows is its plain name with no list beside it and no ring, the 本局禁用干员 groups are greyed bonds, and the in-game 本局信息 tab lists the
greyed bonds with their counts. The flat banned list and the bond card (no banned members) are unchanged (§37.396).

The 规程 briefing's solo core groups stay switchable through INFO_CHECK (§37.408, `MatchBondGroups({ choosing })`: the active
group in the official teal box with its bar and ACTIVATED, the other one a switch over the whole group). Its map preview
(`ui/stagePreview.js`, `ui/stageThumb.js`) draws the field the match's prep view draws: a 规程 stage's own player piece
(`stagePreviewField` → `render/arenaView.js arenaField(stage, 'normal')`, with the scene piece — the only stage a pieces scene
is drawn for), so the thumbnail is the real map from the prep camera and the cell drawing shows the road with the enemy pen
beside it (`stagePreviewCrop`: rows 7–12, columns 0 to the pen's end), not the composed 19×21 stage (§37.410).

The strategy draft enables skip only on the viewer's turn, with quota left and another unpicked player to pass to.
The order list retains finished players for display; they do not keep the last player's skip button enabled.

Interactions (research 09 §1.2 / §5, which supersede the first draft): shop card, upgrade and 机变 card are two-tap (select → confirm, §18.2) — a tap anywhere on the card, its confirm strip included, is the card's tap (shop cards have no ⓘ corner; the armed bar sits above the detail card; a shop card that cannot be bought right now opens its detail on tap, §20.7); a press / drop goes by the tile under the pointer (§18.1) — in prep a press, long press, hover or drag start on an EMPTY tile (no piece, map character, leader, pen figure or standing stage prop: crate, turret, blower, cannon) falls back to the operator / summon whose drawn body is there (feet to head line, ±0.38 tile; `render/pick.js pickPrep`, GitHub #138, §37.533); a drop is always the tile's; drag bench↔board — over a legal tile the dragged unit stands on it, as in the official deploy drag, held under the pointer elsewhere (§27.62); a legal board drop (also onto the piece's own tile) opens the 4-direction deploy wheel (swipe UP/RIGHT/DOWN/LEFT with the rotated range striped orange; release in the centre, ✕ 点击取消 or Esc cancels); tap a unit's tile ⇒ underframe with **出售 +N** (and **撤退** on the board; items/Arts in the hand / temp: **销毁** — equipped items are locked, §6.2) plus its rotated range — the range follows the open detail card (`screens/game/range.js inspectRange`, GitHub PR #281): an own board piece in prep, and in battle or on a scouted board any ally operator / summon on the field with its current range (the live stats' `range` and `dir`, the snapshot's tile), never an enemy or a bench unit (UnitInfo `area` hand / temp); drag, the wheel and the pen hide it; no drag-to-sell; drag an item onto a unit's tile ⇒ equip that unit (both slots used ⇒ the replace dialog `ui/equipReplace.js` shows the incoming and the two equipped items; the player picks the one to replace — it is destroyed — `g.equip replaceUid`; cancel changes nothing); Arts are dropped on a tile and get the direction step; right-click or long-press ⇒ detail (or a tap on a shop card while the bar is locked); keyboard shortcuts — the defaults, which each player rebinds in 设置 → 快捷键 (`ui/gameLogic/shortcuts.js`, saved with the settings; §25.15) — `W` buy the hovered shop card directly (operators and items, no click; empty/sold slots and reward choices do nothing; existing funds/bench checks apply; §32.14.22), `R` refresh, `F` freeze, `D` level-up, `Q` retreat / `X` sell the selected own operator, or the operator under the pointer when nothing is selected (selection takes priority even over a different hovered piece; no selection or valid hovered operator means no action; board operators can retreat; board, bench and temporary-bench operators can be sold; selected items and summons do nothing without falling back to hover; a right-click / long-press on another own piece clears the selection (the field press) and opens that piece's detail, so Q / X then follow the hover; §35.49 supersedes §32.14.22), `Space` ready (in a solo battle: pause / resume, §14 Solo pause); `Esc` closes (fixed); none acts while a text field has the focus or a dialog is open, nor while spectating, eliminated, watching another board, or on AI autopilot (暂离 or the server's autoplay). While a promotion reward or a special refresh replaces the shop row, W buys only a visible shop card and never a hidden slot or a reward card (§32.14.22). All actions optimistic-free: UI waits for server state (latency is small).

The owner's `prepMapChars` (外勤医疗's 预备干员-医疗, or another displayed map-character variant) are read-only
preparation views: tapping one opens its existing operator-style detail card and highlights its attack range from
its board-space position and facing, including on a mirrored boss half. They cannot be dragged, sold or retreated
from this preview. The inspection affordance does not make the preview a combat unit; the battle sim still creates
the selected variant at battle start (§30.22). A standing “模拟宝藏” (`enemy_9038_achest`) is the same kind of
read-only prep unit, in board coordinates, and that tile is not a legal deploy target.

Audio: autochess BGM per phase, UI SFX (buy/sell/refresh/level/merge/ready/timer), a prep piece's landing sound (its battle deploy sound, once per landing, in landing voices of its own that take over the oldest, §31.8), per-unit attack/hit SFX (throttled; an impact plays for a hostile attack's phys / arts / true damage only, never an operator's skill-mode file for a normal attack; each bank's own instance limit, pitch and delay — §34.25; a skill cue that reaches the client before its unit — the sim emits a deploy-tick cast ahead of the unit's `['spawn']` — is held and sounds once when the unit is tracked, `AudioManager.pendingSkill`, GitHub PR #292 by @LimitlessHPPK; entering a field late hands the sound the buffered `spawn` tuples only, `screens/game/early.js audioEarly`, so no old death, deploy or cast replays), boss music in R14/15. While the music is silent — muted, or the BGM volume at 0 — no BGM is downloaded: the track the screen wants is remembered, a different one still playing stops, and the wanted track is fetched once the music is audible again (`AudioManager.bgmSilent`; about 14 MB a match for a player who turned the music off).

A season's own table is `audio.seasons[<season>]` (docs/ASSETS.md "BGM"). A sub-version whose official `bgmEvent` banks differ from that season is `audio.seasons[<version id>]` (规程 3.1.1 `act3autochess@V3_1_1` and 3.1.2 `act3autochess@V3_1_2`). `musicSeason` returns that id only when the loaded manifest has the table, otherwise the season, so an older manifest keeps the season keys. Resolution looks up the id, then the season, then the top-level 第二期 chain (`seasonSlot`). A boss the version-id table does not name does not borrow the season's other boss. 联防 with `unite: null` (第一期: escaped levels name no `bgmEvent`) keeps that round's 开战 track [ASSUMED]. Title, lobby, room, replay and settlement still choose the version by the same route branches (`musicVersion`). The lobby bank stays the activity's `sys.ON_ACTIVITY_LOADED.<season>` even for an id key.

---

## 13. Local-client art (optional, host-side)

Title-screen asset download (downstream request, 2026-10-14, PR #628): **下载资源管理 → 下载素材** explicitly predownloads the server's
manifest-listed models, textures, selected dubs, other audio and optional local art — in a secure context into the import's Cache Storage
(served by `public/sw.js`, counted ready by later checks; GitHub #725: the HTTP cache is too small for a whole art set),
else into the browser's HTTP cache, with a note that a reload may download again. Show file progress,
bytes read, pause/resume and failed-file retry. Do not mark completion until every listed response is fully read;
missing server files remain visible failures. Closing the dialog pauses the queue. Cache eviction and refreshes
do not retain a permanent completion flag. The same dialog can import a local folder or zip. Only bytes whose
SHA-256 matches the served manifest are kept (a Spine model only as a whole group). They are stored in Cache
Storage and served by `public/sw.js` for hashed `/assets/`, `/fonts/` and `/media/` URLs alone. Import requires
HTTPS or localhost. Files already imported are not requested again. See [ASSETS.md](../ASSETS.md#player-initiated-predownload).

`tools/local-extract/extract.py` (Python: UnityPy + lz4 + Pillow; decodes Arknights' custom **LZ4AK** bundle compression via `aklz4.py`) extracts the art the web download does not include (some of it, most official HUD sprites among it, is on the public mirror too — §22.5) from a locally installed client (CrossOver Windows build or PlayCover iOS build) into `public/assets/local/**` and writes `data/local-assets.json` (`{ groups: { '<subdir>': { name: { path, w, h, kind } } } }`). Everything here is **optional**: clients must render correctly when the file or any entry is missing (fall back to the web assets / procedural art). The emotes and the guide pages below are on the public mirror too (§22.5): fetch-assets downloads them (data/assets.json `ui['emoticon/<dir>/<picId>']`, `ui['guide/<key>']`) and the client shows the local copy first, then that one (`data.js artUrls`); docs/DEPLOY.md §6 lists what still needs the client.
- `map/autochess/TX_autochessi_*` — the real autochess board atlas (`_D` diffuse 2048² with floor tiles, gold-framed high-ground plates, REINFORCEMENTS bench pads, EQUIPMENTS pads, crates, gates; `_N/_M/_E` normal/mask/emission; `common_D` device icons; `BG` backdrop). `map/autochesssand/*` — the textures and materials of the sand theme (the theme of nine of the eleven battlefield scenes, §15).
- `scene/<stageId>/` and `scene/tex/` — the official scene of a battlefield (§15 "Official battlefield scenes", DESIGN §30.21): `scene.json` (materials, key light, chunk records), `scene.bin` (the meshes in board space), the lightmap pages `lm<i>`, the reflection atlas `env`, and the materials' albedo, normal, metallic-gloss and emission textures shared by the scenes. Normal, metallic-gloss and emission WebP copies are lossless (emission is exported only when `_EMISSION` is on); albedo and lightmaps stay lossy. `env` stays PNG. Read from the scene bundles `scenes/activities/<season>/level_<stage>/…`, which the client carries only while the season runs: `extract.py --only scene` takes them from the client or from `--scenes <dir>` / `.cache/official-scenes/*` (`tools/local-extract/fetch_scenes.py` downloads them from the official CDN's in-season version). The 0.2.5 full release zip includes the extracted files when the maintainer extracted them before packaging; a lite zip and a source install may fetch and extract them (`node tools/setup.mjs --scenes`). The repository never stores the bundles or the extracted files.
- `ui/{common,battle,outer}/*` — every sprite of the three official autochess UI bundles (tier chips I–VI, bond disc rings, frames, banners, HUD pieces, badges, backgrounds, mode art).
- `emoticon/<dir>/<picId>.png` — the 36 official battle emotes, 6 themes (`shared/constants.js → EMOTE_THEMES / EMOTES`, `emoteArtPath`; data/emotes.json); also downloaded from the mirror (§22.5).
- `guide/autochess_{home,shop,handbook}_N.png` — the 19 official tutorial pages; stored squashed to 1024² — **display at 16:9** (the mirror copies too, §22.5). `extract.py` writes a WebP copy (lossy, quality 90) beside each page and the manifest lists the copy (`GUIDE_WEBP_MODE`; 25.6 MB → 4.2 MB); the viewer preloads only the next page (`ui/guide.js guidePreloadUrl`), not the previous one too.
- `projectiles/*` — battle projectile sprites.
- `spine/enemy/<id>/` — enemy models no web dump carries (灼热 / 炽焰源石虫, `extract.py ENEMY_SPINES`): manifest `enemies[id].spineLocal` (metadata from the committed `tools/assets/local-enemy-spines.json`); drawn instead of the tinted web alias when every file is listed (§21.14).
- `spine/token/<id>/` — token (summon) models no web dump carries (40: most 自选 summons, 凯瑟琳's 爬行号·防护单元, 凛御银灰's 风雪之眼; `extract.py TOKEN_SPINES`, the Front renderer's skeleton of each battle token prefab): manifest `tokens[id].spineLocal` (metadata from the committed `tools/assets/local-token-spines.json`); drawn instead of the avatar diamond when every file is listed (docs/ASSETS.md "Token models from the local client").
- `module/<TYPE>` — the official module (uniequip) TYPE icons (white glyphs; keys are the client's mixed-case file names, e.g. `PRI-X`, `mar-x`, `isw-a`), matched **case-insensitively** against a ModuleRecord's `typeName` by `assetUrls.moduleTypeIconUrl(local, typeName)` (Greek type letters map to the file's Latin letter: `ISW-α` → `isw-a`) — shown on the 干员调配 module cards / module info, the detail panel's 模组 row and the shop card's module tag; lettered tiles / type text without them.

---

## 15. Official 3D board scene (v2 visual target)

Findings (2026-09-28): 卫戍协议 levels have no scene bundle (`mapId` null; the official hot-update list contains none). The client **builds the board at runtime** from the stage grid using the map theme `arts/maps/map_autochess` (materials `MT_autochess` (albedo `TX_autochessi_D` 2048², normal `_N`, metallic/gloss `_M`, emission `_E`), `MT_autochess_common` (`common_D/_E`: device/gate icons), `MT_autochess_Transparent` (`Transparent_D/N/M/E`), `MT_autochessi_BG` (`TX_autochessi_BG`)), the background meshes `arts/maps/map_autochess/bkg_mesh.ab` (`S_Background_common`, `S_Background_shadow`) and `arts/maps/common/meshes/s_background_common.ab`, device meshes (`s_common_box_01` crate, `s_wind_device` blower, …), plus the standard gate/objective effects. The level's `options.configBlackBoard` carries the official camera framing (`default_pos_x/y`, `default_size`, `enemy_pos_x/y`, …).

Correction (2026-10-11, GitHub #532; PR #533 by @andrew05060414): the first finding above was made off season and is wrong. While a season runs, the official hot-update list carries **one prebuilt scene per battlefield** — `scenes/activities/act1autochess/level_act1autochess_m01…m07` and `scenes/activities/act2autochess/level_act2autochess_m01…m04` (each with `…/lightingdata.ab` and `…_lighting_settings.ab`; Android versions `25-11-21-15-21-44_ee1197`, `26-03-13-06-11-47_14fb99`, `26-04-13-12-31-42_e9b560`); the lists of 2026-09-13 and 2026-10-08 have none, and no 卫戍协议 level data either. The asset index of those versions (`<hash>.idx`: each bundle's dependencies) gives each scene's art: act1 m01–m07 and act2 m02 / m04 depend on `arts/maps/map_autochesssand` (m05 and act2 m04 also on `map_doss_shore`), act2 m01 on `map_lakegarden` + `map_syracuse_metro`, act2 m03 on `map_kxmr` + `map_lm_center`. **No battlefield scene depends on `arts/maps/map_autochess`** (the metal theme the procedural board below draws; in the current client the 矢量突破 scenes `act3break` use it). A scene holds the logic tiles (`(row,col)#tileKey` at anchor-local (col, row, −height), high ground 0.4), the art under `GraphicHolder` (static parts merged into "Combined Mesh (root: scene)" objects, lightmapped: Shadowmask mode, one directional key light), and three sub-graphics `HIDDEN@1…3` (`MapSubGraphicHolder`) that the game switches on: the left normal field, the right normal field and the boss field — the areas of `layout.js AREAS`.

Official battlefield scenes (`board3d/load.js loadScenePack`, `scene.js setScenePack`, `materials.js sceneMaterial`): when `data/local-assets.json` lists `scene/<stageId>`, the 3D board draws that scene instead of the procedural tiles, cliffs and background plane; the devices, gate / objective boxes, field edges and terrain overlays stay as below, and so do the device slabs — 射击台, 特制水上平台, 封印的地面 (`layout.js buckets.raised`, their sides reaching 0.08 under the scene's ground): they are runtime devices the scenes do not contain, while the scenes do model the 'h' high ground (act2 m01 / m02), which is not repeated (0.2.6, GitHub #569). The 射击台 is drawn as the official model on both boards when the local art has it (0.3.0, round 40, DESIGN §32.14.10): `trap_1106_achplat` of the 卫戍协议 device bundle `arts/maps/common/trap/trap_110.ab` (extracted to `mesh/trap_110`: the mesh at its prefab scale 0.01 — 1.05 tiles square, 0.465 high — its texture and its material), lit by `materials.js trapMaterial` (`Torappu/Scene/Trap/Shadow`: albedo × (`_Ambient` 0.895 + `_Diffuse` 0.197 · N·L) in display values, with an official scene's own key light; **[ASSUMED]** the formula, from the material's parameters, and no realtime shadow on the model); units stand on its top (`style.js TILE_H.platform` 0.465, on the 2D board too); without the model the slab of that height stays. The base part is always drawn; a `HIDDEN@n` part is drawn when its centre lies in one of the built areas. Chunks of those shown parts that share a material and a lightmap page are one mesh when the area is built (`load.js mergeSceneChunks`); water shares a mesh across pages because its shader has no lightmap. A switched-off part stays out of that mesh. Without the scene (not extracted, a load failure, an unknown `version`) the procedural metal board is drawn as before. The lit materials follow the official GLES program of `Torappu/Scene/StandardRealtimeShadow` (`shaders/standardrealtimeshadow.ab` of the in-season Android version, read 2026-10-12; `materials.js SCENE_LIGHT` has the formula): Unity's mobile Standard BRDF in display (gamma) values — the diffuse colour albedo × 0.779 · (1 − metallic) lit by the lightmap's baked light and by the key light · N·L · the baked shadow mask, the key light's specular highlight, and the reflection of the scene's default reflection cubemap by roughness and Fresnel (from 0.221), with N bent by the normal map, clamped to 1. The client is in gamma colour space: its PlayerSettings give gamma colour space (`m_ActiveColorSpace` 0) and an LDR camera, the scene's key light is Mixed / Shadowmask, and the lightmap pages are RGBM (`m_LightmapFormat` 2), which Unity reads there as 5 · A · RGB. Emission is added after that sum when `_EMISSION` is on and `emissionMap` loaded: `toDisplay(texture(_EmissionMap)) * _EmissionColor.rgb`, the same term at the end of `Torappu/Scene/StandardRealtimeShadow` and `Torappu/Scene/Standard` (Android `26-04-13-12-31-42_e9b560`, the normal set and the cutout set). A map without the keyword (`MT_Syracuse_metro_floor`) stays unlit. Not drawn: the units' realtime shadow map (`_ShadowStrength` scales only that one; the baked shadow is used whole), the vertex-colour blend (`_HG_VERTEX_COLOR_BLEND_ON`; **[ASSUMED]** read as a tile buried in sand that the client uncovers at run time by a rule not found yet — drawn as the program writes it, it covers every patterned tile of the field), the sky box, the map effects (`mapeff_*`) and the post-processing profile are not drawn. A chunk whose group is `inactive` — a GameObject the client saved disabled and that no MapSubGraphicHolder turns on (fog_1 / fog_2, the ±30 quads at the origin a later extract names `mapeff_survival_shadow_*`) — is never drawn, on the boss field as on the others (GitHub #918; **[ASSUMED]** the battle never enables that object for a phase); a `HIDDEN@n` part still follows the field. Water is described below (0.3.0, GitHub #549; DESIGN §32.14.6); crates cast no shadow on a scene. `SCENE_LIGHT` `direct` 1 and `indirect` 1 are the scene's own light values (no tuning); `scenes.py decode_rgbm` writes the pages as 5 · A · RGB / `lightRange` (3.0) and marks scene.json `lightEncoding: 'gamma'`; **[ASSUMED]** a scene extracted before that (no `lightEncoding`: pages in the earlier linear reading, range 8) still draws through an approximate read-back in the shader (`SCENE_LM_V1`: within a few percent, bright), exact only after it is extracted again. Correction (2026-10-12, DESIGN §32.14.2): 0.2.5 added the two terms in linear light with gains 0.8 / 0.4 tuned by eye, which came out about half as bright as the client; 0.2.6 set both gains to 1, still in linear light (GitHub #549, PR #554 by @xcdoge); the sum is now made in display values as the client does. Measured against 0.2.5 (sand of 战场 act2autochess_m02: 97 against the client's ≈ 183 of 255; with the client's sum 196, and 170 under the focus falloff kept below). `scenes.py` writes each scene's default reflection cubemap decoded as the atlas `env.png` (scene.json `env`: size, mips, range; RGBM read as 5 · A · RGB × the scene's reflection intensity, the client's own pre-filtered mips) and the materials' normal (`normal_rgb`, lossless WebP), metallic-gloss (lossless WebP) and, only when `_EMISSION` is on, emission map (lossless WebP, like the normal and metallic-gloss maps) to `scene/tex`; **[ASSUMED]** the tangent frame comes from screen-space derivatives, t along +u and b along +v, the bump's sign not checked against the client surface by surface (scene.bin has no tangents). A scene extracted before the atlas (no `env`) draws the plain sum albedo × (lightmap + key light · N·L · shadow), within about 10 % of the full formula. Measured on act2autochess_m02 (prep camera, 0–255; the client's screenshot in brackets, another framing): light stone tiles 186 (186), planks 203 (206), sand outside the field 164 under the focus falloff kept below (183). **[ASSUMED]** `SCENE_LIGHT.ambient` 0.5 (a mesh without a lightmap page); one reflection cubemap per scene, chosen at the board's anchor — the baked cubemap of the ReflectionProbe whose box holds the board at the probe's intensity (act2autochess_m01 / m03), else the scene's default reflection (scene.json `env.source`); a renderer outside the probe's box and the blend at its edge are not reproduced. The vertex-colour blend is, in that program, `mix(albedo, _BlendColor, smoothstep(_BlendRangeCtrl.x, _BlendRangeCtrl.y, colour.r) · _BlendStrength)` with the geometric normal — a tile buried in sand; it is not drawn because the meshes carry colour.r = 1 on tiles the client shows uncovered (which tiles the client uncovers, and when, is not known yet); the focus falloff outside the lit field rect also dims the scene (`uFocusDim` 0.72) — the client shows no such falloff, the owner chose to keep it (2026-10-12). Owner decision (2026-10-12): these extracted files belong to the 0.2.5 asset pack and may ship in the full release zip; a lite package or a source install may download and extract them on that machine. Missing extractor dependencies keep the metal board. The repository still never stores the official files.

**[ASSUMED]** Source-scene correction (maintainer decision, 2026-10-17; GitHub #684, DESIGN §34.24): extractor
version 4 drops only complete duplicate renderers, keeping the normal lightmap bake. Compare all submeshes,
oriented triangles, UV0, extra UV channels, colours, materials/textures and lightmap-independent renderer state;
world transforms, positions, normals and tangents must agree within an absolute `1e-6` float32-bake tolerance. Partial overlaps stay. A keeper
must cover the removed renderer's visibility (the same group or the always-visible base), so a lone hidden object
and separately switched groups remain. Prefer non-collapsed lightmap UVs, then base visibility, then static baking,
then the lower renderer id. Existing extracted scenes require re-extraction; mesh format version stays 1.

规程 arena (DESIGN §37.266): a 规程 level is one 36×55 arena — four player blocks (`sub_01`, 7×20), the 联防 board
(`sub_02`, 6×21) and two boss fields with their pens (`sub_03`, 13×21) — that the sim keeps composing into 盟约's 19×21
stage (`tools/versions/layouts.mjs composeRegulationStage`). The build also writes the arena itself (`stages.json`
`arena`, DATA §12; `regulationArena`), and extractor version 5 writes the three prefabs whole, one group each
(`regulation_scenes.py`, scene.json `layout: 'pieces'`). The client draws the one piece a view shows
(`render/arenaView.js arenaField`): the prep and normal cameras a player block (hand row 7, equipment row 8, the road
rows 9–12 cols 0–10 — the sim's cells, tile for tile — and its preview pen **beside the road**, rows 8–12 cols 12–18),
联防 the `sub_02` board (rows 8–13), the boss, hidden and Final Assault prep cameras a boss field (rows 0–12, its pen
rows 7–11 cols 7–13). Outside the piece the grid is void; the arena devices standing on the piece move with it and keep
the stats of the stage's device of the same key; `config.enemy_place_rect` becomes the piece's pen rect, so
`render/pen.js` lays the preview out there and the pen camera fits it. `board3d/scene.js` draws only that piece's group,
shifted to its rows; a pieces scene with the composed stage, or a stage that names a piece with an older cut scene, falls
back to the procedural board. The view's field switches when the camera's kind does, except the pen detour: it keeps the originating
normal or boss piece and its pen rectangle, including a stage refresh while the pen is open. Returning restores the
remembered framing, side and shop state. **[ASSUMED]** seat s draws the
block whose `ownerSeat` is s (the blocks are the same piece; the renderer passes no seat, so the first block); the key
light is `sub_01`'s; the pen camera is fitted to the pen rect instead of the official `enemy_camera_param`.

盐坨子炮 (MAP10) opens its prep card from the model or the tile underneath. Hit testing uses the rendered
mesh on the 3D board and the rendered box on the 2D board. Only the primary button opens it, and a unit on the
same press wins (one standing on the tile; a body merely drawn over it does not, §37.533). The cannon reports its stage tile directly, including the row-6 mounts outside the Boss prep
deployment grid.

阻隔工事 (`trap_1105_accrate`, renderer `crate`; 0.3.1, GitHub #663, DESIGN §34.7): static prep crates and
battle DeviceViews use the client's own 636-vertex / 344-triangle model and `TX_trap_1105_accrate`, extracted under
`mesh/trap_110`, with its authored UVs. The battle prefab's identity parents, model rotation −90° about X and scale
0.01 map the OBJ to board coordinates (−x, z, y) × 0.01; the authored pivot stays, footprint ≈ 1.013 × 1.019 tiles,
base 0.00175 and top 0.83772. `trapMaterial` uses `MT_trap_1105_accrate` (`Torappu/Scene/Trap/Shadow`, `_Ambient`
0.809, `_Diffuse` 0.271), the active scene's key light and the existing focus falloff. **[ASSUMED]** the shader formula
and omitted realtime shadows are the same approximation as 射击台 above; the client's separate sprite shadow is not
reproduced. Battle crates retain the existing shrinking / opacity death fade and have independent opacity uniforms;
their HP bars use the actual model height plus the existing 0.35 offset. A board-mode switch changes the dimensions
and HUD height on the same frame. Without the mesh, normals, UVs or texture, crates keep the old `s_common_box_01`
box with projected atlas UVs and `mat.board` (procedural box if that mesh is missing too). Mounds always retain that
old box. The 2D board keeps its atlas crops and 0.84 × 0.74 device box; `boxProjectUV` and the atlas rects remain.

Water (`materials.js waterMaterial`, `applyWaterMaterial`; issue #549, idea from PR #555): the board's water tiles
and the official scene's **StylizedWater surfaces use one shader**, with the active map's own deep/shallow colours,
normal tiling/strength and two scroll speeds, sun direction, glossiness, caustics and colour/sky intensity.
`load.js sceneWaterInfo` picks a surface by shader ending `/StylizedWater`, then material name `_water<digits>`;
a valid explicit `scene.json waterMaterial` wins. **[ASSUMED]** when there are multiple surfaces the board uses the
first matching shader record; scene meshes retain their individual records (including the yellow-green `water2`
in act1 m05 / act2 m04). `DynamicWaterTile` is a platform decal, not a surface: it cannot select the board water and
keeps its previous approximation. Only an active, successfully built scene changes the board water; preloading,
switching, replacing or removing packs cannot leave another stage's colours or a disposed reflection on it.
Missing records restore `WATER_DEFAULTS` (the procedural board's appearance); missing fields within a record use
`SCENE_WATER_DEFAULTS` (the extracted `MT_AutochessSand_water` values).

Water uses #571's colour convention: water colour, reflection, highlights and caustics combine in **display/Gamma
values**, clamp to 1, then exact sRGB `toLinear`, the existing linear focus falloff, and `<colorspace_fragment>`.
The scene's decoded reflection cube is shared with its lit materials, sampled with the actual camera reflection
and board z negated (`rd.x, rd.y, -rd.z`), multiplied by `env.range`; only a missing cube uses a two-stop sky
gradient. **[ASSUMED]** the scene cube stands in for the water's `_Skybox`; `WATER_TUNING` uses sky/specular/caustics
gains **0.15 / 0.6 / 0.2 with a cube**, **0.22 / 1.6 / 0.35 without**, with alpha lift **0.2**. These are provisional
values for screenshot review: reflection replaces a fraction of the base, rather than adding another sky, and the
smaller gains with a cube limit repeated brightening. Also **[ASSUMED]**: glossiness ×128 (minimum 2) as a Phong
exponent; wet blend `0.08 + 0.2 N·L` instead of shore depth; caustics tint `(0.55,0.85,0.9)` and distortion `0.08`;
specular tint `(0.5,0.6,0.65)`; display-space gradient `(0.10,0.12,0.15)` → `(0.30,0.36,0.44)`;
roughness mip curve `r(1.7−0.7r) × (mips−1)` (missing mip count: 7 levels); `_SunDir` interpreted as toward the sun
in the scene's Unity frame, with z negated into board space. The board's normal/caustics maps are reused and can
fall back independently; water-specific flow distortion, `_SkyCurvatureMask`, `_CausticCtrl`, foam and the separate
sun-disc controls are not reproduced. **[ASSUMED]** procedural defaults encode the old deep/shallow RGB as sRGB,
with caustics tint `(0.28,0.25,0.23)` and specular tint `(0.8,0.65,0.6)` approximating the old display output; they
retain the old tiling, scrolling, sun, fixed view, wet blend, exponent 40 and opacity 0.9, with no sky contribution.
Browser screenshot acceptance, including highlights and both water records, remains necessary; these are not a
claim of matching the official StylizedWater formula.

Target: a **real 3D board layer** rendered with three.js (vendored ESM, no CDN) underneath the existing Pixi layer:
- Geometry generated from `data/stages.json` like the official builder: LOW tiles = top quads; HIGH tiles = raised blocks with side walls; forbidden/void, fences, gates (red), objective (blue), hand/temp pads, special terrain; UVs mapped onto the official atlas regions (reuse/extend `public/assets/local/map/autochess/tiles.json`); normal + emission + metallic maps; lighting tuned to match official screenshots (key directional light, ambient/hemisphere, soft contact shadows); official background meshes & texture; device meshes (OBJ exported by `tools/local-extract`) with their textures; animated gate/objective effects.
- One camera model drives both layers: `public/js/render/projection.js` keeps its public API (`worldToScreen`, `screenToWorld`/tile picking, presets, transitions) but derives it from a three.js `PerspectiveCamera` initialised from the official configBlackBoard framing, so Spine units, FX, drag/drop and hit-testing stay aligned with the 3D board.
- Must degrade gracefully: when local-client art or WebGL2 features are missing, fall back to the current 2D atlas board; keep 60 fps (static geometry merged into few draw calls; textures mipmapped; DPR-aware).
- Implemented (`public/js/render/board3d/*`, `render/app.js`): three.js is downloaded only when the local-art manifest lists the board atlas; the built 3D area, the drawn 2D rows and the lit rect follow `viewKind(kind, {rect})` (the field the camera actually shows: a 'prep' camera on rows ≤ 6 = `bossPrep`); the background plane is extended with mirrored copies and the clear colour matches the fog (no visible edge at any aspect); battle crates live in their own group (survive scene rebuilds) and follow the board mode (`switchableBox`: 3D mesh ⇄ 2D box on a mode switch or a lost WebGL context); quality 'low' drops shadows; `?board=2d|3d` overrides. The direction wheel's range stripes sit between the board canvas and the unit canvas.
- Done: Final Assault / Hidden Core prep takes place on your own half of the boss field (research 09 §1.2): pieces shown at boss-field positions (row − 7; right-hand player mirrored col → 20 − col, RIGHT ↔ LEFT), drop targets and wheel directions mapped back to board coordinates (`prepCamera` → `bossPrep` in public/js/ui/gameLogic.js; covered by the playtest2 browser tests). A scout of such a board (`m.field` prep of a boss round) comes in boss-field coordinates with the player's `side` and is framed the same way, the leader standing at its spawn (0.2.0, community report item 55). Both players of a pair are shown together, as in the battle (0.2.0, community report item 51): the partner's board stands on the other half (`m.private.bossMate` units, already in boss-field coordinates: mirrored on the right half, RIGHT ↔ LEFT; read-only `m:<uid>` views of `render/app.js syncMates`), the whole boss field is lit, a scout carries both halves (`mate`), and the team panel frames the pair's avatars in the official green (`ui/battle bg_team_border` tinted, a plain ring without the local art; `gameLogic teamFrameIds`) from the round's start through the fight.

---

Clipboard exports (`ui/clipboard.js`, §28.3) first use the secure Clipboard API. The textarea fallback for LAN
play stays inside the active modal/guide focus boundary; it copies only after focus and the complete selection
are verified, and cleans up / restores focus on both success and failure. Failure exposes the existing manual-copy UI.


Push/pull slides preserve the target's pre-hit facing through the waiting and moving phases (`keepFacing`, §28.9).
Explicit false and unmarked raw displacements face the travel direction. Normal snapshot facing resumes on landing.
[ASSUMED] unrecorded push sources and reverse-facing hook pulls use the same display rule as the cited examples.
心虚设计师 publishes `b.snap` `face` (±1) while it stands (#869, §35.108). The model uses that sign when it is not
sliding, so a block — which freezes velocity — still turns it with the front cut. The nine-field tuple is unchanged.

### Local preferences and recovery (§28.14, §28.18–20)

Settings uses six categories: interface, audio, battle display, controls, appearance, and resources/feedback.
The modal keeps a stable size while the navigation and content scroll independently; its 560 px height floor (and the
760 px width) follow the interface-size factor and stay capped by the viewport. Up/Down and Home/End move
between category tabs. Each opening starts at Interface with an empty search. Search matches the actual localized
labels, explanations and English micro labels across all available controls, groups results by category, and lets
players edit those same controls. Matching is literal, case-insensitive and NFKC-normalized; whitespace-separated
words all have to match. Dynamic theme/plugin names and conditional FX availability update the index as rendered
text changes. Empty conditional sections are excluded. Clicking a category clears search; clearing search returns
to the previous category. Escape in a nonempty search field clears it before the next Escape closes the dialog.
Category and search changes preserve mounted sections, including pending theme imports and diagnostics. Hidden
shortcut editors release keyboard capture. Queries and categories last for this opening; saved preferences retain
the existing settings store and localStorage keys.

Setting labels and section captions share regular-weight typography. Language uses the standard label/control row;
screen-fit, theme, shortcut, plugin and resource captions use the same plain heading layout with their actions.

Room seat cards isolate their internal layers so remove-player / AI buttons remain below the top-bar settings
dialog and its backdrop, including after entry animations finish (#888, [0.4.0](../history/0.4.0.md)).

Settings persist `textSize` (sm/md/lg/xl; default sm), `voiceLang` (cn/jp/en/kr; default cn), `voiceNative` (the
本土语言 switch; default false), `voiceOverrides` (charId → cn/jp/en/kr/native; default empty), `prepDeployFold`
(部署时收起商店; false = 关闭, 'partial' = 适度缩小, true = 完全收起, default true; old booleans keep their meaning)
and `ammoEnergyCount`
(显示弹药与能量数量; default false). A saved `ammoCount` or `mysticEnergy` of `true` migrates into `ammoEnergyCount`
on read and is not written back. CSS text uses `--t`;
the layout rem, camera and board geometry stay unchanged. Larger text and translated controls wrap within the settings
modal. The normal roster detail and chosen DIY cards expose each operator's voice preference, shared across that
charId's forms, listing only the dubs this server has and offering a preview. An absent override follows the global
preference, then the own-language dub when the switch is on and the operator has one, then Chinese. A missing line
falls back to the Chinese file of the same name. Changing the global language does not clear per-operator choices.
The title screen's 下载资源管理 → 干员语音 section manages a separate download selection (`sp.pref.voiceDownloads`),
independent of playback and interface language: one row per operator, multiple language checkboxes and preview.
Language checkboxes outside the table select/clear that language for all voiced operators, regardless of search;
partially selected languages show an indeterminate state. Chinese is selected initially; users may select one
or several available dubs per voiced operator. Individual and bulk deselection retain the last available selected
dub. Bulk clear removes a language only where another is selected; the global checkbox becomes indeterminate
when some operators must retain it. Older empty or stale selections resolve to Chinese, else the first available dub. Predownload fetches exactly these selections, without implicit Chinese fallback.
Starting/resuming after a download selection change rebuilds the queue; existing cached files are retained.

The selected-piece underframe uses fixed viewport positioning, matching `tileScreen` client coordinates; screen-fit
insets must not be added again by the HUD containing block (#889, [0.4.0](../history/0.4.0.md)).

异形屏适配 (`ui/screenFit.js`) persists `sp.pref.screenFit` — four whole pixel offsets `{ l, r, t, b }` in ±100 (inward
positive; the settings show each as a 0–100 slider, 50 = 0, 2 px a step) — on this device only. While any offset is
non-zero, `<html data-fit>` with `--fit-l/r/t/b` makes `.app-root` and the full-page panels (统计数据, 干员调配, 玩法说明)
the inset box and computes the layout rem from it (css/devices.css §5); dialogs and toasts keep the whole screen. The
board is sized from its host, and `fieldHost.js hudBands` measures the HUD from the host's top. All zero leaves no
attribute: the page is exactly the unmoved one.
The same preference holds 界面大小 (`ui`, 0.3.2, §35.43; reworked from PR #838): a percentage 75–100 in 5 % steps, 100
by default, set by hand only (no automatic factor, nothing reads visualViewport). Under 100 % `<html>` gets
`--sp-ui` (the fraction); theme.css and devices.css multiply both layout roots by it, so every rem and the HUD bands the
prep cameras keep clear follow. Every `max(<rem>, <N>px)` floor in public/css carries it: a size floor (width, height,
min-*, flex, grid tracks, custom properties) above 32 px as `max(<rem>, 32px, calc(Npx * var(--sp-ui, 1)))`, so a touch
target ≥ 32 px stays ≥ 32 px, one of 32 px or less stays `max(<rem>, Npx)` (it never shrinks); the others as
`calc(Npx * var(--sp-ui, 1))`, except a value that mirrors a size floor (the narrow-touch detail card's bottom above the
⚙ row, sweep's header band), which copies that floor exactly. The readability floors are the exemptions: font-size,
line-height and letter-spacing floors stay px. The size applies at 文字大小 小 only (`effectiveUi`): 中 / 大 / 特大 keep
their 64 / 76 / 88 px `--t` floors and the interface at 100 % (the row is disabled with a note; the stored size returns at
小), since those floors outgrew boxes that shrank; 小's `--t` (1rem, no floor) follows the layout. A drag moves only the
reading; the size applies on release (`pointerup` or `change`). The reading is dropped on `pointercancel` / blur and by
−, + and 重置, and ignored once the stored size changes (Chrome fires no `change` when a drag ends on its start value;
§35.45). A disabled row stores nothing, even on the `pointerup` Chrome still sends it (§35.47). On short screens
(≤ 520 px) the lobby's 选择同盟方式 / 选择模拟协议 column and the protocol brief divide their rem width by --sp-ui and keep
their unscaled size, since the text floors and px paddings inside do not shrink (§35.47). `test/ui/ui-size.test.js`
guards every floor. At 100 % no property is set: the page is the design itself.
Overrides are local listening preferences, absent from room loadouts and their exports.

干员调配's 卡片视图 (`screens/loadout.js` DeckView / DeckCard / TierMark / BondMark / DeckIndex / GroupToggle / DeckChips /
DeckConfirm; PR #811, §35.18; restored after the official 物资调配处 and made the DEFAULT in §37.400) reads
`sp.pref.loadout.view` — `'deck'` or `'list'` (the aligned rows) — kept in this browser by the in-screen switch (筛选 →
显示方式, or the end of the list's filter row); with nothing stored the view follows the 经典界面 setting: the cards, or
the list under 经典界面 (changing that setting clears the stored choice). The layout follows the owner's recording of
规程 (2026-11-30): the deck scrolls sideways in two rows, grouped by the official toggle at the top right — 按等阶 (a group
per tier behind the official `shopLevelSprite/shop_level_tag_N`, its CSS marker without the art; the 甄选干员 cards of the
自选编队 slots close tiers 5 and 6 and open that tab — in 规程 outside 经典界面 each saved pick is its own card in the official
自选 frame and a tier's open slots one + card that opens the tier's official picker, §37.405) or 按盟约 (a group per bond, core first in `identifier` order as the
S.W.E.E.P. 盟约报告, behind a panel with the bond's emblem; an operator stands in the group of each of its bonds); the
choice is `sp.pref.loadout.group`. An index stands at the right from top to bottom: 收起 folds it to a tab
(`sp.pref.loadout.indexFolded`), ALL clears the filter of the deck's order, an entry shows only its tier or bond (the
store's `filters.tier` / `filters.bond`, so 筛选 shows the same), the open 自选 slots badge tiers 5 / 6. At the top left the
official 返回 plate and two blocks after the official 选配助战 / 自选编队: 干员持有 (owned / all; the remake's stand-in list
takes the place of the official support picks) and 自选编队 (filled / all), each opening its tab. A card is the official
one: tier, the normal / elite levels in their pill (taller when 文字大小 needs it) and the 潜能 mark at its left; the
`OperatorImage` portrait (the owner's picture-only outfit, B6) with its branch icon, the official bookmark when 已调整 and the
equipped skill and module at its foot; stars, name and the teal bond discs under it; the skills at its right (up to three,
the equipped one outlined and ticked, a tap equips it through the list rows' handler; the official empty slot after the
last). Measures derive from `--card-h`, which `useCardSize` sets from the deck's height (two rows, at most 3.62rem — the
recording's 362 px at 1920). A card opens `DeckDetail` in a drawer: the official white panel over the deck's left from the top of the overlay (the
bar's two blocks step aside under it) — the 返回 plate, the name under its appellation, the tier, the class and branch
icons, ONE 初始 / 精锐 toggle (the list's skill preview level; the card view opens on 精锐, §37.401) for the stats, the
skills' numbers and the 特性 / 天赋, 攻击范围 and eight stats, then the 卫戍协议 / 技能 / 分支+ tabs (技能 first): the 卫戍协议
trait, 特性 / 天赋 and the bonds with their effects, then the remake's 潜能与练度 / voice / 外观; the skills under the
official 「技能在战斗遇敌时自动触发」; the modules under 「模组在局内晋级为精锐后生效」 — the list's own sections and handlers
on a light palette scoped to the panel (the list keeps its Detail). The panel is `screens/loadoutSections.js DeckPanelView`, shared with the official
自选编队 picker (§37.405), which also draws its NO INFO state (`DeckPanelEmpty`) and the deck hooks of `screens/deckScroll.js`. A card picked while its group still slides in is
brought beside the drawer again once it lands. The official 确认 at the bottom right closes it (确认配置 closes 快速配置, now the elite's modules or the 潜能 / 练度 selects beside every card). On
that tab Esc closes a popover, 快速配置, the drawer, then the overlay, and leaving the tab (干员持有, 自选编队, the 甄选干员 card,
`openLoadout(…, tab)`) closes all three, so one Esc there closes the overlay. While the match's loadout is locked a
「本局已锁定 · 下一局生效」 chip follows the two blocks — said once, not in a note, the sync chip or the drawer. Every official
sprite (`btn_topmenu_back`, `diy_btn`, `assist_btn`, `toggle_bond` / `toggle_level`, `operator_preset`, `potential_bg`,
`icon_equip_non`, `operator_diy`) is drawn through `Img` with a CSS fallback, so an install without the art pack requests
nothing missing; the 返回 button itself draws nothing under `btn_topmenu_back` (the sprite has its own plate and shadow —
a plate behind it showed twice, §37.409), only the fallback (`.lo-back__fallback`) is a dark plate. ⓘ opens 「卡片视图说明」, the remake's own tips (the official tutorial chapter keeps the name 调度手册).
The opening 转场 is the card view's only (maintainer's decision, 2026-10-21): the list keeps its 200 ms `lo-in`, and its
≤1000 px roster / detail toggle replays nothing. [ASSUMED]: sizes and colours eyeballed from the recording at 1920 × 1200,
the bond marker's panel, that an index entry filters (ALL is the lit entry in the recording) rather than scrolls, that the
bookmark marks 已调整, the 潜能 number beside its mark, the 转场 timings, and ONE combined 甄选干员 card per tier where the
official data lists two DIY slots (`charChessDiySlotIdList`). Both views read and write the same loadout store, so the room and
the server see nothing new. Normal / elite level indicators read each form's `status.phase` and `status.level`:
`PromotionIcon` uses the official `elite/elite_0..2` sprites (missing art: `E0` / `E1` / `E2`), never a fixed two-bar
glyph or a phase inferred from shop tier. The tier badge reserves the full square image height above these indicators,
including at every text size and UI scale. Settlement uses the same icon and the resolved chess / stand-in / DIY
record's status; absent records have no phase icon and show `—` for level (§35.18 card-icon review).

Automatic combat screen wake lock restores the official mobile client's screen-awake experience. App requests it
for players and spectators when `isCombatPhase(phase)` holds for a valid ongoing match; an ended/absent room or an
existing result does not qualify. 设置 →「全屏时保持屏幕常亮」 (`fullscreenWakeLock`, default false) is an additional
opt-in for fullscreen on any app screen, persisted in `sp.pref.settings`. One App-level hook owns both reasons, so
overlapping combat and fullscreen keep the same lock. When neither reason holds, on hiding the page or unmounting,
release the lock and cancel a pending gesture retry; returning visible while active requests again. A failed normal
request retries once on the next pointer/touch gesture, and a failed retry stays silent. Late results are released.
The short fullscreen hint links to a tooltip describing HTTPS or a trustworthy local address, Screen Wake Lock API
support, foreground visibility, and possible system restrictions. Hover, keyboard focus, or a tap opens it; outside
input or Escape closes it. Only iOS/iPadOS shows the Low Power Mode caveat; device detection affects this text only.

The title and lobby offer explicit recovery of a previously saved local match seat. `sp.matches` stores bounded name /
room-code metadata indexed by token hash; the existing four-entry `sp.tokens` ring remains the authority. Recovery
rechecks BroadcastChannel claims before selecting the token in memory and reconnecting in the same document.
Only the server's `welcome` (`saveToken`) persists that selection and its first-welcome stamp (`sp.tokenWelcome`,
bound to the token hash). Refreshing or reconnecting the same token preserves that stamp. A tab with a session token
initializes with that token or null, never another recent token, and answers ownership queries during initialization.
An earlier welcome takes precedence; equal stamps prefer an already welcomed live document over a copied session,
then tab id breaks ties. A session token without a stamp still outranks a tentative shared-token selection. A pending
recovery yields when the original owner returns; a later welcomed holder also gives up its local claim and pending
reconnect. `hello.noReplace` prevents tentative recovery from evicting a connected session even if its hello is already
in flight; `hello.claimAt` preserves the earlier-welcome priority for established holders' in-flight reconnects. A stale
welcome never reaches the store or flushes queued game actions. Nickname persistence also waits for welcome, so a
refused recovery can return to the previous identity and nickname. It does not identify players by name or IP.
Without BroadcastChannel it refuses shared recovery. Server restart / expiry clears
obsolete metadata on the next welcome. A spectator never registers a recoverable player seat.

The title and match fullscreen control (`FullscreenButton`) uses the detected native Fullscreen API when the
browser has it. On iOS/iPadOS without element fullscreen, the same button opens translated Safari Home Screen
steps (Share → Add to Home Screen, including “Open as Web App” when that switch is shown). iPhone copy says to
turn the phone sideways; iPad copy, including iPadOS desktop mode, is titled for iPad and does not say to turn
a phone sideways. iOS Chrome and Firefox see the “open in Safari” step. An already standalone window without
native fullscreen hides the control. Wake lock, the rotate hint and the `beforeinstallprompt` install button
are unchanged. [ASSUMED] reusing the fullscreen control as the installation-guidance entry (issue #413).

`manifest.json` enables browser installation. The maintainer's revised decision of 2026-10-10 is to
**沿用 0.2.x 的薄荷绿城堡并精修**: `public/icons/app.svg` keeps the existing three-battlement rook, inset tower
and splayed base in mint `#4ed8af` on dark `#0c0f0e`. Refinement B narrows the tower, balances the battlements,
thins the base and increases breathing room. It has no lettering, gradients or gloss and uses no official art,
logos, icons or fonts.
`tools/export-app-icons.py` exports 192/512 px PNGs for `any` and separate opaque `maskable` icons: the latter scale
only the mark to 87.5%, keeping every foreground pixel inside the central circle of radius 40% of the canvas.
The same master supplies 16/32/48 px PNG / ICO favicons and the 180 px Apple touch icon linked from `index.html`.
These project-owned assets live in `public/icons/` and ship in full and lite packages; ASSETS.md records their provenance.
The install button appears only for a live browser install offer and hides
in standalone/fullscreen windows or after installation. Every offer is consumed before awaiting the prompt, including
cancellation or failure. The install button does not register a service worker and does not make the server available
offline. A separate asset-only worker (`public/sw.js`) may be registered on HTTPS or localhost to serve imported
hashed art from Cache Storage; it does not intercept the page, scripts, `/data/`, `/sim/` or `/ws`. HTTPS or
localhost and browser support still govern installation.

Imported-art index additions and old-version pruning serialize their full read/modify/write operations with the same
origin-wide Web Lock (`sp-imported-assets-v1:index`); the cache name and index JSON format stay unchanged. This prevents
cooperating tabs from losing index updates. It does not lock an import's file writes or cache clearing. A browser
without Web Locks keeps the previous sequential behaviour, without cross-tab serialization (ASSETS.md).

### Waiting-room readiness sound (§37.11)

In a co-op waiting room, an accepted human false-to-true ready transition in `room.state` plays `sfx.ui.ready` on
every connected room member's client, including the sender and spectators. It uses the same manifest key as
`g.infoReady` in the briefing and respects each listener's mute/SFX volume and browser audio unlock. Cancelling and
readying again plays it again with no time-based cooldown. Initial room snapshots, reconnect restoration,
repeated states, cancellation, new seats/AI additions and match start/end do not
replay it. No protocol or match-ready sound changes. [ASSUMED] This shared-room feedback policy follows the
2026-10-25 player report; no official multiplayer recording was independently checked.

### Skill-mode sound and delayed models (§28.17, §28.22)

The audio manifest can carry `attacks` / `hits` plus independent `attackMix` / `hitMix` by skill index. Only an active
skill uses a mode bank. The slot is the skill that switches to that attack mode (§34.3), not the `_d` / `_h` / `_s`
letter on the file. An unclaimed mode named exactly `S<n>` is skill n [ASSUMED]; a mode another skill links is not taken. Impacts remember the mode at the time of the attack; an end event cancels a queued start for
an unknown unit, and a late-join snapshot restores the current mode. A mode without a bank falls back to its normal
sound. A selected mode with no mix uses its own default volume/probability, not the ordinary bank's mix.

Attack / hit playback follows `excel/audio_data.json soundFXBanks` (§34.25, GitHub #680):
`audio.sfx.pools` retains each selected bank's `maxSoundAllowed` / `popOldest` and each candidate file's
`minPitch` / `maxPitch` / `delay` (seconds). Unit `pools` and per-skill `attackPools` / `hitPools` identify the bank.
A full pool with `popOldest: true` stops its oldest instance for the new one; otherwise the new sound is dropped.
Aliases share their target bank's pool; distinct banks using one file keep separate limits. Pitch is drawn uniformly
within the played file's own range with client-only randomness ([ASSUMED] uniform distribution); playback starts after its own delay on the audio clock.
The maintainer chose 0.3.1 for this change (reply draft A). [ASSUMED] The remake retains its global 8-voice budget,
160 ms per-unit/role cooldown and 45 ms per-URL gap at playback admission to guard high game speeds. Decoding and
delayed requests reserve no playing slots: admission and takeover happen only when the file's delay has elapsed
after decoding, on the audio clock (a suspended context does not consume that delay). This keeps a sustained stream
audible even when attacks arrive faster than the delay; Chen's official attack bank has cap 2, takeover and delay 0.6 s.
[ASSUMED] At most 64 decoding/delayed requests wait independently of playing slots. A stalled URL has one decode
subscriber and retains only the latest request per bank/unit-role; at most 64 unresolved URL subscriptions survive
across fields, so repeated field changes cannot grow a stalled promise's handler list. Undecoded requests older than
2500 real ms are discarded when decoding finishes. Field replacement, returning to prep and game-screen cleanup
invalidate pending callbacks with a field generation token, cancel delay timers and stop playing pool sources.
Pending generic battle cues use that same field generation, including their plugin fallback. The field lifecycle's
`stopFieldSounds()` also invalidates pending operator lines, releases their voice gate and fades out the current line;
it releases prep landing voices immediately and fades any playing landing out, without counting cleanup as takeover.
UI feedback, BGM and scoped bond cues retain their own lifecycles, so a new prep layer cue survives battle cleanup.
These queue bounds, expiry and lifecycle/scheduling choices are web-client guards [ASSUMED]. A zero bank limit means no
bank cap, still subject to the global budget. Missing pool metadata keeps the legacy two-copy behavior; sparse/custom
banks default to cap 2, no takeover, pitch 1 and delay 0. A cosmetic replacement absent from the bank's file list uses
pitch 1 and delay 0 with the bank's cap. These are client presentation choices; no sim or golden change.

A model that arrives after an actual deployment continues Start at the elapsed game time; after the clip's duration it
shows the current base pose. A subsequent attack/death supersedes that pending entrance. That change (0.2.3) added no
deployment sound or per-phase animation schedule; the prep landings of §31.8 below add both for prep pieces.

The simplified-view notice describes a renderer load failure, rather than declaring the device incapable of 3D.
On same-battle metadata refresh, remembered once-spawned device records also seed the renderer's new entry (§29.14).
This preserves device tile picking and live-HP cards; records explicitly supplied by the refresh take precedence,
and a different field never inherits the previous field's devices.
The same fallback covers import failure, timeout and WebGL initialization errors; a reload can retry.
It does not diagnose a particular user's GPU or persist a disabled renderer preference (§28.25).

### Local statistics

The statistics page is being progressively aligned with the [official statistics template](https://ak-webview.hypergryph.com/autoChess/act1autochess).

Accumulated play time appears first in the 战斗累计 tab, alongside the combat sums. It uses the same `duration.totalMs` aggregation and existing minute / hour formatting; the move changes no counting rule.

The overview displays `Dr. <nickname>` from the active session's `me.name` only. A successful history import
restores the newest usable self nickname from that file only when the current name is empty; an existing name wins.
Validate restored names with the title entry's sanitizer, update `me.name` and saved `sp.name`, and fill an empty
entry field without entering the lobby. Entering a nickname and server welcome already update both name locations.
Display 未知 while no current or usable imported name is available. 
The trophies icon uses the existing asset manifest. Compaction and export/import retain trophy awards; older already-compacted rows whose awards were discarded cannot be restored by this display. This is local recorded data, not an official account trophy balance.

A strategy earns its corner badge after 3 successful defenses (`bands.victorCount`; [research 01](../research/01-core-rules.md)).
The stats page, the lobby's achievement dialog and the strategy draft's wall (`screens/bandDraft.js` draftRecords) all read
`strategyBadgeIds`. [ASSUMED] Progress is inherited across the six official versions by strategy portrait (the
14 renamed IDs have the same `bands.iconId`); use the current catalog ID and `victorCount` for display. The badge
list and draft pass count accumulate across versions, while the statistics version/season filters still scope the
match counts, rankings and trophies. The plugin toggle continues to apply to badges.

[ASSUMED] Alliance usage means active in the local player's final settlement: once per match, independent of layers;
inactive bonds retaining layers, teammates and partial quit snapshots do not count. The 0.3.0 storage version (v2, the
same step as the content set of §32.6) keeps `usedBondIds` when discarding full replay details; v1 full rows still work,
but discarded old bond data is not reconstructed. v3 (0.3.2, DESIGN §35.23) adds a record's official `version` (see
"Official versions" below). Records whose room mode is unknown (`roomMode` null) count in the
total but in neither mode row: a line under the rows gives their number (DESIGN §32.14.16).

Title-count display uses the following 20-award boundary, confirmed in the official statistics template:

| Count | Display behavior |
|---|---|
| Below 20 | Not full; fill grows with the count; no count highlight. |
| Exactly 20 | Full fill and count highlight. |
| Above 20 | Full fill and count highlight; the number continues to show the actual count. |

Community UI and recovery (§29.6): DIY reuses roster stats and skill previews; Swire's coins and, with 设置「显示弹药与能量数量」 on, a 秘术师's stored attack energies (GitHub #633, PR #636) show current/cap. The lobby player chip opens statistics and the responsive header keeps optional controls from overlapping its title. Settlement's summary scrolls separately from Return. Failed board art can retry, and failed three.js imports use two bounded fresh URLs. Failed engine initialization can remount on online/visibility, at most twice consecutively, cleaning up each previous view; explicit fallback/2D stays selected.

0.3.2 (§35.17, PR #664): a page reopened directly into a match can exceed the 12 s engine-import
deadline while its module graph is still downloading. Only a timeout fallback schedules automatic retries after 2 s and then
8 s [ASSUMED], with a two-attempt automatic budget separate from the existing two online/visibility retries. A long
outage must not consume those event retries before connectivity or the player returns. Hidden/offline pages do not
spend an attempt; their normal events resume recovery. Successful initialization resets both budgets. Each attempt
cleans up the previous view, and leaving the screen cancels its timer. Explicit `?render=fallback` never retries;
`?board=2d` still selects the 2D board inside the normal renderer. No simulation or match is restarted.
Non-timeout failures (including missing WebGL) do not schedule automatic retries. The fallback notice is shown once
per mounted match, not again after a loading/retry cycle. The event retry limit is independent of the delay list.

Replacing a field renderer also resets the game screen's entered-view identity. Frames are buffered while the replacement loads; after subscribing, the local runner re-shows full current metadata/snapshot, or the server resends the watched field. Real local and server-streamed battles preserve the same simulation object and clock through recovery, including enemies spawned before the new renderer existed.

§30.4: the HP tower retains current HP until settlement and shows pending loss separately. Shop refresh is single
flight per client until its promise settles (success or error); the button and R key share that state. DIY-only
potential/cultivation changes are exportable; spectator member resolution includes the owner's DIY selection.
Bond tooltips show banned visible members in one clamped scrollable compound box, stacked on narrow screens.
An open list updates on member changes; long-press lists persist for reading and close on outside tap/Escape.
The developer simulation checker and its bounded verification claims are specified in SIM §11 and history §30.5.

Operator attack clips play once per actual attack (§30.7), retaining their interval-based speed. A prepared wind-up
is consumed without replay; a later queued attack may start during the previous recovery. Without another attack
the actor returns to base/skill idle. Late operator events still start at the strike frame; no sim timing changes.

§37.543: an operator's skill plays the clips the official client names for it — the manifest's skill roles with a `kind`
(docs/ASSETS.md, "The `Roles` object"). A `cast` plays its clip once and carries the blows made until its last strike frame
(0.1 s of slack: the sim strikes on the frame after it); a quicker blow moves the clip on to its first strike frame; every
later attack is an ordinary swing. A `plain` skill shows no clip, and a swing under way goes on as it ends. An `attack` skill
strikes with its own clip and rests in its own idle, else the ordinary one; `first` / `last` open and close a volley. An
`opening` pose lasts its own seconds (泥岩 S3 asleep), a `closing` clip plays before the end one (歌蕾蒂娅 S3), and an operator
deployed facing down has the skill's downward set where the client has one (`facing`: 莱伊, 新约能天使, 煌 S3 …).
A skill whose stance belongs to it as long as it is equipped (`carried`: 引星棘刺 S3, 望 S2, 傀影 S2, 安洁莉娜 S2)
gives the unit its attack and idle clips at all times; summons have modes of their own (render/summonModes.js → FORMS, §37.549); 重岳 changes to another set of clips for good with S3's 【变身】 (units.js FORMS `changed`).
A swing is not wound up before the skill that turns on ahead of it. A Front ⇄ Back swap goes on where the running skill's
begin or cast clip was instead of starting it over. A Back model without the clip gives way to the Front one while the
skill shows it (`_skillFacesFront`), as before. Roles without a `kind` (a plugin's operator, a summon, an
enemy, an outfit whose skeleton lacks the clip) keep the rules by name: held loops (§34.4 / §34.4.1) and distinct skill
idles (§23.13). This replaces the nine skills read by hand in §34.31 and §35.20 (`render/skillAttack.js`).

Connection recovery sits above the AI-away overlay and below global modals (§30.8), so a replaced session can
be reclaimed by pointer while away. This does not change the stacking behavior of modals nested inside a screen.

§30.20: 设置 →「官方伤害数字」 defaults off. Off, damage numbers stay the typed every-hit popups. On, and only
while 「显示伤害数字」 is also on, the field draws a red integer for a `dmg` tuple marked `'r'` and a yellow MISS
for a dodge fx whose payload is `num: 'm'` (PRTS 作战机制 「伤害红字（暴击）」). Ordinary hits and heals draw no
digits in that mode. The mark is computed in the sim; the random offset above the model is client-side. The
simplified board uses the same mark with a fixed slot. The title footer links the project repository in a new tab.

### Official versions (DESIGN §35.23, M1)

Presentation assets cover the union of the installed official builds by operator/enemy/icon identity, including
backups and summons; chess ids reused by another season never replace an operator's art. The shared manifest
contains each version's base/E2 pictures, skill and strategy icons and models; optional local models/effects use
the same local manifests and package pipeline. Adding earlier-version art preserves existing default-version
entries. Full illustrations/outfits remain cosmetic-plugin layers for all versions (§35.109, ASSETS.md "Id scope").

Version-dependent caches must follow the active data objects or resolved asset URLs (§36.3). Item plates in the
preparation area and scouted hands cache by icon URL, image readiness and frame colour, never by reused item id.
A removed icon returns to its placeholder; obsolete asynchronous loads cannot replace the current icon.
The renderer's composed stand-in / DIY lookups validate their chess and backups sources on reuse.

The page shows one official version's data at a time (`public/js/versions.js`): in the lobby this browser's choice
(`sp.pref.lobby.version`, a registry id of `shared/versions.js`) when welcome lists it, else the server's default
(welcome.versions' `default`), else 第二期下半 (`DEFAULT_VERSION`, a code constant); in a room the room's version
(`room.state.version`, absent = 第二期下半); a result shown after its room is gone (a kick, a grace timeout, a settlement
left open — also on a reloaded page that never saw the room) keeps the version its frames name (`m.result` / `m.public`
`version`, non-default only: `versions.js matchFrameVersion`; absent = 第二期下半, never the lobby's), and main.js records
it under that version; 统计数据's replay of a stored match shows its version while it is open (the store's
`replayVersion`, set when the row opens — in a room it equals the room's — and cleared when the replay or 统计数据 closes;
the lobby preference is never changed). Without
welcome.versions (a server that offers only 第二期下半) the switch does not exist and nothing below runs. A default server lists every version (G4, §35.23.11).

The lobby switch keeps the full season and part visible as 文字大小 grows: its width follows its label rather than a
fixed rem cap, and the top bar reserves that width beside its tools ([ASSUMED] presentation policy, §35.23.12). The hub
checks include all five languages, all four text sizes, and 界面大小 75 % at 小, with the switch inside the bar and its
hit target clear of the other controls.

**Data.** `content.js installContentSet` follows the version shown: 第二期下半 → the server's own files
(`data.setContent(null)`); another version → `loadVersionSet(cs, id)`: the version's `/cs/<cs16>/index.json` (it must
be `vanilla: true`, name the version expected, carry no plugins and no settings, and its composition must hash to the
cs — the room's `room.state.content.cs` in a room, welcome's entry in the lobby), every data file it lists — only under
`/data/versions/<slug>/`, no `..` — and its official-bounds snapshot under `/cs/<cs16>/`, each checked by size and
SHA-256 of its bytes before it is decoded. `data.js` then shows the files (`setContent({ id: cs, values, overlay, langs })`;
a version's files never take the language folder's `data/i18n` — `versionFiles` — but may take the version's own
`data/versions/<slug>/i18n/<lang>.json` listed on the version index under `i18n`; that index is served `no-cache` with an
ETag (data files and bounds stay `immutable`) and is fetched with `cache: 'reload'` — including a background re-read when
a kept set is shown again — because i18n is not part of `cs`; `setContent` runs again only when the `i18n` entry changed),
and `contentSet` says `{ cs, kind: 'version', version, status, loaded, total }`. The set on screen stays until the
next one is checked (lobby 第一期 → a room of 第二期上半 never shows 第二期下半 in between); a gameplay plugin room still
starts from the server's files (its own path, `kind: 'plugins'`, unchanged). The last two checked version sets are kept
(`VERSION_CACHE`): a lobby ⇄ room round trip reuses their data and bounds (the index alone is revalidated). `room.contentReady { cs }` is sent only
for the room's own content (never from the lobby), again whenever this page's seat or spectator entry shows another
state (a reconnect, a page returning to a kept set). A set that fails is said once per set (「版本数据未能通过校验…」),
told `{ ok: false }`, and the page falls back to the server's files; the lobby chip offers 重试 (`retryContentSet`).
`pageVersion()` is the version of the data on screen. The battle runner simulates a version set on the page's own
Battle (`simContent` carries `version` and the bounds; no Worker: the set runs no script, so 作战统计 works) and warms up
on `room.content.cs` for a version room. `main.js warmGameData` fetches only the art list in a version room (the set
brings the game files). GameScreen waits for the version set (a spectator joining a running match, a reload or a
resume would otherwise draw frames with the lobby's data, whose chess ids name other operators). `diag.js contentLine`
adds ` version=<id>`.

**Lobby.** `ui/versionPicker.js`: VersionSwitch (the chip before 恢复本机对局; a single non-default entry is a plain tag;
载入中 n% / 校验失败 + 重试) and VersionPicker (the project's Modal: one row per enabled version, oldest official period on top — `inPeriodOrder`, by
`VERSION_PERIODS` `from`; the stats screen's version filter uses the same order — its name, the official
period line, 当前 / 服务器默认 / 预览 with 「核心规则已按该版本。悬赏抽取、部分数值和六名敌人的攻击前摇仍是推算」 [ASSUMED], and in a language other than
Simplified Chinese that its game texts are Chinese for now). The title shows a non-default version under 盟约.
选择模拟协议 lists `offeredDifficulties(config, roomMode)` of the version shown (its config's modes) and selects
`fallbackDifficulty` (the server's rule: the highest offered below, else the lowest) when the remembered difficulty is
not offered — `sp.pref.lobby.difficulty` changes only on a pick; the cards wait (spinner, disabled) while the version
loads, and when its set failed it says 版本数据校验失败 with 重试 (`retryContentSet`; the chip's 重试 is under the modal). `room.create` carries `version` only when welcome.versions exists, and `soloUnlimited: true` only when the
version's solo is timed and this browser's 「不限时」 pref (`sp.pref.lobby.soloUnlimited`, default off) is on. For that
version the dialog shows the switch, and the 独立模拟 card states the 300 s / 150 s rule or 不限时 (while the version's
data is not on screen the card states no time rule). A version whose solo is already untimed keeps 「休整期与机变阶段不限时」
on the long line and 「1 名博士」 on a phone. The 成就统计 card counts the season of the
version shown.

**Room.** `roomFacts.needsContent` (gameplay plugins or another version) gates ready, start, the seat tags and the
status line; `modded` stays the 非官方 mark. A version room's words: 版本数据载入中 / 就绪 / 校验失败, 「等待所有博士载入
「{version}」的数据」, the two GoButton tooltips, the invite 「…盟约·{version}【…】」. `ui/pluginTag.js VersionTag` (nothing for
第二期下半) sits beside the mode in the top bar and beside UnofficialMark in the briefing, the settlement and the result
[ASSUMED placement]. A timed solo (第一期) shows ⚙ 模拟设置 with the 「不限时」 switch (the host toggles `room.setSoloUnlimited`; everybody else reads
it). The solo briefing states the 300 s / 150 s rule, or the untimed line when the switch is on or the version's solo is
not timed; while that version's data is not on screen the briefing omits the time line and the gear stays hidden. The
version pill beside the difficulty and ⚙'s 版本 row open the picker in room mode. The compact pill may abbreviate its
visible name with an ellipsis (the existing `versions-fit` policy, now covered on default servers too, §35.23.12);
its accessible name and the picker's version names stay complete, and its control stays inside the footer and reachable.
Gameplay plugins must declare the target official version in `versions` (absent means act2autochess); the server checks
the full dependency list before a proposal. Their panel switches follow the same declaration and explain unsupported
versions. A composed set retains the official version for page data and art lookups and displays the unofficial mark.
The host's pick
sends `room.proposeVersion` (a RATE right after a switch — every page resends its settings, which share the server's
heavy-message budget — is tried once more after 1.2 s [ASSUMED]); off during a vote and offline; read-only for everybody else. `ui/versionVote.js` (modelled on `ui/setupReroll.js`): the
strip between the 观战席 and the footer — title with agreed / voters, a countdown anchored at receipt from
`remainingMs`, the voters' chips, 同意切换 / 拒绝切换 for a voter who has not agreed, 取消投票 for the host, one request at a
time; on a short screen it floats over the seats. The settlement screen shows the same strip (`vervote--float`), so a
doctor still reading the result can vote. While 干员调配 or 统计数据 covers the room (fixed overlays at z 55), a voter or the
host sees the strip floating above it (`CoveredVersionVote`, `vervote--covered` z 56, mounted by main.js after the
overlays), so a vote never runs out unseen; it is its own `role="alertdialog"` (the overlays are aria-modal) and the
strip it covers is `aria-hidden` + `inert` meanwhile. The floating dialog takes focus on its section when it appears and
returns it when dismissed; the countdown is `aria-hidden`, so the live region never announces its ticks. A floating
strip never grows past the screen: on a short screen its text scrolls above the buttons, as does the room's own fixed
strip. Version tags wrap their whole name on short screens, keeping the part visible. Screens that memoise rows or
lookups of the data (干员调配, 干员持有, `useGameData`,
统计数据) key them by `data.contentId()` as well as the language, so an open one follows a version switch. A change of `room.version` toasts 「同盟已切换到「{version}」」 (never on entering
a room) and closes a result of the old version still on screen (`main.js onRoomState`). When the room's version is not
the lobby's, a banner says leaving restores it (a short screen gives the line up: the pill's tooltip says it). The plugin
panel disables a gameplay switch whose manifest does not declare the room's version (the row says 「插件未声明支持当前游戏版本」; a missing `versions` list means 第二期下半 only) and shows only a
`kind: 'plugins'` set's download state.

**Settings by operator.** Chess ids are reused for other operators across versions (第一期下半's `chess_char_1_02_a` is
讯使, 第二期下半's 角峰), so `sp.pref.loadout` = `{ v: 2, byChar, ops }` and `sp.pref.ownership` = `{ v: 2, notOwnedChars }`
are keyed by charId and shared by every version. `loadoutStore.entries` / `notOwned` stay views by the chess ids of the
data on screen (`loadoutModel.charKeyMap` — a chess id → its operator, an operator → its loadout slot first —,
`entriesView`, `ownershipModel.notOwnedView`), rebuilt whenever that data changes (`installSettingsViews`, main.js) and
before a send; an edit is written back through the map of the view it was made on (`setEntries` / `setNotOwned` `base`;
`rebaseByChar` / `rebaseChars`), so an edit of a stale view is re-based, never filed under another version's operator;
operators the view does not show are kept. A v1 store (by 第二期下半's chess ids) migrates through 第二期下半's
`/data/chess.json`, fetched directly (`loadDefaultCharMap`, never through data.js, which may show another version);
nothing is sent before it settles, and a store that could not migrate is not sent against another version's data. 自选
picks are per version (`diyModel.diyPrefKey`: `sp.pref.diy` for 第二期下半, `sp.pref.diy.<slug>` else; `diyVersion` =
`pageVersion()`). 导出 writes v2 (`byChar`, `notOwnedChars`; 自选 names a non-default `version`); 导入 reads v1 (mapped
through 第二期下半's chess, `importedEntries` / `importedNotOwned`) and v2. A v1 id that is not its operator's own chess in
第二期下半 (two operators have a hidden droppable chess there, chess_char_5_18_a / chess_char_6_10_a — the visible ones of
第二期上半) is dropped by the migration and a v1 import, so a mark on it never marks the visible chess. The v2 stores also
carry the v1 fields (`entries`, `notOwned`) by 第二期下半's chess ids whenever the page has that map (loaded for the
migration or a v1 import, or the server's own files on screen; else the copy stored before), which this build ignores
and an older build on the same origin reads (a rollback, builds side by side); older builds refuse a v2 export
(来自更新的版本). Every sync (loadout, 干员持有, 自选, skins, card)
waits for the data the server checks against (`canSendSettings`): never while the page's content loads; in a room once
the room's content is on the page; outside a room only while the page shows the server's default version (the server
checks outside-room settings against that version's data, `server/lobby.js dataFor` / `csOf`: 第二期下半's own files, or
on a server whose `SP_VERSION_DEFAULT` names another version that version's checked set) — and a room entered after the
lobby could not send them sends them then (not at every room entry: the server keeps the session's copy, and five sends
at once would spend the server's heavy-message budget an edit needs). A content change (a version switch, a room's set)
sends the seat-bound settings again (loadout, 干员持有, 自选: the server checks them against the room's data and drops them
on a switch); skins and the card go out then only when their payload changed (`installPrefSync` `seatBound: false`),
and their payload follows the data on screen: the skins map is filtered to its operators (`operatorCharIds`, the set
the server keeps, on the session too — a 第一期-only operator's skin goes out once a 第一期 room's data is on the page),
the card is '' when that data lacks the operator. The wire keys of `room.loadout` / `room.ownership`
stay the chess ids of the room's data.

**Statistics.** Records of another version carry `version` (a registry id, never 第二期下半; not part of the record id;
`STATS_VERSION` 3, `MIGRATIONS[2]` rewrites nothing — a record without one played 第二期下半). 统计数据 has a version filter
(the version shown by default, every version with records, 全部版本: `recordsOfVersion`) narrowing every tab; history rows
carry the VersionTag. Re-viewing another version's settlement needs that version's data: outside a room the row offers
「切换到「X」查看」 (the page shows that version while the replay is open, `replayVersion`; the settlement opens once its data
is checked), in a room it is disabled with a hint, and a version this server does not offer (not in welcome.versions —
a server narrowed to 第二期下半 offers none) is not clickable (「这台服务器没有提供「X」，不能回看该局结算」). The replay's wait always keeps
返回统计: with 版本数据校验失败 + 重试 when the set failed, with the room's line when the room now plays another version.
Opening a row sets `replayVersion` in a room too (the room's version comes first, so nothing changes while seated): a
room left while the replay is open (a kick, the room closed) never moves the page to the lobby's version, so the
settlement stays mounted.
The peak alliance in 总览 and 成就统计 keeps its alliance and layers across version filters, but draws its lineup and
gear only when the loaded config names the record's version, including while a newly requested version downloads.
Otherwise it shows 「切换到「X」查看」: reused chess and item ids refer
to different operators and equipment. A record trimmed of its lineup needs no version switch. Alliance and strategy
ids keep their meaning; names absent from the shown version's data fall back to their ids.
The levels (`settle.js levelProgress` `season`), the lobby card and 成就统计 count one season (`recordsOfSeason`:
第一期 = both act1autochess versions, 第二期 = both act2autochess).

The guide shows 「玩法说明的图片来自第二期下半，「{version}」中部分规则不同」 for another version [ASSUMED: until the version
notes page of M3]. Tests: `test/ui/versions.test.js`, `version-content.test.js`, `loadout-charid.test.js`,
`version-vote.test.js`, `stats.test.js` / `lobby-hub.test.js` (versions), and in the browser `versions.e2e.test.js` and
the text-fit matrix `versions-fit.e2e.test.js` (four phones and two desktops, five languages, four 文字大小).

### Lobby backdrop and music (PR #643 split 8)

`ui/lobbyMedia.js`, a remake feature the event does not have (the Screens line above has its place in the lobby). The
files live in IndexedDB `sp-lobby-media` (one record per slot), the switches, scene and 暗度 in the pref `lobby.media`.
The database is opened at start only when the own backdrop or music is on, else when the dialog opens, so a visitor
who never opens it never creates it; every open and write has a timeout [ASSUMED: 8 s / 30 s], and a failed save says
「浏览器存储空间不足」 only for a `QuotaExceededError` (else 「浏览器存储不可用」). Checks when a file is chosen (the
limits [ASSUMED]; the pixel caps are #643's): 20 / 60 / 20 MB for picture / video / music; a still picture past 2560 px
on its longest side is re-encoded to 2560 on a canvas (a JPEG stays JPEG, anything else WebP — PNG where the browser
cannot write WebP — so transparency survives), while one that may move (any GIF, an APNG's `acTL`, the WebP VP8X
animation flag, an AVIF `avis` brand: `isAnimatedImage`, sniffed from the first 64 KiB) is never re-encoded and is
refused past 2560 px; a video is read up to `loadedmetadata` (iOS loads no more before playback) and refused above
1920×1080 pixels or 1920 on a side; music is refused past 6 minutes [ASSUMED] — first by its `<audio>` metadata when that
says it is more than 30 s longer, so a long file is never decoded, then by its decoded length. The music is decoded
once, in the audio manager's context (`audio.decodeBytes`), and that buffer is handed to `setLobbyTrack` as `decoded`
(no second decode); before any gesture it is checked in an OfflineAudioContext instead. A timeout and a file that does
not decode have their own messages. With reduced motion the video is started and paused at once (iOS paints no frame
before playback) and a moving picture is drawn once on a canvas (its first frame); the generated scene renders nothing
while the own backdrop covers it.

The own track sits in the audio manager's buffer cache like any track. `_buffer` records a decoded size only while its
entry is still cached, and `_trimBuffers` drops a size without its entry, so a track switched off, deleted or replaced
while it was read or decoding can no longer leave its PCM in the budget (a 4-minute song is ~90 MB, past the whole
budget: every sound was then evicted right after it was added, until a reload; #814 review). The loop that plays or is
being started (`bgmStarting`) is never evicted; it counts toward the 64 MB budget, but the other sounds always keep at
least half of it [ASSUMED], and when the budget is over, idle buffers above 16 MB (music) leave before the LRU walk [ASSUMED: the 16 MB line, a quarter of the budget]. Before, a track past the budget — the official 190.9 s
m_bat_kazimierz2_2_loop, or a long own song — flushed every sound and then itself on each start, because `bgm` is still
null while a track loads. The own music replaces every `lobby`-key screen and, in this browser, a cosmetic plugin's
`audio.bgm.lobby`; leaving the lobby screens, it is re-read from the stored file and decoded again on return when the
battle's sounds have pushed it out.

### 规程 lobby: the official screens (§37.397–§37.399, §37.402, §37.403)

Outside 设置「经典界面」 (`classicUi`, default off, `true` only; the owner's 2026-11-30 requirement that the replaced screens
stay selectable), a 规程 lobby (`seasonOf(version) === 'act3autochess'`) and a 规程 room wear the official screens of the
owner's recordings of 2026-11-30. `screens/lobby.js` decides (`official = season === REGULATION && !classicUi`; room.js
`officialProto`) and owns the state; `ui/regulationLobby.js` draws the pieces; `css/screens/lobby.css` (.reg-*, .rp-*) the look.
- **Bottom right** (`RegulationEntries`): the 个人模拟 | 联合模拟 switch (a radio group, ←/→; remembered in
  `sp.pref.lobby.simKind`, 联合模拟 at first) above the slabs — 极速模拟 + 独立模拟, or 同盟模拟 alone as the bright slab in
  the right-hand place (独立模拟 / 同盟模拟 keep the `.mode-card` hooks). The official 搜寻队友 beside 同盟模拟 is left out by
  the owner's decision of 2026-11-30 (§37.402: no player search here). 极速模拟 opens 请选择模拟难度 with the ladder's modes
  outside 规程等级 (its one row; it never overwrites the remembered level), 独立模拟 with 规程等级 20 → 1 at
  `ladderPick(levels, sp.pref.lobby.ladderMode, …)`, 同盟模拟 选择同盟方式 as before. The 干员调配 plate reads 物资调配处
  there, and so does a 规程 room's top-bar button (`officialProto`, §37.402).
- **请选择模拟难度** (`ProtocolSelect` with `official` → `RegulationProtocol`, the same props; the project's Modal): the title
  with `ui/outer/mode_choice_icon`; the hologram (`RegHolo`): the official pieces of the event's 选择模拟协议 scene
  (`ui/outer/<funny|normal|hard|abyss|training>_*`: ship, squares and glows, defenders, thorns, ID card, floor text, crosses) at
  1.47× their pixel size in a 1300 × 800 view box, laid out after the recording [ASSUMED: positions, defender rows, thorn
  counts], with a drawn grid, cable, scan lines and flicker; 极速模拟 wears 标准's set; without the local client the drawn
  `ProtocolScene`. The list (`regRows`): a laddered solo's 规程等级 by `sortId` descending, then its other modes; a co-op
  room's offered difficulties 终极 → 标准 (the room's pill) (入门协议, `mode_training_2`, LOCAL and out of scope, has no row). Each row a radio
  (one tab stop, ↑/↓/Home/End choose, the chosen row focused when the dialog opens) with its drawn glyph (`RegModeGlyph`:
  the official `modeIcon/*` are 21–35 px), the crosshair pair, the name and code in the mode's colour; the chosen row a
  banner with 「当前选择」, the rows above it grey (the recording), a strip per row at the right edge; `RegListFocus` centres
  the chosen row on open and on every choice (the list's half-height spacers). The bottom bar shows only this remake's
  facts — rounds and 隐秘核心, the battlefields, the mode text, the bonds it leaves out — never the official 认证获取效率 /
  模拟强度 / 奖杯获取效率; the start plate (`confirm_btn_bg` past its right edge) reads 开始模拟 or the room's 确认,
  the other doctors get 由创建者选择. Alphabetic scripts get smaller names (`data-script`); short screens 1.5rem rows, one
  line of facts and capped text.
- **成就统计** (`AchievementDialog`): in 规程's season the official dark red banner with `bg_season_on` faint behind it and the
  `common_title` lockup (its name as text without the art); every block below unchanged. Both looks.
- **协议数据库** (§37.403; `screens/protocolDb.js` draws it, `ui/protocolDb.js` holds the contents and the pure helpers,
  `css/screens/protocol-db.css` the look): the yellow plate under the 成就统计 card (`ProtocolDbPlate`: the sawtooth plate,
  `entry_anim_season_logo` in black with its glow cut off, PROTOCOL DATABASE; on screens ≤ 520 px tall a plate of the right
  column, as 成就统计's) opens a Modal after the recording: a panel over the blurred lobby, the `common_title` lockup on
  `bg_season_on` at the top left, tabs under it, the article at the right, × on the corner and the 卫戍百科 | 更新日志
  capsule on the bottom edge (tab lists, ↑/↓ and ←/→ with Home/End; `sp.pref.pdb.view` / `pdb.tab` remembered). The
  window names its own teal (the 规程 lobby repaints the theme's mint red). 卫戍百科's four tabs (基础规则 / 模拟细则 /
  战斗细则 / 协议规则) are the official page's text, transcribed word for word from the recording (the official page is a web
  view, `act_auto_chess_web_state`, with no text in the client or the tables), its highlights as the game's own
  `<@autochess.dgreen>` markup; each section shows the matching 玩法说明 page (stretched back to 16:9) [ASSUMED: the mapping —
  the official page shows re-drawn crops], none where the official picture is not among the nineteen. 更新日志: a timeline of
  首页 (the lobby's ground in a frame with the logo, wordmark and lockup) and the version's entries (`UPDATE_LOG`: 序列Ⅰ has
  协议开放 2026.11.8); an entry's sections (盟约调整 / 策略调整 / 敌人调整) each a 新增 / 轮替 table and groups of cards —
  bonds with their members tier I first, 激活所需人数 and the plain `desc` lines; strategies with their `desc` lines and
  初始生命值 only where it changed; leaders with their handbook abilities (隐秘核心 a heading line); the new 战术特训敌人 — from
  the version's own data (the official log words strategies more vaguely [ASSUMED: the data's wording]); 快速前往 lists the
  sections and groups to jump to [ASSUMED: never opened in the recording], ↑ goes back to the top. The lists are checked
  against 第二期下半's and 规程's data by the unit test (new / gone / changed, the 初始生命值 flags). 规程 3.1.1 (the
  2026-12-02 update) shows 调整 1.0.1 (2026.12.2) above the same 协议开放, 3.1.2 调整 1.0.2 (2026.12.23: 模式参数调整, the official
  notice's four lines, §37.551) above both [ASSUMED: the titles, PRTS's — the in-game ones are not published]. 1.0.1 is PRTS's transcription in its sections and order (盟约调整 / 策略调整 / 预设干员调整 / 干员特质调整 / 装备调整 /
  敌人出场调整 / 模式参数调整), each list under its mark (新增 / 增加 / 轮替 / 移除 / 调整 / 变更). The changed bonds and
  strategies are cards led by what changed (PRTS's lines, ↗ up / ↘ down / ⇒ replaced coloured); operators are rows of tier,
  name and 盟约 from the data with their 特质 (garrisons.json, the elite's numbers after a slash where only the numbers
  differ, else the elite's text on a line of its own) or a line of what changed; the rotated operators greyed (their art by
  charId: their chess ids belong to others in that data), the 盟约调整 table (等阶 | 干员 | joined | left), 定期存折's row,
  the enemy taken out of the draw, the parameter lines. Where PRTS and the data disagree the data wins (归溟幽灵鲨 Ⅳ,
  隐德来希 Ⅴ, 耶拉's “不眠雪山”, 折光's 层数, 承曦格雷伊's items); the unit test checks the entry against 3.1.0's and
  3.1.1's data (the bonds, strategies, roster, membership, 特质 rows, passbook and enemy that changed).
- **Every 盟约 version** (§37.406, the owner's request of 2026-11-30): a 协议数据库 tile under the 成就统计 card in the hub's
  own style (`HubTile`, `data-testid="db-tile"`; on short screens `ProtocolDbPlate` `compact` `look="covenant"`, the white
  plate with a book in the glyph square) and the bottom-left 更换主题. The window there wears 盟约's title (the lobby's
  emblem, 卫戍协议：盟约 and the version) on a teal glow (`data-family="covenant"`) and shows 卫戍百科 alone — the official
  page without its 规程-only blocks (`wikiBlocks(tab, 'covenant')`: 规程等级 and its cross-level unlocks, the two core groups
  and the coreless rule, 序列 and its periods, 个人模拟 / 极速模拟, the 自选编队 rules, 关键目标) and with 盟约's draw line
  (the briefing legend's 阵容不完整 rule) [ASSUMED: the selection]; no 盟约 version has an update log, so no switch.
With `classicUi` on, the 规程 lobby keeps the classic cards, 选择模拟协议 with its numbered cells (also in a 规程 room) and
干员调配, and no lobby (规程 or 盟约) has 协议数据库 or 更换主题 (the top bar's 玩法说明 stays in both looks); switching the
setting writes `sp.pref.loadout.view` null so 干员调配 opens on the setting's default view.
Tests: `test/ui/regulation-lobby.test.js`, `test/ui/protocol-db.test.js`, `gameLogic.test.js` (`classicUi`),
`lobby-hub.e2e.test.js` (规程 desktop, two phones, 经典界面, 协议数据库 on a desktop and a phone).

### 规程 theme screen 「更换主题」 (§37.404)

`screens/themeScreen.js` — a full-screen overlay (`ThemeScreenHost` in main.js, `css/screens/theme.css`; the pure pieces in
`ui/themeScreenModel.js`), after the owner's recording of 2026-11-30 (video 1, 3:25–4:44). It opens from the lobby's
bottom-left 更换主题 (`ThemeEntry`: 规程 and every 盟约 version outside 经典界面, §37.406) and from 设置 → 界面主题's 更换主题
(the dialog closes first; its cards, import and delete stay); a route change closes it, the back plate and Esc leave a
sub-view first. Under the list, 导入主题包 (ours, §37.407): a `.zip` imported as 设置 → 界面主题 imports it
(`uiTheme.js importThemeZip`: this device only, in use at once), then chosen in the list; the bar says 已导入主题「…」 or
why not (`ui/themeImport.js packFailText`). The paid official 可露希尔 theme stays out of the repository and the packages:
it is such a pack, imported by its owner.
- **Browse:** the chosen theme's preview (the pack's preview.webp, the official `skin_pre_*`; the built-in look shows
  ac_n_initial's art, a named plate without the local art [ASSUMED]); down the right `themeEntries` over `themeCards()` — the
  built-in look, the installed official packs, this browser's imports — under 更新时间, newest first or the exact reverse
  (`sortThemes` [ASSUMED]), a radio group with ↑/↓/Home/End; the white select frame and the official applied mark; the bar's
  name and description, 卫戍语音 (a theme with voice lines), 效果预览 and 设置主题 / 已设置 (`uiTheme.js applyThemeChoice`,
  which 设置 → 界面主题's 使用 calls too).
- **效果预览:** the official board (`variant_skin_effect_preview_map`) and the effects the pack has (`packEffects`: a banner needs
  its prefab and its controller clip, 最终攻势 the top bar's hud_boss, the badges an avatar prefab — the theme's own, else
  ac_n_initial's, as in a match), in skinEffectPreviewDict's order with its icons. A tap plays the effect's scene
  (`EFFECT_SCENES`, the pack's effect_preview_config) with the match's own components and the pack's own clips: `RegHudBand`
  in the scene's settled state, `RoundPopup` on the round_start, `RegRoundResult`, `RegHelpBattle`, `RegYourTurn` with
  `RegCountdown`, the avatar badges, and the goal plate `RegGameStart` (`banner/game_start`, drawn nowhere else: a match keeps
  its 协议启动！). The stage's `contain: layout paint` keeps the banners' fixed `.mpop` on the board. 设置「主题动画」 off and
  reduced motion draw them still, as in a match. The built-in look plays ac_n_initial's pack [ASSUMED: the official default
  theme; a match keeps the hand-made bar and plates]; a custom pack shows its banner pictures (`bannerEffects`); one with
  none says so. An official pack with `sprites/special_desc_trap.webp` (可露希尔's: the theme bundle's
  `arts/effectpreview` picture of its shop trap `trap_2000_acclsr`; the model itself stands on the match board since §37.456, THEMES.md) has it on the board
  through every effect at the official `img_special_desc_trap_temp` place (`PREVIEW_TRAP_BOX`, fractions of the
  973 × 522 board), above the board and under the HUD, the avatars and the banners.
- **卫戍语音:** the theme's background art (a custom pack's preview) and its lines in the official trigger order with the
  official titles (`voiceRows`: one title per trigger, numbered when a title has several lines), each played at the 干员语音
  volume by `uiTheme.js playThemeVoiceLine` (another tap or line stops it). The official 语音已设置 is left out: the voice
  belongs to the theme here [ASSUMED]. The lines are the player's 语音语言 dub, as a match speaks them: a theme's
  `voiceLangs[<lang>]` line where it has one, else its Chinese `voice` line (`shared/uiTheme.js themeVoiceLines` /
  `themeVoiceIn`; an official pack whose theme.json predates `voiceLangs` speaks the voice/<dub>/ files it has beside
  voice/, `derivedVoiceLangs`; docs/THEMES.md "Dubs"). 可露希尔 has Chinese and Japanese, 乌萨斯齐心团 Chinese only
  (the official SINGLE pack), 卫戍协议终端 no voice.
Sizes are the recording's (1 px = .01rem at 1920 wide); short screens keep 44 px taps and capped text [ASSUMED: sizes, colours,
the backdrop]. Tests: `test/ui/theme-screen.test.js`, `test/ui/theme-screen.e2e.test.js`.

### Deploy animation replays (§31.8)

PR #416 by @Cromemadnd. A prep piece that lands plays its Start clip again with its landing sound, once per landing
(`render/units.js UnitView.land`): the sound its battle deployment makes (`audio.js deployCue` → `deploySfxUrl`, its own
ON_UNIT_BORN file else b_char_set / b_char_tokenset) through the SFX volume and mute, in landing voices of its own
(`LAND_VOICES` 3 at once [ASSUMED], a 160 ms cooldown per piece, not the battle limiter): a landing over the cap takes the
oldest one's voice (a 30 ms fade) instead of being dropped, so every landing of a round start is heard though most share
the 1.41 s b_char_set; the field view fetches the generic files ahead (`warmLandings`). A piece whose
Start still plays (on its model, owed to a model still loading, or cued less than a clip ago) keeps it and sounds nothing
more. Only an idle prep piece lands, never a battle unit or one attacking, dying, dragged or in another clip, and nothing
lands in a hidden tab. Battle deploys keep the silent `onDeploy`; audio.handleBattleEvents sounds them.

- Round start (the maintainer's confirmation from official play, 2026-10-13): during 回合开始 the own board's pieces land
  one after another in deployment order — operators by column from the left, top to bottom within a column, then the
  summons (`ui/gameLogic deployOrder`, the order of Battle.start) — `DEPLOY_REPLAY_MS` 50 ms apart [ASSUMED], chained
  timeouts (`render/app.js replayDeploys`). `screens/game.js` asks once its field-view wiring has run and marks the round
  only when the view has taken the sequence (`roundStartReplay`): a view or board not built yet is asked again during
  回合开始, a resync or re-render of the same round replays nothing. Own board only: never a scouted or watched
  teammate's board, a spectator seat, an eliminated player or the boss partner's half. The timers end with prep mode, a
  fresh prep scene and `destroy()`.
- [ASSUMED] (the PR author's account): an operator that arrives on the bench (a purchase, a reward, a grant) and a merge's
  elite land; so does a piece that a new state puts on a board tile it was not on (from the bench, another tile, a swap),
  when that state arrives. Turning in place, a retreat and bench moves do not.

### Optional ammo and stored-energy counts (§31.9, §32.14.28, §34.3)

Selected-unit bond timers (#746, [§35.3](../history/0.3.2.md#353-optional-selected-unit-bond-timers-746)) are a separate
设置「盟约效果剩余时间」switch, default off (`sp.pref.settings.bondTimers`, only boolean true enables it).
The maintainer approved it on 2026-10-18. [ASSUMED] A convenience readout absent from the official HUD, like the
ammo count: labels, next-stack-expiry summary and upward rounding to 0.1 seconds are presentation choices.
Official `activity_table` → `activity.AUTOCHESS_SEASON.act2autochess.bondInfoDict` says Sargon stacks expire
independently, and Siracusa has deployment ASPD, equal-duration stealth and a separate ten-second post-stealth proc
window. Show Sargon's stack count + next expiry, and separate Siracusa rows; never a bond-wide Sargon countdown.
The card samples optional `b.snap.bondTimers` every 250 ms, holding the latest simulation values without wall-clock
extrapolation. Pause/speed, early removal, death, reconnect, spectators and watched fields follow the same snapshots
for in-page, Worker and server combat. No rows in prep, for expired effects or for dead/hidden/undeployed units.
The field's latest snapshot replaces the list (omission clears it); field re-entry discards stale metadata.
`shared/bondTimers.js` declares each exposed effect; currently only Siracusa/Sargon. No gameplay or golden change.

设置 →「显示弹药与能量数量」 (`ammoEnergyCount`) is one switch, off by default. It replaces 「弹药数量」
(`ammoCount`, PR #552 by @IceCodeNew) and 「秘术师能量」 (`mysticEnergy`, PR #636 by @zasx77771, GitHub #633).
The official HUD has neither number (the maintainer's decisions of 2026-10-13 and 2026-10-15). A saved profile is
read once: the merged switch is on when either old key was the boolean `true`; a stored boolean `ammoEnergyCount`
wins, and the old keys are not written back. [ASSUMED] that precedence, so turning the merged switch off stays off.

On, an operator's ammo bar carries `left/magazine` under it (`UnitView._updateAmmoCount`, the exact b.snap `ammo`
counts, extra rounds and refills included), centred in the bar's yellow; the rows under the bars move down by its
height. It hides with the magazine, in the prep view and after death. The simplified board has no ammo bar and so no
count. The same switch puts a 秘术师's `stored/cap` in the row stack under the purse (`UnitView._updateEnergy`,
b.snap `energy` from `snapshot.js mysticView`: `trait.stored` against `profile.storeMax`, zero included), in a violet
orb of its own; the element gauge moves down by its height. Allies only; kits with a store of their own (维伊, 黑键)
have no row. The official effect is the default display: with 设置「官方特效」 on, the same readout lights 深靛's
stored energies on the operator (§9 "Official battle effects", Skills) whatever this setting says.

### Plugin studio gameplay previews (§32.9.1)

Gameplay authoring uses a separate editor module per template under `public/studio/js/editors/`. DSL inputs are
structured controls with server validation; script source is read-only. Trial replays feed actual field metadata,
`b.snap` and `b.ev` shapes into `render/app.js`. The studio never executes author battle scripts in its page.
UI-widget previews use the same `pluginFrame` host as the game, with fake data and memory-only preview storage; all
frame sandbox, navigation and message limits remain in force. The room's settings form is manifest-driven and shows
normalized values from the room, read-only for non-hosts and during a match. Vanilla pages load no extra studio code.

Authoring checks (DESIGN §32.9.1): numeric fields display the shared official bounds and positive step floor; invalid saves are refused. DSL validation network failures are explicit, and saving revalidates the current spec before writing. Unkeyed studio state reads omit script source. Trial replay remains a data-only renderer feed; sandbox simulation runs in the same SES executor as a formal match. Forge and catalogue entry points remain available beside the authoring templates.

0.3.1 (§34.29) adds bond/item/trait/offers/rules templates with actual fields and official-name pickers. Full-draft
validation uses the existing keyed validate-dsl endpoint, ordinary folder checks and data-only composition; no new
plugin grammar or route. Reopen reads current document fields; save merges only form-owned changes, retaining
other fields/declarations/required permissions and their unchanged raw JSON bytes. Validation, unsaved trials and
save check the complete merged folder before writing. Their dummy/wave/duel trials add an explicit
single-holder prep event and active-bond/equipped-item fixture [ASSUMED], plus real Match offer choice, refresh and
virtual-clock timeout with before/after feedback. Bond income/refresh and trait gain/deploy use their own hook
vocabularies; Auto selects the first prep rule or roundStart [ASSUMED]. Rules trials compare real refresh, prep
loadout, morph equipment and unequip actions with vanilla; replay carries actual equipment/loadout and morphPairing.
These fixed bounded fixtures are [ASSUMED], not a full economy/room;
golden scenes and the independent vanilla console keep their previous behavior. New UI uses the four language packs.

Presentation authoring (§34.30): theme, notices, fx and skins each have a template and form. Theme applies only
validated tokens to the studio root and restores the previous inline declarations on unmount [ASSUMED]. Notices
preview uses the announcement popup's localization and plain text. Skins previews use the actual picker rows and
fallbacks; file-slot changes hydrate the form before subsequent saves. FX drafts use the existing trial replay in
both board modes; locally indexed borrowed official effects remain 3D-only. All four forms hydrate current declarations
and reuse the gameplay authoring delta merge. Form saves require complete folders and staged media to pass strict checks;
invalid retained content is refused with contextual errors, without requiring gameplay data for cosmetics. FX images
are saved with their form; default bindings use the equipped skill. Unsupported summon carriers are refused [ASSUMED].
Skin uploads isolate shared paths, including Spine, and validate bytes before replacement; numeric directory suffixes
are [ASSUMED]. Skin slot uploads and the files PUT route use a no-new-problems strict gate (code + where/file),
allowing incremental missing-image repair; each uploaded file must validate. The 0.3.0 slots keep writing directly. Every PNG encoding is inflated to its exact scanline size, including Adam7,
with a 256 MiB raw cap [ASSUMED]; only declared FX sheets (inline/file overlays; upload checks ignore extension case) use the
2048px non-interlaced 8-bit RGB/RGBA subset. Candidates hardlink unchanged files (clone-copy fallback) after refusing
all links; only changed files face upload limits, with aggregate limits checked on the candidate. [ASSUMED] Hidden
`.sp-studio-*` candidates inside the real plugins directory share its volume and are excluded by registry scanning.
HTTP link staging and complete checks use bounded children (two concurrent, 20 seconds, 512 MiB heap [ASSUMED]);
cleanup runs on every outcome. Changed media commits before plugin.json with rollback. FX reads merge into the
latest draft and disable save while pending. Trial bodies match the 160 MiB authoring limit; staged replay PNGs
are embedded for the replay lifetime (8 MiB compressed image total inside the 16 MiB result cap [ASSUMED]).
No new route or gameplay rule is introduced.

### Combat metrics (作战统计) — ported from the xinhai-ai fork, opt-in

设置 →「作战统计」 (`combatMetrics`, PR #618 by @robll-v1) defaults off, the same kind of decision as 显示弹药与能量数量: the
official HUD has no such panel. Off, the corner button is not rendered and `trackCombat` is not called (no `damaged`
hook, `battle.heal` is not wrapped). On, the corner's 作战统计 button (`gm__metrics`, `ui/combatMetrics.js`) opens a
modeless panel over the running battle: the fight keeps playing behind it, ✕ / Esc closes it, and the next frame's
prep keeps it usable.

`battle/metrics.js` (`trackCombat`) attaches in `prepare` only when the setting is on and the host is in-page.
`screens/game.js` pushes the switch with `setCombatMetrics` (the runner does not import the settings store). A
gameplay-plugin room (`room.content.vanilla === false`) simulates in a Worker: the page holds wire state only (time
and ids, no `damaged` hook and no `heal`), so the meter is not attached and the button stays hidden. A cosmetic plugin
keeps the vanilla content set and the in-page host, so the meter still runs, and so does a room of another official
version (DESIGN §35.23: its set is data only and runs on the in-page host). A `hud.right` ui-slot is a separate node
and is not gated by this setting. Turning the setting off mid-battle detaches the hook and restores `heal`. Turning it
on does not backfill a battle already prepared ([ASSUMED]: the hooks would have missed damage already dealt); the next
battle prepared after the switch is the first one counted.

`combatMetrics({ scope: 'battle' | 'match' | 'last', ownerId })` sits beside `currentBattle()` on the runner. A row is one
operator: the effective HP the sim's own counters lost (mitigation, silent damage and DoTs included; overkill, element
gauge fill and friendly damage excluded), the HP a heal actually restored (overheal and shields excluded), the local
battle seconds, and dps / hps; the bar under the name is segmented by damage type (物理 / 法术 / 真实 / 元素) and rows
sort by damage. Same-name operators merge per player (`combineCombat`), summons count toward their owner, and the panel
passes `myId` — it shows the own player only. 本局累计 keeps the last snapshot of every locally simulated battle
(evicted replicas included; a replayed battle replaces its snapshot, never adds a second) until the match really
restarts (a new match / a rewound round); a new round's prep clears only 当前战斗. 上一场战斗 reads the most recent battle
that ended: the finished battle still on screen at RESULT ranks above the snapshots 本局累计 remembered for earlier
rounds, a running battle is never 上一场 (it is 当前战斗), and a snapshot replaced by a later replay with more seconds
takes the latest slot again. With `ownerId`, snapshots whose `owners` do not list the player (a watched or evicted
replica of someone else's field) are skipped instead of winning the order. Its snapshots share 本局累计's reset. Nothing here is sent to the server or
enters b.progress / b.result, and a tracked battle's result and rendered events are byte-identical to an untracked one
(test/match/combat-metrics.test.js, test/match/runner.test.js). Ported from [xinhai-ai/Stronghold-Protocol](https://github.com/xinhai-ai/Stronghold-Protocol)
(其公开部署分支，作者 @临夏俨然) with thanks.

The card's own scale is the desktop one (12–16 px text, 340 px wide), which on a phone in landscape is out of the HUD's
scale: `theme.css` clamps `1rem` at 40 px there, so in-match text is 6–7 px, while the ported card kept its desktop
pixels and took 40 % of an 844 × 390 screen at twice that text size (GitHub #817). Short touch screens
(≤ 600 px tall, coarse pointer — phones, not tablets) therefore get the HUD's proportion instead: 9–12 px text, 24 px
thumbs, 36 px touch rows, 300 px wide (`screens/game.css`); 设置 → 文字大小 still lifts every size through `--t`.
Desktop, tablet and mouse-driven windows keep the original sizes.

### Forge compact metadata (0.3.1)

Forge import (CLI and the studio's explicit preview/import) and setup's startup/update gap preparation fetch missing
official tables only when out-of-roster operators need them (maintainer decision 2026-10-17, §34.33). The cache uses
the voice indexes' source/mirror policy; offline flags refuse downloads and failures retain the reported local fallback.
The studio's offline box clears the previous report and applies to preview and confirm. Gameplay never fetches tables.
The table set, validation limits and installation options are specified in [PLUGINS §16](../PLUGINS.md#16-forge-import).

Compact operators may declare `chess.hidden`, explicit `chess.ids.normal/elite`, exact `art.assets` and official
`origin` references ([PLUGINS §16](../PLUGINS.md#16-forge-import)). Hidden records remain addressable for grants,
but never enter shops, visible handbook/loadout lists or owned DIY selection. Explicit pair IDs drive upgrades.
[ASSUMED] Provenance is descriptive only, hiding applies to both forms and both identities, and borrowed voice
preferences belong to the borrowed bank. Evidence and migration: [0.3.1 history](../history/0.3.1.md).

[ASSUMED] One installed lang plugin may overlay each built-in language, in sorted plugin order; supplied UI/game-text
keys override and missing/invalid entries retain built-in text. Scope remains browser-local choice, independent of
room content and simulation. Pure geometry SDK helpers return frozen values and accept at most 1024 range cells.
Forge UI mounts without an equivalent slot require an explicit manual-adaptation report, separate from script copying.
Art/audio templates ship original CC0 sample media; the studio fills the target's first editable slot [ASSUMED].

### Finished battle presentation

The field view receives an explicit completion signal (`finishBattle`): the local runner's `done`, or the server's public field `live: false`. Missing snapshots and solo pause never imply completion. After rendering the final buffered snapshot/events, surviving units return to idle with temporary crowd-control and skill pose flags cleared for presentation only, retaining flight, stealth-driven forms and other persistent flags; knocked-out/dead poses remain. Official and plugin persistent effects stop, while one-shot effects advance on the presentation clock and are removed after at most two presentation seconds [ASSUMED]. Studio playback continues to use its external clock, including zero-time paused frames. This does not tick the simulation, delay results, or change golden outcomes.

The four-star Theresa mote ring follows the game clock (including pause and speed), converts its y-up offsets to
Spine display coordinates, and is recreated on model swaps. Its S2 radius of 2 tiles is [ASSUMED] from outside_radius;
the hidden five-star orbit is unchanged (PR #576).

The active-bond strip shows every entry in a horizontal scroller, with keyboard focus, touch panning and translated
arrow controls. Watched owners, harmony counts, morph members and disabled bonds retain their existing behavior (PR #678).
The strip's .08rem clip padding has matching negative margins to preserve the discs' and names' original height.
Prep and Final Assault prep reserve the arrows' 44 px floor and any taller measured bounds (including native scrollbars),
relative to the field host and safe-area insets. The minimum band remains while collapsed; desktop keeps the official
camera and the 1.98rem band (2.16rem before PR #923's card layout) when the strip already fits (§35.110).

从局内顶部盟约列表打开的盟约卡片左右居中，成员区每行显示 7 个方形干员头像；卡片宽度容纳这 7 个头像、间距和内边距，窄屏时限制在屏幕内。点击卡片外部关闭，点击盟约图标仍按原有切换逻辑处理。

Outside presses dismiss match detail cards, bond popups and the selected-piece underframe (PR #792, §35.93).
The detail card and bond popup retain selection while used, so pointerdown cannot move a card before its click.
Other HUD controls, including Settings, still dismiss them; after closing Settings the player selects a unit again.
Field presses retain the existing origin rule: field-unit cards close, while shop/reward/bond-member cards stay (§35.110).

Attack pacing (PR #729): UnitInfo carries the actual attack interval in game seconds. A `rate` event after the ally
phase and before projectiles carries changes; its baseline is seeded by birth info. The renderer looks ahead through
the attack tick, including a rate later in that tick, without borrowing a later tick’s value. Its 0.2–6 second display
window is [ASSUMED]; damage, attack timing and targeting are unchanged.

Skill model fallback (#786, §35.90): when facing up, a skill with an authored Front clip and only an attack fallback
on Back uses Front through the skill clip and ending. Back-authored skills keep Back. [ASSUMED] This model choice
is presentation inferred from the available animation roles; simulation facing and targeting do not change.

### Release notes (#603)

At first launch (including fresh installs) and after each APP_VERSION update, the title/lobby shows that version's
CHANGELOG section, never during room/match play or session restoration. Dismissal is remembered per origin/version.
The title footer reopens it, with newer/older navigation limited to the running release and its predecessors.
`/CHANGELOG.md` is revalidated, including after update overlays; only that root document is served. Text-only Markdown
supports headings, lists, code, emphasis and safe links; the document stays in its authored language. A failed fetch
never marks it read. Unavailable storage falls back to once per page. Revision: [§37.1](../history/0.4.0.md).

### COST / SP receipts (#657)

Both renderers display settled resource receipts above the attributed operator, under the damage-number master
switch. Official mode permits agent skill/charger kill COST gains and actual merchant deductions; default mode also
permits pioneer skill gains ([ASSUMED] scope approved in #657). SP permits extra bond/talent/skill recovery only,
excluding time, ordinary attack/hurt and initial SP. Full/locked bars and zero receipts show nothing. White COST,
red deductions and cyan SP follow the issue examples; exact colours, 80% numeric size, centred placement, 0.9 s
lifetime and up to two decimals are [ASSUMED]. Receipts do not merge. Revision: [§37.3](../history/0.4.0.md).

### Preparation progress displays (§37.13)

Commercial Packaging displays each equipment instance's existing sale count and data threshold, including first-period
original-owner rewards. Chiave displays active refresh progress and rewards earned this round without resetting counters.
The sidebar and 本局信息 use the watched player's effects in both preparation scouting and combat spectating; a field
with multiple members has no inferred owner's progress. Battle displays retain the values captured at preparation end.

### Regulation custom squad confirmation

The roster is arranged in compact portrait cards with the operator's profession, configured skill and module, and
alliance marks. Each tier has its own selection count and remains visible with no configured candidates. Both tiers
start at zero. The same confirmation button submits the selected slots, including an empty list. A human who has
not confirmed when the countdown ends brings an empty list. Autoplay and bot seats keep their own selection
policy. The initial count and tier layout are visible in [BV1qvWi6tEd4](https://www.bilibili.com/video/BV1qvWi6tEd4)
(this round did not re-watch that recording or the silent clip).

### Studio class size limits (§37.17)

[ASSUMED] Cosmetic plugin folders may contain 512 MB; other classes retain 200 MB and all retain 5000 files.
Studio aggregate writes and staged candidates enforce the manifest's class ceiling, using the incoming class for a
manifest replacement. Downloads/catalogue entries use the 512 MB outer cap until the extracted manifest is checked.

### Summon outfits (§37.18)

召唤物时装沿用主人干员的公开选择，自选主人显式使用所选干员 `charId`；备战、手牌、临时整备、侦察与战斗一致，缺失资源回退默认模型。来源、显示层边界和插件格式见 [SKINS.md](../SKINS.md) 与 [0.4.0 §37.18](../history/0.4.0.md)。

### Regulation equipment row

The loaded `config.version.rules.equipHand` switch labels row 8 装备区 and accepts item-card moves within its five
slots. Equipment can be dropped on a unit to equip it; empty character-hand slots refuse equipment, and equipment
slots refuse characters/summons. The shop checks capacity in the offered card's row. The permanent row has no red
pending frame. The HUD, Ready reason and row label use private `stashCount`, with the auto-refill/expiry rule;
the stash itself is not drawn. Boss prep retains the same bench transform (row 8 → boss row 1, mirrored on the right).
Covenant rendering and controls retain the mixed hand and visible temporary row.

顶部盟约卡片左右外侧提供切换箭头，按顶部列表的显示顺序循环浏览上一／下一个盟约；只有一个盟约时不显示箭头。点击箭头保持卡片打开，继续显示当前观看对象的盟约。

盟约卡片标题参照维护者提供的官方截图：左侧为盟约图标、名称，下方显示人数、激活勾选及阶段标签；右上角独立显示层数，背景使用统一的青绿色 `bondDetail/active_stack_deco` 装饰图标。这些截图是规程的卡片（PR #923；带阶段标签的只有规程，盟约各期的卡片没有阶段标签，见下文）。人数分母由 `gameLogic` `bondCountCap` 给出，各版本都是第一档人数；盟约栏圆盘的鼠标提示和干员详情卡的盟约条目用同一个分母，三处一致（后两处没有官方对照，跟着卡片）。盟约各期按官方录像，激活后显示勾选，例如维多利亚 7 人为「7/3 ☑」、投资人 4 人为「4/3」、调和「1/1」，卡片上没有阶段标签（§37.342：BV1yyC9BPEXV 1600 s、BV1eaUVBUEkB p1 72 / 80 s、BV1X6wRzhEVU 540 s、BV1QEwhztELV 40 s；第二期下半没有找到卡片画面，按其余三期推断，[ASSUMED]）。规程同样是第一档人数：PR #923 评论里那张官服规程截图（第 11 回合）的不屈卡片是 3 人「3/2 ☑ 阶段Ⅱ」，不屈门槛为 [2,3]，3 人已满档，以前按下一门槛（满阶显示最高门槛）显示「3/3」（§37.342 复审后的修正）。未激活时第一档就是下一门槛，显示不变。人数的样式也按这两张官方画面（盟约 BV1yyC9BPEXV 1600 s「7/3」，规程 PR #923 第 11 回合截图「3/2」）：激活时人数用强调色，和人形图标、勾选框同色（本作两种版本的卡片都是 `--mint-400`），「/第一档」浅灰（`--text-md`），两部分字号相同、粗细相同，中间不留空（`bpop__tally`；粗细按模糊画面估为粗体，[ASSUMED]）。未激活的红底人数没有官方画面，保持白色粗体人数和小号「/N」。卡片左上角的圆盘激活后在两种版本都画按第一档人数分段的 `N_N`：同一张规程截图里打开的不屈卡片（门槛 [2,3]，3 人）圆盘是两段的 `2_2`，而盟约栏里的不屈圆盘是整圈（见下文激活外环一段）。调和、整备区计数、禁用和不显示层数的提示保留。

盟约卡片不提供右上角关闭按钮，沿用点击卡片外部关闭；移除单独的「当前效果」区块，保留盟约效果说明。标题中的「阶段Ⅰ／Ⅱ／Ⅲ……」与顶部盟约栏圆盘上方的罗马数字相同（`gameLogic` `bondStage`，§37.341）。规程按当前生效效果的官方阶段表（`phaseType` / `phaseCounts`）计算：人数型（`PEOPLE_COUNT`）取激活阶数（tier），助力的高档也就沿用服务器「名字或精锐状态不同」的算法（官方阶段等级是否这样算未定，录像里没有助力的圆盘，[ASSUMED]）；层数型（`STACK_COUNT`：迅捷、灵巧、突袭、投资人、奇迹、远见）数层数达到了几个表项，临时层数也算（[ASSUMED]）；无阶段型（`NONE`：调和、协防干员、独行）为 0。阶段为 0 时（例如远见不足 80 层）不显示阶段标签，只显示激活勾选。盟约各期没有阶段：官方录像里盟约卡片没有阶段标签，阶段一律为 0（`gameLogic` `bondPhased`：版本配置 `config.version.family` 为 `regulation` 才画阶段；§37.342）。规程里没有阶段表的插件盟约取激活阶数（[ASSUMED]），盟约各期的插件盟约同样没有阶段。未激活及本局禁用分别显示对应状态。

禁用圆盘的内盘与外环一起灰显；相机避让常量与 CSS 顶部位置保持一致（#923）。

未激活盟约的人数和「尚未激活」状态合并显示在 `bondDetail/bond_inactive_bg` 红色背景上；已激活时显示勾选和当前阶段。

临时层数的显示按维护者提供的官方机制：卡片内普通层数下方，以金黄色显示「+临时层数」；卡片外顶部盟约栏在有临时层数时，以金色显示普通与临时层数的合计。本人战斗结束后保留临时加值，联防原样继承且不再叠加，下一次进入休整期转换后恢复白色普通层数。临时显示数据与普通层数分别传递，按盟约所属玩家读取，不能叠层的盟约继续隐藏数字。

盟约卡片的标题、层数与右上角背景固定，下方描述和干员头像共用独立的纵向滚动区，滚动时不移动顶部内容。

盟约卡片的成员头像列表隐藏本局禁用的干员（包括禁用自选干员），仅过滤卡片展示，不改变禁用规则、成员数据或其他界面的显示。

盟约卡片的干员头像使用 `ui/gameComponents.js` 中的通用 `SquareOperatorThumb` 方形组件，不切角；通用 `UnitThumb` 及其在开局信息、统计和其他界面的样式保持原样。

局内顶部盟约栏移除人数角标；规程的圆形正上方按阶段显示罗马数字Ⅰ／Ⅱ／Ⅲ（官方阶段等级，见上文盟约卡片的「阶段」标签；战斗中按实时层数计算，层数越过表项时数字随之变化）；未激活或阶段为 0 时不显示。盟约各期的圆形上方不画数字：四期 31 段官方录像里约 200 个圆盘，激活与否、哪一档、多少层都没有数字（例如 BV1yyC9BPEXV 1600 s 维多利亚 7 人 155 层，BV1gLUGBrEv2 p1 728 → 729 s 迅捷越过 40 层；§37.342）。阶段素材使用 `hudBondItem/bond_level_3`，Ⅰ和Ⅱ按原像素列裁出，层数仍显示在圆形内。数字压在整圈外环的上沿；盟约栏每格顶部的 .18rem 留白几乎被整圈素材的光晕占满（素材比圆盘每边大出 .147rem），所以盟约各期去掉数字后不留空隙，圆盘也不用移动。干员详情卡盟约条目的提示文字（「已激活 N 阶」）用同一个阶段，阶段为 0 时只写「已激活」（盟约各期总是如此）；条目上的小圆点仍表示人数门槛。

顶部盟约栏的圆形底板和外环使用原版 `bondBoardIcon` 素材：已激活的盟约在每一档都画全亮的一圈外环和点亮的中央盘，规程用没有缺口的 `1_1`，盟约各期用按第一档人数分段的 `N_N`（维多利亚 `3_3`、迅捷 `2_2`、调和和独行 `1_1`）；未激活时按「已有人数／最低激活人数」显示分段进度 `N_k`，零人时保留分段但全部灰显；本局禁用仍使用 `1_0`（`components.js` `bondFrame`，版本由 `gameLogic` `bondPhased` 判断）。盟约卡片左上角的圆盘激活后在两种版本都用 `N_N`（规程也是，见下文激活外环一段）。不再叠加 CSS／SVG 绘制的底板和外环。

局内盟约栏和卡片的专属样式集中在 `public/css/screens/bond.css`；`BondDisc` 的基础及新版样式也统一在此文件，方形头像样式保留在共享样式表，混合 HUD 的布局与隐藏状态规则仍由 game 样式表管理。

所有 `BondDisc` 共用同一套底板和外环布局，包括开局信息确认、本局信息弹窗、本局禁用干员分组、顶部盟约栏（含套用官方主题时的 `.gm__bonds--pf`）、盟约卡片左上角和 UI Kit。完整圆盘素材居中绘制，内盘取其中心放大。未激活的 `N_k` 如果只有裁切后的亮弧，则用 `1_0` 作为底板和内盘，将亮弧按原尺寸放回 65 单位底板中央的 55 单位画布。各段共用画布左上角。内部标志大小独立，悬停不再放大。

已激活（且未禁用）的盟约圆盘在每一档都画全亮的一圈外环和点亮的中央盘，圆盘本身不表示档位。规程用 `bondBoardIcon/1_1`（没有缺口的整圈，§37.340，维护者 2026-11-22）：依据是官服规程截图（PR #923 评论里的第 11 回合），盟约栏里灵巧Ⅱ、精准Ⅰ、不屈Ⅱ、绝技Ⅰ的中央盘和外环完全相同，外环都是完整的一圈；圆盘上方的罗马数字和盟约卡片的「阶段」标签是官方阶段等级（§37.341，见上文），不一定等于档位：激活的调和、协防干员、独行和不足 80 层的远见都不显示，1 档的迅捷满 40 层显示Ⅱ（灵巧只有一个人数门槛，截图里它的Ⅱ来自层数，满 40 层）。盟约各期用 `N_N`，N 是该盟约的第一档人数（`thresholds[0]`，最多 4），每一档都一样：官方录像里维多利亚 7 人（已过第二档 6 人）仍是三段的整圈，迅捷、奇迹是两段，调和是一圈；上方没有数字（§37.342，四期录像，例如 BV1yyC9BPEXV 1600 s、BV1X6wRzhEVU 840 s、BV1Wrw2zZE1x 850 / 950 / 1165 s）。§37.340 曾按维护者的决定让盟约各期也画 `1_1`（当时没有盟约录像），已由录像取代。盟约卡片左上角的圆盘不同：同一张规程截图里打开的不屈卡片（门槛 [2,3]，3 人，已激活）圆盘是两段的 `2_2`（正上方和正下方各一个缺口），所以卡片圆盘激活后在规程也按第一档人数画 `N_N`（限在 1–4，`[1]` 为 `1_1`），和盟约各期一样（`bondFrame` / `BondDisc` 的 `split`，卡片传 true；§37.342 复审后的修正）；盟约各期的卡片圆盘本来就是 `N_N`（BV1yyC9BPEXV 1600 s 维多利亚卡片三段）。卡片里未激活和本局禁用的圆盘照旧画进度 `N_k` 和 `1_0`（截图里没有这两种卡片）。分段外环只表示未激活时的人数进度，这时中央盘是灰的；独行超过 `maxCount`（1）时已失效，圆盘和外环都置灰（`1_0`），盟约栏、详情及同盟速查一致。其余人数已达到最低激活人数却未激活时例外，画全亮的 `N_N`（中央盘点亮，按 77 单位的尺寸，[ASSUMED]：很少见，官方截图里没有这种情况）。开局信息确认、本局信息和本局禁用干员分组里还没有达到任何档位，那里的圆盘不带档位（`data-tier`）；未禁用的圆盘按本版本的激活外环画（规程 `1_1`，盟约各期按第一档人数的 `N_N`，不跟卡片圆盘；盟约各期的开局信息确认没有录像核对，[ASSUMED]）。盟约版本套用规程主题（`.gm__bonds--pf`）时外环同样按盟约各期的规则画（[ASSUMED]：主题换外观，不换版本的规则）。PR #994（§37.336）曾让外环按档位分段、只点亮中央盘，已由此取代。“阵容不完整”角标绝对定位在圆盘右上方，不参与内部网格排版。

同盟速查依各行内容统一分配两列宽度：优先完整显示最长的干员名单，盟约栏至少与干员栏等宽；不足时两列等宽并独立横向滚动。随内容及可用空间变化重排。

盟约栏、同盟盟约速查及其卡片的 ‹ › 共用 `stripBondList` 的显示资格：`noStack` 盟约的内部层数不显示，不能单独使零人且未激活的盟约留在栏内；仍有成员或已激活时显示。可叠层盟约仍可因已有层数保留。

规程的 `noStack` 盟约显示激活状态且没有层数；零人且未激活时，服务端不会因过时的内部计数保留其条目。盟约各期仍保留内部层数，界面按上文的共同筛选隐藏无成员图标。
参见 [noStack 层数规则修正](../research/no-hidden-bond-layers-20261125.md)。

`components.css` 不再包含旧版 `BondDisc` 的 SVG 圆环、渐变底板及悬停缩放规则；各页面继续按自身布局设置圆形尺寸和名称字号。

盟约卡片内，在场普通干员显示绿色边框，在场精锐干员保留金色边框及在场光晕；所有不在场干员统一使用原版 `bondChar/avatar_border` 灰色边框，不影响通用头像组件的其他使用处。

`BondGlyph`、干员详情盟约标签 `.dbond`、本局信息标签 `.ibond` 及详情卡盟约计时行的专属样式统一在 `bond.css`；与头像等组件共用的网格约束仍保留在共享样式表。

盟约卡片切换箭头与侧边预留的像素尺寸接入 `--sp-ui`，箭头保留 32px 点击下限；方形头像缺图文字和替补标记接入 `--t`。盟约栏的测量回退和测试面板边界同步当前顶部位置与阶段文字占位，仍优先使用实际 DOM 测量。

The centralized voice picker shows one operator per table row: name, independent checkboxes for available dubs, and a preview button. Column headers remain visible while scrolling; narrow screens can scroll horizontally.

下载资源管理 is the single title-screen entry for voice download selection (first and initially active), download, local import and completeness checking. Opening the manager or a section starts no transfer; downloading needs its explicit action. Switching sections unmounts the old panel and pauses downloads or cancels imports without deleting stored bytes. The common dialog owns closing and focus trapping.

检查资源 requires all non-voice manifest resources and one complete manifest-listed dub per voiced charId,
regardless of download selections. Unvoiced operators are exempt. A status-200 import-cache or HTTP-cache entry
counts when its content-type is not HTML and `Content-Length` is not zero, without reading the body. The worker
does not answer `cache: 'only-if-cached'`, so the HTTP cache can, and missing art is never fetched. A partial dub
or an unverifiable file cannot satisfy a requirement. Only manifests may use the network. Results include missing
files and operators; cancellation or invalid manifests cannot report completeness. `public/js/resourceCheck.js`
exposes the checker and pure planning/summary functions for downstream deployments. 下载素材 uses the multi-language
selections from 干员语音.

### Complete equipment HUD

Prep unit equipment icons show every actually carried item, including zero-slot equipment, without drawing empty
capacity. Icons retain their existing size; rows have at most three items, centred independently and balanced:
four uses 2+2, five 3+2, six 3+3, with additional rows when needed. The bottom edge remains fixed and extra rows grow
upward. Progress text clears the bottom row even at minimum icon size. [ASSUMED, presentation] This balanced layout
is a remake UI choice, not a claim about official-game spacing. No equipment capacity or simulation rule changes.


### MapEffect 与有限粒子的独立生命周期

官方客户端 `battle/prefabs/effects/map.ab` 的 `map_promote_01` 根为 MapEffect；四片静态 Quad 使用 `map_promote_04` 滚动材质，`_MainUSpeed=0.5`。附带的非循环粒子系统持续 2 秒，粒子渲染器禁用，并不代表静态网格应在两秒后消失。

原 compileEffect 不识别 MapEffect，播放完有限粒子后回收整个实例。现在识别启用的 MapEffect，由地图持有至 stop／kill／clear；粒子照常结束，材质时间连续，不反复重播或按 effect ID 特判。保留结束延迟、最大时长、销毁、池复用和普通特效完成规则。

本 PR 仅修复通用播放器，不新增地图地块声明或第二套地形特效管理器，不复制本服 TerrainFx，也不与主线 syncGrassFx 重复播放。源石／沼泽等新地形接入属于后续地图系列；开发特效查看器可用真实 map_promote_01 独立复现和截图。

这是客户端字段确定的生命周期语义，不改变 shader、深度或模拟规则，不提交提取出的游戏资源。

临时层显示统一读取 Battle 临时账本的 detached snapshot，经 InPageSimHost／Worker／runner 传递，包含 Boss 新增和联防继承的临时层。
卡片保留普通层数与金色 `+N`，顶部条显示金色合计。只展示当前战场所属玩家的临时值，本人战斗结束和 SETTLE 保留，下一次进入休整期才清除；切换战场时读取对应玩家的池；
有临时值时普通基数取该场战斗的普通副本，避免较新的结算视图把已转换收益重复加入合计。


### Map-owned terrain effects and depth

Regulation's concealment, active Originium and mire glyphs use the Tile `_effect` prefabs from the official
`battle/prefabs/[uc]tiles.ab`: `mapeff_079_dikuai_01`, `map_promote_01`, `mapeff_mud_ground_01`. A separate
OfficialFx instance holds these map loops, so battle clear/finish does not remove them. Their original ZTest is
preserved; a heightfield of the current drawn board cells supplies the independent effect canvas with tile-top
and wall depth, including the bench in front of MAP09's lowest concealment tile. Hidden cells contribute zero.
The depth geometry is reused until stage, view/area or tier changes. A missing or pending effect keeps its fallback;
quality/mode changes and view teardown cancel outstanding handles. No extra dash/teleport particles are invented.
Fresh pieces export `tileDepthHeights` per group from MapSettings.highlandHeight for wall and bench occlusion.
Re-extract scenes to get that optional metadata; older packs keep the existing board-height approximation. This is
not an exact reconstruction of decorative meshes and does not change unit positions, simulation or battle ownership.

### Regulation Ready with overflow

The button and shortcut permit Ready with pending overflow after a confirmation that temporary operators/equipment
will be destroyed on battle entry; summons return next prep. Funds and unused-command reminders share the same
dialog. Muting the command reminder never suppresses the overflow warning. Source: official multiplayer Ultimate
screenshots supplied 2026-11-27.

### Test room sidebar

Only the host of a marked test match mounts the sidebar. The original command editor and its audit view remain available. The sidebar sends validated `g.test` commands. Pending absolute bond edits are coalesced per bond. The host receives the enemy plan, queued round, practice mode and damage samples in `m.private.testPanel`.

[ASSUMED] Practice is a web testing aid. A practice round runs on the server so live enemy additions and the persistent target share one simulation. The host gets a separate field. Other players retain normal fields. The next round restores the match's combat setting. No practice results are eligible for ordinary records.

The practice seat keeps its actual report but skips settlement and 联防, even with the normal wave present. When every boss field is practice, ending it leaves both pools alone and opens a fresh prep for the same stage unless a jump was queued. A real boss field still decides the outcome. See [PLAYING.md](../PLAYING.md) for the shared timer, extra waves and one-time bond effects.
