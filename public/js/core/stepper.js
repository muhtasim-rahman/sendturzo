/*
 * Purpose: a text field that holds a number behaves like a number box: while it has the focus, the mouse wheel and the Up and Down
 *   keys change the number.
 * Added: v1.4.0
 * Notes: the fields stay text fields (no browser spinners, the same look everywhere). `nextValue` is pure and tested
 *   (stepper.test.mjs). The wheel only counts on the focused field, so scrolling the page over a field changes nothing. After a change
 *   the field sends its usual `input` event, so the code that reads it needs nothing new.
 */

const tidy = (n) => Math.round(n * 1e6) / 1e6;

/**
 * The text a field should hold after one step.
 * @param {string} text what is in the field now
 * @param {1|-1} direction 1 is up
 * @param {{min?: number, max?: number, step?: number, emptyBelow?: boolean, wrap?: boolean, pad?: number}} [rules] emptyBelow: a step
 *   under `min` clears the field (an empty limit means "no limit"); wrap: past one end comes round to the other (a clock).
 */
export function nextValue(text, direction, { min = 0, max = Number.MAX_SAFE_INTEGER, step = 1, emptyBelow = false, wrap = false, pad = 0 } = {}) {
  const raw = String(text ?? '').trim().replace(',', '.');
  const show = (n) => String(tidy(n)).padStart(pad, '0');
  if (raw === '') return direction > 0 ? show(Math.min(max, Math.max(min, step))) : '';
  const now = Number(raw);
  if (!Number.isFinite(now)) return String(text);
  const next = tidy(now + direction * step);
  if (next > max) return show(wrap ? min : max);
  if (next < min) {
    if (wrap) return show(max);
    return emptyBelow ? '' : show(min);
  }
  return show(next);
}

/**
 * Listen on `root`: on the field itself, or (with `selector`) on any matching field inside it, also one drawn later.
 * @param {HTMLElement} root
 * @param {object|((input: HTMLInputElement) => object)} rules see nextValue
 * @param {string|null} [selector]
 */
export function attachStepper(root, rules = {}, selector = null) {
  let travel = 0;
  const field = (event) => (selector ? event.target.closest?.(selector) : root);
  const move = (input, direction) => {
    if (input.disabled || input.readOnly) return;
    const next = nextValue(input.value, direction, typeof rules === 'function' ? rules(input) : rules);
    if (next === input.value) return;
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  root.addEventListener('keydown', (event) => {
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey) return;
    const input = field(event);
    if (!input) return;
    event.preventDefault();
    move(input, event.key === 'ArrowUp' ? 1 : -1);
  });
  root.addEventListener(
    'wheel',
    (event) => {
      const input = field(event);
      if (!input || document.activeElement !== input || event.ctrlKey) return;
      event.preventDefault();
      // A mouse sends one big movement per notch, a touchpad many small ones: add them up.
      travel += event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
      if (Math.abs(travel) < 40) return;
      const direction = travel < 0 ? 1 : -1;
      travel = 0;
      move(input, direction);
    },
    { passive: false },
  );
}
