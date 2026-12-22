import * as T from 'three'

// The instance normal transform is exact only for perpendicular basis axes.
// Use original meshes for sheared chains and reflected/degenerate transforms.
function compatible(m: T.Matrix4) {
  const a = m.elements
  const x = a[0] ** 2 + a[1] ** 2 + a[2] ** 2,
    y = a[4] ** 2 + a[5] ** 2 + a[6] ** 2,
    z = a[8] ** 2 + a[9] ** 2 + a[10] ** 2
  const xy = a[0] * a[4] + a[1] * a[5] + a[2] * a[6],
    xz = a[0] * a[8] + a[1] * a[9] + a[2] * a[10],
    yz = a[4] * a[8] + a[5] * a[9] + a[6] * a[10]
  return (
    xy * xy <= 1e-12 * x * y && xz * xz <= 1e-12 * x * z && yz * yz <= 1e-12 * y * z && m.determinant() > 0
  )
}

// Assembly.pose and seekLiving already evaluated all the sources. Three
// only needs to know this identity layer's matrix when a parent changes.
class EvaluatedLayer extends T.Group {
  override updateMatrixWorld() {
    this.updateWorldMatrix(false, false)
  }
}

/**
 * A temporary drawing layer for repeated opaque parts. The assembly keeps
 * every source mesh for picking, outlines, captures, physics and export.
 * Visibility and hardware layer are restored before returning to the editor.
 */
export class PreviewBatches {
  private generation = -1
  private groups: { sources: T.Mesh[]; draw: T.InstancedMesh }[] = []
  private layer = new T.Group()
  private singles?: T.Group
  private silhouettes?: EvaluatedLayer

  private rebuild(model: T.Group, generation: number, actors: Iterable<{ frame: T.Group }>) {
    this.dispose()
    this.generation = generation
    const bySurface = new Map<string, T.Mesh[]>()
    const meshes: T.Mesh[] = []
    let ordinary = true
    const dynamic = new Set<T.Object3D>(Array.from(actors, (a) => a.frame))
    const live: T.Object3D[] = []
    function collect(o: T.Object3D) {
      if (!o.visible) return
      // Living occurrences can change meshes and LODs on any seek.
      // Keep each animated subtree (including hidden variants) intact.
      if (dynamic.has(o)) {
        live.push(o)
        return
      }
      for (const child of o.children) collect(child)
      if (!(o instanceof T.Mesh)) {
        if (o instanceof T.Line || o instanceof T.Points || o instanceof T.Sprite) ordinary = false
        return
      }
      if (
        o.children.length ||
        o instanceof T.InstancedMesh ||
        o instanceof T.SkinnedMesh ||
        o.morphTargetInfluences
      ) {
        ordinary = false
        return
      }
      meshes.push(o)
      const m = o.material
      if (
        !(m instanceof T.MeshStandardMaterial) ||
        m.transparent ||
        (m instanceof T.MeshPhysicalMaterial && m.transmission > 0)
      )
        return
      const key = [o.geometry.id, m.id, o.castShadow, o.receiveShadow].join('/')
      const sources = bySurface.get(key)
      if (sources) sources.push(o)
      else bySurface.set(key, [o])
    }
    collect(model)
    let groups = [...bySurface.values()].filter((s) => s.length >= 3)
    // Avoid extra GPU programs and buffers for just a handful of fasteners.
    if (groups.reduce((saved, s) => saved + s.length - 1, 0) < 24) groups = []
    for (const sources of groups) {
      const first = sources[0]
      const draw = new T.InstancedMesh(first.geometry, first.material, sources.length)
      draw.castShadow = first.castShadow
      draw.receiveShadow = first.receiveShadow
      draw.instanceMatrix.setUsage(T.DynamicDrawUsage)
      this.layer.add(draw)
      this.groups.push({ sources, draw })
    }
    if (ordinary && (meshes.length >= 256 || live.length)) {
      // Pose has already written the owner and imported mesh matrices. Reuse
      // those exact world transforms in all live light and shadow passes.
      // Drawing proxies own neither materials nor buffers.
      const batched = new Set(groups.flat())
      this.singles = new EvaluatedLayer()
      // The drawing layer only borrows a reference. Keep real parents so
      // skin, attachment and camera calculations retain world coordinates.
      this.singles.children.push(...live)
      this.silhouettes = new EvaluatedLayer()
      this.silhouettes.children.push(...live)
      for (const source of meshes) {
        if (batched.has(source)) continue
        this.silhouettes.children.push(source)
        const mesh = new T.Mesh(source.geometry, source.material)
        mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false
        mesh.matrixWorld = source.matrixWorld
        mesh.castShadow = source.castShadow
        mesh.receiveShadow = source.receiveShadow
        mesh.renderOrder = source.renderOrder
        mesh.layers.mask = source.layers.mask
        mesh.frustumCulled = source.frustumCulled
        this.singles.add(mesh)
      }
    }
  }

  paint(
    scene: T.Scene,
    root: T.Group,
    generation: number,
    render: () => void,
    actors: Iterable<{ frame: T.Group }> = [],
  ) {
    if (generation !== this.generation) this.rebuild(root, generation, actors)
    if (!this.groups.length && !this.singles) return render()
    let slot = -1
    try {
      for (const { sources, draw } of this.groups) {
        draw.visible = sources.every((s) => compatible(s.matrixWorld))
        if (!draw.visible) continue
        for (let i = 0; i < sources.length; i++) {
          const source = sources[i]
          draw.setMatrixAt(i, source.matrixWorld)
          source.visible = false
        }
        draw.instanceMatrix.needsUpdate = true
        draw.boundingSphere = null
      }
      if (this.singles && root.parent === scene && this.groups.every((g) => g.draw.visible)) {
        slot = scene.children.indexOf(root)
        scene.remove(root)
        scene.add(this.singles)
      }
      scene.add(this.layer)
      render()
    } finally {
      this.layer.removeFromParent()
      if (slot >= 0) {
        this.singles!.removeFromParent()
        scene.add(root)
        scene.children.pop()
        scene.children.splice(slot, 0, root)
      }
      for (const { sources, draw } of this.groups)
        if (draw.visible) for (const source of sources) source.visible = true
    }
  }
  /**
   * Immediately after paint, borrow its evaluated layers for the mask pass.
   * Non-selected hardware still tests depth. Pull highlighted instances out of
   * the occluder batch, preserving primary and secondary colours even at ties.
   * No extra instance buffers or persistent changes to the part tree.
   */
  mask(root: T.Group, generation: number, occluder: T.Material, drawMask: (layer: T.Group) => void) {
    const layer = this.silhouettes
    if (!layer || generation !== this.generation || !this.groups.every((g) => g.draw.visible))
      return drawMask(root)
    const length = layer.children.length
    const original: (T.Material | T.Material[])[] = []
    try {
      for (const { sources, draw } of this.groups) {
        let n = 0
        for (const mesh of sources) {
          if (mesh.material !== occluder) layer.children.push(mesh)
          else draw.setMatrixAt(n++, mesh.matrixWorld)
        }
        original.push(draw.material)
        draw.count = n
        draw.material = occluder
        if (!n) continue
        draw.instanceMatrix.needsUpdate = true
        draw.boundingSphere = null
        layer.children.push(draw)
      }
      drawMask(layer)
    } finally {
      layer.children.length = length
      for (let i = 0; i < original.length; i++) {
        const { draw, sources } = this.groups[i]
        draw.material = original[i]
        draw.count = sources.length
        draw.boundingSphere = null
      }
    }
  }
  dispose() {
    this.silhouettes = undefined
    for (const { draw } of this.groups) draw.dispose()
    this.layer.clear()
    this.singles = undefined
    this.groups = []
    this.generation = -1
  }
}
