import * as T from 'three'
import { makeStudio } from './finish'
import type { Lighting } from '../core'

/** One shared reflection map, one shadow map. Background and floor are editor
 * infrastructure and never leak into an exported GLB. */
export class LightStage {
  private env: T.WebGLRenderTarget
  private key = new T.DirectionalLight('#fff0dc', 2)
  private rim = new T.DirectionalLight('#c3dfff', 1.8)
  private floor = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShadowMaterial({ opacity: 0.32, depthWrite: false }),
  )
  private sky = new T.CanvasTexture(
    typeof document === 'undefined' ? new OffscreenCanvas(768, 768) : document.createElement('canvas'),
  )
  private last = ''
  constructor(
    private scene: T.Scene,
    renderer: T.WebGLRenderer,
  ) {
    this.env = makeStudio(renderer)
    scene.environment = this.env.texture
    this.sky.colorSpace = T.SRGBColorSpace
    scene.background = this.sky
    const key = this.key
    key.castShadow = true
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.radius = 4
    key.shadow.blurSamples = 8
    key.shadow.bias = -0.00015
    this.rim.position.set(0.9, 0.6, 0.35)
    this.floor.receiveShadow = true
    // The matte also closes the depth field for the variance filter. Fade out
    // before its light-space boundary, where the blur kernel clips.
    this.floor.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <shadowmap_vertex>',
        `
        #include <shadowmap_vertex>
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
         vDirectionalShadowCoord[0].z -= .0017;
        #endif`,
      )
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <tonemapping_fragment>',
        `
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
         vec3 sc = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
         vec2 edge = abs(sc.xy*2.-1.);
         gl_FragColor.a *= (1.-smoothstep(.84,.98,max(edge.x,edge.y))) * (1.-smoothstep(.82,.92,sc.z));
        #endif
        #include <tonemapping_fragment>`,
      )
    }
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = T.VSMShadowMap
    this.scene.add(key, key.target, this.rim, this.floor)
  }
  preview(level: number) {
    const shadow = this.key.shadow
    const size = [1024, 640, 384][level]
    if (size === shadow.mapSize.x) return false
    shadow.mapSize.set(size, size)
    shadow.map?.setSize(size, size)
    shadow.radius = 4 * (size / 1024)
    shadow.blurSamples = [8, 6, 4][level]
    return true
  }
  update(light: Lighting, box: T.Box3) {
    const { center, radius } = box.getBoundingSphere(new T.Sphere())
    const r = radius > 0 ? radius : 45
    const angle = T.MathUtils.degToRad(light.azimuth)
    this.key.intensity = 2.35 * light.intensity
    this.rim.intensity = light.intensity * 1.23
    this.scene.environmentIntensity = light.intensity * 0.94
    this.scene.environmentRotation.set(0, 0, angle)
    this.key.position
      .set(-Math.cos(angle), -Math.sin(angle), 1.84)
      .setLength(r * 3.5)
      .add(center)
    this.key.target.position.copy(center)
    this.key.castShadow = light.shadows
    this.key.shadow.normalBias = r * 0.001
    const cam = this.key.shadow.camera
    Object.assign(cam, {
      left: -r * 1.4,
      right: r * 1.4,
      bottom: -r * 1.4,
      top: r * 1.4,
      near: r * 0.5,
      far: r * 8,
    })
    cam.updateProjectionMatrix()
    this.floor.visible = light.shadows && !box.isEmpty()
    this.floor.position.set(center.x, center.y, box.isEmpty() ? 0 : box.min.z - r * 0.003)
    this.floor.scale.setScalar(r * 7)
    if (this.last === light.background) return
    this.last = light.background
    const el = this.sky.image as HTMLCanvasElement
    el.width = el.height = 768
    const ctx = el.getContext('2d')!
    const gradient = ctx.createRadialGradient(360, 250, 0, 360, 260, 630)
    const color = new T.Color(light.background)
    gradient.addColorStop(0, color.clone().multiplyScalar(2.6).getStyle())
    gradient.addColorStop(0.75, color.getStyle())
    gradient.addColorStop(1, color.clone().multiplyScalar(0.75).getStyle())
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 768, 768)
    this.sky.needsUpdate = true
  }
  dispose() {
    this.sky.dispose()
    this.env.dispose()
    this.key.shadow.dispose()
    this.floor.geometry.dispose()
    this.floor.material.dispose()
  }
}
