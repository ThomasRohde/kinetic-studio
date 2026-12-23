import * as T from 'three'
import type { GameAction, MotionFile, MotionProperty } from './format'
import type { Rig } from './kinetic'
import { bindMotion } from './motion'

export type Playback = {
  speed?: number
  repeat?: boolean
  policy?: 'replace' | 'blend'
  fadeSeconds?: number
}
type Channel = {
  key: string
  read: () => number[]
  write: (a: ArrayLike<number>) => void
  value: (s: number) => ArrayLike<number>
  rest: number[]
  orientation: boolean
}
type Bound = { action: GameAction; channels: Channel[]; keys: Set<string> }
type Layer = {
  pose: Bound
  time: number
  paused: boolean
  repeat: boolean
  speed: number
  fade?: { from: number[][]; elapsed: number; seconds: number }
}
const fail = (code: string, message: string): never => {
  throw Object.assign(Error(code + ' · ' + message), { code })
}
const finite = (x: number) => (Number.isFinite(x) ? x : fail('TIME', 'Use finite time and speed values.'))
const close = (a: number, b: number) => Math.abs(a - b) < Math.max(1e-5, Math.abs(a) * 1e-7)
function validateAction(a: GameAction) {
  if (
    !a ||
    typeof a.id !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/.test(a.id) ||
    typeof a.name !== 'string' ||
    !a.name.trim() ||
    typeof a.animation !== 'string' ||
    !a.animation ||
    !Array.isArray(a.bindings) ||
    !a.bindings.length ||
    a.bindings.length > 12000 ||
    a.bindings.some(
      (b) =>
        !b ||
        typeof b.partId !== 'string' ||
        !['position', 'quaternion', 'scale', 'deformation'].includes(b.property),
    ) ||
    a.reference !== 'export-start' ||
    !['loop', 'once', 'normalized'].includes(a.playback) ||
    !['rest', 'hold'].includes(a.stop) ||
    !Number.isFinite(a.duration) ||
    a.duration <= 0 ||
    !Array.isArray(a.rangeSeconds) ||
    a.rangeSeconds.length !== 2 ||
    !a.rangeSeconds.every(Number.isFinite) ||
    a.rangeSeconds[0] < 0 ||
    !close(a.duration, a.rangeSeconds[1] - a.rangeSeconds[0])
  )
    fail('ACTION', 'Malformed action or range. Export the original take again.')
}
function bind(rig: Rig, external?: MotionFile) {
  const byName = new Map<string, T.Object3D>()
  const ambiguous = new Set<string>()
  rig.asset.scene.traverse((node) => {
    for (const id of [node.uuid, node.name]) {
      if (!id) continue
      if (byName.has(id) && byName.get(id) !== node) ambiguous.add(id)
      byName.set(id, node)
    }
  })
  const clips = external ? [bindMotion(rig, external).clip] : rig.asset.animations
  const model = external ?? rig.model
  const named = model.actions
  if (named && (!Array.isArray(named) || named.length > 128)) fail('ACTION', 'Too many named actions.')
  const poses = new Map<string, Bound>()
  const names = new Set<string>()
  const animations = new Set<string>()
  let count = 0
  function compile(clip: T.AnimationClip, action?: GameAction) {
    const keys = new Set<string>(),
      physical = new Set<string>(),
      channels: Channel[] = []
    const bindings = new Map<string, GameAction['bindings'][number]>()
    const mask = new Set(action?.bindings.map((b) => b.partId + '/' + b.property))
    if (action && mask.size !== action.bindings.length) fail('ACTION', 'Duplicate binding in ' + action.id)
    for (const t of clip.tracks) {
      const dot = t.name.lastIndexOf('.')
      const label = t.name.slice(0, dot)
      if (ambiguous.has(label)) fail('BINDING', 'Ambiguous node label ' + label)
      const node = byName.get(label)
      const property = t.name.slice(dot + 1) as MotionProperty
      if (!node || !['position', 'quaternion', 'scale', 'morphTargetInfluences'].includes(property))
        return fail('BINDING', 'Cannot bind ' + t.name + ' to an exported transform.')
      let owner: T.Object3D | null = node
      while (owner && !owner.userData.kineticControl && !owner.userData.kineticId && owner !== rig.camera)
        owner = owner.parent
      const control = owner?.userData.kineticControl
      const id: string =
        control?.split('/')[0] ?? (owner === rig.camera ? '$camera' : owner?.userData.kineticId)
      const field = control ? 'deformation' : property
      if (!id || field === 'morphTargetInfluences' || (id !== '$camera' && !rig.parts.has(id)))
        return fail('BINDING', 'Unknown owner for ' + t.name)
      const key = id + '/' + field
      if (action && !mask.has(key)) {
        // A standalone legacy clip can also carry static rest compensation.
        if (external) continue
        return fail('BINDING', 'Unexpected channel ' + key + ' in ' + action.id)
      }
      if (physical.has(t.name)) return fail('BINDING', 'Duplicate channel ' + t.name)
      physical.add(t.name)
      bindings.set(key, { partId: id, property: field })
      keys.add(key)
      const orientation = property === 'quaternion'
      const target =
        property === 'morphTargetInfluences' ? (node as T.Mesh).morphTargetInfluences : node[property]
      const width = Array.isArray(target) ? target.length : orientation ? 4 : 3
      if (
        !target ||
        !width ||
        t.getValueSize() !== width ||
        !t.times.length ||
        !t.values.every(Number.isFinite) ||
        !t.times.every((time, i) => Number.isFinite(time) && time >= 0 && (!i || time > t.times[i - 1])) ||
        (count += t.times.length) > 12000000 ||
        (action && (t.times[0] !== 0 || !close(t.times[t.times.length - 1], action.duration)))
      )
        return fail('KEYS', 'Invalid or truncated ' + key + ' samples.')
      if (orientation)
        for (let i = 0; i < t.values.length; i += 4)
          if (
            Math.abs(Math.hypot(t.values[i], t.values[i + 1], t.values[i + 2], t.values[i + 3]) - 1) > 0.001
          )
            fail('KEYS', 'Invalid quaternion for ' + id)
      const Interpolant = orientation ? T.QuaternionLinearInterpolant : T.LinearInterpolant
      const sampler = new Interpolant(t.times, t.values, width, new Float32Array(width))
      const read = () => (Array.isArray(target) ? [...target] : target.toArray())
      const write = (a: ArrayLike<number>) => {
        if (Array.isArray(target)) {
          for (let i = 0; i < width; i++) target[i] = a[i]
        } else target.fromArray(a)
      }
      channels.push({ key, read, write, value: (s) => sampler.evaluate(s), orientation, rest: read() })
    }
    for (const key of mask)
      if (!keys.has(key))
        fail('BINDING', 'Missing ' + key + ' for ' + action?.id + '. Keep the owner separate.')
    const a: GameAction = action ?? {
      id: 'take',
      name: clip.name || 'Take',
      duration: clip.duration,
      animation: clip.name,
      reference: 'export-start',
      bindings: [...bindings.values()],
      playback: model.timing?.loop ? 'loop' : 'once',
      stop: 'hold',
      rangeSeconds: [0, clip.duration],
    }
    if (poses.has(a.id) || names.has(a.name.toLowerCase()) || animations.has(a.animation))
      fail('ACTION', 'Duplicate action ID, name or animation ' + a.id)
    names.add(a.name.toLowerCase())
    animations.add(a.animation)
    poses.set(a.id, { action: a, channels, keys })
  }
  if (named?.length) {
    for (const a of named) {
      validateAction(a)
      const found = clips.filter((c) => c.name === a.animation)
      if (found.length !== 1 || !close(found[0].duration, a.duration))
        fail('ACTION', 'Missing or ambiguous animation for ' + a.id)
      compile(found[0], a)
    }
  } else if (clips[0] && !(rig.model.level === 'collision' && named)) compile(clips[0])
  return poses
}

/** Deterministic local-channel sampling. Only explicit updates advance time.
 * A layer spanning several owners is replaced as one atomic action. */
export class GameActions {
  private poses = new Map<string, Bound>()
  private layers = new Map<string, Layer>()
  private disposed = false
  constructor(private rigs: Rig[]) {
    for (const rig of rigs) {
      const poses = bind(rig)
      for (const [id, p] of poses) {
        const prior = this.poses.get(id)
        if (prior) {
          const expected =
            rig.model.level === 'collision'
              ? {
                  ...prior.action,
                  bindings: prior.action.bindings.filter((b) => b.property !== 'deformation'),
                }
              : prior.action
          if (JSON.stringify(expected) !== JSON.stringify(p.action))
            fail('BINDING', 'Different masks across levels for ' + id)
          prior.channels.push(...p.channels)
        } else this.poses.set(id, p)
      }
    }
  }
  get list() {
    return [...this.poses.values()].map((p) => p.action)
  }
  get active() {
    return [...this.layers].map(([id, l]) => ({
      id,
      time: l.time,
      paused: l.paused,
      speed: l.speed,
      repeat: l.repeat,
    }))
  }
  private require(id: string) {
    if (this.disposed) return fail('DISPOSED', 'This instance is released.')
    return this.poses.get(id) ?? fail('ACTION', 'Unknown action ' + id)
  }
  add(file: MotionFile, id?: string) {
    const fresh = new Map<string, Bound>()
    for (const rig of this.rigs) {
      if (file.deformation && rig.model.level === 'collision') continue
      const motions = bind(rig, file)
      if (motions.size !== 1) fail('ACTION', 'Use a single standalone action.')
      for (const [original, b] of motions) {
        const key = id ?? original
        if (this.poses.has(key)) fail('CONFLICT', 'Name the additional action with a new ID.')
        if (fresh.has(key)) fresh.get(key)!.channels.push(...b.channels)
        else fresh.set(key, { ...b, action: { ...b.action, id: key } })
      }
    }
    if (!fresh.size) fail('BINDING', 'No compatible levels for this action.')
    for (const [key, b] of fresh) this.poses.set(key, b)
  }
  private layer(id: string, options: Playback = {}) {
    const pose = this.require(id)
    const speed = finite(options.speed ?? 1)
    const fade = finite(options.fadeSeconds ?? 0.2)
    if (fade < 0) fail('TIME', 'Use a nonnegative transition time.')
    const current = this.layers.get(id)
    if (current) return current
    const conflicts = [...this.layers].filter(([, other]) =>
      [...pose.keys].some((k) => other.pose.keys.has(k)),
    )
    if (conflicts.length && options.policy !== 'replace' && options.policy !== 'blend')
      return fail(
        'CONFLICT',
        id + ' overlaps ' + conflicts.map(([key]) => key).join(', ') + '. Choose replace or blend.',
      )
    const layer: Layer = {
      pose,
      time: speed < 0 ? pose.action.duration : 0,
      paused: true,
      speed,
      repeat: options.repeat ?? pose.action.playback === 'loop',
    }
    if (options.policy === 'blend' && fade > 0)
      layer.fade = { from: pose.channels.map((c) => c.read()), elapsed: 0, seconds: fade }
    for (const [key] of conflicts) this.layers.delete(key)
    this.layers.set(id, layer)
    return layer
  }
  private apply(layer: Layer) {
    const { pose, time, fade } = layer
    const x = fade ? Math.min(1, fade.elapsed / fade.seconds) : 1
    for (let i = 0; i < pose.channels.length; i++) {
      const c = pose.channels[i],
        value = c.value(time)
      if (!fade || x === 1) c.write(value)
      else if (c.orientation) {
        const q = new T.Quaternion().fromArray(fade.from[i])
        c.write(q.slerp(new T.Quaternion().fromArray(value), x).toArray())
      } else c.write(fade.from[i].map((v, j) => v + (value[j] - v) * x))
    }
    if (x === 1) layer.fade = undefined
  }
  play(id: string, options: Playback = {}) {
    const l = this.layer(id, options)
    if (options.speed !== undefined) l.speed = options.speed
    if (options.repeat !== undefined) l.repeat = options.repeat
    if (l.speed >= 0 && l.time === l.pose.action.duration) l.time = 0
    else if (l.speed < 0 && l.time === 0) l.time = l.pose.action.duration
    l.paused = false
    this.apply(l)
  }
  crossfade(id: string, seconds: number) {
    this.play(id, { policy: 'blend', fadeSeconds: seconds })
  }
  pause(id: string) {
    this.require(id)
    const l = this.layers.get(id)
    if (l) l.paused = true
  }
  reverse(id: string) {
    const l = this.layers.get(id)
    this.play(id, { speed: -(l?.speed || 1) })
  }
  speed(id: string, rate: number) {
    const value = finite(rate)
    this.layer(id).speed = value
  }
  seek(id: string, seconds: number, options: Playback = {}) {
    const value = finite(seconds)
    const l = this.layer(id, options)
    l.time = T.MathUtils.clamp(value, 0, l.pose.action.duration)
    this.apply(l)
  }
  sample(id: string, phase: number, options: Playback = {}) {
    this.seek(id, finite(phase) * this.require(id).action.duration, options)
  }
  stop(id: string, how?: 'rest' | 'hold') {
    const a = this.require(id)
    if (!this.layers.delete(id)) return
    if ((how ?? a.action.stop) === 'rest') for (const c of a.channels) c.write(c.rest)
  }
  update(dt: number) {
    if (finite(dt) < 0) fail('TIME', 'Pass elapsed seconds and use a negative playback speed for reverse.')
    for (const l of this.layers.values()) {
      if (l.paused && !l.fade) continue
      if (l.fade) l.fade.elapsed += dt
      if (!l.paused) {
        const t = l.time + dt * l.speed,
          d = l.pose.action.duration
        l.time = l.repeat ? T.MathUtils.euclideanModulo(t, d) : T.MathUtils.clamp(t, 0, d)
        if (!l.repeat && ((l.speed > 0 && t >= d) || (l.speed < 0 && t <= 0))) l.paused = true
      }
      this.apply(l)
    }
  }
  dispose() {
    this.layers.clear()
    this.poses.clear()
    this.disposed = true
  }
}
