// 0.2.0 自选编队 — client side (research 0.2.0 §2; the owner's decisions of 2026-10-05): the 自选编队 tab's model (storage,
// the slots, the picker's operators with the kit list, skill / module choices without 集成战略 modules, export / import)
// and its server sync (room.diy; welcome.diyKitted), the tab's components (four slots, the picker, 确认), and the match
// UI of a 自选 piece — the shop / reward card and the detail card show the operator (name, art, class, derived bonds,
// the pick's skill and module) with a 「自选」 badge, the own pieces get a tag, placement reads the operator's position, and
// the bond popup lists the 自选 member (own and a teammate's).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
globalThis.fetch = async (url) => {
  const name = String(url).split('/').pop();
  try {
    const body = readFileSync(path.join(ROOT, 'data', name), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(body) };
  } catch {
    return { ok: false, status: 404, json: async () => ({}) };
  }
};

const M = await import('../../public/js/ui/diyModel.js');
const { installDiySync, SYNC_DEBOUNCE_MS } = await import('../../public/js/ui/loadoutSync.js');
const { createStore } = await import('../../public/js/store.js');
const G = await import('../../public/js/ui/gameLogic.js');
const { ChessCard } = await import('../../public/js/ui/shopBar.js');

// 设置 → 外观「卡面技能图标展示」 (shopSkillIcon) is off by default since 2026-11-29 (the official cards have no skill
// icon): a test of the badge draws the card with it on, and checks that it is gone by default
const { settingsStore } = await import('../../public/js/ui/settingsStore.js');
const withSkillIcon = (fn) => {
  const prev = settingsStore.get().shopSkillIcon;
  settingsStore.set({ shopSkillIcon: true });
  try { return fn(); } finally { settingsStore.set({ shopSkillIcon: prev }); }
};
const { ChessDetail, resolveDetail } = await import('../../public/js/ui/detailPanel.js');
const { BondPopup } = await import('../../public/js/ui/bondStrip.js');
const { ownerBoard } = await import('../../public/js/ui/watchBonds.js');
const { diyPieces } = await import('../../public/js/screens/game/standInTags.js');
const { DiyPanelView, DiyPickerView } = await import('../../public/js/screens/diy.js');
const { html } = await import('../../public/js/ui/components.js');
const { data } = await import('../../public/js/data.js');
const { DATA } = await import('../match/harness.js');
const { KITTED_CHARS } = await import('../../server/sim/content/kits/index.js');

await data.loadAll('chess', 'bonds', 'assets', 'garrisons', 'items', 'backups');

const D = { chess: DATA.chess, backups: DATA.backups };
const getChess = (id) => (Object.hasOwn(DATA.chess, id) ? DATA.chess[id] : null);
const T5A = 'chess_char_5_diy1_a';
const T5B = 'chess_char_5_diy2_a';
const T6A = 'chess_char_6_diy1_a';
const T6B = 'chess_char_6_diy2_a';
const SIEGE = 'char_112_siege';
const SHARP = 'char_609_acguad';
const KALTS = 'char_003_kalts'; // 凯尔希: an ISW-A module at both elite stages
const SIEGE_PICK = { charId: SIEGE, skillIndex: 2, uniEquipId: 'uniequip_002_siege' };
const KIT = [...KITTED_CHARS];

function* walk(v) {
  if (Array.isArray(v)) { for (const x of v) yield* walk(x); return; }
  if (!v || typeof v !== 'object') return;
  yield v;
  yield* walk(v.props?.children);
}
const hasClass = (v, c) => typeof v?.props?.class === 'string' && v.props.class.split(/\s+/).includes(c);
/** Render a component tree one level of function components deep at a time (htm vnodes with function types). */
function expand(v, depth = 6) {
  if (Array.isArray(v)) return v.map((x) => expand(x, depth));
  if (!v || typeof v !== 'object') return v;
  if (typeof v.type === 'function' && depth > 0) {
    try { return expand(v.type(v.props || {}), depth - 1); } catch { return v; }
  }
  const children = v.props?.children;
  return children === undefined ? v : { ...v, props: { ...v.props, children: expand(children, depth) } };
}
const textOf = (v) => [...walk(v)].flatMap((n) => (Array.isArray(n.props?.children) ? n.props.children : [n.props?.children])).filter((x) => typeof x === 'string' || typeof x === 'number').join('');

describe('自选编队 model (ui/diyModel.js)', () => {
  test('storage: tolerant parse, junk and hostile keys dropped, round trip', () => {
    assert.deepEqual(M.parseStoredDiy(null), {});
    const raw = { v: 1, picks: { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP }, __proto__x: 1, bad: { charId: 'a b' }, [T6B]: { charId: SIEGE, skillIndex: 99 } } };
    assert.deepEqual(M.parseStoredDiy(raw), { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP }, [T6B]: { charId: SIEGE } });
    assert.deepEqual(M.toStoredDiy({ [T5A]: SIEGE_PICK }), { v: M.DIY_VERSION, picks: { [T5A]: SIEGE_PICK } });
    assert.equal(M.diyCount({ [T5A]: SIEGE_PICK, [T6A]: null }), 1);
    assert.deepEqual(M.setPick({ [T5A]: SIEGE_PICK }, T5A, null), {});
    assert.deepEqual(M.setPick({}, T6A, { charId: SHARP }), { [T6A]: { charId: SHARP } });
  });

  test('the four slots by tier, with the 调度中心 level that sells them', () => {
    assert.deepEqual(M.diySlotList(D).map((s) => [s.slotId, s.tier, s.shopLevel]), [[T5A, 5, 5], [T5B, 5, 5], [T6A, 6, 6], [T6B, 6, 6]]);
  });

  test('the picker lists only kitted operators (prototypes first), marks one another slot holds', () => {
    const opts = M.pickOptions(T5A, {}, D, KIT);
    const ids = opts.map((o) => o.charId);
    assert.ok(ids.includes(SIEGE) && ids.includes(SHARP) && ids.includes('char_601_cguard'));
    assert.ok(ids.every((id) => KIT.includes(id)), 'no operator without a kit');
    assert.ok(ids.indexOf(SHARP) < ids.indexOf(SIEGE), 'prototypes first');
    assert.deepEqual(opts.find((o) => o.charId === SIEGE).bonds, ['victoriaShip']);
    assert.equal(opts.find((o) => o.charId === SHARP).proto, true);
    assert.ok(!M.pickOptions(T6A, {}, D, KIT).some((o) => o.charId === 'char_601_cguard'), 'a 4★ reserve is a tier-5 pick only');
    // taken: an owned operator in any other slot; a prototype in the other slot of its tier (not across tiers)
    const roster = { [T5B]: { charId: SHARP }, [T6A]: SIEGE_PICK };
    const at5 = M.pickOptions(T5A, roster, D, KIT);
    assert.equal(at5.find((o) => o.charId === SIEGE).taken, T6A);
    assert.equal(at5.find((o) => o.charId === SHARP).taken, T5B);
    assert.equal(M.pickOptions(T6B, roster, D, KIT).find((o) => o.charId === SHARP).taken, null, 'a prototype may fill a tier-5 and a tier-6 slot');
    assert.deepEqual(M.pickOptions(T5A, {}, D, []), [], 'no kit list (not connected): nothing to pick');
  });

  test('choices: three skills, the elite form\'s modules without the 集成战略 (ISW-A) ones; a prototype\'s locked selection', () => {
    const ch = M.pickChoices(SIEGE, T6A, D);
    assert.deepEqual(ch.skills.map((s) => s.index), [0, 1, 2]);
    assert.deepEqual(ch.modules.map((x) => x.uniEquipId), ['uniequip_002_siege', 'uniequip_003_siege']);
    assert.equal(ch.stage, 3);
    assert.equal(M.pickChoices(SIEGE, T5A, D).stage, 1);
    const kalts = M.pickChoices(KALTS, T6A, D);
    assert.ok(kalts.elite.modules.some((x) => x.typeName === 'ISW-A'), 'the form has one');
    assert.ok(!kalts.modules.some((x) => x.rec.typeName === 'ISW-A'), 'never offered');
    const proto = M.pickChoices(SHARP, T5A, D);
    assert.equal(proto.proto, true);
    assert.deepEqual(proto.locked, { skillIndex: 2, uniEquipId: 'uniequip_002_acguad' });
    assert.deepEqual(M.defaultPick(SIEGE, T5A, D), { charId: SIEGE, skillIndex: 2, uniEquipId: 'uniequip_002_siege' }, 'S3 and the first module');
    assert.deepEqual(M.defaultPick(SHARP, T5A, D), { charId: SHARP });
  });

  test('sanitize keeps what the server keeps; export / import envelopes', () => {
    assert.deepEqual(M.sanitizeDiyPicks({ [T5A]: SIEGE_PICK, [T6A]: { charId: SIEGE, skillIndex: 0 } }, D, KIT), { [T5A]: SIEGE_PICK });
    const text = M.serializeDiy({ [T5A]: SIEGE_PICK }, { now: 0 });
    const env = JSON.parse(text);
    assert.deepEqual([env.kind, env.v, env.count, env.picks], [M.DIY_EXPORT_KIND, 1, 1, { [T5A]: SIEGE_PICK }]);
    assert.deepEqual(M.parseDiyImport(text), { ok: true, picks: { [T5A]: SIEGE_PICK } });
    assert.deepEqual(M.parseDiyImport({ v: 1, picks: {} }), { ok: true, picks: {} });
    for (const bad of ['', '{nope', { v: 9, picks: {} }, { kind: 'stronghold.ownership', v: 1, notOwned: [] }, 'x'.repeat(M.DIY_IMPORT_MAX_BYTES + 1), [1]]) {
      assert.equal(M.parseDiyImport(bad).ok, false, JSON.stringify(bad).slice(0, 30));
    }
  });
});

// ---- sync -------------------------------------------------------------------------------------------------------------

function fakeNet() {
  const listeners = new Map();
  const net = {
    status: 'online', sent: [], replies: [],
    on(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); return () => listeners.get(t).delete(fn); },
    emit(t, msg) { for (const fn of listeners.get(t) || []) fn(msg); },
    request(t, fields) {
      net.sent.push({ t, ...fields });
      const r = net.replies.shift();
      return r && r.error ? Promise.reject(Object.assign(new Error(r.error), { code: r.error })) : Promise.resolve({ t: 'ok' });
    },
  };
  return net;
}
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const q = new Map();
  return {
    setTimeout: (fn, ms) => { const id = ++seq; q.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (id) => q.delete(id),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...q.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        q.delete(next[0]);
        now = next[1].at;
        next[1].fn();
        for (let i = 0; i < 5; i++) await Promise.resolve();
      }
      now = end;
      for (let i = 0; i < 5; i++) await Promise.resolve();
    },
  };
}

test('diy sync: welcome brings the kit list and sends room.diy; edits are debounced; in a match stored for the next one (told once)', async () => {
  const net = fakeNet();
  const T = fakeTimers();
  const told = [];
  const target = createStore({ diy: { [T5A]: SIEGE_PICK }, diyKitted: null, open: false, diySync: 'idle' });
  const s = installDiySync({ net, timers: T, target, notify: (x) => told.push(x) });
  net.emit('welcome', { diyKitted: [SIEGE, SHARP, 7] });
  assert.deepEqual(target.get().diyKitted, [SIEGE, SHARP]);
  await T.advance(100);
  assert.deepEqual(net.sent, [{ t: 'room.diy', picks: { [T5A]: SIEGE_PICK } }]);
  assert.equal(target.get().diySync, 'synced');
  target.set({ diy: { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP } } });
  await T.advance(SYNC_DEBOUNCE_MS + 10);
  assert.deepEqual(net.sent[1], { t: 'room.diy', picks: { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP } } });
  net.replies.push({ error: 'ROOM_STARTED' });
  target.set({ diy: {} });
  await T.advance(SYNC_DEBOUNCE_MS + 10);
  assert.equal(target.get().diySync, 'locked');
  assert.deepEqual(told, ['自选编队是局外设置，修改将在下一局生效']);
  net.emit('room.state', { inMatch: false });
  await T.advance(SYNC_DEBOUNCE_MS + 10);
  assert.deepEqual(net.sent.at(-1), { t: 'room.diy', picks: {} });
  s.dispose();
});

// ---- the tab --------------------------------------------------------------------------------------------------------------

describe('自选编队 tab (screens/diy.js)', () => {
  for (const slotId of [T5A, T6A]) {
    for (const saved of [null, SIEGE_PICK]) {
      test(`the picker: ${slotId}, ${saved ? 'saved' : 'empty'} slot retains edits when reselecting its operator`, () => {
        const picks = saved ? { [slotId]: saved } : {};
        const done = [];
        let draft = saved ? { ...saved } : null;
        let filter = 'all';
        let query = '';
        const view = () => expand(DiyPickerView({ m: null, slot: { slotId }, picks, kitted: KIT,
          onDone: (p) => done.push(p), onClose() {}, filter, query, draft,
          onFilter: (f) => { filter = f; }, onQuery: (q) => { query = q; }, onDraft: (d) => { draft = d; } }));
        const click = (key, value, cls = null) => {
          const node = [...walk(view())].find((v) => v.props?.[key] === value && typeof v.props.onClick === 'function' && (!cls || hasClass(v, cls)));
          assert.ok(node, `${key}=${value}${cls ? ` (.${cls})` : ''} is clickable`);
          node.props.onClick();
        };
        // the pane's cards (.lo-skill / .lo-mod, the roster's own) and a row's quick choice (.lo-q) carry the same
        // data-skill / data-module, so the pane's are named by their class
        const rowQuick = (charId, key, value) => {
          const row = [...walk(view())].find((v) => hasClass(v, 'diy-opt') && v.props['data-char'] === charId);
          assert.ok(row, `the row of ${charId}`);
          const hit = [...walk(row)].find((v) => v.props?.[key] === value && typeof v.props.onClick === 'function');
          assert.ok(hit, `${charId}: the row's quick choice ${key}=${value}`);
          hit.props.onClick();
        };
        click('data-char', SIEGE);
        click('data-skill', 0, 'lo-skill');
        click('data-module', 'none', 'lo-mod');
        const edited = { charId: SIEGE, skillIndex: 0, uniEquipId: null };
        assert.deepEqual(draft, edited);
        // a row's own quick choice writes the draft through the same path 确认 saves (the roster's quick choices, PR #301)
        rowQuick(SIEGE, 'data-skill', 1);
        assert.deepEqual(draft, { charId: SIEGE, skillIndex: 1, uniEquipId: null });
        rowQuick(SIEGE, 'data-module', 'uniequip_003_siege');
        assert.deepEqual(draft, { charId: SIEGE, skillIndex: 1, uniEquipId: 'uniequip_003_siege' });
        click('data-skill', 0, 'lo-skill');
        click('data-module', 'none', 'lo-mod');
        assert.deepEqual(draft, edited);
        click('data-char', SIEGE);
        assert.deepEqual(draft, edited, 'reselecting keeps both the skill and explicit no-module choice');
        // Filtering/searching the operator out and back in must not change the draft either.
        filter = 'owned';
        query = 'no matching operator';
        assert.ok(![...walk(view())].some((v) => hasClass(v, 'diy-opt')));
        query = '推进';
        click('data-char', SIEGE);
        assert.deepEqual(draft, edited);
        click('data-testid', 'diy-confirm');
        assert.deepEqual(done, [edited]);
        assert.deepEqual(picks, saved ? { [slotId]: saved } : {}, 'the saved picks stay unchanged until the parent saves');
        // Switching operators still initializes the new pick, and returning restores the saved/default pick.
        filter = 'all';
        query = '';
        click('data-char', SHARP);
        assert.deepEqual(draft, M.defaultPick(SHARP, slotId, D));
        click('data-char', SIEGE);
        assert.deepEqual(draft, saved || M.defaultPick(SIEGE, slotId, D));
      });
    }
  }

  test('four slots by tier: an empty slot to fill, a filled one shows the operator, its tag, skill and module', () => {
    const tree = expand(DiyPanelView({ m: data.get('assets'), picks: { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP } }, legal: { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP } }, kitted: KIT, onSet() {}, picking: null, onPicking() {} }));
    const slots = [...walk(tree)].filter((v) => hasClass(v, 'diy-slot'));
    assert.deepEqual(slots.map((v) => v.props['data-slot']), [T5A, T5B, T6A, T6B]);
    const siege = slots[0];
    assert.equal(siege.props['data-char'], SIEGE);
    const txt = textOf(siege);
    assert.ok(txt.includes(DATA.backups.units[SIEGE].name) && txt.includes('已持有') && txt.includes('S3') && txt.includes('SOL-X'), txt);
    assert.ok(textOf(slots[2]).includes('原型'));
    assert.ok(hasClass(slots[1], 'is-empty') && textOf(slots[1]).includes('选择干员'));
  });

  test('the picker: the slot\'s operators; choosing one and its skill / module confirms the pick', () => {
    const done = [];
    let draft = { ...SIEGE_PICK };
    const view = () => expand(DiyPickerView({ m: null, slot: { slotId: T5A, tier: 5, shopLevel: 5 }, picks: { [T5A]: SIEGE_PICK }, kitted: KIT, onDone: (p) => done.push(p), onClose() {},
      filter: 'all', query: '', draft, onFilter() {}, onQuery() {}, onDraft: (d) => { draft = d; } }));
    let tree = view();
    const opts = [...walk(tree)].filter((v) => hasClass(v, 'diy-opt'));
    assert.ok(opts.some((v) => v.props['data-char'] === SIEGE) && opts.some((v) => v.props['data-char'] === SHARP));
    // the current pick is shown with its three skills and its modules (none + X + Y)
    const skills = [...walk(tree)].filter((v) => v.props?.role === 'radio' && v.props['data-skill'] != null);
    assert.deepEqual(skills.map((v) => v.props['data-skill']), [0, 1, 2]);
    assert.equal(skills.find((v) => v.props['aria-checked'] === 'true').props['data-skill'], 2);
    const mods = [...walk(tree)].filter((v) => v.props?.role === 'radio' && v.props['data-module'] != null);
    assert.deepEqual(mods.map((v) => v.props['data-module']), ['none', 'uniequip_002_siege', 'uniequip_003_siege']);
    // another skill and no module, then 确认
    skills.find((v) => v.props['data-skill'] === 0).props.onClick();
    tree = view();
    [...walk(tree)].find((v) => v.props?.role === 'radio' && v.props['data-module'] === 'none').props.onClick();
    tree = view();
    [...walk(tree)].find((v) => v.props?.['data-testid'] === 'diy-confirm').props.onClick();
    assert.deepEqual(done, [{ charId: SIEGE, skillIndex: 0, uniEquipId: null }]);
    // a prototype: its skill and module are the locked selection of its 补位 rows — the pane offers that one card each
    // (read-only: the shared cards have no disabled, the picker's own handler is a no-op) and the row's cells are static
    [...walk(tree)].find((v) => hasClass(v, 'diy-opt') && v.props['data-char'] === SHARP).props.onClick();
    tree = view();
    const protoRow = [...walk(tree)].find((v) => hasClass(v, 'diy-opt') && v.props['data-char'] === SHARP);
    assert.equal([...walk(protoRow)].filter((v) => v.props['data-skill'] != null || v.props['data-module'] != null).length, 0, 'the prototype row has no quick choice to tap');
    const locked = [...walk(tree)].filter((v) => v.props?.role === 'radio');
    assert.deepEqual(locked.map((v) => v.props['data-skill'] ?? v.props['data-module']), [2, 'uniequip_002_acguad'], 'only the locked skill and module');
    locked[0].props.onClick();
    tree = view();
    assert.deepEqual(draft, { charId: SHARP }, 'tapping the locked skill changes nothing');
    [...walk(tree)].find((v) => v.props?.['data-testid'] === 'diy-confirm').props.onClick();
    assert.deepEqual(done.at(-1), { charId: SHARP });
  });

  test('the picker: the roster\'s 职业 chips filter the list by profession', () => {
    let prof = null;
    const view = () => expand(DiyPickerView({ m: null, slot: { slotId: T6A, tier: 6, shopLevel: 6 }, picks: {}, kitted: KIT, onDone() {}, onClose() {},
      filter: 'all', prof, query: '', draft: null, onFilter() {}, onProf: (p) => { prof = p; }, onQuery() {}, onDraft() {} }));
    const rows = (tree) => [...walk(tree)].filter((v) => hasClass(v, 'diy-opt')).map((v) => v.props['data-char']);
    const chips = (tree) => [...walk(tree)].filter((v) => hasClass(v, 'lo-chip--prof'));
    const all = rows(view());
    assert.ok(all.length > 2, 'the tier-6 slot lists several operators');
    assert.equal(chips(view()).length, 8, 'one chip per profession, the roster\'s own row');
    assert.deepEqual(chips(view()).filter((v) => v.props['aria-pressed'] === 'true'), [], 'nothing pressed while the filter is off');
    // pressing a chip asks for that profession; the row is the shared ProfFilter, so pressing it again clears it
    chips(view())[0].props.onClick();
    assert.equal(prof, 'PIONEER');
    const pioneers = rows(view());
    assert.ok(pioneers.length && pioneers.length < all.length, `${pioneers.length} of ${all.length} are 先锋`);
    for (const id of pioneers) assert.equal(DATA.backups.units[id].profession, 'PIONEER', `${id} is a 先锋`);
    const on = chips(view()).find((v) => v.props['aria-pressed'] === 'true');
    assert.ok(on && on.props.title === '先锋' && hasClass(on, 'is-on'), 'the pressed chip is the one that filters');
    on.props.onClick();
    assert.equal(prof, null, 'a second press clears the filter');
    assert.deepEqual(rows(view()).length, all.length);
  });
});

// ---- match UI -------------------------------------------------------------------------------------------------------------

describe('match UI of a 自选 piece', () => {
  const priv = { diy: { [T5A]: SIEGE_PICK, [T6A]: { charId: SHARP, skillIndex: 2, uniEquipId: 'uniequip_002_acguad' } }, loadout: {}, standIns: [], board: [], hand: [], temp: [] };
  test('gameLogic: the own pick of a slot (normal + elite), the composed record, the own getter', () => {
    assert.deepEqual(G.ownDiyPick(priv, getChess(T5A)), SIEGE_PICK);
    assert.deepEqual(G.ownDiyPick(priv, getChess('chess_char_5_diy1_b')), SIEGE_PICK, 'the elite too');
    assert.equal(G.ownDiyPick(priv, getChess(T5B)), null, 'a slot not filled');
    assert.equal(G.ownDiyPick(priv, getChess('chess_char_4_22_a')), null);
    const rec = G.ownDiyRecord(getChess(T5A), priv, D);
    assert.deepEqual([rec.name, rec.charId, rec.diyFor, rec.bonds, rec.tier, rec.price], [DATA.backups.units[SIEGE].name, SIEGE, T5A, ['victoriaShip'], 5, 4]);
    assert.equal(G.ownDiyRecord(getChess(T5A), priv, D), rec, 'cached');
    const get = G.diyGetter(getChess, priv, D);
    assert.equal(get(T5A), rec);
    assert.equal(get('chess_char_4_22_a'), getChess('chess_char_4_22_a'));
    assert.equal(G.chessLoadout(get('chess_char_5_diy1_b'), priv.loadout, get).skill.skillId, 'skchr_siege_3', 'the pick\'s skill');
    assert.equal(G.deployedModuleId(get('chess_char_5_diy1_b'), priv, get, D.backups), 'uniequip_002_siege', 'the pick\'s module on the elite');
    assert.equal(G.cardDiy(getChess(T5A), { unit: { diy: { charId: SHARP, skillIndex: 2, uniEquipId: 'uniequip_002_acguad' } }, data: D }).charId, SHARP, 'a teammate\'s unit says it itself');
  });

  test('placement reads the operator\'s position (推进之王 melee) through the own getter', () => {
    const get = G.diyGetter(getChess, priv, D);
    const ctx = G.placementContext({ priv, stage: null, editable: true, getChess: get, backups: D.backups });
    assert.equal(G.piecePosition(ctx, { kind: 'chess', id: T5A }), 'MELEE');
  });

  test('shop / reward card: the operator\'s name and bonds, the 「自选」 badge, the pick\'s skill', () => {
    const card = withSkillIcon(() => ChessCard({ slot: { kind: 'chess', id: T5A, price: 4, basePrice: 4 }, idx: 0, priv, onBuy() {}, onDetail() {} }));
    const nodes = [...walk(card)];
    const plain = [...walk(ChessCard({ slot: { kind: 'chess', id: T5A, price: 4, basePrice: 4 }, idx: 0, priv, onBuy() {}, onDetail() {} }))];
    assert.equal(plain.find((v) => v?.type && v.props?.lo), undefined, 'no skill badge by default');
    const badge = nodes.find((v) => hasClass(v, 'scard__diy'));
    assert.ok(badge);
    assert.equal(badge.props['data-diy'], SIEGE);
    assert.equal(badge.props.children, '自选');
    assert.equal(nodes.find((v) => hasClass(v, 'scard__name')).props.children, DATA.backups.units[SIEGE].name);
    assert.ok(nodes.some((v) => v.props?.bondId === 'victoriaShip'), 'the derived bond');
    assert.equal(nodes.find((v) => v?.type && v.props?.lo).props.lo.skill.skillId, 'skchr_siege_3');
    const other = ChessCard({ slot: { kind: 'chess', id: T5A, price: 4, basePrice: 4 }, idx: 0, priv: { diy: {} }, onBuy() {}, onDetail() {} });
    assert.equal([...walk(other)].find((v) => hasClass(v, 'scard__diy')), undefined);
  });

  test('detail card: own piece / card / a unit carrying diy → the operator, the 「自选」 tag, the pick\'s skill and module', () => {
    const piece = { uid: 7, kind: 'chess', id: 'chess_char_5_diy1_b', golden: true, items: [] };
    const pieces = new Map([[7, { piece, area: 'board', row: 10, col: 4 }]]);
    const r = resolveDetail({ kind: 'piece', uid: 7 }, pieces, { priv, backups: D.backups });
    assert.equal(r.chess.charId, SIEGE);
    assert.deepEqual(r.diy, SIEGE_PICK);
    assert.equal(resolveDetail({ kind: 'chess', id: T5A }, new Map(), { priv, backups: D.backups }).chess.charId, SIEGE, 'a shop card');
    assert.equal(resolveDetail({ kind: 'chess', id: T5A, foreign: true }, new Map(), { priv, backups: D.backups }).diy, undefined, 'the banned list / another player\'s card');
    const u = resolveDetail({ kind: 'unit', unit: { id: 3, uid: 33, side: 'ally', kind: 'op', defId: T6A, diy: { charId: SHARP, skillIndex: 2, uniEquipId: 'uniequip_002_acguad' } } }, new Map(), { priv: null, backups: D.backups });
    assert.equal(u.chess.charId, SHARP);
    const blocks = ChessDetail({ chess: r.chess, piece, editable: false, bonds: [], loadout: priv.loadout, diy: r.diy });
    const head = blocks.find((b) => b.key === 'head');
    assert.equal([...walk(head)].find((v) => hasClass(v, 'dtag-diy'))?.props.children, '自选');
    assert.equal([...walk(head)].find((v) => hasClass(v, 'dhead__name')).props.children, DATA.backups.units[SIEGE].name);
    const skill = blocks.find((b) => b.key === 'skill');
    assert.ok(JSON.stringify(skill.props).includes('skchr_siege_3'));
    const mod = blocks.find((b) => b.key === 'module');
    assert.ok(JSON.stringify(mod.props).includes('uniequip_002_siege'), 'the pick\'s module (elite)');
    assert.ok(!blocks.some((b) => b.key === 'garrison'), 'no 特质');
  });

  test('own prep pieces of a filled slot get the 「自选」 tag', () => {
    const p = { ...priv, hand: [{ uid: 1, kind: 'chess', id: T5A }, { uid: 2, kind: 'chess', id: 'chess_char_4_22_a' }], temp: [], board: [{ uid: 4, kind: 'chess', id: 'chess_char_6_diy1_b', row: 10, col: 4 }] };
    assert.deepEqual(diyPieces(p, getChess, D).map((x) => [x.uid, x.area, x.label, x.name]), [[1, 'hand', '自选', DATA.backups.units[SIEGE].name], [4, 'board', '自选', DATA.backups.units[SHARP].name]]);
    assert.deepEqual(diyPieces({ ...p, diy: {} }, getChess, D), []);
  });

  test('bonds: the popup lists the own 自选 member (煌-style several bonds count each) and a teammate\'s by its unit\'s pick', () => {
    const get = G.diyGetter(getChess, priv, D);
    const own = { ...priv, board: [{ uid: 4, kind: 'chess', id: T5A, row: 10, col: 4 }], hand: [{ uid: 5, kind: 'chess', id: T6A }] };
    const vic = G.bondMembers(DATA.bonds.victoriaShip, own, [], get);
    const row = vic.find((x) => x.diy);
    assert.deepEqual([row.id, row.name, row.onBoard, row.owned, row.rec.charId], [T5A, DATA.backups.units[SIEGE].name, true, true, SIEGE]);
    const empty = G.bondMembers(DATA.bonds.emptyShip, own, [], get);
    assert.deepEqual(empty.filter((x) => x.diy).map((x) => [x.id, x.inHand]), [[T6A, true]], 'the prototype in the hand counts for 协防');
    assert.equal(G.memberHeadCount(vic.filter((x) => x.diy)), 1);
    // a watched teammate: its board from the field units, their picks carried along (watchBonds ownerBoard)
    const field = { units: [{ kind: 'op', ownerId: 'p_2', defId: T5B, diy: { charId: 'char_017_huang', skillIndex: 0, uniEquipId: null } }] };
    const mate = ownerBoard(field, 'p_2');
    assert.deepEqual(mate.board[0].diy, { charId: 'char_017_huang', skillIndex: 0, uniEquipId: null });
    const pieceRecord = (p) => (p.diy ? G.diyRecordFor(getChess(p.id), p.diy, D) : null) || getChess(p.id);
    for (const b of ['yanShip', 'victoriaShip']) {
      const rows = G.bondMembers(DATA.bonds[b], mate, [], getChess, () => null, pieceRecord);
      assert.ok(rows.some((x) => x.diy && x.rec.charId === 'char_017_huang'), `煌 is a ${b} member`);
    }
    // the popup itself renders the 自选 row with its tag
    const pop = expand(BondPopup({ bondId: 'victoriaShip', entry: { count: 1, active: false, tier: 0, layers: 0 }, priv: own, onClose() {} }));
    const mrow = [...walk(pop)].find((v) => hasClass(v, 'bpop__member') && textOf(v).includes(DATA.backups.units[SIEGE].name));
    assert.ok(mrow, 'the 自选 member row');
    assert.ok([...walk(mrow)].some((v) => hasClass(v, 'bpop__diy')), 'tagged 自选');
  });

  test('the renderer draws the operator (pieceInfo reads m.private.diy; UnitInfo diy is kept)', () => {
    const src = readFileSync(path.join(ROOT, 'public/js/render/app.js'), 'utf8');
    assert.match(src, /const pick = chess && chess\.isDiy \? diyPicks\[chess\.baseId \|\| chess\.chessId\] : null;/);
    assert.match(src, /diyPicks = src\.diy && typeof src\.diy === 'object' \? src\.diy : \{\};/);
    assert.match(readFileSync(path.join(ROOT, 'public/js/render/app/info.js'), 'utf8'), /diy: u\.diy && typeof u\.diy === 'object'/);
  });

  test('DiyPanelView renders optional pluginControl in .own__bar without breaking pure rendering', () => {
    const control = html`<button type="button" data-testid="diy-plugin-tag">插件 ×1</button>`;
    const tree = expand(DiyPanelView({ m: data.get('assets'), picks: {}, legal: {}, kitted: KIT, onSet() {}, picking: null, onPicking() {}, pluginControl: control }));
    const bar = [...walk(tree)].find((v) => hasClass(v, 'own__bar'));
    const plug = [...walk(bar)].find((v) => hasClass(v, 'diy__plug'));
    assert.ok(plug, '.own__bar contains .diy__plug');
    assert.ok(textOf(plug).includes('插件 ×1'));
  });
});

// ---- the official way (§37.405) -------------------------------------------------------------------------------------------
//
// In 规程 outside 设置「经典界面」 the tab is the official 选择自选编队 (a row per tier, its six slots) and a tier opens the
// official picker (the tier's operators as cards with ✕ select boxes, the white panel, 清空选择 / 确认). Drawn on the real
// 规程·序列Ⅰ data (six slots a tier); the picks keep the classic shape and go through the same setter.

const { DiyOverviewView, DiyDeckPickerView, DiyCard, cardKit, diyOfficial } = await import('../../public/js/screens/diyDeck.js');
const V31 = 'data/versions/act3autochess-v3_1';
const readV31 = (name) => JSON.parse(readFileSync(path.join(ROOT, V31, `${name}.json`), 'utf8'));
const V31_FILES = { chess: readV31('chess'), backups: readV31('backups'), config: readV31('config'), bonds: readV31('bonds') };
const RD = { chess: V31_FILES.chess, backups: V31_FILES.backups };
/** Run `fn` with the 规程·序列Ⅰ files in the data store, then the default files again. */
function withRegulation(fn) {
  data.setContent({ id: 'diy-official-test-v3_1', values: V31_FILES });
  try { return fn(); } finally { data.setContent(null); }
}
const R5 = (n) => `chess_char_5_diy${n}_a`;
const R6 = (n) => `chess_char_6_diy${n}_a`;
const KALTS_PICK = { charId: KALTS, skillIndex: 2, uniEquipId: null };

describe('自选编队 the official way (screens/diyDeck.js, §37.405)', () => {
  test('the look: 规程\'s data outside 经典界面 only', () => {
    assert.equal(diyOfficial(V31_FILES.config, false), true);
    assert.equal(diyOfficial(V31_FILES.config, true), false, '经典界面 keeps DiyPanel');
    assert.equal(diyOfficial(DATA.config, false), false, '第二期下半 keeps DiyPanel');
    for (const dir of ['act1autochess', 'act1autochess-v1_1', 'act2autochess-v2_1']) {
      assert.equal(diyOfficial(JSON.parse(readFileSync(path.join(ROOT, 'data/versions', dir, 'config.json'), 'utf8')), false), false, `${dir}: a 盟约 period`);
    }
    assert.equal(diyOfficial(null, false), false);
  });

  test('model: the tier\'s deck — saved picks first, the classic pool after (prototypes, then owned); taken / listed; the next free slot', () => {
    assert.deepEqual(M.tierSlotList(5, RD).map((s) => s.slotId), [1, 2, 3, 4, 5, 6].map(R5));
    const pool = M.pickOptions(R5(1), {}, RD, KIT).map((o) => o.charId);
    const saved = { [R5(2)]: { charId: SIEGE, skillIndex: 0, uniEquipId: null }, [R5(4)]: { charId: SHARP }, [R6(1)]: KALTS_PICK };
    const deck = M.tierDeck(5, saved, saved, RD, KIT);
    assert.deepEqual(deck.slice(0, 2).map((o) => o.charId), [SIEGE, SHARP], 'the saved picks of the tier first, in slot order');
    assert.deepEqual(deck.slice(2).map((o) => o.charId), pool.filter((id) => id !== SIEGE && id !== SHARP), 'then the classic list, unchanged');
    assert.equal(deck.length, pool.length, 'the same eligibility as the classic picker');
    const by = Object.fromEntries(deck.map((o) => [o.charId, o]));
    assert.deepEqual([by[SIEGE].slotId, by[SHARP].slotId, by[SHARP].proto, by[SIEGE].proto], [R5(2), R5(4), true, false]);
    assert.equal(by[KALTS].taken, R6(1), 'an owned operator in a tier-6 slot cannot fill a tier-5 one');
    assert.ok(deck.every((o) => o.listed));
    // a prototype may fill a tier-5 and a tier-6 slot
    assert.equal(M.tierDeck(6, { [R5(1)]: { charId: SHARP } }, { [R5(1)]: { charId: SHARP } }, RD, KIT).find((o) => o.charId === SHARP).taken, null);
    // a saved pick the kit list no longer offers stays first, unticked it cannot come back
    const stale = M.tierDeck(5, saved, saved, RD, KIT.filter((id) => id !== SIEGE));
    assert.deepEqual([stale[0].charId, stale[0].listed], [SIEGE, false]);
    assert.deepEqual(M.tierDeck(5, saved, saved, RD, null).map((o) => o.charId), [SIEGE, SHARP], 'not connected: the saved picks alone');
    assert.equal(M.nextFreeSlot(saved, 5, RD), R5(1));
    assert.equal(M.nextFreeSlot({ ...saved, [R5(1)]: { charId: 'char_610_acfend' } }, 5, RD), R5(3), 'the lowest empty slot');
    const full = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [R5(n), { charId: SHARP }]));
    assert.equal(M.nextFreeSlot(full, 5, RD), null);
    assert.deepEqual(M.clearTier(saved, 5, RD), { [R6(1)]: KALTS_PICK }, '清空选择 keeps the other tier');
    assert.deepEqual(M.tierChanges(saved, { ...M.clearTier(saved, 5, RD), [R5(3)]: { charId: SHARP } }, 5, RD),
      [[R5(2), null], [R5(3), { charId: SHARP }], [R5(4), null]], 'the changed slots of the tier, in slot order');
    assert.deepEqual(M.tierChanges(saved, saved, 6, RD), []);
  });

  test('选择自选编队: a row per tier behind its tag, six slots each — a pick as the official card, an empty one the + card; a slot opens its tier', () => withRegulation(() => {
    const opened = [];
    const picks = { [R5(1)]: { charId: SHARP }, [R6(2)]: KALTS_PICK };
    const tree = expand(DiyOverviewView({ m: null, picks, legal: picks, ops: {}, onOpen: (tier) => opened.push(tier) }));
    assert.ok(textOf(tree).includes('选择自选编队') && textOf(tree).includes('每等阶各2名，至多4名'), 'the official title and line, with 规程\'s bring limits');
    const rows = [...walk(tree)].filter((v) => v.props?.['data-testid'] === 'diy-ov-row');
    assert.deepEqual(rows.map((r) => r.props['data-tier']), [5, 6]);
    for (const row of rows) assert.equal([...walk(row)].filter((v) => v.props?.['data-testid'] === 'diy-ov-slot').length, 6);
    const sharp = [...walk(rows[0])].find((v) => hasClass(v, 'diy-dc'));
    assert.equal(sharp.props['data-char'], SHARP);
    assert.ok(hasClass(sharp, 'is-chosen') && hasClass(sharp, 'is-proto'), 'a filled slot: the chosen card (tier badge, levels), a prototype');
    assert.ok(!hasClass(sharp, 'is-bad'));
    assert.ok(![...walk(sharp)].some((v) => hasClass(v, 'diy-dc__num')), 'no slot number on the overview');
    assert.ok([...walk(sharp)].some((v) => hasClass(v, 'lo-op__lv')), 'the normal / elite levels');
    assert.ok(![...walk(sharp)].some((v) => v.props?.['data-testid'] === 'diy-deck-box'), 'nothing to tick here');
    const empty = [...walk(rows[0])].find((v) => hasClass(v, 'diy-ov__add'));
    assert.equal(empty.props['data-slot'], R5(2));
    empty.props.onClick();
    [...walk(rows[1])].find((v) => hasClass(v, 'lo-op__card')).props.onClick({ target: null });
    [...walk(rows[1])].find((v) => hasClass(v, 'diy-ov__tag')).props.onClick();
    assert.deepEqual(opened, [5, 6, 6]);
    // a stored pick the server would drop keeps its card, marked
    const bad = expand(DiyOverviewView({ m: null, picks, legal: {}, ops: {}, onOpen() {} }));
    assert.ok([...walk(bad)].filter((v) => hasClass(v, 'diy-dc')).every((v) => hasClass(v, 'is-bad')));
  }));

  test('the picker: the banner, the deck of the tier\'s operators, NO INFO until a card is touched', () => withRegulation(() => {
    const tree = expand(DiyDeckPickerView({ m: null, tier: 5, picks: {}, kitted: KIT, draft: {}, onSet() {}, onClose() {}, onDraft() {}, onTouch() {} }));
    const banner = [...walk(tree)].find((v) => hasClass(v, 'diy-dk__banner'));
    assert.ok(textOf(banner).includes('自选编队') && textOf(banner).includes('可选择6名干员加入作战编队') && textOf(banner).includes('已选择'));
    assert.equal(textOf([...walk(banner)].find((v) => v.props?.['data-testid'] === 'diy-deck-count')), '0/6');
    const cards = [...walk(tree)].filter((v) => hasClass(v, 'diy-dc')).map((v) => v.props['data-char']);
    assert.deepEqual(cards, M.pickOptions(R5(1), {}, RD, KIT).map((o) => o.charId), 'the classic picker\'s operators, prototypes included');
    assert.ok(cards.includes('char_601_cguard'), 'a 4★ reserve prototype at tier 5');
    assert.ok([...walk(tree)].some((v) => hasClass(v, 'lo-ddetail--empty')), 'the white panel says NO INFO');
    assert.ok(textOf(tree).includes('轻触右侧干员以查看详情'));
    assert.ok([...walk(tree)].some((v) => v.props?.['data-testid'] === 'diy-deck-clear' && v.props.disabled), '清空选择 waits for a pick');
    const off = expand(DiyDeckPickerView({ m: null, tier: 6, picks: {}, kitted: null, draft: {}, onSet() {}, onClose() {}, onDraft() {}, onTouch() {} }));
    assert.ok(textOf(off).includes('连接服务器后才能选择自选干员'));
  }));

  test('the picker: a box fills the next free slot, again frees it; a full tier refuses with a toast; 清空选择; 确认 writes the changed slots', () => withRegulation(() => {
    const saved = { [R5(2)]: { charId: SIEGE, skillIndex: 0, uniEquipId: null }, [R6(1)]: KALTS_PICK };
    let draft = { ...saved };
    let touched = null;
    const set = [];
    const toasts = [];
    let closed = 0;
    const kept = new Map();
    const view = () => expand(DiyDeckPickerView({ m: null, tier: 5, picks: saved, kitted: KIT, draft, touched, kept,
      onSet: (slotId, pick) => set.push([slotId, pick]), onClose: () => { closed++; }, onDraft: (d) => { draft = d; }, onTouch: (id) => { touched = id; },
      notify: (text, kind) => toasts.push([text, kind]) }));
    const card = (id) => [...walk(view())].find((v) => hasClass(v, 'diy-dc') && v.props['data-char'] === id);
    const box = (id) => [...walk(card(id))].find((v) => v.props?.['data-testid'] === 'diy-deck-box');
    const no = (id) => textOf([...walk(card(id))].find((v) => hasClass(v, 'diy-dc__num')) ?? '');
    assert.equal(box(SIEGE).props['aria-pressed'], 'true', 'the saved pick is ticked');
    assert.equal(no(SIEGE), '2', 'with its slot\'s number');
    assert.equal(box(KALTS).props.disabled, true, 'an owned operator held by a tier-6 slot');
    assert.ok(textOf(card(KALTS)).includes('已在6阶自选中'));
    box(SHARP).props.onClick();
    assert.deepEqual(draft[R5(1)], { charId: SHARP }, 'the first free slot, a prototype as its locked pick');
    assert.equal(touched, SHARP, 'and the panel shows it');
    assert.equal(no(SHARP), '1');
    const pool = M.pickOptions(R5(1), {}, RD, KIT).map((o) => o.charId).filter((id) => ![SIEGE, SHARP, KALTS].includes(id));
    for (const id of pool.slice(0, 4)) box(id).props.onClick();
    assert.equal(textOf([...walk(view())].find((v) => v.props?.['data-testid'] === 'diy-deck-count')), '6/6');
    const before = draft;
    box(pool[4]).props.onClick();
    assert.equal(draft, before, 'a full tier takes no more');
    assert.deepEqual(toasts, [['5阶已选满 6 名干员，请先取消一名', 'warn']]);
    // unticking frees that slot (the others keep their numbers); ticked again it gets its skill back
    box(SIEGE).props.onClick();
    assert.equal(draft[R5(2)], undefined);
    assert.equal(no(SHARP), '1');
    box(SIEGE).props.onClick();
    assert.deepEqual(draft[R5(2)], { charId: SIEGE, skillIndex: 0, uniEquipId: null }, 'the freed slot, the pick it had');
    // 确认: one setPick per changed slot of the tier (the other tier untouched), then the picker closes
    [...walk(view())].find((v) => v.props?.['data-testid'] === 'diy-deck-confirm').props.onClick();
    assert.deepEqual(set.map(([slotId]) => slotId), [R5(1), R5(3), R5(4), R5(5), R5(6)]);
    assert.ok(set.every(([, pick]) => pick && typeof pick.charId === 'string'));
    assert.equal(closed, 1);
    // 清空选择 empties the tier in the draft
    [...walk(view())].find((v) => v.props?.['data-testid'] === 'diy-deck-clear').props.onClick();
    assert.deepEqual(draft, { [R6(1)]: KALTS_PICK });
  }));

  test('the picker: a tap anywhere on a card ticks it and taps again untick it, as the box does; a card another tier holds only shows its details (§37.440)', () => withRegulation(() => {
    const saved = { [R6(1)]: KALTS_PICK };
    let draft = { ...saved };
    let touched = null;
    const kept = new Map();
    const view = () => expand(DiyDeckPickerView({ m: null, tier: 5, picks: saved, kitted: KIT, draft, touched, kept,
      onSet() {}, onClose() {}, onDraft: (d) => { draft = d; }, onTouch: (id) => { touched = id; }, notify() {} }));
    const card = (id) => [...walk(view())].find((v) => hasClass(v, 'diy-dc') && v.props['data-char'] === id);
    const pick = (id) => [...walk(card(id))].find((v) => v.props?.['data-testid'] === 'diy-deck-card');
    const face = (id) => [...walk(card(id))].find((v) => hasClass(v, 'diy-dc__card'));
    const box = (id) => [...walk(card(id))].find((v) => v.props?.['data-testid'] === 'diy-deck-box');
    // the portrait (the card's big button)
    pick(SHARP).props.onClick();
    assert.deepEqual(draft[R5(1)], { charId: SHARP }, 'the portrait ticks it into the first free slot');
    assert.equal(touched, SHARP, 'and the panel shows it');
    assert.equal(box(SHARP).props['aria-pressed'], 'true');
    // the rest of the card (its name, stars, bonds: the face outside its buttons)
    face(SIEGE).props.onClick({ target: { closest: () => null } });
    assert.equal(draft[R5(2)]?.charId, SIEGE, 'a tap on the name ticks too');
    assert.equal(touched, SIEGE);
    // a tap on the box is not counted twice: the box stops the click (the tap re-renders the card, so the face would see a
    // detached target), and the face skips what lands in a button
    let stopped = 0;
    box(SIEGE).props.onClick({ stopPropagation: () => { stopped++; } });
    assert.equal(stopped, 1, 'the box stops its click');
    assert.equal(draft[R5(2)], undefined, 'the box unticked it');
    box(SIEGE).props.onClick({ stopPropagation: () => { stopped++; } });
    pick(SIEGE).props.onClick({ stopPropagation: () => { stopped++; } });
    assert.equal(stopped, 3, 'so does the portrait');
    assert.equal(draft[R5(2)], undefined, 'ticked by the box, unticked by the portrait');
    box(SIEGE).props.onClick();
    face(SIEGE).props.onClick({ target: { closest: (sel) => (sel === 'button' ? {} : null) } });
    assert.equal(draft[R5(2)]?.charId, SIEGE, 'the face ignores a tap inside a button');
    // a chosen card unticks on a tap; its pick is kept for a tick again
    pick(SHARP).props.onClick();
    assert.equal(draft[R5(1)], undefined, 'a tap on a chosen card unticks it');
    assert.equal(touched, SHARP, 'the panel keeps showing it');
    pick(SHARP).props.onClick();
    assert.deepEqual(draft[R5(1)], { charId: SHARP });
    // 凯尔希, held by a 6阶 slot: a tap shows its details, nothing ticks
    const before = draft;
    pick(KALTS).props.onClick();
    assert.equal(draft, before, 'a card another tier holds does not tick');
    assert.equal(touched, KALTS, 'its details show');
  }));

  test('the picker\'s panel: a chosen owned operator\'s skill and module write its pick; a prototype\'s are locked; choosing an unchosen one\'s skill ticks it', () => withRegulation(() => {
    const saved = { [R5(1)]: { charId: SIEGE, skillIndex: 2, uniEquipId: 'uniequip_002_siege' } };
    let draft = { ...saved, [R5(2)]: { charId: SHARP } };
    let touched = SIEGE;
    let tab = 'skill';
    const view = () => expand(DiyDeckPickerView({ m: null, tier: 5, picks: saved, kitted: KIT, draft, touched, tab,
      onSet() {}, onClose() {}, onDraft: (d) => { draft = d; }, onTouch: (id) => { touched = id; }, onTab: (k) => { tab = k; } }));
    const panel = () => [...walk(view())].find((v) => hasClass(v, 'diy-dpanel'));
    assert.ok(panel(), 'the white panel of the touched operator');
    assert.ok(textOf(panel()).includes(DATA.backups.units[SIEGE].name));
    const skills = () => [...walk(panel())].filter((v) => hasClass(v, 'lo-skill'));
    assert.deepEqual(skills().map((v) => [v.props['data-skill'], v.props['aria-checked'], !!v.props.disabled]), [[0, 'false', false], [1, 'false', false], [2, 'true', false]]);
    skills()[0].props.onClick();
    assert.deepEqual(draft[R5(1)], { charId: SIEGE, skillIndex: 0, uniEquipId: 'uniequip_002_siege' }, 'the pick\'s shape: charId, skillIndex, uniEquipId');
    tab = 'module';
    const mods = () => [...walk(panel())].filter((v) => hasClass(v, 'lo-mod'));
    assert.deepEqual(mods().map((v) => v.props['data-module']), ['none', 'uniequip_002_siege', 'uniequip_003_siege'], '不装备 first, the DIY modules');
    mods()[0].props.onClick();
    assert.deepEqual(draft[R5(1)], { charId: SIEGE, skillIndex: 0, uniEquipId: null });
    // a prototype: its locked skill and module only, read-only
    touched = SHARP;
    tab = 'skill';
    assert.deepEqual(skills().map((v) => [v.props['data-skill'], !!v.props.disabled]), [[2, true]]);
    assert.ok(textOf(panel()).includes('原型干员的技能与补位时一致，不可更改'));
    // an owned operator not chosen yet: its default pick shows, and choosing a skill ticks it into the next free slot with
    // that skill (§37.411, the owner: the skills of an unticked card were locked behind a note)
    touched = 'char_017_huang';
    assert.ok(skills().length && skills().every((v) => !v.props.disabled));
    assert.ok(!textOf(panel()).includes('勾选干员后可调整技能与模组'));
    skills()[0].props.onClick();
    assert.equal(draft[R5(3)]?.charId, 'char_017_huang', 'ticked into the first free slot');
    assert.equal(draft[R5(3)].skillIndex, 0, 'with the skill chosen');
    assert.deepEqual(draft[R5(1)], { charId: SIEGE, skillIndex: 0, uniEquipId: null }, 'the others unchanged');
  }));

  test('a card: the kit it shows (the pick\'s, a prototype\'s locked one, else the default), the rail before and after it is chosen', () => withRegulation(() => {
    const ch = M.pickChoices(SIEGE, R5(1), RD);
    assert.deepEqual(cardKit(ch, null), { skill: 2, module: 'uniequip_002_siege' }, 'the default pick: the last skill, the first module');
    assert.deepEqual(cardKit(ch, { charId: SIEGE, skillIndex: 0, uniEquipId: null }), { skill: 0, module: null });
    assert.deepEqual(cardKit(M.pickChoices(SHARP, R5(1), RD), { charId: SHARP }), { skill: 2, module: 'uniequip_002_acguad' });
    const opt = { charId: SIEGE, unit: RD.backups.units[SIEGE], bonds: ['victoriaShip'], proto: false, slotId: null, listed: true };
    const plain = expand(DiyCard({ m: null, tier: 5, opt, ch, pick: null, onToggle() {}, onTouch() {} }));
    assert.ok(textOf(plain).includes('NO INFO') && textOf(plain).includes(RD.backups.units[SIEGE].name));
    assert.ok([...walk(plain)].some((v) => hasClass(v, 'diy-dc__x')), 'the ✕ box');
    const chosen = expand(DiyCard({ m: null, tier: 5, opt: { ...opt, slotId: R5(3) }, ch, pick: null, chosen: true, no: 3, onToggle() {}, onTouch() {} }));
    assert.ok(!textOf(chosen).includes('NO INFO'));
    assert.equal(textOf([...walk(chosen)].find((v) => hasClass(v, 'diy-dc__num'))), '3');
    assert.ok([...walk(chosen)].some((v) => hasClass(v, 'lo-op__lv')), 'the levels in place of NO INFO');
  }));

  test('the overlay: the official tab and picker in 规程 outside 经典界面, the overlay\'s Esc leaves the picker its own', () => {
    const src = readFileSync(path.join(ROOT, 'public/js/screens/loadout.js'), 'utf8');
    assert.match(src, /const officialDiy = ready && diyOfficial\(data\.get\('config'\), classicUi\);/);
    assert.match(src, /tab === 'diy' && officialDiy\s*\? html`<\$\{DiyOverview\}/);
    assert.match(src, /const diyPicking = tab === 'diy' && officialDiy && !!diyTier && !lost\.length;/);
    assert.match(src, /\$\{diyPicking \? html`<\$\{DiyDeckPicker\}/, 'the picker over the whole overlay');
    assert.match(src, /lo-top--official'\)\} inert=\$\{diyPicking\}>/, 'what it covers takes no Tab stop');
    assert.match(src, /document\.querySelector\('\.diy-pick, \.diy-dk'\)/);
    assert.match(src, /onDiy=\$\{\(tier\) => \{ setTab\('diy'\); if \(officialDiy && tier\) \{ setDiyTouch\(null\); setDiyTier\(tier\); \} \}\}/, 'a tier\'s + card opens its tier');
    assert.match(src, /setDiyTouch\(d\?\.charId \?\? null\);\s*setTab\('diy'\);\s*if \(d\) setDiyTier\(d\.tier\);/, '「自选调整」 opens the tier\'s picker on the pick');
    assert.match(src, /<\$\{DiyDeckPicker\} key=\$\{diyTier\} m=\$\{m\} tier=\$\{diyTier\} picks=\$\{st\.diy \|\| \{\}\} touch=\$\{diyTouch\}/);
  });
});
