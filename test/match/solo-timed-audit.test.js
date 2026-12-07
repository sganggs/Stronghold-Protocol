// A first-season solo on its clocks (config.version.rules.soloTimed, docs/design/match.md): every 机变 turn is 150 s
// (server/match/match/spDraft.js), and the match audit (server/match/audit.js) expects the same. The r103 sweep —
// tools/matchrun.mjs --version act1autochess --mode solo --check — found the audit still asking for the co-op 30 s
// (DESIGN §37.477); a 第二期 solo stays untimed and a co-op turn keeps the official spFirst.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { attachAudit } from '../../server/match/audit.js';
import { makeMatch } from './harness.js';

const quiet = { log: { warn() {}, error() {}, info() {} } };

for (const version of ['act1autochess', 'act1autochess@V1_1']) {
  test(`${version} solo: the 机变 turn is 150 s and the audit expects 150 s`, () => {
    const data = getVersionData(version, quiet);
    assert.equal(data.config.version?.rules?.soloTimed, true, 'a first-season version');
    const h = makeMatch({ mode: 'solo', data, captureFrames: false }).autoHumans(); // 托管 keeps the seat alive to 机变
    const audit = attachAudit(h.m, { invariants: true });
    h.start();
    const m = h.m;
    // ready: false — the 托管 plays and readies the seat itself (the harness would ready an empty board at once)
    assert.ok(h.drive(() => m.phase === 'SP_DRAFT' && m.sp && m.spTurn() === 'p_0', { ready: false }), `no 机变 turn (phase ${m.phase} R${m.round})`);
    assert.equal(m.soloUntimed, false);
    assert.equal(m.deadline - m.sched.now(), 150_000);
    assert.deepEqual(audit.violations, []);
  });
}

test('act2autochess@V2_1 co-op: the first 机变 turn keeps the official spFirst and the audit agrees', () => {
  const data = getVersionData('act2autochess@V2_1', quiet);
  // two humans: a co-op match with one human stays untimed (Match.soloUntimed → loneHuman)
  const h = makeMatch({ mode: 'coop', data, humans: 2, captureFrames: false }).autoHumans();
  const audit = attachAudit(h.m, { invariants: true });
  h.start();
  const m = h.m;
  assert.ok(h.drive(() => m.phase === 'SP_DRAFT' && m.sp && m.sp.idx === 0 && m.deadline > 0), `no 机变 (phase ${m.phase} R${m.round})`);
  assert.equal(m.deadline - m.sched.now(), Math.round(m.gd.timer('spFirst') * 1000 * m.timerScale));
  assert.deepEqual(audit.violations, []);
});
