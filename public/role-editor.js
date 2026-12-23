import { request, prepareWrite, write } from './api.js';
import { oneLine } from './titles.js';

const fieldKeys = ['name', 'version', 'title', 'description', 'hidden', 'system_prompt'];

const record = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
// Fleet does not describe what a provider's item is configured with, so that stays JSON.
const config = {
  type: 'object',
  title: 'Configuration',
  description: 'What the provider is given for it, as a JSON object.',
};
const selection = (title, item) =>
  record(
    {
      name: { type: 'string', title, description: `A provider and its ${item}, as provider:${item}.` },
      hidden: {
        type: 'boolean',
        title: 'Hidden',
        description: 'Not offered to the model. Other tools of the role can still call it.',
      },
      config,
    },
    ['name'],
  );
const target = record(
  {
    type: {
      title: 'Sets',
      oneOf: [
        { const: 'model', title: 'The model’s configuration' },
        { const: 'tool', title: 'A tool’s configuration' },
        { const: 'toolkit', title: 'A toolkit’s configuration' },
        { const: 'workspace', title: 'The workspace' },
      ],
    },
    tool: { type: 'string', title: 'Tool', description: 'The tool’s alias, when it sets a tool.' },
    toolkit: {
      type: 'string',
      title: 'Toolkit',
      description: 'The toolkit’s alias, when it sets a toolkit.',
    },
    path: {
      type: 'array',
      items: { type: 'string' },
      title: 'Path',
      description: 'The keys that lead to the value, one to a line.',
    },
  },
  ['type', 'path'],
);

/**
 * A role's settings as Fleet accepts them, described so the editor can give each a field. Fleet
 * rejects fields it does not know, so each object takes only what is named here.
 */
export const settingsSchema = record(
  {
    model: {
      title: 'Model',
      ...record(
        {
          name: {
            type: 'string',
            title: 'Name',
            description: 'A provider and its model, as provider:model.',
          },
          config,
        },
        ['name'],
      ),
    },
    tools: {
      type: 'object',
      title: 'Tools',
      description: 'Each tool by the alias the model calls it by.',
      additionalProperties: selection('Tool', 'tool'),
    },
    toolkits: {
      type: 'object',
      title: 'Toolkits',
      description: 'Each toolkit by its alias, which comes before its tools’ names.',
      additionalProperties: selection('Toolkit', 'toolkit'),
    },
    workspace: {
      title: 'Workspace',
      description: 'Where the role’s tools work.',
      ...record(
        {
          name: {
            type: 'string',
            title: 'Name',
            description: 'A provider and its workspace, as provider:workspace.',
          },
          id: {
            type: 'string',
            title: 'ID',
            pattern: '[0-9]{1,39}',
            description: 'The number of an environment to share. Without one, each agent has its own.',
          },
          config,
        },
        ['name'],
      ),
    },
    parameters: {
      type: 'object',
      title: 'Parameters',
      description: 'Values a new agent can be given, each by its name.',
      additionalProperties: record(
        {
          title: { type: 'string', title: 'Title' },
          description: { type: 'string', title: 'Description', contentMediaType: 'text/plain' },
          target: { title: 'Target', ...target },
          schema: { title: 'Schema', description: 'A JSON Schema for the value.' },
        },
        ['target'],
      ),
    },
    compaction: {
      title: 'Compaction',
      ...record({
        threshold: {
          type: 'integer',
          minimum: 0,
          maximum: 4294967295,
          title: 'Threshold',
          description: 'The tokens of context at which it is compacted.',
        },
        instructions: { type: 'string', title: 'Instructions', contentMediaType: 'text/plain' },
      }),
    },
  },
  ['model'],
);

/** Only roles can supply an environment ID or use a resolver. */
export function workspaceSchema(workspace, role) {
  const { name, id, config } = settingsSchema.properties.workspace.properties;
  const schema = workspace?.extensions?.['fleet.schema'];
  const fields = schema?.type === 'object' ? { title: 'Configuration', ...schema } : config;
  // Role parameters can supply required fields when the role is used.
  if (role && fields !== config) delete fields.required;
  return {
    type: 'object',
    properties: {
      ...(!workspace && { name }),
      ...(role && { id }),
      config: fields,
    },
    required: [!workspace && 'name', fields.required?.length && 'config'].filter(Boolean),
    additionalProperties: false,
  };
}

/**
 * Settings read from the editor's fields, made fit to send. A parameter's target names a tool
 * only when it sets a tool, and a toolkit only when it sets a toolkit, whatever was typed in the
 * other. A role must name its model, and such a target its tool or toolkit.
 */
export function fieldSettings(settings) {
  if (!settings.model?.name) throw new Error('Model: Name: Enter a value.');
  const parameters = Object.entries(settings.parameters || {}).map(([name, parameter]) => {
    const { type, path, [type]: alias } = parameter.target;
    const aliased = type === 'tool' || type === 'toolkit';
    if (aliased && !alias) throw new Error(`Parameters ${name}: Target: Enter the ${type} it sets.`);
    return [name, { ...parameter, target: { type, ...(aliased && { [type]: alias }), path } }];
  });
  return { ...settings, ...(settings.parameters && { parameters: Object.fromEntries(parameters) }) };
}

/** A value with its objects' keys in order, so equal settings compare equal as text. */
function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, ordered(value[key])]),
  );
}

function sameSettings(a, b) {
  try {
    return JSON.stringify(ordered(JSON.parse(a))) === JSON.stringify(ordered(JSON.parse(b)));
  } catch {
    return a === b;
  }
}

export function roleFields(role = { model: { name: '' } }) {
  const {
    name = '',
    version,
    title = '',
    description = '',
    hidden = false,
    system_prompt = '',
    ...settings
  } = role;
  return {
    name,
    title,
    description,
    hidden,
    system_prompt,
    settings: JSON.stringify(settings, null, 2),
  };
}

export function roleDefinition(fields) {
  let settings;
  try {
    settings = JSON.parse(fields.settings);
  } catch (error) {
    throw new Error(`Settings are not valid JSON. ${error.message}`);
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    throw new Error('Settings must be a JSON object.');
  const field = fieldKeys.find((key) => key in settings);
  if (field) throw new Error(`Remove “${field}” from settings.`);
  const title = oneLine(fields.title);
  const description = fields.description.trim();
  return {
    ...(title && { title }),
    ...(description && { description }),
    ...(fields.hidden && { hidden: true }),
    ...settings,
    system_prompt: fields.system_prompt,
  };
}

/**
 * What a role page says when its role, or the list, did not load. A role that does not exist
 * cannot be loaded or edited, so it is missing rather than retried.
 */
export function roleLoadError(name, error) {
  if (!name) return { message: 'Could not load roles.', detail: error.message, missing: false };
  if (error.status === 404)
    return { message: `The role ${name} could not be found.`, detail: '', missing: true };
  return { message: 'This role could not be loaded.', detail: error.message, missing: false };
}

export class RoleEdit {
  operation = null;
  deletion = null;
  conflict = false;
  saving = false;
  deleting = false;

  constructor(role, draft) {
    this.name = role?.name;
    this.version = draft ? draft.version : role?.version;
    this.deleteVersion = role?.version;
    this.initial = roleFields(role);
    this.fields = draft ? { ...this.initial, ...draft.fields } : { ...this.initial };
  }

  get key() {
    return this.name || '';
  }

  /** Whether anything differs from the role as loaded. The fields may reorder its settings. */
  get changed() {
    const { settings, ...fields } = this.fields;
    const { settings: loaded, ...initial } = this.initial;
    return JSON.stringify(fields) !== JSON.stringify(initial) || !sameSettings(settings, loaded);
  }

  get draft() {
    return { fields: this.fields, version: this.version };
  }

  async save() {
    if (this.conflict) throw new Error('Load the current role before saving again.');
    const name = this.name || this.fields.name.trim();
    if (!this.operation) {
      if (!name) throw new Error('Enter a role name.');
      if (!/^[\w-]+$/.test(name))
        throw new Error('Role names may contain only ASCII letters, digits, - and _.');
      this.operation = prepareWrite(
        `/roles/${encodeURIComponent(name)}`,
        roleDefinition(this.fields),
        this.name ? { method: 'PUT', version: this.version } : { method: 'PUT', create: true },
      );
    }
    try {
      await write(this.operation);
      this.operation = null;
      return name;
    } catch (error) {
      if (error.status && error.status < 500) {
        this.operation = null;
        this.conflict = error.status === 412 && !!this.name;
      }
      // On an uncertain result, keep the exact key, payload and precondition.
      throw error;
    }
  }

  async delete() {
    const path = `/roles/${encodeURIComponent(this.name)}`;
    this.deletion ??= prepareWrite(path, undefined, {
      method: 'DELETE',
      version: this.deleteVersion,
    });
    try {
      await write(this.deletion);
      this.deletion = null;
    } catch (error) {
      // On an uncertain result, keep the exact key and precondition.
      if (!error.status || error.status >= 500) throw error;
      this.deletion = null;
      if (error.status !== 412) throw error;
      let response;
      try {
        response = await request(path, { signal: AbortSignal.timeout(15_000) });
      } catch (current) {
        if (current.status === 404) return;
        throw new Error('Could not check the current role. Try again.', { cause: current });
      }
      // Only the deletion moves to the current version. The draft still saves against its own.
      this.deleteVersion = response.data.version;
      throw error;
    }
  }

  async refresh() {
    const response = await request(`/roles/${encodeURIComponent(this.name)}`, {
      signal: AbortSignal.timeout(15_000),
    });
    this.version = response.data.version;
    this.conflict = false;
    // Keep the draft; refreshing a conflict is not permission to overwrite it.
    return response;
  }
}
