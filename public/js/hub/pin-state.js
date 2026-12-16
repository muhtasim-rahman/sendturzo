/*
 * Purpose: the state of the PIN entry as a pure reducer: digits typed, deleted or pasted. The screen only draws it.
 * Added: v1.1.0
 * Notes: tested without a browser. The PIN is held only as the string of digits typed so far and is cleared after every
 *   attempt; it is never stored (store.js is never given it) and never logged.
 */
export const PIN_LENGTH = 6;

export const emptyPin = () => ({ digits: '' });
export const isComplete = (state) => state.digits.length === PIN_LENGTH;

/** @param {{digits: string}} state @param {{type: 'digit'|'back'|'clear'|'paste', value?: string}} action */
export function pinReduce(state, action) {
  switch (action.type) {
    case 'digit':
      return /^\d$/.test(String(action.value)) && state.digits.length < PIN_LENGTH ? { digits: state.digits + action.value } : state;
    case 'back':
      return { digits: state.digits.slice(0, -1) };
    case 'clear':
      return emptyPin();
    case 'paste': {
      const digits = String(action.value || '').replace(/\D/g, '').slice(0, PIN_LENGTH);
      return digits ? { digits } : state;
    }
    default:
      return state;
  }
}
