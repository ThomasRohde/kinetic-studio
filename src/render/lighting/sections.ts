import * as T from 'three'

/** Three deliberately drops global clipping while rendering a shadow map.
 * Mirror the active sections onto depth-material variants for this frame.
 * Material and renderer ownership stay with the assembly and its inspector. */
export class SectionShadows {
  private prior = new Map<T.Material, Pick<T.Material, 'clippingPlanes' | 'clipShadows'>>()
  private active = false

  paint(scene: T.Scene, renderer: T.WebGLRenderer, render: () => void) {
    const planes = renderer.clippingPlanes
    if (!planes.length) {
      if (this.active) renderer.shadowMap.needsUpdate = true
      this.active = false
      return render()
    }
    const local = renderer.localClippingEnabled
    this.active = true
    try {
      renderer.localClippingEnabled = true
      renderer.shadowMap.needsUpdate = true
      scene.traverseVisible((o) => {
        if (!(o instanceof T.Mesh) || !(o.receiveShadow || o.castShadow)) return
        const mirror = (m: T.Material) => {
          if (this.prior.has(m)) return
          this.prior.set(m, { clippingPlanes: m.clippingPlanes, clipShadows: m.clipShadows })
          m.clippingPlanes = m.clippingPlanes?.length ? [...m.clippingPlanes, ...planes] : planes
          m.clipShadows = true
        }
        if (Array.isArray(o.material)) o.material.forEach(mirror)
        else mirror(o.material)
      })
      render()
    } finally {
      renderer.localClippingEnabled = local
      for (const [m, prior] of this.prior) Object.assign(m, prior)
      this.prior.clear()
    }
  }
}
