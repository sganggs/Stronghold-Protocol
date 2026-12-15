// Count Unicode code points, not UTF-16 units: a Chinese character or a simple emoji counts as one.
export const CHAT_MAX_LENGTH = 20;
export const CHAT_HISTORY_LIMIT = 100;
export const chatLength = (text) => Array.from(text).length;
export const truncateChat = (text) => Array.from(text).slice(0, CHAT_MAX_LENGTH).join('');

/**
 * Characters a reader cannot see or that reorder the text around them: controls, line / paragraph separators, the
 * soft hyphen, zero-width space and non-joiner, LRM / RLM, bidi embeddings and overrides, the U+2060–U+206F format
 * block (isolates included), the BOM, and malformed Unicode. Nicknames strip the same set (server/net.js STRIP_RANGES)
 * but ZWJ (U+200D), which emoji sequences need, stays legal here (DESIGN §37.518).
 */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]|\p{Cs}/u;
/** At least one character a reader sees: not only spaces, joiners, combining marks or emoji tag characters. */
const VISIBLE = /[^\s\u200d\p{M}\u{e0000}-\u{e007f}]/u;

/** Single-line text a teammate can read; checked at both trust boundaries (client and lobby). */
export function validChatText(text) {
  return typeof text === 'string' && text.length <= CHAT_MAX_LENGTH * 2
    && chatLength(text) <= CHAT_MAX_LENGTH && !HIDDEN.test(text) && VISIBLE.test(text);
}

/** Bounded page-local history. Never mutate an earlier store snapshot. */
export function appendChat(history, entry) {
  return [...history.slice(-(CHAT_HISTORY_LIMIT - 1)), entry];
}
