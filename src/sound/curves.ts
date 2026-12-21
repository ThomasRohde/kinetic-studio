import type { Vec3 } from '../core/schema'
import type { Stream, SurfacePoint } from './events'

/** One shared schedule and four doubles per driver/sample. Signed speed
 * encodes direction. No quantization of positions or velocity, so an
 * offline take follows the same interpolation as a small unpacked score. */
export class MotionCurve {
  private xyzw: Float64Array
  readonly length: number
  constructor(
    private times: number[],
    private pressure: number,
  ) {
    this.length = times.length
    this.xyzw = new Float64Array(this.length * 4)
  }
  set(i: number, point: Vec3, speed: number) {
    this.xyzw.set(point, i * 4)
    this.xyzw[i * 4 + 3] = speed
    if (i === 1) this.xyzw[3] = speed
  }
  at(i: number): SurfacePoint | undefined {
    if (i < 0 || i >= this.length) return undefined
    const k = 4 * i,
      d = this.xyzw
    return {
      point: [d[k], d[k + 1], d[k + 2]],
      speed: Math.abs(d[k + 3]),
      direction: Math.sign(d[k + 3]),
      load: this.pressure,
      time: this.times[i],
      slip: 0,
    }
  }
  *[Symbol.iterator]() {
    for (let i = 0; i < this.length; i++) yield this.at(i)!
  }
}
export type Curve = SurfacePoint[] | MotionCurve
export function controls(s: Stream): Curve {
  return s.motion ?? s.points
}

/** Each consumer advances independently from its own clock. Unpack a
 * control point once per knot, never per audio sample. */
export function cursor(path: Curve) {
  let index = 1
  const p = {
    a: path.at(0)!,
    b: path.at(1) ?? path.at(0)!,
    u: 0,
    seek(time: number) {
      while (index < path.length && p.b.time <= time) {
        p.a = p.b
        p.b = path.at(++index) ?? p.a
      }
      p.u = index >= path.length ? 0 : Math.min(1, Math.max(0, (time - p.a.time) / (p.b.time - p.a.time)))
      return p
    },
  }
  return p
}
