import type { SourceMap, Statement } from './policy'
import type { ProfileShapes } from './profileShapes'
import type { SourceInspection } from './protocol'
import { geometryLimits } from './limits'

interface Piece {
  code: string
  offset: number
}
interface Invocation extends Piece {
  name: string
  at: (index: number, key?: string) => string
  number: (index: number, key?: string, defaultValue?: number) => number
}
type Solid = SourceInspection['parts'][number] & {
  triangles: number | null
  copies: number
  feature: number
  /** Sides of one simple, unmodified prism, for topology estimates. */
  sides?: number
  box?: { size: number[]; center: number[] }
}
const shapes =
  /^(?:box|cyl|cylinder|prism|cone|frustum|sphere|icosphere|torus|revolve|arc_tube|tube|extrude2d|pipe|hollow_cyl|loft|sheet|thread|helix|sweep|text3d|text|gear)$/
const boolean = /^(?:add|union|cut|sub|diff|intersect)$/
const pattern = /^(?:pattern_linear|pattern_radial|array|radial)$/
const material = /^(?:mat|material|color|vcolor)$/
const placement = /^(?:inst|instance)$/
const unchanged = /^(?:flat|smooth|unwrap|uv|pivot|group|tangents|anchor)$/
const valid = (n: number) => Number.isFinite(n) && n > 0
const one = (v: number) => Number(v.toPrecision(4))

/** Split only at the requested level. All labels and comments were masked
 * once in SourceMap. Moving offsets through slices avoids regex searches
 * over a growing prefix for every call. */
function split(text: string, sep: string, offset = 0) {
  const pieces: Piece[] = []
  let start = 0,
    depth = 0
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '(' || c === '[' || c === '{') depth++
    if (c === ')' || c === ']' || c === '}') depth--
    if (i === text.length || (depth === 0 && c === sep)) {
      const raw = text.slice(start, i)
      const code = raw.trim()
      if (code) pieces.push({ code, offset: offset + start + raw.indexOf(code) })
      start = i + 1
    }
  }
  return pieces
}

function items(s: string): string[] | undefined {
  if (!s.startsWith('[') || !s.endsWith(']') || /\bfor\b/.test(s)) return
  return split(s.slice(1, -1), ',').map((p) => p.code)
}

function faceContact(a: NonNullable<Solid['box']>, b: NonNullable<Solid['box']>) {
  const tol = Math.max(1e-6, ...a.size, ...b.size) * 1e-6
  const gap = a.center.map((v, i) => Math.abs(v - b.center[i]) - (a.size[i] + b.size[i]) / 2)
  if (gap.some((g) => g > tol)) return
  if (a.center.every((v, i) => Math.abs(v - b.center[i]) <= tol && Math.abs(a.size[i] - b.size[i]) <= tol))
    return 'duplicate'
  if (gap.some((d, i) => Math.abs(d) <= tol && gap.every((g, j) => i === j || g < -tol))) return 'contact'
}

/** A conservative syntax walk for quantities and actionable hints. It
 * deliberately leaves macro expansion and topology to the WASM kernel. */
export function inspectProgram(
  map: SourceMap,
  calculator: ProfileShapes,
  info: SourceInspection,
  scene: boolean,
) {
  const numbers = new Map(calculator.numbers)
  const solids = new Map<string, Solid>()
  const instances: Solid[] = []
  const macros = new Set<string>()
  let macroOutput = false
  let placements = 0
  const consumed = new Set<Solid>()
  let last: Solid | undefined,
    known = true,
    booleans = 0,
    feature = calculator.smallestEdge,
    literalPoints = 0
  const locations = new Map<string, Set<number>>()
  const hint = (offset: number, code: string, message: string, repair: string, warning = false) => {
    let rows = locations.get(code)
    if (!rows) locations.set(code, (rows = new Set()))
    if (rows.has(offset)) return
    rows.add(offset)
    if (rows.size <= 3) map.report(offset, code, message, repair, warning ? 'warning' : 'info')
    else {
      const last = map.issues.findLast((i) => i.code === code)
      if (last) last.additional = rows.size - 3
    }
  }
  const scalar = (text: string, defaultValue = NaN) =>
    text ? (numbers.get(text) ?? Number(text)) : defaultValue
  function vector(text: string) {
    if (!text.startsWith('(') || !text.endsWith(')')) return
    const xyz = text
      .slice(1, -1)
      .split(',')
      .map((p) => scalar(p.trim()))
    return xyz.length === 3 && xyz.every(Number.isFinite) ? xyz : undefined
  }
  function invocation(p: Piece): Invocation {
    const head = /^(\w+)\s*\(/.exec(p.code)
    const args: string[] = [],
      named = new Map<string, string>()
    if (head && p.code.endsWith(')')) {
      for (const { code } of split(p.code.slice(head[0].length, -1), ',')) {
        const key = /^(\w+)\s*=\s*/.exec(code)
        if (key) named.set(key[1], code.slice(key[0].length))
        else args.push(code)
      }
    }
    const at = (index: number, key?: string) => named.get(key ?? '') ?? args[index] ?? ''
    return { ...p, name: head?.[1] ?? p.code, at, number: (i, k, fallback) => scalar(at(i, k), fallback) }
  }

  function positions(at: string, offset: number) {
    if (!at || vector(at)) return 1
    const coordinates = items(at)
    if (!coordinates) {
      const range = /\bfor\s+\w+\s+in\s+range\(([^()]*)\)\s*\]$/.exec(at)
      if (!range) return NaN
      const args = range[1].split(',').map((p) => scalar(p.trim()))
      const [start, end, step = 1] = args.length === 1 ? [0, args[0]] : args
      const count = Math.ceil((end - start) / step)
      return Number.isSafeInteger(count) ? count : NaN
    }
    const locations = new Set<string>()
    for (const text of coordinates) {
      const point = vector(text)
      if (!point) continue
      const key = point.join(',')
      if (locations.has(key)) {
        hint(
          offset,
          'duplicate-instance',
          'Repeated placement at (' + key + ').',
          'Remove the duplicate coordinate or offset it deliberately.',
          true,
        )
        break
      }
      locations.add(key)
    }
    return coordinates.length
  }

  function size(v: number, solid: Solid) {
    if (valid(v)) {
      feature = Math.min(feature, v)
      solid.feature = Math.min(solid.feature, v)
    }
  }

  function wall(v: number, span: number, offset: number, solid: Solid) {
    size(v, solid)
    if (valid(v) && v < Math.max(0.001, valid(span) ? span * 0.001 : 0))
      hint(
        offset,
        'thin-wall',
        'Wall thickness is ' + one(v) + ' mm.',
        'Check radii and units. Increase wall thickness if this was accidental.',
        true,
      )
  }

  function primitive(call: Invocation, solid: Solid) {
    const { at, number, name, offset } = call
    const nIndex =
      name === 'sphere' || name === 'revolve' ? 1 : /^(?:cone|frustum|pipe|hollow_cyl)$/.test(name) ? 3 : 2
    const n = number(nIndex, 'segs', number(-1, 'segments', 32)),
      rings = number(-1, 'rings', Math.max(12, Math.floor(n / 2)))
    const count = positions(at(-1, 'at'), offset)
    const pathLength = (arg: string) => {
      const points = items(arg)
      if (points) literalPoints += points.length
      return calculator.shapes.get(arg)?.paths[0]?.length ?? points?.length
    }
    if (valid(count)) solid.copies = count
    else known = false
    let tris = NaN
    switch (name) {
      case 'box': {
        const dims = [number(0, 'sx'), number(1, 'sy'), number(2, 'sz')]
        if (dims.every(valid)) {
          size(Math.min(...dims), solid)
          const base = at(-1, 'at')
          const center = base ? vector(base) : [0, 0, 0]
          if (center && !at(-1, 'z0') && !at(-1, 'rot') && !at(-1, 'rotate'))
            solid.box = { center, size: dims }
        }
        tris = 12
        solid.sides = 4
        break
      }
      case 'cyl':
      case 'cylinder':
        size(Math.min(number(1, 'h'), 2 * number(0, 'r')), solid)
        tris = 4 * n - 4
        solid.sides = n
        break
      case 'cone':
      case 'frustum': {
        const bottom = number(0, 'r0'),
          top = number(1, 'r1')
        size(Math.min(number(2, 'h'), 2 * Math.min(bottom, top || bottom) * Math.sin(Math.PI / n)), solid)
        if (Number.isFinite(bottom) && Number.isFinite(top))
          tris = bottom === 0 || top === 0 ? 2 * n - 2 : 4 * n - 4
        break
      }
      case 'pipe':
      case 'hollow_cyl':
        wall(number(0, 'ro') - number(1, 'ri'), number(0, 'ro'), offset, solid)
        size(number(2, 'h'), solid)
        tris = 8 * n
        break
      case 'sphere':
        tris = 2 * n * (rings - 1)
        break
      case 'icosphere':
        tris = 20 * Math.pow(4, number(1, 'subdiv', 1))
        break
      case 'torus':
        tris = 2 * n * rings
        break
      case 'gear': {
        // Sculta 0.4.7 uses fewer root and flank samples on larger gears.
        // These bands were measured at 20 degrees across 4–200 teeth.
        // Other pressure angles get the denser planning estimate.
        const teeth = number(0, 'teeth')
        const samples =
          number(-1, 'pressure_angle', 20) !== 20 || teeth <= 41
            ? 12
            : teeth <= 46
              ? 10
              : teeth <= 58
                ? 9
                : teeth <= 64
                  ? 8
                  : 6
        tris = 4 * samples * teeth + (number(-1, 'bore', 0) > 0 ? 128 : -4)
        known = false
        break
      }
      case 'extrude2d':
      case 'revolve': {
        const outer = at(0, 'outer')
        const shape = calculator.shapes.get(outer)
        const raw = items(outer)
        if (raw) literalPoints += raw.length
        const k = shape?.paths[0]?.length ?? raw?.length
        if (!k) break
        if (name === 'revolve') {
          // Each positive radius contributes one ring. An endpoint on
          // the axis collapses to a pole, and a repeated start point
          // completes the last strip without creating another ring.
          const path =
            shape?.paths[0] ??
            raw?.map((point) =>
              point
                .slice(1, -1)
                .split(',')
                .map((p) => scalar(p.trim())),
            )
          let rims = k
          if (path?.every((p) => p.length === 2 && p.every(Number.isFinite))) {
            rims = path.filter(([r]) => r > 0).length
            const [r, z] = path[0],
              last = path[path.length - 1]
            if (r > 0 && r === last[0] && z === last[1]) rims--
          }
          tris = 2 * n * rims
          known = false
          break
        }
        size(Math.abs(number(1, 'z0') - number(2, 'z1')), solid)
        const holes = at(3, 'holes')
        const loops = calculator.shapes.get(holes)?.paths
        const counts =
          loops?.map((p) => p.length) ?? (holes ? items(holes)?.map((p) => pathLength(p) ?? NaN) : [])
        if (counts) tris = 4 * (k + counts.reduce((sum, v) => sum + v, 0) + counts.length - 1)
        if (!holes) solid.sides = k
        if (raw) known = false
        break
      }
      case 'loft': {
        const layers = items(at(0))
        if (!layers) break
        const lengths = layers.map((layer) => {
          const profile = split(layer.slice(1, -1), ',')[1]?.code
          return pathLength(profile ?? '')
        })
        if (lengths[0] && lengths.length >= 2) {
          const k = lengths.every((v) => v === lengths[0]) ? lengths[0] : number(-1, 'segs', 24)
          tris = 2 * k * layers.length - 4
          known = false
        }
        break
      }
    }
    if (Number.isSafeInteger(tris) && valid(tris) && valid(count)) solid.triangles = tris * count
  }

  function repeat(solid: Solid, count: number, offset: number) {
    if (!Number.isSafeInteger(count) || !valid(count)) {
      solid.triangles = null
      known = false
      return
    }
    solid.copies = Math.min(Number.MAX_SAFE_INTEGER, count * solid.copies)
    if (solid.copies > geometryLimits.copies) {
      map.report(
        offset,
        'pattern-limit',
        'Patterns exceed 2,048 combined copies.',
        'Reduce the count or split the component across linked instances.',
      )
      solid.triangles = null
    } else if (solid.triangles !== null) solid.triangles *= count
  }

  /** A rim contributes two triangles per side and segment. An all-edge
   * bevel also tessellates every corner. Selectors, clamping and Boolean
   * intersections can change topology, so this is never a hard budget. */
  function modifier(op: Invocation, solid: Solid) {
    const n = solid.sides,
      tris = solid.triangles
    if (!n || !tris) return null
    if (op.name === 'shell') {
      const open = op.at(1, 'open_top')
      return 2 * tris + (open === 'false' ? 0 : 4 * solid.copies)
    }
    if (op.name !== 'bevel') return null
    const segs = op.number(2, 'segs', op.number(-1, 'segments', 1))
    if (!Number.isInteger(segs) || segs < 1 || segs > 8) return null
    const edges = op.at(0, 'edges')
    const strip = 2 * n * segs * solid.copies
    if (edges === 'all') return tris + strip * (segs + 3)
    if (edges === 'vertical' || edges === 'outer_rim') return tris + 2 * strip
    if (edges === 'top_rim' || edges === 'bottom_rim') return tris + strip
    return null
  }

  function read(statement: Statement) {
    const { code, offset, line } = statement
    const macro = /^def\s+(\w+)/.exec(code)
    if (macro) macros.add(macro[1])
    if (macro || /^(?:param|profile)\s+\w/.test(code)) return
    const assignment = /^(\w+)\s*=\s*/.exec(code)
    const name = assignment?.[1] ?? 'result'
    const skip = assignment?.[0].length ?? 0
    const pipeline = split(code.slice(skip), '|', offset + skip)
    if (!pipeline.length) return
    const first = invocation(pipeline[0])
    if (assignment && pipeline.length === 1 && Number.isFinite(scalar(first.code))) {
      numbers.set(name, scalar(first.code))
      return
    }
    if (assignment) numbers.delete(name)
    if (first.name === 'del' || first.name === 'remove') {
      const del = /^\w+\s*\(\s*["']?(\w+)/.exec(map.raw.slice(offset, statement.end))
      if (del) {
        solids.delete(del[1])
        if (del[1] === last?.name) last = [...solids.values()].at(-1)
      }
      return
    }
    const inst = placement.test(first.name)
    const owner = solids.get(inst ? first.at(0) : first.code)
    if (!inst && !owner && !shapes.test(first.name)) {
      if (macros.has(first.name)) macroOutput = true
      return
    }
    const solid: Solid = {
      name,
      offset,
      line,
      material: owner?.material ?? false,
      copies: owner?.copies ?? 1,
      triangles: owner?.triangles ?? null,
      feature: owner?.feature ?? Infinity,
      box: owner?.box,
      sides: owner?.sides,
    }
    if (inst) {
      const count = positions(first.at(1, 'at'), offset)
      repeat(solid, count, offset)
      placements += valid(count) ? count : 1
      instances.push(solid)
      return
    }
    if (!owner) primitive(first, solid)
    for (const p of pipeline.slice(1)) {
      const op = invocation(p)
      if (material.test(op.name)) {
        solid.material = true
        continue
      }
      if (unchanged.test(op.name)) continue
      if (op.name === 'move' || op.name === 'translate') {
        const shift = [op.number(0), op.number(1), op.number(2)]
        if (solid.box)
          solid.box = shift.every(Number.isFinite)
            ? { size: solid.box.size, center: solid.box.center.map((x, i) => x + shift[i]) }
            : undefined
        continue
      }
      if (pattern.test(op.name)) {
        const count = op.number(0, 'n', op.number(-1, 'count'))
        const step = vector(op.at(1, 'step'))
        if (step?.every((v) => v === 0) && count > 1)
          hint(
            p.offset,
            'duplicate-instance',
            'The pattern repeats at a zero step.',
            'Set one step coordinate to a nonzero spacing.',
            true,
          )
        repeat(solid, count, p.offset)
        solid.box = undefined
        continue
      }
      const box = solid.box
      solid.box = undefined
      if (['rot', 'rotate', 'align', 'align_z0', 'on', 'place_on'].includes(op.name)) continue
      if (boolean.test(op.name)) {
        const tool = solids.get(op.at(0))
        if (tool) consumed.add(tool)
        if (owner) consumed.add(owner)
        const count = positions(op.at(-1, 'at'), p.offset)
        booleans += valid(count) ? count : 1
        if (count > geometryLimits.copies)
          map.report(
            p.offset,
            'pattern-limit',
            'Boolean placements exceed 2,048 copies.',
            'Reduce placements or split the component.',
          )
      }
      if (op.name === 'shell') wall(op.number(0, 't'), solid.feature, p.offset, solid)
      if (op.name === 'bevel') {
        const width = op.number(1, 'w', op.number(-1, 'width'))
        const edges = op.at(0, 'edges')
        // A vertical bevel trims the XY footprint. Thin stock and small
        // chords on a cylindrical rim do not limit those bevels.
        const span =
          box && edges === 'vertical'
            ? Math.min(box.size[0], box.size[1])
            : box && edges === 'all'
              ? Math.min(...box.size)
              : NaN
        if (valid(span) && width >= span / 2)
          hint(
            p.offset,
            'large-bevel',
            'Bevel width reaches half a known feature.',
            'Try ' + one(span * 0.2) + ' mm or less, then check the kernel result.',
          )
      }
      solid.triangles = modifier(op, solid)
      solid.sides = undefined
      if (solid.triangles !== null) known = false
    }
    if (solid.copies > geometryLimits.copies && !map.issues.some((i) => i.code === 'pattern-limit'))
      map.report(
        offset,
        'pattern-limit',
        'Placement exceeds 2,048 copies.',
        'Reduce placements or split the component.',
      )
    solids.set(name, solid)
    last = solid
  }
  if (!map.issues.some((i) => i.severity === 'error')) for (const s of map.statements) read(s)
  const visible = [...solids.values()].filter((p) => !p.name.startsWith('_'))
  for (const { name, line, offset, material } of visible) info.parts.push({ name, line, offset, material })
  const emitted = scene ? visible : last ? [last] : []
  if (scene) {
    for (const p of visible) {
      if (consumed.has(p))
        hint(
          p.offset,
          'visible-intermediate',
          '“' + p.name + '” remains visible alongside a Boolean that uses it.',
          'If this is only an operand, prefix its name and references with _.',
        )
    }
    const plain = visible.find((p) => !p.material)
    if (plain && visible.some((p) => p.material))
      hint(
        plain.offset,
        'mixed-materials',
        '“' + plain.name + '” uses the default material in a scene with explicit materials.',
        'Keep the default if intentional, or assign a material with mat().',
      )
    const boxes = visible.filter((s) => s.box).slice(0, 128)
    for (let i = 0; i < boxes.length; i++)
      for (let j = 0; j < i; j++) {
        const a = boxes[i],
          b = boxes[j]
        const contact = faceContact(a.box!, b.box!)
        if (contact === 'duplicate')
          hint(
            a.offset,
            'duplicate-instance',
            '“' + a.name + '” overlaps “' + b.name + '” at the same size and position.',
            'Check placement or remove the repeated solid.',
            true,
          )
        if (contact === 'contact')
          hint(
            a.offset,
            'coincident-faces',
            'Faces of “' + a.name + '” and “' + b.name + '” meet within coordinate precision.',
            'For separate parts, check clearance. For one solid, overlap slightly and union.',
          )
      }
  }
  const output = scene ? [...emitted, ...instances] : emitted
  const copies = output.reduce((sum, p) => sum + p.copies, 0)
  const triangles =
    !macroOutput && output.length && output.every((p) => p.triangles !== null)
      ? output.reduce((sum, p) => sum + p.triangles!, 0)
      : null
  const parts = emitted.length + (scene ? placements : 0)
  const offset = map.statements.at(-1)?.offset ?? 0
  if (known && triangles !== null && triangles > geometryLimits.triangles)
    map.report(
      offset,
      'pattern-limit',
      'Pattern would exceed 400,000 triangles.',
      'Lower the segment count or use linked instances.',
    )
  if (parts > geometryLimits.parts)
    map.report(
      offset,
      'part-limit',
      'Scene exceeds 1,024 parts.',
      'Split the component into smaller scripts.',
    )
  const profilePoints = info.profiles.reduce((sum, p) => sum + p.points, 0) + literalPoints
  return {
    parts,
    copies,
    triangles,
    known,
    booleans,
    profilePoints,
    feature: valid(feature) ? feature : null,
  }
}
