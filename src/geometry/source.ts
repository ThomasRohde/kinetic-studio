import type { Geometry, GeometryOperation, Primitive } from './schema'

function tuple(values: number[]) {
  return `(${values.join(', ')})`
}

/** Match Three.js intrinsic XYZ for both cutters and assembly snapshots. */
export function rotationSteps([x, y, z]: readonly number[]) {
  const ops: string[] = []
  if (z) ops.push(`rot(0, 0, ${z})`)
  if (y) ops.push(`rot(0, ${y}, 0)`)
  if (x) ops.push(`rot(${x}, 0, 0)`)
  return ops
}

function primitive(shape: Primitive): string {
  const segments = 'segments' in shape ? (shape.segments ?? 64) : 64
  switch (shape.kind) {
    case 'box':
      return `box(${shape.width}, ${shape.depth}, ${shape.height})`
    case 'cylinder':
      return `cyl(${shape.radius}, ${shape.height}, segs=${segments})`
    case 'cone':
      return `cone(${shape.radius}, ${shape.topRadius}, ${shape.height}, segs=${segments})`
    case 'sphere':
      return `sphere(${shape.radius}, segs=${segments})`
    case 'pipe':
      return `pipe(${shape.outerRadius}, ${shape.innerRadius}, ${shape.height}, segs=${segments})`
    case 'torus':
      return `torus(${shape.radius}, ${shape.tube}, segs=${segments})`
    case 'gear':
      return `gear(${shape.teeth}, module=${shape.module}, h=${shape.height}, bore=${shape.bore ?? 0})`
    case 'extrude':
      return `extrude2d([${shape.points.map(tuple).join(', ')}], z0=${-shape.height / 2}, z1=${shape.height / 2})`
    case 'revolve':
      return `revolve([${shape.points.map(tuple).join(', ')}], segs=${segments})`
  }
}

function operation(op: GeometryOperation): string {
  switch (op.kind) {
    case 'bevel':
      return `bevel(${op.edges ?? 'all'}, ${op.width}, segs=${op.segments ?? 1})`
    case 'shell':
      return `shell(${op.thickness}, open_top=${op.openTop ?? true})`
    case 'linear':
      return `pattern_linear(${op.count}, step=${tuple(op.step)})`
    case 'radial':
      return `pattern_radial(${op.count}, r=${op.radius}, axis=${op.axis ?? 'z'})`
    case 'subtract':
    case 'union':
    case 'intersect': {
      const verb = { subtract: 'cut', union: 'add', intersect: 'intersect' }[op.kind]
      let operand = primitive(op.shape)
      if (op.rotation) for (const step of rotationSteps(op.rotation)) operand += ' | ' + step
      if (op.position?.some(Boolean)) operand += ' | move' + tuple(op.position)
      return `${verb}(${operand})`
    }
  }
}

/** Standalone source. Sculta's default unit outside Kinetic Studio is metres. */
export function geometrySource(geometry: Geometry): string {
  if (geometry.kind === 'source') {
    return /^\s*units\s*\(/.test(geometry.source) ? geometry.source : 'units("mm")\n' + geometry.source
  }
  const ops = geometry.operations?.map((op) => '\n  | ' + operation(op)).join('') ?? ''
  return 'units("mm")\nsmooth(32)\npart = ' + primitive(geometry) + ops
}

/** Preserve raw line positions in cached diagnostics. A generated recipe
 * converted to exactly the same source can still reuse the compiled mesh. */
export function geometryKey(geometry: Geometry): string {
  const scope = geometry.kind === 'source' && geometry.scene ? 'scene' : 'part'
  return scope + '\n' + (geometry.kind === 'source' ? geometry.source : geometrySource(geometry))
}

/** Split generated operations at copy boundaries. The previous kernel
 * observation gives an exact input size before a pattern can allocate. */
export function geometryStages(geometry: Geometry) {
  // Keep author text intact for accurate source diagnostics.
  if (geometry.kind === 'source') return [{ source: geometry.source, copies: 1 }]
  const stages = [{ source: geometrySource({ ...geometry, operations: [] }), copies: 1 }]
  for (const op of geometry.operations ?? []) {
    if ('count' in op) stages.push({ source: 'part = part', copies: op.count })
    stages[stages.length - 1].source += '\n  | ' + operation(op)
  }
  return stages
}
