# Regulation Sarkaz death summons (2026-11-13)

## Cause

The pinned table already contains the child ids and delays. However, `REGULATION_KITS` had no entries for child
soldiers / mechanics (both forms), bombardiers (both forms) or the bone defender. Their death events therefore had
no handler. Existing chain casters and hatred collectors did have death handlers, but `replaceLater` scheduled an
ordinary callback: with no living enemy or pending wave, `_checkEnd` cleared the field before the timer could run.
This second bug also affected the two rock spiders sharing the helper. It was not a missing art asset.

## Fix and sources

- Child soldiers and mechanics: `deathrattle.enemy_key`, `deathrattle.delay` (one child after one second).
- Bombardiers: `Attack.enemy_key`, `Attack.delay` (one child after one second), confirmed against PRTS's death talent;
  this does not implement their separate delayed-bomb attack.
- Bone defender: `Summon.enemy_key`, `Summon.cnt` (two Blood Ambers), using the existing bone torturer's stationary
  Blood Amber path. This does not implement its separate attack-speed debuff or anti-witchcraft bomb interactions.
- Punishers: PRTS describes replacement on death, with no one-second delay. Remove the old explicitly assumed delay.
- Delayed replacements use `after(..., { holdsBattle:true })`; zero delay spawns immediately. The hold exists only
  until the callback fires and does not extend the normal time limit. Existing children still have to be cleared.
- Only `reason:'killed'` triggers a summon. Leaks do not, and the death talent is not silenceable. The current helper
  preserves remaining routes, parent player attribution and stat modifiers, without copying bounty rewards or
  changing the wave capsule denominator. Exact native nearest-passable-tile placement / random scatter remains
  the pre-existing approximation; no new random draw or pathing rule is introduced here.

The [field receipt](sarkaz-death-spawns-20261113.json) contains the relevant pinned `6f63c14e` talent fields and
source URLs. Representative sources: [soldier](https://prts.wiki/w/萨卡兹子裔战士),
[mechanic](https://prts.wiki/w/萨卡兹子裔工匠), [bombardier](https://prts.wiki/w/萨卡兹子裔毁击者),
[punisher](https://prts.wiki/w/萨卡兹子裔责罚者), [bone defender](https://prts.wiki/w/萨卡兹骸骨卫士长).
The seven newly mapped ids occur only in the Regulation table among the installed official version datasets.
No generated JSON, old-season kit, global death dispatcher, other delayed FX or bounty pool is changed.

## Verification

The focused regression covers all twelve child-replacement variants, the bone defender's two stationary Blood
Ambers, silence, leaks, last-enemy completion, remaining routes, owner/source attribution, inherited stats and
non-duplicated bounty rewards, plus the shared four-child spider callback. Existing Regulation enemy tests also pass.
Full simulation/golden and browser verification remain deferred; expected golden files are not edited speculatively.
The upstream PR is limited to this death-summon lifecycle fix; deployment is outside its scope.

## Goal leaks

`replaceLater` set `countInTotal: false` on the child. The field's scheduled wave counter already excludes
runtime spawns, so this override instead suppressed leak accounting and marked the round perfect after a child
reached the goal. The four children now use the pinned enemy table's default target value of 1. The same value is
listed for [大君之触](https://prts.wiki/w/大君之触), [仁慈之触](https://prts.wiki/w/仁慈之触),
[大君之赐](https://prts.wiki/w/大君之赐) and [慷慨之赐](https://prts.wiki/w/慷慨之赐).
The same hook spawns 畸变赘生物 and 畸变恶性瘤 when 变异沙地兽, 变异岩蛛 or 变异巨岩蛛 is defeated. Both children
have an explicit `lifePointReduce = 1` in both Regulation enemy tables. Both tables leave `notCountInTotal` unset on
all six child records. The parent records identify the children in `talentBlackboard`, and the giant rock spider also
has a separate `SummonToken` skill. [First half enemy table](https://github.com/Kengxxiao/ArknightsGameData/blob/6f63c14e27b847ef74b53b00fe51fc322b3cd7ff/zh_CN/gamedata/levels/enemydata/enemy_database.json),
[second half enemy table](https://github.com/Kengxxiao/ArknightsGameData/blob/9a71210244df6a1db918b9637a43418c4727a5fd/zh_CN/gamedata/levels/enemydata/enemy_database.json).

[ASSUMED] Death spawns use the child record's default leak eligibility. The tables identify the source and child
records, and official footage of a death spawn reaching the goal would verify the inheritance directly. The giant
rock spider's periodic skill summons were not covered by the death-spawn fix. Normal rounds charge one LP per counted
leak, and leader rounds use `lpr`. Normal-field leaks can re-enter 联防, where children born during the fight carry
`uniteRuntime` and are exempt from the LP charge.

## Walking runtime summons (follow-up)

Four paths outside `replaceLater` overrode the child's leak eligibility. In both Regulation enemy tables linked above,
all child records below have `lifePointReduce = 1` and are not marked `notCountInTotal`.

| Parent | Trigger in extracted data | Child |
| --- | --- | --- |
| 萨卡兹子裔寄生者 | `Aura.enemy_key` | 大君之赐 |
| 变异巨岩蛛 / α | `SummonToken.enemy_key` | 畸变赘生物 / 畸变恶性瘤 |
| 蕴核 / 异光体饲育者 | `0.enemy_1`, `0.enemy_2`, `0.enemy_3` | 微核沉积者, 集养者, 掠食者 |
| 诡核 / 异光体集养者 | skill `0.enemy_key` | one same-key split child |

PRTS: [大君之赐](https://prts.wiki/w/大君之赐),
[变异巨岩蛛α](https://prts.wiki/w/变异巨岩蛛α), [畸变恶性瘤](https://prts.wiki/w/畸变恶性瘤),
[蕴核饲育者](https://prts.wiki/w/蕴核饲育者), [诡核集养者](https://prts.wiki/w/诡核集养者).

[ASSUMED] Walking children inherit their record's normal leak eligibility in these specific summon contexts; direct
official-game footage of each child reaching the goal is not yet available. Runtime children remain outside the
scheduled counter (`inTotal`); stationary Blood Ambers retain their exception. Normal-field leaks may re-enter 联防,
while children born inside 联防 use its existing `uniteRuntime` exemption.
