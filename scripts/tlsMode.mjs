// scripts/tlsMode.mjs — the startup encryption choice of the launch scripts (scripts/launch.mjs).
//
// The launcher asks once per start which of three modes to use:
//
//   off   TLS off          plain HTTP/WS; for a reverse proxy / tunnel that terminates TLS, or a closed LAN test
//   on    TLS on           native HTTPS/WSS (the local CA is minted on first use) plus SP-Seal
//   wfp   only WFP+SPC     no TLS on the game port: bind loopback, keep SP-Seal, and expose the game through the WFP
//                          automatic HTTPS/WSS gateway — the browser-facing HTTPS belongs to that edge
//
// This module is pure (no prompts, no I/O) so the mapping can be unit-tested and reused by the server wrapper.

/** The three choices, in prompt order. */
export const TLS_CHOICES = Object.freeze(['off', 'on', 'wfp']);

/** Human labels used by the prompt and the start summary. */
export const TLS_CHOICE_LABELS = Object.freeze({
  off: 'TLS off — 明文 HTTP/WS（反向代理或隧道已终止 TLS 时选它）',
  on: 'TLS on — 原生 HTTPS/WSS（本地 CA，首次需信任；同时保留 SP-Seal）',
  wfp: 'only WFP+SPC — 自动启动 HTTPS/WSS 网关、WFP 隧道和 SP-Seal，游戏源站仅监听本机',
});

/** One-line summary for the boot/share block. */
export function describeTlsChoice(choice) {
  if (choice === 'off') return 'TLS off（明文；SP-Seal 仅在 https / localhost 下生效）';
  if (choice === 'wfp') return 'only WFP+SPC（自动 HTTPS/WSS 网关 → 本机 WFP 隧道 → 游戏源站，SP-Seal 开启）';
  if (choice === 'auto') return 'TLS auto（有证书才启用）';
  return 'TLS on（HTTPS/WSS + SP-Seal）';
}

/** Is `value` one of the three prompt choices? */
export function isTlsChoice(value) {
  return TLS_CHOICES.includes(String(value ?? '').trim().toLowerCase());
}

/**
 * Map a choice to the child environment.
 *
 * `wfp` always binds the origin to loopback. An explicit host belongs to the HTTPS gateway only.
 *
 * @param {Record<string, string | undefined>} env the environment built by launch.mjs (already has PORT / HOST)
 * @param {'off' | 'on' | 'wfp'} choice
 * @returns {Record<string, string | undefined>} the same object, mutated for convenience
 */
export function applyTlsChoice(env, choice) {
  const mode = String(choice ?? '').trim().toLowerCase();
  if (!TLS_CHOICES.includes(mode)) throw new RangeError(`unknown TLS choice ${choice} (expected ${TLS_CHOICES.join(' / ')})`);
  if (mode === 'wfp') {
    env.SP_TLS = 'off';
    env.SP_SEAL = '1';
    env.HOST = '127.0.0.1';
  } else {
    env.SP_TLS = mode;
  }
  return env;
}
