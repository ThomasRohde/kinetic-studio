// Count actual emitted glTF primitives and distinct geometry buffer views.
// Matrix attributes become 16 floats per instance in the Three loader.
// Neither number includes textures, animation or driver-specific allocations.
type Primitive = {
  indices?: number
  attributes: Record<string, number>
  material?: number
  targets?: Record<string, number>[]
}
type Header = {
  nodes: {
    mesh?: number
    extensions?: { EXT_mesh_gpu_instancing?: { attributes: { TRANSLATION: number } } }
  }[]
  meshes: { primitives: Primitive[] }[]
  accessors: { count: number; bufferView: number }[]
  bufferViews: { byteLength: number }[]
  materials?: { name?: string }[]
  extensionsRequired?: string[]
}
export async function encodedCost(blob: Blob) {
  const header = new DataView(await blob.slice(0, 20).arrayBuffer())
  const length = header.getUint32(12, true)
  if (header.getUint32(0, true) !== 0x46546c67 || length > 64 * 1024 ** 2 || 20 + length > blob.size)
    throw Error('Invalid GLB header.')
  const json = JSON.parse(await blob.slice(20, 20 + length).text()) as Header
  const views = new Set<number>()
  let draws = 0,
    triangles = 0,
    matrices = 0
  const materials = new Map<number, { material: number; name: string; draws: number; triangles: number }>()
  for (const n of json.nodes) {
    if (n.mesh === undefined) continue
    const ext = n.extensions?.EXT_mesh_gpu_instancing
    const copies = ext ? json.accessors[ext.attributes.TRANSLATION].count : 1
    if (ext) matrices += 64 * copies
    for (const p of json.meshes[n.mesh].primitives) {
      const key = p.material ?? -1
      const m = materials.get(key) ?? {
        material: key,
        name: json.materials?.[key]?.name ?? 'Default',
        draws: 0,
        triangles: 0,
      }
      const faces = (copies * json.accessors[p.indices ?? p.attributes.POSITION].count) / 3
      draws++
      m.draws++
      triangles += faces
      m.triangles += faces
      materials.set(key, m)
      for (const i of [
        p.indices,
        ...Object.values(p.attributes),
        ...(p.targets ?? []).flatMap((t) => Object.values(t)),
      ])
        if (i !== undefined) views.add(json.accessors[i].bufferView)
    }
  }
  const geometryBytes = Array.from(views).reduce((sum, i) => sum + json.bufferViews[i].byteLength, matrices)
  return {
    draws,
    triangles,
    geometryBytes,
    requiredExtensions: json.extensionsRequired ?? [],
    contributors: [...materials.values()]
      .sort((a, b) => b.draws - a.draws || b.triangles - a.triangles)
      .slice(0, 8),
  }
}
