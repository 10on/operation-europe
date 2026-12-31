// A small checker for the part of JSON Schema used by data/campaign.schema.json. An unknown keyword is an error, not a silent pass.
type Schema = { [key: string]: any };

const KNOWN = new Set(["$schema", "$defs", "title", "$ref", "const", "enum", "type", "minimum", "maximum", "minLength", "pattern",
  "minItems", "maxItems", "items", "required", "properties", "additionalProperties"]);

const typeOf = (v: unknown) => v === null ? "null" : Array.isArray(v) ? "array" : typeof v;

/** Messages of the form "/cities/3/x: ..."; empty when the value fits. */
export function check(schema: Schema, value: any, root: Schema = schema, path = ""): string[] {
  for (const key of Object.keys(schema)) if (!KNOWN.has(key)) throw new Error(`schema keyword ${key} is not supported`);
  if (schema.$ref) return check(root.$defs[schema.$ref.replace("#/$defs/", "")], value, root, path);
  const at = path || "/", errors: string[] = [], type = typeOf(value);
  if ("const" in schema && value !== schema.const) return [`${at}: must be ${JSON.stringify(schema.const)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: ${JSON.stringify(value)} is not one of ${schema.enum.join(", ")}`];
  if (schema.type && !(schema.type === "integer" ? Number.isInteger(value) : schema.type === type)) return [`${at}: must be ${schema.type}, is ${type}`];
  if (type === "number") {
    if (value < schema.minimum) errors.push(`${at}: ${value} is less than ${schema.minimum}`);
    if (value > schema.maximum) errors.push(`${at}: ${value} is more than ${schema.maximum}`);
  } else if (type === "string") {
    if (value.length < schema.minLength) errors.push(`${at}: is empty`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  } else if (type === "array") {
    if (value.length < schema.minItems) errors.push(`${at}: ${value.length} items, at least ${schema.minItems} needed`);
    if (value.length > schema.maxItems) errors.push(`${at}: ${value.length} items, at most ${schema.maxItems} allowed`);
    if (schema.items) value.forEach((v: any, i: number) => errors.push(...check(schema.items, v, root, `${path}/${i}`)));
  } else if (type === "object") {
    for (const k of schema.required ?? []) if (!Object.hasOwn(value, k)) errors.push(`${at}: ${k} is missing`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && Object.hasOwn(schema.properties, k)) errors.push(...check(schema.properties[k], v, root, `${path}/${k}`));
      else if (schema.additionalProperties === false) errors.push(`${at}: ${k} is not expected`);
    }
  }
  return errors;
}
