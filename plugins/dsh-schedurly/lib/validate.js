/**
 * Validation for raw JSON-Schema tools. DSH validates arguments only for tools
 * built with `defineTool`; a raw `ctx.tools.register()` definition owns its
 * input checks. The schemas here use only the subset DSH accepts: type,
 * properties, required, additionalProperties, items, enum, const and
 * annotations.
 */

const SUPPORTED_KEYWORDS = new Set([
  'type', 'oneOf', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const',
  'description', 'title', 'default', 'examples',
])

/** Thrown for invalid tool arguments; the message is shown to the model. */
export class ToolInputError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ToolInputError'
    this.code = 'INVALID_ARGUMENTS'
  }
}

function typeOf(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (Number.isInteger(value)) return 'integer'
  return typeof value
}

function matchesType(value, type) {
  const actual = typeOf(value)
  if (type === 'number') return actual === 'number' || actual === 'integer'
  return actual === type
}

/** List keywords outside the DSH subset, for tests and authoring. */
export function unsupportedKeywords(schema, path = '$') {
  const problems = []
  if (!schema || typeof schema !== 'object') return problems
  for (const key of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(key)) problems.push(`${path}.${key}`)
  }
  for (const [name, child] of Object.entries(schema.properties || {})) {
    problems.push(...unsupportedKeywords(child, `${path}.properties.${name}`))
  }
  if (schema.items) problems.push(...unsupportedKeywords(schema.items, `${path}.items`))
  for (const [i, branch] of (schema.oneOf || []).entries()) {
    problems.push(...unsupportedKeywords(branch, `${path}.oneOf[${i}]`))
  }
  return problems
}

/** Return a list of violations of `schema` by `value`. */
export function violations(schema, value, path = 'arguments') {
  const out = []
  if (!schema || typeof schema !== 'object') return out
  if (schema.oneOf) {
    const passing = schema.oneOf.filter(branch => violations(branch, value, path).length === 0)
    if (passing.length !== 1) out.push(`${path} must match exactly one allowed shape`)
    return out
  }
  if (schema.type && !matchesType(value, schema.type)) {
    out.push(`${path} must be ${schema.type === 'integer' ? 'an integer' : `a ${schema.type}`}`)
    return out
  }
  if (schema.enum && !schema.enum.includes(value)) {
    out.push(`${path} must be one of ${schema.enum.map(v => JSON.stringify(v)).join(', ')}`)
  }
  if (Object.hasOwn(schema, 'const') && value !== schema.const) {
    out.push(`${path} must be ${JSON.stringify(schema.const)}`)
  }
  if (schema.type === 'object' && value && typeof value === 'object') {
    for (const name of schema.required || []) {
      if (value[name] === undefined) out.push(`${path}.${name} is required`)
    }
    const props = schema.properties || {}
    for (const [name, child] of Object.entries(value)) {
      if (Object.hasOwn(props, name)) {
        if (child !== undefined) out.push(...violations(props[name], child, `${path}.${name}`))
      } else if (schema.additionalProperties === false) {
        out.push(`${path}.${name} is not a known field`)
      }
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, i) => out.push(...violations(schema.items, item, `${path}[${i}]`)))
  }
  return out
}

/** Throw a ToolInputError when `value` does not satisfy `schema`. */
export function assertValid(schema, value) {
  const found = violations(schema, value ?? {})
  if (found.length > 0) throw new ToolInputError(`Invalid arguments: ${found.join('; ')}`)
}

const OBJECT_ID = /^[a-f\d]{24}$/i
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** Schedurly IDs are 24-character hex strings. */
export function assertId(value, field) {
  if (typeof value !== 'string' || !OBJECT_ID.test(value)) {
    throw new ToolInputError(`${field} must be a Schedurly ID (24 hexadecimal characters), as returned by the list tools`)
  }
}

/** Schedule dates need an explicit timezone and must be in the future. */
export function assertFutureIsoDate(value, field, now = Date.now()) {
  if (typeof value !== 'string' || !ISO_WITH_ZONE.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new ToolInputError(`${field} must be an ISO 8601 date-time with a timezone, for example 2026-12-24T09:30:00+01:00`)
  }
  if (Date.parse(value) <= now) throw new ToolInputError(`${field} must be in the future`)
}
