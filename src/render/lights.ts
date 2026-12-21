import * as T from 'three'
import { Glow } from './glow'
import { ContactMatte } from './matte'
import { makeStudio } from './finish'
import type { Lighting } from '../core'

/** One shared reflection map, one shadow map. Background and floor are editor
 * infrastructure and never leak into an exported GLB. */
export class LightStage {
  private env?: T.WebGLRenderTarget
  private environment?: Lighting['environment']
  private glow?: Glow
  private matte?: ContactMatte
  private contact = { value: null as T.Texture | null }
  private contactOn = { value: false }
  private bloom?: Lighting['bloom']
  get supportsBloom() {
    return this.renderer.extensions.has('EXT_color_buffer_float')
  }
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
    private renderer: T.WebGLRenderer,
  ) {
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
      shader.uniforms.contactMap = this.contact
      shader.uniforms.contactOn = this.contactOn
      shader.vertexShader =
        'varying vec2 vContact;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vContact=.5+(uv-.5)*vec2(1.,-1.)*(7./2.7);',
        )
      shader.fragmentShader =
        `
        varying vec2 vContact;
        uniform bool contactOn;
        uniform sampler2D contactMap;
        vec3 softField(vec2 p,float l){
          float r=.45*exp2(l)/512.;
          vec2 a=vec2(.92,.39)*r,b=vec2(-a.y,a.x);
          return .25*(textureLod(contactMap,p+a,l).rgb+textureLod(contactMap,p-a,l).rgb
            +textureLod(contactMap,p+b,l).rgb+textureLod(contactMap,p-b,l).rgb);
        }
      ` + shader.fragmentShader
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
        if (contactOn && all(lessThan(abs(vContact-.5),vec2(.5)))) {
          float falloff=1.-smoothstep(.405,.498,max(abs(vContact.x-.5),abs(vContact.y-.5)));
          float ao=.65*softField(vContact,1.3).r+.49*softField(vContact,3.55).g+.31*softField(vContact,5.).b;
          gl_FragColor.a=1.-(1.-gl_FragColor.a)*(1.-falloff*min(.87,ao));
        }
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
    const environment = light.environment ?? 'studio'
    if (!this.env || this.environment !== environment) {
      const next = makeStudio(this.renderer, environment)
      this.scene.environment = next.texture
      this.env?.dispose()
      this.env = next
      this.environment = environment
    }
    const dark = environment === 'darkRim',
      warm = environment === 'warm',
      showroom = environment === 'showroom'
    this.renderer.toneMappingExposure = light.exposure ?? 1.02
    this.bloom = light.bloom
    if (!this.bloom?.enabled || this.bloom.strength === 0) {
      this.glow?.dispose()
      this.glow = undefined
    }
    this.key.color.set(dark ? '#c5deff' : warm ? '#ffdab1' : showroom ? '#fff9f3' : '#fff0dc')
    this.rim.color.set(dark ? '#b5d5ff' : warm ? '#bbd9ff' : '#c3dfff')
    this.key.intensity = (dark ? 0.89 : showroom ? 2.05 : 2.35) * light.intensity
    this.rim.intensity = light.intensity * (dark ? 2.85 : warm ? 1.56 : 1.23)
    this.scene.environmentIntensity = light.envIntensity ?? light.intensity * 0.94
    this.scene.environmentRotation.set(0, 0, angle)
    this.key.position
      .set(
        -Math.cos(angle),
        -Math.sin(angle),
        light.elevation === undefined ? 1.84 : Math.tan(T.MathUtils.degToRad(light.elevation)),
      )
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
    if (environment !== 'studio' && this.floor.visible) {
      this.matte ??= new ContactMatte()
      this.matte.locate(center, box.min.z, r)
      this.contactOn.value = true
      this.renderer.shadowMap.needsUpdate = true
    } else if (this.matte) {
      this.matte.dispose()
      this.matte = undefined
      this.contact.value = null
      this.contactOn.value = false
    }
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
  render(camera: T.Camera) {
    if (this.matte && (this.renderer.shadowMap.autoUpdate || this.renderer.shadowMap.needsUpdate)) {
      this.matte.write(this.scene, this.renderer)
      this.contact.value = this.matte.map.value
    }
    if (this.bloom?.enabled && this.bloom.strength !== 0 && this.supportsBloom) {
      this.glow ??= new Glow(this.renderer)
      this.glow.render(this.scene, camera, this.bloom)
    } else this.renderer.render(this.scene, camera)
  }
  dispose() {
    this.matte?.dispose()
    this.glow?.dispose()
    this.sky.dispose()
    this.env?.dispose()
    this.key.shadow.dispose()
    this.floor.geometry.dispose()
    this.floor.material.dispose()
  }
}
