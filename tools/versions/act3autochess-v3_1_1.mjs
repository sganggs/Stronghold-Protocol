// CN 2.8.01, December 2 adjustment. The pinned activity_table contains both V3_1 and V3_1_1.
// [ASSUMED] The build reuses the November profile's measured settings until there are post-adjustment measurements.
import regulation from './act3autochess-v3_1.mjs';

export default Object.freeze({
  ...regulation,
  id: 'act3autochess@V3_1_1',
  section: Object.freeze(['AUTOCHESS', 'act3autochess', 'V3_1_1']),
  pins: Object.freeze({ default: '9a71210244df6a1db918b9637a43418c4727a5fd' }),
  research: 'docs/research/versions/act3autochess-v3_1_1/',
  equipmentPools: Object.freeze({
    ...regulation.equipmentPools,
    // garrison_119_a/b name the glove, scope and ID badge and give the draw count. [ASSUMED] Equal item weights.
    pool_equip_greyy: { items: ['eff_acarm132', 'eff_acarm063', 'eff_acarm124'], assumed: true },
  }),
  expect: Object.freeze({ ...regulation.expect, visibleNonDiy: 142 }),
});
