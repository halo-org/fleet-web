import { request } from './api.js';

const loopback = ['127.0.0.1', 'localhost', '[::1]'];

/** The CLI owns the exchange. Only a short code can go back, once, to this attempt. */
export async function nativeSignIn(provider, action, { id, code, signal } = {}) {
  const path = `/providers/${encodeURIComponent(provider.name)}/sign-in`;
  const options = { version: provider.version, signal };
  if (action === 'status') return request(path, options);
  if (action === 'start') return request(path, { ...options, method: 'POST' });
  if (!id || !validAttempt(id)) throw new Error('Missing sign-in attempt.');
  if (action === 'cancel') return request(`${path}/${id}`, { ...options, method: 'DELETE' });
  if (action !== 'code' || typeof code !== 'string' || !/^[A-Za-z0-9._~#=-]{1,256}$/.test(code))
    throw new Error('Enter only the short sign-in code.');
  return request(`${path}/${id}/code`, { ...options, method: 'POST', body: { code } });
}

export function validAttempt(id) {
  return typeof id === 'string' && /^[\w-]{1,128}$/.test(id);
}

export function signInUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('https://') || !URL.canParse(value))
    return null;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password ? url : null;
}

export function signInChoices(connection) {
  const methods = connection.methods.filter(
    (method) =>
      method.kind === 'api_key' || (method.kind === 'oauth' && method.available !== false),
  );
  if (!connection.connected) return { note: methods.length ? '' : 'No sign-in offered.', methods };
  if (!connection.requested_scopes?.length) return { note: '', methods: [] };
  const oauth = methods.filter((method) => method.kind === 'oauth');
  return {
    note: 'This service asked for more access.',
    methods: oauth.length === 1 ? [{ ...oauth[0], title: 'Grant access' }] : oauth,
  };
}

export function attemptText({ issuer, resource }) {
  if (!issuer || !resource) return 'Complete sign-in in the browser.';
  return `Sign in at ${new URL(issuer).host} to connect ${new URL(resource).host}.`;
}

export function offersPaste(attempt) {
  return !attempt.redirect_uri || loopback.includes(new URL(attempt.redirect_uri).hostname);
}

function redirectUri(method) {
  if (!method.redirect_uri || location.protocol !== 'http:' || location.hostname !== '127.0.0.1')
    return undefined;
  const declared = new URL(method.redirect_uri);
  if (declared.protocol !== 'http:' || declared.hostname !== '127.0.0.1') return undefined;
  if (declared.port !== '0' && (declared.port || '80') !== (location.port || '80'))
    return undefined;
  return location.origin + declared.pathname;
}

export async function startAuthorization(connection, method) {
  const popup = method.resource ? null : window.open('about:blank', '_blank');
  if (popup) popup.opener = null;
  let attempt;
  try {
    ({ data: attempt } = await request(
      `/connections/${encodeURIComponent(connection.id)}/authorizations`,
      {
        method: 'POST',
        body: { method: method.name, redirect_uri: redirectUri(method) },
      },
    ));
    localStorage.setItem(`fleet-oauth:${attempt.id}`, connection.id);
    if (popup) popup.location.href = attempt.url;
    return { ...attempt, resource: method.resource };
  } catch (error) {
    if (attempt) localStorage.removeItem(`fleet-oauth:${attempt.id}`);
    popup?.close();
    throw error;
  }
}
