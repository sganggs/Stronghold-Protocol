import { html } from './components.js';
import { progressLabel } from '../itemProgress.js';
import { t, N_ } from '../../../shared/i18n.js';

const LABELS = {
  refresh: N_('主动刷新'), spend: N_('累计消费'),
  income: N_('下回合追加资金'), exchange: N_('本回合交换'), discount: N_('本回合优惠'),
  'shop-discount': N_('当前等级获得的干员'), purchase: N_('购买干员'), 'refresh-income': N_('本回合主动刷新'),
  promotion: N_('本回合晋升精锐'), 'equipment-merge': N_('本回合装备合并'),
};
const CONSUMED = new Set(['exchange', 'discount', 'refresh-income', 'promotion', 'equipment-merge']);

/** One presentation for the sidebar, tooltip and strategy details; all values belong to the shown player. */
export function strategyProgressModel(effect) {
  if (!effect) return null;
  const type = effect.progressType || 'refresh';
  if (type === 'special-refresh') {
    if (!Number.isInteger(effect.remaining) || effect.remaining < 0) return null;
    return { badge: t('剩余 {count} 次', { count: effect.remaining }), lines: [[t('待用特殊刷新'), String(effect.remaining)]] };
  }
  const progress = progressLabel(effect.progress);
  if (!progress || !LABELS[type]) return null;
  const full = effect.progress.current >= effect.progress.total;
  let badge = progress;
  const lines = [[t(LABELS[type]), progress]];
  if (CONSUMED.has(type) && full) badge = t('本回合已用尽');
  else if (type === 'income' && full) badge = t('本回合已满');
  else if (type === 'shop-discount' && full) badge = t('本级已生效');
  const rewards = progressLabel(effect.roundProgress);
  if (rewards) {
    lines.push([t('本回合获得'), rewards]);
    if (effect.roundProgress.current >= effect.roundProgress.total) badge = t('本回合已满');
  }
  return { badge, lines };
}

export function StrategyProgress({ effect }) {
  const model = strategyProgressModel(effect);
  return model ? html`<div class="strategy-progress">${model.lines.map(([label, value]) =>
    html`<p key=${label}>${label} <strong class="num">${value}</strong></p>`)}</div>` : null;
}
