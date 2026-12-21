import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { applyCommands, createDocument, evaluate, worldMatrices, type Command, type Vec3 } from '../core'
import { mechanicalTurns } from './graph'
import { requireMechanicalPose } from './solve'
import type { ConstraintInput } from './schema'

const create = (id: string, position: Vec3 = [0, 0, 0], parentId: string | null = null): Command => ({
  op: 'create',
  node: { id, name: id, position, parentId },
})

/** Reconstruct one pitch-line lane at the documented scale. No project,
 * original mesh, sampled track array or runtime asset is bundled here. */
function lift() {
  const c: ConstraintInput = {
    id: 'hoist',
    kind: 'cable',
    targetId: 'lane',
    radius: 87,
    segments: 32,
    from: { local: [-1110, -4560, 70280] },
    to: { local: [-23000, -4560, 39200] },
    via: [
      {
        center: { attachmentId: 'moving' },
        radius: 1640,
        wrap: 'ccw',
        shaft: { targetId: 'movingPulley', axis: 'y', referenceAngle: 125 },
      },
      {
        center: { attachmentId: 'crown' },
        radius: 1640,
        wrap: 'ccw',
        shaft: { targetId: 'crownPulley', axis: 'y', referenceAngle: -30 },
      },
    ],
    winch: { targetId: 'winch', axis: 'y', referenceLength: 200000, radius: 1610 },
  }
  return applyCommands(createDocument('Fall line', 'laneScene'), [
    { op: 'timeline', patch: { duration: 78, fps: 24, loop: false } },
    create('upper'),
    create('lane', [0, 0, 0], 'upper'),
    create('jib', [5000, 0, 24000], 'upper'),
    create('carrier', [54000, -4560, 4400], 'jib'),
    create('head', [-6000, -4560, 73000], 'upper'),
    create('movingPulley', [0, 0, 0], 'carrier'),
    create('crownPulley', [0, 0, 0], 'head'),
    create('winch', [-23000, -4560, 39200], 'upper'),
    { op: 'attachment', attachment: { id: 'moving', targetId: 'carrier', axis: [0, -1, 0] } },
    { op: 'attachment', attachment: { id: 'crown', targetId: 'head', axis: [0, -1, 0] } },
    {
      op: 'motion',
      motion: {
        id: 'pitch',
        kind: 'keys',
        targetId: 'jib',
        property: 'rotation',
        axis: 'y',
        keys: [
          { time: 20, value: 6.7, interpolation: 'smooth' },
          { time: 48, value: -4.5 },
        ],
      },
    },
    {
      op: 'motion',
      motion: {
        id: 'slew',
        kind: 'keys',
        targetId: 'upper',
        property: 'rotation',
        axis: 'z',
        keys: [
          { time: 23, value: 0, interpolation: 'smooth' },
          { time: 75, value: -15.75 },
        ],
      },
    },
    { op: 'constraint', constraint: c },
  ])
}

describe('geometric reeving at industrial scale', () => {
  it('distinguishes physical centerline collisions from valid routes in separate planes', () => {
    const doc = (height: number) =>
      applyCommands(createDocument(), [
        create('route'),
        {
          op: 'constraint',
          constraint: {
            id: 'line',
            kind: 'cable',
            targetId: 'route',
            from: [-20, -20, 0],
            to: [20, -20, height],
            via: [
              [20, 20, 0],
              [-20, 20, height],
            ],
          },
        },
      ])
    expect(() => requireMechanicalPose(evaluate(doc(0), 0), 0)).toThrow(/intersect/)
    expect(evaluate(doc(12), 0).mechanics![0].status).toBe('ok')
    const cut = applyCommands(createDocument(), [
      create('route'),
      {
        op: 'constraint',
        constraint: {
          id: 'line',
          kind: 'cable',
          targetId: 'route',
          from: [-10, -50, 0],
          to: [0, 0, -12],
          via: [{ center: [0, 0, 0], radius: 10, wrap: 'cw' }, [10, -50, 0], [0, 0, 12]],
        },
      },
    ])
    expect(() => requireMechanicalPose(evaluate(cut, 0), 0)).toThrow(/cuts through pulley/)
  })
  it('solves 673 moving fall-line samples from two keyframes including inverse drum take-up', () => {
    const doc = lift()
    const v = (p: Vec3) => new Vector3(...p)
    const start = evaluate(doc, 20).mechanics![0]
    const end = evaluate(doc, 48).mechanics![0]
    const straight = (r: typeof start) => r.contacts![1].feed - r.contacts![0].length
    // The historical winch accounted for straight portions only. Native
    // winding also accounts for changing wrap on both pitch circles.
    expect(straight(start) - straight(end)).toBeCloseTo(13275.88, 2)
    expect(end.drumAngle! - start.drumAngle!).toBeCloseTo(
      ((start.length! - end.length!) * 180) / (Math.PI * 1610),
      7,
    )
    expect(mechanicalTurns(doc).map((w) => w.id)).toEqual(['movingPulley', 'crownPulley', 'winch'])
    let maxNormal = 0,
      maxRadius = 0,
      maxChord = 0
    for (let i = 0; i <= 672; i++) {
      const time = 20 + i / 24
      const frame = evaluate(doc, time)
      requireMechanicalPose(frame, time)
      const info = frame.mechanics![0]
      const world = worldMatrices(doc, frame)
      const center = (id: string) => new Vector3().setFromMatrixPosition(world.get(id)!)
      const a = v([-1110, -4560, 70280]).applyMatrix4(world.get('upper')!)
      const b = v([-23000, -4560, 39200]).applyMatrix4(world.get('upper')!)
      const [m, h] = info.contacts!
      const bridge = v(h.entry).sub(v(m.exit)).normalize()
      maxChord = Math.max(maxChord, info.length! - info.sampledLength!)
      for (const [at, axis, tangent] of [
        [v(m.entry), center('carrier'), v(m.entry).sub(a).normalize()],
        [v(m.exit), center('carrier'), bridge],
        [v(h.entry), center('head'), bridge],
        [v(h.exit), center('head'), b.clone().sub(v(h.exit)).normalize()],
      ]) {
        const radial = at.sub(axis)
        maxRadius = Math.max(maxRadius, Math.abs(radial.length() - 1640))
        maxNormal = Math.max(maxNormal, Math.abs(radial.dot(tangent)))
      }
      expect(m.shaftAngle).toBe(frame.transforms.get('movingPulley')!.rotation[1])
      expect(h.shaftAngle).toBe(frame.transforms.get('crownPulley')!.rotation[1])
    }
    expect(maxNormal).toBeLessThan(1e-7)
    expect(maxRadius).toBeLessThan(1e-7)
    expect(maxChord).toBeLessThan(4)
    if (process.env.KINETIC_LIFT_REPORT)
      console.log(
        JSON.stringify({
          maxNormal,
          maxRadius,
          maxChord,
          start,
          end,
          straightTakeup: straight(start) - straight(end),
        }),
      )
  })

  it('tracks a moving dead end on a fixed shaft without treating the whole cable as its payout', () => {
    const doc = applyCommands(createDocument(), [
      create('line'),
      create('spindle'),
      create('drum'),
      create('traveler', [-10, -80, 0]),
      {
        op: 'motion',
        motion: {
          kind: 'keys',
          id: 'move',
          targetId: 'traveler',
          property: 'position',
          axis: 'y',
          keys: [
            { time: 0, value: -80 },
            { time: 1, value: -20 },
          ],
        },
      },
      {
        op: 'constraint',
        constraint: {
          kind: 'cable',
          id: 'tow',
          targetId: 'line',
          from: { nodeId: 'traveler' },
          to: [10, -100, 0],
          via: [
            {
              center: [0, 0, 0],
              radius: 10,
              wrap: 'cw',
              shaft: { targetId: 'spindle', referenceLength: 80, referenceAngle: 180 },
            },
          ],
          winch: { targetId: 'drum', radius: 5, referenceLength: 180 + 10 * Math.PI },
        },
      },
    ])
    const frame = evaluate(doc, 1)
    expect(frame.transforms.get('spindle')!.rotation[2]).toBeCloseTo((-6 * 180) / Math.PI)
    expect(frame.transforms.get('drum')!.rotation[2]).toBeCloseTo((12 * 180) / Math.PI)
    const wrong = applyCommands(doc, [{ op: 'update', id: 'spindle', patch: { position: [5, 0, 0] } }])
    expect(() => requireMechanicalPose(evaluate(wrong, 1), 1)).toThrow(/axis/)
  })
})
