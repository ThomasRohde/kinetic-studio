import * as T from 'three'
import { Footprints, maxContacts } from './footprint'
import { geometryFragment, geometryVertex, traceFragment, traceVertex } from './contactShader'
import { enableContact, receiver } from './receiver'
import { contactMesh } from './transparency'
import type { QualityReport } from './settings'

function target(depthBuffer: boolean) {
  return new T.WebGLRenderTarget(1, 1, {
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthBuffer,
    generateMipmaps: false,
  })
}

type Strengths = { radius: number; occlusion: number; contact: number }

/** One opaque prepass plus one screen triangle pair. No float target,
 * history buffer, CPU readback or per-part texture. Each field uses
 * 12 GPU bytes per pixel including the depth attachment (at most ~25 MB). */
export class SurfaceContacts {
  private surface = target(true)
  private field = target(false)
  private reference = { value: 1 }
  private lens = new T.Vector4()
  private light = new T.Vector3()
  private center = new T.Vector3()
  private size = new T.Vector2()
  private gate = new T.Vector2()
  private cleared = new T.Color(0)
  private override = new T.ShaderMaterial({
    clipping: true,
    toneMapped: false,
    uniforms: { referenceDepth: this.reference },
    vertexShader: geometryVertex,
    fragmentShader: geometryFragment,
  })
  private feet = new Footprints()
  private includeFeet = false
  private uniforms = {
    contactCount: { value: 0 },
    soleCenters: { value: this.feet.sites },
    viewUp: { value: this.feet.vertical },
    surfaces: { value: this.surface.texture },
    referenceDepth: this.reference,
    fieldSize: { value: this.size },
    lens: { value: this.lens },
    perspective: { value: false },
    light: { value: this.light },
    radius: { value: 1 },
    traceKey: { value: false },
    traceSky: { value: false },
  }
  private trace(high: boolean) {
    return new T.ShaderMaterial({
      defines: {
        MAX_CONTACTS: maxContacts,
        ...(high ? { DIRECTIONS: 9, STEPS: 5, RAY_STEPS: 14 } : { DIRECTIONS: 6, STEPS: 3, RAY_STEPS: 8 }),
      },
      uniforms: this.uniforms,
      vertexShader: traceVertex,
      fragmentShader: traceFragment,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  }
  private standard = this.trace(false)
  private high = this.trace(true)
  private image = new T.Scene()
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.standard)
  private plane = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private masks = new Map<T.Object3D, number>()
  private allocated = false

  constructor(private renderer: T.WebGLRenderer) {
    this.quad.frustumCulled = false
    this.image.add(this.quad)
  }

  private prepare = (o: T.Object3D) => {
    if (this.includeFeet) this.feet.collect(o)
    if (o instanceof T.Mesh && contactMesh(o)) {
      if (Array.isArray(o.material)) o.material.forEach(enableContact)
      else enableContact(o.material)
    } else if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points || o instanceof T.Sprite) {
      // Layers preserve traversal of any opaque descendants.
      this.masks.set(o, o.layers.mask)
      o.layers.mask = 0
    }
  }

  private bind(buffer: T.WebGLRenderTarget) {
    this.renderer.setRenderTarget(buffer)
    if (this.allocated) return true
    const gl = this.renderer.getContext()
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  }

  write(
    scene: T.Scene,
    camera: T.Camera,
    key: T.DirectionalLight,
    { radius, occlusion, contact }: Strengths,
    { fieldWidth: w, fieldHeight: h, effective }: QualityReport,
    living = false,
  ) {
    const r = this.renderer
    const recv = receiver(r)
    recv.clear()
    if (!this.allocated || this.size.x !== w || this.size.y !== h) {
      this.allocated = false
      this.size.set(w, h)
      this.surface.setSize(w, h)
      this.field.setSize(w, h)
    }
    const p = camera.projectionMatrix.elements
    const perspective = camera instanceof T.PerspectiveCamera
    this.uniforms.perspective.value = perspective
    this.uniforms.radius.value = radius
    this.uniforms.traceKey.value = contact > 0
    this.uniforms.traceSky.value = occlusion > 0
    this.lens.set(1 / p[0], 1 / p[5], perspective ? p[8] : -p[12], perspective ? p[9] : -p[13])
    this.light.subVectors(key.position, key.target.position).transformDirection(camera.matrixWorldInverse)
    const z = this.center.copy(key.target.position).applyMatrix4(camera.matrixWorldInverse)
    this.reference.value = Math.max(0.0000001, Math.abs(z.z) || z.length())
    const { background, overrideMaterial } = scene
    const { enabled } = r.shadowMap
    const sort = r.sortObjects
    const previous = r.getRenderTarget()
    try {
      this.includeFeet = living && occlusion > 0
      if (this.includeFeet) this.feet.begin(camera, h)
      scene.traverseVisible(this.prepare)
      this.uniforms.contactCount.value = this.includeFeet ? this.feet.finish() : 0
      if (!this.bind(this.surface)) return false
      scene.background = this.cleared
      scene.overrideMaterial = this.override
      r.shadowMap.enabled = false
      r.sortObjects = false
      r.render(scene, camera)

      if (!this.bind(this.field)) return false
      this.allocated = true
      this.quad.material = effective === 'high' ? this.high : this.standard
      r.render(this.image, this.plane)
    } finally {
      r.setRenderTarget(previous)
      r.shadowMap.enabled = enabled
      r.sortObjects = sort
      scene.background = background
      scene.overrideMaterial = overrideMaterial
      for (const [o, mask] of this.masks) o.layers.mask = mask
      this.masks.clear()
    }
    const size = r.getDrawingBufferSize(this.gate)
    recv.image.value = this.field.texture
    recv.field.value.set(w, h, occlusion, contact)
    // 1.8 contact texels, expressed in the field's log-depth units.
    recv.depth.value.set(
      this.reference.value,
      (3.6 * this.lens.y) / (h * 24 * Math.LN2),
      size.x / w,
      size.y / h,
    )
    return true
  }

  dispose() {
    receiver(this.renderer).clear()
    for (const resource of [
      this.surface,
      this.field,
      this.override,
      this.high,
      this.standard,
      this.quad.geometry,
    ])
      resource.dispose()
  }
}
