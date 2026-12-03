export function targetPath(target) {
  const base = {
    model: ['model'],
    tool: ['tools', target.tool],
    toolkit: ['toolkits', target.toolkit],
    workspace: ['workspace'],
  }[target.type];
  return [...(base || [target.type]), ...target.path].join('.');
}

export function targetValue(role, target) {
  const root = {
    model: role.model?.config,
    tool: role.tools?.[target.tool]?.config,
    toolkit: role.toolkits?.[target.toolkit]?.config,
    workspace: role.workspace,
  }[target.type];
  return target.path.reduce((value, key) => (isObject(value) ? value[key] : undefined), root);
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
