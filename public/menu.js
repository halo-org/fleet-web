import { focusQuietly } from './render.js';

const sheet = matchMedia('(max-width: 600px)');

/**
 * A popover menu below its button, or a sheet along the bottom edge on phones. Opening focuses
 * the first item, arrow keys move between items, and Escape, Tab or an outside tap closes it.
 */
export function enableMenu({ button, menu, available }) {
  const items = () =>
    [...menu.querySelectorAll('[role=menuitem]')].filter((item) => !item.closest('[hidden]'));
  // Whether the button was pressed with a pointer rather than a key. Its click comes before the
  // menu opens.
  let pointer = false;
  button.addEventListener('click', (event) => {
    pointer = event.detail > 0;
  });

  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    if (!available()) return event.preventDefault();
    const rect = button.getBoundingClientRect();
    const below = !sheet.matches;
    menu.style.top = below ? `${rect.bottom + 6}px` : '';
    menu.style.maxHeight = below
      ? `calc(100dvh - ${rect.bottom + 18}px - var(--safe-bottom))`
      : '';
    menu.style.right = below ? `${document.documentElement.clientWidth - rect.right}px` : '';
  });
  menu.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    // A popover lets taps through to the page. Under a sheet they should only dismiss it.
    document.documentElement.classList.toggle('sheet-open', open && sheet.matches);
    if (open && pointer) focusQuietly(items()[0]);
    else if (open) items()[0]?.focus({ preventScroll: true });
  });
  menu.addEventListener('keydown', (event) => {
    // Closing returns focus to the button, so Tab continues from there.
    if (event.key === 'Tab') return menu.hidePopover();
    const list = items();
    const index = list.indexOf(document.activeElement);
    const next = {
      ArrowDown: list[(index + 1) % list.length],
      ArrowUp: list.at(Math.max(index, 0) - 1),
      Home: list[0],
      End: list.at(-1),
    }[event.key];
    if (!next) return;
    event.preventDefault();
    next.focus();
  });
  const close = () => {
    if (menu.matches(':popover-open')) menu.hidePopover();
  };
  // The menu is placed when it opens, so it does not survive a change between sheet and popup.
  sheet.addEventListener('change', close);
  return { close };
}
