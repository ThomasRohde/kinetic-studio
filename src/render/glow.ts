import * as T from 'three'
import type { Lighting } from '../core/schema'

const vertexShader = `
varying vec2 v;
void main(){
 v=uv;
 gl_Position=vec4(position.xy,0.,1.);
}`
const sample = `
varying vec2 v;
uniform sampler2D image;
uniform vec2 stepSize;
`
const backdrop = `
uniform bool preserveSky;
uniform sampler2D backdrop;
`
function pass(uniforms: T.ShaderMaterialParameters['uniforms'], fragmentShader: string, toneMapped = false) {
  return new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped,
  })
}
function target(depthBuffer = false) {
  return new T.WebGLRenderTarget(1, 1, {
    depthBuffer,
    depthTexture: depthBuffer ? new T.DepthTexture(1, 1, T.UnsignedIntType) : null,
    type: T.HalfFloatType,
    colorSpace: T.LinearSRGBColorSpace,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    generateMipmaps: false,
  })
}

/** Filter linear highlights before ACES. Downsample successive octaves,
 * retaining the narrow halo on a lamp as well as a wider optical wash.
 * All taps are bilinear. The scene and its shadow pass render once. */
export class Glow {
  private hdr = target(true)
  private targets = [target(), target(), target(), target()]
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private scene = new T.Scene()
  private sky = {
    preserveSky: { value: false },
    backdrop: { value: null as T.Texture | null },
  }
  private extract = pass(
    {
      ...this.sky,
      image: { value: this.hdr.texture },
      stepSize: { value: new T.Vector2() },
      threshold: { value: 1.5 },
    },
    sample +
      backdrop +
      `
  uniform float threshold;
  vec3 excess(vec2 offset){
    vec4 src=texture2D(image,v+offset);
    if(preserveSky) src.rgb-=texture2D(backdrop,v+offset).rgb*(1.-src.a);
    vec3 rgb=max(vec3(0.),src.rgb);
    float bright=max(max(rgb.r,rgb.b),rgb.g);
    float keep=smoothstep(.72*threshold,1.22*threshold,bright);
    return min(vec3(16.),rgb)*keep*(1.-min(1.,.72*threshold/max(.001,bright)));
  }
  void main(){
    vec2 d=.5*stepSize;
    vec2 e=vec2(d.x,-d.y);
    gl_FragColor=vec4((excess(d)+excess(-d)+excess(e)+excess(-e))*.25,1.);
  }`,
  )
  private blur = pass(
    { image: { value: null }, stepSize: { value: new T.Vector2() } },
    sample +
      `
  void main(){
    vec2 d=stepSize, e=vec2(d.x,-d.y);
    vec3 rgb=texture2D(image,v).rgb*4.
      +texture2D(image,v+d).rgb+texture2D(image,v-d).rgb
      +texture2D(image,v+e).rgb+texture2D(image,v-e).rgb
      +texture2D(image,v+vec2(d.x,0.)).rgb+texture2D(image,v-vec2(d.x,0.)).rgb
      +texture2D(image,v+vec2(0.,d.y)).rgb+texture2D(image,v-vec2(0.,d.y)).rgb;
    gl_FragColor=vec4(rgb/12.,1.);
  }`,
  )
  private combine = pass(
    {
      ...this.sky,
      image: { value: this.hdr.texture },
      sceneDepth: { value: this.hdr.depthTexture },
      nearGlow: { value: this.targets[1].texture },
      farGlow: { value: this.targets[3].texture },
      strength: { value: 0.26 },
    },
    sample +
      backdrop +
      `
  uniform sampler2D nearGlow;
  uniform sampler2D farGlow;
  uniform highp sampler2D sceneDepth;
  uniform float strength;
  void main(){
    vec3 light=texture2D(nearGlow,v).rgb*.32+texture2D(farGlow,v).rgb*.68;
    vec4 base=texture2D(image,v);
    gl_FragColor=vec4(base.rgb+light*strength,1.);
    if(preserveSky){
      // Separate display-referred sky from premultiplied surface colour.
      // A pane over empty sky must still see the same exposure as a pane
      // over a solid, even though neither pane writes scene depth.
      vec3 sky=texture2D(backdrop,v).rgb;
      float cover=clamp(base.a,0.,1.);
      vec3 foreground=max(vec3(0.),base.rgb-sky*(1.-cover))/max(.001,cover);
      vec3 halo=light*strength;
      #ifdef TONE_MAPPING
        gl_FragColor.rgb=mix(sky+toneMapping(halo),toneMapping(foreground+halo),cover);
      #endif
    } else if(texture2D(sceneDepth,v).x < 1.0){
      #include <tonemapping_fragment>
    }
    #include <colorspace_fragment>
  }`,
    true,
  )
  private quad = new T.Mesh(new T.PlaneGeometry(2, 2), this.extract)
  // Keep the sky in the RGB channels for physical transmission. Its zero
  // coverage lets the lens identify background without extra attachments.
  private background = new T.Mesh(
    this.quad.geometry,
    pass(
      this.sky,
      `
    varying vec2 v;
    uniform sampler2D backdrop;
    void main(){gl_FragColor=vec4(texture2D(backdrop,v).rgb,0.);}
  `,
    ),
  )
  private size = new T.Vector2()
  private aa: number
  constructor(private renderer: T.WebGLRenderer) {
    this.background.frustumCulled = false
    this.background.renderOrder = -1e6
    this.background.material.blending = T.NoBlending
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
    const gl = renderer.getContext() as WebGL2RenderingContext
    const samples = gl.getInternalformatParameter(
      gl.RENDERBUFFER,
      gl.RGBA16F,
      gl.SAMPLES,
    ) as Int32Array | null
    this.aa = samples ? ([...samples].filter((n) => n <= 4).sort((a, b) => b - a)[0] ?? 0) : 0
  }
  render(scene: T.Scene, camera: T.Camera, bloom: NonNullable<Lighting['bloom']>, sky?: T.Texture) {
    const r = this.renderer
    const { x: w, y: h } = r.getDrawingBufferSize(this.size)
    if (w * h > 8400000) {
      r.render(scene, camera)
      return
    }
    this.hdr.samples = w * h <= 2200000 ? this.aa : 0
    this.hdr.setSize(w, h)
    const prior = r.getRenderTarget()
    const original = scene.background
    this.sky.preserveSky.value = !!sky
    this.sky.backdrop.value = sky ?? null
    try {
      if (sky) {
        scene.background = null
        scene.add(this.background)
      }
      r.setRenderTarget(this.hdr)
      r.render(scene, camera)
      this.extract.uniforms.threshold.value = bloom.threshold ?? 1.5
      this.combine.uniforms.strength.value = bloom.strength ?? 0.26
      let source = this.hdr
      for (const [i, t] of this.targets.entries()) {
        const ratio = [2, 4, 8, 8][i]
        t.setSize(Math.ceil(w / ratio), Math.ceil(h / ratio))
        const m = i ? this.blur : this.extract
        const radius = i ? [0, 1.22, 1.4, 1.65][i] * T.MathUtils.clamp(h / 600, 0.6, 2.1) : 1
        m.uniforms.image.value = source.texture
        m.uniforms.stepSize.value.set(radius / source.width, radius / source.height)
        this.quad.material = m
        r.setRenderTarget(t)
        r.render(this.scene, this.camera)
        source = t
      }
    } finally {
      if (sky) {
        scene.background = original
        this.background.removeFromParent()
      }
      r.setRenderTarget(prior)
    }
    this.quad.material = this.combine
    r.render(this.scene, this.camera)
  }
  dispose() {
    for (const item of [
      this.hdr,
      ...this.targets,
      this.extract,
      this.blur,
      this.combine,
      this.quad.geometry,
      this.background.material,
    ])
      item.dispose()
  }
}
