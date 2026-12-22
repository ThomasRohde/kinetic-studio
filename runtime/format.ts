/** Data contract shared by the standalone example and the exporter.
 * No editor import is needed to read glTF extras or a motion file. */
export type XYZ = [number, number, number]
export type Trs = { position: XYZ; rotation: XYZ; scale: XYZ; pivot: XYZ }
export type Part = {
  id: string
  name: string
  parentId: string | null
  sourceId?: string
  mirror?: string
  rest: Trs
  baked?: Trs
  semantic?: {
    role?: string
    point?: XYZ
    jointAxis?: XYZ
    independent?: boolean
    category?: string
    interactionId?: string
    lod?: 'preserve' | 'near' | 'medium'
    collision?: 'none' | 'box' | 'sphere' | 'capsule' | 'compound' | 'mesh' | 'hull' | 'manual'
    proxies?: {
      kind: 'box' | 'sphere' | 'cylinder' | 'capsule'
      position?: XYZ
      rotation?: XYZ
      size?: XYZ
      radius?: number
      height?: number
      length?: number
    }[]
    custom?: { key: string; value: string | number | boolean }[]
  }
}
export type Socket = {
  id: string
  name?: string
  targetId: string
  position: XYZ
  rotation: XYZ
  axis: XYZ
  role?: string
}
export type LensKey = [number, 'perspective' | 'orthographic', number, number]
export type Timing = {
  name: string
  duration: number
  fps: number
  loop: boolean
  loopRange?: [number, number] | null
  aspect: number
  lens: LensKey[]
  sourceStart?: number
  events?: [number, string, string][]
}
export type GameAction = {
  id: string
  name: string
  animation: string
  duration: number
  bindings: { partId: string; property: Property | 'deformation' }[]
  rangeSeconds: [number, number]
  playback: 'normalized' | 'once' | 'loop'
  stop: 'hold' | 'rest'
  reference: 'export-start'
}
export type Model = {
  format: 'kinetic-model'
  capabilities?: { version: 1; required: string[] }
  actions?: GameAction[]
  version: 1
  fingerprint: string
  source: { id: string; name: string; revision: number; version: number }
  frame: 'Z-up-mm/XYZ-deg'
  camera: 'Y-up-m'
  view?: { position: XYZ; quaternion: [number, number, number, number] }
  parts: Part[]
  sockets: Socket[]
  colliders?: ProxyShape[]
  audioAnchors?: string[]
  groups?: { id: string; name: string; ids: string[] }[]
  explodes?: { targetId: string; offset: XYZ }[]
  cameraShots?: { id: string; name: string; start: number; end: number }[]
  assemblies?: { id: string; rootId: string }[]
  occurrences?: { id: string; definitionId: string }[]
  timing?: Timing
  level?: 'full' | 'medium' | 'distant' | 'collision'
  aspect?: number
}
export type Property = 'position' | 'quaternion' | 'scale'
export type Channel<A = number[]> = { id: string; property: Property; times: A; values: A }
export type MotionProperty = Property | 'morphTargetInfluences'
export type Deformation = {
  encoding: 'base64-f32le'
  times: string
  pose: { key: string; trs: number[] }[]
  curves: { key: string; property: MotionProperty; values: string }[]
}
export type MotionFile = Omit<Model, 'format' | 'version'> & {
  format: 'kinetic-clip'
  version: 1 | 2
  deformation?: Deformation
  kineticLiving?: unknown
  timing: Timing
  channels: Channel[]
}
export type SourceRange = [
  id: string,
  vertex: number,
  vertices: number,
  face: number,
  triangles: number,
  region?: string,
]
export type ProxyShape = {
  id: string
  kind: 'box' | 'sphere' | 'capsule' | 'cylinder' | 'hull' | 'mesh'
  moving: boolean
  body: 'fixed' | 'dynamic' | 'kinematic'
  category?: string
  offset: XYZ
  rotation: XYZ
  size?: XYZ
  radius?: number
  height?: number
  length?: number
}
