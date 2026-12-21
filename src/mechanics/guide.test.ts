import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, evaluate } from '../core'
import { inspectMechanics, mechanicsGuide } from './guide'

describe('public mechanics example', () => {
  it('creates a working mechanism in one transaction, scopes results and identifies its graph edges', () => {
    const d = applyCommands(createDocument(), mechanicsGuide().commands)
    const start = inspectMechanics(d)
    const end = inspectMechanics(d, { time: 2 })
    expect(start).toMatchObject({ constraints: 4, attachments: 1, issues: [], nextOffset: null })
    expect(end).toMatchObject({ constraints: 4, attachments: 1, issues: [], nextOffset: null })
    const lift = end.items.find((r) => r.type === 'constraint' && r.constraint.id === 'hoist')
    expect(lift).toMatchObject({
      dependsOn: expect.arrayContaining([{ constraintId: 'level' }, { constraintId: 'reach' }]),
      route: { group: 'line', spans: 26, joints: 25 },
      drives: [
        { targetId: 'drum', channels: ['rotation'] },
        { targetId: 'wheel', channels: ['rotation'] },
      ],
      reading: { wound: expect.closeTo(30, 8), drumAngle: expect.closeTo(143.239449, 5) },
    })
    expect(inspectMechanics(d, { ids: ['line.link001'] })).toMatchObject({ constraints: 1, attachments: 0 })
    const scoped = inspectMechanics(d, { ids: ['rod'], time: 1, limit: 1 })
    expect(scoped).toMatchObject({ constraints: 1, attachments: 1, nextOffset: 1 })
    const next = inspectMechanics(d, { ids: ['rod'], time: 1, offset: scoped.nextOffset! })
    expect(next.items[0]).toMatchObject({
      type: 'attachment',
      usedBy: ['actuator'],
      world: { axis: expect.any(Array) },
    })
    expect(JSON.parse(JSON.stringify(next)).items[0].world.matrix.length).toBe(16)
    expect(evaluate(d, 2).transforms.get('wheel')!.rotation[2]).toBeCloseTo(-143.239449, 5)
  })
})
