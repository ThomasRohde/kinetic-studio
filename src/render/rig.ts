import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Camera, Vec3 } from '../core'

export const presets = {
  Front: [0, -1, 0],
  Right: [1, 0, 0],
  Back: [0, 1, 0],
  Left: [-1, 0, 0],
  Top: [0, -0.00001, 1],
  Bottom: [0, -0.00001, -1],
  Isometric: [1, -1, 1],
} as const

export class Rig {
  readonly perspective = new T.PerspectiveCamera()
  readonly ortho = new T.OrthographicCamera()
  camera: T.PerspectiveCamera | T.OrthographicCamera = this.perspective
  controls: OrbitControls
  aspect = 1
  interacting = false
  private writing = false
  private scrollTimer?: ReturnType<typeof setTimeout>
  private state?: Camera
  constructor(
    canvas: HTMLCanvasElement,
    private invalidate: () => void,
    private onChange: (camera: Camera) => void,
  ) {
    this.perspective.up.set(0, 0, 1)
    this.ortho.up.set(0, 0, 1)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.minDistance = 0.05
    this.controls.maxDistance = 1e7
    this.controls.minZoom = 0.002
    this.controls.maxZoom = 1000
    this.controls.addEventListener('change', () => {
      if (!this.writing) this.invalidate()
    })
    this.controls.addEventListener('start', () => {
      this.interacting = true
      clearTimeout(this.scrollTimer)
    })
    this.controls.addEventListener('end', () => {
      this.scrollTimer = setTimeout(() => {
        this.interacting = false
        this.onChange(this.read())
        this.invalidate()
      }, 60)
    })
  }
  write(c: Camera, aspect = this.aspect, force = false) {
    if (this.interacting && !force) return
    if (force) {
      clearTimeout(this.scrollTimer)
      this.interacting = false
    }
    const same = (a: Vec3, b: Vec3) => a.every((v, i) => v === b[i])
    if (
      !force &&
      this.state &&
      this.aspect === aspect &&
      this.state.fov === c.fov &&
      this.state.projection === c.projection &&
      same(this.state.position, c.position) &&
      same(this.state.target, c.target)
    )
      return
    this.state = c
    this.aspect = aspect
    this.writing = true
    const cam = c.projection === 'perspective' ? this.perspective : this.ortho
    this.camera = cam
    this.controls.object = cam
    this.controls.target.fromArray(c.target)
    cam.position.fromArray(c.position)
    cam.zoom = 1
    const distance = Math.max(0.001, cam.position.distanceTo(this.controls.target))
    cam.near = distance / 5000
    cam.far = Math.max(distance * 250, 500)
    // Keep the field of view on the shorter dimension. A narrow embedded
    // window or opening an inspector must not cut off the sides of a part.
    const tangent = Math.tan((c.fov * Math.PI) / 360) / Math.min(aspect, 1)
    if (cam instanceof T.PerspectiveCamera) {
      cam.fov = (Math.atan(tangent) * 360) / Math.PI
      cam.aspect = aspect
    } else {
      cam.top = distance * tangent
      cam.left = -cam.top * aspect
      cam.right = -cam.left
      cam.bottom = -cam.top
    }
    cam.updateProjectionMatrix()
    cam.lookAt(this.controls.target)
    this.controls.update()
    this.writing = false
  }

  read(): Camera {
    const { target } = this.controls
    const position = this.camera.position.clone().sub(target).divideScalar(this.camera.zoom).add(target)
    return {
      position: position.toArray(),
      target: target.toArray(),
      projection: this.camera === this.perspective ? 'perspective' : 'orthographic',
      fov: this.state?.fov ?? 36,
    }
  }

  compose(bounds: T.Box3, preset?: keyof typeof presets): Camera {
    const current = this.read()
    const { center, radius } = bounds.getBoundingSphere(new T.Sphere())
    const ray = preset
      ? new T.Vector3(...presets[preset])
      : this.camera.position.clone().sub(this.controls.target)
    const theta = (current.fov * Math.PI) / 360
    const distance = ((radius > 0 ? radius : 35) * 1.13) / Math.sin(theta)
    return { ...current, target: center.toArray(), position: ray.setLength(distance).add(center).toArray() }
  }
  dispose() {
    clearTimeout(this.scrollTimer)
    this.controls.dispose()
  }
}
