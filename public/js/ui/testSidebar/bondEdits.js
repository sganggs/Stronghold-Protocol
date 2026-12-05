import { useLayoutEffect, useMemo, useRef, useState } from '../../../vendor/hooks.module.js';
import { html } from '../components.js';
import { net } from '../../net.js';
import { toast } from '../toasts.js';
import { t, N_ } from '../../../../shared/i18n.js';

// All bonds share the match's g.test/bond budget (8 writes per 10 seconds).
// Keep the latest absolute target per bond across filtering and sidebar changes.
function editor(redraw) {
  const pending = new Map();
  let actual = new Map(),
    sent = [],
    timer,
    busy = false,
    closed = false,
    retryAt = 0,
    failures = 0;
  function schedule() {
    clearTimeout(timer);
    if (closed || busy) return;
    const now = Date.now();
    sent = sent.filter((at) => now - at < 10100);
    let due = Infinity;
    for (const row of pending.values()) {
      const next = row.waitUntil ?? Math.max(row.due, retryAt, sent.length >= 8 ? sent[0] + 10100 : 0);
      due = Math.min(due, next);
    }
    if (Number.isFinite(due)) timer = setTimeout(flush, Math.max(0, due - now));
  }
  function reconcile() {
    let changed = false;
    for (const [id, row] of pending) {
      if (!row.waitUntil) continue;
      if ((actual.get(id) ?? 0) === row.value) {
        pending.delete(id);
        changed = true;
      } else if (Date.now() >= row.waitUntil) {
        pending.delete(id);
        changed = true;
        toast(t('盟约层数未同步，已显示服务器数值'), 'warn');
      }
    }
    if (changed) redraw();
    schedule();
  }
  async function flush() {
    if (closed || busy) return;
    const now = Date.now();
    sent = sent.filter((at) => now - at < 10100);
    const job = [...pending].find(([, r]) => !r.waitUntil && r.due <= now);
    if (!job || sent.length >= 8 || now < retryAt) {
      reconcile();
      return;
    }
    const [id, row] = job;
    busy = true;
    row.first = null;
    sent.push(now);
    try {
      await net.request('g.test', { cmd: 'bond', args: { id, layers: row.value } });
      failures = 0;
      // m.private can arrive before or after the request acknowledgement.
      // Only the exact edit that was sent can be acknowledged here.
      if (pending.get(id) === row) row.waitUntil = Date.now() + 5000;
    } catch (e) {
      if (closed) return;
      const code = String(e?.code || e?.error || '').toUpperCase();
      if (code === 'RATE' && failures < 3) {
        retryAt = Date.now() + [1200, 3100, 6500][failures++];
      } else if (pending.get(id) === row) {
        failures = 0;
        pending.delete(id);
        redraw();
        toast(
          t(
            code === 'WRONG_PHASE'
              ? N_('当前阶段无法调整盟约')
              : code === 'BAD_TARGET'
                ? N_('此盟约或层数在当前模式下不可用')
                : code === 'RATE'
                  ? N_('盟约调整仍受限，请稍后重试')
                  : N_('盟约层数保存失败，请检查连接或操作权限')
          ),
          'error'
        );
      }
    } finally {
      busy = false;
      if (!closed) reconcile();
    }
  }
  return {
    pending,
    change(id, value) {
      if (closed) return;
      const prev = pending.get(id);
      if (prev?.value === value) return;
      const now = Date.now(),
        first = prev?.first ?? now;
      pending.set(id, { value, first, due: Math.min(first + 1000, now + 250) });
      if (!busy) schedule();
      redraw();
    },
    update(mine) {
      actual = new Map((mine?.bonds || []).map((b) => [b.bondId, b.layers]));
      for (const [k, v] of Object.entries(mine?.testPanel?.layers || {})) actual.set(k, v);
      reconcile();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      pending.clear();
    },
  };
}

export function useBondEdits(room, mine) {
  const [, set] = useState(0);
  const edits = useMemo(() => editor(() => set((n) => n + 1)), [room, mine?.playerId]);
  useLayoutEffect(() => () => edits.close(), [edits]);
  useLayoutEffect(() => edits.update(mine), [edits, mine]);
  return edits;
}

export function BondNumber({ edits, id, label, value, min, max, disabled }) {
  const [draft, setDraft] = useState(null);
  const delay = useRef(null),
    raw = useRef(null);
  const target = () => edits.pending.get(id)?.value ?? value;
  const shown = draft ?? String(target()),
    waiting = edits.pending.has(id) || draft !== null;
  const valid = (s) => s !== null && s !== '' && Number.isInteger(Number(s)) && Number(s) >= min && Number(s) <= max;
  const reset = () => {
    clearTimeout(delay.current);
    raw.current = null;
    setDraft(null);
  };
  const commit = () => {
    const s = raw.current;
    if (s === null) return;
    if (valid(s)) edits.change(id, Number(s));
    else if (s !== '') toast(t('请输入 {min} 到 {max} 之间的整数', { min, max }), 'warn');
    reset();
  };
  // Some phone keyboards hide without blurring. Also commit after typing stops.
  const input = (s) => {
    clearTimeout(delay.current);
    raw.current = s;
    setDraft(s);
    if (valid(s)) delay.current = setTimeout(commit, 550);
  };
  useLayoutEffect(() => () => clearTimeout(delay.current), []);
  const step = (n) => {
    const from = valid(raw.current) ? Number(raw.current) : target();
    reset();
    edits.change(id, Math.max(min, Math.min(max, from + n)));
  };
  const button = (n) =>
    html`<button
      type="button"
      aria-label=${label + (n > 0 ? ' +1' : ' -1')}
      disabled=${disabled || (n < 0 ? Number(shown) <= min : Number(shown) >= max)}
      onClick=${() => step(n)}
    >
      ${n > 0 ? '+1' : '−1'}
    </button>`;
  return html`<div class="tsb-step">
    ${button(-1)}
    <span class="tsb-field" aria-busy=${waiting ? 'true' : 'false'} title=${waiting ? t('正在同步盟约层数') : label}>
      <input
        aria-label=${label}
        class="tsb-number"
        type="number"
        inputmode="numeric"
        min=${min}
        max=${max}
        value=${shown}
        disabled=${disabled}
        onInput=${(e) => input(e.currentTarget.value)}
        onBlur=${commit}
        onKeyDown=${(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      <output aria-hidden="true" style=${waiting ? 'color:var(--ta)' : null}>${shown}</output> </span
    >${button(1)}
  </div>`;
}
