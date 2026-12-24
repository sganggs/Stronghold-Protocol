// 协议数据库 (§37.403): the contents of 规程's official database window — 卫戍百科 (four tabs of rules) and 更新日志 (the
// season's update log) — and the pure helpers its screen (screens/protocolDb.js) reads. No DOM, no Preact: unit-tested.
//
// Where the official window gets its contents: neither page is in the client's data. The 11-08 client opens both as web
// views (prefabs act_auto_chess_web_state / act_auto_chess_update_log_web_state of ui/autochess/[uc]autochessouter.ab:
// a blur image and a root view, nothing else), and the pinned activity table has no text of either.
//   * 卫戍百科: the text below is the official page's, transcribed from the owner's recording of 2026-11-30 (0:20 – 1:05),
//     word for word — its doubled 「的的」 and the last 自选编队 sentence without a full stop included; the official
//     dark-green highlights are kept as the game's own markup (<@autochess.dgreen>…</>, ui/richText.js → .rt-mint). The
//     official page illustrates its sections with crops of re-drawn versions of the mode's tutorial pages; we show the
//     whole official page of 玩法说明 (ui/guide.js GUIDE_CHAPTERS) that matches each section [ASSUMED: the mapping], and
//     no picture where the official one is not among the nineteen (作战环境, 模拟奖励's tables, 关键目标, the second
//     pictures of 领袖回合 and 装备).
//   * 更新日志: the official log's layout from the same recording (1:05 – 2:30): 首页 (the season's key art) and one entry
//     per update — 序列Ⅰ has 协议开放 (2026.11.8). Its lists (新增 / 轮替 rows, then the cards) name records of the
//     version's own data, in the official order; the cards show that data's texts (bonds.json desc, bands.json desc and
//     totalHp, the leaders' handbook abilities, factions.json types) — the official log words the strategies more vaguely
//     (「指定数量」 where the data has the number) [ASSUMED: the data's wording]. Every list is checked against the data
//     of 第二期下半 (data/) and 规程 (data/versions/act3autochess-v3_1/) by test/ui/protocol-db.test.js: a 新增 record is
//     new in 规程, a 轮替 one is gone, an adjusted one is in both and changed, and 初始生命值 shows only where it changed
//     (as the official cards do). Rotated records are not in 规程's data: their names travel with the log (game names,
//     shown through data.localeName) and their icons come from the shared art manifest.
//     第三期下半 (act3autochess@V3_1_1, the official update of 2026-12-02) shows the update's entry on top of 协议开放, as the
//     official log does since: 「调整 1.0.1」 (2026.12.2). Its in-game wording is not published; its sections and their
//     order are PRTS's transcription (卫戍协议·规程/更新记录, read 2026-12-02), whose structure a community render of the
//     in-game log shares. The lines of what changed (↗ up, ↘ down, ⇒ replaced) are PRTS's words, corrected where the data
//     says otherwise; the tiers, names, 盟约 and new 特质 of its rows are read from the version's data (chess.json,
//     garrisons.json, bonds.json, items.json, enemies.json), so they follow the data's texts and their translations.
//     test/ui/protocol-db.test.js checks it against 第三期上半's and 第三期下半's data the same way. 规程 3.1.2 adds 「调整 1.0.2」
//     (2026.12.23) on top: the difficulty change, in the official notice's own words (§37.551).
// Every 盟约 version has the window too (§37.406, the owner's request of 2026-11-30): its 卫戍百科 is the same official
// page without the blocks that hold only in 规程 (`only: 'regulation'`: 规程等级 and its cross-level unlocks, the two core
// groups and the coreless rule, 序列 and its periods, 个人模拟 / 极速模拟, the 自选编队 rules and 关键目标) and with one
// line of its own (`only: 'covenant'`: 盟约's draw, the briefing legend's 阵容不完整 rule) [ASSUMED: the selection — no
// 盟约 version of the official page exists]; 盟约 has no update log (logEntries is empty, the window shows 卫戍百科 only).

import { N_ } from '../../../shared/i18n.js';
import { fillShowTags, garrisonShowStart } from './showTags.js';

/** Highlight markup of the official text (the game's own style id: autochess.dgreen → .rt-mint). */
export const WIKI_HIGHLIGHT = 'autochess.dgreen';

const h = (text) => Object.freeze({ h: text });
const p = (text) => Object.freeze({ p: text });
const li = (text) => Object.freeze({ li: text });
const note = (text) => Object.freeze({ remark: text });
const pic = (key) => Object.freeze({ pic: key });
/** A block that holds in one family only ('regulation' | 'covenant', config.version.family; 盟约 versions are covenant). */
const only = (family, block) => Object.freeze({ ...block, only: family });
const reg = (block) => only('regulation', block);
const cov = (block) => only('covenant', block);

/**
 * 卫戍百科's tabs in the official order, each a list of blocks: { h } a section heading, { p } a paragraph, { li } a
 * bullet, { note } the underlined warning, { pic } a 玩法说明 page (guide/<key>). Texts are msgids (official markup kept).
 * `only`: the family the block holds in (wikiBlocks), none for both.
 * @type {ReadonlyArray<{ id: string, name: string, blocks: ReadonlyArray<{ h?: string, p?: string, li?: string, note?: string, pic?: string, only?: string }> }>}
 */
export const WIKI_TABS = Object.freeze([
  Object.freeze({ id: 'basics', name: N_('基础规则'), blocks: Object.freeze([
    h(N_('玩法介绍')),
    pic('autochess_home_1'),
    p(N_('卫戍协议已运行 该协议旨在模拟团队作战，调配资金与干员，抵御多波次进攻直至击败敌方领袖。')),
    h(N_('最终目标')),
    pic('autochess_home_2'),
    p(N_('卫戍协议是一种回合制攻防战的模拟，在战斗过程中休整期与作战期交替，直至击败敌方领袖。')),
    h(N_('休整期')),
    pic('autochess_home_3'),
    p(N_('休整期间每回合可以获得资金，资金可以进行物资购买与干员调度等准备工作。')),
    p(N_('在休整期中获得的干员会进入干员整备区，期间可随意部署和调整处于战场区和整备区的干员。')),
    h(N_('作战期')),
    p(N_('在休整期部署的干员将会按照<@autochess.dgreen>从左至右、从上到下</>的顺序依次部署，并自动进行战斗。')),
    p(N_('敌人<@autochess.dgreen>进入干员的技能范围</>时若技能已准备就绪则会自动开启技能，满足再部署条件时也将在原位置自动部署。')),
    p(N_('敌人将沿其所在入侵点的特定路线入侵，并<@autochess.dgreen>优先攻击最后部署的干员</>。')),
    h(N_('作战期结束')),
    pic('autochess_home_6'),
    p(N_('根据敌人入侵保护目标的数量，将在回合作战期结束后扣除相应的目标生命值，目标生命值归零时则宣告单局模拟结束。')),
    p(N_('需要在限定时间内完成战斗，<@autochess.dgreen>超出一定时间，则视为剩余敌人入侵成功</>。')),
    p(N_('单一回合内最多扣除<@autochess.dgreen>10点</>生命值。')),
    h(N_('联防阶段')),
    pic('autochess_home_7'),
    p(N_('如果有<@autochess.dgreen>参与者防卫失败将进入联防阶段，完美作战的队友会协助进行联防</>。')),
    p(N_('若所有参与者均未完美作战，将会直接扣除目标生命值。')),
    p(N_('联防阶段结束后，如果入侵敌人未被击杀，则会按照存活敌人数扣除目标生命值。')),
    p(N_('联防阶段<@autochess.dgreen>特质的效果不会生效</>。')),
    h(N_('领袖回合')),
    pic('autochess_home_8'),
    p(N_('在最终攻势阶段，所有剩余参与者将<@autochess.dgreen>合并生命值</>，共同面对敌方领袖。')),
    p(N_('所有剩余参与者会进行<@autochess.dgreen>两两分组</>，分配到同一个<@autochess.dgreen>战场的左右两侧</>，部署时需要注意所处的位置。')),
    p(N_('剩余参与者对敌方领袖的伤害会一起累计并以进度条的形式在场地中同步显示。')),
    p(N_('未能成功击败的的敌人入侵保护目标后会进入另一组队友的场地，若两组人员都无法完美作战，则会扣除已合并的生命值。')),
  ]) }),
  Object.freeze({ id: 'simulation', name: N_('模拟细则'), blocks: Object.freeze([
    h(N_('作战环境')),
    p(N_('在卫戍协议中，高难度模拟中敌人攻击的强度更高，作战环境更加恶劣，但奖励也会更加丰厚。')),
    p(N_('正常情况下每完成一个难度等级，将会解锁下一个难度等级。')),
    reg(p(N_('完成<@autochess.dgreen>联合模拟的特定模拟难度可解锁对应的独立模拟规程等级</>，反之亦然。'))),
    reg(p(N_('在独立模拟中<@autochess.dgreen>完成额外目标即可实现跨级难度解锁</>，<@autochess.dgreen>每完成一项可以额外解锁一级规程等级</>。'))),
    reg(p(N_('额外目标包括：'))),
    reg(li(N_('击败隐秘核心；'))),
    reg(li(N_('剩余目标生命值大于一定值；'))),
    reg(p(N_('跨级解锁最多可以解锁至规程等级15，更高难度需要依次完成挑战。'))),
    h(N_('盟约')),
    pic('autochess_handbook_2'),
    p(N_('盟约是卫戍协议中的核心系统，激活后会给战斗提供各种强力作战效果。通过部署拥有对应盟约的干员可以激活盟约。')),
    p(N_('部分<@autochess.dgreen>特质</>可以加强盟约效果，而不同的盟约在强化至一定阶段后也会增强其效果，其中部分盟约可通过部署更多的所属干员提升阶段效果，另一部分盟约则可层数的不断叠加来提升阶段效果。')),
    pic('autochess_handbook_3'),
    p(N_('盟约分为核心盟约和附加盟约，每局模拟开始时会进行盟约随机，随机的结果会影响本局出现的干员。')),
    reg(li(N_('每局模拟中只会出现N个核心盟约，<@autochess.dgreen>任何归属于未随机到的核心盟约的干员将不会出现在调度中心内</>。在独立模拟中，可在两组随机核心盟约中<@autochess.dgreen>选择</>一组进行模拟。'))),
    cov(li(N_('每局模拟开始时会随机抽取部分盟约，这些盟约所含干员阵容不完整：<@autochess.dgreen>所属盟约全部被抽取的干员不会出现在调度中心内</>，被抽取的盟约仍可通过其他盟约的干员或装备激活。'))),
    reg(li(N_('对于无核心盟约归属的干员，若随机盟约中不存在任何其所归属的附加盟约，则这些干员同样不会出现在调度中心内。'))),
    h(N_('策略')),
    pic('autochess_handbook_4'),
    p(N_('不同策略提供的初始生命值和模拟效果有所不同。进行联合模拟时，参与者将和队友轮流选择策略。')),
    p(N_('每个策略均有<@autochess.dgreen>不同的效果与使用条件</>，模拟中可随时关注策略技能的显示，把控策略使用的机会，并为战斗带来巨大助力。')),
    p(N_('成功完成一定次数的卫戍协议后，可解锁特殊的<@autochess.dgreen>策略标识</>，完成更多场次后还能升级该标识。')),
    h(N_('模拟奖励')),
    p(N_('单次模拟结束后，会根据已通过的回合数和难度发放卫戍认证。')),
    p(N_('<@autochess.dgreen>通过模拟可获得的卫戍认证存在上限</>，该上限将在卫戍协议内容更新时进行<@autochess.dgreen>扩充</>。')),
    p(N_('在同一赛季内获得的卫戍认证仅在<@autochess.dgreen>对应赛季结束时清空</>。')),
    p(N_('联合模拟中会根据已通过回合和难度颁发<@autochess.dgreen>联合模拟独有的奖杯</>，累计奖杯数量可提升奖杯等级。')),
    p(N_('同时，联合模拟中系统会记录各种局内成就，并可获得与各个成就相对应的称号奖励。')),
    note(N_('请注意，联合模拟中如果提前主动退出模拟，将无法获得卫戍认证，且频繁退出模拟会导致模拟功能被暂时禁用。')),
  ]) }),
  Object.freeze({ id: 'combat', name: N_('战斗细则'), blocks: Object.freeze([
    h(N_('敌人')),
    pic('autochess_handbook_1'),
    p(N_('每次模拟将随机遭遇一名敌方领袖。')),
    p(N_('每次模拟将随机遭遇多种有特殊能力、或者可以造成特殊伤害的特异敌。')),
    h(N_('调度中心')),
    pic('autochess_home_4'),
    p(N_('每回合休整期开始时，都将获得一定数量的资金，资金可以用于调度干员、装备和升级调度中心。')),
    p(N_('调度中心中出现的干员和装备的阶级不会超过调度中心的等级。')),
    p(N_('休整期结束后，<@autochess.dgreen>未使用的资金会被清空</>，但请注意对于部分策略，存在特殊的资金计算规则。')),
    p(N_('可消耗资金以<@autochess.dgreen>升级</>调度中心，升级后的调度中心会解锁更多的栏位，用于调度干员和新装备。')),
    p(N_('每个休整期开始时会自动根据当前等级刷新一次调度中心，同时在休整期内，博士也可消耗资金来进行额外的手动刷新。')),
    p(N_('冻结可保留当前调度中心的状态并将其保持至下回合的休整期中，若调度中心内出现希望获取但暂时无法调度的干员或装备，可考虑使用冻结功能。')),
    p(N_('若冻结时调度中心内存在空置栏位，其状态不会被保留，下一回合会在该栏位中自动添置新的干员或装备。')),
    h(N_('特质')),
    pic('autochess_shop_4'),
    p(N_('每位预设干员在卫戍协议中都拥有特殊的能力，即特质。特质将在玩法中强化盟约效果、为干员提供额外的加成多种用途。')),
    p(N_('特质多种多样，分别有不同的触发时机。')),
    h(N_('装备')),
    pic('autochess_shop_1'),
    p(N_('协议配置了一批干员在休整期穿戴后将获得特殊效果的道具，部分装备效果为持续效果，也存在部分拥有使用次数特性的装备。')),
    p(N_('在售出干员、干员晋升，以及装备升级时，已配置的装备均会<@autochess.dgreen>返回</>整备区并需要重新进行配置，余剩的装备只能进行<@autochess.dgreen>销毁而不可售出</>。')),
    p(N_('拥有两件同名的装备可将其升级为一件更高级的装备。')),
    p(N_('部分特殊装备可进行装备组合，将其组合为一件更为强大的装备，组合装备可为干员带来包括提供额外的盟约等效果在内的多种加成。')),
    h(N_('机变阶段')),
    pic('autochess_home_5'),
    p(N_('特定回合的休整期会出现特殊阶段，可提供轮流获取或购买装备、挑选悬赏挑战，以及调整战斗加成的机会。')),
    p(N_('机变阶段有轮选和共选两种选择模式，其中轮选是各个参与者不可选择重复选项的模式，共选则是所有参与者可以选择同一个选项的模式。')),
  ]) }),
  Object.freeze({ id: 'protocol', name: N_('协议规则'), blocks: Object.freeze([
    reg(h(N_('协议更新方式'))),
    reg(p(N_('卫戍协议会以长时间赛季化的形式进行，每个赛季称为一个<@autochess.dgreen>序列</>，每个序列包含活动期和名为<@autochess.dgreen>协议修订期</>的休赛期，以及<@autochess.dgreen>协议终止期</>。'))),
    reg(p(N_('活动期间将开放多难度独立模拟和联合模拟，完成<@autochess.dgreen>活动期间的关键目标</>可获得大量卫戍认证。'))),
    reg(p(N_('活动期间系统将进行一次<@autochess.dgreen>内容更新</>，届时会有新的内容进入模拟之中并供参与者进行挑战。'))),
    reg(p(N_('协议修订期内仅开放供单人游玩的特殊模拟，常规的多难度独立模拟和联合模拟以及相关的模拟目标挑战将不再开放。'))),
    reg(p(N_('在协议修订期仍可进行功勋兑换处的奖励兑换，若当前未达卫戍认证获取上限，可通过特殊模拟获得少量认证。需注意，<@autochess.dgreen>协议终止期</>结束后将视为本序列结束，届时未使用的卫戍认证将被清空。'))),
    h(N_('模拟类型')),
    reg(p(N_('本次模拟分为<@autochess.dgreen>个人模拟</>和<@autochess.dgreen>联合模拟</>两种，其中不同模式的模拟有不同的难度分级。'))),
    p(N_('联合模拟是与其余一到三名参与者共同进行模拟的模式，部分奖励如奖杯和模拟称号等将只能在联合模拟中获得。')),
    reg(p(N_('独立模拟具有更多的挑战难度，并且可以在完成特殊挑战内容后快速解锁更高难度的挑战（快速解锁限于规程等级15之前）。'))),
    reg(p(N_('本次将新增只有一个难度的极速模拟模式，在极速模拟中模拟回合数更少，可供参与者进行快速体验。'))),
    h(N_('调度手册')),
    pic('autochess_shop_1'),
    reg(p(N_('每个序列的卫戍协议中都将指定一批<@autochess.dgreen>预设干员</>参与模拟，若博士<@autochess.dgreen>拥有对应干员则可以直接在模拟中使用</>。'))),
    p(N_('每位干员可归属于1至3个盟约。模拟中的部分装备可以提供额外的盟约效果。')),
    p(N_('调度手册可以用于查看干员的所属盟约、特质等，并可以快捷调整干员进入模拟后的技能和所使用的模组。')),
    p(N_('本次卫戍协议中设置了一批<@autochess.dgreen>特许干员</>，即使<@autochess.dgreen>未持有指定干员也可在模拟中直接使用</>。')),
    p(N_('对未持有的预设干员，将编入原型干员进行替代；也可使用好友的同名助战干员替代。')),
    pic('autochess_shop_6'),
    p(N_('最多可以申请<@autochess.dgreen>30</>位助战干员。')),
    reg(p(N_('可在调度手册中将不存在于当前预设干员列表、但参与者独自拥有的六星干员编入自选编队，自选编队中的干员只会归属于其阵营对应的核心盟约'))),
    reg(p(N_('可为调度中心中的<@autochess.dgreen>五六阶</>各自至多编入<@autochess.dgreen>六位干员</>，每次模拟时可至多带领其中各两位干员进入模拟。需注意，若自选编队中的干员所属的核心盟约在模拟中被禁用，即便选中该干员也无法让其出现在调度中心之中。'))),
    h(N_('干员')),
    pic('autochess_shop_2'),
    p(N_('卫戍协议模拟中，不同阶位的干员属性将被<@autochess.dgreen>限制并固定</>。')),
    pic('autochess_shop_3'),
    p(N_('<@autochess.dgreen>提升已持有的干员</>，将为卫戍协议中同名的干员提供加成。')),
    reg(h(N_('关键目标'))),
    reg(p(N_('完成关键目标可获得卫戍节点，累计卫戍节点可获得大量卫戍认证，通过完成关键目标获得的卫戍认证不会计入到当前序列的获取上限之中。'))),
    reg(p(N_('在内容更新时，模拟系统将更新一批新的关键目标。'))),
    reg(p(N_('<@autochess.dgreen>关键目标仅在活动期间开放挑战</>，协议修订期后关键目标将不可用，届时无法继续完成关键目标或领取奖励。'))),
  ]) }),
]);

/**
 * A tab's blocks for a family: the shared ones and that family's own (`only`). 规程 shows every official block.
 * @param {{ blocks?: ReadonlyArray<any> }|null|undefined} tab @param {'regulation'|'covenant'} [family]
 */
export function wikiBlocks(tab, family = 'regulation') {
  return (tab?.blocks || []).filter((b) => !b.only || b.only === family);
}

/** The wiki tab with `id`, else the first. @param {string|null|undefined} id */
export function wikiTab(id) {
  return WIKI_TABS.find((x) => x.id === id) || WIKI_TABS[0];
}

/**
 * The section headings of a wiki tab with the index of their block (for the reader's anchors).
 * @param {{ blocks: ReadonlyArray<any> }} tab
 * @returns {Array<{ index: number, name: string }>}
 */
export function wikiSections(tab) {
  const out = [];
  (tab?.blocks || []).forEach((b, index) => { if (b && b.h) out.push({ index, name: b.h }); });
  return out;
}

/**
 * The update log of each 规程 version: entries in the official order, the newest first (1:05 – 2:30 of the 2026-11-30
 * recording; 规程 3.1.1 puts 调整 1.0.1 above 协议开放, 3.1.2 调整 1.0.2 above both). An entry's sections have their 新增 row (`added`: ids of records of
 * the section's `kind`, or [kind, id] pairs for the enemies' mixed row) and 轮替 row (`rotated`: [id, game name] — the
 * record is not in this version's data), then groups. A group of cards (`kind` bond | band | boss | type; `ids` null: the
 * section's 新增 row; `hp`: the adjusted strategies whose 初始生命值 changed — the only ones whose card shows it, as
 * officially; `changes`: card id → what changed, blocks of msgid lines under an optional `head`, the condition they fall
 * under), or a group of rows (`rows`, 调整 1.0.1 on):
 *   op       operators of this version's data: { id } shows its 特质 (the first of garrisonIds), { id, garrison } that
 *            特质 (one it gained), both read from garrisons.json with the elite's numbers after a slash (traitLines);
 *            { id, text } a line of what changed (a msgid);
 *   out      rotated operators, not in this version's data: [charId (the art), game name, tier];
 *   members  the 盟约调整 table: [chess id, bond ids it joined, bond ids it left];
 *   item     equipment: { id, text };
 *   enemy    enemies taken out of the draw (their factions.json weight 0): enemy keys;
 *   text     plain lines (msgids).
 * A group is headed by its `name` (a msgid), by its `mark` (调整 1.0.1's subsections, PRTS's marks: add 新增, more 增加,
 * out 轮替, remove 移除, adjust 调整, change 变更 — their words in screens/protocolDb.js markWord), or by nothing (its
 * section's header heads it). `src`: the entry's source line (default: the data's texts).
 */
const OPEN = Object.freeze({ id: 'open', name: N_('协议开放'), date: '2026.11.8', sections: Object.freeze([
  Object.freeze({ id: 'bonds', name: N_('盟约调整'), icon: 'link', kind: 'bond',
    added: Object.freeze(['ursusShip', 'iberiaShip', 'lethaniaShip', 'docShip']),
    rotated: Object.freeze([Object.freeze(['lateranoShip', '拉特兰'])]), // i18n-ignore (a game name: data.localeName)
    groups: Object.freeze([
      Object.freeze({ id: 'bonds-new', name: N_('新增盟约'), kind: 'bond', ids: Object.freeze(['ursusShip', 'iberiaShip', 'lethaniaShip', 'docShip']) }),
      Object.freeze({ id: 'bonds-changed', name: N_('盟约效果调整'), kind: 'bond',
        ids: Object.freeze(['yanShip', 'sargonShip', 'kjeragShip', 'siracusaShip', 'kazimierzShip', 'egirShip', 'visiShip', 'arcaneShip']) }),
    ]) }),
  Object.freeze({ id: 'bands', name: N_('策略调整'), icon: 'rook', kind: 'band',
    added: Object.freeze([
      'band_rich', 'band_random', 'band_price', 'band_support', 'band_closeout', 'band_bonus', 'band_smith',
      'band_equipment', 'band_pudd', 'band_limit', 'band_jenga', 'band_dance', 'band_prepfin', 'band_breakaway',
      'band_transfer', 'band_protect', 'band_treasure', 'band_survive', 'band_evolve', 'band_mech', 'band_sell',
      'band_high', 'band_kazimier', 'band_siracusa', 'band_victoria', 'band_egir', 'band_lethania', 'band_ursus',
      'band_yan2', 'band_iberia', 'band_kjerag2',
    ]),
    rotated: Object.freeze([
      ['band_orchid', '梓兰'], ['band_ermengard', '埃芒加德'], ['band_kirara', '绮良'], // i18n-ignore (game names)
      ['band_paganini', '潘格尼尼'], ['band_humus', '休谟斯'], ['band_yu', '余'], ['band_doberm', '杜宾'], // i18n-ignore (game names)
      ['band_cathy', '凯瑟琳'], ['band_malkie', '马克维茨'], ['band_makiri', '松桐'], // i18n-ignore (game names)
    ].map((x) => Object.freeze(x))),
    groups: Object.freeze([
      Object.freeze({ id: 'bands-new', name: N_('新增策略'), kind: 'band', ids: null }),
      Object.freeze({ id: 'bands-changed', name: N_('策略效果调整'), kind: 'band',
        ids: Object.freeze(['band_copy', 'band_damaztic', 'band_takecare', 'band_shield', 'band_upgrade', 'band_fund', 'band_mess', 'band_bond',
          'band_sargon', 'band_sarkazb', 'band_weakness', 'band_mlynar', 'band_yan', 'band_kjerag', 'band_gain', 'band_substitute']),
        hp: Object.freeze(['band_damaztic', 'band_takecare', 'band_shield', 'band_mess', 'band_bond', 'band_sargon', 'band_sarkazb',
          'band_weakness', 'band_mlynar', 'band_yan', 'band_kjerag', 'band_substitute']) }),
    ]) }),
  Object.freeze({ id: 'enemies', name: N_('敌人调整'), icon: 'skull', kind: null,
    added: Object.freeze([['type', 'REBORN'], ['type', 'CRITIC'], ['boss', 'boss_12'], ['boss', 'boss_13'], ['boss', 'boss_11'], ['boss', 'boss_17']]
      .map((x) => Object.freeze(x))),
    rotated: Object.freeze([]),
    groups: Object.freeze([
      Object.freeze({ id: 'bosses-new', name: N_('新增领袖'), kind: 'boss', ids: Object.freeze(['boss_12', 'boss_13', 'boss_11', 'boss_17']) }),
      Object.freeze({ id: 'types-new', name: N_('新增战术特训敌人'), kind: 'type', ids: Object.freeze(['REBORN', 'CRITIC']) }),
    ]) }),
]) });

/** A block of change lines under a card: `head` the condition they fall under (null: none), then the lines (msgids). */
const chg = (head, ...lines) => Object.freeze({ head, lines: Object.freeze(lines) });
/** An operator row: its 特质 (no `more`), or `more` — a line of what changed (a msgid) or { garrison } (a 特质 it gained). */
const op = (id, more = null) => Object.freeze({ id, ...(typeof more === 'string' ? { text: more } : more) });
/** A 盟约调整 row: the operator, the bonds it joined, the bonds it left. */
const member = (id, joined, left = []) => Object.freeze([id, Object.freeze(joined), Object.freeze(left)]);

// 调整 1.0.1 (2026.12.2): 第三期下半's update, in PRTS's sections and order (the header). Corrections from the data (data
// wins): 耶拉's summon is “不眠雪山” (PRTS: 雪山巨人); 折光's 层数 went +4 / +8 → +3 / +6 as well (PRTS leaves it out; the
// wording of that half [ASSUMED]); 承曦格雷伊's three items in the data's order and words; every tier is the data's — 归溟幽灵鲨
// is Ⅳ and 隐德来希 Ⅴ there (PRTS: Ⅵ), each moved to the end of its tier's rows [ASSUMED: the place]. 诗怀雅's new 特质
// reads 一枚 / 两枚“盟约之币” as the data words it (PRTS: 1/2个). PRTS's ASCII colons and its spaces after a colon are
// written the full-width way of the other lines.
// [ASSUMED] the title: PRTS's 「调整 1.0.1」 — the in-game title is not published.
const ADJUST_101 = Object.freeze({ id: 'adjust101', name: N_('调整 1.0.1'), date: '2026.12.2',
  src: N_('各项调整的说明取自 PRTS 整理的更新记录（游戏内原文未公开），卡片、干员、特质与装备的文字取自本版本的官方数据。'),
  sections: Object.freeze([
    Object.freeze({ id: 'bonds', name: N_('盟约调整'), icon: 'link', groups: Object.freeze([
      Object.freeze({ id: 'bonds-changed', kind: 'bond', ids: Object.freeze(['yanShip', 'siracusaShip', 'kjeragShip', 'sargonShip', 'kazimierzShip']),
        changes: Object.freeze({
          yanShip: Object.freeze([chg(N_('<在场6名不同的【炎】干员>'), N_('附加随机元素损伤比例：6% ↗ 20%'),
            N_('全场敌人元素损伤恢复增加速度：(40+0.3×层数)% ↗ (80+1.5×层数)%'))]),
          siracusaShip: Object.freeze([chg(N_('<在场6名不同【叙拉古】干员>'), N_('撤销修改'))]),
          kjeragShip: Object.freeze([chg(N_('<在场6名不同【谢拉格】干员>'), N_('撤销修改'))]),
          sargonShip: Object.freeze([chg(N_('<在场6名不同【萨尔贡】干员>'), N_('干员技能持续期间，流沙地面每秒法术伤害：(800+4×层数) ↗ (1200+8×层数)'))]),
          kazimierzShip: Object.freeze([chg(N_('<在场6名不同的【卡西米尔】干员>'), N_('【卡西米尔】干员开启技能或部署后真实伤害攻击力比例：65% ↘ 55%'))]),
        }) }),
    ]) }),
    Object.freeze({ id: 'bands', name: N_('策略调整'), icon: 'rook', groups: Object.freeze([
      Object.freeze({ id: 'bands-adjust', mark: 'adjust', kind: 'band', ids: Object.freeze(['band_iberia', 'band_bonus']),
        changes: Object.freeze({
          band_iberia: Object.freeze([chg(null, N_('取消局内解锁条件'))]),
          band_bonus: Object.freeze([chg(null, N_('初始生命值：24 ↘ 18'))]),
        }) }),
      Object.freeze({ id: 'bands-change', mark: 'change', kind: 'band', ids: Object.freeze(['band_siracusa', 'band_kjerag2']),
        changes: Object.freeze({
          band_siracusa: Object.freeze([chg(N_('<在场6名不同【叙拉古】干员>'),
            N_('每次攻击时有一定概率为敌人随机附加一个异常状态（存在0.2秒冷却），持续一定时间（受层数影响）；敌人存在2种或以上异常状态时，每秒对自身及周围一定范围内的敌人造成一次真实伤害（受层数影响）'),
            N_('附加异常状态概率：30% ↗ 65%'), N_('异常状态持续时间：(1+0.0018×层数)秒 ↗ (1.5+0.003×层数)秒'),
            N_('造成真实伤害：(800+10×层数)点 ↗ (1400+12×层数)点'))]),
          band_kjerag2: Object.freeze([chg(null, N_('基础效果中获得的物资：1个<谢拉格不融冰> ⇒ 1名干员<耶拉>'),
            N_('<在场6名不同【谢拉格】干员>效果：战场上每25秒吹过一阵寒风使敌人受到寒冷效果 ⇒ 战斗开始时召唤可自主行动的“不眠雪山”，其攻击力和生命值随谢拉格层数提升而提升。'),
            N_('“不眠雪山”基础生命、攻击、阻挡数：21000、920、3 ↗ 33000、1500、5'), N_('“不眠雪山”技能技力：18 ↘ 14'),
            N_('提升攻击力和生命值所需层数：3 ↘ 1'))]),
        }) }),
    ]) }),
    Object.freeze({ id: 'ops', name: N_('预设干员调整'), icon: 'users', groups: Object.freeze([
      // 镜匠, 截云, 诗怀雅
      Object.freeze({ id: 'ops-new', mark: 'add', kind: 'op', rows: Object.freeze([op('chess_char_1_20_a'), op('chess_char_2_24_a'), op('chess_char_3_27_a')]) }),
      // 矩, 乌有: their chess ids belong to other operators in this version's data (星极, 历阵锐枪芬) — the art by charId
      Object.freeze({ id: 'ops-out', mark: 'out', kind: 'out',
        rows: Object.freeze([['char_4221_ju', '矩', 2], ['char_455_nothin', '乌有', 3]].map((x) => Object.freeze(x))) }), // i18n-ignore (game names: data.localeName)
      Object.freeze({ id: 'ops-bonds', name: N_('盟约调整'), kind: 'members', rows: Object.freeze([
        member('chess_char_1_03_a', ['indomShip']), // 幽灵鲨
        member('chess_char_1_18_a', ['soloShip']), // 拉普兰德
        member('chess_char_1_14_a', ['steadShip']), // 拜松
        member('chess_char_1_17_a', ['skillfulShip']), // 陨星
        member('chess_char_1_09_a', ['skillfulShip']), // 卡达
        member('chess_char_2_20_a', ['arcaneShip']), // 真理
        member('chess_char_2_22_a', ['miraShip']), // 星源
        member('chess_char_2_01_a', ['preciShip']), // 折光
        member('chess_char_3_09_a', ['swiftShip']), // 初雪
        member('chess_char_3_04_a', ['skillfulShip'], ['indomShip']), // 海沫
        member('chess_char_4_07_a', [], ['steadShip']), // 余
        member('chess_char_4_09_a', [], ['swiftShip']), // 灵知
        member('chess_char_4_04_a', [], ['arcaneShip']), // 维伊
        member('chess_char_4_01_a', [], ['preciShip']), // 黑键
        member('chess_char_4_10_a', [], ['indomShip']), // 归溟幽灵鲨 (Ⅳ; PRTS: Ⅵ, after 艾丽妮)
        member('chess_char_5_18_a', ['swiftShip']), // 溯光星源
        member('chess_char_5_12_a', ['docShip']), // 铃兰
        member('chess_char_5_03_a', ['soloShip']), // 艾丽妮
        member('chess_char_6_06_a', ['arcaneShip']), // 荒芜拉普兰德
        member('chess_char_6_18_a', ['swiftShip']), // 蕾缪安
      ]) }),
    ]) }),
    Object.freeze({ id: 'traits', name: N_('干员特质调整'), icon: 'user', groups: Object.freeze([
      // 角峰, 褐果, 奥斯塔, 铸铁, 宴, 极光, 忍冬, W, 艾丽妮, 老鲤, 隐德来希 (Ⅴ; PRTS: Ⅵ, after 锏), 蕾缪安, 锏
      Object.freeze({ id: 'traits-change', mark: 'change', kind: 'op', rows: Object.freeze([
        op('chess_char_1_06_a'), op('chess_char_1_15_a'), op('chess_char_2_08_a'), op('chess_char_2_21_a'), op('chess_char_2_16_a'),
        op('chess_char_3_07_a'), op('chess_char_3_13_a'), op('chess_char_4_17_a'), op('chess_char_5_03_a'), op('chess_char_5_19_a'),
        op('chess_char_5_16_a'), op('chess_char_6_18_a'), op('chess_char_6_14_a'),
      ]) }),
      // 杰克, 哈洛德: the 特质 each gained (a garrison of its own; their first one shows the whole new text)
      Object.freeze({ id: 'traits-more', mark: 'more', kind: 'op', rows: Object.freeze([
        op('chess_char_1_12_a', { garrison: 'garrison_249_a' }), op('chess_char_2_10_a', { garrison: 'garrison_248_a' }),
      ]) }),
      Object.freeze({ id: 'traits-adjust', mark: 'adjust', kind: 'op', rows: Object.freeze([
        op('chess_char_1_18_a', N_('【叙拉古】层数：+2 / +4 ↗ +3 / +6')), // 拉普兰德
        op('chess_char_1_17_a', N_('可增加层数盟约：【迅捷】 ⇒ 【迅捷】【灵巧】')), // 陨星
        op('chess_char_1_14_a', N_('可增加层数盟约：【炎】 ⇒ 【炎】【坚守】')), // 拜松
        op('chess_char_1_09_a', N_('可增加层数盟约：【奥术】 ⇒ 【奥术】【灵巧】')), // 卡达
        op('chess_char_1_02_a', N_('【萨尔贡】层数：+1（上限2） / +2（上限4） ↗ +3（上限3） / +6（上限6）')), // 艾丝黛尔
        op('chess_char_1_05_a', N_('【维多利亚】层数：+1 / +2 ↗ +3 / +6')), // 慕斯
        op('chess_char_1_08_a', N_('【伊比利亚】层数：+2 / +4 ↗ +3 / +6')), // 深靛
        op('chess_char_1_19_a', N_('【莱塔尼亚】层数：+1（上限1） / +2（上限2） ↗ +2（上限4） / +4（上限8）')), // 地灵
        op('chess_char_2_01_a', N_('可增加层数盟约：【莱塔尼亚】 ⇒ 【莱塔尼亚】【精准】；层数：+4 / +8 ↘ +3 / +6')), // 折光
        op('chess_char_2_03_a', N_('【萨尔贡】【坚守】层数：+2（上限4） / +4（上限8） ↗ +5（上限5） / +10（上限10）')), // 泡泡
        op('chess_char_2_07_a', N_('【莱塔尼亚】【叙拉古】层数：+2 / +4 ↗ +3 / +6')), // 复奏
        op('chess_char_2_14_a', N_('获得的物资：1件 / 2件精准狙击镜 ⇒ 在灵巧涡轮手套、精准狙击镜或随身身份牌中随机；精锐时重复1次')), // 承曦格雷伊
        op('chess_char_4_01_a', N_('可增加层数盟约：【莱塔尼亚】【精准】 ⇒ 【莱塔尼亚】；【莱塔尼亚】层数上限：8 / 16 ↗ 14 / 28')), // 黑键
        op('chess_char_4_08_a', N_('【萨尔贡】【不屈】层数：+4（上限12） / +8（上限24） ↗ +6（上限12） / +12（上限24）')), // 森蚺
        op('chess_char_4_18_a', N_('自身已激活的盟约层数上限：12 / 24 ↘ 8 / 16')), // 霍尔海雅
        op('chess_char_5_04_a', N_('可增加层数盟约：【伊比利亚】 ⇒ 【伊比利亚】【奥术】；叠加层数倍率：1倍（上限12层） / 2倍（上限24层） ↗ 1倍（上限16层） / 2倍（上限32层）')), // 棘刺
        op('chess_char_5_13_a', N_('提升攻击力所需层数：3 ↘ 2')), // 贝洛内
        op('chess_char_5_24_a', N_('【卡西米尔】层数：+1 / +2 ↗ +2 / +4')), // 焰尾
        op('chess_char_5_25_a', N_('【迅捷】层数上限：16 / 32 ↘ 8 / 16')), // 冻河
        op('chess_char_6_01_a', N_('【伊比利亚】【迅捷】层数：+12 / +24 ↗ +16 / +32')), // 引星棘刺
        op('chess_char_6_13_a', N_('层数叠加条件：每击倒一名敌人 ⇒ 部署时')), // 史尔特尔
      ]) }),
    ]) }),
    Object.freeze({ id: 'items', name: N_('装备调整'), icon: 'shield', groups: Object.freeze([
      Object.freeze({ id: 'items-adjust', mark: 'adjust', kind: 'item',
        rows: Object.freeze([Object.freeze({ id: 'chess_item_3_15_e_a', text: N_('获取时的初始存储资金 0 ↗ 1') })]) }), // 定期存折
    ]) }),
    Object.freeze({ id: 'enemies', name: N_('敌人出场调整'), icon: 'skull', groups: Object.freeze([
      Object.freeze({ id: 'enemies-out', mark: 'remove', kind: 'enemy', rows: Object.freeze(['enemy_1104_lfkght_3']) }), // “左手”泰特斯·白杨
    ]) }),
    Object.freeze({ id: 'params', name: N_('模式参数调整'), icon: 'gear', groups: Object.freeze([
      Object.freeze({ id: 'params-lines', kind: 'text', rows: Object.freeze([
        N_('调整部分模拟难度以及对应的模拟强度'), N_('调整部分领袖敌人的属性'), N_('调整部分敌人组合、属性及能力'),
        N_('调整“一个小节”“一个乐部”生命流失的比例 10%/s ↗ 15%/s'), N_('调整部分领袖敌人的移动路径，优先在地图下方移动'),
        N_('调整部分地图的出现权重'),
      ]) }),
    ]) }),
  ]) });

// 调整 1.0.2 (2026.12.23): the difficulty change of the 12-23 20:30 update (§37.551), in the words of the official notice
// (https://ak.hypergryph.com/news/6237 【卫戍协议调整】). PRTS files it as 模式参数调整 under this title and date [ASSUMED: the
// in-game title, as 1.0.1's].
const ADJUST_102 = Object.freeze({ id: 'adjust102', name: N_('调整 1.0.2'), date: '2026.12.23',
  src: N_('各项调整的说明取自官方更新公告。'),
  sections: Object.freeze([
    Object.freeze({ id: 'params', name: N_('模式参数调整'), icon: 'gear', groups: Object.freeze([
      Object.freeze({ id: 'params-lines', kind: 'text', rows: Object.freeze([
        N_('提升绝境模拟第11至15回合敌人的生命值'),
        N_('提升终极模拟第1至15回合敌人的攻击速度、第3至15回合敌人的移动速度'),
        N_('下调终极模拟第3至4回合敌人的生命值'),
        N_('提升终极模拟第5至15回合敌人的生命值、第7至15回合敌人的攻击力'),
      ]) }),
    ]) }),
  ]) });

export const UPDATE_LOG = Object.freeze({
  'act3autochess@V3_1': Object.freeze([OPEN]),
  'act3autochess@V3_1_1': Object.freeze([ADJUST_101, OPEN]),
  'act3autochess@V3_1_2': Object.freeze([ADJUST_102, ADJUST_101, OPEN]),
});

/** The update-log entries of a version (none for a version without a log: every 盟约 version). @param {string} version */
export function logEntries(version) {
  return UPDATE_LOG[version] || [];
}

/** The card ids of a group: its own list, or (ids null) its section's 新增 row. @param {any} group @param {any} section */
export function groupIds(group, section) {
  if (Array.isArray(group?.ids)) return group.ids;
  return (Array.isArray(section?.added) ? section.added : []).filter((x) => typeof x === 'string');
}

/**
 * The quick-jump list (快速前往) of an entry: each section, then its headed groups (a `name` msgid, or a `mark` the
 * reader words), with the anchor id the reader gives them.
 * @param {any} entry
 * @returns {Array<{ id: string, name: string, mark: string|null, depth: 0 | 1 }>}
 */
export function logAnchors(entry) {
  const out = [];
  for (const s of entry?.sections || []) {
    out.push({ id: `pdb-${entry.id}-${s.id}`, name: s.name, mark: null, depth: 0 });
    for (const g of s.groups || []) {
      if (g.name || g.mark) out.push({ id: `pdb-${entry.id}-${g.id}`, name: g.name || '', mark: g.mark || null, depth: 1 });
    }
  }
  return out;
}

const ARROWS = Object.freeze({ '↗': 'up', '↘': 'down', '⇒': 'to' });

/**
 * A line of what changed, split at its marks (PRTS's: ↗ a value up, ↘ down, ⇒ replaced) for the reader to colour.
 * @param {any} s
 * @returns {Array<{ text: string, arrow?: 'up'|'down'|'to' }>}
 */
export function arrowParts(s) {
  return String(s ?? '').split(/(↗|↘|⇒)/).filter(Boolean).map((x) => (ARROWS[x] ? { text: x, arrow: ARROWS[x] } : { text: x }));
}

// a number of a 特质 text with its sign and unit: +12, 2, 0.01, +1%
const NUM = /[+-]?\d+(?:\.\d+)?%?/g;

/**
 * The normal and the elite text of a 特质 as one: the elite's numbers after a slash where the two differ only in their
 * numbers (「层数+12 / +24」, as PRTS writes the 12-02 log), null where the words differ.
 * @param {string} a @param {string} b
 * @returns {string|null}
 */
export function pairText(a, b) {
  if (a === b) return a;
  const nb = b.match(NUM) || [];
  if ((a.match(NUM) || []).length !== nb.length || a.replace(NUM, '#') !== b.replace(NUM, '#')) return null;
  let i = 0;
  return a.replace(NUM, (x) => { const y = nb[i++]; return x === y ? x : `${x} / ${y}`; });
}

/** A 特质's plain text, its running numbers at their start (ui/showTags.js). @param {any} g */
const traitText = (g) => fillShowTags(typeof g?.desc === 'string' ? g.desc : '', null, garrisonShowStart(g));

/**
 * An operator row's 特质 lines (garrisons.json): its `garrisonId` (else its first), with the elite's numbers after a
 * slash (pairText); where the elite's words differ, its text follows on lines of its own (`elite`).
 * @param {any} chess @param {{ chess: (id: string) => any, garrison: (id: string) => any }} L @param {string|null} [garrisonId]
 * @returns {Array<{ text: string, elite: boolean }>}
 */
export function traitLines(chess, L, garrisonId = null) {
  const ids = Array.isArray(chess?.garrisonIds) ? chess.garrisonIds : [];
  const i = garrisonId ? ids.indexOf(garrisonId) : 0;
  const g = i >= 0 && ids[i] ? L.garrison(ids[i]) : null;
  if (!g) return [];
  const golden = chess.goldenId ? L.chess(chess.goldenId) : null;
  const ge = Array.isArray(golden?.garrisonIds) && golden.garrisonIds[i] ? L.garrison(golden.garrisonIds[i]) : null;
  const a = traitText(g);
  const b = ge ? traitText(ge) : a;
  const both = pairText(a, b);
  const lines = (text, elite) => splitLines(text).map((x) => ({ text: x, elite }));
  return both != null ? lines(both, false) : [...lines(a, false), ...lines(b, true)];
}

/**
 * A bond's card lines: 激活所需人数 and each line of its description (bonds.json desc: the plain text, as the official
 * log shows it — no colour markup).
 * @param {any} bond
 * @returns {{ need: number|null, lines: string[] }}
 */
export function bondLines(bond) {
  const steps = Array.isArray(bond?.thresholds) ? bond.thresholds.filter((n) => Number.isFinite(n)) : [];
  const need = Number.isFinite(bond?.activeCount) ? bond.activeCount : (steps[0] ?? null);
  return { need, lines: splitLines(bond?.desc) };
}

/**
 * A strategy's card lines: each line of its description (bands.json desc: the 【name】 line first), and its 初始生命值
 * when the group lists it among the changed ones.
 * @param {any} band @param {{ hp?: ReadonlyArray<string> }|null} [group]
 * @returns {{ hp: number|null, lines: string[] }}
 */
export function bandLines(band, group = null) {
  const showHp = Array.isArray(group?.hp) && group.hp.includes(band?.bandId);
  return { hp: showHp && Number.isFinite(band?.totalHp) ? band.totalHp : null, lines: splitLines(band?.desc) };
}

/**
 * A leader's card lines from its handbook abilities (bosses.json abilities, else the enemy's): `title` rows (隐秘核心)
 * head the lines after them.
 * @param {any[]|null|undefined} abilities
 * @returns {Array<{ text: string, title: boolean }>}
 */
export function abilityLines(abilities) {
  return (Array.isArray(abilities) ? abilities : []).map((a) => {
    const text = typeof a === 'string' ? a : String(a?.text || '');
    return { text, title: !!(a && typeof a === 'object' && a.format === 'TITLE') };
  }).filter((x) => x.text);
}

/** Non-empty lines of a description (real newlines or the two-character escape). @param {any} s */
export function splitLines(s) {
  return typeof s === 'string' ? s.split(/\r?\n|\\n/).map((x) => x.trim()).filter(Boolean) : [];
}

/** Members of a bond in the official order (tier I first; the shop order within a tier). @param {any[]} chess */
export function membersInOrder(chess) {
  return (Array.isArray(chess) ? chess.filter(Boolean) : [])
    .slice().sort((a, b) => ((a.tier ?? 0) - (b.tier ?? 0)) || ((a.shopSortId ?? 0) - (b.shopSortId ?? 0)));
}
