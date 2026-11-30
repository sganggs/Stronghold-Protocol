/**
 * The 干员调配 view a page's overlay opens in (`sp.pref.loadout.view`, written before the first load while the browser
 * has none, so a view picked in the page survives its reloads). The suites written on the list view (its tabs, rows
 * and search) pin 'list'; since 2026-11-30 a fresh browser opens the card view (the official 物资调配处), which
 * test/ui/loadout-cards.e2e.test.js covers.
 * @param {any} page
 * @param {'list'|'deck'} [view]
 */
export function seedLoadoutView(page, view = 'list') {
  return page.evaluateOnNewDocument((v) => {
    if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
    if (localStorage.getItem('sp.pref.loadout.view') == null) localStorage.setItem('sp.pref.loadout.view', JSON.stringify(v));
  }, view);
}
