/**
 * Where a view that follows new content should scroll. It moves to the end until the newest
 * response would start above the viewport, then stops there so the response reads from its top.
 * Small steps are immediate, like text pushing up as it streams. A large step would snap, so it
 * stays put when the response start is already comfortably visible and glides otherwise.
 * It never scrolls back up. `responseTop` is in scroll coordinates and may be undefined.
 */
export function followPosition({ scrollTop, scrollHeight, clientHeight, responseTop }) {
  const end = Math.max(0, scrollHeight - clientHeight);
  let top = Math.max(scrollTop, end);
  let follow = true;
  if (responseTop !== undefined && scrollTop <= responseTop && responseTop < end) {
    top = responseTop;
    follow = false;
  }
  if (top - scrollTop <= clientHeight / 4) return { top, follow, smooth: false };
  if (
    responseTop !== undefined &&
    scrollTop <= responseTop &&
    responseTop - scrollTop <= (clientHeight * 2) / 3
  )
    return { top: scrollTop, follow: false, smooth: false };
  return { top, follow, smooth: true };
}

/**
 * Where the other view opens when switching between chat and trace. `here` is the reader's
 * position in the view being left: `{ end: true }` or the top event's `cursor` and `offset`.
 * Switching back without scrolling returns to the other view's `saved` position. Otherwise the
 * other view shows the same event, from its start when the reader was partway through it.
 */
export function switchedPosition(here, saved, unmoved) {
  if (unmoved && saved) return saved;
  return here.cursor ? { ...here, offset: Math.max(here.offset, 0) } : here;
}

export function distanceFromEnd(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight;
}

export const glideDuration = 320;

/**
 * Where a glide from `from` toward `to` is after `elapsed` milliseconds. It eases out and
 * arrives at `to` when the glide's time is up, wherever `to` has moved by then, so a target
 * that keeps moving, like the end of a streaming reply, is still reached on time.
 */
export function glideTop(from, to, elapsed, duration = glideDuration) {
  const progress = Math.min(Math.max(elapsed / duration, 0), 1);
  return from + (to - from) * (1 - (1 - progress) ** 3);
}
