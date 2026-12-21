import * as T from 'three'

/** Mixed or alpha-mapped surfaces are deliberately conservative. A cheap
 * solid depth proxy for a pane or a cutout would cast an opaque silhouette. */
export function contactSurface(m: T.Material) {
  return (
    m instanceof T.MeshStandardMaterial &&
    m.visible &&
    m.colorWrite &&
    m.depthWrite &&
    !m.transparent &&
    !m.alphaMap &&
    !m.alphaTest &&
    m.opacity === 1 &&
    (!(m instanceof T.MeshPhysicalMaterial) || m.transmission === 0)
  )
}
export function contactMesh(o: T.Mesh) {
  return Array.isArray(o.material) ? o.material.every(contactSurface) : contactSurface(o.material)
}

type SortKey = { depth: number; index: number }

/** Sort nearly coincident panes by scene traversal, independent of asset
 * loading / GPU allocation order. Use camera depth before perspective division.
 * Alpha layers never write depth or become opaque variance-shadow casters. */
export class Transparency {
  private keys = new Map<T.Object3D, SortKey>()
  private changedDepth: T.Material[] = []
  private changedShadows: T.Mesh[] = []
  private changedReceivers: T.Mesh[] = []
  private center = new T.Vector3()
  private sort = (a: T.RenderItem, b: T.RenderItem) => {
    const order = a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder
    if (order) return order
    const left = this.keys.get(a.object)
    const right = this.keys.get(b.object)
    if (left && right) return right.depth - left.depth || left.index - right.index
    if (left || right) return left ? -1 : 1
    return b.z - a.z || a.id - b.id
  }

  private prepare(o: T.Mesh, m: T.Material, view: T.Matrix4) {
    if (!(m instanceof T.MeshStandardMaterial)) return
    const glass = m instanceof T.MeshPhysicalMaterial && m.transmission > 0
    if (!(glass || m.transparent)) return
    if (m.transparent && m.depthWrite) {
      this.changedDepth.push(m)
      m.depthWrite = false
    }
    if (glass || m.opacity < 1 || m.alphaMap || m.map?.userData.alpha) {
      if (o.castShadow) {
        this.changedShadows.push(o)
        o.castShadow = false
      }
      // Three also puts variance-shadow receivers in the depth pass.
      if (o.receiveShadow) {
        this.changedReceivers.push(o)
        o.receiveShadow = false
      }
    }
    if (this.keys.has(o)) return
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere()
    const center = this.center
      .copy(o.geometry.boundingSphere!.center)
      .applyMatrix4(o.matrixWorld)
      .applyMatrix4(view)
    // Relative depth bands absorb round-off in equivalent hierarchy / snapshot
    // matrices. A quantized key keeps the comparator transitive.
    const depth = Math.round(Math.log2(Math.max(1e-12, -center.z)) * 100000)
    this.keys.set(o, { depth, index: this.keys.size })
  }

  paint(scene: T.Scene, renderer: T.WebGLRenderer, camera: T.Camera, render: () => void) {
    try {
      camera.updateWorldMatrix(true, false)
      scene.traverseVisible((o) => {
        if (!(o instanceof T.Mesh)) return
        if (Array.isArray(o.material)) {
          for (const m of o.material) this.prepare(o, m, camera.matrixWorldInverse)
        } else this.prepare(o, o.material, camera.matrixWorldInverse)
      })
      if (this.keys.size) renderer.setTransparentSort(this.sort)
      render()
    } finally {
      if (this.keys.size) renderer.setTransparentSort(null)
      this.keys.clear()
      for (const m of this.changedDepth) m.depthWrite = true
      for (const o of this.changedShadows) o.castShadow = true
      for (const o of this.changedReceivers) o.receiveShadow = true
      this.changedDepth.length = this.changedShadows.length = 0
      this.changedReceivers.length = 0
    }
  }
}
