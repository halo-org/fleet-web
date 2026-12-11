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
 * Closes `details` from showing `height` pixels of its content to its summary alone. The content
 * fades and is cut off from its start, or from its end without `fromStart`, so what stays in
 * view does not move. The summary fades in once the content has faded out, so the two never
 * overlap. Returns how far it closes as it animates, or 0 when it closes at once.
 */
export function collapse(details, height, fromStart = true) {
  const [summary, content] = details.children;
  const closed = summary.offsetHeight;
  if (reduced.matches || !details.animate || height <= closed) return 0;
  details.classList.add('collapsing');
  details.open = true;
  const full = content.offsetHeight;
  const timing = { duration: 260, easing: easeOut };
  const shrink = details.animate([{ height: `${height}px` }, { height: `${closed}px` }], timing);
  content.animate(
    [
      { transform: `translateY(${fromStart ? height - full - closed : -closed}px)` },
      { transform: `translateY(${fromStart ? -full : -closed}px)` },
    ],
    timing,
  );
  const fade = { duration: timing.duration };
  content.animate([{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], fade);
  summary.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], fade);
  const done = () => {
    details.classList.remove('collapsing');
    details.open = false;
  };
  shrink.finished.then(done, done);
  return height - closed;
}

/**
 * Opens `details` or closes it, growing from its summary as its content fades in, or the
 * reverse. A change of direction goes on from what shows, and the content takes no input as it
 * goes.
 */
export function toggleOpen(details, open) {
  const [summary, content] = details.children;
  const height = details.getBoundingClientRect().height;
  const opacity = Number(getComputedStyle(content).opacity);
  for (const animation of details.getAnimations({ subtree: true })) animation.cancel();
  details.classList.remove('opening', 'closing');
  details.open = true;
  content.inert = !open;
  if (reduced.matches || !details.animate) {
    details.open = open;
    return;
  }
  const to = open ? details.offsetHeight : summary.offsetHeight;
  details.classList.add(open ? 'opening' : 'closing');
  const timing = { duration: 260, easing: easeOut };
  const size = details.animate([{ height: `${height}px` }, { height: `${to}px` }], timing);
  content.animate([{ opacity }, { opacity: open ? 1 : 0 }], timing);
  const done = () => {
    if (!details.classList.contains(open ? 'opening' : 'closing')) return;
    details.classList.remove('opening', 'closing');
    details.open = open;
  };
  size.finished.then(done, done);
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
