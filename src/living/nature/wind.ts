import * as T from 'three'
import { DEG, clamp, type Eye } from './mesh'
import { foliageAtlas } from './atlas'
import { bindCanopy } from './runtimeWind'
import type { V3 } from './schema'

// Direction is FROM the named bearing, clockwise from +Y. All plants sample
// the same analytic field, so changing a camera, specimen or LOD cannot reset it.
export function windDisplacement(
  position: V3,
  seconds: number,
  speed: number,
  direction: number,
  flex: number,
): V3 {
  const x = -Math.sin(direction * DEG),
    y = -Math.cos(direction * DEG)
  const [a, b, c] = position
  const p = 0.00038 * (x * a + y * b) - seconds * 1.72
  const gust = 0.57 + 0.28 * Math.sin(p) + 0.15 * Math.sin(0.63 * p + 0.00021 * b + 0.036 * seconds)
  const flutter = Math.sin(0.0043 * a - 0.009 * b + 0.0061 * c + seconds * 5)
  const offset = clamp(speed, 0, 18) * flex
  return [x * gust * offset, y * gust * offset, 0.09 * flutter * offset]
}

export function windMaterial(response: number) {
  const map = foliageAtlas()
  const material = new T.MeshStandardMaterial({
    roughness: 0.88,
    vertexColors: true,
    side: T.DoubleSide,
    map,
    alphaTest: 0.32,
  })
  material.name = 'Crown • matte bark and backlit foliage'
  material.userData.wind = { attribute: '_FLEX', response, units: 'mm/(m/s)' }
  const adapter = bindCanopy(material, response, 'studio')
  return {
    material,
    depth: adapter.depth,
    map,
    seek(seconds: number, speed = 0, _eye?: Eye, direction = 225) {
      adapter.seek(seconds, speed, direction)
    },
  }
}
