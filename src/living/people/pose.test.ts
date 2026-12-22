import * as T from 'three'
import { test, expect } from 'vitest'
import {
  makeMechanism,
  makePerson,
  operatorPerson,
  operatorMechanism,
  stationPeople,
  stationMechanism,
} from './index'

test('the actual bound hands and soles follow the target frames', () => {
  let count = 0,
    max = 0
  for (const [person, mechanism] of [
    [operatorPerson, operatorMechanism],
    ...stationPeople.map((p) => [p, stationMechanism] as const),
  ] as const) {
    const who = makePerson({ ...person, cloth: 'off' }),
      rig = makeMechanism({ ...mechanism, cloth: 'off' })
    const context = { mechanism, matrix: new T.Matrix4() }
    const anchors = new Map<string, T.Object3D>()
    who.root.traverse((o) => {
      if (o.userData.socket) anchors.set(o.userData.socket, o)
    })
    expect(anchors.size).toBe(4)
    for (const t of [
      0, 2.4, 6.7, 8.9, 10, 11, 12.8, 14, 16.9, 18.3, 20, 21, 23.5, 24.8, 27.5, 28, 30.5, 31, 34, 36.8, 40,
    ]) {
      rig.seek(t)
      who.seek(t, 0, context)
      rig.root.updateMatrixWorld(true)
      who.root.updateMatrixWorld(true)
      const report = who.inspect(t, context)
      for (const c of report.contacts) {
        if (!c.active) continue
        const bone = anchors.get(c.joint.replace('Hand', 'Grip').replace('Foot', 'Sole'))!
        const actual = bone.getWorldPosition(new T.Vector3())
        const socket = rig.root.getObjectByName(c.target === 'Hand rail' ? 'Rail grip' : 'Rim grip')
        const measured =
          socket && c.joint.endsWith('Hand')
            ? socket.getWorldPosition(new T.Vector3())
            : new T.Vector3(...c.requested)
        max = Math.max(max, actual.distanceTo(measured))
        count++
      }
    }
  }
  expect(count).toBeGreaterThan(180)
  expect(max).toBeLessThan(1e-8)
})
