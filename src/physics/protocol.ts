import type { Object3D } from 'three'
import type { SceneDocument, Vec3 } from '../core/schema'
import type { PhysicsBake } from './schema'

/** Own visual subtree in node coordinates, excluding the node and its children. */
export type SolidLookup = (targetId: string) => Object3D | undefined
export interface SimulationOptions {
  steps?: number
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
  solid?: SolidLookup
}
export interface BodyState {
  targetId: string
  position: Vec3
  rotation: Vec3
  linearVelocity: Vec3
  angularVelocity: Vec3
  sleeping: boolean
}
export interface Contact {
  a: string
  b: string
  colliderA: number
  colliderB: number
  start: number
  end: number
  active: boolean
  point?: Vec3
  normal?: Vec3
}
export interface SimulationResult {
  bake: PhysicsBake
  ms: number
  contacts: Contact[]
  contactCount: number
  truncated: boolean
  states: BodyState[]
  warnings: string[]
}

export interface CollisionMesh {
  vertices: Float32Array<ArrayBuffer>
  indices: Uint32Array<ArrayBuffer>
}
export interface SimulationRequest {
  doc: SceneDocument
  meshes: Map<string, CollisionMesh>
  steps: number
}
export type SimulationReply =
  | { kind: 'progress'; fraction: number }
  | { kind: 'result'; result: SimulationResult }
  | { kind: 'error'; message: string }
