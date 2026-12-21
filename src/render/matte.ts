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
    vertexShader: `
    void main() {
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader: `
    void main() {
      // The ground is at 6.8 percent of the orthographic depth range.
      float h=max(0.,gl_FragCoord.z-.068);
      gl_FragColor=vec4(exp(-h*17.),exp(-h*6.),exp(-h*3.4),1.);
    }`,
  })
  readonly map: { value: T.Texture | null } = { value: null }
  private black = new T.Color(0)
  private hidden: T.Object3D[] = []
  locate(center: T.Vector3, floor: number, r: number) {
    const cam = this.view
    const radius = 1.35 * r
    Object.assign(cam, {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: 0.001 * r,
      far: 0.501 * r,
    })
    cam.position.set(center.x, center.y, floor - 0.035 * r)
    cam.up.set(0, -1, 0)
    cam.lookAt(center.x, center.y, floor)
    cam.updateProjectionMatrix()
  }
  write(scene: T.Scene, r: T.WebGLRenderer) {
    const target = r.getRenderTarget()
    const { background, overrideMaterial } = scene
    const enabled = r.shadowMap.enabled
    try {
      // Grid, selection tools, background and non-casting glass stay out.
      // No callback can see a partially updated frame.
      scene.traverseVisible((o) => {
        if (
          (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points || o instanceof T.Sprite) &&
          !o.castShadow
        ) {
          o.visible = false
          this.hidden.push(o)
        }
      })
      r.shadowMap.enabled = false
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
      for (const o of this.hidden) o.visible = true
      this.hidden.length = 0
    }
  }
  dispose() {
    this.map.value = null
    this.field.dispose()
    this.depth.dispose()
  }
}
