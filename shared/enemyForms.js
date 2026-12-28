// shared/enemyForms.js — the attack of an enemy in each of its model forms (render/units.js FORMS): the client gives a battle prefab one
// `_modes` entry per form, with attack abilities of its own.

const both = (warning, liberty) => Object.freeze({ warning: Object.freeze({ mode: 1, clip: warning }), liberty: Object.freeze({ mode: 2, clip: liberty }) });
const one = (form, mode, clip) => Object.freeze({ [form]: Object.freeze({ mode, clip }) });

/**
 * Spine id → { form: { mode, clip } }: the index of its mode in the prefab (the row of tools/assets/attack-timing.json) and the clip it
 * attacks with. tools/build-data.mjs writes those timed otherwise than the first form's to data/enemies.json `attackAnim.forms`.
 * @type {Readonly<Record<string, Readonly<Record<string, { mode: number, clip: string }>>>>}
 */
export const FORM_ATTACKS = Object.freeze({
  enemy_10044_wintun: one('poured', 1, 'B_Attack'),
  enemy_10081_mpplai: Object.freeze({ ...one('translator_fuchou', 1, 'B_Attack'), ...one('translator_shushi', 3, 'D_Attack') }),
  enemy_1116_liprr: both('Attack2', 'Attack'),
  enemy_1116_liprr_2: both('Attack2', 'Attack'),
  enemy_1118_lidbox_2: both('Attack_orange', 'Attack_red'),
  enemy_1119_vofsd: both('Attack2', 'Attack3'),
  enemy_1121_lifbos: both('Attack_orange', 'Attack_red'),
  enemy_1121_lifbos_2: both('Attack_orange', 'Attack_red'),
  enemy_1172_dugago: one('fly', 2, 'Attack_2'),
  enemy_1172_dugago_2: one('fly', 2, 'Attack_2'),
  enemy_1216_cansld: one('loaded', 1, 'Attack_B'),
  enemy_1219_mtrbty: one('loaded', 1, 'Attack_B'),
  enemy_1388_wingnt: one('thrown', 1, 'B_Attack'),
  enemy_1388_wingnt_2: one('thrown', 1, 'B_Attack'),
  enemy_1516_jakill: one('form2', 1, 'C2_Attack'),
  enemy_1525_blkswb: one('form2', 1, 'B_Attack'),
  enemy_1535_wlfmster: one('form2', 1, 'B_Attack'),
  enemy_2025_syufo: one('crawl', 1, 'Attack_02'),
  enemy_9008_acbunn: one('revealed', 1, 'Attack_B'),
  enemy_9011_acrefr: one('stopped', 1, 'B_Attack'),
});

/** Enemies drawn in this form whenever their 隐匿 is off, without an fx (the sim switches how they attack itself). */
export const STEALTH_FORMS = Object.freeze({ enemy_9008_acbunn: 'revealed' });
