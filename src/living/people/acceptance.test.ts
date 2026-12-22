import { writeFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { benchmark, contactSweep, handoffSweep } from './acceptance'
import { stationMechanism } from './schema'

function hero(result: ReturnType<typeof contactSweep>) {
  expect(result.samples).toBe(1921)
  expect(result.contacts['LeftHand / Hand rail'].count).toBe(1147)
  expect(result.contacts['RightHand / Valve rim'].count).toBe(721)
  expect(result.verticesPerSample).toBeGreaterThan(100)
  expect(result.penetration).toBeLessThanOrEqual(5)
  expect(result.maxDrift).toBeLessThanOrEqual(10)
  for (const entry of Object.values(result.contacts)) {
    expect(entry.peakGap).toBeLessThanOrEqual(5)
    expect(entry.peakAngle).toBeLessThanOrEqual(5)
  }
}

it('keeps the production grips, planted soles and boot probes inside tolerance at 60 Hz', () => {
  hero(contactSweep())
}, 30000)

it('changes the driver at a shared world pose for standard and retimed lifts', () => {
  for (const duration of [4, 10, 14, 24]) {
    const results = handoffSweep({ ...stationMechanism, hoistTime: duration })
    expect(results.map((r) => r.time)).toEqual([11, 14, 17 + duration])
    for (const test of results) {
      expect(test.jump).toBeLessThan(1)
      expect(test.angle).toBeLessThan(0.25)
      expect(test.speedIn).toBeLessThan(35)
      expect(test.speedOut).toBeLessThan(35)
    }
  }
})

const destination = process.env.KINETIC_PEOPLE_REPORT
if (destination || process.env.KINETIC_LIVING_AUDIT === '1') {
  it('audits all body sizes, handoffs, the offset challenge, panel dynamics and moving supports', async () => {
    const result = await benchmark()
    if (destination) writeFileSync(destination, JSON.stringify(result, null, 2))
    else console.info('PEOPLE ' + JSON.stringify({ item: 'Contact, handoff and cloth', data: result }))
    hero(result.operator)
    hero(result.repaired)
    expect(result.perturbed.contacts['RightHand / Valve rim'].peakGap).toBeGreaterThan(5)
    expect(result.moving.maxDrift).toBeLessThan(10)
    expect(result.moving.penetration).toBeLessThan(5)
    for (const actor of result.crew) {
      expect(actor.samples).toBe(2521)
      for (const row of Object.values(actor.contacts)) {
        expect(row.peakGap).toBeLessThan(5)
        expect(row.peakAngle).toBeLessThan(5)
      }
    }
    for (const row of Object.values(result.fabrics)) {
      expect(row.frames).toBe(1801)
      expect(row.replay).toBeLessThan(1e-8)
      expect(row.random).toBeLessThan(1e-8)
      expect(row.maxStretch).toBeLessThan(0.1)
      expect(row.peakOverlap).toBeLessThan(1e-8)
      expect(row.maxDepth).toBeLessThan(1e-8)
      expect(row.bakeDelta).toBeLessThan(0.055)
    }
  }, 180000)
}
