// DESIGN §37.543 with the real Spine models (pixi-spine advances the clips; the headless test's fake does not): a cast
// plays its clip, the attacks after it are ordinary ones. Installed art is read at run time, never copied into fixtures.
// SP_E2E=1 CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node --test test/render/skill-attack-mode.browser.test.js
// RENDER_E2E=1 is an equivalent gate. SP_CLIP_SHOTS=<dir> additionally saves one PNG per case there.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gpuArgs } from '../../tools/perfbench.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = process.env.SP_CLIP_SHOTS ? path.resolve(process.env.SP_CLIP_SHOTS) : null;
const CHROME = process.env.CHROME_PATH || {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome', win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
}[process.platform];
const enabled = process.env.SP_E2E === '1' || process.env.RENDER_E2E === '1';
/** operator, skill slot, the clip of its cast (null: none), its attack clip, its pose between two attacks */
const cases = [
  ['char_102_texas', 0, null, 'Attack_Loop', 'Idle'], ['char_102_texas', 1, 'Skill', 'Attack_Loop', 'Idle'],
  ['char_427_vigil', 0, 'Skill1', 'Attack', 'Idle'], ['char_427_vigil', 1, 'Skill2', 'Attack', 'Idle'],
  ['char_1023_ghost2', 0, 'Skill_1', 'Attack', 'Idle'], ['char_1020_reed2', 1, 'Skill_2', 'Attack', 'Idle'],
  ['char_1014_nearl2', 1, null, 'Attack_Loop', 'Idle'], ['char_2014_nian', 2, null, 'Skill_2_Loop', 'Skill_2_Idle'],
  ['char_126_shotst', 1, 'Attack', 'Attack', 'Idle'], ['char_2024_chyue', 2, 'Skill_3', 'Attack_A', 'Idle'],
  ['char_1039_thorn2', 2, 'Skill_3_Loop', 'Skill_3_Loop', 'Skill_3_Idle'], ['char_250_phatom', 1, null, 'Attack_2', 'Idle'],
];

describe('skill clips with real Spine models', { skip: !enabled && 'set SP_E2E=1 or RENDER_E2E=1; needs Chrome and the art' }, () => {
  let srv, browser, page;
  const errors = [];
  before(async () => {
    assert.ok(CHROME && existsSync(CHROME), 'CHROME_PATH must name an installed Chrome');
    const { startServer } = await import('../../server/index.js');
    const puppeteer = (await import('puppeteer-core')).default;
    srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true });
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: gpuArgs() });
    page = await browser.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${srv.port}/dev/render-demo.html?scene=prep&panel=0&paused=1`);
    await page.waitForFunction(() => window.__demo?.ready, { timeout: 60000 });
    await page.evaluate(async () => {
      window.__demo.view.debug.app.stop();
      const r = await fetch('/data/assets.json');
      if (!r.ok) throw new Error('missing installed manifest');
      window.__clipCheck = await r.json();
    });
    if (OUT) mkdirSync(OUT, { recursive: true });
  });
  after(async () => { await browser?.close(); await srv?.close(); });

  for (const [id, slot, cast, strike, rest] of cases) {
    test(`${id} S${slot + 1}, both models`, { timeout: 60000 }, async () => {
      for (const face of ['front', 'back']) {
        const r = await page.evaluate(async ({ id, slot, face }) => {
          const { SpineActor } = await import('/js/render/spine.js');
          const { loadSpineData } = await import('/js/assets.js');
          const entry = window.__clipCheck.chars[id].spine[face];
          const data = await loadSpineData(entry);
          if (!data) throw new Error(`model did not load: ${id}/${face}`);
          const a = new SpineActor(data, entry);
          const playing = () => a.spine.state.tracks[0].animation.name;
          const run = (s) => { for (let t = 0; t < s; t += 1 / 30) a.update(1 / 30); };
          a.setSkillIndex(slot);
          a.setSkill(true);
          run(0.1);
          const first = playing();
          run(4);   // the cast, or the skill's opening clip, plays out
          a.windUp(1.2, 0.1);
          run(0.1);
          a.attack(1.2);
          a.update(0.08);   // settle mixing, retaining the attack's strike pose
          const current = playing();
          const pose = a.strikePose()?.anim.name;
          const W = 512, H = 512;
          const stage = new PIXI.Container();
          const holder = new PIXI.Container();
          holder.addChild(a.spine);
          stage.addChild(holder);
          const bounds = a.spine.getLocalBounds();
          const scale = Math.min(440 / Math.max(1, bounds.width), 440 / Math.max(1, bounds.height));
          holder.scale.set(scale);
          holder.position.set(W / 2 - (bounds.x + bounds.width / 2) * scale, H / 2 - (bounds.y + bounds.height / 2) * scale);
          const rt = PIXI.RenderTexture.create({ width: W, height: H });
          const renderer = window.__demo.view.debug.app.renderer;
          renderer.render(stage, { renderTexture: rt, clear: true });
          const pixels = renderer.extract.pixels(rt);
          let ink = 0;
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) ink++;
          const png = await renderer.extract.base64(rt);
          rt.destroy(true);
          run(4);
          const between = playing();
          a.attack(1.2);
          const next = playing();
          a.setSkill(false);
          const normal = a._attackClip()?.loop;
          holder.removeChild(a.spine);
          a.destroy();
          stage.destroy({ children: true });
          return { first, current, pose, between, next, normal, ink, png, clips: Object.keys(entry.animations), plain: entry.anims.attack.loop, carried: entry.anims.skills[slot]?.carried?.attack };
        }, { id, slot, face });
        const has = (c) => r.clips.includes(c);
        const hit = has(strike) ? strike : r.plain;   // a model without the skill's clip attacks with its ordinary one
        if (cast && has(cast)) assert.equal(r.first, cast, `${face}: the cast's own clip`);
        assert.equal(r.current, hit, face);
        assert.equal(r.pose, hit, face);
        assert.equal(r.next, hit, `${face}: the next attack too`);
        assert.equal(r.normal, r.carried ?? r.plain, 'skill off: the ordinary attack (a carried stance keeps its own)');
        assert.equal(r.between, has(strike) ? rest : 'Idle', `${face}: at rest between two attacks`);
        assert.ok(r.ink > 500, `visible rendered model: ${r.ink} opaque pixels`);
        if (OUT) writeFileSync(path.join(OUT, `${id}-s${slot + 1}-${face}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
      }
      assert.deepEqual(errors, []);
    });
  }

  // a pose of its own first, a closing clip: what plays at the given seconds after the skill turns on / off
  for (const [id, slot, on, off, down = false] of [
    ['char_311_mudrok', 2, [[0.5, 'Skill_2_Begin'], [5, 'Skill_2_Sleep'], [9.9, 'Skill_2_Sleep'], [10.5, 'Skill_2_Awake'], [12, 'Skill_2_Idle']], [[0.1, 'Skill_2_End'], [1, 'Idle']]],
    ['char_4229_aphris', 2, [[0.05, 'Skill_3_Charge_Begin'], [2.9, 'Skill_3_Charge_Loop'], [3.1, 'Skill_3_Charge_End'], [4, 'Skill_3_Idle']], [[0.1, 'Skill_3_End'], [1, 'Idle']]],
    ['char_474_glady', 2, [[0.2, 'Skill_3_Startup'], [4, 'Skill_3_Chant']], [[0.3, 'Skill_3_Begin'], [1.2, 'Skill_3_End'], [3, 'Idle']]],
    ['char_010_chen', 0, [[0.1, 'Skill'], [0.9, 'Skill_End'], [3, 'Idle']], [[0.1, 'Idle']]],
    ['char_4117_ray', 1, [[0.05, 'Skill_Down_2_Begin'], [2, 'Skill_Down_2_Idle']], [[0.1, 'Idle']], true],
    ['char_017_huang', 2, [[0.1, 'Skill_2_Down_Begin'], [3, 'Skill_2_Loop_Down']], [[0.1, 'Skill_2_Loop_Down_End'], [6, 'Idle']], true],
  ]) {
    test(`${id} S${slot + 1}: its poses in order${down ? ', deployed facing down' : ''}`, { timeout: 60000 }, async () => {
      const seen = await page.evaluate(async ({ id, slot, on, off, down }) => {
        const { SpineActor } = await import('/js/render/spine.js');
        const { loadSpineData } = await import('/js/assets.js');
        const entry = window.__clipCheck.chars[id].spine.front;
        const a = new SpineActor(await loadSpineData(entry), entry);
        a.setSkillIndex(slot);
        a.setDeployedDown(down);
        const at = (times) => { let t = 0; return times.map((s) => { for (; t < s - 1e-9; t += 1 / 60) a.update(1 / 60); return a.spine.state.tracks[0].animation.name; }); };
        a.setSkill(true);
        const first = at(on.map(([s]) => s));
        a.setSkill(false);
        const last = at(off.map(([s]) => s));
        a.destroy();
        return { first, last };
      }, { id, slot, on, off, down });
      assert.deepEqual(seen, { first: on.map(([, c]) => c), last: off.map(([, c]) => c) });
      assert.deepEqual(errors, []);
    });
  }
});
