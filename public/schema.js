/**
 * The one type a schema allows besides null. Optional values are often declared as
 * `["integer", "null"]`, and should get the control of their type rather than a JSON field.
 */
export function valueType(schema) {
  const types = [schema.type].flat().filter((type) => type !== undefined);
  const present = types.filter((type) => type !== 'null');
  return { type: present.length === 1 ? present[0] : undefined, nullable: types.includes('null') };
}
