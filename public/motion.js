const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const easeOut = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Lifts new content into place. Short enough to read as a response, not as a wait. */
export function enter(element, rise = 6) {
  if (reduced.matches || !element.animate) return;
  element.animate(
    [
      { opacity: 0, transform: `translateY(${rise}px)` },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 140, easing: easeOut },
  );
}

/** Fades an element out, then removes it. */
export function leave(element) {
  if (reduced.matches || !element.animate || !element.isConnected) return element.remove();
  const remove = () => element.remove();
  element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100 }).finished.then(remove, remove);
}

/** Moves an element from the `from` rectangle it had before a layout change to its place now. */
export function glide(element, from) {
  if (reduced.matches || !element.animate || !from.height) return;
  const to = element.getBoundingClientRect();
  const x = from.left - to.left;
  const y = from.top - to.top;
  if (!to.height || (Math.abs(x) < 1 && Math.abs(y) < 1)) return;
  element.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], {
    duration: 220,
    easing: easeOut,
  });
}

/**
 * Slides a docked panel between the margins it has before and after `change`, taking its
 * neighbor along. A slide in progress is reversed from where it has reached.
 */
export function slide(element, change) {
  const margin = () => getComputedStyle(element).marginLeft;
  const from = margin();
  for (const animation of element.getAnimations()) animation.cancel();
  change();
  if (reduced.matches || !element.animate) return;
  element.animate(
    [
      { marginLeft: from, visibility: 'visible' },
      { marginLeft: margin(), visibility: 'visible' },
    ],
    { duration: 180, easing: easeOut },
  );
}

/** Removes a closed dialog once its closing transition has played. */
export function removeClosed(dialog) {
  if (reduced.matches) dialog.remove();
  else setTimeout(() => dialog.remove(), 300);
}
