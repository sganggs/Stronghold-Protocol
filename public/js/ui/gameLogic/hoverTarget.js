// ui/gameLogic/hoverTarget.js — when a hovered operator hotkey (Q retreat / X sell) may use the last pointer pick.
//
// `screens/game.js` only remembers the pointer's client coordinates and resolves them again on keydown: pieces can
// have moved, and a click selection must not redirect a destructive action (test/ui/hover-hotkeys.e2e.test.js).
// Hit-testing again is right *only while the camera is the one the pointer was tracked on*. The shop-fold zoom
// (`ui/gameLogic/foldCamera.js`, public issue #5) flies the prep camera from the shop framing to the shop-collapsed
// framing: the same client point then projects onto the neighbouring tile. Pressing X in that window sold the
// neighbour (client issue #20). The camera is identified by its framing parameters — `Camera.params()` is the
// serialised state used by `presetCamera` / `lerpCamera` / debug stats.
//
// Pure so the rule can be pinned without a browser; the view passes `cam.params()` at pointer time and keydown time.

/** Stable string for a camera's framing (parameter order is fixed by projection.js Camera.params()). */
export function cameraKey(params) {
  if (!params || typeof params !== 'object') return '';
  return ['tx', 'ty', 'tz', 'tilt', 'dist', 'scale', 'cx', 'cy']
    .map((k) => (Number.isFinite(params[k]) ? params[k] : ''))
    .join('|');
}

/**
 * Whether a hover pick is still trustworthy. `pointerCam` is the camera key recorded when the pointer was last
 * tracked; `nowCam` the key at keydown; `flight` is `view.stats()?.cameraFlight` (true while the camera is moving).
 * A moving camera is never safe: `pieceAtClientPoint` resolves against the current interpolated frame, which can be
 * between two tilts/centres, and the next frame may already name another tile. An unchanged framing is safe even after
 * the flight ends — the rendered board is back on the same projection.
 */
export function hoverPickFresh(pointerCam, nowCam, flight = true) {
  if (flight) return false;
  if (!pointerCam || !nowCam) return false; // unknown provenance: callers fall back to no hover (never a guess)
  return cameraKey(pointerCam) === cameraKey(nowCam);
}
