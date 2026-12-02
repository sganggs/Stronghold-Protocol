// public/js/uiTheme.js — local interface themes (docs/THEMES.md). This browser only: nothing is uploaded, the
// server never sees the pack, and other players do not. Blob URLs and CSS variables are written here; a pack
// file is never parsed as CSS, HTML or script.
//
// Storage is IndexedDB `sp-ui-themes` / `packs`. A private window that blocks it keeps the pack for this
// session and says so. The choice itself is `settings.uiTheme` (empty = the built-in 卫戍协议终端).

import { openZip, normalizePackPath } from './assetPack.js';
import {
  BUILTIN_ID, OFFICIAL_PACK_EXT, OFFICIAL_PACK_LIMITS, THEME_LIMITS, applyThemeTo, assessTheme, assetCssUrl, createVoiceGate,
  derivedVoiceLangs, emptyCueState, installedOfficialThemes, officialAssetUrl, officialThemeById, setImportedThemeGroup,
  sliceDeclarations, stepThemeCues, stripThemePrefix, takeVoiceCues, themePathsOf, themeRelPath, themeRootOf, themeViewSnap,
  themeVoiceLines,
} from '../../shared/uiTheme.js';
import { OWN_UI_SLOTS, ownUiCssText, resolveOwnUiSprites } from './ui/ownUi.js';

const DB_NAME = 'sp-ui-themes';
const DB_STORE = 'packs';
const DB_TIMEOUT = 4000;

const MIME = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  ogg: 'audio/ogg', mp3: 'audio/mpeg',
});
/** Skeletons, atlases and prefab documents kept as bytes (never parsed as anything but JSON / atlas text). */
const DATA_MIME = Object.freeze({ json: 'application/json', atlas: 'text/plain', skel: 'application/octet-stream' });
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);
const AUDIO_EXT = new Set(['ogg', 'mp3']);

const extOf = (path) => {
  const dot = path.lastIndexOf('.');
  return dot < 0 ? '' : path.slice(dot + 1).toLowerCase();
};

function bannerPath(banner) {
  if (typeof banner === 'string') return banner;
  return banner && typeof banner.path === 'string' ? banner.path : '';
}

function voiceStemOf(path) {
  const base = String(path || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return (dot < 0 ? base : base.slice(0, dot)).toLowerCase();
}

/** Every path of a dub map (dub → trigger → paths). @param {Record<string, Record<string, string[]>> | null | undefined} langs */
function dubPaths(langs) {
  /** @type {string[]} */
  const out = [];
  for (const lines of Object.values(langs || {})) for (const paths of Object.values(lines || {})) out.push(...paths);
  return out;
}

/**
 * The dubs a stored record speaks (dub → trigger → paths): its theme.json `voiceLangs`. An imported official pack
 * without them (the 可露希尔 packs of 0.4.0 / 0.4.1) keeps voice/<dub>/ beside voice/, so they come from its files.
 * @param {any} rec
 * @returns {Record<string, Record<string, string[]>>}
 */
function recordVoiceLangs(rec) {
  if (rec?.voiceLangs && typeof rec.voiceLangs === 'object' && Object.keys(rec.voiceLangs).length) return rec.voiceLangs;
  return rec?.officialPack ? derivedVoiceLangs(rec.voice, (path) => !!rec.files?.[path]) : {};
}

function withTimeout(p, ms, msg) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(msg), { timeout: true })), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

function defaultOpenDb() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('no IndexedDB'));
  return withTimeout(new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB'));
  }), DB_TIMEOUT, 'IndexedDB open timed out');
}

async function defaultMeasure(blob) {
  if (typeof createImageBitmap !== 'function') return { ok: false };
  try {
    const bmp = await createImageBitmap(blob);
    const width = bmp.width;
    const height = bmp.height;
    bmp.close?.();
    return { ok: width > 0 && height > 0, width, height };
  } catch {
    return { ok: false };
  }
}

function defaultCreateUrl(blob) {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') return URL.createObjectURL(blob);
  return null;
}

function defaultRevokeUrl(url) {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function' && typeof url === 'string' && url.startsWith('blob:')) {
    try { URL.revokeObjectURL(url); } catch { /* already revoked */ }
  }
}

/**
 * The stored bytes of an imported official group's JSON documents, by their `blob:` URL. The page's connect-src is
 * 'self', so a blob URL cannot be fetched: ui/prefab/view.js reads shop.json / card.json from these Blobs instead
 * (§37.232; prefabs.json is parsed and kept by shared/uiTheme.js). Filled when a group is registered, dropped with it.
 * @type {Map<string, Blob>}
 */
const importedDocBlobs = new Map();

/**
 * The stored bytes of one imported official group document, by its blob URL; null for any other URL.
 * @param {string} url
 * @returns {Blob | null}
 */
export function importedThemeDocumentBlob(url) {
  return typeof url === 'string' ? importedDocBlobs.get(url) || null : null;
}

/**
 * @param {{ openDb?: () => Promise<any>, measure?: (blob: Blob) => Promise<{ ok: boolean, width?: number, height?: number }>, createUrl?: (blob: Blob) => string | null, revokeUrl?: (url: string) => void, revokeDelayMs?: number, fetchImpl?: typeof fetch, now?: () => number }} [opts]
 */
export function createThemeLibrary(opts = {}) {
  const openDb = opts.openDb || defaultOpenDb;
  const measure = opts.measure || defaultMeasure;
  const createUrl = opts.createUrl || defaultCreateUrl;
  const revokeUrl = opts.revokeUrl || defaultRevokeUrl;
  /** ms before a replaced or deleted pack's blob URLs are revoked (0: at once) */
  const revokeDelay = Number.isFinite(opts.revokeDelayMs) ? Number(opts.revokeDelayMs) : 2000;
  /** @type {Map<string, any>} */
  const mem = new Map();
  let sessionOnly = false;
  let lastReport = null;
  let lastNotice = null;
  let booted = null;
  /** @type {any} */
  let assetManifest = null;
  let manifestLoaded = false;
  /** @type {Promise<any>|null} one manifest load in flight (a re-check does not start a second fetch) */
  let manifestLoading = null;
  /** @type {Map<string, string[]>} urls to revoke when that pack is replaced or deleted */
  const urls = new Map();

  function rememberUrl(id, url) {
    if (!url) return;
    const list = urls.get(id) || [];
    list.push(url);
    urls.set(id, list);
  }

  function revokePack(id) {
    const list = urls.get(id) || [];
    urls.delete(id);
    if (!list.length) return;
    // The page may still show the old pictures for a moment (a pack replaced, deleted, or overtaken by the server's own
    // copy): an element that asked for a revoked URL logged ERR_FILE_NOT_FOUND. Revoke once the page has moved on.
    if (revokeDelay > 0 && typeof setTimeout === 'function') {
      const timer = setTimeout(() => { for (const url of list) revokeUrl(url); }, revokeDelay);
      timer?.unref?.();
    } else {
      for (const url of list) revokeUrl(url);
    }
  }

  async function idb(mode, fn) {
    const db = await openDb();
    return withTimeout(new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      const req = fn(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error || req?.error || new Error('IndexedDB'));
    }), DB_TIMEOUT, 'IndexedDB timed out');
  }

  function runtimeOf(rec) {
    /** One blob URL per stored file, made on first use and revoked with the pack. @type {Map<string, string | null>} */
    const made = new Map();
    const urlFor = (path) => {
      if (!path) return null;
      if (made.has(path)) return made.get(path);
      const blob = rec.files?.[path];
      const url = blob ? createUrl(blob) : null;
      if (url) rememberUrl(rec.id, url);
      made.set(path, url);
      return url;
    };
    /** @type {Record<string, { url: string, slice: number[] | null, close?: number[] }>} */
    const images = {};
    for (const [slot, img] of Object.entries(rec.images || {})) {
      const url = urlFor(img.path);
      if (!url) continue;
      images[slot] = Array.isArray(img.close) ? { url, slice: img.slice || null, close: img.close } : { url, slice: img.slice || null };
    }
    /** @type {Record<string, { url: string, slice: number[] | null }>} */
    const banners = {};
    for (const [key, banner] of Object.entries(rec.banners || {})) {
      const url = urlFor(bannerPath(banner));
      if (!url) continue;
      banners[key] = { url, slice: banner && typeof banner === 'object' ? (banner.slice || null) : null };
    }
    /** @type {Record<string, string[]>} */
    const voice = {};
    /** @type {Record<string, string>} */
    const voiceStem = {};
    for (const [key, paths] of Object.entries(rec.voice || {})) {
      const lines = [];
      for (const path of paths) {
        const url = urlFor(path);
        if (!url) continue;
        voiceStem[url] = voiceStemOf(path);
        lines.push(url);
      }
      if (lines.length) voice[key] = lines;
    }
    // The other dubs (dub → trigger → URLs); a dub keeps the Chinese clip names, so the character's voice
    // animations (anims.voice, by stem) are the same.
    /** @type {Record<string, Record<string, string[]>>} */
    const voiceLangs = {};
    for (const [dub, triggers] of Object.entries(recordVoiceLangs(rec))) {
      /** @type {Record<string, string[]>} */
      const byTrigger = {};
      for (const [key, paths] of Object.entries(triggers || {})) {
        const lines = [];
        for (const path of paths) {
          const url = urlFor(path);
          if (!url) continue;
          voiceStem[url] = voiceStemOf(path);
          lines.push(url);
        }
        if (lines.length) byTrigger[key] = lines;
      }
      if (Object.keys(byTrigger).length) voiceLangs[dub] = byTrigger;
    }
    const thumbnailUrl = rec.thumbnail ? urlFor(rec.thumbnail) : null;
    const previewUrl = rec.preview ? urlFor(rec.preview) : null;
    let character = null;
    const rawChar = rec.character;
    if (rawChar?.image?.path) {
      const url = urlFor(rawChar.image.path);
      if (url) character = { imageUrl: url, slice: rawChar.image.slice || null, anims: rawChar.anims || null };
    } else if (rawChar?.spine && typeof rawChar.spine.skel === 'string' && rawChar.spine.skel.startsWith('/')) {
      // An installed official pack: the skeleton stays its same-origin URL (the battle loader finds the atlas beside it).
      character = {
        spine: {
          skel: rawChar.spine.skel,
          atlas: rawChar.spine.atlas,
          textures: rawChar.spine.textures || [],
          anims: { idle: rawChar.anims?.idle || 'Idle' },
        },
        anims: rawChar.anims || { idle: 'Idle' },
      };
    } else if (rawChar?.spine) {
      // An imported pack (§37.232): the model is built from the stored bytes (themeSpine.js), every atlas page by name.
      const skel = rec.files?.[rawChar.spine.skel];
      const atlas = rec.files?.[rawChar.spine.atlas];
      const textures = Array.isArray(rawChar.spine.textures) ? rawChar.spine.textures : [];
      /** @type {Record<string, string>} */
      const pages = {};
      for (const tex of textures) {
        const url = urlFor(tex);
        if (url) pages[String(tex).split('/').pop()] = url;
      }
      if (skel && atlas && textures.length && Object.keys(pages).length === textures.length) {
        character = {
          key: `pack:${rec.id}:${rec.savedAt}:spine`,
          spine: { blobs: { skel, skelName: rawChar.spine.skel, atlas, pages } },
          anims: rawChar.anims || { idle: 'Idle' },
        };
      }
    }
    // An imported official pack (§37.232) lists every file as the group the installed one would have
    // (data/local-assets.json shape: { path, w, h }), so the prefab HUD, card faces and banners find their sprites.
    let group = null;
    if (rec.officialPack && typeof rec.officialPack.group === 'string') {
      /** @type {Record<string, { path: string, w?: number, h?: number }>} */
      const entries = {};
      for (const rel of Object.keys(rec.files || {})) {
        const url = urlFor(rel);
        if (!url) continue;
        const meta = rec.officialPack.entries?.[rel];
        entries[rel] = Number.isFinite(meta?.w) && Number.isFinite(meta?.h) ? { path: url, w: meta.w, h: meta.h } : { path: url };
      }
      group = { name: rec.officialPack.group, entries };
    }
    return {
      id: rec.id,
      name: rec.name,
      author: rec.author,
      version: rec.version,
      description: rec.description,
      thumbnailUrl,
      previewUrl,
      colors: rec.colors || {},
      tokens: rec.tokens || {},
      offsets: rec.offsets || {},
      images,
      banners,
      voice,
      voiceLangs,
      voiceStem,
      character,
      official: rec.official === true,
      officialPack: !!group,
      group,
      rev: rec.savedAt,
    };
  }

  /** Imported official groups, published as the local manifest's groups (settings.js lays them over it). */
  /** @type {Map<string, Record<string, any>>} */
  const groupViews = new Map();
  /** @type {Set<(groups: Record<string, any>) => void>} */
  const groupListeners = new Set();
  let groupsSnapshot = Object.freeze({});

  function publishGroups() {
    /** @type {Record<string, any>} */
    const out = {};
    for (const [name, entries] of groupViews) out[name] = entries;
    groupsSnapshot = Object.freeze(out);
    for (const fn of groupListeners) {
      try { fn(groupsSnapshot); } catch { /* a listener must not stop the others */ }
    }
  }

  /**
   * Register an imported official pack's group: its prefabs.json is parsed here once (a `blob:` URL is not fetched).
   * @param {any} live
   */
  async function registerGroup(live) {
    if (!live?.group) return;
    const name = live.group.name;
    let doc = null;
    const blob = live.files?.['prefabs.json'];
    if (blob && typeof blob.text === 'function') {
      try {
        const parsed = JSON.parse(await blob.text());
        doc = parsed && parsed.spPrefabs === 1 && parsed.prefabs ? parsed : null;
      } catch { doc = null; }
    }
    if (mem.get(live.id) !== live) return; // replaced or deleted meanwhile
    const entries = { ...live.group.entries };
    if (!doc) delete entries['prefabs.json']; // no prefab HUD from a document this client cannot read
    live.prefabsDoc = doc;
    setImportedThemeGroup(name, { prefabsUrl: doc ? entries['prefabs.json']?.path || null : null, prefabsDoc: doc });
    for (const [rel, entry] of Object.entries(entries)) {
      const blob = entry?.path && /\.json$/i.test(rel) ? live.files?.[rel] : null;
      if (blob && typeof blob.text === 'function') importedDocBlobs.set(entry.path, blob);
    }
    groupViews.set(name, entries);
    publishGroups();
  }

  /** Forget the group of pack `id` (before its URLs are revoked). @param {string} id */
  function unregisterGroup(id) {
    const live = mem.get(id);
    if (!live?.group) return;
    setImportedThemeGroup(live.group.name, null);
    for (const [rel, entry] of Object.entries(live.group.entries || {})) {
      if (entry?.path && /\.json$/i.test(rel)) importedDocBlobs.delete(entry.path);
    }
    if (groupViews.delete(live.group.name)) publishGroups();
  }

  function cardOf(rec) {
    const live = mem.get(rec.id);
    const row = live?.officialPack ? officialThemeById(rec.id) : null;
    if (row) {
      // an imported official pack: the official card (its title and line are t() keys), deletable
      return {
        id: rec.id, name: row.name, author: '', version: '', description: row.description,
        thumbnailUrl: live?.thumbnailUrl || null, official: true, imported: true,
      };
    }
    return {
      id: rec.id,
      name: rec.name,
      author: rec.author,
      version: rec.version,
      description: rec.description,
      thumbnailUrl: live?.thumbnailUrl || null,
    };
  }

  async function boot() {
    if (booted) return booted;
    booted = (async () => {
      try {
        const rows = await idb('readonly', (store) => store.getAll());
        const list = Array.isArray(rows) ? rows : [];
        const groups = [];
        for (const rec of list) {
          if (!rec || typeof rec.id !== 'string' || !rec.files) continue;
          if (mem.has(rec.id)) continue;
          mem.set(rec.id, runtimeOf(rec));
          mem.get(rec.id).files = rec.files;
          mem.get(rec.id).stored = rec;
          if (mem.get(rec.id).group) groups.push(mem.get(rec.id));
        }
        for (const live of groups) await registerGroup(live);
      } catch {
        sessionOnly = true;
        lastNotice = 'session';
      }
    })();
    try { await booted; } catch { booted = null; }
    return booted;
  }

  async function persist(rec) {
    try {
      await idb('readwrite', (store) => store.put(rec, rec.id));
      return true;
    } catch {
      sessionOnly = true;
      lastNotice = 'session';
      return false;
    }
  }

  async function persistDelete(id) {
    try { await idb('readwrite', (store) => store.delete(id)); } catch { sessionOnly = true; lastNotice = 'session'; }
  }

  /**
   * @param {{ path: string, size: number, read: () => Promise<Uint8Array> }[]} entries
   * @param {number} [packBytes]
   */
  async function importEntries(entries, packBytes = 0) {
    await boot();
    lastNotice = null;
    const paths = [];
    for (const entry of entries) {
      const norm = typeof normalizePackPath === 'function' ? normalizePackPath(entry.path) : entry.path;
      const rel = themeRelPath(norm || entry.path);
      if (!rel) return fail('bad-path');
      paths.push({ ...entry, rel });
    }
    const root = themeRootOf(paths.map((e) => e.rel));
    if (!root.ok) return fail(root.code);
    /** @type {Map<string, { rel: string, size: number, read: () => Promise<Uint8Array> }>} */
    const byRel = new Map();
    for (const entry of paths) {
      const rel = stripThemePrefix(entry.rel, root.prefix);
      if (!rel) continue;
      if (!byRel.has(rel)) byRel.set(rel, { rel, size: entry.size, read: entry.read });
    }
    const manifest = byRel.get('theme.json');
    if (!manifest) return fail('bad-json');
    if (manifest.size > THEME_LIMITS.json) return fail('too-big');
    let jsonText;
    try { jsonText = new TextDecoder('utf-8', { fatal: true }).decode(await manifest.read()); }
    catch { return fail('bad-json'); }
    let parsedId;
    try { parsedId = JSON.parse(jsonText).id; } catch { parsedId = null; }
    // an official id is an official pack (the extracted group), with its own limits (§37.232)
    const officialRow = typeof parsedId === 'string' ? officialThemeById(parsedId) : null;
    if (officialRow) return importOfficialPack(officialRow, jsonText, byRel, packBytes);

    const listed = [...byRel.values()].filter((f) => f.rel !== 'theme.json');
    if (listed.length + 1 > THEME_LIMITS.files) return fail('too-many-files');
    const sum = listed.reduce((n, f) => n + (Number(f.size) || 0), utf8Size(jsonText));
    if (sum > THEME_LIMITS.pack || packBytes > THEME_LIMITS.pack) return fail('too-big');

    const replace = typeof parsedId === 'string' && mem.has(parsedId) && !mem.get(parsedId).official;
    if (!replace && importedCount() >= THEME_LIMITS.packs) return fail('too-many-packs');
    const draft = assessTheme({
      jsonText,
      files: listed.map((f) => ({ path: f.rel, size: f.size })),
      packBytes,
      storedCount: importedCount(),
      replace,
    });
    if (!draft.ok) return fail(draft.code);

    /** @type {Map<string, Blob>} */
    const blobs = new Map();
    /** @type {{ path: string, size: number, width?: number, height?: number, measured?: boolean }[]} */
    const measured = [];
    const want = new Set();
    for (const img of Object.values(draft.images)) want.add(img.path);
    for (const banner of Object.values(draft.banners)) {
      const path = bannerPath(banner);
      if (path) want.add(path);
    }
    if (draft.character?.image?.path) want.add(draft.character.image.path);
    if (draft.character?.spine) {
      want.add(draft.character.spine.skel);
      want.add(draft.character.spine.atlas);
      for (const tex of draft.character.spine.textures) want.add(tex);
    }
    if (draft.thumbnail) want.add(draft.thumbnail);
    if (draft.preview) want.add(draft.preview);
    for (const lines of Object.values(draft.voice)) for (const path of lines) want.add(path);
    for (const path of dubPaths(draft.voiceLangs)) want.add(path);
    const sidecars = new Set(draft.character?.spine ? [draft.character.spine.skel, draft.character.spine.atlas] : []);
    // Every listed file keeps a size entry. Only a file the first pass accepted is decoded (or, for the character's
    // skeleton and atlas, kept as bytes: themeSpine.js builds the model from them, §37.232).
    for (const file of listed) {
      const image = IMAGE_EXT.has(extOf(file.rel));
      const audio = AUDIO_EXT.has(extOf(file.rel));
      const sidecar = sidecars.has(file.rel);
      const needed = want.has(file.rel);
      const cap = image || sidecar ? THEME_LIMITS.image : THEME_LIMITS.audio;
      if ((image || audio || sidecar) && needed && file.size > 0 && file.size <= cap) {
        try {
          const bytes = await file.read();
          const type = MIME[extOf(file.rel)] || DATA_MIME[extOf(file.rel)] || 'application/octet-stream';
          const blob = new Blob([bytes], { type });
          blobs.set(file.rel, blob);
          if (image) {
            const dim = await measure(blob);
            measured.push({ path: file.rel, size: file.size, width: dim.width, height: dim.height, measured: dim.ok === true });
            continue;
          }
        } catch {
          measured.push({ path: file.rel, size: file.size, measured: false });
          continue;
        }
      }
      measured.push({ path: file.rel, size: file.size });
    }
    const report = assessTheme({
      jsonText,
      files: measured,
      packBytes,
      storedCount: importedCount(),
      replace,
    });
    if (!report.ok) return fail(report.code);
    /** @type {Record<string, Blob>} */
    const files = {};
    const keep = new Set();
    for (const img of Object.values(report.images)) keep.add(img.path);
    for (const banner of Object.values(report.banners)) {
      const path = bannerPath(banner);
      if (path) keep.add(path);
    }
    if (report.character?.image?.path) keep.add(report.character.image.path);
    if (report.character?.spine) {
      keep.add(report.character.spine.skel);
      keep.add(report.character.spine.atlas);
      for (const tex of report.character.spine.textures) keep.add(tex);
    }
    for (const lines of Object.values(report.voice)) for (const path of lines) keep.add(path);
    for (const path of dubPaths(report.voiceLangs)) keep.add(path);
    if (report.thumbnail) keep.add(report.thumbnail);
    if (report.preview) keep.add(report.preview);
    for (const path of keep) if (blobs.has(path)) files[path] = blobs.get(path);
    const rec = {
      id: report.id,
      name: report.name,
      author: report.author,
      version: report.version,
      description: report.description,
      colors: report.colors,
      tokens: report.tokens,
      offsets: report.offsets,
      images: report.images,
      banners: report.banners,
      voice: report.voice,
      voiceLangs: report.voiceLangs,
      character: report.character,
      thumbnail: report.thumbnail,
      preview: report.preview,
      files,
      savedAt: Date.now(),
    };
    const saved = await persist(rec);
    unregisterGroup(rec.id);
    revokePack(rec.id);
    const live = runtimeOf(rec);
    live.files = files;
    live.stored = rec;
    mem.set(rec.id, live);
    lastReport = publicReport(report);
    if (!saved) lastNotice = 'session';
    return { ok: true, id: rec.id, report: lastReport, notice: lastNotice, saved };
  }

  /**
   * An official pack as a zip or folder (§37.232: 可露希尔 is not in the packages): the group the extractor writes —
   * theme.json, prefabs.json, sprites/, spine/, voice/, the card pictures. theme.json is checked as an installed pack's
   * is (only the files it names); every other file of an allowed type is kept too, because the prefabs name their
   * sprites. Refused when this server already serves that group. It does not count toward THEME_LIMITS.packs.
   * @param {{ id: string, group: string }} row
   * @param {string} jsonText
   * @param {Map<string, { rel: string, size: number, read: () => Promise<Uint8Array> }>} byRel
   * @param {number} packBytes
   */
  async function importOfficialPack(row, jsonText, byRel, packBytes) {
    const served = await loadAssetManifest();
    if (installedOfficialThemes(served).some((r) => r.id === row.id)) return fail('official-installed');
    const allowed = new Set(OFFICIAL_PACK_EXT);
    const files = [];
    const ignored = [];
    for (const f of byRel.values()) {
      if (f.rel === 'theme.json') continue;
      if (allowed.has(extOf(f.rel))) files.push(f);
      else ignored.push(f.rel);
    }
    ignored.sort();
    if (files.length + 1 > OFFICIAL_PACK_LIMITS.files) return fail('too-many-files');
    const sum = files.reduce((n, f) => n + (Number(f.size) || 0), utf8Size(jsonText));
    if (sum > OFFICIAL_PACK_LIMITS.pack || packBytes > OFFICIAL_PACK_LIMITS.pack) return fail('too-big');
    let doc;
    try { doc = JSON.parse(jsonText); } catch { return fail('bad-json'); }
    const named = new Set(themePathsOf(doc));
    /** @type {Record<string, Blob>} */
    const blobs = {};
    /** @type {Record<string, { w?: number, h?: number }>} */
    const entries = {};
    /** @type {{ path: string, size: number, width?: number, height?: number, measured?: boolean }[]} */
    const measured = [];
    const refused = [];
    for (const f of files) {
      const ext = extOf(f.rel);
      const image = IMAGE_EXT.has(ext);
      const audio = AUDIO_EXT.has(ext);
      const cap = image ? THEME_LIMITS.image : audio ? THEME_LIMITS.audio : OFFICIAL_PACK_LIMITS.data;
      if (!(f.size > 0) || f.size > cap) {
        refused.push({ path: f.rel, code: image ? 'image-too-big' : audio ? 'audio-too-big' : 'file-too-big' });
        continue;
      }
      let bytes;
      try { bytes = await f.read(); } catch { refused.push({ path: f.rel, code: 'missing' }); continue; }
      const blob = new Blob([bytes], { type: MIME[ext] || DATA_MIME[ext] || 'application/octet-stream' });
      blobs[f.rel] = blob;
      entries[f.rel] = {};
      if (image) {
        let dim;
        try { dim = await measure(blob); } catch { dim = { ok: false }; }
        if (dim.ok) entries[f.rel] = { w: dim.width, h: dim.height };
        if (named.has(f.rel)) measured.push({ path: f.rel, size: f.size, width: dim.width, height: dim.height, measured: dim.ok === true });
      } else if (named.has(f.rel)) {
        measured.push({ path: f.rel, size: f.size });
      }
    }
    if (blobs['prefabs.json']) {
      let ok;
      try {
        const prefabs = JSON.parse(await blobs['prefabs.json'].text());
        ok = !!(prefabs && prefabs.spPrefabs === 1 && prefabs.prefabs);
      } catch { ok = false; }
      if (!ok) {
        delete blobs['prefabs.json'];
        delete entries['prefabs.json'];
        refused.push({ path: 'prefabs.json', code: 'bad-type' });
      }
    }
    const report = assessTheme({ jsonText, files: measured, storedCount: 0, replace: true });
    if (!report.ok) return fail(report.code);
    if (report.id !== row.id) return fail('bad-id');
    const rec = {
      id: report.id,
      name: report.name,
      author: report.author,
      version: report.version,
      description: report.description,
      colors: report.colors,
      tokens: report.tokens,
      offsets: report.offsets,
      images: report.images,
      banners: report.banners,
      voice: report.voice,
      // empty for a pack extracted before theme.json listed its dubs: runtimeOf finds them in voice/<dub>/ (recordVoiceLangs)
      voiceLangs: report.voiceLangs,
      character: report.character,
      thumbnail: report.thumbnail,
      preview: report.preview,
      files: blobs,
      officialPack: { group: row.group, entries },
      savedAt: Date.now(),
    };
    const saved = await persist(rec);
    unregisterGroup(rec.id);
    revokePack(rec.id);
    const live = runtimeOf(rec);
    live.files = blobs;
    live.stored = rec;
    mem.set(rec.id, live);
    await registerGroup(live);
    lastReport = { ...publicReport(report), refused: [...report.refused, ...refused], ignored };
    if (!saved) lastNotice = 'session';
    return { ok: true, id: rec.id, report: lastReport, notice: lastNotice, saved };
  }

  async function importZip(file) {
    let bytes;
    try { bytes = await file.arrayBuffer(); } catch { return fail('bad-json'); }
    if (bytes.byteLength > THEME_LIMITS.pack) return fail('too-big');
    const zip = await openZip(bytes);
    if (!zip?.ok) return fail('bad-zip');
    /** @type {{ path: string, size: number, read: () => Promise<Uint8Array> }[]} */
    const entries = [];
    for (const entry of zip.entries) {
      if (entry.encrypted || (entry.method !== 0 && entry.method !== 8)) continue;
      const norm = normalizePackPath(entry.name);
      if (!norm) continue;
      const rel = themeRelPath(norm);
      if (!rel) return fail('bad-path');
      entries.push({
        path: rel,
        size: entry.uncompSize,
        read: async () => {
          const got = await zip.read(entry);
          if (!got?.ok) throw new Error(got?.code || 'bad-entry');
          return got.bytes;
        },
      });
    }
    return importEntries(entries, bytes.byteLength);
  }

  async function importFileList(fileList) {
    const files = [...fileList];
    let packBytes = 0;
    /** @type {{ path: string, size: number, read: () => Promise<Uint8Array> }[]} */
    const entries = [];
    for (const file of files) {
      const raw = file.webkitRelativePath || file.name;
      const rel = themeRelPath(raw);
      if (!rel) return fail('bad-path');
      packBytes += file.size || 0;
      entries.push({
        path: rel,
        size: file.size || 0,
        read: async () => new Uint8Array(await file.arrayBuffer()),
      });
    }
    return importEntries(entries, packBytes);
  }

  function importedCount() {
    let n = 0;
    // an imported official pack (§37.232) has its own place, as an installed one does
    for (const live of mem.values()) if (!live.official && !live.officialPack) n += 1;
    return n;
  }

  /**
   * The local art manifest (data/local-assets.json). Cached after the first load; `refresh` (the theme-settings
   * re-check) asks the server again, and a failed refresh keeps the manifest already in effect instead of
   * forgetting every served group.
   * @param {boolean} [refresh]
   */
  async function loadAssetManifest(refresh = false) {
    if (manifestLoaded && !refresh) return assetManifest;
    if (manifestLoading) return manifestLoading;
    manifestLoading = (async () => {
      const fetchFn = opts.fetchImpl || globalThis.fetch;
      if (typeof fetchFn !== 'function') return refresh ? assetManifest : null;
      try {
        const res = await fetchFn('/data/local-assets.json', { cache: 'no-cache' });
        if (!res?.ok) return refresh ? assetManifest : null;
        const doc = await res.json();
        if (doc && typeof doc === 'object') return doc;
        return refresh ? assetManifest : null;
      } catch {
        return refresh ? assetManifest : null;
      }
    })().then((next) => {
      // A failed first load is "no manifest" (lite server); a failed refresh keeps what is already in effect.
      if (next !== null || !refresh) assetManifest = next;
      manifestLoaded = true;
      return assetManifest;
    }).finally(() => { manifestLoading = null; });
    return manifestLoading;
  }

  /**
   * Fetch one installed official pack and keep it in memory. It is not written to IndexedDB and
   * it does not count toward the imported-pack limit. Spine files stay on their served URLs.
   * @param {{ id: string, group: string }} row
   * @param {{ groups?: Record<string, Record<string, { path?: string }>> }} manifest
   */
  async function loadOfficial(row, manifest) {
    const group = manifest?.groups?.[row.group];
    const themeUrl = officialAssetUrl(row.group, group?.['theme.json']);
    if (!themeUrl) return { ok: false, code: 'missing' };
    const fetchFn = opts.fetchImpl || globalThis.fetch;
    if (typeof fetchFn !== 'function') return { ok: false, code: 'missing' };
    let jsonText;
    try {
      const res = await fetchFn(themeUrl, { cache: 'no-cache' });
      if (!res?.ok) return { ok: false, code: 'broken' };
      jsonText = await res.text();
    } catch {
      return { ok: false, code: 'broken' };
    }
    let doc;
    try { doc = JSON.parse(jsonText); } catch { return { ok: false, code: 'broken' }; }
    /** @type {{ rel: string, size: number, bytes: Uint8Array, url: string }[]} */
    const fetched = [];
    for (const rel of themePathsOf(doc)) {
      const url = officialAssetUrl(row.group, group[rel]);
      if (!url) continue;
      try {
        const res = await fetchFn(url, { cache: 'no-cache' });
        if (!res?.ok) continue;
        const bytes = new Uint8Array(await res.arrayBuffer());
        fetched.push({ rel, size: bytes.byteLength, bytes, url });
      } catch { /* assess reports the hole */ }
    }
    /** @type {Record<string, Blob>} */
    const blobs = {};
    /** @type {{ path: string, size: number, width?: number, height?: number, measured?: boolean }[]} */
    const measured = [];
    for (const file of fetched) {
      const ext = extOf(file.rel);
      if (ext === 'skel' || ext === 'atlas') {
        measured.push({ path: file.rel, size: file.size });
        continue;
      }
      const image = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
      const audio = ['ogg', 'mp3'].includes(ext);
      if (image || audio) {
        const blob = new Blob([file.bytes], { type: MIME[ext] || 'application/octet-stream' });
        blobs[file.rel] = blob;
        if (image) {
          try {
            const dim = await measure(blob);
            measured.push({ path: file.rel, size: file.size, width: dim.width, height: dim.height, measured: dim.ok === true });
          } catch {
            measured.push({ path: file.rel, size: file.size, measured: false });
          }
          continue;
        }
      }
      measured.push({ path: file.rel, size: file.size });
    }
    const report = assessTheme({ jsonText, files: measured, storedCount: 0, replace: true });
    if (!report.ok || report.id !== row.id) return { ok: false, code: report.ok ? 'broken' : (report.code || 'broken') };
    const urlOf = (rel) => officialAssetUrl(row.group, group[rel]);
    // The dubs: theme.json `voiceLangs` (fetched above with the files it names), else — a group extracted before the
    // extractor listed them — the voice/<dub>/ files the group lists beside voice/ (derivedVoiceLangs; listed files
    // only, a URL is never guessed). Audio files of the usual size only.
    let voiceLangs = report.voiceLangs;
    if (!Object.keys(voiceLangs).length) {
      const derived = derivedVoiceLangs(report.voice, (rel) => !!urlOf(rel));
      /** @type {Record<string, Record<string, string[]>>} */
      const got = {};
      for (const [dub, triggers] of Object.entries(derived)) {
        for (const [key, paths] of Object.entries(triggers)) {
          for (const rel of paths) {
            if (!blobs[rel]) {
              try {
                const res = await fetchFn(urlOf(rel), { cache: 'no-cache' });
                if (!res?.ok) continue;
                const bytes = new Uint8Array(await res.arrayBuffer());
                if (!(bytes.byteLength > 0) || bytes.byteLength > THEME_LIMITS.audio) continue;
                blobs[rel] = new Blob([bytes], { type: MIME[extOf(rel)] || 'application/octet-stream' });
              } catch { continue; }
            }
            ((got[dub] ||= {})[key] ||= []).push(rel);
          }
        }
      }
      voiceLangs = got;
    }
    let character = report.character || null;
    if (character?.spine) {
      const skel = urlOf(character.spine.skel);
      const atlas = urlOf(character.spine.atlas);
      const textures = character.spine.textures.map(urlOf);
      if (!skel || !atlas || textures.some((url) => !url)) character = null;
      else character = { spine: { skel, atlas, textures }, anims: character.anims };
    }
    /** @type {Record<string, Blob>} */
    const files = {};
    const keep = new Set();
    for (const img of Object.values(report.images)) keep.add(img.path);
    for (const banner of Object.values(report.banners)) {
      const path = bannerPath(banner);
      if (path) keep.add(path);
    }
    for (const lines of Object.values(report.voice)) for (const path of lines) keep.add(path);
    for (const path of dubPaths(voiceLangs)) keep.add(path);
    if (report.thumbnail) keep.add(report.thumbnail);
    if (report.preview) keep.add(report.preview);
    if (character?.image?.path) keep.add(character.image.path);
    for (const path of keep) if (blobs[path]) files[path] = blobs[path];
    const rec = {
      id: report.id,
      name: report.name,
      author: report.author,
      version: report.version,
      description: report.description,
      colors: report.colors,
      tokens: report.tokens,
      offsets: report.offsets,
      images: report.images,
      banners: report.banners,
      voice: report.voice,
      voiceLangs,
      character,
      thumbnail: report.thumbnail,
      preview: report.preview,
      files,
      official: true,
      savedAt: Date.now(),
    };
    unregisterGroup(rec.id); // this server serves the group: it wins over an imported copy (§37.232)
    revokePack(rec.id);
    const live = runtimeOf(rec);
    live.official = true;
    mem.set(rec.id, live);
    return { ok: true, id: rec.id };
  }

  function officialCards() {
    return installedOfficialThemes(assetManifest).map((row) => ({
      id: row.id,
      name: row.name,
      author: '',
      version: '',
      description: row.description,
      thumbnailUrl: row.thumbnailUrl || null,
      official: true,
    }));
  }

  async function remove(id) {
    await boot();
    if (!mem.has(id) || id === BUILTIN_ID || mem.get(id).official) return false;
    unregisterGroup(id);
    mem.delete(id);
    revokePack(id);
    await persistDelete(id);
    return true;
  }

  function fail(code) {
    lastReport = { ok: false, code, used: emptyUsed(), unused: emptyUnused(), refused: [], ignored: [] };
    return { ok: false, code, report: lastReport, notice: lastNotice };
  }

  return {
    boot,
    importEntries,
    importZip,
    importFileList,
    remove,
    loadAssetManifest,
    loadOfficial,
    officialCards,
    list: () => [...mem.values()].map(cardOf),
    /** The imported official groups (group → entries), the same object until one changes. */
    importedGroups: () => groupsSnapshot,
    /** Called with importedGroups() whenever one is registered or forgotten. Returns the unsubscribe. */
    onGroups(fn) {
      groupListeners.add(fn);
      return () => groupListeners.delete(fn);
    },
    /** The server's local-asset groups (group → entries). Empty until the manifest has loaded. */
    servedGroups: () => (assetManifest && assetManifest.groups && typeof assetManifest.groups === 'object' ? assetManifest.groups : {}),
    get: (id) => mem.get(id) || null,
    get sessionOnly() { return sessionOnly; },
    get lastReport() { return lastReport; },
    get lastNotice() { return lastNotice; },
    setNotice(code) { lastNotice = code; },
  };
}

function emptyUsed() {
  return { colors: [], tokens: [], images: [], banners: [], voice: [] };
}
function emptyUnused() {
  return { colors: [], images: [], banners: [], voice: [], keys: [] };
}
function utf8Size(text) {
  return new TextEncoder().encode(text).length;
}
function publicReport(report) {
  return {
    ok: true,
    id: report.id,
    name: report.name,
    used: report.used,
    unused: report.unused,
    refused: report.refused,
    ignored: report.ignored,
  };
}

const library = createThemeLibrary();

let settingsGet = () => ({ uiTheme: '', voice: 0.8, muted: false });
let settingsSet = () => {};

/** settings.js owns the store. This module must not import it (the dialog imports us). */
export function bindThemeSettings(api) {
  settingsGet = api.get;
  settingsSet = api.set;
}

let appliedKey = '';
let voicePackId = '';
let cueState = emptyCueState();
let gate = createVoiceGate({ random: () => Math.random(), now: () => Date.now() / 1000 });
/** @type {HTMLAudioElement | null} */
let voiceEl = null;
let voiceGen = 0;
/** @type {((stem: string | null) => void) | null} */
let voiceListener = null;

/** themeCharacter.js registers this. uiTheme does not import that module. */
export function bindThemeCharacterVoice(fn) {
  voiceListener = typeof fn === 'function' ? fn : null;
}

function noteVoiceStem(stem) {
  if (voiceListener) {
    try { voiceListener(stem); } catch { /* the portrait must not stop the line */ }
  }
}

function rootEl() {
  return globalThis.document?.documentElement || null;
}

export function themePack(id) {
  if (!id || id === BUILTIN_ID) return null;
  return library.get(id);
}

/**
 * Image slots drawn at their picture's own aspect (ui-theme.css `aspect-ratio: var(--sp-ar-<slot>)`): the top bar's two
 * 🔍 buttons keep the hand-made box's height, and a theme's picture — 可露希尔 100×68 / 88×56, 乌萨斯齐心团 and
 * ac_n_initial 73×41 (their layout.json sizes) — used to be stretched into the built-in 35:29 box (the owner,
 * 2026-11-14 「最顶上状态栏有图标有变形」, §37.201).
 */
export const ASPECT_SLOTS = Object.freeze(['img_check_player', 'img_check_enemy']);

/** Measure the pack's ASPECT_SLOTS pictures and set `--sp-ar-<slot>: w / h` on the root (cleared first; async). */
function applySlotAspects(root, pack, key) {
  for (const slot of ASPECT_SLOTS) root.style.removeProperty(`--sp-ar-${slot}`);
  if (!pack?.images || typeof Image !== 'function') return;
  for (const slot of ASPECT_SLOTS) {
    const url = pack.images[slot]?.url;
    if (!url) continue;
    const img = new Image();
    img.onload = () => {
      if (appliedKey !== key || !(img.naturalWidth > 0 && img.naturalHeight > 0)) return;
      root.style.setProperty(`--sp-ar-${slot}`, `${img.naturalWidth} / ${img.naturalHeight}`);
    };
    img.src = url;
  }
}

/** Drop `own_*` pictures so a switched-off 自制界面跟随主题 does not paint them. Explicit `tokens` stay. */
export function packWithoutOwnSlots(pack) {
  if (!pack?.images) return pack;
  let images = null;
  for (const slot of OWN_UI_SLOTS) {
    if (!pack.images[slot]) continue;
    if (!images) images = { ...pack.images };
    delete images[slot];
  }
  return images ? { ...pack, images } : pack;
}

/**
 * Write or clear `#sp-own-ui`. `active` is a real pack (not the built-in look). `enabled` is the setting.
 * @param {Document | { getElementById: Function, createElement: Function, head?: { appendChild: Function }, documentElement?: { appendChild: Function } }} doc
 * @param {{ colors?: Record<string, string> | null, tokens?: Record<string, string> | null, enabled?: boolean, active?: boolean }} [opts]
 */
export function writeOwnUiStyle(doc, { colors = null, tokens = null, enabled = false, active = false } = {}) {
  if (!doc?.getElementById || !doc.createElement) return '';
  let el = doc.getElementById('sp-own-ui');
  if (!el) {
    el = doc.createElement('style');
    el.id = 'sp-own-ui';
    const parent = doc.head || doc.documentElement;
    if (!parent?.appendChild) return '';
    parent.appendChild(el);
  }
  const text = active && enabled ? ownUiCssText(colors, tokens) : '';
  el.textContent = text;
  return text;
}

/** Properties and dataset tokens this module painted for official own-interface defaults. */
function blankOwn() {
  return { props: [], slots: [], slices: [], dialogX: false };
}

const ownExtras = new WeakMap();

/** The own_* slot a custom property belongs to, or ''. `--sp-own-side-icon` is not one of these. */
function slotOfOwnProp(name) {
  if (name.startsWith('--sp-img-')) return name.slice('--sp-img-'.length);
  if (name.startsWith('--sp-slice-top-')) return name.slice('--sp-slice-top-'.length);
  if (name.startsWith('--sp-slice-rem-')) return name.slice('--sp-slice-rem-'.length);
  if (name.startsWith('--sp-slice-px-')) return name.slice('--sp-slice-px-'.length);
  if (name.startsWith('--sp-slice-')) return name.slice('--sp-slice-'.length);
  return '';
}

/**
 * Drop the previous official defaults. A slot in `keepSlots` was just written by applyThemeTo from the pack's own
 * image, so its properties and dataset token stay. `--sp-own-side-icon` is ours alone and always goes.
 * @param {{ style: { removeProperty: Function }, dataset: Record<string, string> }} root
 * @param {ReadonlySet<string>} keepSlots
 */
function clearOwnExtras(root, keepSlots) {
  const prev = ownExtras.get(root) || blankOwn();
  const keep = keepSlots || new Set();
  for (const name of prev.props) {
    if (name === '--sp-own-side-icon' || name.startsWith('--sp-own-ava-') || name.startsWith('--sp-own-x-')) {
      root.style.removeProperty(name);
      continue;
    }
    const slot = slotOfOwnProp(name);
    if (slot && keep.has(slot)) continue;
    root.style.removeProperty(name);
  }
  const dropSlot = new Set(prev.slots.filter((slot) => !keep.has(slot)));
  const dropSlice = new Set(prev.slices.filter((slot) => !keep.has(slot)));
  if (dropSlot.size) {
    const slots = (root.dataset.spSlot || '').split(/\s+/).filter((s) => s && !dropSlot.has(s));
    if (slots.length) root.dataset.spSlot = slots.join(' ');
    else delete root.dataset.spSlot;
  }
  if (dropSlice.size) {
    const slices = (root.dataset.spSlice || '').split(/\s+/).filter((s) => s && !dropSlice.has(s));
    if (slices.length) root.dataset.spSlice = slices.join(' ');
    else delete root.dataset.spSlice;
  }
  delete root.dataset.spOwnAround;
  // only the flag this function set: a pack's own dialog ✕ (applyThemeTo) stays
  if (prev.dialogX) delete root.dataset.spOwnDialogX;
  ownExtras.set(root, blankOwn());
}

function rememberOwn(root, name) {
  ownExtras.get(root).props.push(name);
}

/**
 * Official default pictures for own_* slots the pack did not name. Clears the previous defaults first.
 * A missing file paints nothing for that slot. `enabled` false only clears.
 * @param {{ style: { setProperty: Function, removeProperty: Function }, dataset: Record<string, string> }} root
 * @param {{ id?: string, images?: Record<string, { url?: string }> } | null} pack
 * @param {Record<string, Record<string, { path?: string, w?: number, h?: number }>> | null | undefined} groups
 * @param {{ enabled?: boolean }} [opts]
 */
export function applyOfficialOwnSprites(root, pack, groups, { enabled = true } = {}) {
  if (!root?.style?.setProperty || !root.dataset) return;
  const official = !!(enabled && pack && officialThemeById(pack.id));
  const named = new Set();
  if (official) {
    for (const slot of OWN_UI_SLOTS) {
      if (pack.images?.[slot]?.url) named.add(slot);
    }
  }
  clearOwnExtras(root, named);
  if (!official) return;
  const resolved = resolveOwnUiSprites(groups, pack.id, named);
  const slots = new Set((root.dataset.spSlot || '').split(/\s+/).filter(Boolean));
  const slices = new Set((root.dataset.spSlice || '').split(/\s+/).filter(Boolean));
  const rec = ownExtras.get(root);
  for (const slot of OWN_UI_SLOTS) {
    const info = resolved[slot];
    if (!info) continue;
    const css = assetCssUrl(info.url);
    if (!css) continue;
    const prop = `--sp-img-${slot}`;
    root.style.setProperty(prop, css);
    rememberOwn(root, prop);
    slots.add(slot);
    rec.slots.push(slot);
    if (info.slice) {
      for (const [name, value] of Object.entries(sliceDeclarations(slot, info.slice))) {
        root.style.setProperty(name, value);
        rememberOwn(root, name);
      }
      slices.add(slot);
      rec.slices.push(slot);
    }
    if (info.icon) {
      root.style.setProperty('--sp-own-side-icon', info.icon);
      rememberOwn(root, '--sp-own-side-icon');
    }
    if (info.around && info.slice) {
      // the frame placed as the official one is around its portrait, scaled to ours (ui-theme.css: --pa units)
      const [t, r, b, l] = info.slice;
      const [ot, or, ob, ol] = info.around.out;
      const vals = { unit: info.around.unit, ot, or, ob, ol, wt: t, wr: r, wb: b, wl: l };
      for (const [k, v] of Object.entries(vals)) {
        root.style.setProperty(`--sp-own-ava-${k}`, String(v));
        rememberOwn(root, `--sp-own-ava-${k}`);
      }
      root.dataset.spOwnAround = slot;
    }
    if (info.close && info.slice && slot === 'own_dialog') {
      // the frame draws a ✕: the dialog's close button sits on it (ui-theme.css .modal__x), in sprite units from the corner
      root.style.setProperty('--sp-own-x-r', String(info.close.right));
      root.style.setProperty('--sp-own-x-t', String(info.close.top));
      rememberOwn(root, '--sp-own-x-r');
      rememberOwn(root, '--sp-own-x-t');
      root.dataset.spOwnDialogX = '1';
      rec.dialogX = true;
    }
  }
  if (slots.size) root.dataset.spSlot = [...slots].join(' ');
  else delete root.dataset.spSlot;
  if (slices.size) root.dataset.spSlice = [...slices].join(' ');
  else delete root.dataset.spSlice;
}

function themeAssetGroups() {
  const manifest = composeLocalManifest({ groups: library.servedGroups() }, library.importedGroups());
  return manifest && manifest.groups ? manifest.groups : {};
}

/** Paint `id`, or the built-in look when the id is empty or the pack is gone. */
export function applyUiTheme(id) {
  const pack = themePack(id);
  const ownOn = settingsGet().themeOwnUi !== false;
  const key = pack ? `${pack.id}:${pack.rev}:${ownOn ? 'own' : 'off'}` : '';
  if (key === appliedKey && (pack ? voicePackId === pack.id : voicePackId === '')) return pack;
  appliedKey = key;
  const root = rootEl();
  if (root) {
    applyThemeTo(root, ownOn ? pack : packWithoutOwnSlots(pack));
    applySlotAspects(root, pack, key);
    applyOfficialOwnSprites(root, pack, themeAssetGroups(), { enabled: ownOn });
  }
  const doc = globalThis.document;
  if (doc) writeOwnUiStyle(doc, { colors: pack?.colors, tokens: pack?.tokens, enabled: ownOn, active: !!pack });
  if (!pack) {
    stopVoice();
    voicePackId = '';
  } else if (voicePackId !== pack.id) {
    stopVoice();
    voicePackId = pack.id;
    gate = createVoiceGate({ random: () => Math.random(), now: () => Date.now() / 1000 });
  }
  return pack;
}

/** The theme screen's line (playThemeVoiceLine): its end callback, run once when it ends or anything replaces it. */
let lineEnd = null;
function endLine() {
  const fn = lineEnd;
  lineEnd = null;
  if (fn) {
    try { fn(); } catch { /* the screen's state must not stop the audio */ }
  }
}

function stopVoice() {
  endLine();
  voiceGen += 1;
  gate.finish();
  noteVoiceStem(null);
  if (voiceEl) {
    try { voiceEl.pause(); } catch { /* ignore */ }
    voiceEl.removeAttribute('src');
  }
}

function voiceVolume() {
  const s = settingsGet() || {};
  if (s.muted || !(Number(s.voice) > 0)) return 0;
  return Number(s.voice) ** 2;
}

/** The settings dialog calls this beside the audio volumes. A line already playing follows the slider. */
export function syncThemeVoiceVolume() {
  if (voiceEl) voiceEl.volume = voiceVolume();
}

function playUrl(url) {
  if (typeof Audio !== 'function') { gate.finish(); return; }
  endLine();
  const gen = ++voiceGen;
  if (!voiceEl) {
    voiceEl = new Audio();
    voiceEl.preload = 'auto';
  }
  voiceEl.onended = () => { if (gen === voiceGen) { gate.finish(); noteVoiceStem(null); } };
  voiceEl.onerror = () => { if (gen === voiceGen) { gate.finish(); noteVoiceStem(null); } };
  voiceEl.volume = voiceVolume();
  voiceEl.src = url;
  const pack = themePack(settingsGet().uiTheme);
  noteVoiceStem(pack?.voiceStem?.[url] || null);
  const started = voiceEl.play();
  if (started && typeof started.catch === 'function') {
    started.catch(() => { if (gen === voiceGen) { gate.finish(); noteVoiceStem(null); } });
  }
}

/**
 * One line of a theme's voice for the theme screen's 卫戍语音 (§37.404), not a match cue: whatever line plays stops,
 * `url` plays at the voice volume (voice², silent when muted or at 0). `onEnd` runs once, when the line ends, fails, is
 * stopped or another line (a match cue too) replaces it. Returns the stop function.
 * @param {string} url @param {(() => void) | null} [onEnd]
 */
export function playThemeVoiceLine(url, onEnd = null) {
  stopVoice();
  if (typeof Audio !== 'function' || typeof url !== 'string' || !url) {
    onEnd?.();
    return () => {};
  }
  const gen = ++voiceGen;
  if (!voiceEl) {
    voiceEl = new Audio();
    voiceEl.preload = 'auto';
  }
  lineEnd = onEnd;
  const over = () => { if (gen === voiceGen) endLine(); };
  voiceEl.onended = over;
  voiceEl.onerror = over;
  voiceEl.volume = voiceVolume();
  voiceEl.src = url;
  const started = voiceEl.play();
  if (started && typeof started.catch === 'function') started.catch(over);
  return () => { if (gen === voiceGen) stopVoice(); };
}

/** A trigger's lines in the player's 语音语言 (settings.voiceLang), Chinese where the pack has no such dub (themeVoiceLines). */
function linesOf(id) {
  const s = settingsGet() || {};
  const pack = themePack(s.uiTheme);
  return pack ? themeVoiceLines(pack.voice, pack.voiceLangs, id, s.voiceLang) : [];
}

function playCues(cues) {
  if (!settingsGet().uiTheme) return;
  const played = takeVoiceCues(gate, cues, linesOf);
  if (played.length) playUrl(played[played.length - 1]);
}

/**
 * Match view → voice cues. Safe to call on every snapshot; an unchanged view adds nothing.
 * The cue memory advances even when no theme is selected, so a switch mid-match does not replay the start.
 * @param {Record<string, any>} view
 */
export function noteThemeView(view) {
  const snap = themeViewSnap(view);
  const step = stepThemeCues(cueState, snap);
  cueState = step.state;
  if (step.cues.length) {
    playCues(step.cues);
    for (const fn of cueListeners) {
      try { fn(step.cues); } catch { /* a listener's failure never stops the cues */ }
    }
  }
}

/** The match cues of noteThemeView, whether or not the pack has a voice for them (the board trap's cheer, §37.456). */
const cueListeners = new Set();
/** @param {(cues: string[]) => void} fn @returns {() => void} unsubscribe */
export function onThemeCues(fn) {
  cueListeners.add(fn);
  return () => cueListeners.delete(fn);
}

/**
 * A purchase that the server accepted. `ownedCopies` is the count before the buy.
 * @param {{ tier?: number, ownedCopies?: number, trigger: string }} buy
 */
export function noteThemeBuy(buy) {
  if (!buy?.trigger) return;
  playCues([buy.trigger]);
}

async function bootThemesOnce() {
  try { await library.boot(); } catch { /* session only */ }
  let manifest;
  try { manifest = await library.loadAssetManifest(); } catch { manifest = null; }
  const id = settingsGet().uiTheme;
  if (id && officialThemeById(id)) {
    const installed = installedOfficialThemes(manifest).some((row) => row.id === id);
    // A lite zip has no group. Fall back quietly: the pack was never stored here — unless this browser imported it
    // (§37.232: an official pack as a zip needs no group on the server).
    if (!installed) {
      if (library.get(id)?.officialPack) {
        applyUiTheme(id);
        return;
      }
      settingsSet({ uiTheme: '' });
      applyUiTheme('');
      return;
    }
    if (!library.get(id)?.official) {
      const loaded = await library.loadOfficial(officialThemeById(id), manifest);
      if (!loaded.ok) {
        settingsSet({ uiTheme: '' });
        library.setNotice('broken');
        applyUiTheme('');
        return;
      }
    }
    applyUiTheme(id);
    return;
  }
  if (id && !library.get(id)) {
    settingsSet({ uiTheme: '' });
    library.setNotice('broken');
    applyUiTheme('');
    return;
  }
  applyUiTheme(id);
}

/**
 * Re-check the stored `uiTheme` after boot. The theme settings call bootUiThemes() again whenever they open
 * (ui/themeSettings.js), and a pack that was valid at boot can be gone by then — its group no longer served, an
 * import half-written, this browser's storage cleared. Same checks as the boot (prepareTheme: the installed
 * official group or the imported official pack; library.get for a custom pack), but a stored id that no longer
 * resolves now falls back to the built-in terminal WITH the 'broken' notice, so a dead theme does not stay
 * selected until the next reload. A theme that still resolves is re-applied (applyUiTheme is a no-op then).
 */
async function revalidateActiveTheme() {
  const id = settingsGet().uiTheme;
  if (!id) return;
  if (officialThemeById(id)) {
    // prepareTheme(recheck) checks the served group again before trusting the loaded record: a theme can outlive
    // the group it came from (a lite server, a manifest that no longer lists it). A loaded pack is not refetched.
    const prepared = await prepareTheme(id, { recheck: true });
    if (prepared.ok) { applyUiTheme(id); clearBrokenNotice(); return; }
    settingsSet({ uiTheme: '' });
    library.setNotice('broken');
    applyUiTheme('');
    return;
  }
  if (library.get(id)) { applyUiTheme(id); clearBrokenNotice(); return; }
  settingsSet({ uiTheme: '' });
  library.setNotice('broken');
  applyUiTheme('');
}

/** A selection that resolves clears a previous 'broken' notice; the 'session' storage warning is not a failure. */
function clearBrokenNotice() {
  if (library.lastNotice === 'broken') library.setNotice(null);
}

let themeBootStarted = false;
let themeBootResolve = null;
let themeBootReject = null;
/**
 * The boot's failure, once (null while it succeeds or is still running); themesReady() rejects with it.
 * @type {Error | null}
 */
let themeBootError = null;
const themeReady = new Promise((resolve, reject) => { themeBootResolve = resolve; themeBootReject = reject; });
// ui/settings.js starts the boot at import without awaiting it: a handler attached now keeps a failed boot from
// becoming an unhandled rejection, and themesReady() still returns the rejected promise to whoever can fall back.
themeReady.catch(() => {});

/**
 * Run the theme library boot once. Screens that need the selected pack (the WebGL shop's colours, character
 * spine and fonts) await `themesReady()`; before this the pack record is null and they would mount with
 * DEFAULT_SKIN_COLORS and no character, which is what a reload with a cold cache exposes.
 *
 * Every later call (the theme settings mount again whenever they open) re-validates the selected pack instead of
 * only waiting for the boot: a theme whose files no longer resolve falls back to the built-in terminal with the
 * broken notice (revalidateActiveTheme).
 *
 * This function itself never rejects (settings.js starts it without awaiting): a failed boot is logged, and
 * `themesReady()` rejects with the same error so a dependent screen can fall back (the DOM shop bar).
 * @returns {Promise<void>}
 */
export async function bootUiThemes() {
  if (!themeBootStarted) {
    themeBootStarted = true;
    try {
      await bootThemesOnce();
    } catch (err) {
      themeBootError = err instanceof Error ? err : new Error(String(err));
      console.error('[uiTheme] theme boot failed; the interface keeps the built-in look', themeBootError);
      if (themeBootReject) themeBootReject(themeBootError);
      return;
    }
    if (themeBootResolve) themeBootResolve();
  } else {
    // Later calls are the theme settings opening: boot itself ran once, but the selected pack must be checked
    // again (see revalidateActiveTheme) instead of trusting the boot-time state for the whole session.
    await themeReady.catch(() => {});
    if (themeBootError) return;
    try {
      await revalidateActiveTheme();
    } catch { /* a failed re-check keeps the current look; the next open tries again */ }
    return;
  }
  await themeReady.catch(() => {});
}

/**
 * Resolve after the theme library has booted and the selected pack is applied; starts the boot if needed.
 * Rejects with the boot error when the boot failed (an unhandled rejection cannot happen: the boot attaches a
 * handler at module load). A caller that cannot work without the selected pack falls back on that rejection.
 * @returns {Promise<void>}
 */
export function themesReady() {
  if (!themeBootStarted) bootUiThemes();
  return themeReady;
}


/**
 * Load an official pack before selectTheme. selectTheme stays synchronous: an import paints
 * in the same turn the zip returns. Missing official group is `missing` (no damage notice).
 * `recheck` (the theme-settings re-validation) checks the served group again before trusting a loaded record:
 * a theme can outlive the group it came from, and `/data/local-assets.json` is re-read for that check. The loaded
 * pack itself is not refetched.
 * @param {string} id
 * @param {{ recheck?: boolean }} [opts]
 */
export async function prepareTheme(id, { recheck = false } = {}) {
  if (!id || id === BUILTIN_ID || !officialThemeById(id)) return { ok: true };
  const manifest = await library.loadAssetManifest(recheck);
  if (!installedOfficialThemes(manifest).some((row) => row.id === id)) {
    return library.get(id)?.officialPack ? { ok: true } : { ok: false, code: 'missing' };
  }
  if (library.get(id)?.official) return { ok: true };
  return library.loadOfficial(officialThemeById(id), manifest);
}

/** The official groups this browser imported (§37.232): group → entries, the same object until one changes. */
export function importedThemeGroups() {
  return library.importedGroups();
}

/** Called whenever an imported official group is registered or forgotten. Returns the unsubscribe. */
export function onImportedThemeGroups(fn) {
  return library.onGroups(fn);
}

/**
 * The local art manifest (data/local-assets.json) with the imported official groups laid over it; a group the server
 * serves wins. `local` itself when nothing is added, so a host without local art and no import stays null.
 * @param {any} local @param {Record<string, any> | null | undefined} groups
 */
export function composeLocalManifest(local, groups) {
  const names = groups ? Object.keys(groups) : [];
  if (!names.length) return local;
  const base = local && typeof local === 'object' ? local : {};
  const served = base.groups && typeof base.groups === 'object' ? base.groups : {};
  const extra = names.filter((g) => !Object.hasOwn(served, g));
  if (!extra.length) return local;
  const out = { ...served };
  for (const g of extra) out[g] = groups[g];
  return { ...base, groups: out };
}

export function selectTheme(id) {
  const next = id && id !== BUILTIN_ID ? id : '';
  settingsSet({ uiTheme: next });
  applyUiTheme(next);
  // A selection that succeeded (the built-in terminal included) is not a broken theme any more; the 'session'
  // storage warning is not a theme failure and stays until the storage works again.
  clearBrokenNotice();
}

/**
 * Apply a theme chosen in 设置 → 界面主题 or on the theme screen (§37.404): an official pack is loaded first
 * (prepareTheme), then selected. `broken`: an official pack whose files failed to load — not one that is merely not
 * installed here (`missing`), which only refreshes the list.
 * @param {string} id  '' (or BUILTIN_ID) for the built-in look
 * @returns {Promise<{ ok: boolean, broken: boolean }>}
 */
export async function applyThemeChoice(id) {
  const prepared = await prepareTheme(id);
  if (!prepared.ok) return { ok: false, broken: prepared.code !== 'missing' };
  selectTheme(id);
  return { ok: true, broken: false };
}

export async function importThemeZip(file) {
  const result = await library.importZip(file);
  if (result.ok) selectTheme(result.id);
  return result;
}

export async function importThemeFiles(fileList) {
  const result = await library.importFileList(fileList);
  if (result.ok) selectTheme(result.id);
  return result;
}

export async function deleteTheme(id) {
  const removed = await library.remove(id);
  if (removed && settingsGet().uiTheme === id) selectTheme('');
  return removed;
}

export function themeCards() {
  const official = library.officialCards();
  const officialIds = new Set(official.map((card) => card.id));
  // [ASSUMED] An imported zip that reuses an installed official id is hidden while that group is listed.
  const imported = library.list().filter((card) => !officialIds.has(card.id));
  return [...official, ...imported];
}

export function themeStatus() {
  return { sessionOnly: library.sessionOnly, notice: library.lastNotice, report: library.lastReport };
}

export { BUILTIN_ID, THEME_LIMITS };
