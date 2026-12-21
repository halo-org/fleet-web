import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accessChanges,
  accessLines,
  applyChoices,
  bindings,
  changesGrant,
  configBody,
  deleteProvider,
  grant,
  installPlugin,
  keepInput,
  latest,
  listPlugins,
  missingMounts,
  parseCapabilities,
  pluginInUse,
  previewPlugin,
  previewProvider,
  providerGroups,
  providerRoute,
  providerStatus,
  readable,
  removePlugin,
  replacements,
  sameGrant,
  saveProvider,
  upgradePlugin,
  validName,
  workspaceChoice,
} from '../public/providers.js';

const texts = (capabilities) => accessLines(capabilities).map((line) => line.text);

function server(context, respond = () => Response.json({})) {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({
      url,
      method: options.method,
      headers: options.headers,
      body: options.body === undefined ? undefined : JSON.parse(options.body),
    });
    return respond(url, options);
  });
  return requests;
}

test('describes each capability in plain words', () => {
  assert.deepEqual(
    texts({
      blobs: true,
      http: ['https://api.openai.com', 'https://*.example.com'],
      filesystem: [
        { guest_path: '/state', read_only: false },
        { host_path: './files', guest_path: '/files', read_only: true },
      ],
      process: false,
      workers: true,
      credentials: true,
      workspaces: ['sandbox', 'agents'],
      roles: 'read',
      agents: true,
      tool_calls: true,
      registry: 'read',
    }),
    [
      'Read and create attachments',
      'Send requests to https://api.openai.com',
      'Send requests to https://*.example.com',
      'Mount a directory at /state',
      'Mount ./files read-only at /files',
      'Keep private workers between calls',
      'Read saved sign-ins for this provider',
      'Use the role’s workspace via sandbox',
      'Use the role’s workspace via agents',
      'Read roles',
      'Create agents, message them and read their history',
      'Read and cancel the agent’s other tool calls',
      'View plugins and providers',
    ],
  );
  assert.deepEqual(
    texts({ workspaces: true, roles: false, http: [], blobs: false, registry: false }),
    ['Use the role’s workspace'],
  );
});

test('marks running any program, writing roles and skills and managing plugins as high risk', () => {
  assert.deepEqual(accessLines({ process: true, roles: true, skills: true, registry: true }), [
    { text: 'Run any program on the server', risk: true },
    { text: 'Read and write roles', risk: true },
    { text: 'Read and write skills', risk: true },
    { text: 'Manage plugins and providers, with full control of Fleet', risk: true },
  ]);
  assert.deepEqual(accessLines({ skills: 'read' }), [{ text: 'Read skills' }]);
  assert.deepEqual(accessLines({ skills: false }), []);
});

test('spells out each allowed command', () => {
  assert.deepEqual(
    texts({
      process: [
        { program: 'npx', args: ['-y', '@example/server'] },
        {
          program: 'node',
          args: ['server.js', 'two words'],
          cwd: '/srv/example',
          env: ['EXAMPLE_API_KEY', 'DEBUG'],
          inherit_env: true,
        },
      ],
    }),
    [
      'Run: npx -y @example/server',
      'Run: node server.js "two words" (in /srv/example, setting EXAMPLE_API_KEY, DEBUG, with Fleet’s environment)',
    ],
  );
  assert.deepEqual(texts({ process: [] }), []);
  assert.notEqual(
    texts({ process: [{ program: 'show', args: ['in', 'data'] }] })[0],
    texts({ process: [{ program: 'show', cwd: 'data' }] })[0],
  );
  assert.deepEqual(texts({ process: [{ program: 'show', args: null }] }), [
    'process: {"program":"show","args":null}',
  ]);
});

test('shows unknown capabilities by name', () => {
  assert.deepEqual(texts({ gpu: true, quota: { hours: 2 }, roles: 'admin', off: false }), [
    'gpu: true',
    'quota: {"hours":2}',
    'roles: "admin"',
  ]);
});

test('lists added and removed access', () => {
  const { added, removed } = accessChanges(
    { blobs: true, http: ['https://a.example.com'], process: false },
    { blobs: true, http: ['https://b.example.com'], process: true },
  );
  assert.deepEqual(
    added.map((line) => line.text),
    ['Send requests to https://b.example.com', 'Run any program on the server'],
  );
  assert.deepEqual(
    removed.map((line) => line.text),
    ['Send requests to https://a.example.com'],
  );
  assert.deepEqual(accessChanges({ blobs: true }, { blobs: true, http: [] }), {
    added: [],
    removed: [],
  });
  assert.deepEqual(accessChanges({ registry: 'read' }, { registry: true }), {
    added: [{ text: 'Manage plugins and providers, with full control of Fleet', risk: true }],
    removed: [{ text: 'View plugins and providers' }],
  });
  assert.deepEqual(accessChanges({ registry: true }, { registry: false }), {
    added: [],
    removed: [{ text: 'Manage plugins and providers, with full control of Fleet', risk: true }],
  });
});

const requirements = {
  blobs: true,
  http: ['https://api.example.com'],
  filesystem: [
    { guest_path: '/state', read_only: false },
    { guest_path: '/cache', read_only: true },
  ],
  process: false,
  workers: false,
  credentials: true,
  workspaces: true,
  roles: false,
  agents: false,
  tool_calls: false,
};

test('fills in requirements with chosen directories and workspace providers', () => {
  assert.deepEqual(
    grant(requirements, { mounts: { '/state': '/srv/state' }, workspaces: ['sandbox'] }),
    {
      blobs: true,
      http: ['https://api.example.com'],
      filesystem: [
        { host_path: '/srv/state', guest_path: '/state', read_only: false },
        { guest_path: '/cache', read_only: true },
      ],
      credentials: true,
      workspaces: ['sandbox'],
    },
  );
  assert.deepEqual(grant({ ...requirements, workspaces: false }, { workspaces: ['sandbox'] }), {
    blobs: true,
    http: ['https://api.example.com'],
    filesystem: [
      { guest_path: '/state', read_only: false },
      { guest_path: '/cache', read_only: true },
    ],
    credentials: true,
  });
  assert.deepEqual(grant(), {});
});

test('applies changed choices to edited capabilities', () => {
  const edited = { http: ['https://other.example.com'], filesystem: [{ guest_path: '/state' }] };
  assert.deepEqual(applyChoices(edited, { mounts: { '/state': 'data' }, workspaces: ['a'] }), {
    http: ['https://other.example.com'],
    filesystem: [{ host_path: 'data', guest_path: '/state' }],
    workspaces: ['a'],
  });
  assert.deepEqual(
    applyChoices(
      { filesystem: [{ host_path: 'data', guest_path: '/state' }] },
      {
        mounts: { '/state': '' },
      },
    ),
    { filesystem: [{ guest_path: '/state' }] },
  );
});

test('an upgrade keeps the directories and workspace providers a provider was given', () => {
  const current = {
    filesystem: [{ host_path: '/srv/state', guest_path: '/state', read_only: true }],
    workspaces: ['sandbox', 'agents'],
    http: ['https://old.example.com'],
  };
  assert.deepEqual(bindings(current), {
    mounts: { '/state': '/srv/state' },
    workspaces: ['sandbox', 'agents'],
  });
  assert.deepEqual(grant(requirements, bindings(current)), {
    blobs: true,
    http: ['https://api.example.com'],
    filesystem: [
      { host_path: '/srv/state', guest_path: '/state', read_only: false },
      { guest_path: '/cache', read_only: true },
    ],
    credentials: true,
    workspaces: ['sandbox', 'agents'],
  });
});

test('a request for its own workspace never supplies a target or borrows role access', () => {
  const own = { own: 'dev:default', review: 'a-7' };
  const requirements = { workspaces: 'own' };
  const stored = { plugin: 'model', capabilities: { workspaces: own } };
  assert.deepEqual(grant(requirements, bindings(stored.capabilities)), {});
  assert.deepEqual(grant(requirements, { workspaces: ['dev'] }), {});
  assert.deepEqual(grant({ workspaces: own }), {});
  assert.deepEqual(grant({ workspaces: true }, { own }), {});
  assert.deepEqual(grant(requirements, { own }), stored.capabilities);
  assert.deepEqual(applyChoices(stored.capabilities, { own: null }), {});
  assert.equal(changesGrant({ proposed: requirements }, stored), true);
  assert.deepEqual(accessLines(stored.capabilities), [
    { text: 'Run any command in this provider’s own workspace on dev:default', risk: true },
  ]);
});

test('JSON cannot substitute another workspace, stale approval, or a role grant', () => {
  const target = { own: 'dev:default', review: 'a-7' };
  const choice = { ...target, account: 'Team', plugin: 'machines' };
  const review = { requirements: { workspaces: 'own' }, workspace_choices: [choice] };
  assert.equal(workspaceChoice(review, {}), null);
  assert.equal(workspaceChoice(review, { workspaces: target }), choice);
  for (const workspaces of [true, 'own', ['dev'], { ...target, review: 'old' },
    { ...target, own: 'other:default' }, { ...target, id: '22' }])
    assert.throws(() => workspaceChoice(review, { workspaces }), /review/);
  assert.throws(() => workspaceChoice({}, { workspaces: target }), /review/);
  assert.throws(() => workspaceChoice({ requirements: { workspaces: true } }, { workspaces: target }), /review/);
});

test('leaves untouched and emptied secrets out of the config', () => {
  const schema = {
    type: 'object',
    properties: { api_key: { type: 'integer', writeOnly: true }, base_url: { type: 'string' } },
  };
  const field = (name, value, empty = value === '') => ({
    name,
    empty,
    read() {
      if (name === 'api_key' && value === '') throw new Error('Enter a number.');
      return value;
    },
  });
  assert.deepEqual(configBody(schema, [field('api_key', undefined), field('base_url', '')]), {
    base_url: '',
  });
  assert.deepEqual(configBody(schema, [field('api_key', ''), field('base_url', 'https://a')]), {
    base_url: 'https://a',
  });
  assert.deepEqual(configBody(schema, [field('api_key', 42), field('constructor', 1)]), {
    api_key: 42,
    constructor: 1,
  });
});

test('sends a secret marked for removal as null, and otherwise keeps or replaces it', () => {
  const schema = {
    type: 'object',
    properties: { api_key: { type: 'string', writeOnly: true }, base_url: { type: 'string' } },
  };
  const base = { name: 'base_url', empty: false, read: () => 'https://a' };
  // Untouched fields read as undefined. A field marked for removal is disabled and never read.
  const secret = (value, removed) => ({
    name: 'api_key',
    empty: !value,
    ...(removed !== undefined && { removed }),
    read() {
      if (removed) throw new Error('Read a removed secret.');
      return value;
    },
  });
  const body = (field) => configBody(schema, [field, base]);
  assert.deepEqual(body(secret(undefined, false)), { base_url: 'https://a' });
  assert.deepEqual(body(secret('new', false)), { api_key: 'new', base_url: 'https://a' });
  assert.deepEqual(body(secret('new', true)), { api_key: null, base_url: 'https://a' });
  assert.deepEqual(body(secret(undefined, true)), { api_key: null, base_url: 'https://a' });
  // Adding a provider offers no removal.
  assert.deepEqual(body(secret(undefined)), { base_url: 'https://a' });
  assert.deepEqual(configBody(schema, [{ ...base, removed: true }]), { base_url: 'https://a' });
});

test('offers to update a provider whose access an upgrade changes, even if its config is hidden', () => {
  const stored = {
    name: 'work',
    version: '5',
    plugin: 'custom',
    capabilities: { blobs: true, workspaces: ['a'] },
  };
  const proposed = { blobs: true, http: ['https://api.example.com'], workspaces: true };
  assert.equal(changesGrant({ name: 'work', proposed }, stored), true);
  assert.equal(
    changesGrant({ name: 'work', proposed }, { ...stored, config: { api_key: 'secret' } }),
    true,
  );
  assert.equal(
    changesGrant({ name: 'work', proposed: { blobs: true, workspaces: true } }, stored),
    false,
  );
  assert.equal(
    changesGrant({ name: 'work', proposed: { workspaces: true } }, { ...stored, capabilities: {} }),
    true,
  );
  assert.equal(changesGrant({ name: 'work', error: 'Bad config', proposed }, stored), false);
  assert.equal(changesGrant({ name: 'work' }, stored), false);
  assert.equal(changesGrant({ name: 'work', proposed }, undefined), false);
});

test('a provider Fleet cannot read uses no plugin and is left out of upgrades', () => {
  const unreadable = { name: 'old', version: '3', status: 'failed', error: 'Not valid' };
  const failed = { name: 'user', version: '4', plugin: 'custom', status: 'failed', error: 'Bad' };
  assert.equal(readable(unreadable), false);
  assert.equal(readable(failed), true);
  assert.equal(pluginInUse('custom', [unreadable]), false);
  assert.equal(pluginInUse('custom', [unreadable, failed]), true);
  assert.equal(changesGrant({ name: 'old', proposed: { blobs: true } }, unreadable), false);
});

test('an upgrade replaces only the chosen providers, with their listed version and no config', () => {
  const providers = [
    { name: 'work', version: '5', config: { api_key: 'secret' }, capabilities: {} },
    { name: 'home', version: '2', capabilities: {} },
    { name: 'other', version: '9', config: {}, capabilities: {} },
  ];
  const chosen = new Map([
    ['work', { blobs: true }],
    ['home', { http: ['https://api.example.com'] }],
  ]);
  assert.deepEqual(replacements(providers, chosen), {
    work: { version: '5', capabilities: { blobs: true } },
    home: { version: '2', capabilities: { http: ['https://api.example.com'] } },
  });
  assert.deepEqual(replacements(providers, new Map()), {});
});

test('groups providers under their plugin, used plugins first and unreadable providers last', () => {
  const plugins = [
    { name: 'tasks', source: 'installed' },
    { name: 'openai', source: 'bundled' },
    { name: 'mcp', source: 'installed', status: 'failed', error: 'Shadowed' },
    { name: 'mcp', source: 'bundled' },
    { name: 'agents', source: 'bundled' },
  ];
  const providers = [
    { name: 'linear', plugin: 'mcp' },
    { name: 'old', status: 'failed' },
    { name: 'fastmail', plugin: 'mcp' },
    { name: 'openai', plugin: 'openai' },
    { name: 'lost', plugin: 'removed' },
  ];
  const groups = providerGroups(providers, plugins);
  assert.deepEqual(
    groups.map(({ name, providers }) => [name, providers.map((provider) => provider.name)]),
    [
      ['mcp', ['fastmail', 'linear']],
      ['openai', ['openai']],
      ['removed', ['lost']],
      ['agents', []],
      ['tasks', []],
      [null, ['old']],
    ],
  );
  assert.deepEqual(
    groups[0].plugins.map((plugin) => plugin.source),
    ['bundled', 'installed'],
  );
  assert.deepEqual(
    providerGroups(providers.slice(0, 2)).map((group) => group.name),
    ['mcp', null],
  );
});

test('says whether a provider failed, needs a sign-in or who it is signed in as', () => {
  const key = { name: 'key', title: 'Save key', kind: 'api_key' };
  const oauth = { name: 'oauth', title: 'Sign in', kind: 'oauth' };
  const provider = { name: 'linear', plugin: 'mcp', status: 'loaded' };
  const status = (connections, entry = provider) =>
    providerStatus(
      entry,
      connections.map((connection) => ({ provider: 'linear', ...connection })),
    );
  assert.deepEqual(status([], { ...provider, status: 'failed' }), {
    text: 'Failed to load',
    attention: 'failed',
  });
  assert.deepEqual(status([]), { text: '' });
  assert.deepEqual(status([{ connected: false, methods: [oauth] }]), {
    text: 'Not signed in',
    attention: 'sign-in',
  });
  assert.deepEqual(status([{ connected: true, requested_scopes: ['write'], methods: [oauth] }]), {
    text: 'Asks for more access',
    attention: 'sign-in',
  });
  assert.deepEqual(status([{ connected: true, email: 'a@example.com', methods: [oauth] }]), {
    text: 'Signed in as a@example.com',
  });
  assert.deepEqual(status([{ connected: true, methods: [key] }]), { text: 'Connected' });
  assert.deepEqual(status([{ connected: false, methods: [{ ...oauth, available: false }] }]), {
    text: 'Not connected',
  });
  assert.deepEqual(
    status([
      {
        connected: true,
        requested_scopes: ['write'],
        methods: [{ ...oauth, available: false }],
      },
    ]),
    { text: 'Asks for more access', attention: 'sign-in' },
  );
  assert.deepEqual(
    status([
      { title: 'Mail', connected: true, methods: [key] },
      { title: 'Calendar', connected: false, methods: [key] },
    ]),
    { text: 'Calendar: Not signed in', attention: 'sign-in' },
  );
  assert.deepEqual(
    status([
      { title: 'Mail', connected: true, methods: [key] },
      { title: 'Calendar', connected: true, methods: [key] },
    ]),
    { text: '2 connected' },
  );
  assert.deepEqual(status([{ provider: 'other', connected: false, methods: [key] }]), {
    text: '',
  });
});

test('reads providers pages from the location hash', () => {
  assert.deepEqual(providerRoute('#providers'), { page: 'list' });
  assert.deepEqual(providerRoute('#providers/work%20mail'), {
    page: 'provider',
    name: 'work mail',
  });
  assert.deepEqual(providerRoute('#providers/linear/edit'), { page: 'edit', name: 'linear' });
  assert.deepEqual(providerRoute('#new-provider'), { page: 'new', plugin: undefined });
  assert.deepEqual(providerRoute('#new-provider/mcp'), { page: 'new', plugin: 'mcp' });
  assert.deepEqual(providerRoute('#plugins/mcp'), { page: 'plugin', name: 'mcp' });
  assert.deepEqual(providerRoute('#plugins/mcp/upgrade'), { page: 'upgrade', name: 'mcp' });
  assert.deepEqual(providerRoute('#new-plugin'), { page: 'install' });
  assert.deepEqual(providerRoute('#providers/%E0'), { page: 'provider', name: '%E0' });
  assert.equal(providerRoute('#roles'), null);
  assert.equal(providerRoute('#providers/a/b'), null);
});

test('compares grants by what they allow', () => {
  assert.equal(
    sameGrant(
      { blobs: true, http: [], process: false, workspaces: ['a'] },
      { workspaces: ['a'], blobs: true },
    ),
    true,
  );
  assert.equal(
    sameGrant(
      { process: [{ program: 'show', args: ['in', 'data'] }] },
      { process: [{ program: 'show', cwd: 'data' }] },
    ),
    false,
  );
});

test('finds mounts without a server directory', () => {
  assert.deepEqual(
    missingMounts({
      filesystem: [
        { host_path: 'data', guest_path: '/data' },
        { guest_path: '/state', read_only: false },
        { host_path: '', guest_path: '/cache' },
      ],
    }),
    ['/state', '/cache'],
  );
  assert.deepEqual(missingMounts({}), []);
});

test('checks names and capabilities JSON', () => {
  assert.equal(validName('work_2-a'), true);
  assert.equal(validName('work space'), false);
  assert.equal(validName('café'), false);
  assert.deepEqual(parseCapabilities(''), {});
  assert.throws(() => parseCapabilities('[]'), /must be a JSON object/);
  assert.throws(() => parseCapabilities('{'), /not valid JSON/);
});

test('creates, replaces and deletes providers with preconditions', async (context) => {
  const requests = server(context, () => new Response(null, { status: 204 }));
  const provider = { plugin: 'models', config: { base_url: 'https://a' }, capabilities: {} };

  await saveProvider('work', provider);
  await saveProvider('work', provider, '7');
  await deleteProvider('work', '8');

  assert.deepEqual(
    requests.map(({ url, method, headers, body }) => ({ url, method, headers, body })),
    [
      {
        url: '/api/providers/work',
        method: 'PUT',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'if-none-match': '*',
        },
        body: provider,
      },
      {
        url: '/api/providers/work',
        method: 'PUT',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'if-match': '"7"',
        },
        body: provider,
      },
      {
        url: '/api/providers/work',
        method: 'DELETE',
        headers: { accept: 'application/json', 'if-match': '"8"' },
        body: undefined,
      },
    ],
  );
});

test('installs, upgrades and removes plugins with preconditions', async (context) => {
  const requests = server(context, () => new Response(null, { status: 204 }));
  const url = 'oci://ghcr.io/owner/custom@sha256:abc';
  const replacement = { version: '5', capabilities: { blobs: true } };

  await installPlugin('custom', { url, sha256: 'one', updates: new Map() });
  await upgradePlugin('custom', { url, sha256: 'two', providers: {} }, '3');
  await upgradePlugin('custom', { url, sha256: 'two', providers: { work: replacement } }, '3');
  await removePlugin('custom', '4');

  assert.deepEqual(
    requests.map(({ method, headers, body }) => [
      method,
      headers['if-match'] ?? headers['if-none-match'],
      body,
    ]),
    [
      ['PUT', '*', { url, sha256: 'one' }],
      ['PUT', '"3"', { url, sha256: 'two' }],
      ['PUT', '"3"', { url, sha256: 'two', providers: { work: replacement } }],
      ['DELETE', '"4"', undefined],
    ],
  );
  assert.ok(requests.every((request) => request.url === '/api/plugins/custom'));
});

test('an upgrade fails with Fleet’s message when a provider changed', async (context) => {
  server(context, () =>
    Response.json(
      { error: { code: 'precondition_failed', message: 'Provider work changed' } },
      { status: 412 },
    ),
  );
  await assert.rejects(
    upgradePlugin(
      'custom',
      { url: 'https://example.com/a.wasm', sha256: 'two', providers: { work: { version: '4' } } },
      '3',
    ),
    { status: 412, message: 'Provider work changed' },
  );
});

test('previews send their bodies and return the result', async (context) => {
  const requests = server(context, (url) =>
    Response.json(url.endsWith('/plugin-previews') ? { sha256: 'abc', imports: [] } : {}),
  );

  assert.deepEqual(await previewProvider({ plugin: 'models', config: {}, name: 'work' }), {});
  assert.deepEqual(await previewPlugin({ url: 'https://example.com/a.wasm' }), {
    sha256: 'abc',
    imports: [],
  });
  assert.deepEqual(
    requests.map(({ url, method, body }) => [url, method, body]),
    [
      ['/api/provider-previews', 'POST', { plugin: 'models', config: {}, name: 'work' }],
      ['/api/plugin-previews', 'POST', { url: 'https://example.com/a.wasm' }],
    ],
  );
});

function loads() {
  const pending = [];
  return {
    pending,
    load() {
      const { promise, resolve, reject } = Promise.withResolvers();
      pending.push({ resolve, reject });
      return promise;
    },
  };
}

const settle = () => new Promise(setImmediate);

test('ignores a list that arrives after a newer one', async () => {
  const { pending, load } = loads();
  const shown = [];
  const refresh = latest(load, (lists) => shown.push(lists));
  const older = refresh();
  const newer = refresh();
  pending[1].resolve('new');
  await newer;
  pending[0].resolve('old');
  await older;
  assert.deepEqual(shown, ['new']);
});

test('a refresh overtaken by a newer one continues with the newest list', async () => {
  const { pending, load } = loads();
  const shown = [];
  const refresh = latest(load, (lists) => shown.push(lists));
  const older = refresh().then(() => shown.at(-1));
  const failed = refresh().then(() => shown.at(-1));
  const newer = refresh().then(() => shown.at(-1));
  pending[1].reject(new Error('Unavailable'));
  await settle();
  assert.deepEqual(shown, []);
  pending[2].resolve('new');
  assert.deepEqual(await Promise.all([older, failed, newer]), ['new', 'new', 'new']);
  pending[0].resolve('old');
  await settle();
  assert.deepEqual(shown, ['new']);

  const newest = refresh();
  pending[3].reject(new Error('Unavailable'));
  await assert.rejects(newest, /Unavailable/);
});

function control(key, { localName = 'input', value = '' } = {}) {
  return {
    localName,
    dataset: { key },
    value,
    focused: null,
    selection: null,
    selectionStart: localName === 'input' ? value.length : undefined,
    selectionEnd: localName === 'input' ? value.length : undefined,
    selectionDirection: localName === 'input' ? 'none' : undefined,
    focus(options) {
      this.focused = options;
    },
    setSelectionRange(...range) {
      this.selection = range;
    },
  };
}

test('a redraw keeps entered text, focus and caret for the same keys and drops the rest', () => {
  const typing = { ...control('api-key:a', { value: 'sk-12' }), selectionStart: 2 };
  const restore = keepInput(
    [typing, control('api-key:b', { value: 'sk-9' }), control('api-key:c', { value: 'sk-0' })],
    typing,
  );
  const redrawn = [control('api-key:a'), control('api-key:b'), control('api-key:d')];
  restore(redrawn);
  assert.deepEqual(
    redrawn.map(({ value, focused, selection }) => ({ value, focused, selection })),
    [
      { value: 'sk-12', focused: { preventScroll: true }, selection: [2, 5, 'none'] },
      { value: 'sk-9', focused: null, selection: null },
      { value: '', focused: null, selection: null },
    ],
  );
});

test('a redraw returns focus to a redrawn button and leaves controls that stayed alone', () => {
  const button = control('sign-out:a', { localName: 'button' });
  const redrawn = control('sign-out:a', { localName: 'button' });
  keepInput([button], button)([redrawn]);
  assert.deepEqual([redrawn.focused, redrawn.selection], [{ preventScroll: true }, null]);

  const stayed = control('add-provider', { localName: 'button' });
  keepInput([stayed], stayed)([stayed]);
  assert.equal(stayed.focused, null);

  const gone = control('api-key:a', { value: 'sk-1' });
  const other = control('api-key:b');
  keepInput([gone], gone)([other]);
  assert.deepEqual([other.value, other.focused], ['', null]);
});

test('hides management when Fleet has no plugins endpoint', async (context) => {
  server(context, () =>
    Response.json({ error: { code: 'not_found', message: 'Not found' } }, { status: 404 }),
  );
  assert.equal(await listPlugins(), null);
});

test('reports other failures to list plugins', async (context) => {
  server(context, () =>
    Response.json({ error: { code: 'internal', message: 'Store unavailable' } }, { status: 500 }),
  );
  await assert.rejects(listPlugins(), /Store unavailable/);
});
