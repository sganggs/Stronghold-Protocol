// Audio manager (Web Audio): BGM per phase, UI SFX, per-unit battle SFX, operator battle voice. Never throws.
//
// Sources: data/assets.json → audio (docs/ASSETS.md):
//   bgm { lobby, prep, combat, combatAlts?: [ {intro?, loop}, … ], unite?: { intro?, loop }, boss: { intro?, loop } },
//   bossBgm { [bossId]: { intro?, loop } },
//   seasons?: { [season | versionId]: { bgm: { lobby?, combatAlts?, unite? }, bossBgm } } — every season but the
//   default, plus a version id whose banks differ from that season (第三期下半: act3autochess@V3_1_1). The season key
//   stays the earlier version. A missing slot uses the top-level track. A version id with no table of its own reads
//   its season's table. unite: null ⇒ [ASSUMED] 联防 keeps the round's 开战 track.
//   voice { [charId]: { start, faceEnemy, select, place, skill1…skill4, squad, squadFirst, result*, gacha } },
//   voiceJp / voiceEn / voiceKr / voiceNative { [charId]: { …the same slots } } (日本語 / English / 한국어 / the
//   operator's own-language dub; settings 语音语言 and the per-operator override; see voiceLine / VOICE_TREES),
//   sfx.ui { click, buy, sell, refresh, freeze, levelup, merge, equip, ready, timer, yourTurn, … },
//   sfx.battle { deploy, tokenDeploy, charDie, tokenDie?, enemyDie, enemyHit, heal, killCoin, … },
//   sfx.units { [charId|tokenId|enemyId]: { attack?, hit?, skill?, die?, born?, mix?: { [role]: { p?, vol? } } } }.
//
// - The AudioContext is created on the first user gesture (pointerdown/keydown/touchend), so browsers
//   never block or warn; everything requested before that is remembered (BGM) or dropped (SFX).
// - Channels: master → { bgm, sfx, voice } gains; volumes from settings (0..1) + mute. Tab hidden ⇒ suspend.
// - BGM: `intro` then `loop` (1 s crossfade); switching tracks fades out/in (0.8 s). The same loop URL
//   keeps playing across phases (prep and combat share a track). While the music is silent — muted, or the BGM volume
//   at 0 — no track is downloaded (≈ 14 MB a match): the wanted one is remembered, another one playing stops, and the
//   track the screen wants then starts once the music is audible again (`setVolumes`; host bandwidth, layer 0).
// - 开战 BGM: `bgm.combatAlts` are the mode's own battle tracks (塞壬唱片 骑士之日 / 无畏者). The track is fixed per
//   round, not drawn: 无畏者 through rounds 1–7 and 骑士之日 from round 8 on (`combatTrackFor`, the official
//   schedule), so every client of a match hears the same one and a fight never switches track halfway through.
//   Other seasons keep that index and name their own banks in `audio.seasons` (their levels' bgmEvent). A version
//   whose table is keyed by its id (musicSeason) uses that table's combatAlts at the same indexes.
// - 干员战斗语音 (`audio.voice`, user request): an operator says the official line of the moment it is in —
//   行动出发 start, 行动开始 faceEnemy, 部署 place, 作战中1-4 skillN and the settlement's 结算 result* (battle-only),
//   and 选中干员 select whenever the player taps an operator — in the prep, the shop and the hand too (the owner's
//   request of 2026-10-08 「添加一下干员点击上去的语气一样的语音」, which lifts 2026-10-03's 「整备阶段不需要干员语音」 for
//   this line only). Voices are seconds long and a battle deploys eight
//   operators, then fires dozens of skills, so they run on their own channel (own gain, settings 干员语音) through
//   VoiceGate: one line at a time, a global gap, a per-unit per-slot cooldown, and a higher-priority line taking the
//   channel over — the official scheduling of `audio_data.json battleVoice.voiceTypeOptions` (a tap's 选中 line skips
//   the gap: VOICE_TAP_SLOTS). Dubs: 中文 `audio.voice` (default), 日本語 `audio.voiceJp`, English `audio.voiceEn`,
//   한국어 `audio.voiceKr` and the operator's own-language dub `audio.voiceNative` (settings 语音语言, the 本土语言
//   switch and the per-operator override; not tied to the interface language). A line the chosen tree or the host
//   lacks falls back to the Chinese file of the same name only when Chinese is selected for download (voiceLine).
// - 时装语音 (#733, PR #734 by @xcdoge, DESIGN §37.330): an outfit a cosmetic plugin writes may carry its own lines
//   (`chars[<charId>].skins[<skinKey>].voice` / `voiceJp` / `voiceEn` / `voiceKr` / `voiceNative`, the slots of the dub
//   trees above). The outfit a line plays in is the one the speaking unit's model wears in this view: its own seat's
//   choice (`UnitInfo.ownerId` / `skin`, the latest public `players[].skins` over it, 显示其他玩家的皮肤 — wornSkinKey,
//   render/app.js skinOf's rule), never the viewer's own choice for another seat. The outfit never changes WHICH dub
//   plays (voiceLangFor reads the operator's trees: the player's 语音语言 stays), only whose recording of it: per slot
//   and per dub the outfit's lines when it has any, else the operator's (voiceLine's `outfit`). [ASSUMED] So an outfit's
//   English / Korean / own-language lines play only where this server has that tree for the operator too: one dub for
//   all of an operator's slots, 中文 when that tree is missing (docs/SKINS.md "Outfit voices").
// - Battle SFX from `b.ev` tuples (`handleBattleEvents`): attack / hit use their official bank's maxSoundAllowed,
//   popOldest, and the played file's minPitch / maxPitch / delay (audio_data.json, #680). Aliases share a pool; distinct
//   banks sharing a file do not. [ASSUMED] The remake's MAX_VOICES ceiling, 160 ms per-unit cooldown and 45 ms per-URL
//   gap remain on top to guard high game speeds; sounds without pool metadata keep the legacy two-copy cap.
//   A `['skill', id, 1]` that arrives before its
//   unit is known is held and played once the unit is tracked (`pendingSkill`): a unit that casts inside its own deploy
//   tick emits that first cue before its `['spawn', unitInfo]`, and dropping it left the one cast silent while every
//   later one played (GitHub PR #292 by @LimitlessHPPK).
// - Impact sounds (user playtest #4 item 6): a 'dmg' plays the `hit` sound of the unit whose hostile attack ('atk' on a
//   unit of the other side) aimed at the target — once, within IMPACT_WINDOW_MS, and only for phys / arts / true damage.
//   A heal "attack" ('atk' of a healer on an ally, chain heals) never makes the healer the author of the next damage
//   on that ally (纯烬艾雅法拉's heals made every later hit on a healed ally ring her impact sound), element gauge fills
//   and DoTs play none, and a chain bounce ('chain' / 'chainHeal': its first id is the previous target) plays no attack
//   sound of that target. An operator's attack / hit sound that is a skill-mode file of its own (official names end in
//   `_n` for the normal attack, `_d` / `_h` / `_s` for its skill modes — the manifest picked 纯烬艾雅法拉's S3 impact
//   p_imp_gtshpbrnch_s as her `hit`) never plays for a normal attack (normalAttackSfx).
// - The attack sound of the RUNNING skill (`attacks`, 技能1 / 2 / 3 = `_d` / `_h` / `_s`): an operator whose every attack
//   belongs to a skill mode has no normal attack bank at all — 司霆惊蛰 (解放者: she only attacks while a skill runs) was
//   completely silent when she attacked (report 「三技能攻击没有音效」). The manifest then carries that mode's own file
//   per skill index (`attacks`, tools/assets/audio.mjs pickModeAttacks) and it plays while the skill is active, from the
//   `['skill', id, 1]` / `0` events; a unit with a normal bank too (能天使 S2 过载模式, 史尔特尔 S2) keeps that bank
//   outside the skill. Being the official file of that very skill, it is not the normalAttackSfx case above.
// - …and its impact (`hits`): a mode's swing is not always the whole difference — 赤刃明霄陈 S3's slashes swing
//   p_atk_hljdswd_s AND land p_imp_hljdswd_s, while her normal attack uses p_atk_hljdswd_n / p_imp_hljdswd_n
//   (report 「开启三技能后斩击音效应该和普通攻击不一样」). Same mechanism and the same window: the `hit` of an attack
//   aimed while the skill ran — the attacker's state travels with `lastAttacker`.
// - The official bank mix of a unit's own attack / hit / die / born sound (`mix`, tools/assets/audio.mjs bankMix; community
//   report #30): it plays with chance `p` — 猎狗pro / 深池侦察犬's attack bank is 80 % silence, so they bark on about one
//   attack in five (never replaced by the generic enemy sound) — at its base gain × `vol`, capped at 1: an official volume
//   below 1 is quieter (妖怪's 0.7), none is louder than before (unitGain).
// - Deaths/deployments follow the official per-class defaults (unitSoundClass): only operators play the
//   operator-knocked-down sound; summons use the token sounds; a summon used up by its own effect (fx `consumed`,
//   香槟炸弹) plays its impact sound instead of a death sound.
// - A prep piece that plays its Start clip again (render/units.js land(), PR #416: the round start's replay of the own
//   board, a purchase, a move onto or across the board) makes its battle deploy sound once (`deployCue`): the same file
//   and gain through the SFX channel's volume and mute, in its own voices (LAND_VOICES) instead of the battle limiter —
//   a full pool hands the oldest landing's voice to the newest, so every piece of the chain is heard.
// - Buffers are fetched once and cached (LRU); failed fetch/decode ⇒ silent (logged once as a warning). A cosmetic
//   plugin's sound that fails (DESIGN §32 P1a) is reported (`onFailed`, main.js: the cosmetic layers — its entry falls
//   back to the art beneath it) and the entry the manifest names then plays instead, once: the BGM track, the voice line
//   of the same slot, the same UI / battle / unit sound, the bond cue (`fellBack`). When the manifest changes under the music (a room's
//   set arriving, a personal plugin switched — main.js), the screen's track plays again if its URLs changed
//   (`refreshBgm`; the same loop keeps playing).
//
// `bgmKeyFor(route, pub)` picks the track for the current screen/phase (main.js calls `audio.install()`,
// which follows the store).

import { sanitizeVoiceOverrides, voiceLangFor, VOICE_LANGS, VOICE_TREES, VOICE_PICKS } from './voicePrefs.js';
export { VOICE_TREES } from './voicePrefs.js';
import { downloadVoiceLanguages, voiceDownloadStore } from './voiceDownloads.js';
import { PHASE } from '../../shared/constants.js';
import { mediaUrl } from './media.js';
import { unhashedUrl } from '../../shared/assetPaths.js';
import { isLowMemDevice } from './deviceBudget.js';

const MAX_VOICES = 8;
// [ASSUMED] Remake anti-spam intervals, retained at high game speeds; not official audio pool parameters (#680).
const UNIT_COOLDOWN_MS = 160;
const URL_GAP_MS = 45;
const MAX_PER_URL = 2;
// [ASSUMED] Bound decoding/delayed attack requests independently of playing voices (#680 review). Stalled URLs
// keep one decode subscriber across field changes; only the latest request per bank/unit waits for that decode.
const POOL_PENDING_MAX = 64;
const POOL_DECODE_MAX_MS = 2500; // [ASSUMED] Older undecoded attacks are obsolete, like the impact attribution window.
/**
 * 漏怪: the original Arknights exit alarm (`sfx.battle.leak`, `battle/b_ui/b_ui_alarmenter`) runs **1.44 s**, and the
 * official bank is a one-shot: `battle.ON_ENEMY_REACHED_EXIT` carries `maxSoundAllowed: 1` with `popOldest: true` on the
 * `Battle_UI_Important` mixer, i.e. **never two at once** (a new escape replaces the one still ringing). We keep the
 * "never two at once" half and leave the rest of the cue alone: leaks closer together than the cue is long are the same
 * disaster and share one alarm, so a line that breaks costs one clear ring per 1.5 s instead of a stutter of restarts.
 * (The SFX limiter still applies on top.)
 */
const LEAK_SFX_GAP_MS = 1500;
const BUFFER_CACHE = 180;
/** Decoded-PCM budget of the buffer cache beside its entry count: a voice line decodes to 0.4–1.3 MB (see _buffer). */
const BUFFER_BYTES = 64 * 1024 * 1024;
/** [ASSUMED] Tighter decoded-PCM cache caps on phones and <= 4 GB RAM devices. */
export const LOW_MEM_BUFFER_CACHE = 72;
export const LOW_MEM_BUFFER_BYTES = 20 * 1024 * 1024;
/** Decoded PCM bytes of an AudioBuffer (float32 per channel). */
const pcmBytes = (buf) => (buf?.length || 0) * (buf?.numberOfChannels || 1) * 4;
/** The URL scheme of the player's own lobby track (setLobbyTrack): never fetched, the bytes come from this browser. */
export const LOCAL_BGM = 'local-bgm:';
const XFADE_S = 1;
const FADE_S = 0.8;
/** Voice: shortest gap between two lines, and the crossfade of a higher-priority line taking the channel (official 0.1 s). */
const VOICE_GAP_MS = 1200;
const VOICE_XFADE_S = 0.1;
/** 'atk' projectile kinds whose first id is the previous bounce target (sim ai.js), not the attacker. */
const CHAIN_KINDS = new Set(['chain', 'chainHeal']);
/** 'dmg' types that are an attack's impact (element gauge fills / 元素伤害 carry the element's name instead). */
const IMPACT_TYPES = new Set(['phys', 'arts', 'true']);
/** A 'dmg' later than this (real ms) after the attack aimed at the target is not that attack's impact. */
const IMPACT_WINDOW_MS = 2500;
/** Casts held for a unit that is not tracked yet (`pendingSkill`): a hold per unit of a field, never more than this. */
const PENDING_SKILL_MAX = 64;
/**
 * Prep landing sounds (deployCue, PR #416) at once: their own pool, apart from the battle limiter. A landing over the cap
 * takes the oldest landing's voice (it fades out in LAND_STEAL_S) instead of being dropped — 192 of the 210 operators
 * land with the same 1.41 s b_char_set and the round start lands one every 50 ms, so the battle rule (≤ 2 copies of a
 * file, the rest dropped) left all but the first two silent. 3: at the replay's 50 ms rhythm every copy still rings for
 * 150 ms before it is taken over — b_char_set's attack, its loudest part, lies in its first 100 ms, and b_char_tokenset
 * (0.5 s) has 95 % of its energy in 150 ms — while three copies sum at most one more than the battle's two; a fourth would
 * add ~2.5 dB of level to a dense chain and no further attack. [ASSUMED] (no source gives the official cap: its born bank
 * allows any number of copies).
 */
export const LAND_VOICES = 3;
/** Seconds a landing sound taken over by a newer one fades out (a hard stop clicks). */
const LAND_STEAL_S = 0.03;
/** Official operator sound files of a skill mode: `…_d` / `…_h` / `…_s` (+ digits) — the normal attack's end in `_n`. */
const SKILL_MODE_FILE = /_(d|h|s)\d*\.mp3$/i;

// ---- pure helpers (unit-tested) -----------------------------------------------------------------------

/**
 * BGM key for a route + match phase.
 * @param {'title'|'lobby'|'room'|'game'|string} route
 * @param {any} pub m.public (may be null)
 * @param {0|1|null} [combatTrack] the round's own 开战 track index into `bgm.combatAlts` (combatTrackFor; omitted ⇒
 *   plain 'combat', i.e. the manifest's default combat track)
 * @returns {string|null} 'lobby' | 'prep' | 'combat' | 'combat:<i>' | 'unite' | 'boss' | 'boss:<bossId>' | null
 */
export function bgmKeyFor(route, pub, combatTrack = null) {
  if (route !== 'game') return route === 'title' || route === 'lobby' || route === 'room' ? 'lobby' : null;
  const phase = pub?.phase;
  if (!phase) return 'lobby';
  switch (phase) {
    case PHASE.INFO_CHECK: case PHASE.BAND_DRAFT: case PHASE.CUSTOM_CHECK: case PHASE.BATTLE_CHECK: case PHASE.RESULT: case PHASE.LOBBY:
      return 'lobby';
    case PHASE.UNITE:
      // 联防 has its own track: the official `escaped_single` / `escaped_multi` levels declare
      // `bgmEvent = corrosion` (level_act1autochess_escaped_*.json), so the rescue phase is not the 作战's track.
      // resolveBgm falls back to `bgm.combat` when a manifest predates it.
      return 'unite';
    case PHASE.COMBAT:
      // 开战 BGM: the round's own track — 骑士之日 / 无畏者 are fixed per round, not drawn (combatTrackFor)
      return combatTrack == null ? 'combat' : `combat:${combatTrack ? 1 : 0}`;
    case PHASE.FINAL_ASSAULT:
      return pub.bossId ? `boss:${pub.bossId}` : 'boss';
    case PHASE.HIDDEN_CORE:
      return pub.hiddenBossId ? `boss:${pub.hiddenBossId}` : pub.bossId ? `boss:${pub.bossId}` : 'boss';
    default:
      return 'prep';
  }
}

/**
 * The `audio.seasons` table for a season or a version id. An id whose manifest lists its own table uses that table;
 * an id with none (an older manifest, 第三期上半, both 第一期 versions) reads the season's table — the text before `@`.
 * @param {any} audio manifest.audio
 * @param {string|null|undefined} key
 * @returns {any|undefined}
 */
function seasonSlot(audio, key) {
  const seasons = audio?.seasons;
  if (!seasons || typeof seasons !== 'object' || typeof key !== 'string' || !key) return undefined;
  const own = seasons[key];
  if (own && typeof own === 'object') return own;
  const at = key.indexOf('@');
  if (at <= 0) return undefined;
  const parent = seasons[key.slice(0, at)];
  return parent && typeof parent === 'object' ? parent : undefined;
}

/**
 * [ASSUMED] A season whose escaped levels name no bgmEvent carries `bgm.unite: null` (第一期). 联防 then keeps the
 * round's 开战 track instead of falling back to the default season's 联防 bank, and instead of going silent.
 * `season` may be a version id: its own table, else its season's (seasonSlot).
 * @param {any} manifest
 * @param {string|null|undefined} season
 */
function uniteKeepsCombat(manifest, season) {
  const bgm = seasonSlot(manifest?.audio, season)?.bgm;
  return !!(bgm && Object.hasOwn(bgm, 'unite') && bgm.unite == null);
}

/** The key playBgm actually resolves. `unite` remaps only for the [ASSUMED] rule above; the screen key stays `unite`. */
function playingKey(key, manifest, season, combatTrack) {
  if (key !== 'unite' || !uniteKeepsCombat(manifest, season)) return key;
  return combatTrack == null ? 'combat' : `combat:${combatTrack ? 1 : 0}`;
}

/**
 * The key the screen asks for (`bgmKeyFor`), remapped when this season's 联防 names no music.
 * @param {'title'|'lobby'|'room'|'game'|string} route
 * @param {any} pub
 * @param {0|1|null} [combatTrack]
 * @param {any} [manifest]
 * @param {string|null} [season]
 */
export function playbackBgmKey(route, pub, combatTrack = null, manifest = null, season = null) {
  return playingKey(bgmKeyFor(route, pub, combatTrack), manifest, season, combatTrack);
}

/** @param {any} t @returns {{ intro: string|null, loop: string }|null} */
function trackOf(t) {
  if (!t || typeof t.loop !== 'string') return null;
  return { intro: typeof t.intro === 'string' ? t.intro : null, loop: t.loop };
}

/** Today's chain, unchanged: boss id → generic boss, combat index → combat, unite → combat. */
function topLevelBgm(audio, key) {
  let t;
  if (key.startsWith('boss:')) t = audio.bossBgm?.[key.slice(5)] || audio.bgm?.boss;
  else if (key.startsWith('combat:')) t = audio.bgm?.combatAlts?.[Number(key.slice('combat:'.length))] || audio.bgm?.combat;
  else if (key === 'unite') t = audio.bgm?.unite || audio.bgm?.combat;
  else t = audio.bgm?.[key];
  return trackOf(t);
}

/**
 * The season's own entry, or undefined when the key should use the top-level chain.
 * An explicit `unite: null` returns null and does not fall through.
 * @returns {{ intro: string|null, loop: string }|null|undefined}
 */
function seasonBgm(audio, key, season) {
  const slot = seasonSlot(audio, season);
  if (!slot) return undefined;
  if (key.startsWith('boss:')) {
    const id = key.slice(5);
    if (slot.bossBgm && Object.hasOwn(slot.bossBgm, id)) return trackOf(slot.bossBgm[id]);
    return undefined;
  }
  if (key.startsWith('combat:')) {
    const alts = slot.bgm?.combatAlts;
    if (!Array.isArray(alts)) return undefined;
    const t = alts[Number(key.slice('combat:'.length))];
    return t ? trackOf(t) : undefined;
  }
  if (key === 'unite') {
    const bgm = slot.bgm;
    if (!bgm || !Object.hasOwn(bgm, 'unite')) return undefined;
    if (bgm.unite == null) return null;
    return trackOf(bgm.unite);
  }
  const own = slot.bgm?.[key];
  if (own && typeof own.loop === 'string') return trackOf(own);
  return undefined;
}

/**
 * Resolve a BGM key to { intro?, loop } URLs from the manifest. `season` is a season or a version id: its own
 * `audio.seasons` table when the manifest has one, else the season's table (the id's text before `@`). A slot that
 * table does not name uses the top-level chain (`boss:<id>` → generic boss, `combat:<i>` → `bgm.combat`,
 * `unite` → `bgm.combat`). No season, or a season with no table (the default, an old manifest), is that chain alone.
 * An explicit `unite: null` returns null and does not fall through.
 * @param {any} manifest
 * @param {string|null} key
 * @param {string|null} [season]
 * @returns {{ intro: string|null, loop: string }|null}
 */
export function resolveBgm(manifest, key, season = null) {
  const audio = manifest?.audio;
  if (!audio || !key) return null;
  const own = seasonBgm(audio, key, season);
  if (own !== undefined) return own;
  return topLevelBgm(audio, key);
}

/**
 * The last round that plays 无畏者 (1–7); from the next round on it is 骑士之日 (8–13) — the official schedule
 * (docs/ASSETS.md "BGM"; the two tracks are the 塞壬唱片 act13side battle themes).
 */
export const COMBAT_TRACK_SWITCH_ROUND = 7;

/**
 * The round's own 开战 track index into `bgm.combatAlts` (plan.mjs order: 0 = `m_bat_kazimierz2_1` 骑士之日,
 * 1 = `m_bat_kazimierz2_2` 无畏者). The mode does not draw these: the official schedule plays one per round, 无畏者
 * through the early rounds (1–7) and 骑士之日 from round 8 to the last normal round (8–13). Other seasons keep this
 * index and name their own banks (`audio.seasons[<season or version id>].bgm.combatAlts`). Everything after that is
 * the boss rounds (最终攻势 / 隐秘核心), which have their own tracks and never ask for `combat:<i>`.
 * @param {number|null|undefined} round m.public.round
 * @returns {0|1|null} null when the round is unknown ⇒ the manifest's plain `combat` track
 */
export function combatTrackFor(round) {
  const r = Number(round);
  if (!Number.isFinite(r) || r < 1) return null;
  return r <= COMBAT_TRACK_SWITCH_ROUND ? 1 : 0;
}

/**
 * Official sound class of a battle unit (audio_data `battle.ON_UNIT_DEAD|BORN.<class>` defaults):
 * 'enemy' | 'char' (operators: b_char_dead “干员被击倒” / b_char_set) | 'token' (summons: b_char_tokendead /
 * b_char_tokenset) | 'device' (stage devices: the act crate trap_1105 dies with b_char_tokendead, no born sound).
 * Band map characters (预备干员-医疗 / Touch, `char_*` ids) are characters although the sim runs them as tokens.
 * @param {{ side?: string, kind?: string, defId?: string, def?: string }|null} info tracked unit (UnitInfo subset)
 */
export function unitSoundClass(info) {
  if (!info) return 'char';
  if (info.side === 'enemy') return 'enemy';
  const id = String(info.defId ?? info.def ?? '');
  if (info.kind === 'device') return 'device';
  if (info.kind === 'token') return /^char_/.test(id) ? 'char' : 'token';
  return 'char';
}

/**
 * URL of the generic token death sound (b_char_tokendead): sfx.battle.tokenDie, else next to charDie — without charDie's
 * content-hash segment, which names charDie's bytes, not this file's (the plain URL is cached for a day).
 */
function tokenDieUrl(manifest) {
  const b = manifest?.audio?.sfx?.battle;
  if (typeof b?.tokenDie === 'string') return b.tokenDie;
  return typeof b?.charDie === 'string' && /b_char_dead\.mp3$/.test(b.charDie) ? unhashedUrl(b.charDie).replace(/b_char_dead\.mp3$/, 'b_char_tokendead.mp3') : null;
}

/**
 * Death sound of a battle unit ('die' event): the unit's own ON_UNIT_DEAD sound, else its class default — only
 * operators play the operator-knocked-down sound (charDie). A summon that fired and was used up (香槟炸弹: its
 * explosion is the sound) is silent, and so is an operator leaving without being knocked out, when the event says so
 * (`reason` ≠ 'killed').
 * @param {any} manifest data/assets.json
 * @param {{ side?: string, kind?: string, defId?: string, def?: string, boss?: boolean }|null} info
 * @param {{ consumed?: boolean, reason?: string|null }} [o]
 * @returns {string|null} sound URL
 */
export function deathSfxUrl(manifest, info, { consumed = false, reason = null } = {}) {
  if (!info || consumed) return null;
  const cls = unitSoundClass(info);
  if (cls === 'char' && reason && reason !== 'killed') return null;
  const own = manifest?.audio?.sfx?.units?.[info.def]?.die;
  if (typeof own === 'string') return own;
  const b = manifest?.audio?.sfx?.battle ?? {};
  if (cls === 'enemy') return (info.boss ? b.enemyDieHeavy : null) ?? b.enemyDie ?? null;
  if (cls === 'char') return typeof b.charDie === 'string' ? b.charDie : null;
  return tokenDieUrl(manifest);
}

/**
 * Deployment sound of an allied unit ('deploy' event): its own ON_UNIT_BORN sound, else operators b_char_set
 * (sfx.battle.deploy), summons b_char_tokenset (tokenDeploy); stage devices have none.
 * @returns {string|null}
 */
export function deploySfxUrl(manifest, info) {
  if (!info || info.side === 'enemy') return null;
  const own = manifest?.audio?.sfx?.units?.[info.def]?.born;
  if (typeof own === 'string') return own;
  const b = manifest?.audio?.sfx?.battle ?? {};
  const cls = unitSoundClass(info);
  if (cls === 'device') return null;
  const url = cls === 'token' ? (b.tokenDeploy ?? b.deploy) : b.deploy;
  return typeof url === 'string' ? url : null;
}

/**
 * Whether a unit's manifest `attack` / `hit` sound may play for its normal attacks: an operator's (`char_*`) sound file
 * of one of its skill modes (`_d` / `_h` / `_s`, see header) may not. Enemy files use `_h` for heavy weapons (always
 * allowed), and so may summons.
 * @param {string} defId the unit's model id (sfx.units key)
 * @param {string} url
 */
export function normalAttackSfx(defId, url) {
  return typeof url === 'string' && !(typeof defId === 'string' && defId.startsWith('char_') && SKILL_MODE_FILE.test(url));
}

/**
 * Gain of a unit's own sound with its manifest mix (sfx.units[id].mix[role]: the official bank's volume): `base` × `vol`,
 * never above `base` (a bank louder than 1 plays as before — community report #30 asked for quieter, not louder).
 * @param {number} base the role's base gain (attack / hit 0.55, die / born / skill 0.8)
 * @param {{ vol?: number }|null|undefined} mix
 */
export function unitGain(base, mix) {
  const v = mix && Number(mix.vol);
  return Number.isFinite(v) && v >= 0 ? base * Math.min(1, v) : base;
}

/**
 * Whether a unit's own sound plays this time: its official bank's chance `mix.p` (sounds with a file over all the weights;
 * 猎狗pro's attack bank 20 of 100). `roll` ∈ [0, 1).
 */
export function unitSoundPlays(mix, roll) {
  const p = mix && Number(mix.p);
  return !(Number.isFinite(p) && p >= 0 && p < 1) || roll < p;
}

/**
 * Voice priorities — the official battle voice types (`audio_data.json battleVoice.voiceTypeOptions`) mapped onto the
 * manifest's slots: BATTLE_START 100, BATTLE_FACE_ENEMY 90, SKILL_ACTIVE 70, PASSIVE_IMP 60, PASSIVE_NOR 50,
 * PLACE_CHAR 20, FOCUS_CHAR 10 (选中干员). The settlement lines are no battle voice of the official scheduler: they sit at
 * 85, above 作战中 (70) but below 接敌 (90), so a battle's last word is never cut off by an ordinary line. The three
 * prep-only slots (编入队伍 / 任命队长 / 干员报到) keep their levels although nothing plays them (see the header).
 */
export const VOICE_PRIORITY = Object.freeze({
  start: 100, faceEnemy: 90,
  skill1: 70, skill2: 70, skill3: 70, skill4: 70,
  resultFour: 85, resultThree: 85, resultTwo: 85, resultLose: 85,
  gacha: 60, squadFirst: 45, squad: 30, place: 20, select: 10,
});

/**
 * Per-unit per-slot cooldowns (ms): the official 10 s of the 作战中 (passive skill) lines, 3 s between 接敌 lines. 选中干员
 * has none — official FOCUS_CHAR `cooldown: 0` (it was 1.5 s until 0.2.2, when a tap in the prep made it audible).
 */
export const VOICE_COOLDOWN_MS = Object.freeze({
  start: 0, faceEnemy: 3000,
  skill1: 10000, skill2: 10000, skill3: 10000, skill4: 10000,
  resultFour: 0, resultThree: 0, resultTwo: 0, resultLose: 0,
  gacha: 0, squadFirst: 0, squad: 0, place: 0, select: 0,
});

/**
 * The slot a player's tap asks for: 选中干员 (official FOCUS_CHAR — priority 10, cooldown 0, `overlapIfSamePriority:
 * true`). The battle lines are timed by the gate's global gap; a tap is the player's own request and answers at once:
 * on an idle channel it always plays (no gap, no cooldown), a newer tap replaces the 选中 line still on air (the same
 * priority, overlapIfSamePriority), and it still never interrupts a higher-priority line (部署, 作战中, 开战 …). Nor does
 * it start a gap of its own: the battle lines keep the gap of the last battle line (a tap restarting it dropped a 部署 /
 * 技能 / 接敌, which the battle asks for once, after a 选中 line shorter than the gap had already ended — many are).
 */
export const VOICE_TAP_SLOTS = Object.freeze(['select']);

/**
 * The line an operator says for a slot, in the chosen dub (settings 语音语言, ui/gameLogic/settings.js VOICE_LANGS,
 * or 'native'): { url, fallback }, or null for an operator no dub voices (the 预备干员 / 原型干员 stand-ins,
 * 盟约·辅助干员, summons) or a slot it lacks. 'cn' draws from `audio.voice`. Any other lang draws from
 * VOICE_TREES (`voiceJp` / `voiceEn` / `voiceKr` / `voiceNative`), the same slots and file names, and falls back
 * to the Chinese line twice over: per slot when that tree lacks it (a file the fetch could not get is left out of
 * the manifest), and per line at play time — `fallback` is the Chinese file of the same name, played when the host
 * does not have the chosen one. A slot with several lines draws one (`random` ∈ [0, 1)).
 * @param {any} audio the manifest's `audio`
 * @param {string} charId
 * @param {string} slot
 * @param {'cn'|'jp'|'en'|'kr'|'native'|string} [lang]
 * @param {() => number} [random]
 * @param {boolean} [allowChinese] Whether automatic Chinese fallback may be requested.
 * @param {any} [outfit] the WORN outfit's record (#733, DESIGN §37.330: `chars[<charId>].skins[<skinKey>]`, wornOutfit),
 *   or null. Its dub trees (`voice` 中文, `voiceJp`, `voiceEn`, `voiceKr`, `voiceNative`, the slots of the manifest's)
 *   stand in for the operator's, per tree and per slot: a slot the outfit has lines for plays those, a slot it lacks (no
 *   key, an empty list) the operator's own. The rest runs on those trees unchanged — `lang` (the player's choice) still
 *   picks the tree, `allowChinese` still gates the Chinese one —, so an outfit with Chinese lines only is heard by a
 *   player of 中文, and by a player of another dub only where that dub has no line of its own (the Chinese fallback).
 * @returns {{ url: string, fallback: string|null } | null}
 */
export function voiceLine(audio, charId, slot, lang = 'cn', random = Math.random, allowChinese = true, outfit = null) {
  const lines = (line) => (Array.isArray(line) ? line : [line]).filter((u) => typeof u === 'string' && u);
  const draw = (list) => (list.length ? list[Math.min(list.length - 1, Math.floor(random() * list.length))] : null);
  // per dub tree and slot: the worn outfit's lines when it has any, else the operator's own
  const slotLines = (treeKey) => {
    const worn = outfit && typeof outfit === 'object' ? lines(outfit[treeKey]?.[slot]) : [];
    return worn.length ? worn : lines(audio?.[treeKey]?.[charId]?.[slot]);
  };
  const cn = slotLines('voice');
  const tree = VOICE_TREES[lang];
  const dub = tree ? draw(slotLines(tree)) : null;
  if (dub) {
    const file = (u) => u.slice(u.lastIndexOf('/') + 1);
    return { url: dub, fallback: allowChinese ? cn.find((u) => file(u) === file(dub)) ?? draw(cn) : null };
  }
  const url = allowChinese ? draw(cn) : null;
  return url ? { url, fallback: null } : null;
}

const ownObj = (o, k) => (o && typeof o === 'object' && typeof k === 'string' && Object.hasOwn(o, k) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? o[k] : null);

/**
 * The record of an outfit an operator wears (#733): `chars[<charId>].skins[<skinKey>]` of the composed manifest — the
 * operator's own record, else its base id's (an E2 asset id `char_…_2`, as assets.js spineEntry looks it up) —, or null
 * for no outfit, an outfit this page does not have (a teammate's appearance plugin it lacks or switched off) and a key
 * that is no own entry. The caller then plays the operator's own lines, as the renderer draws the operator's own model.
 * @param {any} manifest data.get('assets')
 * @param {string|null|undefined} charId the operator whose `skins` hold it (the body the model is drawn for)
 * @param {string|null|undefined} skinKey
 * @returns {any|null}
 */
export function wornOutfit(manifest, charId, skinKey) {
  if (typeof charId !== 'string' || !charId || typeof skinKey !== 'string' || !skinKey) return null;
  const chars = manifest?.chars;
  const rec = ownObj(chars, charId) || ownObj(chars, charId.replace(/_(1|2)$/, ''));
  return ownObj(ownObj(rec, 'skins'), skinKey);
}

/**
 * The outfit a battle unit wears in THIS view (#733): the rule render/app.js `skinOf` draws its model by, so a line and
 * the model on screen never disagree. An operator body ('op') reads its owner's latest public choice for its operator
 * (`players[].skins[<diy pick || model id>]`, an omitted map a clear) over the skin its UnitInfo arrived with; another
 * seat's outfit is shown only with 设置「显示其他玩家的皮肤」 on, one's own always. Never the viewer's own choice for
 * another seat: a teammate fielding the same operator speaks in THEIR outfit. [ASSUMED] (DESIGN §37.330) A summon has no
 * lines of an outfit (null): a talking `char_` token keeps its own voice whatever its owner wears (no official summon
 * outfit has a `voiceId`).
 * @param {{ kind?: string|null, ownerId?: string|null, skin?: string|null, body?: string|null }|null|undefined} u
 *   a tracked unit: `body` the operator its skins are looked up under (UnitInfo `diy?.charId || spine`)
 * @param {{ playerSkins?: Map<string, any>|null, myId?: string|null, otherSkins?: boolean }} [view]
 * @returns {string|null} the skin key
 */
export function wornSkinKey(u, { playerSkins = null, myId = null, otherSkins = true } = {}) {
  if (!u || u.kind !== 'op') return null;
  let skin = typeof u.skin === 'string' && u.skin ? u.skin : null;
  if (playerSkins && u.ownerId != null && playerSkins.has(u.ownerId)) {
    const pick = playerSkins.get(u.ownerId)?.[u.body];
    skin = typeof pick === 'string' && pick ? pick : null;
  }
  if (!skin) return null;
  if (u.ownerId == null || !myId || u.ownerId === myId) return skin;
  return otherSkins ? skin : null;
}

/**
 * The settlement slot of a finished 作战: 完美作战 ⇒ 3星结束行动 (绝境 / 终极 ⇒ 完成高难行动 instead), a leaked enemy
 * ⇒ 非3星结束行动, nothing killed at all ⇒ 行动失败.
 * @param {{perfect?:boolean, leaked?:number, killed?:number, total?:number, hard?:boolean}} [o]
 * @returns {'resultFour'|'resultThree'|'resultTwo'|'resultLose'}
 */
export function resultVoiceSlot(o = {}) {
  const leaked = Number.isFinite(o.leaked) ? o.leaked : 0;
  const killed = Number.isFinite(o.killed) ? o.killed : 0;
  const total = Number.isFinite(o.total) ? o.total : 0;
  if (o.perfect) return o.hard ? 'resultFour' : 'resultThree';
  if (total > 0 && killed <= 0) return 'resultLose';
  if (leaked > 0) return 'resultTwo';
  return o.hard ? 'resultFour' : 'resultThree';
}

/**
 * Who says a battle's **result** line (结算): an operator of THAT battle's own field. Never the field the player happens
 * to be looking at (review on #73): reading the tracked units of the field on screen made a teammate's operator say the
 * viewer's 作战结束 line while the viewer was watching them.
 * `pp` is that battle's own `perPlayer` entry (BattleResult, sim/Battle.js): `unitsEnd` lists what stood on its field
 * when the battle ended. Its `defId` names the CHESS (`chess_char_*`) or a summon piece (`token_*`, which does not talk);
 * the voice bank belongs to the operator (`char_*`), so `charOf` maps a chess id to its charId (the chess record's
 * `charId`). Without it only ids that already are a charId count — a real result then has no speaker, which is how the
 * line stayed silent in every battle until 0.1.4's fix.
 * Survivors speak first — the line reports how the battle went, and a wiped-out squad is the only case where a fallen
 * operator ends up saying it. Ties are drawn like every other unit sound.
 * @param {{ unitsEnd?: Array<{ defId?: string|null, alive?: boolean }> } | null | undefined} pp that battle's perPlayer
 * @param {() => number} [random]
 * @param {((defId: string) => string|null|undefined) | null} [charOf] chess id → charId
 * @returns {string|null} charId, or null when that battle fielded no operator at all
 */
export function resultSpeaker(pp, random = Math.random, charOf = null) {
  return resultSpeakerOf(pp, random, charOf)?.charId ?? null;
}

/**
 * resultSpeaker with the piece that speaks (#733): `{ charId, defId }` — the voice bank, and the `unitsEnd` id it came
 * from (the chess id), so the caller can find the operator whose outfit the line is said in (screens/game.js: the own
 * record of that chess, a 补位 stand-in or a filled 自选 slot included). Same draw as resultSpeaker.
 * @param {{ unitsEnd?: Array<{ defId?: string|null, alive?: boolean }> } | null | undefined} pp
 * @param {() => number} [random]
 * @param {((defId: string) => string|null|undefined) | null} [charOf]
 * @returns {{ charId: string, defId: string } | null}
 */
export function resultSpeakerOf(pp, random = Math.random, charOf = null) {
  const ops = [];
  for (const u of Array.isArray(pp?.unitsEnd) ? pp.unitsEnd : []) {
    if (!u || typeof u.defId !== 'string') continue;
    const id = u.defId.startsWith('char_') ? u.defId : charOf ? charOf(u.defId) : null;
    if (typeof id === 'string' && id.startsWith('char_')) ops.push({ id, defId: u.defId, alive: !!u.alive });
  }
  const standing = ops.filter((o) => o.alive);
  const pool = standing.length ? standing : ops;   // only a wiped-out squad is spoken for by a fallen operator
  if (!pool.length) return null;
  const who = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
  return { charId: who.id, defId: who.defId };
}

/** Concurrency + cooldown gate for battle SFX. Pure (time is passed in). */
/** Gestures that may unlock audio: iOS Safari only accepts touchend / click / keydown; pointerdown covers the rest. */
const UNLOCK_EVENTS = ['pointerdown', 'touchend', 'click', 'keydown'];

export class SfxLimiter {
  /** @param {{ maxVoices?: number, unitCooldownMs?: number, urlGapMs?: number, maxPerUrl?: number }} [o] */
  constructor(o = {}) {
    this.maxVoices = o.maxVoices ?? MAX_VOICES;
    this.unitCooldownMs = o.unitCooldownMs ?? UNIT_COOLDOWN_MS;
    this.urlGapMs = o.urlGapMs ?? URL_GAP_MS;
    // [ASSUMED] Legacy fallback for sounds without official pool metadata (and prep landing voices).
    this.maxPerUrl = o.maxPerUrl ?? MAX_PER_URL;
    this.active = 0;
    this.lastByUnit = new Map();
    this.lastByUrl = new Map();
    this.activeByUrl = new Map();
  }

  /**
   * Whether a sound may start now; records it when allowed (call `release(url)` when it ends).
   * @param {number} now ms
   * @param {string|number|null} unitKey e.g. `${unitId}:atk`
   * @param {string} url
   */
  tryAcquire(now, unitKey, url, maxPerUrl = this.maxPerUrl) {
    if (this.active >= this.maxVoices) return false;
    if ((this.activeByUrl.get(url) || 0) >= maxPerUrl) return false;
    if (!this.gapsAllow(now, unitKey, url)) return false;
    if (unitKey != null) this.lastByUnit.set(unitKey, now);
    this.lastByUrl.set(url, now);
    if (this.lastByUnit.size > 600) this.lastByUnit.clear();
    if (this.lastByUrl.size > 400) this.lastByUrl.clear();
    this.active += 1;
    this.activeByUrl.set(url, (this.activeByUrl.get(url) || 0) + 1);
    return true;
  }

  /** Read-only gap check before a pool takes over its oldest instance. */
  gapsAllow(now, unitKey, url) {
    if (unitKey != null) {
      const t = this.lastByUnit.get(unitKey);
      if (t != null && now - t < this.unitCooldownMs) return false;
    }
    const u = this.lastByUrl.get(url);
    if (u != null && now - u < this.urlGapMs) return false;
    return true;
  }

  /** A sound started by tryAcquire ended. */
  release(url) {
    this.active = Math.max(0, this.active - 1);
    const n = this.activeByUrl.get(url) || 0;
    if (n <= 1) this.activeByUrl.delete(url); else this.activeByUrl.set(url, n - 1);
  }

  /**
   * Whether `unitKey` is still inside its cooldown at `now` (ms) — read only; a caller that takes a voice by stealing
   * (AudioManager._playLanding) asks first, so a refused key never costs another sound its voice.
   * @param {number} now ms
   * @param {string|number|null} unitKey
   */
  cooling(now, unitKey) {
    if (unitKey == null) return false;
    const t = this.lastByUnit.get(unitKey);
    return t != null && now - t < this.unitCooldownMs;
  }
}

/**
 * Voice gate: one line at a time, a global gap between two lines, a per-unit per-slot cooldown, and takeover by a
 * clearly more important line (the caller fades the playing one out first). A tap's 选中干员 skips the gap and the
 * cooldown on an idle channel, replaces a 选中 line on air and starts no gap itself (VOICE_TAP_SLOTS). Pure — the clock
 * is passed in.
 */
export class VoiceGate {
  /** @param {{ gapMs?: number, preemptMargin?: number, maxUnits?: number }} [o] */
  constructor(o = {}) {
    this.gapMs = Number.isFinite(o.gapMs) ? o.gapMs : VOICE_GAP_MS;
    // a line only takes the channel over when its priority beats the playing one by this margin: an equal-priority
    // line (two 作战中 of different operators) waits for its turn instead of cutting the other off
    this.preemptMargin = Number.isFinite(o.preemptMargin) ? o.preemptMargin : 10;
    this.maxUnits = Number.isFinite(o.maxUnits) ? o.maxUnits : 400;
    this.playing = null;      // { slot, pri } of the line on air
    this.lastAt = -Infinity;
    this.unitUntil = new Map();
  }

  /** Drop all state (a new field must not inherit the previous battle's cooldowns). */
  reset() {
    this.playing = null;
    this.lastAt = -Infinity;
    this.unitUntil.clear();
  }

  /**
   * May a `slot` line from `unitKey` start now?
   * @param {string} slot
   * @param {string|number|null} unitKey the cooldown key (a battle unit id; null = no per-unit cooldown)
   * @param {number} now ms
   * @returns {'play'|'preempt'|'drop'}
   */
  request(slot, unitKey, now) {
    const pri = VOICE_PRIORITY[slot] ?? 0;
    const tap = VOICE_TAP_SLOTS.includes(slot);
    if (this.playing) {
      if (tap && this.playing.slot === slot) return 'preempt';   // a newer tap replaces the 选中 line on air
      if (pri < this.playing.pri + this.preemptMargin) return 'drop';
      return 'preempt';                       // a clearly more important line takes the channel
    }
    if (tap) return 'play';                   // a tap on an idle channel always answers (FOCUS_CHAR cooldown 0, no gap)
    if (now - this.lastAt < this.gapMs) return 'drop';
    if (unitKey != null && now < (this.unitUntil.get(`${unitKey}:${slot}`) || 0)) return 'drop';
    return 'play';
  }

  /** Record a line that started (call right after request() answered play / preempt). */
  start(slot, unitKey, now) {
    this.playing = { slot, pri: VOICE_PRIORITY[slot] ?? 0 };
    if (!VOICE_TAP_SLOTS.includes(slot)) this.lastAt = now;   // the gap is between battle lines: a tap starts none
    const cd = VOICE_COOLDOWN_MS[slot] ?? 0;
    if (unitKey != null && cd > 0) {
      if (this.unitUntil.size > this.maxUnits) this.unitUntil.clear();
      this.unitUntil.set(`${unitKey}:${slot}`, now + cd);
    }
  }

  /** The line ended (naturally, by takeover or by a stop). */
  release() { this.playing = null; }
}

// ---- manager -----------------------------------------------------------------------------------------------

/**
 * Could Web Audio decode this response? A host without the `/media/` route answers 404; some static hosts answer a
 * missing path with 200 + the SPA's index.html instead, and fetching *that* would fail to decode as silently as a
 * 404 would — so the fallback looks at the declared type too.
 *
 * A response that declares no type at all is not treated as wrong: absence of a header is not evidence of an HTML
 * page, and fetch stubs / minimal hosts legitimately omit it.
 * @param {{ ok?: boolean, headers?: { get?: (n: string) => string | null } }} res
 */
function isAudioResponse(res) {
  if (!res || !res.ok) return false;
  const type = res.headers?.get?.('content-type');
  return !type || /^\s*audio\//i.test(type);
}
export class AudioManager {
  /**
   * @param {{ getManifest?: () => any, win?: any, onFailed?: (url: string) => boolean }} [opts]
   *   onFailed: a sound did not load — whether that made the manifest fall back (a cosmetic plugin's file: see the header)
   */
  constructor(opts = {}) {
    this.getManifest = typeof opts.getManifest === 'function' ? opts.getManifest : () => null;
    this.onFailed = typeof opts.onFailed === 'function' ? opts.onFailed : null;
    /** sounds whose failure made the manifest fall back (a cosmetic plugin's file): a caller picks its entry again */
    this.fellBack = new Set();
    this.random = typeof opts.random === 'function' ? opts.random : Math.random;   // a unit sound's chance (mix.p)
    this.win = opts.win ?? (typeof window !== 'undefined' ? window : null);
    const lowMem = typeof opts.lowMem === 'boolean' ? opts.lowMem : isLowMemDevice(this.win ?? globalThis);
    this.maxBuffers = Number.isInteger(opts.maxBuffers) && opts.maxBuffers > 0 ? opts.maxBuffers : (lowMem ? LOW_MEM_BUFFER_CACHE : BUFFER_CACHE);
    this.maxBufferBytes = Number.isFinite(opts.maxBufferBytes) && opts.maxBufferBytes > 0 ? opts.maxBufferBytes : (lowMem ? LOW_MEM_BUFFER_BYTES : BUFFER_BYTES);
    this.ctx = null;
    this.master = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.voiceGain = null;
    this.volumes = { bgm: 0.6, sfx: 0.8, voice: 0.8, muted: false };
    this.buffers = new Map(); // url → Promise<AudioBuffer|null> (insertion order = LRU)
    this.bufBytes = new Map(); // url → decoded PCM bytes (the byte budget of the LRU, see _buffer)
    this.warned = new Set();
    this.limiter = new SfxLimiter();
    this.poolVoices = new Map(); // official bank id → playing instances in start order
    this.poolRequests = new Set(); // decoding / delayed requests; no playing slots reserved
    this.poolLoads = new Map(); // url → coalesced decode requests (one subscriber per URL, even across fields)
    this.poolFieldToken = 0;
    // prep landings (deployCue): their own voices — a full pool hands the oldest one's voice to the newest (_playLanding);
    // no per-file gap (one landing per piece, the cap bounds the overlap), the per-piece cooldown of the battle sounds
    this.landLimiter = new SfxLimiter({ maxVoices: LAND_VOICES, maxPerUrl: LAND_VOICES, urlGapMs: 0 });
    this.landVoices = [];      // the landing sounds holding a voice, oldest first: { url, src, gain, over, release }
    this.landStats = { started: 0, stolen: 0 }; // landing sounds started / taken over since the page opened (dev / tests)
    this.landWarm = false;     // the field view asked for the landing sounds ahead while they could not be fetched (warmLandings)
    this.voiceGate = new VoiceGate();
    this.voiceNode = null;    // { src, gain, url, token } of the line on air
    this.voiceToken = 0;
    this.bondCueNode = null;
    this.bondCueToken = 0;
    this.bondCueScope = null;
    this.voiceOverrides = {};
    this.voiceLang = 'cn';    // settings 语音语言: cn | jp | en | kr (VOICE_TREES; a missing line falls back to audio.voice)
    this.voiceNative = false; // settings 本土语言: an operator with an own-language dub speaks it unless their own pick wins
    // 时装语音 (#733): what decides the outfit a battle unit speaks in — the seats' latest public choices (playerId →
    // { charId: skinKey }, setSkinPlayers), this page's player (setMe) and 显示其他玩家的皮肤 (setOtherSkins): wornSkinKey
    this.playerSkins = new Map();
    this.myId = null;
    this.otherSkins = true;
    this.startVoiceDone = false; // 行动出发 of this field (the first operator deployed says it)
    this.uiVoices = 0;
    this.wantBgm = null;      // desired key (kept while locked)
    this.lastBgmKey = null;   // the key the screen asked for last (refreshBgm); 联防 stays 'unite' so a late manifest remaps
    this.season = null;       // audio.seasons key (installAudio's seasonOf): a season, or a version id that has its own table. null ⇒ the top-level tracks
    this.combatTrack = null;  // the round's combatTrackFor index, remembered so a late manifest can remap 联防
    this.bgm = null;          // { key, loopUrl, nodes: [{src, gain}], gain }
    this.bgmToken = 0;
    this.bgmStarting = null;  // { url, token } of the loop _startBgm is loading (kept by _trimBuffers while the token holds)
    this.lobbyTrack = null;   // 自定义大厅音乐: { id, read } of the player's own file (setLobbyTrack), else null
    this.onLobbyTrackFailed = null; // called when that file would not decode (the official track plays instead)
    this.units = new Map();   // battle unit id → defId
    this.pendingSkill = new Map(); // unit id → the 'skill' tuple that arrived before the unit was known (see _track)
    this.lastAttacker = new Map(); // target id → { def, at, skillIndex, skillActive } of the hostile attack aimed at it (its impact sound,
                                   // including the running skill's own `hits` — 赤刃明霄陈 S3's slash)
    this.consumed = new Set();     // summons used up by their own effect (香槟炸弹 exploded): no death sound
    this.installed = false;
    this._unlock = this._unlock.bind(this);
    this._onVis = this._onVis.bind(this);
  }

  /** Attach gesture unlock + visibility handling. Idempotent. */
  install() {
    if (this.installed || !this.win) return;
    this.installed = true;
    try {
      for (const ev of UNLOCK_EVENTS) this.win.addEventListener(ev, this._unlock, { capture: true, passive: true });
      this.win.document?.addEventListener?.('visibilitychange', this._onVis);
      // iOS / iPadOS: a phone call, Siri or another app puts the context into 'interrupted'; coming back to the page
      // (pageshow / focus) resumes it (plus the next gesture, below)
      this.win.addEventListener?.('pageshow', this._onVis);
      this.win.addEventListener?.('focus', this._onVis);
    } catch { /* ignore */ }
  }

  get unlocked() { return !!this.ctx; }

  /**
   * First user gesture: create the context. The gesture listeners stay until the context actually runs — iOS Safari
   * only counts touchend / click (not pointerdown / touchstart) as activation, so a context created on pointerdown can
   * stay 'suspended' until the finger lifts. A 1-sample silent buffer is played inside the gesture (older WebKit only
   * unlocks output after something was started in a gesture).
   */
  _unlock() {
    if (this.ctx) {
      const st = this.ctx.state;
      if (st === 'running') { this._dropUnlock(); return; }
      if (!this.win?.document?.hidden) {
        this._primeOutput();
        const p = this.ctx.resume?.();
        if (p && typeof p.then === 'function') p.then(() => { if (this.ctx?.state === 'running') this._dropUnlock(); }, () => {});
      }
      return;
    }
    try {
      const AC = this.win?.AudioContext || this.win?.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.voiceGain = this.ctx.createGain();
      this.bgmGain.connect(this.master);
      this.sfxGain.connect(this.master);
      this.voiceGain.connect(this.master);
      this.master.connect(this.ctx.destination);
      // iOS / iPadOS: a call, Siri or another app's audio moves a running context to 'interrupted' (or 'suspended');
      // a resume without a gesture may then be refused — listen for the next gesture again (dropped once it runs)
      try {
        this.ctx.addEventListener?.('statechange', () => {
          const s = this.ctx?.state;
          if (s && s !== 'running' && s !== 'closed' && !this.win?.document?.hidden) this._armUnlock();
        });
      } catch { /* ignore */ }
      this._applyVolumes();
      this._primeOutput();
      if (this.landWarm) this.warmLandings();
      if (this.ctx.state === 'running') this._dropUnlock();
      else {
        const p = this.ctx.resume?.();
        if (p && typeof p.then === 'function') p.then(() => { if (this.ctx?.state === 'running') this._dropUnlock(); }, () => {});
      }
      if (this.wantBgm) { const k = this.wantBgm; this.wantBgm = null; this.playBgm(k); }
    } catch (err) {
      this._warn('ctx', err);
      this.ctx = null;
    }
  }

  /** (Re-)attach the gesture listeners after the context stopped running while visible (see _unlock / _onVis). */
  _armUnlock() {
    if (!this._unlockDropped || !this.win) return;
    this._unlockDropped = false;
    try { for (const ev of UNLOCK_EVENTS) this.win.addEventListener(ev, this._unlock, { capture: true, passive: true }); } catch { /* ignore */ }
  }

  /** Remove the first-gesture listeners (the context runs). */
  _dropUnlock() {
    if (this._unlockDropped || !this.win) return;
    this._unlockDropped = true;
    try { for (const ev of UNLOCK_EVENTS) this.win.removeEventListener(ev, this._unlock, { capture: true }); } catch { /* ignore */ }
  }

  /** Start a silent 1-sample buffer (inside a user gesture: unlocks output on older WebKit). */
  _primeOutput() {
    try {
      const c = this.ctx;
      if (!c || typeof c.createBuffer !== 'function') return;
      const src = c.createBufferSource();
      src.buffer = c.createBuffer(1, 1, c.sampleRate || 44100);
      src.connect(c.destination);
      src.start ? src.start(0) : src.noteOn?.(0);
    } catch { /* ignore */ }
  }

  _onVis() {
    try {
      if (!this.ctx) return;
      if (this.win?.document?.hidden) this.ctx.suspend().catch(() => {});
      else if (this.ctx.state !== 'running') {
        // back on the page: resume, and keep a gesture ready in case the browser wants one first (iOS after a call)
        this._armUnlock();
        this.ctx.resume().then(() => { if (this.ctx?.state === 'running') this._dropUnlock(); }, () => {});
      }
    } catch { /* ignore */ }
  }

  _warn(key, err) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    try { console.warn(`[audio] ${key} unavailable`, err?.message || err || ''); } catch { /* ignore */ }
  }

  /**
   * Set channel volumes (0..1) and mute.
   * @param {{ bgm?: number, sfx?: number, voice?: number, muted?: boolean }} v
   */
  setVolumes(v) {
    const n = (x, d) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);
    const wasSilent = this.bgmSilent;
    this.volumes = {
      bgm: n(v?.bgm, this.volumes.bgm),
      sfx: n(v?.sfx, this.volumes.sfx),
      voice: n(v?.voice, this.volumes.voice),
      muted: typeof v?.muted === 'boolean' ? v.muted : this.volumes.muted,
    };
    this._applyVolumes();
    if (this.volumes.muted || this.volumes.sfx <= 0) this.stopBondCue();
    // the music became audible again: download and start the track the screen wants now (none was fetched meanwhile)
    if (wasSilent && !this.bgmSilent && this.ctx && this.wantBgm) { const k = this.wantBgm; this.wantBgm = null; this.playBgm(k); }
    if (this.landWarm && this.ctx && !this.volumes.muted && this.volumes.sfx > 0) this.warmLandings();
  }

  /** Is the music silent — muted, or the BGM volume at 0? Then no BGM is downloaded (playBgm). */
  get bgmSilent() { return this.volumes.muted || this.volumes.bgm <= 0; }

  /**
   * The voice dub (settings 语音语言): a VOICE_LANGS value plays that tree (voiceLine), anything else `audio.voice`
   * (中文, the default). The line on air finishes in its own dub; the next one follows the setting. A per-operator
   * override (the second argument, settings.voiceOverrides) wins when this server has that tree (voiceLangFor).
   * Changing the global language does not clear those overrides.
   * @param {string} lang
   * @param {Record<string, string>} [overrides]
   */
  setVoiceLang(lang, overrides = this.voiceOverrides) {
    this.voiceLang = VOICE_LANGS.includes(lang) ? lang : 'cn';
    this.voiceOverrides = sanitizeVoiceOverrides(overrides);
  }

  /**
   * The settings' 本土语言 switch: an operator with an own-language dub (`audio.voiceNative`) speaks it instead of
   * the global dub; the operator's own pick still wins (voiceLangFor).
   * @param {boolean} on
   */
  setVoiceNative(on) {
    this.voiceNative = on === true;
  }

  /**
   * 时装语音 (#733): the seats' public outfit choices — `m.public.players` (`[{ playerId, skins? }]`; an omitted map
   * clears that seat's), as render/app.js `setSkins` takes them. A battle unit's lines follow its owner's latest choice
   * (wornSkinKey), the way its model does. installAudio feeds it from the store.
   * @param {Array<{ playerId?: string, skins?: Record<string, string> }>|null|undefined} players
   */
  setSkinPlayers(players) {
    this.playerSkins = new Map();
    for (const p of Array.isArray(players) ? players : []) {
      if (p && typeof p.playerId === 'string' && p.playerId) this.playerSkins.set(p.playerId, p.skins && typeof p.skins === 'object' ? p.skins : {});
    }
  }

  /** This page's player (`me.playerId`): whose units are "own" for 显示其他玩家的皮肤 (#733; render/app.js setMe). */
  setMe(playerId) {
    this.myId = typeof playerId === 'string' && playerId ? playerId : null;
  }

  /** 设置「显示其他玩家的皮肤」 (default on): off, another seat's unit speaks in the operator's own voice, as it is drawn. */
  setOtherSkins(on) {
    this.otherSkins = on !== false;
  }

  /**
   * The outfit a tracked battle unit speaks in, as voice() takes it: `{ skinKey, skinCharId }` (wornSkinKey: its seat's
   * choice in this view; `skinCharId` the operator whose `skins` hold it), or {} for none.
   * @param {any} u a tracked unit (_track)
   */
  _unitOutfit(u) {
    const skinKey = wornSkinKey(u, { playerSkins: this.playerSkins, myId: this.myId, otherSkins: this.otherSkins });
    return skinKey ? { skinKey, skinCharId: u.body } : {};
  }

  /** The dub `charId` speaks now (voiceLangFor), given the manifest this manager reads. */
  _voiceLangOf(charId) {
    return voiceLangFor(charId, this.voiceLang, this.voiceOverrides, { native: this.voiceNative, audio: this.getManifest()?.audio });
  }

  _applyVolumes() {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      this.master.gain.setTargetAtTime(this.volumes.muted ? 0 : 1, t, 0.03);
      // perceptual curve
      this.bgmGain.gain.setTargetAtTime(this.volumes.bgm ** 2 * 0.55, t, 0.05);
      this.sfxGain.gain.setTargetAtTime(this.volumes.sfx ** 2 * 0.9, t, 0.03);
      // no 0.9: a voice line is already mastered as loud as the rest of the official mix (settings 干员语音 tunes it)
      this.voiceGain.gain.setTargetAtTime(this.volumes.voice ** 2, t, 0.03);
    } catch { /* ignore */ }
  }

  /** A sound did not load: tell `onFailed` (a cosmetic plugin's file falls back) and remember that it did. */
  _failed(url) {
    try { if (this.onFailed?.(url)) { this.fellBack.add(url); return true; } } catch { /* ignore */ }
    return false;
  }

  /** Fetch + decode (cached, LRU). Resolves null on failure. */
  _buffer(url) {
    if (!this.ctx || typeof url !== 'string' || !url) return Promise.resolve(null);
    const hit = this.buffers.get(url);
    if (hit) {
      this.buffers.delete(url);
      this.buffers.set(url, hit);
      return hit;
    }
    const p = (async () => {
      try {
        let ab;
        if (url.startsWith(LOCAL_BGM)) {
          // 自定义大厅音乐: the bytes of the player's own file (setLobbyTrack), never a request
          const own = this.lobbyTrack;
          if (!own || url !== LOCAL_BGM + own.id) return null;
          ab = await own.read();
        } else {
          // Extension-less URL first so download managers leave the BGM alone; a host without /media/ still works.
          const media = mediaUrl(url);
          let res = await fetch(media);
          if (media !== url && !isAudioResponse(res)) {
            // Drop the unusable response (404, or a 200 that is really index.html) before trying the original URL.
            try { await res.body?.cancel?.(); } catch { /* the fallback request matters more than draining this one */ }
            res = await fetch(url);
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          ab = await res.arrayBuffer();
        }
        const buf = await this.decodeBytes(ab);
        if (!buf && !url.startsWith(LOCAL_BGM)) this._failed(url);
        return buf;
      } catch (err) {
        this._warn(url, err);
        if (!url.startsWith(LOCAL_BGM)) this._failed(url);
        return null;
      }
    })();
    this.buffers.set(url, p);
    p.then((buf) => {
      // a decode that finishes after its entry left the cache (evicted while loading, or the player's own track
      // replaced or switched off meanwhile — setLobbyTrack) records nothing: bufBytes only ever counts entries of
      // `buffers`, so the budget of _trimBuffers can never keep a size it has no entry to evict (#814 review)
      if (!buf || this.buffers.get(url) !== p) return;
      try {
        this.bufBytes.set(url, pcmBytes(buf));
        this._trimBuffers();
      } catch { /* ignore */ }
    }, () => {});
    this._trimBuffers();
    return p;
  }

  /**
   * Decode audio bytes in this manager's context (null before the first gesture, or when the bytes do not decode).
   * ui/lobbyMedia.js checks the player's own music with it, and hands the result to setLobbyTrack (no second decode).
   * @param {ArrayBuffer} ab @returns {Promise<AudioBuffer|null>}
   */
  decodeBytes(ab) {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const r = ctx.decodeAudioData(ab, resolve, () => resolve(null));
        if (r && typeof r.then === 'function') r.then(resolve, () => resolve(null));
      } catch { resolve(null); }
    });
  }

  /** The loops the music needs now: the playing one, and the one being started (the latest playBgm's). */
  _bgmInUse() {
    const urls = new Set();
    if (this.bgm?.loopUrl) urls.add(this.bgm.loopUrl);
    if (this.bgmStarting && this.bgmStarting.token === this.bgmToken) urls.add(this.bgmStarting.url);
    return urls;
  }

  /**
   * Evict least-recently-used buffers until both the entry count and the decoded-PCM budget hold. The count alone is
   * not enough once voice lines are in the cache: 180 of them are ~100 MB of PCM (a voice decodes to 0.4–1.3 MB).
   * The loop that plays or is being started is never evicted. It counts, but the other sounds always keep at least half
   * the budget: one track alone can be past it (the official 190.9 s m_bat_kazimierz2_2_loop is ~73 MB of PCM at
   * 48 kHz stereo, the player's own lobby music up to ~140 MB), and before, such a track flushed every sound and then
   * itself on each start, as `bgm` is still null while it loads (#814 review) [ASSUMED: the half]. Over the budget,
   * idle tracks (BIG_BUFFER) leave first, then the LRU walk.
   */
  _trimBuffers() {
    const keep = this._bgmInUse();
    let bytes = 0;
    let kept = 0;
    for (const [url, n] of [...this.bufBytes]) {
      if (!this.buffers.has(url)) { this.bufBytes.delete(url); continue; } // never a size without its entry (see _buffer)
      if (keep.has(url)) kept += n; else bytes += n;
    }
    const maxBytes = this.maxBufferBytes;
    const maxEntries = this.maxBuffers;
    const bigBuffer = maxBytes / 4;
    const limit = Math.max(maxBytes - kept, maxBytes / 2);
    if (this.buffers.size <= maxEntries && bytes <= limit) return;
    const drop = (url) => {
      bytes -= this.bufBytes.get(url) || 0;
      this.buffers.delete(url);
      this.bufBytes.delete(url);
    };
    if (bytes > limit) {
      for (const url of [...this.buffers.keys()]) {
        if (bytes <= limit) break;
        if (!keep.has(url) && (this.bufBytes.get(url) || 0) > bigBuffer) drop(url);
      }
    }
    for (const url of [...this.buffers.keys()]) {
      if (this.buffers.size <= maxEntries && bytes <= limit) break;
      // never evict the music in use (a voice keeps its own reference to its buffer)
      if (!keep.has(url)) drop(url);
    }
  }

  /** Preload a list of URLs (e.g. UI SFX) once unlocked. */
  preload(urls) {
    if (!this.ctx) return;
    for (const u of Array.isArray(urls) ? urls : []) this._buffer(u);
  }

  // ---- BGM ------------------------------------------------------------------------------------------------

  /**
   * Switch BGM (null stops). Same loop URL ⇒ no restart. Before the first gesture, or while the music is silent
   * (`bgmSilent`), the key is only remembered (`wantBgm`) and nothing is downloaded; a different track that is still
   * playing stops. `_unlock` / `setVolumes` start the remembered track once it can be heard.
   * @param {string|null} key see bgmKeyFor
   */
  playBgm(key) {
    try {
      this.lastBgmKey = key;
      // [ASSUMED] 联防 with unite: null plays this round's 开战 key. Remember the screen key so refreshBgm remaps again
      // once the manifest arrives (installAudio runs before data.load('assets')).
      const playKey = playingKey(key, this.getManifest(), this.season, this.combatTrack);
      if (!this.ctx) { this.wantBgm = key; return; }
      if (this.bgmSilent) {
        this.wantBgm = key;
        const silentTrack = this._bgmTrack(playKey);
        if (this.bgm && silentTrack && this.bgm.loopUrl === silentTrack.loop) { this.bgm.key = playKey; return; }
        ++this.bgmToken; // a start still waiting for its download stays silent too
        this._fadeOutBgm();
        return;
      }
      this.wantBgm = null;
      const track = this._bgmTrack(playKey);
      if (this.bgm && track && this.bgm.loopUrl === track.loop) { this.bgm.key = playKey; return; }
      if (!track && !this.bgm) return;
      const token = ++this.bgmToken;
      this._fadeOutBgm();
      if (!track) return;
      this._startBgm(playKey, track, token);
    } catch (err) { this._warn('bgm', err); }
  }

  /**
   * The season whose `audio.seasons` table the next track uses. A change with the same screen key switches the file;
   * the same loop URL keeps playing (playBgm). `replay: false` only stores it (installAudio plays the screen key itself).
   * @param {unknown} season
   * @param {{ replay?: boolean }} [opts]
   */
  setSeason(season, opts) {
    const next = typeof season === 'string' && season ? season : null;
    if (next === this.season) return;
    this.season = next;
    if (opts?.replay !== false && this.lastBgmKey != null) this.playBgm(this.lastBgmKey);
  }

  /**
   * The manifest changed under the music (a cosmetic plugin switched on or off, a room's set arriving, a file that fell
   * back — main.js): the screen's track again — playBgm keeps the same loop playing and starts another one.
   */
  refreshBgm() {
    if (this.lastBgmKey != null) this.playBgm(this.lastBgmKey);
  }

  /**
   * 自定义大厅音乐 (ui/lobbyMedia.js): the player's own file in place of the lobby's track, wherever bgmKeyFor answers
   * 'lobby' (title, lobby, room, briefing, draft, 协议启动, result) — through the same BGM gain, fades and volume. `own` = { id, read }
   * (`read` resolves the file's bytes, decoded here: nothing is fetched), or null for the manifest's track again. The
   * screen's track changes at once. `decoded`: the AudioBuffer the file's check already made in this context
   * (decodeBytes), cached as the track instead of a second decode; like any idle track it leaves the cache first when
   * no lobby screen plays it (_trimBuffers).
   * @param {{ id: string, read: () => Promise<ArrayBuffer>, decoded?: AudioBuffer | null } | null} own
   */
  setLobbyTrack(own) {
    const prev = this.lobbyTrack;
    this.lobbyTrack = own && typeof own.read === 'function' && own.id ? { id: String(own.id), read: own.read } : null;
    if (prev && prev.id !== this.lobbyTrack?.id) { this.buffers.delete(LOCAL_BGM + prev.id); this.bufBytes.delete(LOCAL_BGM + prev.id); }
    const url = this.lobbyTrack ? LOCAL_BGM + this.lobbyTrack.id : null;
    if (url && own.decoded && this.ctx && !this.buffers.has(url) && pcmBytes(own.decoded) > 0) {
      this.buffers.set(url, Promise.resolve(own.decoded));
      this.bufBytes.set(url, pcmBytes(own.decoded));
    }
    this.refreshBgm();
    this._trimBuffers();
  }

  /** The track of a BGM key: the player's own lobby music (setLobbyTrack), else the manifest's (resolveBgm). */
  _bgmTrack(key) {
    if (key === 'lobby' && this.lobbyTrack) return { intro: null, loop: LOCAL_BGM + this.lobbyTrack.id };
    return resolveBgm(this.getManifest(), key, this.season);
  }

  async _startBgm(key, track, token) {
    // kept by _trimBuffers while it loads (before the first await: a cache miss below trims at once)
    this.bgmStarting = { url: track.loop, token };
    const [intro, loop] = await Promise.all([track.intro ? this._buffer(track.intro) : null, this._buffer(track.loop)]);
    if (token !== this.bgmToken || !this.ctx) return;
    // the player's own lobby track that would not load (its file gone or no longer decodable): the official track, and
    // ui/lobbyMedia.js is told (onLobbyTrackFailed) so the switch shows it off
    if (!loop && this.lobbyTrack && track.loop === LOCAL_BGM + this.lobbyTrack.id) {
      this.buffers.delete(track.loop);
      this.lobbyTrack = null;
      try { this.onLobbyTrackFailed?.(); } catch { /* ignore */ }
      const official = this._bgmTrack(key);
      if (official) this._startBgm(key, official, token);
      return;
    }
    // a cosmetic plugin's track that would not load: the track the manifest names now (its entry fell back)
    if ((!loop && this.fellBack.has(track.loop)) || (track.intro && !intro && this.fellBack.has(track.intro))) {
      const again = this._bgmTrack(key);
      if (again && (again.loop !== track.loop || again.intro !== track.intro)) { this._startBgm(key, again, token); return; }
    }
    if (!loop) return;
    try {
      const ctx = this.ctx;
      const gain = ctx.createGain();
      gain.connect(this.bgmGain);
      const t0 = ctx.currentTime + 0.05;
      gain.gain.setValueAtTime(0, t0);
      gain.gain.linearRampToValueAtTime(1, t0 + FADE_S);
      const nodes = [];
      let loopAt = t0;
      if (intro) {
        const s = ctx.createBufferSource();
        s.buffer = intro;
        const g = ctx.createGain();
        s.connect(g); g.connect(gain);
        s.start(t0);
        const end = t0 + intro.duration;
        const xf = Math.min(XFADE_S, intro.duration / 2);
        g.gain.setValueAtTime(1, Math.max(t0, end - xf));
        g.gain.linearRampToValueAtTime(0, end);
        nodes.push({ src: s, gain: g });
        loopAt = end - xf;
      }
      const s = ctx.createBufferSource();
      s.buffer = loop;
      s.loop = true;
      const g = ctx.createGain();
      s.connect(g); g.connect(gain);
      if (intro) {
        g.gain.setValueAtTime(0, loopAt);
        g.gain.linearRampToValueAtTime(1, loopAt + Math.min(XFADE_S, intro.duration / 2));
      }
      s.start(loopAt);
      nodes.push({ src: s, gain: g });
      this.bgm = { key, loopUrl: track.loop, nodes, gain };
    } catch (err) { this._warn('bgm-start', err); }
  }

  _fadeOutBgm() {
    const cur = this.bgm;
    this.bgm = null;
    if (!cur || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(0, t + FADE_S);
      for (const n of cur.nodes) { try { n.src.stop(t + FADE_S + 0.05); } catch { /* ignore */ } }
      setTimeout(() => { try { cur.gain.disconnect(); } catch { /* ignore */ } }, (FADE_S + 0.3) * 1000);
    } catch { /* ignore */ }
  }

  // ---- SFX ------------------------------------------------------------------------------------------------

  /**
   * True while a cue of `scope` started less than `ms` ago. One preparation update can both add layers (m.layer → layerGain)
   * and raise the active-bond count (screens/game.js): the second trigger of that same update keeps the playing cue
   * instead of cutting it off and starting it again. A later gain still replaces the cue at once (no cooldown).
   */
  bondCueRecent(scope, ms = 400) {
    if (this.bondCueScope !== scope || typeof performance === 'undefined') return false;
    return performance.now() - (this.bondCueAt || 0) < ms;
  }

  /** The official ADD_BOND bank has maxSoundAllowed=1 / popOldest=true. No extra cooldown. */
  stopBondCue(scope = null) {
    if (scope && this.bondCueScope !== scope) return;
    this.bondCueToken++;
    this.bondCueScope = null;
    const cur = this.bondCueNode;
    this.bondCueNode = null;
    if (!cur) return;
    try { cur.src.stop(); } catch { /* already ended */ }
    cur.end();
  }

  /**
   * @param {string} url @param {number} volume @param {string} [scope]
   * @param {(() => unknown) | null} [again] the cue's URL picked from the manifest again — played instead once when this
   *   one was a cosmetic plugin's file that would not load (its entry fell back: see the header), like _play's
   */
  _playBondCue(url, volume, scope = 'prep', again = null) {
    this.stopBondCue();
    const token = this.bondCueToken, ctx = this.ctx;
    if (!ctx || !url || this.volumes.muted || this.volumes.sfx <= 0) return;
    this.bondCueScope = scope;
    this.bondCueAt = typeof performance !== 'undefined' ? performance.now() : 0;
    this._buffer(url).then((buf) => {
      if (!buf && again && this.fellBack.has(url) && token === this.bondCueToken && ctx === this.ctx) {
        const next = again();
        if (typeof next === 'string' && next !== url) this._playBondCue(next, volume, scope);
        return;
      }
      if (!buf || token !== this.bondCueToken || ctx !== this.ctx || this.volumes.muted || this.volumes.sfx <= 0) return;
      let src, gain;
      const end = () => {
        try { src?.disconnect(); gain?.disconnect(); } catch { /* ignore */ }
        if (this.bondCueNode?.src === src) this.bondCueNode = null;
      };
      try {
        src = ctx.createBufferSource(); gain = ctx.createGain();
        src.buffer = buf;
        gain.gain.value = Math.max(0, Math.min(1.5, volume));
        src.connect(gain); gain.connect(this.sfxGain);
        src.onended = end;
        this.bondCueNode = { src, gain, end };
        src.start();
      } catch { end(); }
    }, () => {});
  }

  /** One cue per real gain, including several layers at once or an inactive bond. */
  layerGain(bondId, add, scope = 'prep') {
    if (typeof bondId === 'string' && bondId && Number.isFinite(add) && add > 0) this.sfx('bondUp', { volume: 0.7, scope });
  }

  /**
   * @param {string} url
   * @param {{ volume?: number, rate?: number, limited?: boolean, unitKey?: string | null, again?: (() => unknown) | null, pool?: any, isCurrent?: (() => boolean) | null }} [o]
   *   again: the sound's URL picked from the manifest again — played instead once when this one was a cosmetic plugin's
   *   file that would not load (its entry fell back: see the header); isCurrent: an optional owner lifetime guard for a
   *   one-shot whose request may finish after the state that requested it has changed
   */
  _play(url, { volume = 1, rate = 1, limited = false, unitKey = null, again = null, pool = null, isCurrent = null } = {}) {
    const current = () => {
      try { return typeof isCurrent !== 'function' || isCurrent() !== false; } catch { return false; }
    };
    if (!this.ctx || !url || !current() || this.volumes.muted || this.volumes.sfx <= 0) return;
    if (limited && pool) { this._playPool(url, { volume, unitKey, again, pool }); return; }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (limited) { if (!this.limiter.tryAcquire(now, unitKey, url)) return; }
    else if (this.uiVoices >= 12) return;
    else this.uiVoices += 1;
    const release = () => { if (limited) this.limiter.release(url); else this.uiVoices = Math.max(0, this.uiVoices - 1); };
    const fieldToken = this.poolFieldToken;
    this._buffer(url).then((buf) => {
      if (!current()) { release(); return; }
      // Generic battle cues share the pools' field lifetime, including a late plugin failure's fallback.
      if (limited && fieldToken !== this.poolFieldToken) { release(); return; }
      if (!buf && again && this.fellBack.has(url)) {
        release();
        const next = again();
        if (current() && typeof next === 'string' && next !== url) this._play(next, { volume, rate, limited, unitKey, isCurrent });
        return;
      }
      if (!buf || !this.ctx) { release(); return; }
      try {
        const s = this.ctx.createBufferSource();
        s.buffer = buf;
        s.playbackRate.value = rate;
        const g = this.ctx.createGain();
        g.gain.value = Math.max(0, Math.min(1.5, volume));
        s.connect(g); g.connect(this.sfxGain);
        let done = false;
        const end = () => { if (!done) { done = true; release(); try { g.disconnect(); } catch { /* ignore */ } } };
        s.onended = end;
        setTimeout(end, (buf.duration / rate) * 1000 + 250); // safety if onended never fires
        s.start();
      } catch { release(); }
    }, release);
  }

  /**
   * Official attack/hit pool (#680, audio_data.json soundFXBanks). Decode and delay are bounded separately from
   * playing voices: admission/takeover happens only when playback is due, so a sustained stream cannot keep
   * replacing sources before any start. [ASSUMED] Pending caps/coalescing/expiry, audio-clock due admission and
   * field-owned cancellation are web-client scheduling guards (review #680).
   */
  _playPool(url, { volume, unitKey, again, pool }) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let load = this.poolLoads.get(url);
    const key = `${pool.id}:${unitKey ?? ''}`;
    const previous = load?.get(key);
    if (previous) { this._dropPoolRequest(previous); load.delete(key); }
    if (this.poolRequests.size >= POOL_PENDING_MAX || (!load && this.poolLoads.size >= POOL_PENDING_MAX)) return;
    const req = { url, volume, unitKey, again, pool, ctx: this.ctx, token: this.poolFieldToken, at: now, timer: null };
    this.poolRequests.add(req);
    if (load) { load.set(key, req); return; }
    load = new Map([[key, req]]);
    this.poolLoads.set(url, load);
    try {
      this._buffer(url).then(buf => this._poolDecoded(url, load, buf), () => this._poolDecoded(url, load, null));
    } catch { this._poolDecoded(url, load, null); }
  }

  _poolRequestCurrent(req) {
    return this.poolRequests.has(req) && req.token === this.poolFieldToken && req.ctx === this.ctx
      && !this.volumes.muted && this.volumes.sfx > 0;
  }

  _dropPoolRequest(req) {
    clearTimeout(req.timer);
    this.poolRequests.delete(req);
  }

  _poolDecoded(url, load, buf) {
    this.poolLoads.delete(url);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const req of load.values()) {
      if (!this._poolRequestCurrent(req) || now - req.at > POOL_DECODE_MAX_MS) { this._dropPoolRequest(req); continue; }
      if (!buf) {
        this._dropPoolRequest(req);
        const next = req.again && this.fellBack.has(url) ? req.again() : null;
        if (typeof next === 'string' && next !== url) this._play(next, { volume: req.volume, limited: true, unitKey: req.unitKey, pool: req.pool });
        continue;
      }
      const path = unhashedUrl(url).replace(/^\/assets\/audio\/sfx\//, '');
      const sound = req.pool.sounds?.[path];
      const delay = Math.max(0, sound?.delay || 0);
      const due = req.ctx.currentTime + delay;
      const ready = () => {
        if (!this._poolRequestCurrent(req)) { this._dropPoolRequest(req); return; }
        // Wall timers also run while AudioContext is suspended. Keep the file's delay on the audio clock.
        const remaining = due - req.ctx.currentTime;
        if (remaining > 1e-6) {
          req.timer = setTimeout(ready, Math.max(10, remaining * 1000));
          return;
        }
        this._dropPoolRequest(req);
        this._startPool(req, buf, sound);
      };
      ready();
    }
    load.clear();
  }

  /** Admit only playing instances. A zero official cap is unlimited within the remake's global budget. */
  _startPool({ ctx, url, volume, unitKey, pool }, buf, sound) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this.limiter.gapsAllow(now, unitKey, url)) return;
    const voices = this.poolVoices.get(pool.id) || [];
    const limit = pool.maxSoundAllowed > 0 ? pool.maxSoundAllowed : Infinity;
    const oldest = voices.length >= limit ? voices[0] : null;
    if (oldest && !pool.popOldest) return;
    if (!oldest && this.limiter.active >= this.limiter.maxVoices) return;
    const lo = sound?.minPitch > 0 ? sound.minPitch : 1;
    const hi = sound?.maxPitch >= lo ? sound.maxPitch : lo;
    // [ASSUMED] Uniform draw within the played file's official range; absent cosmetic files use pitch 1 / delay 0.
    const rate = lo + (hi - lo) * Math.max(0, Math.min(1, this.random()));
    let src, gain, timer, acquired = false, done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (acquired) {
        this.limiter.release(url);
        const index = voices.indexOf(voice);
        if (index >= 0) voices.splice(index, 1);
        if (!voices.length) this.poolVoices.delete(pool.id);
      }
      try { src?.disconnect(); gain?.disconnect(); } catch { /* ignore */ }
    };
    const voice = { stop: () => { try { src?.stop(); } catch { /* already ended */ } end(); } };
    try {
      src = ctx.createBufferSource(); gain = ctx.createGain();
      src.buffer = buf; src.playbackRate.value = rate;
      gain.gain.value = Math.max(0, Math.min(1.5, volume));
      src.connect(gain); gain.connect(this.sfxGain);
      if (oldest) oldest.stop();
      acquired = this.limiter.tryAcquire(now, unitKey, url, Infinity);
      if (!acquired) { end(); return; }
      voices.push(voice); this.poolVoices.set(pool.id, voices);
      src.onended = end;
      src.start(ctx.currentTime);
      timer = setTimeout(end, buf.duration / rate * 1000 + 250);
    } catch { end(); }
  }

  /** Field replacement, battle exit and screen cleanup invalidate downloads/delays and stop every playing pool source. */
  stopPoolSounds() {
    this.poolFieldToken++;
    for (const req of this.poolRequests) this._dropPoolRequest(req);
    // Keep empty loads subscribed: clearing this map would attach more handlers to the same stalled promise next field.
    for (const load of this.poolLoads.values()) load.clear();
    for (const voices of this.poolVoices.values()) for (const voice of [...voices]) voice.stop();
  }

  /** End the field's sounds, including operator lines and prep landings still loading. UI/BGM/bond cues are separate. */
  stopFieldSounds() {
    this.stopPoolSounds();
    this._stopVoice();
    for (const voice of [...this.landVoices]) this._stopLanding(voice);
  }

  /**
   * UI sound by name (sfx.ui keys). Unknown names are ignored.
   * @param {string} name
   * @param {{ volume?: number, scope?: string, isCurrent?: (() => boolean) | null }} [o]
   */
  sfx(name, o = {}) {
    try {
      const pick = () => this.getManifest()?.audio?.sfx?.ui?.[name];
      const url = pick();
      if (typeof url === 'string') {
        if (name === 'bondUp') this._playBondCue(url, o.volume ?? 0.9, o.scope, pick);
        else this._play(url, { volume: o.volume ?? 0.9, again: pick, isCurrent: o.isCurrent });
      }
    } catch { /* ignore */ }
  }

  /** Battle sound by name (sfx.battle keys), limited like unit sounds. */
  battle(name, o = {}) {
    try {
      const pick = () => this.getManifest()?.audio?.sfx?.battle?.[name];
      const url = pick();
      if (typeof url === 'string') this._play(url, { volume: o.volume ?? 0.7, limited: true, unitKey: o.unitKey ?? `b:${name}`, again: pick });
    } catch { /* ignore */ }
  }

  /**
   * Per-unit sound (attack/hit/skill/die/born), throttled.
   * @param {string} defId charId/tokenId/enemyId (or chess id — mapped via its spine/char id by the caller)
   * @param {'attack'|'hit'|'skill'|'die'|'born'} kind
   * @param {number|string} unitId battle unit id (cooldown key)
   * @param {number} [skillIndex] the unit's equipped skill slot (0-based)
   * @param {boolean} [skillActive] whether that skill runs right now (`attacks` / `hits` need it, see header)
   * @returns {boolean} whether a unit-specific sound exists
   */
  unit(defId, kind, unitId, skillIndex, skillActive = false) {
    try {
      const pick = () => {
        const u = this.getManifest()?.audio?.sfx?.units?.[defId];
        // DESIGN §16: the equipped skill's own ON_SKILL_START sound (`skills[index]`) when the manifest has it
        const own = kind === 'skill' && Number.isInteger(skillIndex) && u?.skills ? u.skills[skillIndex] : null;
        // the running skill's own swing / impact (header); only while it runs — otherwise 能天使 S2's file would ring
        // on every normal attack of hers (exactly what normalAttackSfx keeps out). 赤刃明霄陈 S3: `attacks[2]` = the S3
        // swing, `hits[2]` = the S3 slash's impact.
        const table = kind === 'attack' ? u?.attacks : kind === 'hit' ? u?.hits : null;
        const mode = skillActive && Number.isInteger(skillIndex) && table ? table[skillIndex] : null;
        return { u, mode, url: typeof own === 'string' ? own : typeof mode === 'string' ? mode : u?.[kind] };
      };
      const { u, mode, url } = pick();
      if (typeof url !== 'string') return false;
      // a skill-mode file is fine here when it IS the running skill's (mode); the gate is for normal attacks
      if ((kind === 'attack' || kind === 'hit') && typeof mode !== 'string' && !normalAttackSfx(defId, url)) return false;
      // the official bank's mix (header): a silent roll still counts as the unit's own sound (no generic fallback)
      const mix = kind === 'skill' ? null : typeof mode === 'string'
        ? (kind === 'attack' ? u?.attackMix : u?.hitMix)?.[skillIndex] : u?.mix?.[kind];
      if (!unitSoundPlays(mix, this.random())) return true;
      const poolId = typeof mode === 'string'
        ? (kind === 'attack' ? u?.attackPools : u?.hitPools)?.[skillIndex] : u?.pools?.[kind];
      const params = this.getManifest()?.audio?.sfx?.pools?.[poolId];
      const pool = params ? { ...params, id: poolId } : null;
      this._play(url, { volume: unitGain(kind === 'attack' || kind === 'hit' ? 0.55 : 0.8, mix), limited: true, unitKey: `${unitId}:${kind}`, again: () => pick().url, pool });
      return true;
    } catch { return false; }
  }

  // ---- operator battle voice ----------------------------------------------------------------------------------

  /**
   * Play an operator's battle line (the tree voiceLangFor picks — voiceLine; a slot with several lines draws one
   * at random).
   * Every caller is a running battle's own event stream or its settlement, except 选中干员: the detail panel opening on
   * an operator the player tapped, in every phase (ui/detailPanel.js `voice`; the owner's request of 2026-10-08). The
   * line must pass VoiceGate: one at a time, a global gap, a per-unit cooldown, higher priority wins.
   * @param {string} charId e.g. 'char_263_skadi'
   * @param {'start'|'faceEnemy'|'select'|'place'|'skill1'|'skill2'|'skill3'|'skill4'|'squad'|'squadFirst'
   *   |'resultFour'|'resultThree'|'resultTwo'|'resultLose'|'gacha'} slot
   * @param {{ unitKey?: string|number|null, volume?: number, skinKey?: string|null, skinCharId?: string|null }} [o]
   *   `unitKey` = the cooldown key (a battle unit id); `skinKey` = the outfit the speaker wears (#733, DESIGN §37.330:
   *   its own seat's — the battle units' wornSkinKey, the detail panel's and the settlement's the card's / own seat's),
   *   looked up under `chars[skinCharId ?? charId].skins` (`skinCharId`: the operator the model is drawn for, when the
   *   voice bank has another id). None, or an outfit this page lacks: the operator's own lines.
   * @returns {boolean} whether such a line exists and started
   */
  voice(charId, slot, o = {}) {
    try {
      if (!this.ctx || !this.voiceGain || this.volumes.muted || this.volumes.voice <= 0) return false;
      if (typeof charId !== 'string' || typeof slot !== 'string') return false;
      const skin = typeof o.skinKey === 'string' && o.skinKey
        ? { charId: typeof o.skinCharId === 'string' && o.skinCharId ? o.skinCharId : charId, key: o.skinKey } : null;
      // the chosen dub's line (settings 语音语言), with the Chinese file of the same name as its fallback (voiceLine) —
      // in the worn outfit's recording where it has one; picked again from the manifest when an outfit file failed
      const pick = () => this._selectedVoiceLine(charId, slot, this._voiceLangOf(charId), skin);
      const line = pick();
      if (!line) return false;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const verdict = this.voiceGate.request(slot, o.unitKey ?? null, now);
      if (verdict === 'drop') return false;
      if (verdict === 'preempt') this._stopVoice();
      this.voiceGate.start(slot, o.unitKey ?? null, now);
      const token = ++this.voiceToken;
      this._playVoice(line.url, token, o.volume, line.fallback, pick);
      return true;
    } catch (err) { this._warn('voice', err); return false; }
  }

  /**
   * 试听 (the per-operator dropdown): one line of `charId` in `lang`, outside a battle — roster and DIY details are
   * no battle, so it skips VoiceGate's cooldowns and takes the voice channel over from whatever is on air.
   * [ASSUMED] (DESIGN §37.330) It plays the operator's own lines, never a worn outfit's: it previews a dub.
   * An omitted `lang` (跟随全局, or a saved choice this server does not have) uses voiceLangFor. An explicit lang
   * plays that tree, with the Chinese file of the same name when the line is missing.
   * @param {string} charId
   * @param {string} [lang] cn | jp | en | kr | native
   * @returns {boolean} whether a line exists and started
   */
  previewVoice(charId, lang) {
    try {
      if (!this.ctx || !this.voiceGain || this.volumes.muted || this.volumes.voice <= 0) return false;
      if (typeof charId !== 'string') return false;
      const slots = this.getManifest()?.audio?.voice?.[charId];
      if (!slots || typeof slots !== 'object') return false;
      const slot = ['select', 'place', 'start'].find((s) => slots[s]) || Object.keys(slots)[0];
      if (!slot) return false;
      const resolved = VOICE_PICKS.includes(lang) ? lang : this._voiceLangOf(charId);
      const line = this._selectedVoiceLine(charId, slot, resolved);
      if (!line) return false;
      this._stopVoice();
      this.voiceGate.start(slot, null, typeof performance !== 'undefined' ? performance.now() : Date.now());
      const token = ++this.voiceToken;
      this._playVoice(line.url, token, 1, line.fallback);
      return true;
    } catch (err) { this._warn('voice-preview', err); return false; }
  }

  /**
   * Fetch/decode and start one voice line through the voice channel. `fallback`: the line to play instead when this one
   * cannot be loaded (a JP file the host lacks → the Chinese file of the same name; voiceLine) — same token, same gate.
   * `again`: the slot's line picked from the manifest again — played instead (once) when this one was a cosmetic plugin's
   * file that would not load (its entry fell back: see the header).
   */
  _selectedVoiceLine(charId, slot, lang, skin = null) {
    const m = this.getManifest();
    const audio = m?.audio;
    // [ASSUMED] (DESIGN §37.330) the download choice is the operator's, the outfit's Chinese lines included although they
    // come with the plugin: Chinese only where it is selected
    const allowChinese = lang === 'cn' || downloadVoiceLanguages(voiceDownloadStore.get(), charId, audio).includes('cn');
    return voiceLine(audio, charId, slot, lang, Math.random, allowChinese, skin ? wornOutfit(m, skin.charId, skin.key) : null);
  }

  _playVoice(url, token, volume, fallback = null, again = null) {
    // `token` is the line's own `voiceToken`. Every deferred step below — the decode, a failed fetch, `onended` and the
    // safety timer — can land AFTER this line was taken over or stopped: `voiceToken` has moved on and the channel then
    // belongs to the line that replaced it. So each step re-checks its token and, when it is stale, touches NOTHING:
    // `_stopVoice` (takeover / stop) and `setFieldUnits` released the gate themselves. An unconditional release here let
    // a stale callback free the channel the NEW line had just taken, and the next line walked in on top of it (review
    // on #73).
    const failed = () => {
      if (token !== this.voiceToken) return;   // taken over / stopped meanwhile: not ours to release
      const next = again && this.fellBack.has(url) ? again() : null;
      if (next && next.url !== url && this.ctx && this.voiceGain) this._playVoice(next.url, token, volume, next.fallback);
      else if (fallback && fallback !== url && this.ctx && this.voiceGain) this._playVoice(fallback, token, volume);
      else this.voiceGate.release();
    };
    this._buffer(url).then((buf) => {
      if (token !== this.voiceToken) return;   // taken over / stopped while it decoded: not ours to release
      if (!buf) { failed(); return; }
      if (!this.ctx || !this.voiceGain) { this.voiceGate.release(); return; }
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        const gain = this.ctx.createGain();
        gain.gain.value = Math.max(0, Math.min(1.5, Number.isFinite(volume) ? volume : 1));
        src.connect(gain); gain.connect(this.voiceGain);
        const node = { src, gain, url, token };
        let done = false;
        const end = () => {
          if (done) return;
          done = true;
          // this line's own end (natural, or the safety timer): only the line that still owns the channel may free it.
          // A stale end is the takeover's leftovers — `_stopVoice` already faded it out and released the gate.
          if (token === this.voiceToken) {
            if (this.voiceNode === node) this.voiceNode = null;
            this.voiceGate.release();
          }
          try { gain.disconnect(); } catch { /* ignore */ }
        };
        src.onended = end;
        setTimeout(end, (buf.duration + 0.3) * 1000); // safety if onended never fires
        src.start();
        this.voiceNode = node;
      } catch (err) {
        this._warn('voice-play', err);
        if (token === this.voiceToken) this.voiceGate.release();
      }
    }, failed);
  }

  /** Fade the line on air out (a higher priority line is taking the channel over). */
  _stopVoice() {
    const cur = this.voiceNode;
    this.voiceNode = null;
    this.voiceToken += 1;              // a line still decoding must not start afterwards
    this.voiceGate.release();
    if (!cur || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      cur.gain.gain.cancelScheduledValues(t);
      cur.gain.gain.setValueAtTime(cur.gain.gain.value, t);
      cur.gain.gain.linearRampToValueAtTime(0, t + VOICE_XFADE_S);
      cur.src.stop(t + VOICE_XFADE_S + 0.02);
    } catch { /* ignore */ }
  }

  // ---- battle events ------------------------------------------------------------------------------------------

  /** Reset the unit map for a new field (m.field.units = UnitInfo[]). */
  setFieldUnits(units) {
    this.stopFieldSounds();
    this.stopBondCue();
    this.units.clear();
    // unit ids belong to one battle: a cast still held for a unit of the field left must not sound for a unit of the new
    // one that happens to share its id
    this.pendingSkill.clear();
    this.lastAttacker.clear();
    this.consumed.clear();
    // a new field is a new battle: the first operator deployed says 行动出发 again and no cooldown carries over
    this.startVoiceDone = false;
    this.voiceGate.reset();
    for (const u of Array.isArray(units) ? units : []) this._track(u);
  }

  _track(u) {
    if (!u || typeof u !== 'object' || u.id == null) return;
    // UnitInfo.spine is the model id (charId / tokenId / enemyId) — the key of sfx.units; kind/defId pick the
    // official class sounds (operator vs summon vs device). `skillActive` follows the ['skill', id, 1] / 0 events.
    // 时装语音 (#733): the seat that owns it, the outfit it arrived with and the operator whose `skins` hold its outfits —
    // the model's own key (render/app.js skinOf: a 自选 piece's pick, else the model id; a 补位 piece's is the stand-in's)
    this.units.set(u.id, { def: u.spine || u.defId, voice: u.voice || u.spine || u.defId, defId: u.defId ?? null, kind: u.kind ?? null, side: u.side, boss: !!u.boss,
      skillIndex: Number.isInteger(u.skillIndex) ? u.skillIndex : null, skillActive: !!u.skillActive,
      ownerId: u.ownerId ?? null, skin: typeof u.skin === 'string' && u.skin ? u.skin : null, body: u.diy?.charId || u.spine || u.defId || null });
    // a cast that arrived before this unit was known (handleBattleEvents): it sounds now, once
    const held = this.pendingSkill.get(u.id);
    if (held) {
      this.pendingSkill.delete(u.id);
      this.handleBattleEvents([held]);
    }
  }

  /** Play a resolved battle sound for a unit event, limited like unit sounds. */
  _playUnitUrl(url, unitKey, volume = 0.8) {
    if (typeof url === 'string') this._play(url, { volume, limited: true, unitKey });
  }

  /**
   * The landing sound of a prep piece that plays its Start clip again (render/units.js land(), PR #416: the round start's
   * replay of the own board, a purchase, a move onto or across the board): the sound its battle deployment makes
   * (deploySfxUrl — its own ON_UNIT_BORN sound with the bank's mix, else b_char_set / b_char_tokenset) at the same gains,
   * through the SFX channel (volume, mute) and the landing voices (_playLanding: at most LAND_VOICES at once, the oldest
   * taken over by the newest, a cooldown per piece) — every landing is heard, one after another.
   * @param {{ def?: string|null, defId?: string|null, kind?: string|null }} info the piece: its model id (the sfx.units
   *   key), its chess / token id and its kind ('op' | 'token' — the official sound class, unitSoundClass)
   * @param {string|number} key the piece (its cooldown key)
   * @returns {boolean} whether the piece has a landing sound (a silent roll of its bank still counts)
   */
  deployCue(info, key) {
    try {
      const m = this.getManifest();
      const u = { def: info?.def ?? null, defId: info?.defId ?? null, kind: info?.kind ?? null, side: 'ally' };
      const url = deploySfxUrl(m, u);
      if (!url) return false;
      const own = url === m?.audio?.sfx?.units?.[u.def]?.born;
      const mix = own ? m.audio.sfx.units[u.def].mix?.born : null;
      if (unitSoundPlays(mix, this.random())) this._playLanding(url, `land:${key}`, own ? unitGain(0.8, mix) : 0.5);
      return true;
    } catch { return false; }
  }

  /**
   * Play a landing sound in the landing voices: never dropped for want of a voice — over LAND_VOICES (any file) the oldest
   * landing, playing or still loading, gives its voice up (_stopLanding) and the new one starts; only the per-piece
   * cooldown refuses one (the same piece twice within UNIT_COOLDOWN_MS: one landing never sounds twice), checked before
   * anything is taken over. The battle limiter is not touched. Muted or at SFX volume 0, nothing happens.
   * @param {string} url
   * @param {string} unitKey the piece's cooldown key (`land:<view id>`)
   * @param {number} volume gain of this sound under the SFX channel
   */
  _playLanding(url, unitKey, volume) {
    if (!this.ctx || typeof url !== 'string' || !url || this.volumes.muted || this.volumes.sfx <= 0) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const pool = this.landLimiter;
    if (pool.cooling(now, unitKey)) return;
    while (!pool.tryAcquire(now, unitKey, url)) {
      if (!this.landVoices.length) return;   // (a full pool always holds voices; never loop on a refusal it cannot lift)
      this._stopLanding(this.landVoices[0]);
      this.landStats.stolen += 1;
    }
    const v = { url, src: null, gain: null, over: false, release: null };
    v.release = () => {
      if (v.over) return;
      v.over = true;
      pool.release(url);
      const i = this.landVoices.indexOf(v);
      if (i >= 0) this.landVoices.splice(i, 1);
    };
    this.landVoices.push(v);
    this._buffer(url).then((buf) => {
      if (v.over || !buf || !this.ctx) { v.release(); return; }   // taken over while it loaded: it never starts
      try {
        const s = this.ctx.createBufferSource();
        s.buffer = buf;
        const g = this.ctx.createGain();
        g.gain.value = Math.max(0, Math.min(1.5, volume));
        s.connect(g); g.connect(this.sfxGain);
        v.src = s; v.gain = g;
        let done = false;
        const end = () => { if (done) return; done = true; v.release(); try { g.disconnect(); } catch { /* ignore */ } };
        s.onended = end;
        setTimeout(end, (buf.duration || 0) * 1000 + 250); // safety if onended never fires
        s.start();
        this.landStats.started += 1;
      } catch { v.release(); }
    }, v.release);
  }

  /** Release a landing on takeover or field cleanup; a playing source fades out over LAND_STEAL_S. */
  _stopLanding(v) {
    v.release();
    if (!v.src || !v.gain || !this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      const g = v.gain.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(0, t + LAND_STEAL_S);
      v.src.stop(t + LAND_STEAL_S + 0.005);
    } catch { /* ignore */ }
  }

  /**
   * Fetch the generic landing sounds ahead (b_char_set / b_char_tokenset, ~30 KB together), so the round start's first
   * landings never wait for a download (a wait would bunch the chain's first sounds together). The field view asks when a
   * match screen comes up (render/app.js createFieldView); before the first gesture, or while the SFX are silent, the wish
   * is kept (`landWarm`) and _unlock / setVolumes fetch then. An own deploy sound loads with the first landing that uses it.
   */
  warmLandings() {
    if (!this.ctx || this.volumes.muted || this.volumes.sfx <= 0) { this.landWarm = true; return; }
    this.landWarm = false;
    const b = this.getManifest()?.audio?.sfx?.battle;
    for (const url of [b?.deploy, b?.tokenDeploy]) if (typeof url === 'string') this._buffer(url);
  }

  /**
   * React to `b.ev` tuples (DESIGN §8.2).
   * @param {any[]} ev
   */
  handleBattleEvents(ev) {
    if (!this.ctx || !Array.isArray(ev)) return;
    try {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const e of ev) {
        if (!Array.isArray(e)) continue;
        const kind = e[0];
        if (kind === 'spawn') { this._track(e[1]); continue; }
        if (kind === 'layer') {
          this.layerGain(e[2], e[3], 'battle');
        } else if (kind === 'atk') {
          // a chain bounce: its first id is the previous target, whose attack sound this is not (see header)
          if (CHAIN_KINDS.has(e[3])) { this.lastAttacker.delete(e[2]); continue; }
          const src = this.units.get(e[1]);
          if (!src) continue;
          // only a hostile attack authors the target's next impact (a heal — an ally aiming at an ally — never does)
          const tgt = this.units.get(e[2]);
          if (tgt && tgt.side !== src.side) this.lastAttacker.set(e[2], { def: src.def, at: now, skillIndex: src.skillIndex ?? null, skillActive: !!src.skillActive });
          if (!this.unit(src.def, 'attack', e[1], src.skillIndex ?? undefined, src.skillActive) && src.side === 'enemy') this.battle('enemyHit', { unitKey: `${e[1]}:atk`, volume: 0.35 });
        } else if (kind === 'dmg') {
          const by = this.lastAttacker.get(e[1]);
          if (!by || !IMPACT_TYPES.has(e[3])) continue;
          this.lastAttacker.delete(e[1]); // one impact per attack
          if (now - by.at <= IMPACT_WINDOW_MS) this.unit(by.def, 'hit', `h${e[1]}`, by.skillIndex ?? undefined, by.skillActive);
        } else if (kind === 'heal') {
          this.battle('heal', { unitKey: `heal:${e[1]}`, volume: 0.35 });
        } else if (kind === 'skill' && e[2]) {
          const u = this.units.get(e[1]);
          if (u) {
            // the running skill's own swing / impact (`attacks` / `hits`, header) follow this flag
            u.skillActive = true;
            this.unit(u.def, 'skill', e[1], u.skillIndex ?? undefined);
            // 作战中N: the equipped skill's own slot (0-based; 作战中4 is the fallback of a 4th slot)
            if (unitSoundClass(u) === 'char') {
              const n = Number.isInteger(u.skillIndex) ? Math.min(4, u.skillIndex + 1) : 1;
              this.voice(u.voice, `skill${n}`, { unitKey: e[1], ...this._unitOutfit(u) });
            }
          } else {
            // The unit is not tracked yet. The sim emits the cast of a deployment that fires inside its own first tick
            // (`initSp` already at `spCost`, 宴's deploy-timed skill) BEFORE the unit's `['spawn', unitInfo]` — the same
            // batch or the next one — so the cue waits here and `_track` plays it when the spawn arrives. Only a skill
            // turning ON is a cast; a hold for a unit that never appears goes with the field (`setFieldUnits`).
            if (this.pendingSkill.size >= PENDING_SKILL_MAX) this.pendingSkill.delete(this.pendingSkill.keys().next().value);
            this.pendingSkill.set(e[1], e);
          }
        } else if (kind === 'skill') {
          // ['skill', id, 0] = the skill ENDED (the sim's skills.js: `b._ev(['skill', u.id, 0])`): back to the unit's own
          // attack / impact. The end carries no sound of its own (the activation sound belongs to the start).
          const u = this.units.get(e[1]);
          if (u) u.skillActive = false;
          this.pendingSkill.delete(e[1]);
        } else if (kind === 'engage') {
          // 行动开始: the first attack a unit makes on an enemy (the sim's ENGAGE, official ENCOUNTER_ENEMY, 3 s apart)
          const u = this.units.get(e[1]);
          if (u && unitSoundClass(u) === 'char') this.voice(u.voice, 'faceEnemy', { unitKey: e[1], ...this._unitOutfit(u) });
        } else if (kind === 'die') {
          const u = this.units.get(e[1]);
          if (!u) continue;
          const consumed = this.consumed.delete(e[1]);
          const m = this.getManifest();
          const url = deathSfxUrl(m, u, { consumed, reason: typeof e[2] === 'string' ? e[2] : null });
          if (!url) continue;
          const own = url === m?.audio?.sfx?.units?.[u.def]?.die;
          const mix = own ? m.audio.sfx.units[u.def].mix?.die : null;
          if (!unitSoundPlays(mix, this.random())) continue;
          this._playUnitUrl(url, own ? `${e[1]}:die` : `die:${e[1]}`, own ? unitGain(0.8, mix) : 0.7);
        } else if (kind === 'leak') {
          // 漏怪: an enemy reached its goal (Battle.leak emits the sim's own EV.LEAK — it is NOT a `die`, so until now a
          // leak was completely silent, for the player's own field and for a 联防 the helpers could not hold alike).
          // The cue is the ORIGINAL Arknights stage alarm — the one an enemy entering the exit plays in any normal
          // stage (manifest `sfx.battle.leak`, bank battle.ON_ENEMY_REACHED_EXIT, file b_ui_alarmenter).
          // `LEAK_SFX_GAP_MS` keeps it to one alarm at a time (the official bank's own maxSoundAllowed 1).
          if (now - (this.lastLeakSfxAt ?? -Infinity) < LEAK_SFX_GAP_MS) continue;
          if (typeof this.getManifest()?.audio?.sfx?.battle?.leak !== 'string') continue;
          this.lastLeakSfxAt = now;
          this.battle('leak', { unitKey: 'leak', volume: 0.85 });
        } else if (kind === 'deploy') {
          const u = this.units.get(e[1]);
          if (!u || u.side === 'enemy') continue;
          const m = this.getManifest();
          const url = deploySfxUrl(m, u);
          // 行动出发 / 部署: the first operator of the battle says the battle-start line, the others their deploy line
          // (a knocked-out operator redeploying in the same battle is one of the others; a summon says nothing).
          // Kept ahead of the deploy-SFX guards below: the voice channel is independent of the unit sound's roll.
          if (unitSoundClass(u) === 'char') {
            const outfit = this._unitOutfit(u);
            if (!this.startVoiceDone) {
              this.startVoiceDone = true;
              if (!this.voice(u.voice, 'start', outfit)) this.voice(u.voice, 'place', { unitKey: e[1], ...outfit });
            } else this.voice(u.voice, 'place', { unitKey: e[1], ...outfit });
          }
          if (!url) continue;
          const own = url === m?.audio?.sfx?.units?.[u.def]?.born;
          const mix = own ? m.audio.sfx.units[u.def].mix?.born : null;
          if (!unitSoundPlays(mix, this.random())) continue;
          this._playUnitUrl(url, own ? `${e[1]}:born` : 'deploy', own ? unitGain(0.8, mix) : 0.5);
        } else if (kind === 'fx') {
          // a summon used up by its own effect (香槟炸弹 exploding: `consumed`): its impact sound now, no death sound
          const ex = e[4];
          if (!ex || typeof ex !== 'object' || !ex.consumed || ex.id == null) continue;
          const u = this.units.get(ex.id);
          if (!u || u.side === 'enemy') continue;
          this.consumed.add(ex.id);
          if (this.consumed.size > 200) this.consumed.delete(this.consumed.values().next().value);
          this.unit(u.def, 'hit', `${ex.id}:boom`);
        } else if (kind === 'bounty') {
          this.battle('killCoin', { unitKey: 'coin' });
        }
      }
    } catch (err) { this._warn('events', err); }
  }
}

let manifestGetter = () => null;
/** App-wide audio manager. */
export const audio = new AudioManager({ getManifest: () => manifestGetter() });

/**
 * Wire the singleton to the app (called once by main.js): manifest source, settings, store-driven BGM and room-ready SFX.
 * @param {{ getManifest: () => any, subscribe: (fn: (s:any, prev:any) => void) => () => void, getState: () => any,
 *   selectRoute: (s:any) => string, seasonOf?: (s:any, manifest?: any) => string|null,
 *   settings?: { bgm:number, sfx:number, voice:number, muted:boolean, voiceLang?:string, voiceOverrides?:Record<string,string>, voiceNative?:boolean, otherSkins?:boolean },
 *   onFailed?: (url: string) => boolean }} deps  onFailed: a sound did not load (the cosmetic layers: see the header).
 *   seasonOf: the `audio.seasons` key for this screen (public/js/versions.js musicSeason). Called with the state and
 *   the current manifest, so a version id is used only when that manifest lists the id's table. Absent: the top-level tracks.
 */
export function installAudio(deps) {
  try {
    manifestGetter = typeof deps?.getManifest === 'function' ? deps.getManifest : manifestGetter;
    if (typeof deps?.onFailed === 'function') audio.onFailed = deps.onFailed;
    audio.install();
    if (deps?.settings) { audio.setVolumes(deps.settings); audio.setVoiceLang(deps.settings.voiceLang, deps.settings.voiceOverrides); audio.setVoiceNative(deps.settings.voiceNative); audio.setOtherSkins(deps.settings.otherSkins); }
    if (typeof deps?.subscribe === 'function' && typeof deps?.getState === 'function') {
      // 时装语音 (#733): the seats' public outfits and this page's player, as ui/fieldHost.js hands them to the renderer
      const skinView = (s) => { audio.setMe(s?.me?.playerId); audio.setSkinPlayers(s?.match?.public?.players); };
      skinView(deps.getState());
      const manifestNow = () => (typeof deps.getManifest === 'function' ? deps.getManifest() : null);
      const seasonAt = (st) => (typeof deps.seasonOf === 'function' ? deps.seasonOf(st, manifestNow()) : null);
      const sync = (s) => {
        try {
          const pub = s.match?.public ?? null;
          if (deps.selectRoute(s) !== 'game') audio.stopBondCue();
          else if (![PHASE.COMBAT, PHASE.UNITE, PHASE.FINAL_ASSAULT, PHASE.HIDDEN_CORE].includes(pub?.phase)) {
            // A new prep gain can precede its m.public phase update. Cancel only the previous battle's cue.
            audio.stopBondCue('battle');
          }
          // The round's 开战 index (combatTrackFor) and the screen's season. 联防's key stays `unite`; a season whose
          // table says unite: null is remapped inside playBgm ([ASSUMED]: that round's 开战 track continues). The same
          // loop URL keeps playing, so a season change switches only when the file differs.
          const track = combatTrackFor(pub?.round);
          audio.combatTrack = track;
          audio.setSeason(seasonAt(s), { replay: false });
          audio.playBgm(bgmKeyFor(deps.selectRoute(s), pub, track));
        } catch { /* ignore */ }
      };
      sync(deps.getState());
      const seasonOf = typeof deps.seasonOf === 'function' ? deps.seasonOf : null;
      return deps.subscribe((s, prev) => {
        if (s.me?.playerId !== prev?.me?.playerId || s.match?.public?.players !== prev?.match?.public?.players) skinView(s);
        const room = s.room, prevRoom = prev?.room;
        // Every room member, including the sender and spectators, hears the same cue as g.infoReady after an accepted
        // ready action. [ASSUMED] Shared waiting-room feedback follows the player's 2026-10-25 report; no official
        // multiplayer recording was checked. Each accepted edge sounds without a cooldown; initial/resumed snapshots,
        // cancellations and AI additions stay silent.
        if (room !== prevRoom && room?.mode === 'coop' && prevRoom?.mode === 'coop' && room.code === prevRoom.code
          && !room.inMatch && !prevRoom.inMatch && s.connection?.status === 'online' && prev?.connection?.status === 'online'
          && !s.ui?.restoring && !prev?.ui?.restoring) {
          const before = new Map((Array.isArray(prevRoom.seats) ? prevRoom.seats : [])
            .filter((p) => p && !p.isBot).map((p) => [p.playerId, !!p.ready]));
          if ((Array.isArray(room.seats) ? room.seats : []).some((p) => p && !p.isBot && p.ready
            && before.has(p.playerId) && !before.get(p.playerId))) audio.sfx('ready');
        }
        // A manifest that arrives with no route change makes both seasonAt calls read the new table, so they stay
        // equal. Comparing the stored season picks up a version-id table once assets have loaded (main.js also
        // setSeason when that file arrives).
        if (s.match?.public?.phase !== prev?.match?.public?.phase || s.room !== prev?.room || s.session !== prev?.session
          || s.match?.public?.bossId !== prev?.match?.public?.bossId
          || (seasonOf && (seasonAt(s) !== seasonAt(prev) || seasonAt(s) !== audio.season))) sync(s);
      });
    }
  } catch (err) { console.warn('[audio] install failed', err); }
  return () => {};
}
