// The local stats viewer (统计数据): this browser's record of the matches the player took part in — see ui/stats.js for
// what is recorded, what counts and how the storage is bounded. A full-screen overlay opened imperatively from the
// title screen / lobby / room (`openStats()`); <StatsHost/> is mounted once by main.js. Ported from PR #323 by
// @2321Robin; reworked for 0.2.2 in the grammar of 干员调配 (top bar with tabs, a note line, a scrolling body).
//
//   总览      – games, wins, win rate, hidden-core reaches / clears, best round; the difficulties; the six
//               评语 (titles) with their counts; what counts and what was left out
//   盟约&策略 – top three most used active settlement alliances and strategies; per strategy: games / passed / rate
//   战斗累计  – time played; the player's summed combat bookkeeping of the settled matches
//   对局记录  – every stored match, newest first. A settled row re-views that match's settlement screen (the record is
//               inverted into an m.result payload for <ResultView/>); a match given up early is marked 中途退出 and,
//               when it did not count, 不计入统计
// Everything is 本机数据 (localStorage, `sp.pref.stats`) and the page says so, teammates' names included. 导出 / 导入 (a
// JSON file, merged by record id on the way in) moves it between devices; 清空 resets it after a confirm dialog.
// The host renders nothing until opened and the game data files the replay needs load only then (the lobby alone never
// downloads them): the statistics tabs read config / bands / bonds / assets only.
// Official versions (DESIGN §35.23, M1): a version filter above the tabs — the version the page shows by default, every
// version that has records, and 全部版本 — narrows every tab (ui/stats.js recordsOfVersion), except the lifetime strategy corner marks; a row of another version
// carries its tag (ui/pluginTag.js VersionTag). Re-viewing a settlement needs that version's data on the page: outside a
// room the row offers 切换到「X」查看 (the page shows that version while the replay is open — the store's `replayVersion`,
// versions.js shownVersion — and the settlement opens once its data is checked; closing the replay or 统计数据 clears it,
// the lobby preference is never touched); in a room it says the room's version decides the data; a version this server
// does not offer (welcome.versions, e.g. a server narrowed to 第二期下半) is not offered as a switch. The replay's wait always keeps
// 返回统计 (a failed version set offers 重试). A replay opened in a room sets `replayVersion` too (the room's version comes
// first, so nothing changes while seated): a room left under the open replay keeps that version shown.
// 成就统计 counts the season of the version shown. 卫戍成就's peak lineup (chess and item ids) is drawn only with the data
// of its own version: a peak of another version (the filter on another version or 全部版本, or 成就统计's other half of
// the season) shows its alliance and layers, and 切换到「X」查看 in place of the operators and gear — chess and item ids
// are reused across versions for other operators and items (第一期下半: 100 chess ids, 72 item ids; review fix).

import { useEffect, useMemo, useRef, useState } from '../../vendor/hooks.module.js';
import { DIFFICULTIES, DIFFICULTY_NAMES, DIFFICULTY_COLORS } from '../../../shared/constants.js';
import { html, Icon, MicroLabel, Spinner, Button, Modal, confirmDialog } from '../ui/components.js';
import { useGameData, makeLookups, BandIcon, BondGlyph, Img } from '../ui/gameComponents.js';
import { data, useData, localAsset } from '../data.js';
import { fmtNum, diyRecordFor, cardStandIn } from '../ui/gameLogic.js';
import { useCover } from '../ui/cover.js';
import { uiUrl, chessAvatarUrl, chessPortraitUrl, itemIconUrl, medalIconUrl } from '../ui/assetUrls.js';
import { identity } from '../net.js';
import { TITLE_HEX_SECTORS, titleSectorClip } from '../ui/titleHexagon.js';
import { store, createStore, useStore, selectRoute } from '../store.js';
import { ResultView } from './result.js';
import { BattleReplayView } from './replay.js';
import { replayIndexStore, replayStorage, parseReplayInput, MAX_REPLAY_BYTES } from '../battle/replayStore.js';
import { toast, toastError } from '../ui/toasts.js';
import {
  loadStats, peekStatsRecords, saveStats, emptyStats, importStats, exportStats, aggregateStats, countsTowardStats, selfRowOf, roundsOf, isModdedRecord,
  recordToResult, MAX_RECORDS, FULL_KEEP, IMPORT_MAX_CHARS,
  trophyMedalOf, strategyBadgeIds, bondMemberChess, highestBondRecord, achievementRecords, recordVersion, recordsOfVersion, recordsOfSeason,
} from '../ui/stats.js';
import { t, N_ } from '../../../shared/i18n.js';
import { scriptOf } from '../../../shared/i18nPacks.js';
import { VersionTag } from '../ui/pluginTag.js';
import { contentSet, lobbyPreview, retryContentSet, simContent } from '../content.js';
import { DEFAULT_VERSION, REGULATION_SEASON, inPeriodOrder, roomPluginCs, shownVersion, seasonOf, versionContentStatus, versionLabel, welcomeVersion } from '../versions.js';
import { REGULATION_ART } from '../ui/regulationBackdrop.js';
import { VERSIONS } from '../../../shared/versions.js';

const cx = (...p) => p.flat().filter(Boolean).join(' ');

/** Rows of 对局记录 shown at first and added by each 显示更多. */
export const HISTORY_PAGE = 50;

// `version`: the version filter (null: the version the page shows; 'all': every record — DESIGN §35.23)
const statsStore = createStore({ open: false, tab: 'overview', withModded: false, version: null });

/** Open the stats viewer (title screen / lobby / room entry points). */
export function openStats() {
  data.load('config');
  data.load('bands');
  data.load('bonds');
  data.load('assets');
  statsStore.set({ open: true, tab: 'overview' });
}
export const closeStats = () => statsStore.set({ open: false });
/**
 * Whether 统计数据 is open (the lobby's 成就统计 card reads the records again when it closes; main.js floats the room's
 * version vote above it, ui/versionVote.js CoveredVersionVote).
 */
export const useStatsOpen = () => useStore((s) => s.open, Object.is, statsStore);

const TABS = [
  { id: 'overview', name: N_('总览'), micro: 'OVERVIEW' },
  { id: 'bands', name: N_('盟约&策略'), micro: 'ALLIANCES / STRATEGIES' },
  { id: 'totals', name: N_('战斗累计'), micro: 'COMBAT TOTALS' },
  { id: 'history', name: N_('对局记录'), micro: 'HISTORY' },
];

const pct = (n, d) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—');
const dateTime = (ms) => {
  if (!ms) return '—';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
/** Time played: minutes up to 99, then hours with one decimal. */
function playedText(ms) {
  const mins = Math.round((ms || 0) / 60000);
  return mins < 100 ? t('{n} 分', { n: fmtNum(mins) }) : t('{n} 小时', { n: (mins / 60).toFixed(1) });
}
const difficultyName = (d) => (DIFFICULTY_NAMES[d] ? t(DIFFICULTY_NAMES[d]) : t('未知'));

/** Save `text` as a download. Silent no-op when the browser refuses downloads. */
function downloadText(filename, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch { /* ignore */ }
}

/** Read a picked file as text (`File.text()`, with a FileReader fallback for older Safari). */
function readFileText(file) {
  if (typeof file?.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result ?? ''));
    fr.onerror = () => reject(fr.error || new Error('read failed'));
    fr.readAsText(file);
  });
}

/** `stronghold-stats-20261008-2130.json` */
function exportFilename(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `stronghold-stats-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}

/** One labelled number card. */
function StatCard({ label, micro, value, tone }) {
  return html`<div class=${cx('st-card', tone && `st-card--${tone}`)}>
    <${MicroLabel} tone=${tone === 'gold' ? 'gold' : 'mint'}>${micro}<//>
    <b class="st-card__num num">${value}</b>
    <span class="st-card__label">${label}</span>
  </div>`;
}

function Section({ children, class: cls }) {
  return html`<section class=${cx('st-sec', cls)}>
    ${children}
  </section>`;
}

/**
 * 「含插件对局」: the aggregates take in the matches with gameplay plugins too (ui/stats.js aggregateStats `modded`;
 * DESIGN §32.6 — off by default: such a match is unofficial). Shown once there is one.
 */
function ModdedSwitch({ agg }) {
  const on = useStore((s) => s.withModded, Object.is, statsStore);
  const n = on ? null : agg.modded;
  if (!on && !agg.modded) return null;
  return html`<label class="st-modded" data-testid="stats-modded">
    <button type="button" role="switch" aria-checked=${on ? 'true' : 'false'} class=${cx('set-toggle', on && 'is-on')}
      onClick=${() => statsStore.set({ withModded: !on })}><i></i></button>
    <span>${t('含插件对局')}${n ? html` <em class="t-dim">${t('（{n} 局未计入）', { n })}</em>` : null}</span>
  </label>`;
}

/** The doctor's line (name, trophies), the solo / co-op rows and the six titles: 总览 and the lobby's 成就统计. */
function ProfileBlock({ agg, gd, nickname }) {
  const titles = (Array.isArray(gd.config?.titles) ? gd.config.titles : []).map((x) => ({ ...x, count: agg.titles[x.id]?.count || 0 }));
  // records whose room mode is unknown (`roomMode` null) count in the total but in neither mode row
  const unknownMode = Math.max(0, agg.count - agg.byMode.solo.games - agg.byMode.coop.games);
  return html`<div class="st-overview-details">
      <div class="st-mode-summary">
        <div class="st-profile">
          <b class="st-profile__name">Dr. ${nickname || t('未知')}</b>
          <div class="st-profile__trophies" title=${t('累计本机保留战绩中获得的奖杯')}>
            <${Img} src=${medalIconUrl(gd.m, trophyMedalOf(agg.trophies, gd.config?.trophies?.medals)?.iconId || '')}
              class="st-profile__medal" fallback=${html`<${Icon} name="crown" />`} />
            <div><span>${t('获得奖杯')}</span><b class="num">${fmtNum(agg.trophies)}</b></div>
          </div>
        </div>
      <table class="st-modegrid"><tbody>
        ${[['solo', N_('独立模拟')], ['coop', N_('联合模拟')]].map(([mode, label]) => {
          const v = agg.byMode[mode];
          const metrics = [
            { value: v.games, label: N_('总模拟数') },
            { value: v.wins, label: N_('成功卫戍') },
            { value: v.hiddenCleared, label: N_('绝境突破') },
          ];
          return html`<tr key=${mode} class="st-modegrid__row">
            <th scope="row" class="st-modegrid__mode">
              <${Icon} name=${mode === 'solo' ? 'user' : 'users'} />
              <span class="st-modegrid__name">${t(label)}</span>
            </th>
            ${metrics.map(({ value, label }) => html`<td key=${label} class="st-modegrid__cell">
              <b class="st-modegrid__value num">${fmtNum(value)}</b>
              <span class="st-modegrid__label">${t(label)}</span>
            </td>`)}
          </tr>`;
        })}
      </tbody></table>
      ${unknownMode > 0 ? html`<p class="st-mode-unknown">${t('另有 {n} 局战绩没有记录模式，只计入总局数', { n: fmtNum(unknownMode) })}</p>` : null}
      </div>
      ${titles.length ? html`<div class="st-title-panel">
        <${TitleHexagon} titles=${titles} manifest=${gd.m} /></div>` : null}
    </div>`;
}

/**
 * 总览: cards, the per-difficulty table, the six titles, and the line about what counts. `records`: the ones the
 * achievement blocks read (ui/stats.js achievementRecords — no gameplay-plugin match unless 「含插件对局」).
 */
function Overview({ agg, gd, nickname, records }) {
  useData('chess', 'items', 'backups');
  const rows = DIFFICULTIES.filter((d) => agg.byDifficulty[d]).concat(Object.keys(agg.byDifficulty).filter((d) => !DIFFICULTIES.includes(d)));
  const fonts = uiUrl(gd.m, 'statistics/fontStyles');
  return html`<${Section} title=${t('总览')} micro="OVERVIEW">
    <${ModdedSwitch} agg=${agg} />
    ${agg.test > 0 ? html`<p class="t-dim" data-testid="stats-test-excluded">${t('测试对局不计入统计。')}</p>` : null}
    ${fonts ? html`<link rel="stylesheet" href=${fonts} />` : null}
    <${ProfileBlock} agg=${agg} gd=${gd} nickname=${nickname} />
    <div class="st-cards">
      <${StatCard} micro="GAMES" value=${fmtNum(agg.count)} label=${t('总局数')} />
      <${StatCard} micro="WINS" value=${fmtNum(agg.wins)} label=${t('胜场')} tone="mint" />
      <${StatCard} micro="WIN RATE" value=${pct(agg.wins, agg.count)} label=${t('胜率')} tone="gold" />
      <${StatCard} micro="HIDDEN CORE" value=${fmtNum(agg.hidden.reached)} label=${t('到达隐秘核心')} />
      <${StatCard} micro="HIDDEN CLEAR" value=${fmtNum(agg.hidden.cleared)} label=${t('通关隐秘核心')} />
      <${StatCard} micro="BEST ROUND" value=${fmtNum(agg.rounds.max)} label=${t('最远回合')} />
    </div>
    <${RecordHeading} title=${t('卫戍成就')} manifest=${gd.m} class="st-record-heading--achievement" />
    <${BondAchievement} peak=${highestBondRecord(records)} gd=${gd} />
    <${MatchRecords} maxima=${agg.maxima} manifest=${gd.m} />
    <p class="st-rule">${t('单局纪录按已结算对局统计；击败数包含联防实际击杀，旧战绩无法补算。')}</p>
    ${rows.length ? html`<div class="st-tablewrap"><table class="st-table">
      <thead><tr><th>${t('难度')}</th><th class="num">${t('局数')}</th><th class="num">${t('胜场')}</th><th class="num">${t('胜率')}</th><th class="num">${t('隐秘核心通关')}</th></tr></thead>
      <tbody>
        ${rows.map((d) => {
          const v = agg.byDifficulty[d];
          return html`<tr key=${d}>
            <td class="st-diff" style=${`--d-color:${DIFFICULTY_COLORS[d] || 'var(--text-lo)'}`}>${difficultyName(d)}</td>
            <td class="num">${fmtNum(v.games)}</td>
            <td class="num">${fmtNum(v.wins)}</td>
            <td class="num">${pct(v.wins, v.games)}</td>
            <td class="num">${fmtNum(v.hiddenCleared)}</td>
          </tr>`;
        })}
      </tbody>
    </table></div>` : null}
    <p class="st-rule"><${Icon} name="info" />${t('计入统计：打到结算的对局，以及中途退出前至少清完 1 个回合的对局；更早退出的对局只留在对局记录里。')}${agg.excluded
      ? html` <b>${t('另有 {n} 局未计入统计', { n: agg.excluded })}</b>` : null}${agg.modded
      ? html` ${t('使用改变玩法插件的对局为非官方对局，默认不计入总览。')}` : null}</p>
  <//>`;
}

function RecordHeading({ title, manifest, class: cls }) {
  return html`<h3 class=${cx('st-record-heading', cls)} style=${`background-image:url(${uiUrl(manifest, 'statistics/headingBar')})`}>
    <span class="st-record-heading__icon" aria-hidden="true">
      <${Img} src=${uiUrl(manifest, 'statistics/headingIconFrame')} class="st-record-heading__frame" />
      <${Img} src=${uiUrl(manifest, 'statistics/headingIcon')} class="st-record-heading__glyph" />
    </span><span>${title}</span>
  </h3>`;
}

function AchievementOperator({ unit, gd }) {
  const base = gd.chess(unit.id);
  const backups = data.get('backups');
  const chess = unit.diy && base ? diyRecordFor(base, unit.diy, { chess: data.get('chess'), backups })
    : base ? cardStandIn(base, { unit, backups }) || base : null;
  const portrait = chess ? chessPortraitUrl(gd.m, { ...chess, assets: { ...chess.assets,
    portrait: `${chess.charId}_${chess.status?.phase === 2 ? 2 : 1}` } }) : null;
  return html`<li class="st-achievement-unit" title=${chess?.name || unit.id}>
    <${Img} src=${portrait} class="st-achievement-unit__portrait" fallback=${html`<span>${chess?.name || unit.id}</span>`} />
    <${Img} src=${uiUrl(gd.m, `statistics/achievementTier${unit.tier || chess?.tier}`)} class="st-achievement-unit__tier" />
    ${chess?.status ? html`<div class="st-achievement-unit__level">
      <${Img} src=${uiUrl(gd.m, `statistics/achievementElite${chess.status.phase}`)} />
      <span>${fmtNum(chess.status.level)}</span>
    </div>` : null}
    <div class="st-achievement-unit__items">${Array.from({ length: 2 }, (_, i) => html`<div key=${i} class="st-achievement-unit__slot"
      style=${`background-image:url(${uiUrl(gd.m, 'statistics/achievementItemSlot')})`}>
      ${unit.items?.[i] ? html`<${Img} src=${itemIconUrl(gd.m, gd.item(unit.items[i]))} class="st-achievement-unit__item" />` : html`<i aria-hidden="true"></i>`}
    </div>`)}</div>
  </li>`;
}

/**
 * 卫戍成就's peak (ui/stats.js highestBondRecord). The loaded config names the data the lookups read, even while the
 * page waits for a newly requested version. A peak of another version keeps its alliances but not its lineup.
 * @param {{ peak: ReturnType<typeof highestBondRecord>, gd: any }} props
 */
export function BondAchievement({ peak, gd }) {
  if (!peak) return html`<p class="st-hint">${t('暂无可用的盟约最高叠加战绩')}</p>`;
  const bonds = (peak.player.bonds || []).filter((b) => b.active).sort((a, b) => b.layers - a.layers);
  const own = recordVersion(peak.record);
  const sameVersion = own === (gd.config?.version?.id ?? DEFAULT_VERSION);
  const lineup = sameVersion ? peak.player.lineup : null;
  return html`<div class="st-achievement">
    <div class="st-achievement__peak">
      <span class="st-achievement__caption">${t('战果纪录')}</span>
      <div class="st-achievement__bond" style=${`background-image:url(${uiUrl(gd.m, 'statistics/achievementBondFrame')})`}><${BondGlyph} bondId=${peak.bond.bondId} /></div>
      <span>${t('盟约最高叠加')}</span><b class="num">${fmtNum(peak.bond.layers)}</b>
    </div>
    <div class="st-achievement__detail" style=${`background-image:url(${uiUrl(gd.m, 'statistics/achievementBg')})`}>
      <ul class="st-achievement__lineup">${sameVersion ? null : html`<li class="st-achievement__other" data-testid="achievement-other-version">
        <${VersionTag} version=${own} compact=${true} />${t('切换到「{version}」查看', { version: versionLabel(own) })}</li>`}${Array.from({ length: 10 }, (_, i) => lineup?.[i]
        ? html`<${AchievementOperator} key=${i} unit=${lineup[i]} gd=${gd} />`
        : html`<li key=${i} class="st-achievement-unit is-empty" aria-hidden="true"><i></i><span>${t('NO INFO')}</span>
          <div class="st-achievement-unit__items"><div class="st-achievement-unit__slot"><i></i></div><div class="st-achievement-unit__slot"><i></i></div></div>
        </li>`)}</ul>
      <ul class="st-achievement__bonds">${bonds.map((bond) => html`<li key=${bond.bondId} title=${gd.bond(bond.bondId)?.name || bond.bondId}
        style=${`background-image:url(${uiUrl(gd.m, 'statistics/achievementBondTile')})`}>
        <${BondGlyph} bondId=${bond.bondId} />${gd.bond(bond.bondId)?.noStack ? null : html`<b class="num">${fmtNum(bond.layers)}</b>`}
      </li>`)}</ul>
    </div>
  </div>`;
}

/** The official statistics view fills and highlights counts at 20 awards. */
function TitleHexagon({ titles, manifest }) {
  const byId = new Map(titles.map((x) => [x.id, x]));
  const mask = uiUrl(manifest, 'statistics/titleMask');
  const glow = uiUrl(manifest, 'statistics/countGlow');
  const [loadedArt, setLoadedArt] = useState([]);
  useEffect(() => {
    let active = true;
    const images = [mask, glow].filter(Boolean).map((url) => {
      const image = new Image();
      image.onload = () => { if (active) setLoadedArt((loaded) => loaded.includes(url) ? loaded : [...loaded, url]); };
      image.src = url;
      return image;
    });
    return () => { active = false; for (const image of images) image.onload = null; };
  }, [mask, glow]);
  return html`<div class=${cx('st-titlehex', mask && loadedArt.includes(mask) && 'has-reference-mask')} role="group" aria-label=${t('称号')}
    style=${{ '--st-title-mask': mask ? `url("${mask}")` : undefined, '--st-title-glow': glow && loadedArt.includes(glow) ? `url("${glow}")` : undefined }}>
    <div class="st-titlehex__graphic" aria-hidden="true">
      ${TITLE_HEX_SECTORS.map(([id, angle]) => {
        const clip = titleSectorClip(byId.get(id)?.count || 0);
        return html`<div key=${id} class="st-titlehex__wedge"
          style=${{ '--sector-angle': `${angle}deg`, '--texture-angle': `${-angle}deg` }}>
          <div class="st-titlehex__base"></div>
          ${clip ? html`<div class="st-titlehex__active"><div class="st-titlehex__sector" style=${{ clipPath: clip }}>
            <div class="st-titlehex__texture"></div>
          </div></div>` : null}
        </div>`;
      })}
      <${Img} src=${uiUrl(manifest, 'statistics/decoration')} class="st-titlehex__decoration" />
    </div>
    <ul class="st-titlehex__labels">
      ${TITLE_HEX_SECTORS.map(([id], i) => {
        const x = byId.get(id);
        return x ? html`<li key=${id} class=${cx('st-titlehex__label', `st-titlehex__label--${i}`)} title=${x.text || ''}>
          <b class=${cx('st-titlehex__count num', x.count >= 20 && 'is-bright')}>${fmtNum(x.count)}</b><span class="st-titlehex__name">${x.name}</span>
        </li>` : null;
      })}
    </ul>
  </div>`;
}

/** Single-match records, always in the requested funds / promotions / defeats order. */
function MatchRecords({ maxima, manifest }) {
  const rows = [
    ['gold', N_('单局最多消耗资金'), 'recordFunds'],
    ['merges', N_('单局最多晋升次数'), 'recordPromotions'],
    ['kills', N_('单局最多击败数'), 'recordDefeats'],
  ];
  return html`<div class="st-records" data-testid="stats-match-records">
    ${rows.map(([key, label, art]) => html`<div key=${key} class=${`st-record st-record--${key}`}>
      <${Img} src=${uiUrl(manifest, `statistics/${art}`)} class="st-record__icon" />
      <${Img} src=${uiUrl(manifest, 'statistics/recordLabel')} class="st-record__decoration" />
      <span class="st-record__label">${t(label)}</span>
      <div class="st-record__value num"><span aria-hidden="true">x</span><b>${maxima[key] == null ? '—' : fmtNum(maxima[key])}</b></div>
    </div>`)}
  </div>`;
}

/** 盟约记录: the three most used alliances and the first one's operators (盟约&策略 and the lobby's 成就统计). */
function BondRecords({ agg, gd }) {
  useData('chess');
  const bonds = Object.entries(agg.bonds).sort((a, b) => (b[1].games - a[1].games) || a[0].localeCompare(b[0]));
  const members = bondMemberChess(gd.list('chess'), bonds[0]?.[0]);
  return html`<${RecordHeading} title=${t('盟约记录')} manifest=${gd.m} />
    <h4 class="st-sub st-favorites__heading">${t('最常使用的盟约')}</h4>
    ${bonds.length ? html`<div class="st-top-bonds">
      ${bonds.slice(0, 3).map(([bondId], index) => {
        const name = gd.bond(bondId)?.name || bondId;
        return html`<div key=${bondId} class="st-top-bond">
          <div class="st-top-bond__art">
            <${Img} src=${uiUrl(gd.m, 'statistics/bondTopFrame')} class="st-bond-frame" />
            <${BondGlyph} bondId=${bondId} />
            <span class="st-top-bond__rank">${t('TOP{n}', { n: index + 1 })}</span>
          </div>
          <div class="st-top-bond__text">
            <span class="st-top-bond__name" title=${name}>${name}</span>
          </div>
        </div>`;
      })}
    </div>` : html`<p class="st-hint">${t('暂无盟约使用记录')}</p>`}
    ${bonds.length ? html`<h4 class="st-sub st-bond-members__heading">${t('盟约下干员为：')}</h4>
      <ul class="st-bond-members">
        ${members.map((chess) => html`<li key=${`${chess.charId}#${chess.tier}`} class="st-bond-member" title=${chess.name}
          style=${`background-image:url(${uiUrl(gd.m, 'statistics/memberFrame')})`}>
          <${Img} src=${chessAvatarUrl(gd.m, chess)} class="st-bond-member__avatar" fallback=${html`<span>${chess.name}</span>`} />
          <${Img} src=${uiUrl(gd.m, `statistics/memberTier${chess.tier}`)} class="st-bond-member__tier" />
        </li>`)}
      </ul>` : null}`;
}

/** 策略记录: the three most used strategies and the ones with the special mark (lifetime, ui/stats.js strategyBadgeIds). */
function StrategyRecords({ agg, gd, badges }) {
  const rows = Object.entries(agg.bands).sort((a, b) => (b[1].games - a[1].games) || (b[1].wins - a[1].wins));
  return html`<${RecordHeading} title=${t('策略记录')} manifest=${gd.m} class="st-record-heading--strategy" />
    ${rows.length ? html`<h4 class="st-sub st-strategies__heading">${t('最常使用的策略')}</h4>
      <div class="st-top-strategies">
        ${rows.slice(0, 3).map(([bandId, v], index) => {
          const name = gd.band(bandId)?.name || bandId;
          return html`<div key=${bandId} class="st-top-strategy">
            <div class="st-top-strategy__art">
              <${Img} src=${uiUrl(gd.m, 'statistics/strategyTopFrame')} class="st-strategy-frame" />
              <${BandIcon} bandId=${bandId} />
              <span class="st-top-strategy__rank">${t('TOP{n}', { n: index + 1 })}</span>
            </div>
            <div class="st-top-strategy__text">
              <span class="st-top-strategy__name" title=${name}>${name}</span>
              <div class="st-top-strategy__count num" title=${t('使用局数')}><span aria-hidden="true">x</span><b>${fmtNum(v.games)}</b></div>
            </div>
          </div>`;
        })}
      </div>` : null}
    ${badges.length ? html`<h4 class="st-sub st-strategies__heading">${t('已获得特殊标识的策略')}</h4>` : null}
    ${badges.length ? html`<ul class="st-strategy-badges">
      ${badges.map((bandId) => {
        const name = gd.band(bandId)?.name || bandId;
        return html`<li key=${bandId} class="st-strategy-badge">
          <div class="st-strategy-badge__art">
            <${Img} src=${uiUrl(gd.m, 'statistics/strategyBadgeFrame')} class="st-strategy-frame" />
            <${BandIcon} bandId=${bandId} />
            <${Img} src=${uiUrl(gd.m, 'statistics/strategyBadge')} class="st-strategy-badge__mark" />
          </div>
          <span class="st-strategy-badge__name" title=${name}>${name}</span>
        </li>`;
      })}
    </ul>` : html`<p class="st-hint">${t('暂无获得特殊标识的策略')}</p>`}`;
}

/** 盟约&策略: top-three active settlement alliances and strategies, followed by the existing strategy table. */
function Bands({ agg, gd, badges }) {
  useData('chess');
  const fonts = uiUrl(gd.m, 'statistics/fontStyles');
  const rows = Object.entries(agg.bands).sort((a, b) => (b[1].games - a[1].games) || (b[1].wins - a[1].wins));
  return html`<${Section} title=${t('盟约&策略')} micro="ALLIANCES / STRATEGIES">
    ${fonts ? html`<link rel="stylesheet" href=${fonts} />` : null}
    <${BondRecords} agg=${agg} gd=${gd} />
    <${StrategyRecords} agg=${agg} gd=${gd} badges=${badges} />
    ${rows.length ? html`<div class="st-tablewrap"><table class="st-table">
      <thead><tr><th>${t('策略')}</th><th class="num">${t('使用局数')}</th><th class="num">${t('通过局数')}</th><th class="num">${t('通过率')}</th></tr></thead>
      <tbody>
        ${rows.map(([bandId, v]) => {
          const band = gd.band(bandId);
          const rate = v.games > 0 ? Math.round((v.wins / v.games) * 100) : 0;
          return html`<tr key=${bandId}>
            <td><span class="st-band">${band?.name || bandId}</span></td>
            <td class="num">${fmtNum(v.games)}</td>
            <td class="num">${fmtNum(v.wins)}</td>
            <td class="num st-rate"><span class="st-bar" aria-hidden="true"><i style=${`width:${rate}%`}></i></span><b>${pct(v.wins, v.games)}</b></td>
          </tr>`;
        })}
      </tbody>
    </table></div>` : html`<p class="st-empty">${t('还没有记录 —— 完成一局对局后，这里会开始积累。')}</p>`}
  <//>`;
}

const SUM_ROWS = [
  ['kills', N_('击倒敌人')], ['bossDamage', N_('领袖伤害')], ['dmgDealt', N_('造成伤害')], ['activatedLayers', N_('盟约层数')],
  ['merges', N_('晋升次数')], ['itemsEquipped', N_('配发装备')], ['gold', N_('消耗资金')], ['perfectRounds', N_('完美作战')],
  ['refreshes', N_('刷新次数')], ['leaks', N_('未击倒')], ['lpLost', N_('损失生命')],
];

/** 战斗累计: accumulated time played and the self player's sums over the settled matches. */
function CombatSums({ agg }) {
  const rows = SUM_ROWS.filter(([k]) => Number.isFinite(agg.sums[k]));
  return html`<${Section} title=${t('战斗累计')} micro="COMBAT TOTALS">
    <div class="st-sums">
      <div class="st-sum"><span>${t('累计时长')}</span><b class="num">${playedText(agg.duration.totalMs)}</b></div>
      ${rows.map(([k, label]) => html`<div key=${k} class="st-sum"><span>${t(label)}</span><b class="num">${fmtNum(agg.sums[k])}</b></div>`)}
    </div>
  <//>`;
}

/**
 * The version filter (see the header): the version shown, every version with records (oldest period first), 全部版本 — only once records of
 * another version exist or the server enables versions.
 */
function VersionFilter({ records, value, shown }) {
  const enabled = useStore((s) => Array.isArray(s.versions));
  const have = new Set((records || []).map(recordVersion));
  have.add(shown);
  if (!enabled && have.size < 2) return null;
  const options = [...inPeriodOrder(VERSIONS.filter((v) => have.has(v.id))).map((v) => ({ id: v.id, name: versionLabel(v.id) })), { id: 'all', name: t('全部版本') }];
  return html`<div class="st-verfilter" role="radiogroup" aria-label=${t('版本')} data-testid="stats-version">
    <span class="st-verfilter__k">${t('版本')}</span>
    ${options.map((o) => html`<button key=${o.id} type="button" role="radio" aria-checked=${value === o.id ? 'true' : 'false'} data-version=${o.id}
      class=${cx('dpick__opt', value === o.id && 'is-active')} onClick=${() => statsStore.set({ version: o.id === shown ? null : o.id })}>${o.name}</button>`)}
  </div>`;
}

/**
 * Can this page show `version`'s data outside a room? 第二期下半 always (its own /data/ files); another version only when
 * this server offers it (welcome.versions: content.js loads a version set from there).
 * @param {any} s the app store's state @param {string} version
 */
const versionOffered = (s, version) => version === DEFAULT_VERSION || !!welcomeVersion(s, version);

/** One 对局记录 row: what it was, who won, whether it counted and whether the settlement can be re-viewed. */
function HistoryRow({ rec, gd, onOpen, hasReplay = false, onReplay = null, onDeleteReplay = null }) {
  const self = selfRowOf(rec);
  const quit = rec.end === 'quit';
  const counted = countsTowardStats(rec);
  const won = self ? !!self.victory : !!rec.victory;
  const band = self?.bandId ? gd.band(self.bandId) : null;
  const rounds = roundsOf(rec);
  const known = Number.isFinite(self?.roundsPassed) || Number.isFinite(rec.roundsPassed);
  // another version's settlement needs its data on the page (see the header): offered as a switch outside a room
  const version = recordVersion(rec);
  const shown = useStore(shownVersion);
  const inRoom = useStore((s) => !!s.room);
  const offered = useStore((s) => versionOffered(s, version));
  const other = version !== shown;
  // a quit has nothing settled; a compacted record no rows left; another version needs the lobby and this server's offer
  const view = !quit && !rec.compact && !(other && (inRoom || !offered));
  const open = () => onOpen(rec);
  return html`<tr class=${cx(quit ? 'is-quit' : won ? 'is-win' : 'is-lose', !counted && 'is-excluded', view && 'is-clickable')} data-version=${version}
      title=${!quit && !rec.compact && other ? (inRoom ? t('同盟中的数据由房间的版本决定，离开同盟后才能回看「{version}」的结算', { version: versionLabel(version) })
        : !offered ? t('这台服务器没有提供「{version}」，不能回看该局结算', { version: versionLabel(version) }) : t('切换到「{version}」查看', { version: versionLabel(version) }))
        : view ? t('点击查看该局结算') : !counted ? t('没有清完第一个回合就退出，不计入统计') : quit ? t('中途退出的对局没有结算可看') : t('较早的对局只保留汇总，不能回看结算')}
      tabIndex=${view ? 0 : undefined}
      onClick=${view ? open : undefined} onKeyDown=${view ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } : undefined}>
    <td class="st-t">${dateTime(rec.t)}</td>
    <td>${difficultyName(rec.difficulty)}</td>
    <td>${rec.roomMode === 'solo' ? t('单人') : rec.roomMode === 'coop' ? t('同盟') : '—'}</td>
    <td><span class="st-band">${band ? html`<${BandIcon} bandId=${band.bandId} size="xs" />${band.name}` : self?.bandId || '—'}</span></td>
    <td class="st-res">${quit ? html`<span class="t-quit">${t('中途退出')}</span>` : html`<span class=${won ? 't-win' : 't-lose'}>${won ? t('胜') : t('负')}</span>`}
      ${!counted ? html`<em class="st-chip">${t('不计入统计')}</em>` : null}
      ${isModdedRecord(rec) ? html`<em class="st-chip is-modded" title=${(rec.content.plugins || []).join(', ')}>${t('非官方')}</em>` : null}
      <${VersionTag} version=${rec.version ?? null} compact=${true} class="st-chip" /></td>
    <td class="num">${known ? fmtNum(rounds) : '—'}</td>
    <td class="st-go">
      <span class="st-go__inner">
        ${hasReplay && onReplay && !(other && (inRoom || !offered)) ? html`<button type="button" class="st-replay-btn" data-testid="stats-open-replay"
          onClick=${(e) => { e.stopPropagation(); onReplay(rec); }} title=${t('观看该局战斗回放')}><${Icon} name="play" />${t('回放')}</button>` : null}
        ${hasReplay && onDeleteReplay ? html`<button type="button" class="st-replay-btn st-replay-btn--ghost" data-testid="stats-delete-replay"
          onClick=${(e) => { e.stopPropagation(); onDeleteReplay(rec.id); }} title=${t('删除该局战斗回放')} aria-label=${t('删除该局战斗回放')}><${Icon} name="close" /></button>` : null}
        ${view ? html`<${Icon} name="chevronRight" />` : null}
      </span>
    </td>
  </tr>`;
}

/** 对局记录: every stored match, newest first, HISTORY_PAGE rows at a time. */
function History({ records, gd, onOpen, replayIds = [], replayMetas = [], onReplay = null, onReplayById = null, onDeleteReplay = null, onClearReplays = null }) {
  const [shown, setShown] = useState(HISTORY_PAGE);
  const rows = records.slice(0, shown);
  const replaySet = useMemo(() => new Set(replayIds), [replayIds]);
  const recordIdSet = useMemo(() => new Set(records.map((r) => r.id)), [records]);
  const standaloneReplays = useMemo(
    () => replayMetas.filter((m) => m && !recordIdSet.has(m.id)),
    [replayMetas, recordIdSet],
  );
  return html`<${Section} title=${t('对局记录')} micro=${`HISTORY · ${records.length}`}>
    ${rows.length ? html`<div class="st-tablewrap"><table class="st-table st-table--history">
      <thead><tr><th>${t('时间')}</th><th>${t('难度')}</th><th>${t('模式')}</th><th>${t('策略')}</th><th>${t('结果')}</th><th class="num">${t('回合')}</th><th aria-hidden="true"></th></tr></thead>
      <tbody>${rows.map((r) => html`<${HistoryRow} key=${r.id} rec=${r} gd=${gd} onOpen=${onOpen} hasReplay=${replaySet.has(r.id)} onReplay=${onReplay} onDeleteReplay=${onDeleteReplay} />`)}</tbody>
    </table></div>
    ${records.length > shown ? html`<div class="st-more"><${Button} size="sm" variant="secondary" onClick=${() => setShown(shown + HISTORY_PAGE)}>${t('显示更多（还有 {n} 局）', { n: records.length - shown })}<//></div>` : null}
    <p class="st-hint">${t('点击一行，回看该局结算；中途退出的对局只留记录。')} ${t('最多保留最近 {max} 局，最新的 {full} 局及盟约最高叠加战绩能回看结算。', { max: MAX_RECORDS, full: FULL_KEEP })}</p>`
      : html`<p class="st-empty">${t('还没有记录 —— 完成一局对局后，这里会开始积累。')}</p>`}
    ${(standaloneReplays.length > 0 || replayIds.length > 0) ? html`<div class="st-imported-box">
      <div class="st-imported-head">
        <h3>${standaloneReplays.length ? t('已导入的战斗回放（{n}）', { n: standaloneReplays.length }) : t('本机已保存 {n} 份战斗回放', { n: replayIds.length })}</h3>
        ${replayIds.length > 0 && onClearReplays ? html`<${Button} variant="secondary" size="sm" data-testid="stats-clear-replays" onClick=${onClearReplays}>${t('清空回放')}<//>` : null}
      </div>
      ${standaloneReplays.length ? html`<div class="st-tablewrap"><table class="st-table st-table--history">
        <thead><tr><th>${t('时间')}</th><th>${t('难度')}</th><th>${t('模式')}</th><th>${t('结果')}</th><th class="num">${t('回合')}</th><th aria-hidden="true"></th></tr></thead>
        <tbody>${standaloneReplays.map((m) => html`<tr key=${m.id} class=${m.victory ? 'is-win' : 'is-lose'}>
          <td class="st-t">${dateTime(m.recordedAt)}</td>
          <td>${difficultyName(m.difficulty)}</td>
          <td>${m.mode === 'solo' ? t('单人') : t('同盟')}</td>
          <td class="st-res"><span class=${m.victory ? 't-win' : 't-lose'}>${m.victory ? t('胜') : t('负')}</span>
            <${VersionTag} version=${m.version ?? null} compact=${true} class="st-chip" /></td>
          <td class="num">${fmtNum(m.roundsPassed)}</td>
          <td class="st-go"><span class="st-go__inner">
            <button type="button" class="st-replay-btn" onClick=${() => onReplayById?.(m.id)}><${Icon} name="play" />${t('回放')}</button>
            <button type="button" class="st-replay-btn st-replay-btn--ghost" title=${t('删除该局战斗回放')} aria-label=${t('删除该局战斗回放')}
              onClick=${() => onDeleteReplay?.(m.id)}><${Icon} name="close" /></button>
          </span></td>
        </tr>`)}</tbody>
      </table></div>` : null}
    </div>` : null}
  <//>`;
}

/**
 * The replay's wait (hook-free: the tests draw it): why it cannot be drawn — the room plays another version
 * (`otherInRoom`), this server does not offer it, its set failed the check — else a spinner; 重试 for a failed set
 * outside a room; 返回统计 always.
 * @param {{ version: string, otherInRoom: boolean, offered: boolean, failed: boolean, inRoom: boolean, onBack: () => void }} props
 */
export function ReplayWait({ version, otherInRoom, offered, failed, inRoom, onBack }) {
  const label = versionLabel(version);
  const why = otherInRoom ? t('同盟中的数据由房间的版本决定，离开同盟后才能回看「{version}」的结算', { version: label })
    : !offered ? t('这台服务器没有提供「{version}」，不能回看该局结算', { version: label })
      : failed ? t('版本数据校验失败') : null;
  return html`<div class="st-loading st-replay-wait" data-testid="stats-replay-wait">
    ${why ? html`<p class=${cx('t-lo', failed && 'is-warn')}>${why}</p>`
      : html`<${Spinner} size="md" /><p class="t-lo">${version !== DEFAULT_VERSION ? t('正在载入「{version}」的数据…', { version: label }) : ''}</p>`}
    <div class="st-replay-wait__acts">
      ${failed && !inRoom ? html`<${Button} variant="primary" size="sm" data-testid="stats-replay-retry" onClick=${retryContentSet}>${t('重试')}<//>` : null}
      <${Button} variant="secondary" size="sm" icon="chevronLeft" data-testid="stats-replay-back" onClick=${onBack}>${t('返回统计')}<//>
    </div>
  </div>`;
}

/**
 * A stored match re-viewed as its settlement screen: the full game data is loaded now (the lobby alone never loads it)
 * — of the record's version, which the page loads first when it shows another (see the header). Until it can be drawn
 * the wait keeps 返回统计: the version may be one this server does not offer, the room may now play another, or the
 * version set may fail its check (重试). The record's version is the store's `replayVersion` from the moment the row is
 * opened, also in a room (where the room's version comes first, versions.js shownVersion): a room left while the replay is
 * open (kick, room closed) never moves the page to the lobby's version, so the settlement stays drawn.
 */
function Replay({ rec, onBack }) {
  const gd = useGameData();
  const res = useMemo(() => recordToResult(rec), [rec]);
  const version = recordVersion(rec);
  const inRoom = useStore((s) => !!s.room);
  // the default data: any set but another version's; another version: its own set or the room's / lobby preview's plugin set on it (§37.210)
  const activeCs = useStore(roomPluginCs);
  const previewCs = useStore((p) => ((!p.version || p.version === version) && p.content?.vanilla === false ? p.content.cs : null), Object.is, lobbyPreview);
  const roomCs = inRoom ? activeCs : previewCs;
  const versionState = useStore((c) => (version === DEFAULT_VERSION ? (c.kind === 'version' ? 'loading' : 'ready') : versionContentStatus(c, version, roomCs)), Object.is, contentSet);
  const versionReady = versionState === 'ready';
  const failed = version !== DEFAULT_VERSION && versionState === 'failed';
  const shown = useStore(shownVersion);
  const offered = useStore((s) => versionOffered(s, version));
  if (!gd.ready || !versionReady || shown !== version) {
    return html`<${ReplayWait} version=${version} otherInRoom=${inRoom && shown !== version} offered=${offered} failed=${failed} inRoom=${inRoom} onBack=${onBack} />`;
  }
  return html`<${ResultView} res=${res} pub=${null} myId=${rec.selfId} backLabel=${t('返回统计')} onBack=${onBack} quiet=${true}
    content=${rec.content ? { cs: rec.content.cs, vanilla: false, plugins: rec.content.plugins } : null} version=${rec.version ?? null} />`;
}

/**
 * Battle replay gate reusing the same `replayVersion` and `ReplayWait` version-switch flow as settlement Replay.
 */
function BattleReplayGate({ pkg, onBack, onDelete }) {
  const gd = useGameData();
  const version = pkg?.version || DEFAULT_VERSION;
  const inRoom = useStore((s) => !!s.room);
  const activeCs = useStore(roomPluginCs);
  const previewCs = useStore((p) => ((!p.version || p.version === version) && p.content?.vanilla === false ? p.content.cs : null), Object.is, lobbyPreview);
  const roomCs = inRoom ? activeCs : previewCs;
  const versionState = useStore((c) => (version === DEFAULT_VERSION ? (c.kind === 'version' ? 'loading' : 'ready') : versionContentStatus(c, version, roomCs)), Object.is, contentSet);
  const versionReady = versionState === 'ready';
  const failed = version !== DEFAULT_VERSION && versionState === 'failed';
  const shown = useStore(shownVersion);
  const offered = useStore((s) => versionOffered(s, version));
  if (!gd.ready || !versionReady || shown !== version) {
    return html`<${ReplayWait} version=${version} otherInRoom=${inRoom && shown !== version} offered=${offered} failed=${failed} inRoom=${inRoom} onBack=${onBack} />`;
  }
  return html`<${BattleReplayView} replay=${pkg} onBack=${onBack} onDelete=${onDelete} />`;
}

/** 统计数据's replay closed (or the overlay): the page shows its own version again (versions.js shownVersion). */
function clearReplayVersion() {
  if (store.get().replayVersion != null) store.set({ replayVersion: null });
}

/** The overlay, rendered while open (its data hooks run only then). */
function StatsScreen({ tab }) {
  const ready = useData('config', 'bands', 'bonds', 'assets');
  const gd = useMemo(() => makeLookups(ready), [ready, data.locale(), data.contentId()]);
  const [stats, setStats] = useState(() => loadStats());
  const [replay, setReplay] = useState(null);
  const [battleReplay, setBattleReplay] = useState(null);
  const [importReplayOpen, setImportReplayOpen] = useState(false);
  const [importCode, setImportCode] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [missingCsModal, setMissingCsModal] = useState(null);
  const boxRef = useRef(null);
  const fileRef = useRef(null);
  const replayFileRef = useRef(null);
  const replayRef = useRef(null);
  replayRef.current = replay;
  const battleReplayRef = useRef(null);
  battleReplayRef.current = battleReplay;
  const replayIds = useStore((s) => s.ids, Object.is, replayIndexStore);
  const replayMetas = useStore((s) => s.metas, Object.is, replayIndexStore);
  useEffect(() => { replayStorage.refreshIndex(); }, []);
  const inMatch = useStore((s) => selectRoute(s) === 'game');
  const nickname = useStore((s) => s.me.name);
  useCover(true, 'full', boxRef); // what the overlay covers is not drawn (ui/cover.js, §37.413)

  // a match starting (the host pressed 开始) takes the player to its briefing: the overlay must not sit on top of it
  useEffect(() => { if (inMatch) closeStats(); }, [inMatch]);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape' || document.querySelector('.modal')) return; // a confirm dialog on top takes the Esc
      if (battleReplayRef.current) return; // BattleReplayView handles its own Escape
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      if (replayRef.current) { setReplay(null); clearReplayVersion(); } else closeStats();
    };
    window.addEventListener('keydown', onKey, true);
    const timer = setTimeout(() => boxRef.current?.focus?.(), 30);
    return () => { window.removeEventListener('keydown', onKey, true); clearTimeout(timer); };
  }, []);

  const withModded = useStore((s) => s.withModded, Object.is, statsStore);
  // the version filter (see the header): the version shown unless another (or 全部版本) is picked
  const shown = useStore(shownVersion);
  const picked = useStore((s) => s.version, Object.is, statsStore);
  const versionPick = picked || shown;
  const recs = useMemo(() => recordsOfVersion(stats.records, versionPick), [stats, versionPick]);
  const agg = useMemo(() => aggregateStats(recs, { modded: withModded }), [recs, withModded]);
  // 卫戍成就 follows the version filter; lifetime strategy marks still follow the 「含插件对局」 switch.
  const achRecords = useMemo(() => achievementRecords(recs, withModded), [recs, withModded]);
  const badgeBands = data.get('bands');
  const badges = useMemo(() => strategyBadgeIds(achievementRecords(stats.records, withModded), badgeBands), [stats, withModded, badgeBands]);
  // the row's version is shown while the replay is open (`replayVersion`, a transient override — the lobby preference
  // stays), set before the replay mounts so its data hooks load that version's files (the replay waits for its data).
  // Set in a room too, where it changes nothing (the room's version comes first) but keeps the version when the room goes
  // away under the open replay: no flip to the lobby's version and back (review fix)
  const openRecord = (rec) => {
    const v = recordVersion(rec);
    if (v !== shownVersion(store.get()) && (store.get().room || !versionOffered(store.get(), v))) return;
    if (store.get().replayVersion !== v) store.set({ replayVersion: v });
    setReplay(rec);
  };
  const closeReplay = () => { setReplay(null); clearReplayVersion(); };
  const closeBattleReplay = () => { setBattleReplay(null); clearReplayVersion(); };
  const openBattleReplayPkg = (pkg, saved = true) => {
    const st = store.get();
    const v = pkg?.version || DEFAULT_VERSION;
    if (v !== shownVersion(st) && (st.room || !versionOffered(st, v))) {
      toast(st.room
        ? t('同盟中的数据由房间的版本决定，离开同盟后才能回看「{version}」的结算', { version: versionLabel(v) })
        : t('这台服务器没有提供「{version}」，不能回看该局结算', { version: versionLabel(v) }), 'warn');
      return;
    }
    const wantCs = pkg?.cs || pkg?.battles?.[0]?.spec?.cs || null;
    const vanillaCs = st.content?.vanilla || null;
    const activeCs = simContent()?.cs || null;
    const versionCsSet = new Set(
      Array.isArray(st.versions) ? st.versions.map((x) => x?.cs).filter(Boolean) : [],
    );
    const activeIsPlugin = !!(activeCs && activeCs !== vanillaCs && !versionCsSet.has(activeCs));
    const isOfficialReplay = !wantCs || (vanillaCs && wantCs === vanillaCs) || versionCsSet.has(wantCs);
    if (activeIsPlugin && wantCs !== activeCs) {
      setMissingCsModal({ cs: isOfficialReplay ? null : wantCs, moddedActive: isOfficialReplay });
      return;
    }
    if (wantCs) {
      const hasCs = (vanillaCs && wantCs === vanillaCs)
        || (activeCs && wantCs === activeCs)
        || versionCsSet.has(wantCs);
      if (!hasCs) {
        setMissingCsModal({ cs: wantCs, moddedActive: false });
        return;
      }
    }
    if (st.replayVersion !== v) store.set({ replayVersion: v });
    setBattleReplay({ pkg, saved });
  };
  const openBattleReplayById = async (id) => {
    const pkg = await replayStorage.load(id);
    if (!pkg) { toast(t('未找到该局的本地回放数据'), 'error'); replayStorage.refreshIndex(); return; }
    openBattleReplayPkg(pkg, true);
  };
  const openBattleReplay = (rec) => openBattleReplayById(rec.id);
  const deleteReplayById = async (id) => {
    if (!id) return;
    const ok = await confirmDialog({
      title: t('删除战斗回放'), micro: 'DELETE REPLAY', danger: true, okText: t('删除'),
      text: t('将从本机存储删除该局战斗回放（不影响统计数据）。'),
    });
    if (!ok) return;
    await replayStorage.remove(id);
    if (battleReplayRef.current?.pkg?.id === id) closeBattleReplay();
    toast(t('已删除该局战斗回放'), 'success');
  };
  const doDeleteBattleReplay = () => deleteReplayById(battleReplay?.pkg?.id);
  const doClearReplays = async () => {
    const ok = await confirmDialog({
      title: t('清空全部战斗回放'), micro: 'CLEAR REPLAYS', danger: true, okText: t('清空'),
      text: t('将从本机 IndexedDB 删除全部 {n} 份战斗回放（不影响统计数据），无法恢复。', { n: replayIds.length }),
    });
    if (!ok) return;
    await replayStorage.clearAll();
    toast(t('已清空本机战斗回放'), 'success');
  };
  const handleReplayImportText = async (rawText) => {
    setImportBusy(true);
    try {
      const pkg = await parseReplayInput(rawText);
      const saved = await replayStorage.save(pkg);
      setImportReplayOpen(false);
      setImportCode('');
      if (saved) toast(t('已导入战斗回放'), 'success');
      else toast(t('无法保存到本机存储（空间不足或不可用），仅本次临时播放'), 'warn');
      openBattleReplayPkg(pkg, saved);
    } catch (err) {
      const code = err?.code;
      toast(code === 'replay-too-large' ? t('回放文件过大，无法导入')
        : code === 'replay-unsupported-version' ? t('导入失败：这份回放由更新版本的客户端导出，请先升级客户端')
          : code === 'replay-decompress-unsupported' ? t('当前浏览器不支持解压该压缩分享码，请使用 JSON 文件导入')
            : t('导入失败：不是有效的战斗回放文件或分享码'), 'error');
    } finally {
      setImportBusy(false);
    }
  };
  const doReplayFile = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (file.size > MAX_REPLAY_BYTES) { toast(t('回放文件过大，无法导入'), 'error'); return; }
    await handleReplayImportText(await readFileText(file));
  };
  useEffect(() => clearReplayVersion, []);
  const reload = () => setStats(loadStats());

  const doExport = () => {
    try {
      const payload = exportStats(stats);
      downloadText(exportFilename(), JSON.stringify(payload));
      toast(t('已导出 {n} 条对局记录', { n: payload.records.length }), 'success');
    } catch (err) {
      toastError(err);
    }
  };
  const doFile = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = ''; // allow re-picking the same file
    if (!file) return;
    if (file.size > IMPORT_MAX_CHARS) { toast(t('文件过大，无法导入'), 'error'); return; }
    try {
      const raw = JSON.parse(await readFileText(file));
      const { stats: merged, added, skipped, dropped, name } = importStats(raw, loadStats());
      if (added && !saveStats(merged)) { toast(t('无法写入本机存储，可能已满'), 'error'); return; }
      if (!store.get().me.name && name) {
        identity.saveName(name);
        store.patch('me', { name });
      }
      reload();
      const tail = (skipped ? t('（跳过重复 {skipped} 条）', { skipped }) : '') + (dropped ? t('（{n} 条无法读取）', { n: dropped }) : '');
      toast(added ? t('已导入 {added} 条记录{tail}', { added, tail }) : t('没有新记录（全部与现有数据重复）'), 'success');
    } catch (err) {
      toast(err?.code === 'stats-newer-version' ? t('导入失败：这份文件由更新版本的客户端导出，请先升级客户端') : t('导入失败：不是有效的统计导出文件'), 'error');
    }
  };
  const doClear = async () => {
    const ok = await confirmDialog({
      title: t('清空统计数据'), micro: 'CLEAR STATISTICS', danger: true, okText: t('清空'),
      text: t('将删除本机保存的 {n} 条对局记录，无法恢复。', { n: stats.records.length }),
    });
    if (!ok) return;
    if (!saveStats(emptyStats())) { try { globalThis.localStorage?.removeItem('sp.pref.stats'); } catch { /* ignore */ } }
    reload();
    toast(t('已清空本机统计数据'), 'success');
  };

  if (battleReplay) return html`<div class="st st--replay" ref=${boxRef} tabindex="-1" role="dialog" aria-modal="true" aria-label=${t('战斗回放')}>
    <${BattleReplayGate} pkg=${battleReplay.pkg} onBack=${closeBattleReplay} onDelete=${battleReplay.saved ? doDeleteBattleReplay : null} />
  </div>`;

  if (replay) return html`<div class="st st--replay" ref=${boxRef} tabindex="-1" role="dialog" aria-modal="true" aria-label=${t('统计数据')}>
    <${Replay} rec=${replay} onBack=${closeReplay} />
  </div>`;

  const tabInfo = TABS.find((x) => x.id === tab) || TABS[0];
  const empty = !stats.records.length;
  return html`<div class="st" role="dialog" aria-modal="true" aria-label=${t('统计数据')} tabindex="-1" ref=${boxRef}>
    <div class="st__bg" aria-hidden="true"></div>
    <header class="st-top">
      <div class="st-top__left">
        <${Button} variant="ghost" size="md" icon="chevronLeft" class="st-back" onClick=${closeStats} aria-label=${t('返回')} title=${t('返回 (Esc)')}>${t('返回')}<//>
      </div>
      <div class="st-top__center">
        <${MicroLabel} tone="mint">STATISTICS // ${tabInfo.micro}<//>
        <div class="st-tabs" role="tablist" aria-label=${t('统计数据')}>
          ${TABS.map((x) => html`<button key=${x.id} type="button" role="tab" aria-selected=${x.id === tab ? 'true' : 'false'} data-tab=${x.id}
            class=${cx('st-tab', x.id === tab && 'is-on')} onClick=${() => statsStore.set({ tab: x.id })}>${t(x.name)}</button>`)}
        </div>
      </div>
      <div class="st-top__right">
        <${Button} variant="ghost" size="sm" data-testid="stats-import-replay" onClick=${() => setImportReplayOpen(true)} title=${t('导入战斗回放文件或分享码')}>${t('导入回放')}<//>
        <${Button} variant="ghost" size="sm" data-testid="stats-export" disabled=${empty || stats.newer} onClick=${doExport} title=${t('导出为文件（可在别的设备上导入）')}>${t('导出')}<//>
        <${Button} variant="ghost" size="sm" data-testid="stats-import" disabled=${stats.newer} onClick=${() => fileRef.current?.click()} title=${t('从导出的文件导入（与现有记录合并）')}>${t('导入')}<//>
        <input ref=${fileRef} type="file" accept="application/json,.json" hidden onChange=${doFile} />
        <input ref=${replayFileRef} type="file" accept="application/json,.json" hidden onChange=${doReplayFile} />
        <${Button} variant="secondary" size="sm" data-testid="stats-clear" disabled=${empty || stats.newer} onClick=${doClear} title=${t('清空本机的统计数据')}>${t('清空')}<//>
      </div>
    </header>
    <p class="st-note"><${Icon} name="info" />${t('本机数据：只保存在这个浏览器里，不会上传到服务器；同盟对局里队友的代号也会存在本机（导出文件里也有）。')}</p>
    ${stats.damaged ? html`<p class="st-note is-warn"><${Icon} name="warn" />${t('本机保存的统计数据无法读取，已另存为备份，从现在起重新记录。')}</p>` : null}
    ${stats.dropped ? html`<p class="st-note is-warn"><${Icon} name="warn" />${t('有 {n} 条记录已损坏，已忽略。', { n: stats.dropped })}</p>` : null}
    <${VersionFilter} records=${stats.records} value=${versionPick} shown=${shown} />
    <div class="ui-slot" data-ui-slot="stats.tab" aria-label=${t('界面插件')} dangerouslySetInnerHTML=${{ __html: '' }}></div>
    <main class="st-body" data-tab=${tab}>
      ${!ready ? html`<div class="st-loading"><${Spinner} size="md" /></div>`
        : stats.newer ? html`<p class="st-empty">${t('检测到更新版本的统计数据，请先升级客户端再查看，以免覆盖数据。')}</p>`
          : empty ? html`<p class="st-empty">${t('还没有记录 —— 完成一局对局后，这里会开始积累。')}</p>`
            : !recs.length && !(tab === 'bands' && badges.length) ? html`<p class="st-empty" data-testid="stats-version-empty">${t('这个版本还没有记录。')}</p>`
            : tab === 'bands' ? html`<${Bands} agg=${agg} gd=${gd} badges=${badges} />`
              : tab === 'totals' ? html`<${CombatSums} agg=${agg} />`
                : tab === 'history' ? html`<${History} records=${recs} gd=${gd} onOpen=${openRecord} replayIds=${replayIds} replayMetas=${replayMetas}
                  onReplay=${openBattleReplay} onReplayById=${openBattleReplayById} onDeleteReplay=${deleteReplayById} onClearReplays=${doClearReplays} />`
                  : html`<${Overview} agg=${agg} gd=${gd} nickname=${nickname} records=${achRecords} />`}
    </main>
    <${Modal} open=${importReplayOpen} onClose=${() => setImportReplayOpen(false)} title=${t('导入战斗回放')} micro="IMPORT REPLAY">
      <div class="st-imp-replay">
        <textarea class="st-imp-replay__ta" value=${importCode} placeholder=${t('在此粘贴回放分享码（SPREP1: / SPREP0:）或 JSON 内容，或点击下方选择文件')}
          onInput=${(e) => setImportCode(e.currentTarget.value)}></textarea>
        <div class="st-imp-replay__acts">
          <${Button} variant="secondary" size="sm" disabled=${importBusy} onClick=${() => replayFileRef.current?.click()}>${t('选择 JSON 文件')}<//>
          <${Button} variant="primary" size="sm" disabled=${importBusy || !importCode.trim()} onClick=${() => handleReplayImportText(importCode)}>${t('导入并观看')}<//>
        </div>
      </div>
    <//>
    <${Modal} open=${!!missingCsModal} onClose=${() => setMissingCsModal(null)} title=${t('无法播放战斗回放')} micro="MISSING CONTENT SET">
      <div class="rp-export">
        <p class="rp-export__note">${missingCsModal?.moddedActive
          ? t('当前页面已加载插件内容集，请先离开插件同盟后再观看官方原版回放。')
          : t('此回放需要以下内容集，本地未加载该内容集，无法模拟：')}</p>
        ${missingCsModal?.cs ? html`<code class="st-missing-cs" data-testid="stats-missing-cs">${missingCsModal.cs}</code>` : null}
        <div class="rp-export__acts">
          <${Button} variant="primary" size="sm" data-testid="stats-missing-cs-ok" onClick=${() => setMissingCsModal(null)}>${t('确认')}<//>
        </div>
      </div>
    <//>
  </div>`;
}

/**
 * 成就统计 (the lobby's achievement card, PR #643 — the event's 卫戍协议：盟约 achievement window, video 1:28–1:43; the
 * lobby's statistics entry by the maintainer's decision of 2026-10-21): one scrolling window under an orange banner — the
 * doctor's line and titles, 卫戍成就 (the peak alliance's match and the single-match records), 盟约记录 and 策略记录. It
 * only reads this browser's records (`peekStatsRecords`: a damaged or newer store is left for 统计数据 to handle) and,
 * like 统计数据 with 「含插件对局」 off, leaves the gameplay-plugin matches out of every block (achievementRecords for the
 * peak and the marks); 查看完整统计 opens 统计数据. The lineup's portraits, 自选 units and gear need chess / backups / items:
 * loaded here, since nothing on the lobby path loads them.
 * In 规程's season the banner is the official 规程 one (owner recording 2026-11-30, video 1 0:05–0:20; §37.399): a dark red
 * band with the season's key art (`bg_season_on`) faint behind it and the 「卫戍协议【规程】」 lockup (`common_title`) at the
 * right — its name as text without the local-client art — over the same dark window; every block below is unchanged
 * (盟约记录 / 策略记录 are already this browser's top three). In both looks with 设置「经典界面」 on or off.
 * @param {{ onClose: () => void }} props
 */
export function AchievementDialog({ onClose }) {
  const ready = useData('config', 'bands', 'bonds', 'assets', 'chess', 'items', 'backups', 'local');
  const gd = useMemo(() => makeLookups(ready), [ready, data.locale(), data.contentId()]);
  // the season of the version shown (DESIGN §35.23), like the lobby's card
  const season = useStore((s) => seasonOf(shownVersion(s)));
  const reg = season === REGULATION_SEASON;
  const all = useMemo(() => peekStatsRecords(), []);
  const records = useMemo(() => recordsOfSeason(all, season), [all, season]);
  const agg = useMemo(() => aggregateStats(records), [records]);
  const official = useMemo(() => achievementRecords(records), [records]);
  const badgeBands = data.get('bands');
  const badges = useMemo(() => strategyBadgeIds(achievementRecords(all), badgeBands), [all, badgeBands]);
  // a title in an alphabetic script (English …): ": " between its halves, as on the hub and the title screen
  const colon = scriptOf(t('卫戍协议')) === 'alphabetic' ? ': ' : '：';
  const nickname = useStore((s) => s.me.name);
  const fonts = ready ? uiUrl(gd.m, 'statistics/fontStyles') : null;
  const more = () => { onClose(); openStats(); };
  const regArt = reg ? localAsset(REGULATION_ART, 'bg_season_on') : null;
  const regTitle = reg ? localAsset(REGULATION_ART, 'common_title') : null;
  return html`<${Modal} open=${true} onClose=${onClose} class=${reg ? 'achv achv--reg' : 'achv'} veilClass="achv-veil">
    ${reg ? html`<header class="achv__banner achv__banner--reg" data-testid="achievement-banner" data-season=${season}>
      ${regArt ? html`<img class="achv__regart" src=${regArt} alt="" aria-hidden="true" />` : null}
      <${Img} src=${ready ? uiUrl(gd.m, 'settle/common_logo') : null} class="achv__logo" fallback=${html`<span class="achv__logo-text">STRONGHOLD PROTOCOL</span>`} />
      <h2 class="modal__title achv__name achv__regname">${regTitle ? html`<img src=${regTitle} alt=${t('卫戍协议·规程')} />` : t('卫戍协议·规程')}</h2>
      <button type="button" class="achv__close" onClick=${onClose} aria-label=${t('关闭')} title=${t('关闭')}><${Icon} name="close" /></button>
    </header>` : html`<header class="achv__banner" data-testid="achievement-banner" data-season=${season}>
      <${Img} src=${ready ? uiUrl(gd.m, 'settle/common_logo') : null} class="achv__logo" fallback=${html`<span class="achv__logo-text">STRONGHOLD PROTOCOL</span>`} />
      <div class="achv__title">
        <span class="achv__mark" aria-hidden="true"><${Img} src=${ready ? uiUrl(gd.m, 'entry/season_logo') : null} /></span>
        <span class="achv__en" aria-hidden="true">ALLIANCE</span>
        <h2 class="modal__title achv__name">${t('卫戍协议')}<span>${colon}</span>${t('盟约')}</h2>
      </div>
      <button type="button" class="achv__close" onClick=${onClose} aria-label=${t('关闭')} title=${t('关闭')}><${Icon} name="close" /></button>
    </header>`}
    <div class="achv__scroll st-body" data-testid="achievement-dialog">
      ${fonts ? html`<link rel="stylesheet" href=${fonts} />` : null}
      ${!ready ? html`<div class="st-loading"><${Spinner} size="md" /></div>` : html`
        <${ProfileBlock} agg=${agg} gd=${gd} nickname=${nickname} />
        <${RecordHeading} title=${t('卫戍成就')} manifest=${gd.m} class="st-record-heading--achievement" />
        <${BondAchievement} peak=${highestBondRecord(official)} gd=${gd} />
        <${MatchRecords} maxima=${agg.maxima} manifest=${gd.m} />
        <${BondRecords} agg=${agg} gd=${gd} />
        <${StrategyRecords} agg=${agg} gd=${gd} badges=${badges} />`}
    </div>
    <footer class="achv__foot">
      <span><${Icon} name="info" />${t('本机记录：只保存在这个浏览器里')}</span>
      <button type="button" class="achv__more" onClick=${more}>${t('查看完整统计')}<${Icon} name="chevronRight" /></button>
    </footer>
  <//>`;
}

/** Global stats viewer host — mounted once by main.js; renders nothing (and loads nothing) until opened. */
export function StatsHost() {
  const { open, tab } = useStore((s) => s, Object.is, statsStore);
  if (!open) return null;
  return html`<${StatsScreen} tab=${tab} />`;
}

