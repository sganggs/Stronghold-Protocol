// Entry screens resolve the same room card and outfit as the waiting-room seat cards.
import { useMemo } from '../../vendor/hooks.module.js';
import { data, useData } from '../data.js';
import { useStore } from '../store.js';
import { CARD_ROSTER } from '../../../shared/cardRoster.js';
import { CARD_KEY, cardStore, cardOperators, cardContext, rosterOperators, seatOperator, seatCardSkin } from './seatArt.js';
import { SKINS_KEY, skinsStore } from './skins.js';
import { settingsStore } from './settingsStore.js';

/** Resolve a real seat's pick and outfit, with the same default for an unset card. Bots get the default operator. */
export function entryCardAppearance(seat, ctx, own = {}) {
  const pick = seatOperator({ ...seat, isBot: false }, ctx, { myId: own.myId, myCard: own.myCard ?? seat?.card });
  if (!pick) return null;
  return { ...pick, skinId: seatCardSkin(seat, pick.chess.charId, own) };
}

/** The live entry screens use the current room's pool, cross-period roster and local/published skin preferences. */
export function useEntryCardOptions(players, seats, myId) {
  useData('chess', 'backups', 'assets', CARD_ROSTER);
  const chess = data.get('chess'), backups = data.get('backups'), roster = data.getRaw(CARD_ROSTER);
  const rosterState = data.status(CARD_ROSTER), lang = data.locale();
  const portraits = useMemo(() => {
    const list = cardOperators(Array.isArray(chess) ? chess : chess ? Object.values(chess) : [], backups);
    return cardContext(list, { extra: rosterOperators(roster, { exclude: new Set(list.map(c => c.charId)), lang, localeName: s => data.localeName(s) }),
      pending: !backups || rosterState === 'idle' || rosterState === 'loading' });
  }, [chess, backups, roster, rosterState, lang]);
  const myCard = useStore(s => s[CARD_KEY], Object.is, cardStore);
  const localSkins = useStore(s => s[SKINS_KEY], Object.is, skinsStore);
  const otherSkins = useStore(s => s.otherSkins !== false, Object.is, settingsStore);
  // an empty seats list (a match screen before the room state arrives) must not hide the match players' outfits (§37.493)
  return { portraits, own: { myId, myCard, localSkins, players: Array.isArray(seats) && seats.length ? seats : players, otherSkins } };
}
