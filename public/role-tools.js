import { request } from './api.js';

export function splitName(name) {
  const colon = name.indexOf(':');
  if (colon < 1 || colon === name.length - 1) return null;
  return { provider: name.slice(0, colon), item: name.slice(colon + 1) };
}

export function providerTools(signal) {
  const lists = new Map();
  return (provider) => {
    if (!lists.has(provider))
      lists.set(
        provider,
        request(`/providers/${encodeURIComponent(provider)}/tools`, { signal }).then(
          ({ data }) => data,
        ),
      );
    return lists.get(provider);
  };
}

export async function lookUpTools(load, kind, name) {
  const parts = splitName(name);
  if (!parts) return { status: 'unsupported' };
  let list;
  try {
    list = await load(parts.provider);
  } catch (error) {
    if (error.status !== 404) return { status: 'failed' };
    if (error.code !== 'provider_not_found') return { status: 'unsupported' };
    return { status: 'unknown', provider: parts.provider };
  }
  const tools = new Map(list.tools.map((tool) => [tool.name, tool]));
  if (kind === 'tool') {
    const tool = tools.get(parts.item);
    return tool ? { status: 'listed', tool } : { status: 'missing' };
  }
  const toolkit = list.toolkits.find((toolkit) => toolkit.name === parts.item);
  if (!toolkit) return { status: 'missing' };
  return {
    status: 'listed',
    tools: Object.entries(toolkit.tools).map(([alias, name]) => ({
      alias,
      name,
      summary: summary(tools.get(name)),
    })),
  };
}

function summary(tool) {
  if (tool?.title) return tool.title;
  return (
    tool?.description
      ?.split('\n')
      .map((line) => line.trim())
      .find(Boolean) || ''
  );
}
