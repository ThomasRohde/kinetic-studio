import * as T from 'three'

/** One small, camera-independent view of the underside. Very near surfaces
 * darken a tight patch. A lower frequency layer approximates lost skylight.
 * Both are projected onto the shadow matte, never baked into the model. */
export class ContactMatte {
  private view = new T.OrthographicCamera()
  private field = new T.WebGLRenderTarget(512, 512, {
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    magFilter: T.LinearFilter,
  })
  private depth = new T.ShaderMaterial({
    side: T.DoubleSide,
    toneMapped: false,
    clipping: true,
    vertexShader: `
    #include <clipping_planes_pars_vertex>
    #include <morphtarget_pars_vertex>
    #include <skinning_pars_vertex>
    void main() {
          #include <morphinstance_vertex>
    #include <skinbase_vertex>
    
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
      #include <project_vertex>
      #include <clipping_planes_vertex>
    }`,
    fragmentShader: `
    #include <clipping_planes_pars_fragment>
    void main() {
      #include <clipping_planes_fragment>
      // The ground is at 6.8 percent of the orthographic depth range.
      float h=max(0.,gl_FragCoord.z-.068);
      gl_FragColor=vec4(exp(-h*17.),exp(-h*6.),exp(-h*3.4),1.);
    }`,
  })
  readonly map: { value: T.Texture | null } = { value: null }
  private black = new T.Color(0)
  private hidden = new Map<T.Object3D, number>()
  private ceiling?: number
  locate(center: T.Vector3, floor: number, r: number, local = false) {
    const cam = this.view
    const radius = 1.35 * r
    // Keep an overhead truss out of the near-ground estimate. The key
    // already casts its long shadow. Retain the old range for Original.
    const depth = local ? 0.13 : 0.5
    this.ceiling = local ? floor + 0.932 * depth * r : undefined
    Object.assign(cam, {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: 0.001 * r,
      far: (0.001 + depth) * r,
    })
    cam.position.set(center.x, center.y, floor - (0.001 + 0.068 * depth) * r)
    cam.up.set(0, -1, 0)
    cam.lookAt(center.x, center.y, floor)
    cam.updateProjectionMatrix()
  }
  private elevated(o: T.Object3D) {
    if (this.ceiling === undefined || !(o instanceof T.Mesh) || o instanceof T.InstancedMesh) return false
    const b = o.geometry.boundingBox
    if (!b) return false
    const m = o.matrixWorld.elements
    const z =
      m[14] +
      m[2] * (m[2] < 0 ? b.max.x : b.min.x) +
      m[6] * (m[6] < 0 ? b.max.y : b.min.y) +
      m[10] * (m[10] < 0 ? b.max.z : b.min.z)
    return z > this.ceiling
  }
  write(scene: T.Scene, r: T.WebGLRenderer) {
    const target = r.getRenderTarget()
    const { background, overrideMaterial } = scene
    const enabled = r.shadowMap.enabled
    const sort = r.sortObjects
    try {
      // Grid, selection tools, background and non-casting glass stay out.
      // No callback can see a partially updated frame.
      scene.traverseVisible((o) => {
        if (
          (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points || o instanceof T.Sprite) &&
          (!o.castShadow || this.elevated(o))
        ) {
          this.hidden.set(o, o.layers.mask)
          o.layers.mask = 0
        }
      })
      r.shadowMap.enabled = false
      r.sortObjects = false
      scene.background = this.black
      scene.overrideMaterial = this.depth
      r.setRenderTarget(this.field)
      r.render(scene, this.view)
      this.map.value = this.field.texture
    } finally {
      r.setRenderTarget(target)
      scene.background = background
      scene.overrideMaterial = overrideMaterial
      r.shadowMap.enabled = enabled
      r.sortObjects = sort
      for (const [o, mask] of this.hidden) o.layers.mask = mask
      this.hidden.clear()
    }
  }
  dispose() {
    this.map.value = null
    this.field.dispose()
    this.depth.dispose()
  }
}
