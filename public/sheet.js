const phone = matchMedia('(max-width: 600px)');
const SLOP = 8;

/** Closes as Escape would: a dialog is asked first, so a pending action can keep it open. */
function dismiss(sheet) {
  if (!sheet.matches('dialog')) return sheet.hidePopover();
  if (sheet.dispatchEvent(new Event('cancel', { cancelable: true }))) sheet.close();
}

function outside(element, event) {
  const rect = element.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

/**
 * Dialogs and menus are bottom sheets on phones. A sheet follows a downward drag that starts on
 * content scrolled to its top, and a release past a third of its height or a flick dismisses it.
 * On any screen, a press and release outside a dialog closes it.
 */
export function enableSheets() {
  let gesture;
  let pressedOutside = false;

  function release() {
    if (!gesture) return;
    gesture.sheet.style.removeProperty('transition');
    gesture.sheet.style.removeProperty('transform');
    gesture.sheet.style.removeProperty('--sheet-dim');
    gesture = undefined;
  }

  document.addEventListener(
    'touchstart',
    (event) => {
      release();
      if (!phone.matches || event.touches.length !== 1 || !getSelection().isCollapsed) return;
      const sheet = event.target.closest('dialog[open], .menu:popover-open');
      if (!sheet || event.target.closest('input, textarea, select')) return;
      // Scrolled content scrolls back to its top before the sheet moves.
      for (let element = event.target; element !== sheet.parentNode; element = element.parentNode)
        if (element.scrollTop > 0) return;
      const touch = event.touches[0];
      gesture = { sheet, x: touch.clientX, y: touch.clientY, offset: 0, samples: [] };
    },
    { passive: true },
  );

  document.addEventListener(
    'touchmove',
    (event) => {
      if (!gesture) return;
      const touch = event.touches[0];
      const x = touch.clientX - gesture.x;
      const y = touch.clientY - gesture.y;
      if (!gesture.dragging) {
        if (Math.max(Math.abs(x), Math.abs(y)) < SLOP) return;
        // Leave upward and sideways movement, and selections, to the browser.
        if (y < 0 || Math.abs(x) > y || !event.cancelable || !getSelection().isCollapsed)
          return release();
        gesture.dragging = true;
        gesture.height = gesture.sheet.getBoundingClientRect().height;
        gesture.sheet.style.transition = 'none';
      }
      event.preventDefault();
      gesture.offset = Math.max(0, y - SLOP);
      gesture.samples.push({ y: touch.clientY, time: event.timeStamp });
      if (gesture.samples.length > 5) gesture.samples.shift();
      gesture.sheet.style.transform = `translateY(${gesture.offset}px)`;
      gesture.sheet.style.setProperty('--sheet-dim', String(1 - gesture.offset / gesture.height));
    },
    { passive: false },
  );

  document.addEventListener('touchend', (event) => {
    if (!gesture?.dragging) return release();
    const { sheet, offset, height, samples } = gesture;
    const recent = samples.filter((sample) => event.timeStamp - sample.time < 100);
    const first = recent[0];
    const last = recent.at(-1);
    const velocity =
      first && last && last.time > first.time ? (last.y - first.y) / (last.time - first.time) : 0;
    // The sheet's own transition carries it from under the finger to where it settles.
    if (velocity > 0.5 || (velocity > -0.2 && offset > height / 3)) dismiss(sheet);
    release();
  });

  document.addEventListener('touchcancel', release, { passive: true });

  document.addEventListener(
    'pointerdown',
    (event) => {
      pressedOutside = event.target instanceof HTMLDialogElement && outside(event.target, event);
    },
    { capture: true },
  );
  document.addEventListener('click', (event) => {
    const dialog = event.target;
    if (pressedOutside && dialog instanceof HTMLDialogElement && dialog.open)
      if (outside(dialog, event)) dismiss(dialog);
    pressedOutside = false;
  });
}
