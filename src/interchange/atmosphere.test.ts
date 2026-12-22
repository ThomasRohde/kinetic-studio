import { expect, it } from 'vitest'
import * as T from 'three'
import { readWeather } from '../../runtime/atmosphere'
import { toZUp, cloudTravel } from '../../runtime/horizon'

it('carries the sun vector, position and velocity in the glTF camera frame', () => {
  const data = readWeather({
    version: 1,
    climate: { sky: 'uplands', speed: 2, keys: [{ time: 4, speed: 5 }] },
    light: { background: '#112233', azimuth: 90, elevation: 45 },
  })!
  expect(data.color).toBe('#112233')
  expect(data.sun.distanceTo(new T.Vector3(0, -1, 1).normalize())).toBeLessThan(1e-8)
  expect(toZUp(new T.Vector3(1, 3, -2)).toArray()).toEqual([1, 2, 3])
  expect(cloudTravel(data.climate, 6)).toBeCloseTo(24, 7)
})
it('bounds malformed optional extra data with a neutral fallback', () => {
  expect(readWeather({ version: 2, climate: {} })).toBeUndefined()
  const r = readWeather({
    version: 1,
    climate: { sky: 'url', mist: 20, keys: [null, [], { time: 3, speed: 99 }, { time: 1, speed: -9 }] },
    light: { background: 'url', intensity: NaN, elevation: Infinity },
  })!
  expect(r.climate).toMatchObject({ sky: 'studio', mist: 1, keys: [{ time: 3, speed: 35 }] })
  expect(r.intensity).toBe(2.35)
  expect(r.color).toBe('#9cb4c8')
  expect(r.sun.length()).toBeCloseTo(1)
})
