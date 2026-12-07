import { commandSkill, paramsOf } from './bandCommands.js';

// Read-only strategy counters. The content handlers remain the sole owners of these values.
export function bandProgressView(ps) {
  const skill = ps.command ? commandSkill(ps) : null;
  const source = ps.command ? skill : ps.gd.band(ps.bandId);
  if (!source) return null;
  const params = key => {
    const b = source.buffs?.find(b => b.key === key);
    return b ? paramsOf(b) : null;
  };
  const count = key => Number.isFinite(ps.counters[key]) ? Math.max(0, Math.trunc(ps.counters[key])) : 0;
  // Match-side round counters reset lazily; a view must not perform that reset.
  const roundCount = key => ps.counters[`${key}:r`] === ps.m.round ? count(key) : 0;
  const positive = n => Number.isFinite(n) && Math.trunc(n) > 0 ? Math.trunc(n) : null;
  const progress = (current, total) => ({ current, total });
  const capped = (progressType, current, total) => ({ progressType, progress: progress(Math.min(current, total), total) });
  const commandRoundCount = key => ps.round[`command:${key}`] || 0;
  let p;
  if ((p = params('refresh_shop_count_gain_coin_bond_char_chess'))) {
    const total = positive(p.refresh_count), limit = positive(p.max_count);
    if (!total) return null;
    const awarded = roundCount('band:chiave');
    const regulation = ps.gd.raw.config?.version?.family === 'regulation';
    const refreshes = regulation ? ps.round.refreshes || 0 : count('band:chiave:refreshes');
    const current = regulation && limit && awarded >= limit ? total : refreshes % total;
    return { progress: progress(current, total), ...(limit ? { roundProgress: progress(awarded, limit) } : {}) };
  }
  if ((p = params('gain_bond_cnt_shop_up_discount'))) {
    const total = positive(p.count);
    if (!total || ps.shop.level >= ps.gd.maxShopLevel) return null;
    const doneLevel = count('command:discount:doneLevel');
    const current = doneLevel === ps.shop.level ? total
      : (doneLevel > 0 && doneLevel < ps.shop.level ? 0 : count('command:discount'));
    return capped('shop-discount', current, total);
  }
  if ((p = params('buy_bond_char_cnt_gain_equip'))) {
    const total = positive(p.count);
    return total ? { progressType: 'purchase', progress: progress(count(`command:buy:${source.effectId}`) % total, total) } : null;
  }
  if ((p = params('n_round_refresh_cnt_gain_coin'))) {
    const total = positive(p.refresh_count);
    return total && ps.m.round % p.round === 0 ? capped('refresh-income', ps.round.refreshes || 0, total) : null;
  }
  if ((p = params('promote_char_extra_award'))) {
    const total = positive(p.n);
    return total ? capped('promotion', commandRoundCount('promote'), total) : null;
  }
  if ((p = params('promote_equip_extra_award'))) {
    const total = positive(p.n);
    return total ? capped('equipment-merge', commandRoundCount('equip'), total) : null;
  }
  if (params('sell_char_swap_shop_char')) {
    return capped('exchange', commandRoundCount('swap'), 1);
  }
  if (skill?.next && skill.unlockType === 'band_skill_load_by_coin_cost') {
    const total = positive(Number(skill.unlockParam[0]));
    return total ? capped('spend', ps.stats.gold, total) : null;
  }
  if (!skill) return null;
  if ((p = params('buy_bond_char_gain_coin'))) {
    const total = positive(p.max_count);
    return total ? { progressType: 'income', progress: progress(roundCount('band:mlynar'), total) } : null;
  }
  if (params('round_buy_bond_char_price')) {
    return { progressType: 'discount', progress: progress(ps.counters['band:sciurus:r'] === ps.m.round ? 1 : 0, 1) };
  }
  if (params('shop_up_bond_refresh_once')) {
    return { progressType: 'special-refresh', remaining: count('band:pepe:special') };
  }
  return null;
}
