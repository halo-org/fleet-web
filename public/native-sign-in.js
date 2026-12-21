import { node } from './render.js';
import { nativeSignIn, signInUrl, validAttempt } from './sign-in.js';

const messages = {
  idle: 'Not signed in',
  failed: 'Sign-in failed. Try again.',
  expired: 'Sign-in expired. Try again.',
  cancelled: 'Sign-in cancelled',
  complete: 'Signed in',
};

/** Poll only while visible. Reopening the provider reads the current attempt. */
export function showNativeSignIn(section, provider) {
  const card = node('div', 'connection-card');
  const status = node('p', '', 'Checking sign-in…');
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const controls = node('div', 'native-controls');
  const host = provider.capabilities.environment;
  card.append(node('h4', '', `${provider.plugin} CLI on ${host}`), status, controls);
  section.replaceChildren(node('h2', 'role-section-heading', 'CLI sign-in'), card);

  let timer, current, signature;
  let failures = 0;
  let polling = true;
  function stop() {
    clearTimeout(timer);
    current?.abort();
  }
  function button(text, action) {
    const element = node('button', 'outline-button', text);
    element.type = 'button';
    element.onclick = action;
    return element;
  }
  function show(message, ...actions) {
    const focused = controls.contains(document.activeElement);
    status.textContent = message;
    controls.replaceChildren(...actions);
    if (focused) status.focus({ preventScroll: true });
  }
  function draw({ status, id, url, needs_code }) {
    if (Object.hasOwn(messages, status)) {
      const start = button('Sign in', () => send('start'));
      show(messages[status], ...(status === 'complete' ? [] : [start]));
      return;
    }
    if (status !== 'pending' || !validAttempt(id)) throw new Error('Invalid sign-in status.');
    const cancel = button('Cancel sign-in', () => send('cancel', id));
    if (!url) return show('Waiting for the CLI…', cancel);
    const target = signInUrl(url);
    if (!target) return show('The CLI did not provide a safe HTTPS address.', cancel);
    const link = node('a', 'text-button', `Open ${target.host}`);
    link.href = target.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const actions = node('div', 'connection-actions');
    cancel.className = 'text-button';
    actions.append(link, cancel);
    if (!needs_code) return show('Finish in your browser. Waiting for approval…', actions);
    const form = node('form', 'connection-key');
    const input = node('input');
    input.type = 'password';
    input.placeholder = 'Sign-in code';
    input.setAttribute('aria-label', 'Sign-in code');
    input.autocomplete = 'one-time-code';
    input.required = true;
    input.pattern = '\\s*[A-Za-z0-9._~#=\\-]{1,256}\\s*';
    const submit = node('button', 'outline-button', 'Send code');
    form.append(input, submit);
    form.onsubmit = (event) => {
      event.preventDefault();
      send('code', id, input.value.trim());
      input.value = '';
    };
    show('Open the sign-in page, then paste its code to send it to the CLI.', actions, form);
  }
  async function send(action, id, code) {
    stop();
    const controller = new AbortController();
    current = controller;
    polling = action === 'status';
    if (!polling) {
      signature = null;
      show('Waiting for the CLI…');
    }
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      const { data } = await nativeSignIn(provider, action, { id, code, signal });
      if (controller.signal.aborted) return;
      const next = JSON.stringify(data);
      if (next !== signature) draw(data);
      signature = next;
      failures = 0;
      polling = data.status === 'pending';
    } catch (error) {
      if (controller.signal.aborted) return;
      if (polling && (!error.status || error.status >= 500) && ++failures <= 4) {
        schedule();
        return;
      }
      failures = 0;
      polling = false;
      signature = null;
      if (error.status === 412 || error.status === 404)
        return show('Provider changed. Reopen it to check sign-in.');
      show(
        'Could not confirm sign-in.',
        button('Check status', () => send('status')),
      );
      return;
    }
    schedule();
  }
  function schedule() {
    if (polling && !document.hidden) timer = setTimeout(() => send('status'), 1000 * 2 ** failures);
  }
  function visibility() {
    if (!polling) return;
    if (document.hidden) stop();
    else send('status');
  }
  document.addEventListener('visibilitychange', visibility);
  visibility();
  return () => {
    document.removeEventListener('visibilitychange', visibility);
    stop();
  };
}
