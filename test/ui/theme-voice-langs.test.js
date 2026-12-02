// Theme voice dubs (docs/THEMES.md "Dubs (语音语言)"): theme.json `voiceLangs` is checked like `voice`, a trigger plays
// in the player's 语音语言 with Chinese as the fallback, and an official pack extracted before `voiceLangs` existed
// (the 0.4.0 / 0.4.1 可露希尔 packs, the installed groups of 0.4.x) speaks the voice/<dub>/ files it has beside voice/.
// Synthetic packs only: the bytes are stand-ins, never official files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThemeLibrary } from '../../public/js/uiTheme.js';
import { VOICE_LANGS } from '../../public/js/voicePrefs.js';
import {
  THEME_LIMITS, THEME_VOICE_DUBS, assessTheme, derivedVoiceLangs, themePathsOf, themeVoiceDub, themeVoiceIn,
  themeVoiceLines,
} from '../../shared/uiTheme.js';

const enc = (s) => new TextEncoder().encode(s);
function entry(path, data) {
  const bytes = typeof data === 'string' ? enc(data) : data;
  return { path, size: bytes.length, read: async () => bytes };
}

function memoryOpen() {
  const rows = new Map();
  return async () => ({
    transaction() {
      const tx = {
        objectStore() {
          return {
            getAll() { return { result: [...rows.values()] }; },
            put(value, key) { rows.set(key, structuredClone(value)); return { result: key }; },
            delete(key) { rows.delete(key); return { result: undefined }; },
          };
        },
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  });
}

function library(extra = {}) {
  let n = 0;
  return createThemeLibrary({
    openDb: extra.openDb || memoryOpen(),
    measure: async () => ({ ok: true, width: 12, height: 10 }),
    createUrl: (blob) => `blob:test/${extra.tag || 'a'}/${++n}/${blob.size}`,
    revokeUrl: () => {},
    revokeDelayMs: 0,
    fetchImpl: extra.fetchImpl || (async () => ({ ok: false, status: 404 })),
  });
}

const manifest = (over = {}) => JSON.stringify({ spTheme: 1, id: 'dub-fan', name: '配音', ...over });
const files = (...paths) => paths.map((path) => ({ path, size: 10 }));

test('the dubs are the 语音语言 values other than 中文', () => {
  assert.deepEqual([...THEME_VOICE_DUBS], VOICE_LANGS.filter((lang) => lang !== 'cn'));
});

test('voiceLangs is checked like voice: known dubs and triggers, audio the pack has, eight lines a trigger', () => {
  const many = Array.from({ length: THEME_LIMITS.voiceLines + 1 }, (_, i) => `jp/m${i}.mp3`);
  const report = assessTheme({
    jsonText: manifest({
      voice: { AUTOCHESS_GAME_START: ['cn/start.mp3'], AUTOCHESS_FREEZE: 'cn/freeze.mp3' },
      voiceLangs: {
        jp: { AUTOCHESS_GAME_START: ['jp/start.mp3'], AUTOCHESS_SHOP_UPGRADE: many, NOPE: ['jp/x.mp3'] },
        en: { AUTOCHESS_FREEZE: ['en/missing.mp3', 'en/pic.png'] },
        kr: 'kr/start.mp3',
        de: { AUTOCHESS_GAME_START: ['de/start.mp3'] },
      },
    }),
    files: files('cn/start.mp3', 'cn/freeze.mp3', 'jp/start.mp3', 'jp/x.mp3', 'en/pic.png', 'de/start.mp3', ...many),
  });
  assert.equal(report.ok, true, report.code);
  assert.deepEqual(report.voice, { AUTOCHESS_GAME_START: ['cn/start.mp3'], AUTOCHESS_FREEZE: ['cn/freeze.mp3'] });
  assert.deepEqual(report.voiceLangs, {
    jp: { AUTOCHESS_GAME_START: ['jp/start.mp3'], AUTOCHESS_SHOP_UPGRADE: many.slice(0, THEME_LIMITS.voiceLines) },
  }, 'English kept no line, Korean is not an object, German is not a dub');
  assert.deepEqual(report.used.voice, ['AUTOCHESS_GAME_START', 'AUTOCHESS_FREEZE', 'voiceLangs.jp']);
  assert.deepEqual(report.unused.voice, ['voiceLangs.jp.NOPE', 'voiceLangs.de']);
  assert.deepEqual(report.refused, [
    { path: `voiceLangs.jp.AUTOCHESS_SHOP_UPGRADE[${THEME_LIMITS.voiceLines}]`, code: 'bad-voice' },
    { path: 'voiceLangs.en.AUTOCHESS_FREEZE', code: 'missing' },
    { path: 'voiceLangs.en.AUTOCHESS_FREEZE', code: 'bad-type' },
    { path: 'voiceLangs.kr', code: 'bad-voice' },
  ]);
  // the files of an unused dub or trigger are named (not ignored); the ninth line is refused before it is read, as in `voice`
  assert.deepEqual(report.ignored, [`jp/m${THEME_LIMITS.voiceLines}.mp3`]);

  const bad = assessTheme({ jsonText: manifest({ voiceLangs: ['jp'] }) });
  assert.equal(bad.ok, true, 'a bad voiceLangs drops that key and keeps the pack');
  assert.deepEqual(bad.voiceLangs, {});
  assert.deepEqual(bad.refused, [{ path: 'voiceLangs', code: 'bad-voice' }]);
  assert.deepEqual(assessTheme({ jsonText: manifest() }).voiceLangs, {});
});

test('the official loader fetches the dub files theme.json names, for the dubs this client plays', () => {
  const paths = themePathsOf({
    voice: { AUTOCHESS_GAME_START: ['voice/cn_001.mp3'] },
    voiceLangs: { jp: { AUTOCHESS_GAME_START: ['voice/jp/cn_001.mp3'] }, de: { AUTOCHESS_GAME_START: ['voice/de/cn_001.mp3'] } },
  });
  assert.deepEqual(paths, ['voice/cn_001.mp3', 'voice/jp/cn_001.mp3']);
});

test('a trigger speaks the player\'s 语音语言 when the pack has it, else Chinese', () => {
  const voice = { AUTOCHESS_GAME_START: ['cn1', 'cn2'], AUTOCHESS_FREEZE: ['cn3'] };
  const langs = { jp: { AUTOCHESS_GAME_START: ['jp1'], AUTOCHESS_MERGE_TRIPLE: ['jp9'] }, en: {} };
  assert.equal(themeVoiceDub(langs, 'jp'), 'jp');
  assert.equal(themeVoiceDub(langs, 'en'), 'cn', 'a dub without a line is not one');
  assert.equal(themeVoiceDub(langs, 'kr'), 'cn');
  assert.equal(themeVoiceDub(langs, 'cn'), 'cn');
  assert.equal(themeVoiceDub(langs, 'native'), 'cn', 'the per-operator own-language dub is not a theme dub');
  assert.equal(themeVoiceDub(null, 'jp'), 'cn');

  assert.deepEqual(themeVoiceLines(voice, langs, 'AUTOCHESS_GAME_START', 'jp'), ['jp1']);
  assert.deepEqual(themeVoiceLines(voice, langs, 'AUTOCHESS_FREEZE', 'jp'), ['cn3'], 'a line the dub lacks stays Chinese');
  assert.deepEqual(themeVoiceLines(voice, langs, 'AUTOCHESS_MERGE_TRIPLE', 'jp'), ['jp9'], 'a line only the dub has');
  assert.deepEqual(themeVoiceLines(voice, langs, 'AUTOCHESS_GAME_START', 'cn'), ['cn1', 'cn2']);
  assert.deepEqual(themeVoiceLines(voice, langs, 'AUTOCHESS_GAME_START', 'en'), ['cn1', 'cn2']);
  assert.deepEqual(themeVoiceLines(voice, undefined, 'AUTOCHESS_GAME_START', 'jp'), ['cn1', 'cn2']);
  assert.deepEqual(themeVoiceLines(voice, langs, 'AUTOCHESS_COUNTDOWN', 'jp'), []);
  assert.deepEqual(themeVoiceLines(null, null, 'AUTOCHESS_COUNTDOWN', 'jp'), []);

  assert.deepEqual(themeVoiceIn(voice, langs, 'jp'), {
    AUTOCHESS_GAME_START: ['jp1'], AUTOCHESS_FREEZE: ['cn3'], AUTOCHESS_MERGE_TRIPLE: ['jp9'],
  });
  assert.deepEqual(themeVoiceIn(voice, langs, 'kr'), voice);
});

test('an official pack without voiceLangs: the voice/<dub>/ files it has beside each voice/ line', () => {
  const voice = { AUTOCHESS_GAME_START: ['voice/cn_001.mp3', 'voice/cn_002.mp3'], AUTOCHESS_FREEZE: ['voice/cn_021.mp3'], X: ['sub/dir/a.mp3'] };
  const have = new Set(['voice/jp/cn_001.mp3', 'voice/jp/cn_021.mp3', 'voice/kr/cn_002.mp3', 'voice/jp/sub/dir/a.mp3']);
  assert.deepEqual(derivedVoiceLangs(voice, (p) => have.has(p)), {
    jp: { AUTOCHESS_GAME_START: ['voice/jp/cn_001.mp3'], AUTOCHESS_FREEZE: ['voice/jp/cn_021.mp3'] },
    kr: { AUTOCHESS_GAME_START: ['voice/kr/cn_002.mp3'] },
  }, 'only a voice/<file> line has a dub beside it; a file the pack lacks is no line');
  assert.deepEqual(derivedVoiceLangs(voice, () => false), {});
  assert.deepEqual(derivedVoiceLangs(null, () => true), {});
});

test('a custom pack keeps its dub files and plays them by the player\'s choice', async () => {
  const lib = library({ tag: 'custom' });
  const body = manifest({
    voice: { AUTOCHESS_GAME_START: ['v/start.mp3'] },
    voiceLangs: { jp: { AUTOCHESS_GAME_START: ['v/jp/start.mp3'] } },
  });
  const r = await lib.importEntries([
    entry('theme.json', body), entry('v/start.mp3', Uint8Array.of(1, 1)), entry('v/jp/start.mp3', Uint8Array.of(2, 2, 2)),
  ]);
  assert.equal(r.ok, true, r.code);
  const live = lib.get('dub-fan');
  assert.deepEqual(Object.keys(live.files).sort(), ['v/jp/start.mp3', 'v/start.mp3']);
  const [jp] = live.voiceLangs.jp.AUTOCHESS_GAME_START;
  assert.match(jp, /^blob:test\/custom\/\d+\/3$/, 'the Japanese line is its own blob');
  assert.equal(live.voiceStem[jp], 'start', 'the stem drives the character animation, as the Chinese line\'s');
  assert.deepEqual(themeVoiceLines(live.voice, live.voiceLangs, 'AUTOCHESS_GAME_START', 'jp'), [jp]);
  assert.deepEqual(themeVoiceLines(live.voice, live.voiceLangs, 'AUTOCHESS_GAME_START', 'cn'), live.voice.AUTOCHESS_GAME_START);
});

const OFFICIAL_THEME = {
  spTheme: 1,
  id: 'ac_s_closur',
  name: '“全能的”可露希尔',
  description: 'stand-in',
  voice: { AUTOCHESS_GAME_START: ['voice/cn_001.mp3'], AUTOCHESS_FREEZE: ['voice/cn_021.mp3'] },
};

test('a 0.4.x 可露希尔 pack (no voiceLangs, voice/jp/ inside) speaks Japanese after an update, also from storage', async () => {
  const open = memoryOpen();
  const first = library({ openDb: open, tag: 'one' });
  const r = await first.importEntries([
    entry('pack/theme.json', JSON.stringify(OFFICIAL_THEME)),
    entry('pack/voice/cn_001.mp3', Uint8Array.of(1)),
    entry('pack/voice/cn_021.mp3', Uint8Array.of(1)),
    entry('pack/voice/jp/cn_001.mp3', Uint8Array.of(2, 2)),
  ]);
  assert.equal(r.ok, true, r.code);
  const live = first.get('ac_s_closur');
  assert.equal(live.officialPack, true);
  assert.deepEqual(Object.keys(live.voiceLangs), ['jp']);
  assert.deepEqual(Object.keys(live.voiceLangs.jp), ['AUTOCHESS_GAME_START']);
  const [jp] = live.voiceLangs.jp.AUTOCHESS_GAME_START;
  assert.equal(live.voiceStem[jp], 'cn_001');
  assert.deepEqual(themeVoiceLines(live.voice, live.voiceLangs, 'AUTOCHESS_FREEZE', 'jp'), live.voice.AUTOCHESS_FREEZE);

  // the next page: the stored record has no voiceLangs of its own (as a record stored by 0.4.1 has none)
  const second = library({ openDb: open, tag: 'two' });
  await second.boot();
  const back = second.get('ac_s_closur');
  assert.deepEqual(Object.keys(back.voiceLangs.jp), ['AUTOCHESS_GAME_START']);
  assert.match(back.voiceLangs.jp.AUTOCHESS_GAME_START[0], /^blob:test\/two\//);
  assert.equal(await second.remove('ac_s_closur'), true);
  assert.equal(await first.remove('ac_s_closur'), true);
});

test('an installed group: the listed voice/<dub>/ files are fetched with the pack; theme.json voiceLangs wins', async () => {
  const group = 'themes/ac_s_closur';
  const listed = (rels) => Object.fromEntries(rels.map((rel) => [rel, { path: `/assets/local/${group}/${rel}` }]));
  const serve = (docs) => async (url) => {
    const rel = String(url).replace(`/assets/local/${group}/`, '');
    if (!Object.hasOwn(docs, rel)) return { ok: false, status: 404 };
    const body = docs[rel];
    const bytes = typeof body === 'string' ? enc(body) : body;
    return { ok: true, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.buffer.slice(0) };
  };
  const row = { id: 'ac_s_closur', group };

  // an extraction of 0.4.x: theme.json names the Chinese lines only; the group lists voice/jp/ (cn_021 has no Japanese file)
  const old = { 'theme.json': JSON.stringify(OFFICIAL_THEME), 'voice/cn_001.mp3': Uint8Array.of(1), 'voice/cn_021.mp3': Uint8Array.of(1),
    'voice/jp/cn_001.mp3': Uint8Array.of(2, 2), 'voice/jp/cn_005.mp3': Uint8Array.of(2) };
  const lib = library({ tag: 'served', fetchImpl: serve(old) });
  const got = await lib.loadOfficial(row, { groups: { [group]: listed(Object.keys(old)) } });
  assert.equal(got.ok, true, got.code);
  const live = lib.get('ac_s_closur');
  assert.equal(live.official, true);
  assert.deepEqual(live.voiceLangs.jp ? Object.keys(live.voiceLangs.jp) : null, ['AUTOCHESS_GAME_START'],
    'a dub file no Chinese line names is not a line');
  assert.match(live.voiceLangs.jp.AUTOCHESS_GAME_START[0], /\/2$/, 'the Japanese bytes');

  // a new extraction lists its dubs: they are used as written
  const fresh = { ...old, 'theme.json': JSON.stringify({ ...OFFICIAL_THEME, voiceLangs: { jp: { AUTOCHESS_FREEZE: ['voice/jp/cn_005.mp3'] } } }) };
  const lib2 = library({ tag: 'fresh', fetchImpl: serve(fresh) });
  assert.equal((await lib2.loadOfficial(row, { groups: { [group]: listed(Object.keys(fresh)) } })).ok, true);
  assert.deepEqual(Object.keys(lib2.get('ac_s_closur').voiceLangs.jp), ['AUTOCHESS_FREEZE']);

  // a group without voice/<dub>/ files has no dub
  const plain = { 'theme.json': JSON.stringify(OFFICIAL_THEME), 'voice/cn_001.mp3': Uint8Array.of(1) };
  const lib3 = library({ tag: 'plain', fetchImpl: serve(plain) });
  assert.equal((await lib3.loadOfficial(row, { groups: { [group]: listed(Object.keys(plain)) } })).ok, true);
  assert.deepEqual(lib3.get('ac_s_closur').voiceLangs, {});
});
