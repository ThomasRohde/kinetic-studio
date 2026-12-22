import * as T from 'three'
import type { Climate } from '../living/schema'
import { Horizon } from './lighting/horizon'
import { Glow } from './glow'
import { ContactMatte } from './matte'
import { makeStudio } from './finish'
import { SurfaceContacts } from './lighting/contacts'
import { SectionShadows } from './lighting/sections'
import { Transparency } from './lighting/transparency'
import { defaults, planContacts, previewQuality, type Rendering } from './lighting/settings'
import type { Lighting, Camera } from '../core'

/** One shared reflection map, one shadow map. Background and floor are editor
 * infrastructure and never leak into an exported GLB. */
export class LightStage {
  private level = 0
  private settings?: Rendering
  private report = previewQuality(undefined, 0)
  private detail = 0
  private radius = 45
  private context = new T.Vector3()
  private direction = new T.Vector3()
  private focusWidth = 0
  private field?: SurfaceContacts
  private failedGate = ''
  private size = new T.Vector2()
  private transparency = new Transparency()
  private sections = new SectionShadows()
  private floorContact = { value: 1 }
  private fallback?: T.HemisphereLight
  get quality() {
    return this.report
  }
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
  private horizon?: Horizon
  private weather?: Climate
  private seconds = 0
  outside(weather: Climate | undefined, time: number) {
    this.seconds = time
    this.weather = weather
    if (this.horizon && (!weather?.sky || weather.sky === 'studio')) {
      this.scene.background = this.sky
      this.horizon.dispose()
      this.horizon = undefined
    }
  }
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
      shader.uniforms.floorContact = this.floorContact
      shader.vertexShader =
        'varying vec2 vContact;\n#include <clipping_planes_pars_vertex>\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vContact=.5+(uv-.5)*vec2(1.,-1.)*(7./2.7);',
        )
      shader.fragmentShader =
        `
        #include <clipping_planes_pars_fragment>
        varying vec2 vContact;
        uniform bool contactOn;
        uniform float floorContact;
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
        #include <clipping_planes_vertex>
        #include <shadowmap_vertex>
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
         vDirectionalShadowCoord[0].z -= .0017;
        #endif`,
      )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <logdepthbuf_fragment>',
          '#include <clipping_planes_fragment>\n#include <logdepthbuf_fragment>',
        )
        .replace(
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
          gl_FragColor.a=1.-(1.-gl_FragColor.a)*(1.-falloff*min(.87,ao)*floorContact);
        }
        #include <tonemapping_fragment>`,
        )
    }
    renderer.shadowMap.enabled = true
    const half = this.supportsBloom || renderer.extensions.has('EXT_color_buffer_half_float')
    renderer.shadowMap.type = half ? T.VSMShadowMap : T.PCFShadowMap
    if (!half) {
      this.fallback = new T.HemisphereLight('#e1eeff', '#adb2bd', 1)
      this.fallback.position.set(0, 0, 1)
      scene.add(this.fallback)
    }
    this.scene.add(key, key.target, this.rim, this.floor)
  }
  preview(level: number) {
    const next = level >= 3 ? 3 : level >= 2 ? 2 : level >= 1 ? 1 : 0
    if (this.level === next) return false
    this.level = next
    this.syncQuality()
    return true
  }
  private syncQuality() {
    this.report = previewQuality(this.settings, this.level)
    const size = Math.min(this.renderer.capabilities.maxTextureSize, this.report.shadowSize)
    this.report.shadowSize = size
    const shadow = this.key.shadow
    shadow.mapSize.set(size, size)
    shadow.map?.setSize(size, size)
    shadow.radius = Math.min(6, 4 * (size / 1024))
    shadow.blurSamples = size >= 2048 ? 12 : size >= 1024 ? 8 : size >= 640 ? 6 : 4
    this.renderer.shadowMap.needsUpdate = true
    const contacts = this.report.effective === 'high' || this.report.effective === 'standard'
    const ground = this.settings?.contactShadows ?? defaults.contactShadows
    this.floorContact.value = !this.settings
      ? 1
      : this.environment === 'studio'
        ? ground * 0.74
        : Math.sqrt(ground)
    this.contactOn.value =
      this.floor.visible && (this.settings ? contacts && ground > 0 : this.environment !== 'studio')
    if (this.contactOn.value) {
      this.matte ??= new ContactMatte()
      this.matte.locate(
        this.context,
        this.floor.position.z + this.radius * 0.003,
        this.radius,
        Boolean(this.settings),
      )
    } else if (this.matte) {
      this.matte.dispose()
      this.matte = undefined
      this.contact.value = null
    }
    if (!contacts) this.releaseField()
  }
  private releaseField() {
    this.field?.dispose()
    this.field = undefined
  }
  update(light: Lighting, box: T.Box3) {
    const { center, radius } = box.getBoundingSphere(new T.Sphere())
    const r = radius > 0 ? radius : 45
    const angle = T.MathUtils.degToRad(light.azimuth)
    const environment = light.environment ?? 'studio'
    this.radius = r
    this.context.copy(center)
    this.focusWidth = 0
    this.renderer.shadowMap.type = this.fallback ? T.PCFShadowMap : T.VSMShadowMap
    if (this.settings?.quality !== light.rendering?.quality) this.failedGate = ''
    this.settings = light.rendering
    this.key.shadow.bias = -0.00015
    const detail = this.settings ? (this.settings.reflection ?? defaults.reflection) : 0
    if (this.fallback) {
      this.fallback.intensity = (light.envIntensity ?? light.intensity * 0.94) * 1.65
    } else if (!this.env || this.environment !== environment || this.detail !== detail) {
      const next = makeStudio(this.renderer, environment, detail)
      this.scene.environment = next.texture
      this.env?.dispose()
      this.env = next
      this.detail = detail
    }
    this.environment = environment
    const dark = environment === 'darkRim',
      warm = environment === 'warm',
      showroom = environment === 'showroom'
    this.renderer.toneMappingExposure = light.exposure ?? 1.02
    this.renderer.toneMapping =
      this.settings?.toneMapping === 'neutral' ? T.NeutralToneMapping : T.ACESFilmicToneMapping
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
    this.direction.subVectors(this.key.position, center)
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
    this.floor.renderOrder = this.settings ? -1 : 0
    this.floor.position.set(center.x, center.y, box.isEmpty() ? 0 : box.min.z - r * 0.003)
    this.floor.scale.setScalar(r * 7)
    this.syncQuality()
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
  /** Focus the depth map on the shot, keeping full caster depth. The light
   * direction is fixed in world coordinates. Snap both axes so translations
   * do not swim across grass, sleeves or mechanical edges. */
  focus(view: Camera) {
    if (!this.key.castShadow) return
    this.renderer.shadowMap.type = T.PCFShadowMap
    const target = new T.Vector3(...view.target)
    const range = target.distanceTo(new T.Vector3(...view.position))
    const span = 2 * range * Math.tan((view.fov * Math.PI) / 360)
    const r = this.radius,
      shadow = this.key.shadow,
      cam = shadow.camera
    const width = Math.min(r * 2.8, Math.max(9400, Math.ceil((span * 5.2) / 4000) * 4000))
    const pitch = width / shadow.mapSize.x
    const z = this.direction.clone().normalize()
    const x = new T.Vector3().crossVectors(cam.up, z).normalize()
    const y = new T.Vector3().crossVectors(z, x)
    for (const basis of [x, y]) {
      const n = target.dot(basis)
      target.addScaledVector(basis, Math.round(n / pitch) * pitch - n)
    }
    target.addScaledVector(z, this.context.dot(z) - target.dot(z))
    if (this.focusWidth !== width || !target.equals(this.key.target.position))
      this.renderer.shadowMap.needsUpdate = true
    this.focusWidth = width
    this.key.target.position.copy(target)
    this.key.position.copy(this.direction).add(target)
    shadow.normalBias = pitch * 0.44
    shadow.bias = (-0.43 * pitch) / (cam.far - cam.near)
    shadow.radius = shadow.mapSize.x >= 2048 ? 1.55 : 1.15
    cam.right = cam.top = width / 2
    cam.left = cam.bottom = -width / 2
    cam.updateProjectionMatrix()
  }
  render(camera: T.Camera) {
    // Auxiliary passes and the beauty pass use one immutable pose. Avoid
    // recomputing the full hierarchy once per depth buffer.
    const auto = this.scene.matrixWorldAutoUpdate
    if (auto && (this.settings || this.matte)) {
      this.scene.updateMatrixWorld()
      this.scene.matrixWorldAutoUpdate = false
    }
    try {
      this.sections.paint(this.scene, this.renderer, () => {
        if (this.settings)
          this.transparency.paint(this.scene, this.renderer, camera, () => this.paint(camera))
        else this.paint(camera)
      })
    } finally {
      this.scene.matrixWorldAutoUpdate = auto
    }
  }
  private paint(camera: T.Camera) {
    const settings = this.settings
    const report = (this.report = previewQuality(settings, this.level))
    if (this.fallback) report.reasons.push('No half-float targets. Hemisphere fill and PCF shadows')
    if (report.shadowSize !== this.key.shadow.mapSize.x) {
      report.shadowSize = this.key.shadow.mapSize.x
      report.reasons.push('Shadow texture size cap')
    }
    const dim = this.renderer.getDrawingBufferSize(this.size)
    if (settings && report.effective !== 'draft') {
      const occlusion = settings.occlusion ?? defaults.occlusion
      const contact = this.key.castShadow ? (settings.contactShadows ?? defaults.contactShadows) : 0
      const radius =
        settings.radiusMm ?? (this.focusWidth ? Math.min(780, this.focusWidth * 0.023) : this.radius * 0.105)
      if (occlusion > 0 || contact > 0) {
        planContacts(report, dim.x, dim.y, this.renderer.capabilities.maxTextureSize)
        const gate = report.fieldWidth + 'x' + report.fieldHeight
        if (report.fieldWidth && gate !== this.failedGate) {
          this.field ??= new SurfaceContacts(this.renderer)
          if (
            !this.field.write(
              this.scene,
              camera,
              this.key,
              { radius, occlusion, contact },
              report,
              !!this.focusWidth,
            )
          ) {
            this.failedGate = gate
          }
        }
        if (!report.fieldWidth || gate === this.failedGate) {
          this.releaseField()
          report.fieldWidth = report.fieldHeight = 0
          report.reasons.push('Contact field unavailable')
        }
      } else this.releaseField()
    }
    if (this.matte && (this.renderer.shadowMap.autoUpdate || this.renderer.shadowMap.needsUpdate)) {
      this.matte.write(this.scene, this.renderer)
      this.contact.value = this.matte.map.value
    }
    const weather = this.weather
    let sky: T.Texture = this.sky
    if (weather?.sky && weather.sky !== 'studio') {
      this.horizon ??= new Horizon()
      sky = this.horizon.render(
        this.renderer,
        camera,
        weather,
        this.seconds,
        this.last,
        this.direction,
        this.level >= 2,
      )
      this.scene.background = sky
    }
    if (this.bloom?.enabled && this.bloom.strength !== 0) {
      if (this.supportsBloom && dim.x * dim.y <= 8400000) {
        this.glow ??= new Glow(this.renderer)
        this.glow.render(this.scene, camera, this.bloom, this.settings ? sky : undefined)
        return
      }
      this.glow?.dispose()
      this.glow = undefined
      report.reasons.push(this.supportsBloom ? 'Bloom resolution cap' : 'No HDR bloom target')
    }
    this.renderer.render(this.scene, camera)
  }
  dispose() {
    this.releaseField()
    this.fallback?.removeFromParent()
    this.scene.remove(this.key, this.key.target, this.rim, this.floor)
    if (this.horizon || this.scene.background === this.sky) this.scene.background = null
    this.horizon?.dispose()
    if (this.scene.environment === this.env?.texture) this.scene.environment = null
    this.matte?.dispose()
    this.glow?.dispose()
    this.sky.dispose()
    this.env?.dispose()
    this.key.shadow.dispose()
    this.floor.geometry.dispose()
    this.floor.material.dispose()
  }
}
