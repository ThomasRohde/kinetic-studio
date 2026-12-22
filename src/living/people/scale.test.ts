import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { parseDocument, serializeDocument } from '../../core'
import { cabin, lineUp, scaleBodies } from './scale'
import { contactSweep } from './acceptance'
import { operatorMechanism } from './schema'
import { measure } from './math'

// KINETIC_SCALE_PROJECTS can point to an existing or new output folder.
// The authored files reopen through File → Import project file.
it('builds a shared reference chart and three native comparisons in one fixed service cabin', () => {
  const output = process.env.KINETIC_SCALE_PROJECTS
  const chart = lineUp()
  const shots = scaleBodies.map(cabin)
  expect(chart.nodes.filter((n) => !!n.living)).toHaveLength(3)
  for (const bay of shots) {
    expect(bay.camera).toEqual(shots[0].camera)
    expect(bay.lighting).toEqual(shots[0].lighting)
    expect(bay.nodes.filter((n) => n.id !== 'operator')).toEqual(
      shots[0].nodes.filter((n) => n.id !== 'operator'),
    )
  }
  if (output) mkdirSync(output, { recursive: true })
  for (const doc of [chart, ...shots]) {
    const bytes = serializeDocument(doc)
    expect(parseDocument(bytes).nodes.length).toBe(doc.nodes.length)
    if (output) writeFileSync(join(output, doc.id + '.kinetic.json'), bytes)
  }
  if (output) {
    const data = scaleBodies.map((p) => {
      const { height, eye, span, reach } = measure(p)
      const result = contactSweep(p, operatorMechanism, 32)
      expect(result.samples).toBe(1921)
      for (const row of Object.values(result.contacts)) {
        expect(row.peakGap).toBeLessThan(5)
        expect(row.peakAngle).toBeLessThan(5)
      }
      expect(result.maxDrift).toBeLessThan(10)
      expect(result.penetration).toBeLessThan(5)
      return { height, eye, span, reach, ...result }
    })
    writeFileSync(join(output, 'measurements.json'), JSON.stringify(data, null, 2))
  }
}, 60000)
