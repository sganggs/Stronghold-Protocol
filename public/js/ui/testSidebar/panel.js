import { slotRecord } from '../diyModel.js';
import { useEffect, useRef, useState } from '../../../vendor/hooks.module.js';
import { html } from '../components.js';
import { useStore } from '../../store.js';
import { data, useData } from '../../data.js';
import { net } from '../../net.js';
import { toast } from '../toasts.js';
import { t, N_ } from '../../../../shared/i18n.js';
import { actionForKey } from '../gameLogic/shortcuts.js';
import { settingsStore } from '../settings.js';
import { chessAvatarUrl } from '../assetUrls.js';
import { Img } from '../gameComponents.js';
import { Catalogue, Bonds } from './catalogues.js';
import { NumberBox, Switch, UpgradeNote } from './controls.js';

const pages = [
  ['status', N_('状态'), 'M3 12h4l2-6 4 12 2-6h6'],
  ['ops', N_('干员'), 'M15.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM5 21v-2a7 7 0 0 1 14 0v2'],
  ['items', N_('装备'), 'm4 8 8-4 8 4v9l-8 4-8-4z M4 8l8 4 8-4 M12 12v9'],
  ['bonds', N_('盟约'), 'm12 2 9 10-9 10-9-10z M8 12l4-4 4 4-4 4z'],
  ['enemies', N_('敌人'), 'M3 4l9 5 9-5v10l-9 7-9-7z M7 12l3 2m7-2-3 2'],
  ['range', N_('木桩'), 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0'],
];
const fighting = new Set(['COMBAT', 'UNITE', 'FINAL_ASSAULT', 'HIDDEN_CORE']);
function read(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function save(k, v) {
  try {
    localStorage.setItem(k, v);
  } catch {}
}
const time = (n) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
const pretty = (n) => Math.round(n || 0).toLocaleString();

function Status({ pub, mine, p, host, disabled, send }) {
  const funds = (on) => send('infFunds', { on });
  const max = Math.max(p?.last || 0, p?.boss || 0, p?.hidden || 0);
  return html`<div class="tsb-scroll">
    <${NumberBox}
      label=${t('目标生命')}
      value=${mine.lp}
      max=${999}
      large
      disabled=${disabled}
      onSave=${(value) => send('lp', { value })}
    />
    ${host &&
    pub.bossHp &&
    html`<${NumberBox}
      label=${t('领袖生命')}
      value=${pub.bossHp.hp}
      max=${pub.bossHp.max}
      large
      onSave=${(value) => send('hp', { value })}
    />`}
    ${host &&
    pub.teamLp != null &&
    html`<${NumberBox}
      label=${t('队伍生命')}
      value=${pub.teamLp}
      max=${9999}
      large
      disabled=${['COMBAT', 'UNITE'].includes(pub.phase)}
      onSave=${(value) => send('teamLp', { value })}
    />`}
    <${Switch} label=${t('无限资金')} checked=${p?.funds} disabled=${!p} onChange=${funds} />
    ${!p && html`<${UpgradeNote} />`}
    ${host &&
    html`<section class="tsb-rounds">
      <h3>${t('跳到回合')}</h3>
      <small>${t('本回合结束后生效')}</small> ${p
        ? html`<div class="tsb-timeline">
              ${Array.from({ length: max }, (_, i) => {
                const n = i + 1,
                  mark = n === p.hidden ? '✦' : n === p.boss ? '★' : p.sp?.includes(n) ? '◆' : '';
                return html`<button
                  aria-pressed=${p.round === n}
                  aria-current=${pub.round === n ? 'step' : null}
                  disabled=${!mine.bandId}
                  title=${t('第 {n} 回合', { n })}
                  onClick=${() => send('nextRound', { round: n === p.round ? 0 : n })}
                >
                  ${n}<i>${mark}</i>
                </button>`;
              })}
            </div>
            <small>◆ ${t('机变')} ★ ${t('领袖')} ✦ ${t('隐藏回合')}</small>`
        : html`<${UpgradeNote} />`}
    </section>`}
  </div>`;
}

function combatIdentity(row, picks) {
  const raw = data.lookup('chess', row.defId);
  const base = raw?.baseId || row.defId?.replace(/_b$/, '_a');
  const pick = picks?.[base] || picks?.[row.defId];
  const elite = raw?.isGolden || /_b$/.test(row.defId);
  if (pick) {
    const rec = slotRecord(base, pick, { chess: data.get('chess'), backups: data.get('backups') }, { elite });
    if (rec?.charId && (!row.charId || row.charId === rec.charId)) return rec;
  }
  const charId = row.charId || pick?.charId;
  if (charId && (pick || raw?.isDiy || !raw))
    return { charId, name: data.get('backups')?.units?.[charId]?.name || row.name, isGolden: elite };
  return raw || data.lookup('tokens', row.defId);
}
function Range({ p, send, picks }) {
  const mode = p?.mode || 'off',
    live = p?.live;
  const [choice, select] = useState(mode === 'mixed' ? 'mixed' : 'only');
  useEffect(() => {
    if (mode !== 'off') select(mode);
  }, [mode]);
  const sorted = [...(live?.units || [])].sort((a, b) => b.dmg - a.dmg);
  const total = live?.total ?? 0,
    peak = sorted[0]?.dmg || 1;
  return html`<div class="tsb-scroll">
    <${Switch}
      label=${t('木桩测伤')}
      checked=${mode !== 'off'}
      disabled=${!p}
      onChange=${(on) => send('practice', { mode: on ? choice : 'off' })}
    />
    <small>${t('从下一场战斗开始生效')}</small>
    <div class="tsb-segment">
      ${[
        ['only', N_('只有木桩')],
        ['mixed', N_('木桩和本回合敌人')],
      ].map(
        ([key, label]) =>
          html`<button
            disabled=${!p}
            aria-pressed=${choice === key}
            onClick=${async () => {
              if (mode === 'off' || (await send('practice', { mode: key }))) select(key);
            }}
          >
            ${t(label)}
          </button>`
      )}
    </div>
    ${!p && html`<${UpgradeNote} />`}
    ${live &&
    html`<section class="tsb-readout">
        <div><small>${t('已用时间')}</small><b>${time(live.elapsed)}</b></div>
        <div><small>${t('总伤害')}</small><b>${pretty(total)}</b></div>
        <div><small>${t('总 DPS')}</small><b>${pretty(live.elapsed ? total / live.elapsed : 0)}</b></div>
      </section>
      <div class="tsb-damage">
        ${sorted.map((r) => {
          const rec = combatIdentity(r, picks);
          return html`<div key=${r.id}>
            <${Img} src=${chessAvatarUrl(data.get('assets'), rec)} alt="" />
            <span
              >${data.localeName(rec?.name || r.name)}<i style=${{ width: Math.max(0, (100 * r.dmg) / peak) + '%' }}
            /></span>
            <b>${pretty(r.dmg)}</b>
          </div>`;
        })}
      </div>
      <div class="tsb-actions">
        <button onClick=${() => send('resetDamage')}>${t('重置统计')}</button>
        <button class="tsb-primary" onClick=${() => send('endPractice')}>${t('结束战斗')}</button>
      </div>`}
  </div>`;
}

import { useBondEdits } from './bondEdits.js';
export function Panel({ classic }) {
  const pub = useStore((s) => s.match.public),
    mine = useStore((s) => s.match.private),
    host = useStore((s) => s.room?.hostId === s.me.playerId);
  const roomCode = useStore((s) => s.room?.code);
  const edits = useBondEdits(roomCode, mine);
  useData('chess', 'items', 'bonds', 'assets', 'backups');
  const p = mine?.testPanel?.version >= 1 ? mine.testPanel : null;
  const [page, setPage] = useState(() => {
    const value = read('sp.testSidebar.page', 'status');
    return pages.some((p) => p[0] === value) ? value : 'status';
  });
  const [open, setOpen] = useState(() => read('sp.testConsoleOpen', '0') === '1'),
    [full, expand] = useState(false);
  const input = useRef(null),
    drag = useRef(null),
    swiped = useRef(false),
    lastFight = useRef(null);
  const choose = (key) => {
    setPage(key);
    save('sp.testSidebar.page', key);
  };
  const toggle = (on) => {
    setOpen(on);
    save('sp.testConsoleOpen', on ? '1' : '0');
    if (!on) expand(false);
  };
  useEffect(() => {
    let sheet = document.querySelector('link[data-test-sidebar]');
    if (!sheet) {
      sheet = document.createElement('link');
      sheet.rel = 'stylesheet';
      sheet.href = new URL('./panel.css', import.meta.url).href;
      sheet.dataset.testSidebar = '';
      document.head.appendChild(sheet);
    }
  }, []);
  useEffect(() => {
    const id = p?.live ? p.live.field + ':' + p.live.round : null;
    if (id && id !== lastFight.current) choose('range');
    lastFight.current = id;
  }, [p?.live?.field, p?.live?.round]);
  useEffect(() => {
    const key = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === 'Escape' && open) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggle(false);
        return;
      }
      if (e.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return;
      if (e.code === 'Backquote' && !actionForKey(e, settingsStore.get()?.keys)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggle(!open);
      } else if (open && (page === 'ops' || page === 'items') && e.key === '/') {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, page]);
  async function send(cmd, args) {
    try {
      await net.request('g.test', { cmd, ...(args ? { args } : {}) });
      return true;
    } catch (e) {
      const code = e?.code || e?.error,
        msg =
          code === 'RATE'
            ? N_('点得太快，请稍等一下')
            : code === 'WRONG_PHASE'
              ? N_('当前阶段不能改，结束后再试')
              : code === 'NOT_HOST' || code === 'SPECTATOR'
                ? N_('当前没有操作权限')
                : cmd === 'enemyPlan'
                  ? N_('添加失败，请检查敌人数量或当前木桩状态')
                  : cmd === 'nextRound'
                    ? N_('没有这个回合')
                    : code === 'SOLD_OUT'
                      ? N_('装备库存不足')
                      : N_('操作未完成，请稍后再试');
      toast(t(msg), 'error');
      return false;
    }
  }
  if (!mine || !pub) return null;
  const battle = fighting.has(pub.phase),
    blocked = battle || ['LOBBY', 'RESULT'].includes(pub.phase);
  const queued = !!p?.round || (p && (p.live ? p.mode !== p.live.mode : p.mode !== 'off'));
  return html`<aside
    class=${'tsb' + (open ? ' tsb-open' : '') + (full ? ' tsb-full' : '')}
    aria-label=${t('测试面板')}
    data-testid="test-console"
  >
    <nav
      class="tsb-rail"
      onClickCapture=${(e) => {
        if (swiped.current) {
          swiped.current = false;
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onPointerDown=${(e) => {
        swiped.current = false;
        drag.current = e.clientY;
      }}
      onPointerUp=${(e) => {
        if (drag.current == null) return;
        const dy = e.clientY - drag.current;
        drag.current = null;
        if (Math.abs(dy) > 35 && matchMedia('(max-width:720px),(pointer:coarse) and (max-width:1366px)').matches) {
          swiped.current = true;
          if (dy < 0) {
            toggle(true);
            expand(true);
          } else if (full) expand(false);
          else toggle(false);
        }
      }}
      onPointerCancel=${() => {
        drag.current = null;
      }}
    >
      <button class="tsb-badge" aria-expanded=${open} onClick=${() => toggle(!open)}>${t('测试')}</button>
      ${pages
        .filter(([k]) => k !== 'enemies' || p?.enemyPlan)
        .map(
          ([key, label, path]) =>
            html`<button
              title=${t(label)}
              aria-label=${t(label)}
              aria-pressed=${key === page && open}
              onClick=${() => {
                choose(key);
                toggle(true);
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d=${path} /></svg>
            </button>`
        )}
    </nav>
    ${open &&
    html`<div class="tsb-body">
      <header>
        <h2>${t(pages.find((r) => r[0] === page)[1])}</h2>
        <button onClick=${classic}>${t('测试指令')}</button>
        <button aria-label=${t('收起')} onClick=${() => toggle(false)}>×</button>
      </header>
      ${queued &&
      html`<div class="tsb-pending">
        <small>${t('下回合')}</small> ${!!p.round &&
        html`<button disabled=${!host} onClick=${() => send('nextRound', { round: 0 })}>
          ${t('第 {n} 回合', { n: p.round })} ×
        </button>`}
        ${(p.live ? p.mode !== p.live.mode : p.mode !== 'off') &&
        html`<button onClick=${() => send('practice', { mode: p.live?.mode || 'off' })}>
          ${t(p.mode === 'off' ? N_('关闭木桩') : N_('木桩测伤'))} ×
        </button>`}
      </div>`}
      ${battle &&
      page !== 'range' &&
      page !== 'enemies' &&
      html`<small class="tsb-hint">${t('战斗中，结束后可修改')}</small>`}
      ${page === 'status'
        ? html`<${Status} pub=${pub} mine=${mine} p=${p} host=${host} disabled=${blocked} send=${send} />`
        : page === 'enemies'
          ? html`<${Enemies} p=${p} send=${send} />`
          : page === 'range'
            ? html`<${Range} picks=${mine.diy} p=${p} send=${send} />`
            : page === 'bonds'
              ? html`<${Bonds} mine=${mine} modern=${!!p} disabled=${blocked} edits=${edits} input=${input} />`
              : html`<${Catalogue}
                  key=${page}
                  op=${page === 'ops'}
                  picks=${mine.diy}
                  disabled=${blocked}
                  send=${send}
                  input=${input}
                />`}
    </div>`}
  </aside>`;
}

import { enemyIconUrl } from '../assetUrls.js';

function Enemies({ p, send }) {
  const ready = useData('enemies', 'assets');
  const [query, search] = useState(''),
    [page, turn] = useState(0),
    [count, setCount] = useState('1');
  const [selected, select] = useState(''),
    [busy, wait] = useState(false),
    [only, filter] = useState(false);
  if (!p?.enemyPlan) return html`<small>${t('此区服暂未开放敌人配置')}</small>`;
  if (!ready) return html`<small>${t('正在加载敌人图鉴…')}</small>`;
  const plan = p.enemyPlan,
    all = data.get('enemies') || {},
    assets = data.get('assets');
  const q = query.trim().toLowerCase(),
    total = Object.values(plan).reduce((a, b) => a + b, 0);
  const title = (e) => data.localeName(e.name) || e.key;
  const list = Object.keys(all).filter(
    (k) =>
      (!only || plan[k]) && [title(all[k]), all[k].name, all[k].handbookIndex, k].join(' ').toLowerCase().includes(q)
  );
  const pages = Math.max(1, Math.ceil(list.length / 30)),
    at = Math.min(page, pages - 1);
  const chosen = all[selected],
    n = Number(count),
    valid = Number.isInteger(n) && n >= 1 && n <= 100;
  const issue = async (action, key, count) => {
    if (busy) return;
    wait(true);
    try {
      if (await send('enemyPlan', { action, key, count }))
        toast(
          t(
            action === 'spawn'
              ? N_('已在当前木桩战添加敌人')
              : action === 'clear'
                ? N_('已清空额外敌人')
                : count
                  ? N_('已保存出场数量')
                  : N_('已移除')
          ),
          'success'
        );
    } finally {
      wait(false);
    }
  };
  return html`<div class="tsb-scroll" data-testid="enemy-settings">
    <style>
      .tsb .te-tools {
        position: sticky;
        top: 0;
        z-index: 1;
        background: #17191b;
        padding: 3px 0 6px;
      }
      .tsb .te-row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin: 4px 0;
        flex-wrap: wrap;
      }
      .tsb .te-row input {
        background: #222;
        border: 1px solid #555;
        border-radius: 5px;
        min-width: 0;
        width: 62px;
        padding: 5px;
      }
      .tsb .te-entry {
        display: flex;
        width: 100%;
        align-items: center;
        text-align: left;
        gap: 8px;
        margin: 4px 0;
        min-height: 45px;
      }
      .tsb .te-entry[aria-pressed='true'] {
        border-color: var(--ta);
        background: #604b2a;
      }
      .tsb .te-entry img {
        width: 38px;
        height: 38px;
        object-fit: contain;
      }
      .tsb .te-entry span {
        min-width: 0;
        flex: 1;
        overflow-wrap: anywhere;
      }
      .tsb .te-entry small {
        display: block;
        color: #bbb;
        font-size: 11px;
      }
      .tsb .te-entry b {
        color: var(--ta);
      }
      @media (max-height: 530px) {
        .tsb .te-tools {
          position: static;
        }
      }
    </style>
    <small
      >${t('从当前版本全部敌人中选择。保存后，每次普通战、首领战或木桩战都会额外出场，直到移除。联防不变。')}</small
    >
    <div class="te-tools">
      <div class="tsb-search">
        <input
          type="search"
          aria-label=${t('搜索敌人')}
          placeholder=${t('名称、图鉴编号或 ID')}
          value=${query}
          onInput=${(e) => {
            search(e.currentTarget.value);
            turn(0);
          }}
        />
      </div>
      <div class="te-row">
        <button
          aria-pressed=${only}
          onClick=${() => {
            filter(!only);
            turn(0);
          }}
        >
          ${only ? t('查看全部') : t('查看已选')} · ${total}/100
        </button>
        <button disabled=${busy || !total} onClick=${() => issue('clear', '', 0)}>${t('清空')}</button>
        <small>${list.length}</small>
      </div>
      ${chosen &&
      html`<b>${title(chosen)} · ${selected}</b>
        <div class="te-row">
          <input
            type="number"
            aria-label=${t('敌人数量')}
            min="1"
            max="100"
            value=${count}
            onInput=${(e) => setCount(e.currentTarget.value)}
          />
          <button
            class="tsb-primary"
            disabled=${busy || !valid || total - (plan[selected] || 0) + n > 100}
            onClick=${() => issue('set', selected, n)}
          >
            ${t('保存数量')}
          </button>
          ${!!plan[selected] &&
          html`<button disabled=${busy} onClick=${() => issue('set', selected, 0)}>${t('移除')}</button>`}
          ${p.live &&
          html`<button disabled=${busy || !valid} onClick=${() => issue('spawn', selected, n)}>
            ${t('立即加入本场木桩')}
          </button>`}
        </div>`}
    </div>
    <div class="te-row">
      <button disabled=${!at} onClick=${() => turn(at - 1)}>${t('上一页')}</button>${at + 1} / ${pages}
      <button disabled=${at + 1 >= pages} onClick=${() => turn(at + 1)}>${t('下一页')}</button>
    </div>
    ${list.slice(at * 30, at * 30 + 30).map(
      (k) =>
        html`<button
          class="te-entry"
          key=${k}
          aria-pressed=${selected === k}
          onClick=${(e) => {
            e.currentTarget.closest('.tsb-scroll').scrollTop = 0;
            select(k);
            setCount(String(plan[k] || 1));
          }}
        >
          <${Img} src=${enemyIconUrl(assets, k)} alt="" />
          <span>${title(all[k])}<small>${all[k].handbookIndex || ''} ${k}</small></span>
          ${!!plan[k] && html`<b>×${plan[k]}</b>`}
        </button>`
    )}
    ${!list.length && html`<small>${t('没有符合条件的敌人')}</small>`}
  </div>`;
}
