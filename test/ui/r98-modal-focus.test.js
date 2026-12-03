// §37.441: a dialog never hands the focus to a text field by itself (the owner, 2026-12-03: on a phone 设置 opened the
// on-screen keyboard over the settings — its search box was the dialog's first control). useModalFocus focuses the first
// control unless it takes typed text, else the dialog box; `data-autofocus` (TextField `modalFocus`) still marks a field
// that should take it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { textEntry } = await import('../../public/js/ui/components.js');

/** @param {string} tagName @param {Record<string, string>} [attrs] @param {boolean} [editable] */
const el = (tagName, attrs = {}, editable = false) => ({ tagName, isContentEditable: editable, getAttribute: (k) => attrs[k] ?? null });

test('textEntry: the controls that take typed text (an on-screen keyboard on a touch screen)', () => {
  for (const type of [undefined, 'text', 'search', 'SEARCH', 'number', 'email', 'url', 'tel', 'password']) {
    assert.equal(textEntry(el('INPUT', type ? { type } : {})), true, `input ${type ?? '(no type)'}`);
  }
  assert.equal(textEntry(el('TEXTAREA')), true);
  assert.equal(textEntry(el('DIV', {}, true)), true, 'a contenteditable');
  assert.equal(textEntry({ ...el('TEXTAREA'), readOnly: true }), false, 'a read-only text (an export) opens no keyboard');
  for (const type of ['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image', 'hidden']) {
    assert.equal(textEntry(el('INPUT', { type })), false, `input ${type}`);
  }
  for (const tag of ['BUTTON', 'SELECT', 'A', 'SUMMARY', 'DIV']) assert.equal(textEntry(el(tag)), false, tag);
  assert.equal(textEntry(null), false);
});

test('useModalFocus: the implicit first focus skips a text field (the dialog takes it); data-autofocus still wins', () => {
  const src = readFileSync(new URL('../../public/js/ui/components.js', import.meta.url), 'utf8');
  assert.match(src, /const focusFirst = \(\) => \{\n\s+const el = tabbable\(\)\[0\];\n\s+\(el && !textEntry\(el\) \? el : box\)\.focus\(\);\n\s+\};/);
  assert.match(src, /if \(autofocus && available\(autofocus\)\) autofocus\.focus\(\);\n\s+else focusFirst\(\);/);
  // the settings dialog's search box carries no autofocus of its own
  const settings = readFileSync(new URL('../../public/js/ui/settingsBrowser.js', import.meta.url), 'utf8');
  assert.doesNotMatch(settings, /data-autofocus|autoFocus/);
});
