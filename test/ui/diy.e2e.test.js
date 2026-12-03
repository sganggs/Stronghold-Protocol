// Real-server browser E2E of 0.2.0 自选编队 end to end (research 0.2.0 §2; the owner's decisions of 2026-10-05): the
// 自选编队 tab of the 干员调配 overlay fills the first tier-5 slot with 推进之王 (real clicks: the slot, the operator, S3, the
// SOL-X module, 确认; persisted in localStorage; room.diy → session → seat → the next match's m.private.diy); in the
// match the 调度中心 is at level 5 and the shop sells the slot as 推进之王 with the 「自选」 badge; bought, the hand piece is
// tagged 「自选」 and draws 推进之王's model; deployed, the detail card shows 推进之王 with the pick's skill; and in the
// browser's own battle (client-side combat) the unit is the operator — the b.start spec carries the pick (`diy`), the
// local sim fields char_112_siege with its operator kit, and the battle view draws its Spine model.
//
//   SP_E2E=1 node --test test/ui/diy.e2e.test.js
//
// The server is test/e2e/fastServer.mjs with its starter-kit hooks (no starter operators, the 调度中心 at level 5 —
// SP_START_LEVEL —, the tier-5 DIY slot in the first shop slot, 20 funds); everything else is the real match engine and
// the real UI driven by real mouse input. Screenshots: test/e2e/out/diy-*.png.
// The suites below on 第二期下半 draw the classic tab and picker (screens/diy.js DiyPanel); the last two draw 规程's
// official 自选编队 (§37.405, screens/diyDeck.js) and, under 设置「经典界面」, the classic one there too.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Client, ROOT, sleep, hasChrome, startRealServer, problemsOf } from '../e2e/client.mjs';
import { DEFAULT_VERSION } from '../../shared/versions.js';
import { diyPrefKey } from '../../public/js/ui/diyModel.js';

const UI_ENABLED = process.env.SP_E2E === '1' && hasChrome();
const ENABLED = UI_ENABLED && existsSync(path.join(ROOT, 'public/assets'));
const SLOT = 'chess_char_5_diy1_a';
const SIEGE = 'char_112_siege';
const PICK = { charId: SIEGE, skillIndex: 2, uniEquipId: 'uniequip_002_siege' };
/**
 * A point inside the picker row `sel` where the row itself is what `elementFromPoint` hits — `ownAreaPoint`'s idea in
 * test/ui/loadout.e2e.test.js (a row carries quick choices, so its centre would land on one). Null when the row is all
 * controls; the caller then clicks `.diy-opt__pick`.
 */
const rowPoint = (page, sel) => page.evaluate((selector) => {
  const row = document.querySelector(selector);
  if (!row) return null;
  const r = row.getBoundingClientRect();
  for (let y = Math.round(r.top) + 1; y < r.bottom - 1; y += 2) {
    for (let x = Math.round(r.left) + 1; x < r.right - 1; x += 2) {
      const el = document.elementFromPoint(x, y);
      if (el && row.contains(el) && !el.closest('button, select, .lo-quick, .lo-select')) return { x, y };
    }
  }
  return null;
}, sel);
/** Select the operator of the picker row `sel` (its own area when it has one, else its identity button). */
const pickRow = async (c, sel) => {
  // the operator may sit below the fold of the picker's own list (the harness skips a row whose centre is off-screen)
  await c.page.$eval(sel, (e) => e.scrollIntoView({ block: 'nearest' })).catch(() => {});
  const pt = await rowPoint(c.page, sel);
  if (pt) await c.page.mouse.click(pt.x, pt.y);
  else await c.click(`${sel} .diy-opt__pick`);
};

describe('自选编队 picker: reselecting retains the draft (real server, no art needed)', { skip: !UI_ENABLED && 'set SP_E2E=1 (and have Chrome)' }, () => {
  for (const slot of [SLOT, 'chess_char_6_diy1_a']) {
    test(`${slot}: same operator retains skill/module edits; cancel, confirm and reload keep their semantics`, { timeout: 90000 }, async () => {
      const srv = await startRealServer();
      const P = (await import('puppeteer-core')).default;
      const c = new Client(P, srv.base, 'diy-reselect', { lobbyVersion: DEFAULT_VERSION, prefix: `diy-reselect-${slot}`, w: 1280, h: 720 });
      const picker = '[data-testid="diy-picker"]';
      const operator = `${picker} .diy-opt[data-char="${SIEGE}"]`;
      const saved = () => c.page.evaluate((id) => JSON.parse(localStorage.getItem('sp.pref.diy') || 'null')?.picks?.[id] ?? null, slot);
      const choices = () => c.page.evaluate((selector) => {
        const el = document.querySelector(selector);
        return { skill: el?.querySelector('.diy-pick__detail [data-skill][aria-checked="true"]')?.dataset.skill,
          module: el?.querySelector('.diy-pick__detail [data-module][aria-checked="true"]')?.dataset.module };
      }, picker);
      const edited = { charId: SIEGE, skillIndex: 0, uniEquipId: null };
      const changed = { charId: SIEGE, skillIndex: 1, uniEquipId: 'uniequip_003_siege' };
      const open = async () => {
        await c.click(`.diy-slot[data-slot="${slot}"] :is(.diy-slot__fill, [data-testid="diy-change"])`);
        await c.page.waitForSelector(picker, { visible: true, timeout: 8000 });
      };
      const confirm = async (expected) => {
        await c.click('[data-testid="diy-confirm"]');
        await c.page.waitForSelector(picker, { hidden: true, timeout: 3000 });
        assert.deepEqual(await saved(), expected);
      };
      try {
        await c.open();
        await c.enter('自选配置回归');
        await c.click('.lobby-screen [data-testid="loadout-open"]');
        await c.click('.lo .lo-tab[data-tab="diy"]');
        await open();
        await c.page.$eval(operator, e => e.scrollIntoView({ block: 'nearest' }));
        await pickRow(c, operator);
        await c.page.click(`${picker} .diy-pick__detail [data-skill="0"]`);
        await c.page.click(`${picker} .diy-pick__detail [data-module="none"]`);
        await c.shot('empty-edited');
        await pickRow(c, operator);
        await c.shot('empty-reselected');
        assert.deepEqual(await choices(), { skill: '0', module: 'none' }, 'an empty slot retains its edited draft');
        // Hide the current operator, then find and reselect it through the filter/search controls.
        await c.click(`${picker} [data-filter="proto"]`);
        assert.equal(await c.page.$(operator), null);
        await c.click(`${picker} [data-filter="owned"]`);
        await c.click(`${picker} .lo-search input`);
        await c.page.keyboard.type('推进');
        await pickRow(c, operator);
        assert.deepEqual(await choices(), { skill: '0', module: 'none' });
        await confirm(edited);
        await c.shot('empty-saved');
        // A saved non-default pick must not overwrite new edits on a repeated operator click.
        await open();
        await c.page.click(`${picker} .diy-pick__detail [data-skill="1"]`);
        await c.page.click(`${picker} .diy-pick__detail [data-module="uniequip_003_siege"]`);
        await pickRow(c, operator);
        assert.deepEqual(await choices(), { skill: '1', module: 'uniequip_003_siege' });
        await c.shot('saved-reselected');
        await c.click(`${picker} .diy-pick__foot button`, '取消');
        await c.page.waitForSelector(picker, { hidden: true, timeout: 3000 });
        assert.deepEqual(await saved(), edited, 'cancel leaves the saved pick unchanged');
        await open();
        assert.deepEqual(await choices(), { skill: '0', module: 'none' });
        await c.page.click(`${picker} .diy-pick__detail [data-skill="1"]`);
        await c.page.click(`${picker} .diy-pick__detail [data-module="uniequip_003_siege"]`);
        await pickRow(c, operator);
        await confirm(changed);
        await c.page.reload({ waitUntil: 'domcontentloaded' });
        await c.page.waitForSelector('.lobby-screen', { timeout: 20000 });
        await c.click('.lobby-screen [data-testid="loadout-open"]');
        await c.click('.lo .lo-tab[data-tab="diy"]');
        await open();
        assert.deepEqual(await choices(), { skill: '1', module: 'uniequip_003_siege' });
        assert.deepEqual(await saved(), changed, 'confirm persists the current draft across reload');
        await c.shot('reload');
        assert.deepEqual(c.problems.filter((p) => p.startsWith('pageerror:')), []);
      } finally {
        console.log(JSON.stringify({ slot, problems: problemsOf([c]) }));
        await c.close();
        await srv.stop();
      }
    });
  }
});

// GitHub #284 (idea from PR #286): Esc in the picker cancels only the picker, like its 取消, also from its search
// field — the 干员调配 overlay and its four slots stay, and the saved picks do not change; the next Esc closes the overlay
describe('自选编队 picker: Esc closes only the picker (real server, no art needed)', { skip: !UI_ENABLED && 'set SP_E2E=1 (and have Chrome)' }, () => {
  test('5阶 / 6阶 slots: Esc cancels the picker, the overlay stays; a second Esc closes the overlay', { timeout: 90000 }, async () => {
    const srv = await startRealServer();
    const P = (await import('puppeteer-core')).default;
    const c = new Client(P, srv.base, 'diy-esc', { lobbyVersion: DEFAULT_VERSION, prefix: 'diy-esc' });
    const picker = '[data-testid="diy-picker"]';
    const saved = () => c.page.evaluate(() => localStorage.getItem('sp.pref.diy'));
    try {
      await c.open();
      await c.enter('自选取消');
      await c.click('.lobby-screen [data-testid="loadout-open"]');
      await c.page.waitForSelector('.lo .lo-tab[data-tab="diy"]', { visible: true, timeout: 15000 });
      await c.click('.lo .lo-tab[data-tab="diy"]');
      const before = await saved();
      for (const [slot, search] of [[SLOT, false], ['chess_char_6_diy1_a', true]]) {
        await c.page.waitForSelector(`.diy-slot[data-slot="${slot}"] .diy-slot__fill`, { visible: true, timeout: 15000 });
        await c.click(`.diy-slot[data-slot="${slot}"] .diy-slot__fill`);
        await c.page.waitForSelector(picker, { visible: true, timeout: 8000 });
        if (search) {
          await c.click(`${picker} .lo-search input`);
          await c.page.keyboard.type('推进');
        }
        await c.page.keyboard.press('Escape');
        await c.page.waitForSelector(picker, { hidden: true, timeout: 3000 });
        assert.ok(await c.page.$('.lo'), `${slot}: Esc keeps the 干员调配 overlay${search ? ' (from the search field)' : ''}`);
        assert.equal((await c.page.$$('.diy-slot')).length, 4, `${slot}: the four slots stay`);
      }
      // an Esc pressed the moment the picker appears — before the next animation frame — closes it too: its listener comes
      // with the picker's own commit (a plain effect attached it a frame later and the overlay skipped the key: the
      // picker stayed open — the 0.2.2 full browser pass)
      const opened = await c.page.evaluate(async (slot, sel) => {
        document.querySelector(`.diy-slot[data-slot="${slot}"] .diy-slot__fill`).click();
        for (let k = 0; k < 50 && !document.querySelector(sel); k++) await Promise.resolve();
        const open = !!document.querySelector(sel);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return open;
      }, SLOT, picker);
      assert.ok(opened, 'the picker opened');
      await c.page.waitForSelector(picker, { hidden: true, timeout: 3000 });
      assert.ok(await c.page.$('.lo'), 'an immediate Esc keeps the 干员调配 overlay');
      assert.equal(await saved(), before, 'cancelling a picker does not change the saved picks');
      await c.page.keyboard.press('Escape');
      await c.page.waitForFunction(() => !document.querySelector('.lo'), { timeout: 3000 });
      assert.deepEqual(c.problems.filter((p) => p.startsWith('pageerror:')), []);
    } finally {
      await c.close();
      await srv.stop();
    }
  });
});

describe('0.2.0 自选编队 — a slotted operator in the own shop and battle (real server)', { skip: !ENABLED && 'set SP_E2E=1 (Chrome + public/assets)' }, () => {
  test('自选编队: slot 推进之王 → level-5 shop card (自选) → buy → deploy → the local battle fields 推进之王', { timeout: 6 * 60 * 1000 }, async () => {
    const srv = await startRealServer({ fast: { timerScale: 0.5, combatSpeed: 2, startRound: 1, kit: 0, level: 5, shop: [SLOT] } });
    const P = (await import('puppeteer-core')).default;
    const c = new Client(P, srv.base, 'diy', { lobbyVersion: DEFAULT_VERSION, prefix: 'diy' });
    try {
      await c.open();
      await c.enter('自选');
      // 1) 干员调配 → 自选编队: fill the first tier-5 slot (real clicks), synced with the server, persisted in the browser
      await c.click('.lobby-screen [data-testid="loadout-open"]');
      await c.page.waitForSelector('.lo .lo-tab[data-tab="diy"]', { visible: true, timeout: 15000 });
      await c.click('.lo .lo-tab[data-tab="diy"]');
      await c.page.waitForSelector(`.diy-slot[data-slot="${SLOT}"] .diy-slot__fill`, { visible: true, timeout: 15000 });
      const slots = await c.page.evaluate(() => [...document.querySelectorAll('.diy-slot')].map((el) => el.dataset.slot));
      assert.deepEqual(slots, ['chess_char_5_diy1_a', 'chess_char_5_diy2_a', 'chess_char_6_diy1_a', 'chess_char_6_diy2_a']);
      await c.shot('tab');
      await c.click(`.diy-slot[data-slot="${SLOT}"] .diy-slot__fill`);
      await c.page.waitForSelector(`[data-testid="diy-picker"] .diy-opt[data-char="${SIEGE}"]`, { visible: true, timeout: 8000 });
      const listed = await c.page.evaluate(() => [...document.querySelectorAll('[data-testid="diy-picker"] .diy-opt')].map((el) => el.dataset.char));
      assert.ok(listed.includes('char_609_acguad') && listed.includes('char_601_cguard'), 'the tier-5 prototypes are listed');
      await c.page.$eval(`[data-testid="diy-picker"] .diy-opt[data-char="${SIEGE}"]`, e => e.scrollIntoView({ block: 'nearest' }));
      await pickRow(c, `[data-testid="diy-picker"] .diy-opt[data-char="${SIEGE}"]`);
        await c.page.waitForSelector('[data-testid="diy-picker"] .lo-skill[data-skill="2"]', { visible: true, timeout: 5000 });
        await c.page.click('[data-testid="diy-picker"] .lo-skill[data-skill="2"]');
        await c.page.click('[data-testid="diy-picker"] .lo-mod[data-module="uniequip_002_siege"]');
      await c.shot('picker');
      await c.click('[data-testid="diy-confirm"]');
      await c.page.waitForFunction((slot, id) => document.querySelector(`.diy-slot[data-slot="${slot}"]`)?.dataset.char === id, { timeout: 4000 }, SLOT, SIEGE);
      // Outside a room the server checks settings against its own default version (规程 since 2026-11-09), so on
      // 第二期下半 the picks are sent when the room is entered (loadoutSync.js canSendSettings): no 已同步 here, and the
      // match's m.private.diy below is the proof that they arrived.
      await c.page.waitForFunction(() => !/保存中|同步中/.test(document.querySelector('[data-testid="diy-sync"]')?.textContent || ''), { timeout: 8000 });
      const card = await c.page.evaluate((slot) => document.querySelector(`.diy-slot[data-slot="${slot}"]`)?.textContent || '', SLOT);
      assert.ok(card.includes('推进之王') && card.includes('已持有') && card.includes('SOL-X'), card);
      const stored = await c.page.evaluate(() => JSON.parse(localStorage.getItem('sp.pref.diy') || 'null'));
      assert.deepEqual(stored, { v: 1, picks: { [SLOT]: PICK } });
      await c.shot('slotted');
      await c.page.keyboard.press('Escape');
      await c.page.waitForFunction(() => !document.querySelector('.lo'), { timeout: 3000 });

      // 2) a solo 标准 match: the briefing's m.private carries the picks
      await c.click('.mode-card', '独立模拟');
      await c.click('.diff-card', '标准模拟');
      await c.click('.create-box button', '开始独立模拟');
      await c.waitFor((s) => !!s.room, 'solo room');
      if (!(await c.st()).phase) await c.click('.room-bar__right button', '开始模拟', { timeout: 20000 });
      await c.waitFor((s) => s.phase === 'INFO_CHECK', 'briefing', 30000);
      const diy = await c.page.evaluate(() => globalThis.__SP__.store.get().match.private?.diy ?? null);
      assert.deepEqual(diy, { [SLOT]: PICK }, 'the match received the picks');
      await c.click('.brief__foot .btn--primary', '准备就绪');
      await c.waitFor((s) => s.phase === 'BAND_DRAFT', 'band draft', 30000);
      await c.click('.dband', null, { nth: 1 });
      await c.click('.draft-detail__btns .btn--primary', '确认选择');
      await c.waitFor((s) => s.phase === 'PREP' && !s.ready && s.funds >= 4 && s.level >= 5, 'prep at 调度中心 level 5', 60000);
      await sleep(1800); // camera flight

      // 3) the shop card at level 5: 推进之王 with 「自选」 (only this player's shop sells it); two taps buy it
      await c.page.waitForSelector('.scard .scard__diy', { visible: true, timeout: 10000 });
      const shopCard = await c.page.evaluate(() => {
        const el = document.querySelector('.scard .scard__diy')?.closest('.scard');
        return el ? { name: el.querySelector('.scard__name')?.textContent, badge: el.querySelector('.scard__diy')?.textContent, diy: el.querySelector('.scard__diy')?.dataset.diy, bonds: el.querySelector('.scard__bonds')?.textContent } : null;
      });
      assert.deepEqual([shopCard?.name, shopCard?.badge, shopCard?.diy], ['推进之王', '自选', SIEGE]);
      assert.ok(shopCard.bonds.includes('维多利亚'), `derived bond: ${shopCard.bonds}`);
      const level = await c.page.evaluate(() => globalThis.__SP__.store.get().match.private?.shop?.level);
      assert.ok(level >= 5, 'sold from 调度中心 level 5');
      await c.shot('shop');
      await c.click('.scard', '推进之王');
      await sleep(300);
      await c.click('.scard', '推进之王');
      await c.waitFor((s) => s.hand > 0, 'bought', 8000);
      await sleep(900);
      const [piece] = (await c.handPieces('chess')).filter((p) => p.id === SLOT);
      assert.ok(piece, 'the slot\'s piece is in the hand');
      await c.page.waitForFunction((uid) => document.querySelector(`.sitag[data-uid="${uid}"]`)?.textContent === '自选', { timeout: 5000 }, piece.uid);
      const handModel = await c.page.evaluate((uid) => globalThis.__SP_VIEW__?.raw?.debug?.views?.get(`p:${uid}`)?.info?.spine ?? null, piece.uid);
      assert.equal(handModel, SIEGE, 'the hand draws the operator');
      await c.shot('hand');

      // 4) deploy it (drag → direction wheel); the detail card shows 推进之王 with the pick's skill and the 「自选」 tag
      const tile = await c.freeTileFor(piece.uid);
      assert.ok(tile, 'a legal tile');
      await c.drag(await c.piecePoint(piece.uid), await c.tilePoint(tile.row, tile.col));
      await c.page.waitForSelector('.fwheel__dia', { timeout: 4000 });
      await c.swipe('RIGHT');
      await c.waitFor((s) => s.board > 0, 'placed', 8000);
      await sleep(600);
      let detail = null;
      for (const at of [0.72, 0.4, 0.88]) {
        const p = await c.piecePoint(piece.uid, at);
        if (!p) continue;
        await c.page.mouse.click(p.x, p.y, { button: 'right' });
        detail = await c.page.waitForSelector('.dpanel .dtag-diy', { timeout: 2500 }).then(() => c.page.evaluate(() => ({
          tag: document.querySelector('.dpanel .dtag-diy')?.textContent || '',
          name: document.querySelector('.dpanel .dhead__name')?.textContent || '',
          skill: document.querySelector('.dpanel .dskill')?.dataset.skill || '',
        })), () => null);
        if (detail) break;
      }
      assert.ok(detail, 'the detail card opens for the deployed piece');
      assert.deepEqual(detail, { tag: '自选', name: '推进之王', skill: 'skchr_siege_3' });
      await c.shot('board');
      await c.page.keyboard.press('Escape');

      // 5) ready → the local battle fields 推进之王 (the spec's diy pick; the sim's def and kit; the view's Spine model)
      await c.click('.readybtn');
      await c.waitFor((s) => s.phase === 'COMBAT', 'combat', 60000);
      const got = await c.page.waitForFunction((uid, siege) => {
        const r = globalThis.__SP_RUNNER__;
        const e = r && [...r._entries.values()].find((x) => x.own && x.battle);
        if (!e) return false;
        const u = e.battle.allyUnits.find((x) => x.uid === uid);
        if (!u) return false;
        const views = globalThis.__SP_VIEW__?.raw?.debug?.views;
        const v = views ? [...views.values()].find((x) => x.info?.uid === uid && !String(x.id).startsWith('p:')) : null;
        if (!v || !v.spineReady) return false;
        const entry = (e.spec.players || []).flatMap((p) => p.units || []).find((x) => x.uid === uid) || null;
        return {
          authoritative: e.authoritative, spec: entry && { chessId: entry.chessId, diy: entry.diy ?? null, skillIndex: entry.skillIndex ?? null },
          charId: u.def?.charId, diyFor: u.def?.diyFor, skill: u.skill?.id ?? null, bonds: u.def?.bonds, generic: !!u.kit?.generic,
          viewSpine: v.info.spine, viewDiy: v.info.diy?.charId ?? null, model: String(v._actorEntry?.skel || ''), siege,
        };
      }, { timeout: 30000, polling: 150 }, piece.uid, SIEGE).then((h) => h.jsonValue());
      assert.equal(got.authoritative, true, 'the own normal battle is simulated by this browser');
      assert.deepEqual(got.spec, { chessId: SLOT, diy: PICK, skillIndex: null }, 'b.start spec carries the pick');
      assert.equal(got.charId, SIEGE, 'the local sim fields 推进之王');
      assert.equal(got.diyFor, SLOT);
      assert.equal(got.skill, 'skchr_siege_3', 'with the picked S3');
      assert.deepEqual(got.bonds, ['victoriaShip']);
      assert.equal(got.generic, false, 'its operator kit');
      assert.equal(got.viewSpine, SIEGE);
      assert.equal(got.viewDiy, SIEGE, 'the view knows the pick');
      assert.match(got.model, /char_112_siege/, 'the battle view draws 推进之王\'s Spine model');
      await sleep(800);
      await c.shot('combat');
      await c.waitFor((s) => (s.phase === 'PREP' && s.round >= 2) || !!s.result, 'next prep', 180000);
      assert.deepEqual(problemsOf([c]), []);
    } finally {
      if (c.problems.length) console.log(c.problems.slice(0, 20).join('\n'));
      await c.close();
      await srv.stop();
    }
  });
});

// ---- 规程: the official 自选编队 (§37.405) -----------------------------------------------------------------------------------

const REG = 'act3autochess@V3_1';
const KALTS = 'char_003_kalts';
const PROTOS = ['char_609_acguad', 'char_610_acfend', 'char_611_acnipe', 'char_612_accast', 'char_613_acmedc'];
const OPICK = '[data-testid="diy-deck-picker"]';
const obox = (id) => `${OPICK} .diy-dc[data-char="${id}"] [data-testid="diy-deck-box"]`;
/** Tick (or untick) an operator of the official picker by its ✕ box, brought into view first (the deck scrolls sideways). */
async function tickBox(c, id) {
  await c.page.$eval(obox(id), (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await c.click(obox(id));
}
const ocard = (id) => `${OPICK} .diy-dc[data-char="${id}"] [data-testid="diy-deck-card"]`;
/** The same by a tap on the card's portrait (§37.440: the whole card ticks and unticks, not only its box). */
async function tapCard(c, id) {
  await c.page.$eval(ocard(id), (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await c.click(ocard(id));
}
const deckCount = (c) => c.page.$eval(`${OPICK} [data-testid="diy-deck-count"]`, (e) => e.textContent);
/** The 规程 picks stored in this browser (the version's own key, ui/diyModel.js diyPrefKey). */
const regSaved = (c) => c.page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null')?.picks ?? {}, `sp.pref.${diyPrefKey(REG)}`);

describe('自选编队 the official way: 规程 outside 经典界面 (real server, no art needed)', { skip: !UI_ENABLED && 'set SP_E2E=1 (and have Chrome)' }, () => {
  test('desktop: 选择自选编队, a tier\'s picker (✕ boxes, a full tier, the panel), Esc drops the draft, 确认 saves it; the picks as their own cards in the 物资调配处 (their panel, 自选调整, ←/→, 按盟约), a tier\'s + card; 经典界面 keeps DiyPanel', { timeout: 200000 }, async () => {
    const srv = await startRealServer();
    const P = (await import('puppeteer-core')).default;
    const c = new Client(P, srv.base, 'diy-official', { lobbyVersion: REG, loadoutView: null, prefix: 'diy-official', w: 1600, h: 900 });
    try {
      await c.open();
      await c.enter('官方自选');
      await c.click('.lobby-screen [data-testid="loadout-open"]');
      // (the + cards come with 规程's data on screen: count the roster then)
      await c.page.waitForSelector('[data-testid="loadout-deck"] .lo-op--diyadd[data-diy-tier="6"]', { timeout: 15000 });
      const roster = await c.page.$$eval('.lo-op[data-chess]', (els) => els.length);
      assert.ok(!(await c.page.$('.lo-op--diypick')), 'no saved pick yet');
      assert.deepEqual(await c.page.$$eval('.lo-op--diyadd', (els) => els.map((e) => [e.dataset.diyTier, e.textContent.trim()])), [['5', '6'], ['6', '6']],
        'each tier\'s open slots: one + card');
      // the 物资调配处's 自选编队 block opens the official 选择自选编队: a row per tier, six slots each
      await c.click('[data-testid="loadout-diy"]');
      await c.page.waitForSelector('[data-testid="diy-overview"]', { visible: true, timeout: 15000 });
      assert.deepEqual(await c.page.$$eval('[data-testid="diy-ov-row"]', (els) => els.map((r) => [r.dataset.tier, r.querySelectorAll('[data-testid="diy-ov-slot"]').length])),
        [['5', 6], ['6', 6]]);
      assert.equal(await c.page.$('.diy-slot'), null, 'not the classic tab');
      await c.shot('overview');
      // a V slot opens the tier's picker; Esc closes only the picker and drops its draft
      await c.click('[data-testid="diy-ov-row"][data-tier="5"] [data-testid="diy-ov-slot"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="5"]`, { visible: true, timeout: 8000 });
      assert.equal(await deckCount(c), '0/6');
      assert.ok(await c.page.$(`${OPICK} .lo-ddetail--empty`), 'NO INFO until a card is touched');
      await tickBox(c, PROTOS[0]);
      assert.equal(await deckCount(c), '1/6');
      // leaving with a change asks first (§37.411): Esc → 「保存修改？」, and Esc on the question is 不保存
      const asked = () => c.page.waitForFunction(() => [...document.querySelectorAll('.modal')].some((e) => e.textContent.includes('保存修改')), { timeout: 3000 });
      await c.page.keyboard.press('Escape');
      await asked();
      await c.page.keyboard.press('Escape');
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      assert.ok(await c.page.$('.lo [data-testid="diy-overview"]'), 'the overlay and its tab stay');
      assert.deepEqual(await regSaved(c), {}, 'the draft was dropped (不保存)');
      // the back plate with a change, then 保存: the pick is kept
      await c.click('[data-testid="diy-ov-row"][data-tier="5"] [data-testid="diy-ov-slot"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="5"]`, { visible: true, timeout: 8000 });
      await tickBox(c, PROTOS[0]);
      await c.click(`${OPICK} [data-testid="diy-deck-back"]`);
      await asked();
      await c.page.evaluate(() => [...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === '保存')?.click());
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      assert.deepEqual(await regSaved(c), { chess_char_5_diy1_a: { charId: PROTOS[0] } }, '保存 kept it');
      // and back to empty for what follows: 清空选择, 确认 (no question: 确认 saves)
      await c.click('[data-testid="diy-ov-row"][data-tier="5"] [data-testid="diy-ov-slot"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="5"]`, { visible: true, timeout: 8000 });
      await c.click(`${OPICK} [data-testid="diy-deck-clear"]`);
      await c.click('[data-testid="diy-deck-confirm"]');
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      assert.deepEqual(await regSaved(c), {});
      // again: five prototypes and 凯尔希 fill the six slots in order; a seventh is refused with a toast
      await c.click('[data-testid="diy-ov-row"][data-tier="5"] [data-testid="diy-ov-slot"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="5"]`, { visible: true, timeout: 8000 });
      // (the prototypes by a tap on the card, 凯尔希 by the box: both tick, §37.440)
      for (const id of PROTOS) await tapCard(c, id);
      await tickBox(c, KALTS);
      assert.equal(await deckCount(c), '6/6');
      assert.deepEqual(await c.page.$$eval(`${OPICK} .diy-dc.is-chosen`, (els) => els.map((e) => [e.dataset.char, e.querySelector('.diy-dc__num')?.textContent])),
        [...PROTOS, KALTS].map((id, i) => [id, String(i + 1)]), 'each in the next free slot, numbered');
      await tickBox(c, 'char_614_acsupo');
      await c.page.waitForFunction(() => [...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('已选满')), { timeout: 3000 });
      assert.equal(await deckCount(c), '6/6');
      // a tap on a chosen card unticks it and the panel shows it (§37.440); choosing its skill there ticks it again, into the
      // slot it left (the only open one), with that skill (§37.411); then its module
      await tapCard(c, KALTS);
      assert.equal(await deckCount(c), '5/6');
      await c.page.waitForSelector(`${OPICK} .diy-dpanel .lo-skill[data-skill="0"]`, { visible: true, timeout: 5000 });
      assert.equal(await c.page.$eval(`${OPICK} .diy-dpanel .lo-ddhead__name`, (e) => e.textContent), '凯尔希');
      await c.page.click(`${OPICK} .diy-dpanel .lo-skill[data-skill="0"]`);
      await c.page.waitForFunction((sel) => document.querySelector(sel)?.textContent === '6/6', { timeout: 3000 }, `${OPICK} [data-testid="diy-deck-count"]`);
      await c.page.click(`${OPICK} .diy-dpanel .lo-ddtab[data-tab="module"]`);
      await c.page.waitForSelector(`${OPICK} .diy-dpanel .lo-mod[data-module="none"]`, { visible: true, timeout: 5000 });
      await c.page.click(`${OPICK} .diy-dpanel .lo-mod[data-module="none"]`);
      // unticking by a tap frees that slot
      await tapCard(c, PROTOS[4]);
      assert.equal(await deckCount(c), '5/6');
      await c.shot('picker');
      await c.click('[data-testid="diy-deck-confirm"]');
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      const slot = (n) => `chess_char_5_diy${n}_a`;
      assert.deepEqual(await regSaved(c), { [slot(1)]: { charId: PROTOS[0] }, [slot(2)]: { charId: PROTOS[1] }, [slot(3)]: { charId: PROTOS[2] },
        [slot(4)]: { charId: PROTOS[3] }, [slot(6)]: { charId: KALTS, skillIndex: 0, uniEquipId: null } }, '确认 saves the classic pick shape');
      assert.deepEqual(await c.page.$$eval('[data-testid="diy-ov-row"][data-tier="5"] [data-testid="diy-ov-slot"]', (els) => els.map((e) => e.dataset.char || null)),
        [PROTOS[0], PROTOS[1], PROTOS[2], PROTOS[3], null, KALTS], 'the overview shows the slots');
      await c.shot('overview-filled');
      // the 物资调配处: each saved pick as its own card at the end of its tier (the roster's cards unchanged), the + card says
      // how many slots are open
      await c.click('.lo-top .lo-back', '干员调配');
      await c.page.waitForSelector('.lo-op--diypick', { timeout: 8000 });
      assert.equal(await c.page.$$eval('.lo-op[data-chess]', (els) => els.length), roster, 'the roster\'s data-chess cards stay as they were');
      assert.deepEqual(await c.page.$$eval('.lo-op--diypick', (els) => els.map((e) => [e.dataset.diySlot, e.closest('.lo-tgroup')?.dataset.tier, !!e.querySelector('.lo-op__diyframe')])),
        [1, 2, 3, 4, 6].map((n) => [slot(n), '5', true]), 'at the end of 5阶, in slot order, in the official frame');
      assert.deepEqual(await c.page.$$eval('.lo-op--diyadd', (els) => els.map((e) => [e.dataset.diyTier, e.textContent.trim()])), [['5', '1'], ['6', '6']]);
      assert.equal(await c.page.$eval('.lo-tgroup[data-tier="5"] .lo-tgrid', (g) => g.lastElementChild?.classList.contains('lo-op--diyadd')), true, 'the + card closes the tier');
      // a pick's card opens its white panel: a skill written at once, 「自选调整」 at its foot; ←/→ go back to the roster
      const kcard = `.lo-op--diypick[data-diy-slot="${slot(6)}"]`;
      await c.page.$eval(kcard, (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
      await sleep(600); // the groups' 转场
      await c.click(`${kcard} .lo-op__pick`);
      await c.page.waitForSelector('[data-testid="loadout-drawer"] .lo-ddetail--diy [data-testid="loadout-diy-adjust"]', { visible: true, timeout: 5000 });
      assert.equal(await c.page.$eval('[data-testid="loadout-drawer"] .lo-ddhead__name', (e) => e.textContent), '凯尔希');
      await c.page.click('[data-testid="loadout-drawer"] .lo-skill[data-skill="1"]');
      await c.page.waitForFunction((k, s6) => JSON.parse(localStorage.getItem(k) || 'null')?.picks?.[s6]?.skillIndex === 1, { timeout: 3000 }, `sp.pref.${diyPrefKey(REG)}`, slot(6));
      await c.shot('deck-pick');
      await c.page.keyboard.press('ArrowRight');
      await c.page.waitForFunction(() => !document.querySelector('[data-testid="loadout-diy-adjust"]') && !!document.querySelector('[data-testid="loadout-drawer"] .lo-ddetail'), { timeout: 3000 });
      await c.page.$eval(kcard, (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
      await c.click(`${kcard} .lo-op__pick`);
      await c.click('[data-testid="loadout-diy-adjust"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="5"] .diy-dpanel`, { visible: true, timeout: 8000 });
      assert.equal(await c.page.$eval(`${OPICK} .diy-dpanel .lo-ddhead__name`, (e) => e.textContent), '凯尔希', '「自选调整」 opens the tier\'s picker on the pick');
      await c.page.keyboard.press('Escape');
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      // 按盟约: a pick stands in each of its bonds' groups; the drawer's Esc layer, as for any card
      await c.click('.lo-top .lo-back', '干员调配');
      await c.click('[data-testid="loadout-group"] [data-group="bond"]');
      const kBonds = await c.page.evaluate((id) => globalThis.__SP__.data.get('backups').diy.operators[id].bonds, KALTS);
      await c.page.waitForFunction((n) => document.querySelectorAll('.lo-tgroup[data-bond] .lo-op--diypick[data-char="char_003_kalts"]').length === n, { timeout: 5000 }, kBonds.length);
      assert.deepEqual(await c.page.$$eval(`${kcard}`, (els) => els.map((e) => e.closest('.lo-tgroup').dataset.bond).sort()), [...kBonds].sort());
      assert.equal(await c.page.$('.lo-op--diyadd'), null, 'no + card among the bonds');
      await c.page.$eval(kcard, (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
      await sleep(600);
      await c.click(`${kcard} .lo-op__pick`);
      await c.page.waitForSelector('[data-testid="loadout-diy-adjust"]', { visible: true, timeout: 5000 });
      await c.page.keyboard.press('Escape');
      await c.page.waitForSelector('[data-testid="loadout-drawer"]', { hidden: true, timeout: 3000 });
      assert.ok(await c.page.$('.lo'), 'Esc closed the drawer, not the overlay');
      await c.click('[data-testid="loadout-group"] [data-group="tier"]');
      // the 6阶 + card opens that tier's picker directly; Esc peels it, then the overlay
      await c.click('[data-testid="loadout-index"] [data-key="t:6"]');
      await c.page.waitForSelector('.lo-op--diyadd[data-diy-tier="6"]', { timeout: 5000 });
      await c.page.$eval('.lo-op--diyadd[data-diy-tier="6"]', (e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
      await sleep(600); // the group's 转场
      await c.click('.lo-op--diyadd[data-diy-tier="6"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="6"]`, { visible: true, timeout: 8000 });
      assert.ok(await c.page.$(`${OPICK} .diy-dc[data-char="${KALTS}"].is-taken`), '凯尔希 is in a tier-5 slot');
      await c.page.keyboard.press('Escape');
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      assert.ok(await c.page.$('.lo [data-testid="diy-overview"]'));
      await c.page.keyboard.press('Escape');
      await c.page.waitForFunction(() => !document.querySelector('.lo'), { timeout: 3000 });
      // 设置「经典界面」: the classic tab, the same picks
      await c.page.evaluate(async () => { (await import('/js/ui/settingsStore.js')).settingsStore.set({ classicUi: true }); });
      await c.click('.lobby-screen [data-testid="loadout-open"]');
      await c.click('.lo .lo-tab[data-tab="diy"]');
      await c.page.waitForSelector('.diy-slot', { visible: true, timeout: 8000 });
      assert.equal(await c.page.$('[data-testid="diy-overview"]'), null);
      assert.equal((await c.page.$$('.diy-slot')).length, 12, '规程\'s twelve slots, the classic way');
      assert.equal(await c.page.$eval(`.diy-slot[data-slot="${slot(6)}"]`, (e) => e.dataset.char), KALTS);
      // and the 物资调配处 the classic way: the combined 甄选干员 cards, no per-pick card
      await c.click('.lo .lo-tab[data-tab="loadout"]');
      await c.click('[data-testid="loadout-view-deck"]');
      // (the index still shows 6阶 alone, as it was left)
      await c.page.waitForSelector('[data-testid="loadout-deck"] .lo-op--diy[data-diy-tier="6"]', { timeout: 8000 });
      assert.equal(await c.page.$('.lo-op--diypick, .lo-op--diyadd'), null, '经典界面: the 甄选干员 cards as before');
      assert.deepEqual(c.problems.filter((p) => p.startsWith('pageerror:')), []);
    } finally {
      console.log(JSON.stringify({ problems: problemsOf([c]) }));
      await c.close();
      await srv.stop();
    }
  });

  test('phone 844×390: the overview and the picker fit — the panel, the banner, the deck, 清空选择 and 确认 on screen', { timeout: 90000 }, async () => {
    const srv = await startRealServer();
    const P = (await import('puppeteer-core')).default;
    const c = new Client(P, srv.base, 'diy-official-phone', { lobbyVersion: REG, loadoutView: null, prefix: 'diy-official-phone', w: 844, h: 390 });
    const inView = (sel) => c.page.$eval(sel, (e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    });
    try {
      await c.open();
      await c.enter('官方自选');
      await c.click('.lobby-screen [data-testid="loadout-open"]');
      await c.click('[data-testid="loadout-diy"]');
      await c.page.waitForSelector('[data-testid="diy-overview"]', { visible: true, timeout: 15000 });
      for (const tier of [5, 6]) assert.ok(await inView(`[data-testid="diy-ov-row"][data-tier="${tier}"]`), `the ${tier}阶 row`);
      await c.shot('overview');
      await c.click('[data-testid="diy-ov-row"][data-tier="5"] [data-testid="diy-ov-slot"]');
      await c.page.waitForSelector(`${OPICK}[data-tier="5"]`, { visible: true, timeout: 8000 });
      await sleep(500); // the panel's slide (320 ms)
      await tickBox(c, PROTOS[0]);
      await c.page.waitForSelector(`${OPICK} .diy-dpanel`, { visible: true, timeout: 5000 });
      for (const sel of [`${OPICK} .diy-dk__banner`, `${OPICK} [data-testid="diy-deck-back"]`, `${OPICK} [data-testid="diy-deck-clear"]`, `${OPICK} [data-testid="diy-deck-confirm"]`,
        `${OPICK} .diy-dpanel .lo-ddtabs`, `${OPICK} .diy-dc[data-char="${PROTOS[0]}"]`]) assert.ok(await inView(sel), sel);
      assert.equal(await deckCount(c), '1/6');
      await c.shot('picker');
      await c.click('[data-testid="diy-deck-confirm"]');
      await c.page.waitForSelector(OPICK, { hidden: true, timeout: 3000 });
      assert.deepEqual(await regSaved(c), { chess_char_5_diy1_a: { charId: PROTOS[0] } });
      assert.deepEqual(c.problems.filter((p) => p.startsWith('pageerror:')), []);
    } finally {
      console.log(JSON.stringify({ problems: problemsOf([c]) }));
      await c.close();
      await srv.stop();
    }
  });
});
