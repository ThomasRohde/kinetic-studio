import * as T from 'three'
import { restPose, type Poses } from './hierarchy'
import { frame, localPoint, measure, vec, type Frame } from './math'
import { asFrame, clothRate, Panel, type Grid, type Weather } from './particles'
import { evaluate } from './pose'
import type { ExtraJoint, Rig } from './rig'
import { simulationSchema, type FabricBake, type Mechanism, type Person } from './schema'
import { shade, Surface } from './surface'
import type { MechanismLink } from './targets'

type Options = Person | Mechanism
const garment = (p: Options): p is Person => 'height' in p
const constant = (speed: number, direction = 225): Weather => ({
  key: 'constant:' + speed + ':' + direction,
  direction,
  sample: () => speed,
})
const collisionCylinder = (y: number, z: number, radius: number) => (point: T.Vector3, thickness: number) => {
  const dy = point.y - y,
    dz = point.z - z,
    d = Math.hypot(dy, dz)
  const gap = radius + thickness - d
  if (gap <= 0) return 0
  if (d < 1e-8) point.y = y - radius - thickness
  else {
    point.y += (dy * gap) / d
    point.z += (dz * gap) / d
  }
  return gap
}

function definitions(p: Options): Grid[] {
  const light = p.cloth !== 'full'
  if (!garment(p)) {
    if (p.kind === 'hoist')
      return [
        {
          id: 'SafetyFlag',
          parent: 'Flagstaff',
          columns: light ? 3 : 6,
          rows: light ? 4 : 8,
          drag: 1.04,
          point: (u, v) =>
            vec((u - 0.5) * 353, -4 * Math.sin(u * Math.PI * 4), -v * (475 + 24 * Math.sin(u * Math.PI))),
          tint: (_u, v) => (v > 0.64 && v < 0.87 ? '#fff5dc' : v === 1 ? '#852b19' : '#db5527'),
          collide: collisionCylinder(82, -305, 32),
        },
      ]
    return [
      {
        id: 'FlexibleGuard',
        parent: 'GuardRail',
        columns: light ? 3 : 6,
        rows: light ? 4 : 7,
        drag: 0.36,
        point: (u, v) => vec((u - 0.5) * 244, -8 * Math.sin(v * Math.PI), -323 * v),
        tint: (u, v) =>
          v === 0 || v === 1
            ? '#384347'
            : v > 0.26 && v < 0.56 && u > 0.15 && u < 0.85
              ? '#343634'
              : '#e5a331',
        collide: collisionCylinder(171, -155, 145),
      },
    ]
  }
  if (!p.jacket) return []
  const m = measure(p)
  const h = m.shoulder - m.hip,
    w = m.width * p.fit
  const back = (x: number) => Math.sqrt(Math.max(0.12, 1 - (x / (182 * w)) ** 2))
  const sleeve = (y: number) => Math.sqrt(Math.max(0.15, 1 - (y / (82 * w)) ** 2))
  return [
    {
      id: 'StormFlap',
      parent: 'Spine',
      columns: light ? 4 : 6,
      rows: light ? 3 : 4,
      drag: 0.7,
      point: (u, v) => {
        const x = (u - 0.5) * 240 * w
        return vec(x, -(135 + 20 * v) * w * back(x) - 4, h * (0.18 - 0.48 * v))
      },
      tint: (_u, v) => (v === 1 ? '#3e4242' : '#' + shade(p.suit, 0.9).getHexString()),
      collide: (point, thickness) => {
        const wall = -(127 + 15 * Math.max(0, Math.min(1, -point.z / (h * 0.25)))) * w * back(point.x)
        const depth = Math.max(0, point.y - wall + thickness)
        point.y -= depth
        return depth
      },
    },
    {
      id: 'ShoulderTag',
      parent: 'LeftUpperArm',
      columns: light ? 1 : 2,
      rows: light ? 4 : 6,
      drag: 0.68,
      point: (u, v) => vec(-(84 + v * 1.5) * w, (u - 0.5) * 37 * w, -(18 + 153 * v) * m.scale),
      tint: (_u, v) => (v <= 0.15 || v >= 0.83 ? '#34373a' : '#e9b33c'),
      collide: (point, thickness) => {
        const wall = -78 * w * sleeve(point.y)
        const depth = Math.max(0, point.x - wall + thickness)
        point.x -= depth
        return depth
      },
    },
  ]
}

function bindPose(p: Options): Poses {
  return garment(p)
    ? restPose(measure(p))
    : {
        Flagstaff: frame(vec(1000, 431, 2555)),
        GuardRail: frame(vec(-628, 764 + p.valveOffset, 1650)),
      }
}

// A deterministic dependency tag and a separate integrity check. These
// detect stale or damaged caches. They confer no trust on imported bytes.
function tag(text: string) {
  let a = 2166136261,
    b = 0x9e3779b9
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 16777619)
    b = Math.imul(b ^ c, 0x45d9f3b)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

function inputs(p: Options, link: MechanismLink | undefined, weather: Weather) {
  const shape = garment(p)
    ? {
        height: p.height,
        build: p.build,
        torso: p.torso,
        arms: p.arms,
        legs: p.legs,
        head: p.head,
        shoulders: p.shoulders,
        fit: p.fit,
        boots: p.boots,
        jacket: p.jacket,
        action: p.action,
        stance: p.stance,
        speed: p.speed,
        offset: p.offset,
        stride: p.stride,
        inPlace: p.inPlace,
        strips: p.strips,
        variation: p.variation,
        seed: p.seed,
        leftGrip: p.leftGrip,
        leftWrist: p.leftWrist,
        leftPole: p.leftPole,
        ik: p.ik,
        leftFoot: p.leftFoot,
        rightFoot: p.rightFoot,
        seat: p.seat,
        leftAnkle: p.leftAnkle,
        rightAnkle: p.rightAnkle,
        leftFK: p.leftFK,
        mirror: p.mirror,
        pose: p.pose,
        path: p.path,
        ground: p.ground,
        support: p.support,
        cues: p.cues,
      }
    : { kind: p.kind, valveOffset: p.valveOffset }
  const { pause, ...physics } = simulationSchema.parse(p.simulation ?? {})
  const { bake, ...mechanism } = link?.mechanism ?? {}
  return tag(
    JSON.stringify([
      1,
      p.cloth,
      shape,
      physics,
      weather.key,
      weather.direction,
      link && [mechanism, link.matrix.elements],
    ]),
  )
}

function unpack(bake: FabricBake) {
  if (tag(bake.data) !== bake.checksum) return
  try {
    const bytes = Uint8Array.from(atob(bake.data), (char) => char.charCodeAt(0))
    if (bytes.length !== bake.frames * bake.count * 6) return
    return new DataView(bytes.buffer)
  } catch {
    return
  }
}

type Snapshot = ReturnType<Panel['save']>[]
type Block = { panel: Panel; positions: T.Vector3[] }
export type FabricStatus = {
  state: 'off' | 'live' | 'baked' | 'stale' | 'damaged' | 'outside bake'
  frames: number
  cacheBytes: number
  storageBytes: number
  tick: number
  checkpoints: number
  layers: ReturnType<Panel['read']>[]
}

/** The live solver, the bake and engineering probes share one bounded
 * timeline. One actor owns its own checkpoints. No cache key contains
 * another character's wardrobe or a global document revision. */
export function fabric(options: Options) {
  const cfg = simulationSchema.parse(options.simulation ?? {})
  const grids = definitions(options)
  const panels = grids.map((g) => new Panel(g, cfg, options.cloth === 'light'))
  const rest = bindPose(options)
  const m = garment(options) ? measure(options) : undefined
  const count = panels.reduce((n, p) => n + p.rest.length, 0)
  const sheets: Block[] = panels.map((panel) => ({ panel, positions: panel.rest.map((v) => v.clone()) }))
  let key = '',
    current = -1,
    state: FabricStatus['state'] = 'live',
    lastTick = 0
  let baked: DataView | undefined
  const checkpoints = new Map<number, Snapshot>()
  const snapshot = () => panels.map((p) => p.save())
  const restore = (values: Snapshot) => panels.forEach((p, i) => p.restore(values[i]))
  const mounts = (at: number, link?: MechanismLink) =>
    garment(options) ? evaluate(options, at, link, m).frames : rest
  const bake = options.bake

  function reset() {
    key = ''
    current = -1
    checkpoints.clear()
    baked = undefined
  }
  function ensure(weather: Weather, link?: MechanismLink) {
    const next = inputs(options, link, weather)
    if (next === key) return
    reset()
    key = next
    state = 'live'
    if (bake) {
      if (bake.key !== key || bake.count !== count) state = 'stale'
      else {
        baked = unpack(bake)
        state = baked ? 'baked' : 'damaged'
      }
    }
  }
  function begin(weather: Weather, link?: MechanismLink) {
    const mount = mounts(cfg.start, link)
    for (const panel of panels) panel.start(mount[panel.grid.parent])
    for (let i = -Math.floor(cfg.settle * clothRate); i < 0; i++)
      for (const panel of panels) panel.advance(cfg.start, mount[panel.grid.parent], weather)
    current = 0
    checkpoints.set(0, snapshot())
  }
  function advance(tick: number, weather: Weather, link?: MechanismLink) {
    if (current === -1) begin(weather, link)
    const from = Math.floor(tick / 30) * 30
    if (tick < current || (from > current && checkpoints.has(from))) {
      let seek = from
      while (seek > 0 && !checkpoints.has(seek)) seek -= 30
      restore(checkpoints.get(seek)!)
      current = seek
    }
    while (current < tick) {
      current++
      const at = cfg.start + current / clothRate
      const pose = mounts(at, link)
      for (const panel of panels) panel.advance(at, pose[panel.grid.parent], weather)
      if (current % 30 === 0) checkpoints.set(current, snapshot())
    }
  }
  function sample(time: number, weather: Weather = constant(0), link?: MechanismLink) {
    if (!count || options.cloth === 'off') {
      state = 'off'
      return sheets
    }
    ensure(weather, link)
    const s = Math.max(0, Math.min(time, cfg.pause ?? Infinity, cfg.start + cfg.length) - cfg.start)
    const raw = s * clothRate
    const tick = Math.ceil(raw - 1e-8)
    const alpha = Math.max(0, tick - raw)
    lastTick = tick
    const data = baked && bake && tick < bake.frames ? baked : undefined
    if (baked) state = data ? 'baked' : 'outside bake'
    if (!data) advance(tick, weather, link)
    let offset = 0
    for (const { panel, positions } of sheets) {
      for (let i = 0; i < positions.length; i++) {
        const point = positions[i]
        if (data) {
          const position = (tick * count + offset) * 6
          for (let k = 0; k < 3; k++) {
            const to = data.getInt16(position + 2 * k, true) / 16
            const prior = tick ? data.getInt16(position - count * 6 + 2 * k, true) / 16 : to
            point.setComponent(k, to + alpha * (prior - to))
          }
        } else point.copy(panel.positions[i]).lerp(panel.previous[i], alpha)
        offset++
      }
    }
    return sheets
  }
  function status(): FabricStatus {
    return {
      state,
      frames: bake?.frames ?? 0,
      cacheBytes: checkpoints.size * (count * 9 + panels.length * 14) * 8,
      checkpoints: checkpoints.size,
      storageBytes: bake?.data.length ?? 0,
      tick: lastTick,
      layers: sheets.map(({ panel, positions }) => panel.read(positions)),
    }
  }

  const extras: ExtraJoint[] =
    options.cloth === 'off'
      ? []
      : panels.flatMap((panel) =>
          panel.names.map((name, i) => ({
            name,
            parent: panel.grid.parent,
            rest: frame(localPoint(rest[panel.grid.parent], panel.rest[i])),
          })),
        )
  function sew(index?: Map<string, number>) {
    const surface = new Surface(index)
    for (const panel of panels) {
      const { columns: c, rows: r, tint, parent } = panel.grid
      surface.sheet(c, r, (u, v, x, y) => {
        const id = (c + 1) * y + x
        return {
          point: localPoint(rest[parent], panel.rest[id]),
          skin: options.cloth === 'off' ? parent : panel.names[id],
          color: tint(u, v),
        }
      })
    }
    return surface
  }
  function dress(rig: Rig) {
    if (!panels.length) return
    rig.dress('Storm flap and shoulder tag', sew(rig.index), { side: T.DoubleSide, roughness: 0.82 })
  }
  function drive(poses: Poses, time: number, wind: number, link?: MechanismLink, weather?: Weather) {
    if (options.cloth === 'off') {
      state = 'off'
      return
    }
    for (const { panel, positions } of sample(time, weather ?? constant(wind), link)) {
      const mount = poses[panel.grid.parent]
      for (let j = 0; j < positions.length; j++) poses[panel.names[j]] = asFrame(panel, positions, j, mount)
    }
  }
  function attach(root: T.Group) {
    const material = new T.MeshStandardMaterial({ roughness: 0.8, side: T.DoubleSide, vertexColors: true })
    material.name = panels[0].grid.id
    if (options.cloth === 'off') {
      const fixed = new T.Mesh(sew().geometry(), material)
      fixed.castShadow = fixed.receiveShadow = true
      fixed.name = material.name
      root.add(fixed)
      state = 'off'
      return () => {}
    }
    const index = new Map<string, number>()
    const bones = extras.map(({ name, rest }, i) => {
      const bone = new T.Bone()
      bone.name = name
      bone.position.copy(rest.point)
      bone.userData.semantic = name
      root.add(bone)
      index.set(name, i)
      return bone
    })
    root.updateMatrixWorld(true)
    const skeleton = new T.Skeleton(bones)
    const surface = sew(index)
    const mesh = new T.SkinnedMesh(surface.geometry(), material)
    mesh.bind(skeleton, new T.Matrix4())
    mesh.name = material.name
    mesh.castShadow = mesh.receiveShadow = true
    const bounds = (mesh.boundingBox = new T.Box3())
    const sphere = (mesh.boundingSphere = new T.Sphere())
    root.add(mesh)
    return (time: number, wind: number, direction = 225, weather?: Weather) => {
      const live: Poses = { ...rest }
      drive(live, time, wind, undefined, weather ?? constant(wind, direction))
      bounds.makeEmpty()
      for (const bone of bones) {
        const { point, turn } = live[bone.name]
        bone.position.copy(point)
        bone.quaternion.copy(turn)
        bounds.expandByPoint(point)
      }
      bounds.getBoundingSphere(sphere)
    }
  }
  return { sample, reset, status, dress, extras, drive, attach, count }
}

/** 1/16 mm signed coordinates local to the moving support. Store every
 * 60 Hz simulation sample, including the starting and ending frames.
 * A cancelled or excessive bake never replaces the existing recording. */
export async function bakeFabric(
  options: Options,
  link: MechanismLink | undefined,
  weather: Weather | undefined,
  duration: number,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<FabricBake> {
  signal?.throwIfAborted()
  const cfg = simulationSchema.parse(options.simulation ?? {})
  const env = weather ?? constant(0)
  const engine = fabric({ ...options, bake: undefined, simulation: { ...cfg, pause: undefined } })
  const count = engine.count
  if (!count || options.cloth === 'off') throw Error('Enable a cloth layer before baking.')
  if (!Number.isFinite(duration) || duration <= cfg.start)
    throw Error('Start fabric before the end of the sequence.')
  const frames = Math.ceil(Math.min(cfg.length, duration - cfg.start) * clothRate - 1e-8) + 1
  const bytes = new Uint8Array(frames * count * 6)
  const output = new DataView(bytes.buffer)
  let cursor = 0,
    last = performance.now()
  onProgress?.(0)
  for (let i = 0; i < frames; i++) {
    signal?.throwIfAborted()
    const layers = engine.sample(cfg.start + i / clothRate, env, link)
    for (const layer of layers)
      for (const p of layer.positions)
        for (const n of [p.x, p.y, p.z]) {
          if (!Number.isFinite(n) || Math.abs(n) > 2047)
            throw Error('Fabric exceeded its local span. Check motion and wind.')
          output.setInt16(cursor, Math.round(n * 16), true)
          cursor += 2
        }
    if (performance.now() - last > 18) {
      onProgress?.(i / frames)
      await new Promise((resolve) => setTimeout(resolve, 0))
      last = performance.now()
    }
  }
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16000) binary += String.fromCharCode(...bytes.subarray(i, i + 16000))
  const data = btoa(binary)
  signal?.throwIfAborted()
  onProgress?.(1)
  return {
    format: 'fabric-1',
    fps: 60,
    key: inputs(options, link, env),
    checksum: tag(data),
    count,
    frames,
    data,
  }
}

export function fabricStatus(
  options: Options,
  link: MechanismLink | undefined,
  weather: Weather | undefined,
) {
  const run = fabric(options)
  run.sample(0, weather, link)
  return run.status()
}
