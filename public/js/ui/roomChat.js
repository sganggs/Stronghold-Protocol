// A room owns the messages. Only the floating window's position is a device preference.
import { useLayoutEffect, useEffect, useRef, useState } from '../../vendor/hooks.module.js';
import { t } from '../../../shared/i18n.js';
import { CHAT_MAX_LENGTH, chatLength, truncateChat, validChatText } from '../../../shared/chat.js';
import { html, Icon } from './components.js';
import { GIcon } from './gameComponents.js';
import { ChatWindow } from './chatWindow.js';
import { EmoteWheel, ensureEmoteCss } from './emotes.js';
import { act, actions } from './gameActions.js';
import { isSpectating, store, useStore } from '../store.js';

const cx = (...parts) => parts.filter(Boolean).join(' ');
export const chatRoomCode = s => s.roomChat && s.room?.mode === 'coop' ? s.room.code : null;

export function ChatButton() {
  const code = useStore(chatRoomCode);
  const [open, setOpen] = useState(false);
  return code ? html`<${RoomChat} key=${code} open=${open} onToggle=${setOpen} />` : null;
}

export function RoomChat({ open, onToggle, battle = false }) {
  const myId = useStore(s => s.me.playerId);
  const history = useStore(s => s.chatHistory);
  const unread = useStore(s => s.chatUnread);
  const spectator = useStore(s => isSpectating(s.room, s.me.playerId));
  const offline = useStore(s => s.connection.status !== 'online');
  const canEmote = battle && !spectator;
  const [pinned, setPinned] = useState(false);
  const [emotes, setEmotes] = useState(false);
  const trigger = useRef(null), dialog = useRef(null);
  useEffect(() => { ensureEmoteCss(); }, []);
  useLayoutEffect(() => {
    if (!open) { setPinned(false); setEmotes(false); }
    else if (unread && !emotes) store.set({ chatUnread: false });
  }, [open, unread, emotes]);
  useLayoutEffect(() => {
    if (!open || pinned) return;
    const outside = e => {
      if (!trigger.current?.contains(e.target) && !dialog.current?.contains(e.target)) onToggle(false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [open, pinned, onToggle]);
  const close = () => { onToggle(false); queueMicrotask(() => trigger.current?.focus()); };
  const tabs = html`
    <button type="button" class=${cx('echat__tab', !emotes && 'is-on', unread && 'is-unread')}
      aria-label=${t('聊天历史')} title=${t('聊天历史')} aria-pressed=${!emotes} onClick=${() => setEmotes(false)}>
      <${Icon} name="message" />
    </button>
    ${canEmote ? html`<button type="button" class=${cx('echat__tab', emotes && 'is-on')}
      aria-label=${t('表情')} title=${t('表情')} aria-pressed=${emotes} onClick=${() => setEmotes(true)}>
      <${GIcon} name="emote" />
    </button>` : null}`;
  const pinControl = html`<button type="button" class=${cx('echat__tab', 'echat__pin', pinned && 'is-on')}
    aria-label=${pinned ? t('取消固定交流框') : t('固定交流框')} title=${pinned ? t('取消固定交流框') : t('固定交流框')}
    aria-pressed=${pinned} onClick=${() => setPinned(!pinned)}><${Icon} name="pin" /></button>`;
  return html`<div class="ewheel has-chat">
    <button type="button" ref=${trigger} class=${cx('ewheel__btn', 'is-communication', open && 'is-on', unread && 'is-unread')}
      aria-label=${t('交流')} title=${t('交流')} aria-expanded=${open} aria-haspopup="dialog" onClick=${() => onToggle(!open)}>
      <${Icon} name="message" /><span class="ewheel__label">${t('交流')}</span>
    </button>
    ${open ? html`<${ChatWindow} trigger=${trigger} panelRef=${dialog} tabs=${tabs} pinControl=${pinControl} onClose=${close}>
      <div class=${cx('ewheel__compose', canEmote && emotes && 'is-emotes')}>
        ${canEmote && emotes
          ? html`<${EmoteWheel} embedded open onSend=${actions.emote} onToggle=${value => { if (!pinned) onToggle(value); }} disabled=${offline} />`
          : html`<section class="echat__history-pane" aria-label=${t('聊天历史')}>
              <${ChatHistory} history=${history} myId=${myId} />
            </section>`}
      </div>
      ${spectator ? null : html`<${Composer} hidden=${emotes} disabled=${offline} />`}
    <//>` : null}
  </div>`;
}

function Composer({ disabled, hidden }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const composing = useRef(false), chatInput = useRef(null);
  const lastSend = useRef(0);
  const [cooling, setCooling] = useState(false);
  useEffect(() => {
    if (!cooling) return;
    const id = setTimeout(() => setCooling(false), 1000);
    return () => clearTimeout(id);
  }, [cooling]);
  const sendChat = async event => {
    event.preventDefault();
    if (!disabled && !composing.current) chatInput.current?.focus({ preventScroll: true });
    if (disabled || composing.current || sending || cooling || Date.now() - lastSend.current < 1000 || !validChatText(draft)) return;
    lastSend.current = Date.now();
    setCooling(true);
    setSending(true);
    if (await act('room.chat', { text: draft.trim() })) {
      // Typing may continue while the request is in flight.
      setDraft(current => current === draft ? '' : current);
    }
    setSending(false);
  };
  return html`<div class="echat" hidden=${hidden}>
      <form class="echat__form" onSubmit=${sendChat}>
        <div class="echat__field">
        <input type="text" class="echat__input" ref=${chatInput} value=${draft}
          aria-label=${t('局内聊天，最多20字')} disabled=${disabled}
          onCompositionStart=${() => { composing.current = true; }}
          onCompositionEnd=${(e) => {
            composing.current = false;
            e.currentTarget.value = truncateChat(e.currentTarget.value);
            setDraft(e.currentTarget.value);
          }}
          onInput=${(e) => {
            if (!composing.current) e.currentTarget.value = truncateChat(e.currentTarget.value);
            setDraft(e.currentTarget.value);
          }}
          onKeyDown=${(e) => {
            if (e.key === 'Escape') return;
            if (e.key === 'Enter' && (e.isComposing || composing.current || e.keyCode === 229)) e.preventDefault();
            e.stopPropagation();
          }} />
        <span class="echat__count">${chatLength(draft)}/${CHAT_MAX_LENGTH}</span>
        </div>
        <button type="submit" class="echat__send" disabled=${disabled}
          aria-disabled=${cooling || sending || !validChatText(draft) ? 'true' : 'false'}
          onPointerDown=${(e) => {
            // A pointer press must not blur the input (or dismiss the mobile keyboard).
            if (!disabled) e.preventDefault();
          }}>${t('发送')}</button>
      </form>
    </div>`;
}

/** Page-local text messages. Only move to the newest row on open, or if already following the bottom. */
function ChatHistory({ history, myId }) {
  const list = useRef(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [history]);
  return html`<div class="echat__history" ref=${list} role="log" aria-label=${t('聊天历史')} aria-live="polite"
    onScroll=${(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
    ${history.length ? history.map((entry) => html`<div key=${entry.seq} class=${cx('echat__entry', entry.playerId === myId && 'is-self')}>
      <div class="echat__meta"><span>${entry.name}${entry.playerId === myId ? ` (${t('你')})` : ''}</span>
        <time>${new Date(entry.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></div>
      <div class="echat__text" dir="auto">${entry.text}</div>
    </div>`) : html`<div class="echat__empty">${t('暂无聊天记录')}</div>`}
  </div>`;
}
