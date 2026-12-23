import * as T from 'three'
import { cost, triangles, type Piece } from './geometry'
import type { GameOptions } from './schema'

export type Policy = NonNullable<GameOptions['optimization']>
export function decisions() {
  return {
    instanceDraws: 0,
    instances: 0,
    instanceBytes: 0,
    avoidedExpansionBytes: 0,
    rigidDraws: 0,
    retainedDraws: 0,
    excluded: { transform: 0, material: 0, unique: 0, policy: 0 },
    examples: [] as {
      owner: string
      count: number
      reason: string
      deltaBytes: number
      selected: 'instance' | 'batch'
      costs: ReturnType<typeof alternatives>
    }[],
  }
}

// Compare the repeat in isolation. Draws and bounds below exclude its
// neighbours, which can still share a rigid batch under the selected plan.
function alternatives(group: Piece[]) {
  const g = group[0].geometry,
    count = group.length
  const vertices = g.attributes.position.count,
    faces = triangles(g)
  const shared = cost(g),
    unique = shared * count
  const merged =
    unique - count * (g.index?.array.byteLength ?? 0) + faces * 3 * count * (vertices * count > 65535 ? 4 : 2)
  const box = new T.Box3()
  const ranges = group.map(({ owner, region, local }) => {
    box.union(g.boundingBox!.clone().applyMatrix4(local))
    return region ? [owner, 0, vertices, 0, faces, region] : [owner, 0, vertices, 0, faces]
  })
  return {
    separateBytes: unique,
    sharedBytes: shared,
    batchBytes: merged,
    instancedBytes: shared + 64 * count,
    instanceRangeBytes: new TextEncoder().encode(JSON.stringify(ranges)).byteLength,
    spanMm: box
      .getSize(new T.Vector3())
      .toArray()
      .map((n) => Number(n.toFixed(3))),
  }
}

// A shared source is common for definitions. Independently authored identical
// primitives are also eligible, but only after comparing every typed value.
function equivalent(a: T.BufferGeometry, b: T.BufferGeometry) {
  if (a === b) return true
  if (!!a.index !== !!b.index) return false
  const equal = (x: ArrayLike<number>, y: ArrayLike<number>) => {
    if (x.length !== y.length || x.constructor !== y.constructor) return false
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false
    return true
  }
  if (a.index && !equal(a.index.array, b.index!.array)) return false
  for (const [name, attr] of Object.entries(a.attributes)) {
    const other = b.attributes[name]
    if (
      !(attr instanceof T.BufferAttribute) ||
      !(other instanceof T.BufferAttribute) ||
      !equal(attr.array, other.array)
    )
      return false
  }
  return true
}
function signature(g: T.BufferGeometry) {
  if (!g.boundingBox) g.computeBoundingBox()
  return [cost(g), g.index?.count, ...g.boundingBox!.min.toArray(), ...g.boundingBox!.max.toArray()].join('/')
}

export function instances(
  parts: Piece[],
  policy: Policy,
  report: ReturnType<typeof decisions>,
  emit: (items: Piece[]) => void,
) {
  const bins = new Map<string, Piece[][]>()
  const p = new T.Vector3(),
    q = new T.Quaternion(),
    s = new T.Vector3(),
    check = new T.Matrix4()
  for (const piece of parts) {
    const { geometry: g, local: m, material } = piece
    if (
      material.transparent ||
      material.alphaTest > 0 ||
      (material instanceof T.MeshPhysicalMaterial && material.transmission > 0)
    ) {
      report.excluded.material++
      continue
    }
    m.decompose(p, q, s)
    check.compose(p, q, s)
    if (
      !(m.determinant() > 0) ||
      Math.max(s.x, s.y, s.z) - Math.min(s.x, s.y, s.z) > 1e-7 ||
      !m.elements.every((x, i) => Math.abs(x - check.elements[i]) <= 1e-9 * Math.max(1, Math.abs(x)))
    ) {
      report.excluded.transform++
      continue
    }
    const key = signature(g),
      bin = bins.get(key) ?? []
    const match = bin.find((group) => equivalent(group[0].geometry, g))
    if (match) match.push(piece)
    else if (bin.length < 12) bin.push([piece])
    else report.excluded.unique++
    bins.set(key, bin)
  }
  const selected = new Set<Piece>()
  for (const bin of bins.values())
    for (const group of bin) {
      const n = group.length
      if (n < 2) {
        report.excluded.unique++
        continue
      }
      const { geometry: g } = group[0]
      const batchIndexBytes = triangles(g) * 3 * (g.attributes.position.count * n > 65535 ? 4 : 2)
      const savings = (cost(g) + batchIndexBytes - (g.index?.array.byteLength ?? 0)) * n - cost(g) - 64 * n
      const entire = n === parts.length
      const accept =
        policy.instancing === 'auto' &&
        savings > 0 &&
        (entire ||
          policy.policy === 'low-memory' ||
          (policy.policy === 'balanced' && n >= 8 && savings >= 32768))
      if (report.examples.length < 12)
        report.examples.push({
          owner: group[0].owner,
          count: n,
          selected: accept ? 'instance' : 'batch',
          costs: alternatives(group),
          deltaBytes: -savings,
          reason: accept
            ? 'Shared geometry with exact, positive uniform TRS'
            : policy.instancing === 'off'
              ? 'Instancing disabled'
              : savings <= 0
                ? 'Matrix cost exceeds buffer savings'
                : 'Keep one rigid draw for this material and frame',
        })
      if (!accept) {
        report.excluded.policy += n
        continue
      }
      report.avoidedExpansionBytes += savings
      report.instances += n
      report.instanceDraws++
      report.instanceBytes += 64 * n
      group.forEach((part) => selected.add(part))
      emit(group)
    }
  return parts.filter((p) => !selected.has(p))
}
