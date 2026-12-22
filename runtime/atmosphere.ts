import * as T from 'three'
import { Horizon, type Climate } from './horizon'

const object = (o: unknown): Record<string, unknown> =>
  o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {}
function number(n: unknown, min: number, max: number, fallback: number) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
// Data from GLB extras is optional and untrusted. Never fetch an asset, bind a
// shader or allocate textures based on its names or declared dimensions.
export function readWeather(data: unknown) {
  const root = object(data)
  if (root.version !== 1 || !root.climate) return
  const c = object(root.climate),
    light = object(root.light)
  const keys: { time: number; speed: number }[] = []
  if (Array.isArray(c.keys)) {
    for (const entry of c.keys.slice(0, 256)) {
      const k = object(entry)
      const time = number(k.time, 0, 86400, -1),
        speed = number(k.speed, 0, 35, -1)
      if (time > (keys.at(-1)?.time ?? -1) && speed >= 0) keys.push({ time, speed })
    }
  }
  const climate: Climate = {
    sky: c.sky === 'sky' || c.sky === 'uplands' ? c.sky : 'studio',
    direction: number(c.direction, 0, 360, 225),
    mist: number(c.mist, 0, 1, 0),
    clouds: number(c.clouds, 0, 1, 0.52),
    speed: number(c.speed, 0, 35, 0),
    keys,
  }
  const angle = T.MathUtils.degToRad(number(light.azimuth, -360, 360, 54))
  const sun = new T.Vector3(
    -Math.cos(angle),
    -Math.sin(angle),
    Math.tan(T.MathUtils.degToRad(number(light.elevation, -89.9, 89.9, 61.48))),
  ).normalize()
  const color =
    typeof light.background === 'string' && /^#[0-9a-f]{6}$/i.test(light.background)
      ? light.background
      : '#9cb4c8'
  const dark = light.environment === 'darkRim',
    warm = light.environment === 'warm',
    showroom = light.environment === 'showroom'
  const scale = number(light.intensity, 0, 20, 1)
  return {
    climate,
    color,
    sun,
    angle,
    key: dark ? '#c5deff' : warm ? '#ffdab1' : showroom ? '#fff9f3' : '#fff0dc',
    rim: dark ? '#b5d5ff' : warm ? '#bbd9ff' : '#c3dfff',
    intensity: scale * (dark ? 0.89 : showroom ? 2.05 : 2.35),
    edge: scale * (dark ? 2.85 : warm ? 1.56 : 1.23),
    environment: number(light.envIntensity, 0, 20, scale * 0.94),
    exposure: number(light.exposure, 0, 20, 1.02),
    neutral: light.toneMapping === 'neutral',
  }
}

export class Atmosphere {
  private settings?: NonNullable<ReturnType<typeof readWeather>>
  private horizon?: Horizon
  private gradient?: T.CanvasTexture
  private color = ''
  constructor(
    private scene: T.Scene,
    private renderer: T.WebGLRenderer,
    private key: T.DirectionalLight,
    private rim: T.DirectionalLight,
    private fill: T.HemisphereLight,
  ) {}
  configure(data?: unknown) {
    const s = (this.settings = readWeather(data))
    const { scene, renderer, key, rim, fill } = this
    scene.background = null
    if (!s || s.climate.sky === 'studio') {
      this.horizon?.dispose()
      this.horizon = undefined
    }
    if (!s || s.climate.sky !== 'studio' || this.color !== s.color) {
      this.gradient?.dispose()
      this.gradient = undefined
    }
    const distance = Math.max(1, key.position.distanceTo(key.target.position))
    scene.environmentRotation.y = s?.angle ?? 0
    renderer.toneMapping = s?.neutral ? T.NeutralToneMapping : T.ACESFilmicToneMapping
    renderer.toneMappingExposure = s?.exposure ?? 1.03
    scene.environmentIntensity = s?.environment ?? 0.48
    fill.visible = !s
    key.color.set(s?.key ?? '#ffefd9')
    key.intensity = s?.intensity ?? 2.4
    rim.color.set(s?.rim ?? '#cfe8ff')
    rim.intensity = s?.edge ?? 2.15
    const direction = s ? new T.Vector3(s.sun.x, s.sun.z, -s.sun.y) : new T.Vector3(-1, 2.5, 1.8)
    key.position.copy(direction).setLength(distance).add(key.target.position)
    if (s) rim.position.set(0.9, 0.35, -0.6)
    else rim.position.set(1.5, 2, -1)
    scene.fog = s?.climate.mist ? new T.FogExp2(s.color, s.climate.mist / 100) : null
    if (!s) return
    if (s.climate.sky === 'studio' && !this.gradient) {
      this.color = s.color
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 512
      const ctx = canvas.getContext('2d')!
      const grad = ctx.createRadialGradient(240, 166.67, 0, 240, 173.33, 420)
      const color = new T.Color(s.color)
      grad.addColorStop(0, color.clone().multiplyScalar(2.6).getStyle())
      grad.addColorStop(0.75, color.getStyle())
      grad.addColorStop(1, color.clone().multiplyScalar(0.75).getStyle())
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, 512, 512)
      this.gradient = new T.CanvasTexture(canvas)
      this.gradient.colorSpace = T.SRGBColorSpace
    }
  }
  sky(camera: T.Camera, time: number) {
    const s = this.settings
    if (!s) return
    if (this.gradient) {
      this.scene.background = this.gradient
      return
    }
    const h = (this.horizon ??= new Horizon())
    this.scene.background = h.render(
      this.renderer,
      camera,
      s.climate,
      time,
      s.color,
      s.sun,
      this.renderer.getPixelRatio() < 1,
      'glTF',
    )
  }
  resetSun() {
    const s = this.settings
    if (!s) return
    const pos = this.key.position,
      center = this.key.target.position,
      distance = pos.distanceTo(center)
    pos.set(s.sun.x, s.sun.z, -s.sun.y).setLength(distance).add(center)
  }
  dispose() {
    this.scene.background = null
    this.scene.fog = null
    this.horizon?.dispose()
    this.gradient?.dispose()
  }
}
