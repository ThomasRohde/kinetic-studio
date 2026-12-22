import * as T from 'three'
import { it, expect } from 'vitest'
import { makeTerrain } from './woodland'
import { industrialWoodland } from './schema'
import { crawlerGap, wheelGap } from './protection'
import { vec } from './mesh'

it.runIf(process.env.KINETIC_LIVING_AUDIT === '1')(
  'tests rendered planting vertices against crawler boxes and wheel cylinder',
  () => {
    const terrain = makeTerrain(industrialWoodland)
    const m = new T.Matrix4(),
      p = vec()
    const snapshots = []
    const eyes = [
      [18500, -24700, 370],
      [23440, -15650, 2060],
      [86400, -5800, 14433],
      [0, 0, 145000],
    ]
    for (const eye of eyes) {
      terrain.seek(0, 0, eye)
      let aligned = 0,
        checked = 0,
        tested = 0,
        trucks = 0,
        wheel = 0,
        overhang = 0,
        rotor = 0
      const hits: Record<string, number> = {}
      const hitIds: string[] = []
      terrain.root.traverse((draw) => {
        if (!(draw instanceof T.InstancedMesh)) return
        const { geometry: g } = draw
        const pos = g.getAttribute('position'),
          flex = g.getAttribute('flex')
        const envelope = g.boundingSphere!
        for (let j = 0; j < draw.count; j++) {
          aligned++
          draw.getMatrixAt(j, m)
          const scale = m.getMaxScaleOnAxis()
          p.copy(envelope.center).applyMatrix4(m)
          const r = envelope.radius * scale
          if (Math.max(crawlerGap(p.x, p.y), -p.z, p.z - 5845) > r && wheelGap(p.x, p.y, p.z) > r) continue
          tested++
          let crawler = false,
            blade = false,
            wind = false,
            spin = false
          for (let i = 0; i < pos.count; i++) {
            checked++
            p.fromBufferAttribute(pos, i).applyMatrix4(m)
            const gap = Math.max(crawlerGap(p.x, p.y), -p.z, p.z - 5845)
            const clearance = wheelGap(p.x, p.y, p.z)
            const margin = flex.getX(i) * 18 * scale * 1.005
            if (gap <= 0) crawler = true
            if (clearance <= 0) blade = true
            if (gap <= margin) wind = true
            if (clearance <= margin) spin = true
          }
          if (crawler) trucks++
          if (blade) wheel++
          if (wind) overhang++
          if (spin) rotor++
          if (wind || spin) {
            const type = g.name.split(' ')[0]
            hits[type] = (hits[type] ?? 0) + 1
            if (hitIds.length < 10) hitIds.push(draw.userData.planting[j])
          }
        }
      })
      snapshots.push({ eye, aligned, tested, checked, trucks, wheel, overhang, rotor, hits, hitIds })
    }
    console.info('NATURE ' + JSON.stringify({ item: 'equipment', data: snapshots }))
    terrain.dispose()
    for (const s of snapshots) {
      expect(s.aligned).toBe(55840)
      expect(s.checked).toBeGreaterThan(0)
      expect(s.trucks + s.wheel + s.overhang + s.rotor).toBe(0)
    }
  },
  30000,
)
