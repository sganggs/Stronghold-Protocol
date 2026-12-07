import { useEffect, useRef, useState } from '../../../vendor/hooks.module.js';
import { html } from '../components.js';
import { t } from '../../../../shared/i18n.js';

function RollingValue({ value }) {
  const el = useRef(null),
    shown = useRef(Number(value));
  useEffect(() => {
    const node = el.current,
      from = shown.current,
      to = Number(value);
    if (!node || !Number.isFinite(to)) return;
    if (from === to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shown.current = to;
      node.textContent = String(to);
      return;
    }
    const start = performance.now();
    let frame;
    function paint(now) {
      const progress = Math.min(1, (now - start) / 160);
      shown.current = Math.round(from + (to - from) * (1 - (1 - progress) ** 2));
      node.textContent = String(shown.current);
      if (progress < 1) frame = requestAnimationFrame(paint);
    }
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return html`<output aria-hidden="true" ref=${el}>${shown.current}</output>`;
}

export function NumberBox({ label, value, max, onSave, disabled = false, large = false, min = 0 }) {
  const [draft, setDraft] = useState(String(value));
  const dirty = useRef(false);
  const pending = useRef(Promise.resolve());
  const revision = useRef(0);
  const input = useRef(null);
  useEffect(() => {
    if (!dirty.current) setDraft(String(value));
  }, [value]);
  const submit = (raw) => {
    if (disabled) return;
    const n = Number(raw);
    if (raw === '' || !Number.isInteger(n) || n < min || n > max) {
      dirty.current = false;
      setDraft(String(value));
      return;
    }
    if (!dirty.current && n === value) return;
    const seq = ++revision.current;
    dirty.current = true;
    setDraft(String(n));
    pending.current = pending.current.then(async () => {
      if (seq !== revision.current) return;
      const ok = await onSave(n);
      if (seq === revision.current) {
        dirty.current = false;
        if (!ok) setDraft(String(value));
      }
    });
  };
  const step = (n) => submit(String(Math.max(min, Math.min(max, (Number(draft) || 0) + n))));
  const btn = (n) =>
    html`<button
      type="button"
      aria-label=${label + ' ' + (n > 0 ? '+' : '') + n}
      disabled=${disabled || (n < 0 ? Number(draft) <= min : Number(draft) >= max)}
      onClick=${() => step(n)}
    >
      ${n > 0 ? '+' + n : '−' + Math.abs(n)}
    </button>`;
  const field = html`<span class="tsb-field"
    ><input
      ref=${input}
      aria-label=${label}
      class="tsb-number"
      type="number"
      min=${min}
      max=${max}
      value=${draft}
      disabled=${disabled}
      onInput=${(e) => {
        dirty.current = true;
        setDraft(e.target.value);
      }}
      onBlur=${(e) => {
        if (dirty.current) submit(e.target.value);
      }}
      onKeyDown=${(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }} /><${RollingValue} value=${draft}
  /></span>`;
  if (!large) return html`<div class="tsb-step">${btn(-1)}${field}${btn(1)}</div>`;
  return html`<section class="tsb-life">
    <h3>${label}</h3>
    <div class="tsb-amount">${field}<small>/ ${max.toLocaleString()}</small></div>
    <input
      aria-label=${label}
      type="range"
      min=${min}
      max=${max}
      disabled=${disabled}
      value=${draft}
      onInput=${(e) => {
        dirty.current = true;
        setDraft(e.target.value);
      }}
      onChange=${(e) => submit(e.target.value)}
    />
    <div class="tsb-life-steps">${[-10, -1, 1, 10].map(btn)}</div>
  </section>`;
}

export function Switch({ label, checked, onChange, disabled = false }) {
  return html`<button
    class="tsb-switch"
    role="switch"
    aria-checked=${!!checked}
    disabled=${disabled}
    onClick=${() => onChange(!checked)}
  >
    ${label}<span class="tsb-track"><i /></span>
  </button>`;
}

export function Select({ label, value, onChange, options }) {
  return html`<select aria-label=${label} value=${value} onChange=${(e) => onChange(e.target.value)}>
    <option value="">${label}</option>
    ${options.map(([k, v]) => html`<option key=${k} value=${k}>${v}</option>`)}
  </select>`;
}

export function Search({ input, value, onChange, label }) {
  return html`<label class="tsb-search"
    ><span aria-hidden="true">⌕</span
    ><input
      ref=${input}
      type="search"
      value=${value}
      placeholder=${label}
      aria-label=${label}
      onInput=${(e) => onChange(e.target.value)}
    /><kbd>/</kbd></label
  >`;
}

export function UpgradeNote() {
  return html`<small class="tsb-hint">${t('需服务器更新')}</small>`;
}
