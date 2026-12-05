import { useEffect, useLayoutEffect, useMemo, useRef, useState } from '../../../vendor/hooks.module.js';
import { html, BondDisc } from '../components.js';
import { OperatorImage, Img } from '../gameComponents.js';
import { itemIconUrl, bondIconUrl } from '../assetUrls.js';
import { data } from '../../data.js';
import { t, N_ } from '../../../../shared/i18n.js';
import { diyRecord } from '../../../../shared/diy.js';
import { BondNumber } from './bondEdits.js';
import { Search, Select } from './controls.js';

const professions = {
  PIONEER: N_('先锋'),
  WARRIOR: N_('近卫'),
  TANK: N_('重装'),
  SNIPER: N_('狙击'),
  CASTER: N_('术师'),
  MEDIC: N_('医疗'),
  SUPPORT: N_('辅助'),
  SPECIAL: N_('特种'),
};
const kinds = {
  BOND: N_('盟约'),
  BOND_GRANT: N_('赋予盟约'),
  SET: N_('套装'),
  STAT: N_('属性'),
  ECONOMY: N_('经济'),
  SP: N_('技力'),
  RECRUIT: N_('招募'),
  ON_HIT: N_('攻击'),
  SURVIVAL: N_('生存'),
};
const colors = ['#a9a9a9', '#ccc8c0', '#8bd7a3', '#76b8d2', '#b296d3', '#e1c17b', '#f5a576'];
const name = (r) => data.localeName(r?.name || '');
const byNum = (a, b) => Number(a) - Number(b);
const options = (values, display, sort) =>
  [...new Set(values.filter((k) => k != null))].sort(sort).map((k) => [String(k), display(k)]);
const hasName = (r, q) => !q || (r.name + ' ' + name(r)).toLowerCase().includes(q.trim().toLowerCase());

function Card({ rec, op, elite, chess, assets, bonds, disabled, send }) {
  const [done, flash] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const grant = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await send(op ? 'chess' : 'item', { id: op && elite ? rec.upgradeChessId : op ? rec.chessId : rec.id });
    setBusy(false);
    if (ok) {
      flash(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => flash(false), 650);
    }
  };
  const art = op && elite ? chess[rec.upgradeChessId] || rec : rec;
  const title = [name(rec), ...(op ? rec.bonds || [] : []).map((k) => name(bonds[k])).filter(Boolean)].join(' · ');
  return html`<button
    class=${'tsb-card' + (done ? ' tsb-flash' : '')}
    title=${title}
    aria-label=${title}
    disabled=${disabled || busy || (op && elite && !chess[rec.upgradeChessId])}
    style=${{ '--tier-color': colors[Number(op ? rec.price : rec.tier)] || colors[0] }}
    onClick=${grant}
  >
    ${op
      ? html`<${OperatorImage} m=${assets} chess=${art} portrait avatarFallback class="tsb-art" />`
      : html`<${Img} src=${itemIconUrl(assets, rec)} class="tsb-item" />`}
    <span>${name(rec)}</span>${done && html`<i aria-hidden="true">✓</i>`}
  </button>`;
}

function Grid({ records, filterKey, ...rest }) {
  const view = useRef(null);
  const [size, resize] = useState([302, 320]);
  const [y, scroll] = useState(0);
  useLayoutEffect(() => {
    const el = view.current;
    const measure = () => resize([el.clientWidth, el.clientHeight]);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (view.current) view.current.scrollTop = 0;
    scroll(0);
  }, [filterKey]);
  const cols = Math.max(1, Math.floor((size[0] + 6) / 78));
  const edge = Math.min(80, (size[0] - 6 * (cols - 1)) / cols);
  const pitch = edge + 6,
    rows = Math.ceil(records.length / cols);
  const first = Math.max(0, Math.min(rows - 1, Math.floor(y / pitch) - 1));
  const last = Math.min(rows, first + Math.ceil(size[1] / pitch) + 3);
  return html`<div class="tsb-gridview" ref=${view} onScroll=${(e) => scroll(e.currentTarget.scrollTop)}>
    ${records.length
      ? html`<div style=${{ height: Math.max(0, rows * pitch - 6) + 'px', position: 'relative' }}>
          <div
            class="tsb-grid"
            style=${{ top: first * pitch + 'px', gridTemplateColumns: 'repeat(' + cols + ',' + edge + 'px)' }}
          >
            ${records
              .slice(first * cols, last * cols)
              .map((r) => html`<${Card} key=${r.chessId || r.id} rec=${r} ...${rest} />`)}
          </div>
        </div>`
      : html`<p class="tsb-empty">${t('没有匹配结果')}</p>`}
  </div>`;
}

export function selectedDiyRecords(chess, backups, picks) {
  const roster = { chess, backups };
  const normal = [];
  const elite = {};
  for (const [slot, pick] of Object.entries(picks || {})) {
    const base = diyRecord(slot, pick, { data: roster });
    const upgrade = diyRecord(slot, pick, { data: roster, elite: true });
    if (!base || !upgrade) continue;
    normal.push(base);
    elite[upgrade.chessId] = upgrade;
  }
  return { normal, elite };
}

export function Catalogue({ op, input, disabled, send, picks }) {
  const [q, search] = useState(''),
    [price, filterPrice] = useState(''),
    [type, filterType] = useState(''),
    [bond, filterBond] = useState(''),
    [elite, upgrade] = useState(false);
  const chess = data.get('chess') || {},
    items = data.get('items') || {},
    bonds = data.get('bonds') || {},
    assets = data.get('assets');
  const backups = data.get('backups');
  const selections = useMemo(
    () => (op ? selectedDiyRecords(chess, backups, picks) : null),
    [op, chess, backups, picks]
  );
  const artChess = useMemo(() => (selections ? { ...chess, ...selections.elite } : chess), [chess, selections]);
  const records = useMemo(() => {
    if (!op) return Object.values(items).filter((r) => r.itemType === 'EQUIP');
    const listed = new Map(
      Object.values(chess)
        .filter((r) => !r.isGolden && !r.isHidden && r.visible !== false && (!r.isDiy || r.diyFor))
        .map((row) => [row.chessId, row])
    );
    for (const row of selections.normal) listed.set(row.chessId, row);
    return [...listed.values()];
  }, [op, chess, items, selections]);
  const bk = (r) => (op ? r.profession : r.category || 'EQUIP');
  const pk = (r) => (op ? r.price : r.tier);
  const filtered = useMemo(
    () =>
      records
        .filter(
          (r) =>
            hasName(r, q) &&
            (!price || String(pk(r)) === price) &&
            (!type || bk(r) === type) &&
            (!bond || r.bonds?.includes(bond))
        )
        .sort((a, b) => pk(a) - pk(b) || (a.shopSortId ?? 0) - (b.shopSortId ?? 0)),
    [records, q, price, type, bond]
  );
  return html`<div class="tsb-catalogue">
    <${Search} input=${input} value=${q} onChange=${search} label=${t(op ? N_('搜索干员') : N_('搜索装备'))} />
    <div class="tsb-filters">
      <${Select}
        label=${t(op ? N_('费用') : N_('品阶'))}
        value=${price}
        onChange=${filterPrice}
        options=${options(records.map(pk), (n) => String(n), byNum)}
      />
      <${Select}
        label=${t(op ? N_('职业') : N_('类型'))}
        value=${type}
        onChange=${filterType}
        options=${options(records.map(bk), (k) => t((op ? professions : kinds)[k] || N_('装备')))}
      />
      ${op &&
      html`<${Select}
        label=${t('盟约')}
        value=${bond}
        onChange=${filterBond}
        options=${options(
          records.flatMap((r) => r.bonds || []),
          (k) => name(bonds[k])
        )}
      />`}
    </div>
    ${op &&
    records.some((r) => r.upgradeNum > 1 && chess[r.upgradeChessId]) &&
    html`<div class="tsb-segment">
      <button aria-pressed=${!elite} onClick=${() => upgrade(false)}>${t('1 张')}</button>
      <button aria-pressed=${elite} onClick=${() => upgrade(true)}>${t('直接给精锐')}</button>
    </div>`}
    <${Grid}
      records=${filtered}
      filterKey=${[q, price, type, bond].join('|')}
      op=${op}
      chess=${artChess}
      assets=${assets}
      bonds=${bonds}
      elite=${elite}
      disabled=${disabled}
      send=${send}
    />
  </div>`;
}

export function Bonds({ mine, disabled, modern, edits, input }) {
  const [q, search] = useState('');
  const table = data.get('bonds') || {},
    assets = data.get('assets');
  const current = new Map((mine.bonds || []).map((b) => [b.bondId, b]));
  const priority = (b) => (b?.active ? 2 : b?.count > 0 ? 1 : 0);
  const records = Object.values(table)
    .filter((r) => hasName(r, q))
    .sort(
      (a, b) =>
        priority(current.get(b.bondId)) - priority(current.get(a.bondId)) || (a.bondOrder || 0) - (b.bondOrder || 0)
    );
  return html`<${Search} input=${input} value=${q} onChange=${search} label=${t('搜索盟约')} />
    <div class="tsb-scroll">
      ${records.map((r) => {
        const b = current.get(r.bondId) || {},
          value = mine.testPanel?.layers?.[r.bondId] ?? b.layers ?? 0;
        return html`<div class="tsb-bond" key=${r.bondId}>
          <${BondDisc}
            name=${name(r)}
            icon=${bondIconUrl(assets, r.bondId)}
            active=${!!b.active}
            tier=${b.tier || 0}
            maxTier=${Math.max(1, r.thresholds?.length || 1)}
            size="sm"
            showName=${false}
          />
          <span>${name(r)}</span
          ><${BondNumber}
            edits=${edits}
            id=${r.bondId}
            label=${name(r)}
            value=${value}
            min=${modern ? 0 : value}
            max=${999}
            disabled=${disabled || !!b.off}
          />
        </div>`;
      })}${!records.length && html`<p class="tsb-empty">${t('没有匹配结果')}</p>`}
    </div>`;
}
