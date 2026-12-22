import * as T from 'three'

// This module is shared in the independent Three.js player and the studio.
// Directional sky and frustum are expressed in Studio's Z-up coordinates.
export interface Climate {
  speed: number
  direction: number
  sky?: 'sky' | 'uplands' | 'studio'
  clouds?: number
  mist: number
  keys: readonly { time: number; speed: number }[]
}
export function toZUp(v: T.Vector3) {
  return v.set(v.x, -v.z, v.y)
}

/** Integrate the cubic speed envelope in closed form. Wind travels downwind
 * from the compass azimuth. Small high-frequency gusts affect foliage only. */
export function cloudTravel(c: Climate, t: number) {
  let a = 0,
    v = c.speed,
    reach = 0
  for (const k of c.keys) {
    const len = k.time - a
    if (len > 0) {
      const u = Math.min(1, Math.max(0, (t - a) / len))
      reach += len * (u * v + (k.speed - v) * u * u * u * (1 - 0.5 * u))
      if (t <= k.time) return reach
    }
    a = k.time
    v = k.speed
  }
  return reach + Math.max(0, t - a) * v
}

// A direction field, not a screen graphic. The nearest ridge is about
// 710 m away. A second ridge and a high broken cloud layer add scale for
// exterior shots without introducing selectable solids or fake shadows.
const skyShader = `
varying vec2 nd;
uniform vec3 east, north, forward, sunlight, base, origin;
uniform vec2 travel;
uniform float cover, mist;
uniform bool hills;
float hash(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise2(vec2 p) {
  vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),u.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),u.x),u.y);
}
mat2 rot=mat2(.8,.6,-.6,.8);
float fbm(vec2 p) {
  float y=.51*noise2(p); p=2.07*rot*p+3.;
  y+=.254*noise2(p);p=2.02*rot*p+4.;
  y+=.134*noise2(p);p=2.13*rot*p+6.;
  y+=.063*noise2(p);p=2.04*rot*p+4.;
  return y+.039*noise2(p);
}
float hill(vec3 ray,float distanceM,float seed,float detail){
  vec2 xy=normalize(ray.xy+1e-7)+origin.xy/distanceM;
  float relief=fbm(xy*6.2+seed)-.44;
  float pines=noise2(xy*475.+seed)*.006*detail;
  return .025+.153*relief+pines-origin.z/distanceM;
}
void main(){
  vec3 d=normalize(forward+east*nd.x+north*nd.y);
  float h=max(d.z,0.);
  float sun=clamp(dot(d,sunlight),0.,1.);
  vec3 haze=mix(base*1.12,vec3(.92,.887,.80),.37+.39*max(sun,0.));
  vec3 zenith=base*vec3(.36,.52,.73);
  vec3 sky=mix(haze,zenith,pow(clamp(h*1.15,0.,1.),.52));
  vec3 sunTint=vec3(1.,.823,.59);
  sky+=sunTint*(.21*pow(sun,12.)+.37*pow(sun,140.)+.65*smoothstep(.9997,.99996,sun));
  if(d.z>0.0 && cover>.001){
    vec2 p=(d.xy/(h+.063) + (origin.xy-travel)/1180.)*vec2(1.4,1.9);
    float v=fbm(p+18.74);
    float w=fbm(p*2.39+v*1.51);
    float body=smoothstep(.75-cover*.6,.945-cover*.6,.68*v+.32*w)*smoothstep(.005,.145,d.z);
    vec3 pearl=vec3(.96,.961,.935), shadow=mix(haze,base,.63)*.81;
    sky=mix(sky, mix(pearl,shadow,smoothstep(.34,.79,v+.12*w)-.29*pow(sun,7.)),body*.93);
    sky+=.061*vec3(fbm(p*vec2(.98,3.8)+8.7))*smoothstep(.0,.08,d.z);
  }
  if(hills){
    float farH=hill(d,1810.,4.7,.32)+.022;
    float midH=hill(d,1080.,26.1,.69);
    float nearH=hill(d,710.,9.2,1.)-.023;
    float width=max(.0006,fwidth(d.z));
    float hazeMix=min(.95,mist*1.9);
    float valley=smoothstep(-.18,.01,d.z);
    vec3 mid=mix(vec3(.091,.165,.183),haze,.24+.35*hazeMix+.12*valley);
    vec3 close=mix(vec3(.054,.114,.104),haze,.12+.30*hazeMix+.04*valley);
    vec2 land=d.xy/max(-d.z,.023);
    close*=.87+.28*noise2(land*1.82+origin.xy/64.);
    sky=mix(mix(mid,haze,.48),sky,smoothstep(farH-width,farH+width,d.z));
    sky=mix(mid,sky,smoothstep(midH-width,midH+width,d.z));
    sky=mix(close,sky,smoothstep(nearH-width,nearH+width,d.z));
  }
  gl_FragColor=vec4(clamp(sky,0.,1.),1.);
}
`
export class Horizon {
  private output = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, colorSpace: T.SRGBColorSpace })
  private params = {
    east: { value: new T.Vector3() },
    north: { value: new T.Vector3() },
    forward: { value: new T.Vector3() },
    origin: { value: new T.Vector3() },
    sunlight: { value: new T.Vector3() },
    base: { value: new T.Color() },
    travel: { value: new T.Vector2() },
    hills: { value: true },
    mist: { value: 0 },
    cover: { value: 0 },
  }
  private lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private plate = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: this.params,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      vertexShader: `varying vec2 nd; void main(){nd=position.xy;gl_Position=vec4(nd,0.,1.);}`,
      fragmentShader: skyShader,
    }),
  )
  private scene = new T.Scene().add(this.plate)
  private size = new T.Vector2()
  constructor() {
    this.plate.frustumCulled = false
  }
  render(
    r: T.WebGLRenderer,
    camera: T.Camera,
    c: Climate,
    time: number,
    color: string,
    direction: T.Vector3,
    low: boolean,
    basis: 'studio' | 'glTF' = 'studio',
  ) {
    const { x: w, y: h } = r.getDrawingBufferSize(this.size)
    const s = Math.min(1, (low ? 680 : 1536) / Math.max(w, h))
    this.output.setSize(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)))
    const u = this.params,
      a = (c.direction * Math.PI) / 180
    u.hills.value = c.sky === 'uplands'
    u.base.value.set(color)
    u.cover.value = c.clouds ?? 0.52
    u.mist.value = c.mist
    u.sunlight.value.copy(direction).normalize()
    u.travel.value.set(-Math.sin(a), -Math.cos(a)).multiplyScalar(cloudTravel(c, time))
    camera.updateWorldMatrix(true, false)
    const transform = camera.matrixWorld
    u.origin.value.setFromMatrixPosition(transform).multiplyScalar(basis === 'glTF' ? 1 : 0.001)
    u.forward.value.setFromMatrixColumn(transform, 2).negate()
    const ortho = camera instanceof T.OrthographicCamera
    u.east.value
      .setFromMatrixColumn(transform, 0)
      .multiplyScalar(ortho ? 0 : 1 / camera.projectionMatrix.elements[0])
    u.north.value
      .setFromMatrixColumn(transform, 1)
      .multiplyScalar(ortho ? 0 : 1 / camera.projectionMatrix.elements[5])
    if (basis === 'glTF') {
      for (const v of [u.origin, u.east, u.north, u.forward]) toZUp(v.value)
    }
    const prior = r.getRenderTarget()
    try {
      r.setRenderTarget(this.output)
      r.render(this.scene, this.lens)
    } finally {
      r.setRenderTarget(prior)
    }
    return this.output.texture
  }
  dispose() {
    this.output.dispose()
    this.plate.geometry.dispose()
    this.plate.material.dispose()
  }
}
