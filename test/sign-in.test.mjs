import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  attemptText,
  nativeSignIn,
  offersPaste,
  signInChoices,
  signInUrl,
  startAuthorization,
} from '../public/sign-in.js';

test('native sign-in exposes only HTTPS links without credentials', () => {
  for (const url of [
    'javascript:bad',
    'http://example.org',
    '/relative',
    'https://user@example.org',
  ])
    assert.equal(signInUrl(url), null);
  assert.equal(signInUrl('https://auth.example.org/login').host, 'auth.example.org');
});

test('native sign-in is provider-bound; a code is never replayed or sent as a callback', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (path, { method, body, headers }) => {
    requests.push([method, path, body, headers['if-match']]);
    if (body) throw new Error('Lost reply');
    return Response.json({ status: 'pending' });
  });
  const provider = { name: 'harness', version: '42' };
  await nativeSignIn(provider, 'start');
  await nativeSignIn(provider, 'status');
  await assert.rejects(nativeSignIn(provider, 'code', { id: 'a', code: 'x\ny' }));
  await assert.rejects(nativeSignIn(provider, 'code', { id: 'a', code: '123' }), /Lost reply/);
  await nativeSignIn(provider, 'cancel', { id: 'a' });
  const path = '/api/providers/harness/sign-in';
  assert.deepEqual(requests, [
    ['POST', path, undefined, '"42"'],
    ['GET', path, undefined, '"42"'],
    ['POST', `${path}/a/code`, '{"code":"123"}', '"42"'],
    ['DELETE', `${path}/a`, undefined, '"42"'],
  ]);
});

const registered = {
  name: 'registered',
  title: 'Sign in',
  kind: 'oauth',
  redirect_uri: 'http://127.0.0.1:0/callback',
};
const resource = {
  name: 'resource',
  title: 'Sign in to the resource',
  kind: 'oauth',
  resource: 'https://mcp.example.com/resource',
};
const apiKey = { name: 'key', title: 'Save key', kind: 'api_key' };
const connection = (fields) => ({ id: 'sandbox', connected: false, methods: [], ...fields });

function browser(context, href) {
  const url = new URL(href);
  const popup = { close: context.mock.fn(), location: {} };
  const open = context.mock.fn(() => popup);
  const stored = new Map();
  globalThis.location = url;
  globalThis.window = { open };
  globalThis.localStorage = {
    setItem: (key, value) => stored.set(key, value),
    removeItem: (key) => stored.delete(key),
  };
  context.after(() => {
    delete globalThis.location;
    delete globalThis.window;
    delete globalThis.localStorage;
  });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body), opened: open.mock.callCount() });
    return Response.json({
      id: 'attempt',
      url: 'https://auth.example.com/authorize',
      status: 'pending',
      redirect_uri: 'http://127.0.0.1:3000/callback',
    });
  });
  return { popup, open, stored, requests };
}

test('declared loopback methods open a popup and return to this page', async (context) => {
  const { popup, open, stored, requests } = browser(context, 'http://127.0.0.1:3000/');

  const attempt = await startAuthorization(connection(), registered);

  assert.equal(open.mock.callCount(), 1);
  assert.equal(popup.location.href, 'https://auth.example.com/authorize');
  assert.deepEqual(requests, [
    {
      url: '/api/connections/sandbox/authorizations',
      body: { method: 'registered', redirect_uri: 'http://127.0.0.1:3000/callback' },
      opened: 1,
    },
  ]);
  assert.equal(stored.get('fleet-oauth:attempt'), 'sandbox');
  assert.equal(attemptText(attempt), 'Complete sign-in in the browser.');
});

test('resource methods send no redirect URI and open no popup', async (context) => {
  const { open, requests } = browser(context, 'http://127.0.0.1:3000/');

  const attempt = await startAuthorization(connection(), resource);

  assert.equal(open.mock.callCount(), 0);
  assert.deepEqual(requests[0].body, { method: 'resource' });
  assert.equal(attemptText(attempt), 'Complete sign-in in the browser.');
  assert.equal(
    attemptText({ ...attempt, issuer: 'https://auth.example.com:8443/tenant' }),
    'Sign in at auth.example.com:8443 to connect mcp.example.com.',
  );
});

test('a failed start closes the popup it opened', async (context) => {
  const { popup, stored, requests } = browser(context, 'https://fleet.example.com/');
  Object.defineProperty(popup.location, 'href', {
    set() {
      throw new Error('Blocked');
    },
  });

  await assert.rejects(startAuthorization(connection(), registered), /Blocked/);
  assert.equal(requests[0].body.redirect_uri, undefined);
  assert.equal(stored.size, 0);
  assert.equal(popup.close.mock.callCount(), 1);
});

test('offers pasting only when the browser returns to a loopback address', () => {
  assert.equal(offersPaste({ redirect_uri: 'http://127.0.0.1:43123/callback' }), true);
  assert.equal(offersPaste({ redirect_uri: 'http://localhost:43123/callback' }), true);
  assert.equal(offersPaste({ redirect_uri: 'http://[::1]:43123/callback' }), true);
  assert.equal(
    offersPaste({ redirect_uri: 'https://fleet.example.com/api/oauth/callback' }),
    false,
  );
  assert.equal(offersPaste({}), true);
});

test('hides sign-in that is not offered', () => {
  const unavailable = { ...resource, available: false };
  assert.deepEqual(signInChoices(connection({ methods: [unavailable, apiKey] })), {
    note: '',
    methods: [apiKey],
  });
  assert.deepEqual(signInChoices(connection({ methods: [unavailable] })), {
    note: 'No sign-in offered.',
    methods: [],
  });
  assert.deepEqual(signInChoices(connection({ methods: [{ ...resource, available: true }] })), {
    note: '',
    methods: [{ ...resource, available: true }],
  });
  assert.deepEqual(signInChoices(connection({ methods: [{ ...apiKey, available: false }] })), {
    note: '',
    methods: [{ ...apiKey, available: false }],
  });
  assert.deepEqual(signInChoices(connection({ connected: true, methods: [unavailable] })), {
    note: '',
    methods: [],
  });
});

test('asks to grant requested access with the connection’s OAuth methods', () => {
  const requested = (methods) =>
    signInChoices(connection({ connected: true, requested_scopes: ['write'], methods }));
  assert.deepEqual(requested([resource, apiKey]), {
    note: 'This service asked for more access.',
    methods: [{ ...resource, title: 'Grant access' }],
  });
  assert.deepEqual(requested([registered, resource]), {
    note: 'This service asked for more access.',
    methods: [registered, resource],
  });
  assert.deepEqual(signInChoices(connection({ connected: true, methods: [resource] })), {
    note: '',
    methods: [],
  });
});
