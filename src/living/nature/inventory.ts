import * as T from 'three'
import type { Cast } from '../runtime'
import type { FabricStatus } from '../people/fabric'

function totals() {
  return {
    meshes: 0,
    triangles: 0,
    plants: 0,
    animals: 0,
    person: 0,
    plantLevels: [0, 0, 0, 0],
    animalLevels: [0, 0, 0, 0],
  }
}

/** One read-only census requested between timed passes. Report attached,
 * submitted and individual conservative bounds separately. No object names,
 * transforms or source data leave the scene. The renderer counters separately
 * include secondary passes, shadows, compositing and editor overlays. */
export function viewportInventory(root: T.Group, camera: T.Camera, cast: Cast, time: number) {
  const view = new T.Frustum().setFromProjectionMatrix(
    new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  )
  const frames = new Map<T.Object3D, string>()
  const total = totals(),
    submitted = totals(),
    perInstance = totals()
  const cloth: { state: string; layers: number; cacheBytes: number }[] = []
  const buffers = new Set<ArrayBufferLike>(),
    textures = new Map<T.Texture['source'], { width: number; height: number; mipmaps: boolean }>()
  const seenPeople = [new Set<T.Object3D>(), new Set<T.Object3D>(), new Set<T.Object3D>()]
  let bones = 0,
    jointChains = 0,
    invalid = 0
  for (const entry of cast.values()) {
    const recipe = entry.source.recipe
    frames.set(entry.frame, recipe.kind)
    if (recipe.kind === 'person') jointChains += 4
    const engine = entry.instance as { simulation?: { status(): FabricStatus } }
    if (engine.simulation) {
      const { state, layers, cacheBytes } = engine.simulation.status()
      cloth.push({ state, layers: layers.length, cacheBytes })
    }
  }
  const m = new T.Matrix4(),
    sphere = new T.Sphere()
  function visit(o: T.Object3D, enabled: boolean, actor?: T.Object3D) {
    if (!o.matrixWorld.elements.every(Number.isFinite)) invalid++
    if (o instanceof T.Bone) bones++
    if (frames.has(o)) actor = o
    enabled = enabled && o.visible
    if (o instanceof T.Mesh) {
      const plant = o instanceof T.InstancedMesh && Array.isArray(o.userData.planting)
      const wildlife = o instanceof T.SkinnedMesh && !!o.parent?.userData.wildlifeId
      const count = o instanceof T.InstancedMesh ? o.count : 1
      const g: T.BufferGeometry = o.geometry
      const triangles = (g.index?.count ?? g.attributes.position.count) / 3
      if (wildlife && o.parent?.userData.species !== 'raven') jointChains += 4
      for (const a of Object.values(g.attributes)) buffers.add(a.array.buffer)
      if (g.index) buffers.add(g.index.array.buffer)
      if (o instanceof T.InstancedMesh) {
        buffers.add(o.instanceMatrix.array.buffer)
        if (o.instanceColor) buffers.add(o.instanceColor.array.buffer)
      }
      for (const material of [o.material].flat())
        for (const item of Object.values(material)) {
          if (item instanceof T.Texture && item.image?.width && item.image?.height)
            textures.set(item.source, {
              width: item.image.width,
              height: item.image.height,
              mipmaps: item.generateMipmaps,
            })
        }
      const level = Number(/L([0-3])$/.exec(g.name)?.[1] ?? 0)
      function add(target: ReturnType<typeof totals>, index: number, n: number) {
        if (!n) return
        target.meshes++
        target.triangles += triangles * n
        if (plant) {
          target.plants += n
          target.plantLevels[level] += n
        }
        if (wildlife) {
          target.animals++
          target.animalLevels[level]++
        }
        if (actor && frames.get(actor) === 'person') seenPeople[index].add(actor)
      }
      add(total, 0, count)
      if (
        enabled &&
        camera.layers.test(o.layers) &&
        [o.material].flat().some((m) => m.visible) &&
        (!o.frustumCulled || view.intersectsObject(o))
      ) {
        add(submitted, 1, count)
        let visible = count
        if (plant && o instanceof T.InstancedMesh && g.boundingSphere) {
          visible = 0
          for (let i = 0; i < count; i++) {
            o.getMatrixAt(i, m)
            sphere.copy(g.boundingSphere).applyMatrix4(m.premultiply(o.matrixWorld))
            if (view.intersectsSphere(sphere)) visible++
          }
        }
        add(perInstance, 2, visible)
      }
    }
    for (const child of o.children) visit(child, enabled, actor)
  }
  visit(root, true)
  total.person = seenPeople[0].size
  submitted.person = seenPeople[1].size
  perInstance.person = seenPeople[2].size
  return {
    time,
    total,
    submitted,
    perInstance,
    bones,
    jointChains,
    cloth,
    invalid,
    textures: [...textures.values()],
    geometryBytes: [...buffers].reduce((n, b) => n + b.byteLength, 0),
  }
}
