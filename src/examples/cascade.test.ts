import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { it, expect, describe } from 'vitest'
import { applyCommands, createDocument, evaluate, parseDocument, worldMatrices } from '../core'
import { runSimulation } from '../physics/client'
import { cascade } from './cascade'

const file = readFileSync(new URL('../../public/examples/cascade.kinetic', import.meta.url))
const end = 16 + file.readUInt32LE(12)
const doc = parseDocument(file.toString('utf8', 16, end))
const ids = ['cherry', 'jade', 'gold', 'blue', 'pearl']

describe('Cascade gallery edition', () => {
  it('ships the current recipe, the generated walnut and only physically recorded marble poses', () => {
    const built = cascade().reduce((d, batch) => applyCommands(d, batch.commands), createDocument())
    expect(file.toString('ascii', 0, 8)).toBe('KINETIC\0')
    expect(file.readUInt32LE(8)).toBe(1)
    expect(doc.nodes).toEqual(
      built.nodes.map((n) =>
        n.id === 'deck'
          ? {
              ...n,
              material: expect.objectContaining({
                maps: { baseColor: doc.assets![0].id },
                mapping: expect.objectContaining({ size: [326, 326], mirror: true }),
              }),
            }
          : n,
      ),
    )
    expect(doc.assets).toHaveLength(1)
    expect(
      file.subarray(end).equals(readFileSync(new URL('../../public/textures/walnut.png', import.meta.url))),
    ).toBe(true)
    expect(doc.assets![0].hash).toBe(createHash('sha256').update(file.subarray(end)).digest('hex'))
    expect(doc.selectionSets).toEqual(built.selectionSets)
    expect(doc.sound).toEqual(built.sound)
    expect(doc.physics?.bake?.acoustic?.overflow).toBe(0)
    expect(doc.motions).toEqual(built.motions)
    expect(doc.motions.some((m) => ids.includes(m.targetId))).toBe(false)
    expect({ ...doc.physics, bake: undefined }).toEqual({ ...built.physics, bake: undefined })
    expect(doc.physics?.bake?.tracks.map((t) => t.targetId)).toEqual(ids)
  })
  it('moves the pin in the shutter slot and keeps the gears in phase throughout a turn', () => {
    let worst = 0
    for (let i = 0; i < 300; i++) {
      const frame = evaluate(doc, i / 60),
        world = worldMatrices(doc, frame)
      const z = world.get('wrist')!.elements[14] - world.get('yoke')!.elements[14]
      const a = frame.transforms.get('wheel')!.rotation[1]
      const b = frame.transforms.get('pinion')!.rotation[1]
      worst = Math.max(worst, Math.abs(z), Math.abs(b + 3 * a - 11.25))
    }
    expect(worst).toBeLessThan(0.0001)
  })
  it('clears the turned posts on every recorded tick, including the inside hairpin', () => {
    const transforms = worldMatrices(doc)
    const posts = doc.nodes
      .filter((n) => /^pier\d+-shaft$/.test(n.id))
      .map((n) => ({ p: transforms.get(n.id)!.elements, h: 50 * n.scale[2] }))
    expect(posts.length).toBeGreaterThan(10)
    let gap = Infinity
    for (const { values: v } of doc.physics!.bake!.tracks) {
      for (let i = 0; i < v.length; i += 7)
        for (const { p, h } of posts) {
          const dz = Math.max(0, Math.abs(v[i + 2] - p[14]) - h)
          const dr = Math.max(0, Math.hypot(v[i] - p[12], v[i + 1] - p[13]) - 3.84)
          gap = Math.min(gap, Math.hypot(dr, dz) - 10)
        }
    }
    expect(gap).toBeGreaterThan(0)
  })
  it('reruns the editable initial conditions, with two releases and wheel returns per marble', async () => {
    const run = await runSimulation(doc)
    expect(run.warnings).toEqual([])
    expect(run.bake.steps).toBe(3600)
    expect(run.truncated).toBe(false)
    for (const { targetId: id, values } of run.bake.tracks) {
      const contacts = run.contacts.filter((c) => c.a === id || c.b === id)
      const meet = (other: string) => contacts.filter((c) => c.a === other || c.b === other)
      const stops = meet('gate')
      expect(stops).toHaveLength(2)
      expect(stops[1].start - stops[0].start).toBeCloseTo(7.5, 1)
      for (const path of [
        'summit',
        'swoop',
        'front',
        'bend',
        'lower',
        'hook',
        'rear',
        's1',
        's2',
        'feed',
        'wheel',
      ])
        expect(meet(path).length, path).toBeGreaterThan(0)
      expect(Math.hypot(...values.slice(-7, -4).map((v, i) => v - values[i]))).toBeLessThan(6)
    }
  }, 30000)
})
