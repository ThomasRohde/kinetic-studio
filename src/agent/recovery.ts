import { z } from 'zod'
import { commandsSchema, motionSchema } from '../core/schema'

type Path = readonly PropertyKey[]
type Schema = z.core.$ZodType
const get = (data: unknown, key: PropertyKey) =>
  data && typeof data === 'object' && Object.hasOwn(data, key)
    ? (data as Record<PropertyKey, unknown>)[key]
    : undefined

// Inspect just the selected branch. Never echo values (which may be binary
// transfers or project strings) and never include the full authoring schema.
function at(schema: Schema | undefined, input: unknown, path: Path) {
  let s = schema
  let value = input
  for (let i = 0; s && i <= path.length; i++) {
    while (s instanceof z.ZodOptional || s instanceof z.ZodNullable || s instanceof z.ZodDefault)
      s = s.unwrap()
    if (s instanceof z.ZodDiscriminatedUnion) {
      s = s.options.find((item: Schema) => {
        if (!(item instanceof z.ZodObject)) return false
        const k = item.shape.op ? 'op' : 'kind'
        return item.shape[k]?.safeParse(get(value, k)).success
      })
    }
    if (i === path.length) break
    const key = path[i]
    s =
      s instanceof z.ZodObject && Object.hasOwn(s.shape, key)
        ? s.shape[key as string]
        : s instanceof z.ZodArray
          ? s.element
          : undefined
    value = get(value, key)
  }
  return { s, value }
}
function suggestion(bad: unknown, choices: string[]) {
  if (typeof bad !== 'string' || bad.length > 64) return
  const a = bad.toLowerCase()
  let best = Math.min(4, Math.floor(a.length / 3) + 2),
    match
  for (const name of choices) {
    const b = name.toLowerCase()
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 0; i < a.length; i++) {
      const next = [i + 1]
      for (let j = 0; j < b.length; j++)
        next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + Number(a[i] !== b[j])))
      row = next
    }
    if (row[b.length] < best) {
      best = row[b.length]
      match = name
    }
  }
  return match
}
export function topicFor(tool: string, path = '') {
  // Capture takes a complete lighting rig. Its background is unrelated to
  // a validation ground plane, and its materials view is an inspection mode.
  if (tool === 'scene_capture') return 'perception'
  if (/weather|procedural|shading|regions?|clearcoat/i.test(path)) return 'surfaces'
  if (/profiles?|parameter|expression/.test(path) && !/sound/.test(tool)) return 'profiles'
  if (/shot|bookmark/.test(path)) return 'shots'
  if (/assembly|occurrence|patchSource|instantiate/i.test(path)) return 'assemblies'
  if (/semantic|proxy|collisionIds/.test(path)) return 'runtime'
  if (/constraint|attachment|cable|pulley|winch/.test(path)) return 'mechanics'
  if (/sound|acousticProfile|bindings|mix/.test(tool + path)) return 'sound'
  if (/mirror|material|finish|mapping|maps/.test(tool + path)) return 'materials'
  if (/source$/.test(path)) return 'sculta'
  if (/geometry|operations/.test(tool + path)) return 'geometry'
  if (/motion|keys|interpolation|pingPong/.test(tool + path)) return 'motion'
  if (/body|collider|joint|simulation|physics/.test(tool + path)) return 'physics'
  if (/lighting|bloom|exposure|elevation|envIntensity|background/.test(tool + path)) return 'lighting'
  if (/validate|spatial|interference|ground/.test(tool + path)) return 'spatial'
  if (/capture|camera/.test(tool + path)) return 'perception'
  if (/selection/.test(tool + path)) return 'selection'
  return 'editing'
}
export function recovery(error: z.ZodError, tool: string, input: unknown, schema: Schema, prefix = '') {
  // The tool envelope is intentionally small. An accepted edit then goes
  // through strict, discriminated per-operation validation before commit.
  const nested = typeof error.issues[0]?.path[0] === 'number'
  const field = tool === 'scene_apply' ? 'commands' : tool === 'motion_define' ? 'motions' : ''
  if (nested && field) {
    input = get(input, field)
    prefix = field
    schema = field === 'commands' ? commandsSchema : z.array(motionSchema)
  }
  const issues = error.issues.slice(0, 5).map((issue) => {
    const location = issue.path
    const { s, value } = at(schema, input, location)
    const unknown = issue.code === 'unrecognized_keys' ? issue.keys[0] : undefined
    const options =
      issue.code === 'invalid_value'
        ? issue.values.filter((s): s is string => typeof s === 'string')
        : undefined
    const allowed = (unknown && s instanceof z.ZodObject ? Object.keys(s.shape) : options)?.slice(0, 36)
    const path = [prefix, ...location, unknown]
      .filter((v) => v !== undefined && v !== '')
      .map(String)
      .join('.')
      .slice(0, 220)
    const command = typeof location[0] === 'number' ? get(get(input, location[0]), 'op') : undefined
    return {
      path,
      message: issue.message.slice(0, 225),
      expected: issue.code === 'invalid_type' ? issue.expected : undefined,
      allowed,
      suggestion: allowed ? suggestion(unknown ?? value, allowed) : undefined,
      topic: topicFor(tool, path + ' ' + String(typeof command === 'string' ? command : '')),
    }
  })
  const topic = issues[0]?.topic ?? topicFor(tool)
  return {
    ok: false,
    code: 'invalid',
    message: 'Fix the indicated fields and retry. See studio_describe topic ' + topic + '.',
    issues,
    topic,
  }
}
