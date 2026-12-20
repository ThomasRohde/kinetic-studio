import type { SceneDocument } from '../core/schema'
import { physicsDependencies, simulationSteps, validatePhysics } from './authority'
import { collisionMeshes } from './mesh'
import type { SimulationOptions, SimulationRequest } from './protocol'

/** Project-sized materials, assets, existing recordings and decorative solids
 * need never be copied into the worker. Retain the full ancestry and driver
 * graph of each body so the ordinary timeline evaluator is still authoritative. */
export function prepareSimulation(project: SceneDocument, options: SimulationOptions): SimulationRequest {
  options.signal?.throwIfAborted()
  validatePhysics(project)
  const steps = simulationSteps(project, options.steps)
  const physics = project.physics!
  const relevant = physicsDependencies(project)
  const doc: SceneDocument = {
    ...project,
    nodes: project.nodes
      .filter((n) => relevant.has(n.id))
      .map((n) => ({ ...n, geometry: null, sourceId: null, material: null })),
    motions: project.motions.filter((m) => m.enabled && relevant.has(m.targetId)),
    physics: { ...physics, bake: undefined },
    selection: [],
    assets: undefined,
    pins: undefined,
    selectionSets: undefined,
  }
  return { doc, steps, meshes: collisionMeshes(project, options.solid) }
}
