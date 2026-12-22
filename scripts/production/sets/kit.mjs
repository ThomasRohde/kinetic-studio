// Authoring helpers only. Build standard editable Studio documents, no render-time dependency.
import { runnerImport } from 'vite'
import { Euler, Vector3 } from 'three'
import { resolve, dirname } from 'node:path'
import { writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
export const load = async (file) => (await runnerImport(resolve('src', file + '.ts'))).module
const { createDocument, parseDocument, serializeDocument } = await load('core/index')
export const cam = (position, target, fov = 32) => ({ position, target, fov, projection: 'perspective' })
export function set(name, id, duration) {
  const d = structuredClone(createDocument(name, id))
  d.version = 5
  d.timeline = { duration, fps: 24, loop: false }
  d.shots = []
  d.bookmarks = []
  d.materials = []
  d.climate = { direction: 225, gust: 0.29, keys: [], speed: 1.75, mist: 0.08 }
  d.lighting = {
    environment: 'showroom',
    intensity: 1,
    exposure: 1,
    envIntensity: 0.72,
    azimuth: 54,
    elevation: 39,
    background: '#92afc3',
    shadows: true,
    rendering: { quality: 'standard', toneMapping: 'aces', contactShadows: 0.35, occlusion: 0.39 },
  }
  d.sound = { version: 1, sources: [] }
  const audio = (targetId, gain, preset = 'steel', extra = {}) =>
    d.sound.sources.push({ targetId, gain, preset, bindings: [], ...extra })
  const shot = (id, name, end, from, to, transition = 'linear') =>
    d.shots.push({
      id,
      name: String(d.shots.length + 1).padStart(2, '0') + '  /  ' + name,
      start: d.shots.at(-1)?.end ?? 0,
      end,
      from,
      to,
      transition,
    })
  const mark = (id, name, camera) => d.bookmarks.push({ id, name, camera })
  const mat = (shared, color, roughness = 0.45, metalness = 0.5, extras = {}) =>
    d.materials.push({ shared, color, roughness, metalness, ...extras })
  const paint = (kind, tile, seed, age, weather = {}, resolution = 512) => ({
    mapping: { mode: 'box', size: [tile, tile] },
    procedural: { kind, seed, resolution, weather: { style: 'service', age, ...weather } },
  })
  let parentId = null,
    counter = 0
  const at = (id, name, position = [0, 0, 0], rotation = [0, 0, 0], extra = {}, pid = parentId) => {
    const n = {
      id,
      name,
      position,
      rotation,
      pivot: [0, 0, 0],
      scale: [1, 1, 1],
      parentId: pid,
      geometry: null,
      material: null,
      visible: true,
      ...extra,
    }
    d.nodes.push(n)
    return n
  }
  const actor = (id, name, kind, options, position, rotation, mechanismId) =>
    at(
      id,
      name,
      position,
      rotation,
      { living: { kind, options, ...(mechanismId ? { mechanismId } : {}) } },
      null,
    )
  const group = (id, name, position, rotation, parent = null) => {
    at(id, name, position, rotation, {}, parent)
    parentId = id
  }
  const part = (name, materialId, position, geometry, rot) =>
    at((parentId ?? 'piece') + '-' + ++counter, name, position, rot, { materialId, geometry })
  const box = (name, m, p, [width, depth, height], rot) =>
    part(name, m, p, { kind: 'box', width, depth, height }, rot)
  const cylinder = (name, m, p, radius, height, rot, segments = 32) =>
    part(name, m, p, { kind: 'cylinder', radius, height, segments }, rot)
  const ring = (name, m, p, radius, tube, rot, segments = 36) =>
    part(name, m, p, { kind: 'torus', radius, tube, segments }, rot)
  const beam = (name, m, a, b, w, h = w) => {
    const [x, y, z] = b.map((v, i) => v - a[i]),
      length = Math.hypot(x, y, z),
      deg = 180 / Math.PI
    // Studio uses intrinsic XYZ. A box extends along local Z, whose
    // world Y component is -sin(rx) cos(ry). Preserve the pure XZ
    // and ascending YZ conventions so axis-aligned recipes stay stable.
    if (!(length > 0)) throw new Error('Empty beam ' + name)
    const rotation =
      y === 0 || (x === 0 && z >= 0)
        ? [-Math.asin(y / length) * deg, Math.atan2(x, z) * deg, 0]
        : [-Math.atan2(y, z) * deg, Math.atan2(x, Math.hypot(y, z)) * deg, 0]
    const axis = new Vector3(0, 0, length).applyEuler(
      new Euler(rotation[0] / deg, rotation[1] / deg, 0, 'XYZ'),
    )
    if (axis.distanceTo(new Vector3(x, y, z)) > 1e-6) throw Error('Endpoint mismatch on ' + name)
    return box(
      name,
      m,
      a.map((v, i) => (v + b[i]) / 2),
      [w, h, length],
      rotation,
    )
  }
  const save = async (path) => {
    const file = resolve(path),
      parsed = parseDocument(d),
      data = serializeDocument(parsed)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, data)
    console.log(
      file,
      parsed.name,
      parsed.nodes.length,
      parsed.shots.length,
      'shots',
      Buffer.byteLength(data),
      createHash('sha256').update(data).digest('hex'),
    )
    return parsed
  }
  return { d, actor, audio, shot, mark, mat, paint, at, part, group, box, cylinder, ring, beam, save }
}
