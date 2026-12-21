import type { SceneDocument } from '../core/schema'
import { includeMechanics } from '../mechanics/graph'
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
  const mechanical = includeMechanics(project, relevant, { camera: false, sources: false })
  const doc: SceneDocument = {
    // Whitelist the required scene fields. Sound authoring and future
    // optional asset collections have no bearing on the physical solve.
    format: project.format,
    version: project.version,
    units: project.units,
    id: project.id,
    name: project.name,
    revision: project.revision,
    camera: project.camera,
    lighting: project.lighting,
    timeline: project.timeline,
    nodes: project.nodes
      .filter((n) => relevant.has(n.id))
      .map((n) => ({ ...n, geometry: null, sourceId: null, material: null })),
    motions: project.motions.filter((m) => m.enabled && relevant.has(m.targetId)),
    ...mechanical,
    physics: { ...physics, bake: undefined },
    selection: [],
  }
  return { doc, steps, meshes: collisionMeshes(project, options.solid) }
}
