import type { Matrix4, Vector3 } from 'three'
import { evaluate, worldMatrices } from '../core/motion'
import { requireMechanicalPose } from '../mechanics/solve'
import { transformed, type MeshData, type Request, type Surface } from './model'

// A worker serves exactly one immutable study. Reuse a posed surface and its
// lazy triangle tree only on exact matrix and ground-normal equality. A rigid
// object still moving in world space never gets an untransformed cached BVH.
export class PoseCache {
  private last?: { time: number; explode?: number; poses: Map<string, Matrix4> }
  private surfaces = new Map<
    string,
    { surface: Surface; charge: number; matrix: Matrix4; normal?: Vector3 }
  >()
  private bytes = 0
  hits = 0
  poseReuses = 0
  matrices({ doc, explode }: Request, time: number) {
    if (this.last?.time === time && this.last.explode === explode) {
      this.poseReuses++
      return this.last.poses
    }
    const frame = evaluate(doc, time, explode)
    requireMechanicalPose(frame, time)
    const poses = worldMatrices(doc, frame)
    this.last = { time, explode, poses }
    return poses
  }
  surface(id: string, meshes: MeshData[], matrix: Matrix4, normal?: Vector3) {
    const c = this.surfaces.get(id)
    if (c) {
      this.surfaces.delete(id)
      if (c.matrix.equals(matrix) && (!normal ? !c.normal : !!c.normal?.equals(normal))) {
        this.surfaces.set(id, c)
        this.hits++
        return c.surface
      }
      this.bytes -= c.charge
    }
    const surface = transformed(meshes, matrix, normal)
    const charge = surface.points.byteLength + surface.index.byteLength + surface.index.length * 48 + 1024
    if (charge <= 96 * 1024 * 1024) {
      while (this.bytes + charge > 96 * 1024 * 1024) {
        const oldest = this.surfaces.keys().next().value!
        this.bytes -= this.surfaces.get(oldest)!.charge
        this.surfaces.delete(oldest)
      }
      this.surfaces.set(id, { surface, charge, matrix: matrix.clone(), normal: normal?.clone() })
      this.bytes += charge
    }
    return surface
  }
}
