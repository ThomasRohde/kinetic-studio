// An original closed corrugated ring. Two periodic 384-sample directions,
// shared vertices, analytic normals and a continuous brass-to-blue glaze.
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Vector3 } from 'three'

export function ridge(n = 384) {
  const count = n * n
  const p = new Float32Array(count * 3),
    normals = new Float32Array(count * 3),
    colors = new Uint8Array(count * 4),
    faces = new Uint32Array(count * 6)
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  const a = new Vector3(),
    b = new Vector3()
  const at = (u, v) => ((v + n) % n) * n + ((u + n) % n)
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const u = (i * Math.PI * 2) / n,
        v = (j * Math.PI * 2) / n,
        k = at(i, j)
      const p0 = u * 48 + v * 5,
        ripple = Math.cos(p0)
      const t = 0.044 + 0.003 * ripple
      const radius = 0.145 + t * Math.cos(v)
      const tu = -0.003 * 48 * Math.sin(p0),
        tv = -0.003 * 5 * Math.sin(p0)
      const x = Math.cos(u),
        z = Math.sin(u),
        c = Math.cos(v),
        s = Math.sin(v)
      p.set([radius * x, t * s, radius * z], 3 * k)
      a.set(-z * radius + x * tu * c, tu * s, x * radius + z * tu * c)
      b.set(x * (tv * c - t * s), tv * s + t * c, z * (tv * c - t * s))
        .cross(a)
        .normalize()
        .toArray(normals, 3 * k)
      const gold = 0.5 + 0.5 * Math.cos(v * 3 - u * 8)
      colors.set([22 + gold * 209, 91 + gold * 61, 107 - gold * 71, 255], 4 * k)
      for (let d = 0; d < 3; d++) {
        min[d] = Math.min(min[d], p[k * 3 + d])
        max[d] = Math.max(max[d], p[k * 3 + d])
      }
      faces.set([k, at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)], 6 * k)
    }
  let byteLength = 0
  const arrays = [p, normals, colors, faces]
  const views = arrays.map((a, i) => {
    const view = {
      buffer: 0,
      byteLength: a.byteLength,
      byteOffset: byteLength,
      target: i === 3 ? 34963 : 34962,
    }
    byteLength += a.byteLength
    return view
  })
  const data = {
    asset: { version: '2.0', generator: 'Kinetic Studio import ladder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'Ridge' }],
    materials: [
      { name: 'Brass glaze', pbrMetallicRoughness: { metallicFactor: 0.32, roughnessFactor: 0.38 } },
    ],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] },
    ],
    buffers: [{ byteLength }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count, min, max },
      { bufferView: 1, componentType: 5126, type: 'VEC3', count },
      { bufferView: 2, componentType: 5121, type: 'VEC4', normalized: true, count },
      { bufferView: 3, componentType: 5125, type: 'SCALAR', count: faces.length },
    ],
  }
  const header = Buffer.alloc(20),
    json = Buffer.from(JSON.stringify(data))
  const text = Buffer.alloc((json.length + 3) & ~3, 32)
  json.copy(text)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(28 + text.length + byteLength, 8)
  header.writeUInt32LE(text.length, 12)
  header.write('JSON', 16)
  const binary = Buffer.alloc(8)
  binary.writeUInt32LE(byteLength)
  binary.write('BIN', 4)
  return Buffer.concat([header, text, binary, ...arrays.map((a) => Buffer.from(a.buffer))])
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw Error('Provide a destination GLB path.')
  await writeFile(process.argv[2], ridge(), { flag: 'wx' })
}
