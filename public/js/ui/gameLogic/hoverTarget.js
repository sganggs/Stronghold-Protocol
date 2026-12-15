// ui/gameLogic/hoverTarget.js — when a hovered operator hotkey (Q retreat / X sell) may use the last pointer pick.
//
// Q/X act on the selected operator first (GitHub #859); with nothing selected, `screens/game.js` resolves the pointer's
// last client coordinates again on keydown (pieces can have moved; test/ui/hover-hotkeys.e2e.test.js). That is right
// *only while the board is framed as it was when the pointer was tracked*. The shop-fold zoom (`foldCamera` in
// ui/gameLogic/camera.js, GitHub #5 / #602) flies the prep camera while the pointer stays still: the same client point
// then lands on the neighbouring tile, and X sold the neighbour (PR #1096, lilyco-42). The view reports its framing
// with `hoverCamera()` — the engine's `Camera.params()` (render/projection.js), the DOM fallback's board rect — and
// whether the camera is still flying.
//
// Pure so the rule can be pinned without a browser.

/** Stable string for a framing (the keys of projection.js Camera.params(); the fallback fills tx/ty/scale/dist). */
export function cameraKey(params) {
  if (!params || typeof params !== 'object') return '';
  return ['tx', 'ty', 'tz', 'tilt', 'dist', 'scale', 'cx', 'cy']
    .map((k) => (Number.isFinite(params[k]) ? params[k] : ''))
    .join('|');
}

/**
 * Whether a hover pick is still trustworthy. `pointerCam` is the framing recorded when the pointer was last tracked,
 * `nowCam` the framing at keydown, `flight` whether the camera is moving (`hoverCamera().flight`). A moving camera is
 * never safe: `pieceAtClientPoint` resolves against the current interpolated frame, and the next frame may already
 * name another tile. An unchanged framing is safe even after a flight that came back to it.
 */
export function hoverPickFresh(pointerCam, nowCam, flight = true) {
  if (flight) return false;
  if (!pointerCam || !nowCam) return false; // unknown provenance: no hover pick (never a guess)
  return cameraKey(pointerCam) === cameraKey(nowCam);
}
