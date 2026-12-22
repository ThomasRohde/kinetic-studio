import { expect, it } from 'vitest'
import { actionWindows, stationPhase, stationTime, stripAt } from './clock'
import { clip, carryLayers, matchArm } from './author'
import { casePose } from './case'
import { evaluate, extractRoot } from './pose'
import { deg, measure, vec } from './math'
import { personSchema, operatorPerson, stationMechanism, stationPeople, stripSchema } from './schema'
import { stance } from './steps'
import { hoist } from './targets'

it('matches a free wrist and a loaded hand in both directions without changing the elbow plane', () => {
  for (const [p, time, side] of [
    [operatorPerson, 19, 'left'],
    [operatorPerson, 19, 'right'],
    [stationPeople[0], 6, 'right'],
    [personSchema.parse({ action: 'walk' }), 0.47, 'left'],
  ] as const) {
    const from = evaluate(p, time)
    const fk = matchArm(p, time, side, 'FK')
    const ik = matchArm(fk, time, side, 'IK')
    expect(ik[side === 'left' ? 'leftGrip' : 'rightGrip']).toBeDefined()
    for (const result of [fk, ik]) {
      const f = evaluate(result, time)
      for (const [name, frame] of Object.entries(f.frames)) {
        if (/Fold|Cuff/.test(name)) continue
        expect(frame.point.distanceTo(from.frames[name].point)).toBeLessThan(0.1)
        expect(frame.turn.angleTo(from.frames[name].turn) / deg).toBeLessThan(0.01)
      }
    }
  }
})

it('preserves planted walk and two-handed local carry while speaking across clip cycles', () => {
  const base = personSchema.parse({
    action: 'idle',
    rig: 'field',
    cues: [
      { time: 0, mouth: 0 },
      { time: 1, mouth: 0.75 },
      { time: 1.75, mouth: 0.06 },
    ],
  })
  const p = carryLayers(base, 0)
  const walk = { ...base, action: 'walk' as const }
  const m = measure(p)
  for (const t of [0, 0.5, 0.75, 1, 1.999999, 2, 2.01, 2.8, 3.8, 4, 5.9]) {
    const f = evaluate(p, t)
    expect(f.layers).toHaveLength(2)
    expect(casePose(f.frames, m).grip.gap).toBeLessThan(1e-6)
    expect(f.mouth).toBeCloseTo(evaluate(base, t).mouth, 8)
    for (const c of f.contacts.filter((v) => v.joint.endsWith('Hand'))) {
      expect(c.target).toBe('Portable carry')
      expect(c.gap).toBeLessThan(1e-6)
    }
    const baseline = evaluate(walk, t)
    for (const name of ['LeftFoot', 'RightFoot', 'LeftToe', 'RightToe', 'Hips']) {
      expect(f.frames[name].point.distanceTo(baseline.frames[name].point)).toBeLessThan(1e-6)
    }
    expect(f.frames.LeftLowerLeg.point.distanceTo(f.frames.LeftFoot.point)).toBeCloseTo(m.shin, 7)
  }
  expect(evaluate(p, 1).mouth).toBe(0.75)
  const schedule = actionWindows(p, 6)
  expect(schedule.filter((s) => s.id === p.strips[0].id)).toHaveLength(3)
  expect(
    schedule
      .filter((s) => s.action === 'walk')
      .flatMap((s) => s.events)
      .map((e) => e.time),
  ).toEqual(Array.from({ length: 13 }, (_, i) => i / 2))
})

it('crossfades in local channels without scaling limbs, and reverses custom events exactly once', () => {
  const base = personSchema.parse({ action: 'walk' })
  const gesture = {
    ...clip(base, 'reach', 1),
    trimIn: 0.2,
    trimOut: 3.2,
    duration: 3,
    rate: -2,
    loop: true,
    mask: 'arms' as const,
    fadeIn: 0.3,
    fadeOut: 0.4,
    events: [{ name: 'report', time: 1.4 }],
  }
  const p = personSchema.parse({ ...base, strips: [gesture] })
  const m = measure(p)
  for (const t of [0.5, 1, 1.01, 1.2, 1.5, 1.78, 2.49, 2.51, 3.88, 4, 4.35]) {
    const f = evaluate(p, t)
    expect(f.frames.RightLowerArm.point.distanceTo(f.frames.RightUpperArm.point)).toBeCloseTo(m.upper, 7)
    expect(f.frames.RightHand.point.distanceTo(f.frames.RightLowerArm.point)).toBeCloseTo(m.lower, 7)
    expect(f.frames.LeftFoot.point.distanceTo(evaluate(base, t).frames.LeftFoot.point)).toBeLessThan(1e-5)
  }
  const events = actionWindows(p, 6).flatMap((w) => w.events.filter((e) => e.name === 'report'))
  expect(events).toHaveLength(2)
  expect(events[0].time).toBeCloseTo(1.9)
  expect(events[1].time).toBeCloseTo(3.4)
  for (const e of events) expect(stripAt(gesture, e.time)?.sourceTime).toBeCloseTo(e.sourceTime)
  expect(stripSchema.safeParse({ ...gesture, trimIn: 3.2 }).success).toBe(false)
  expect(stripSchema.safeParse({ ...gesture, duration: 3600 }).success).toBe(false)
  expect(personSchema.safeParse({ ...p, strips: [gesture, gesture] }).success).toBe(false)
})

it('keeps the hoist event clock and the moving rig on the same nonlinear time map', () => {
  for (const seconds of [4, 10, 14, 24]) {
    const mechanism = { ...stationMechanism, hoistTime: seconds }
    const events = actionWindows(stationPeople[2], 60, mechanism)[0].events
    const landed = events.find((e) => e.name === 'land')!
    expect(landed.time).toBeCloseTo(17 + seconds)
    expect(hoist(landed.time, mechanism).owner).toBe('base')
    const at = (name: string) => hoist(events.find((e) => e.name === name)!.time, mechanism)
    expect(at('ratchet-stroke').handleDegrees).toBeCloseTo(39)
    expect(at('ratchet-reset').handleDegrees).toBeCloseTo(0)
    expect(at('ratchet-reset').latch).toBeCloseTo(0.5)
    expect(at('latch').latch).toBeCloseTo(1)
    expect(at('ratchet-return').latch).toBeCloseTo(1)
    expect(at('ratchet-return').handleDegrees).toBeCloseTo(0)
    const control = actionWindows(stationPeople[1], 60, mechanism)[0].events
    for (const [event, expected] of [
      ['pin-engaged', 1],
      ['pin-open', 0],
    ] as const) {
      expect(hoist(control.find((e) => e.name === event)!.time, mechanism).capture).toBeCloseTo(expected)
    }
    for (const phase of [12, 17, 18.3, 25.9, 31, 40]) {
      expect(stationPhase(stationTime(phase, seconds), seconds)).toBeCloseTo(phase)
    }
  }
})

it('extracts unwrapped gait travel and preserves gaze after a lower-body override', () => {
  const p = carryLayers(personSchema.parse({ inPlace: true, gaze: [0, 2000, 1650], variation: false }), 0)
  const root = extractRoot(p, 4.35)
  expect(root.owner).toBe('stride')
  expect(root.removed).toBe(true)
  expect(root.position[1]).toBeCloseTo(p.stride * 2 * 4.35)
  const f = evaluate(p, 4.35)
  expect(Math.abs(f.frames.Hips.point.y)).toBeLessThan(2)
  expect(f.look.toArray()).toEqual([0, 2000, 1650])
  const forward = vec(0, 1, 0).applyQuaternion(f.frames.Head.turn)
  expect(forward.y).toBeGreaterThan(0.97)
})

it('uses a path for displacement, honours a hold, supports a seated target and reports unreachable pins', () => {
  const p = personSchema.parse({
    action: 'walk',
    inPlace: true,
    path: [
      { time: 0, position: [0, 0, 0] },
      { time: 2, position: [0, 960, 0], yaw: 0 },
      { time: 4, position: [0, 960, 0], yaw: 0 },
      { time: 6, position: [-650, 1890, 80], yaw: 40 },
    ],
  })
  const body = stance(3, p, measure(p), hoist(3, stationMechanism))
  expect(body.base.point.toArray()).toEqual([0, 960, 0])
  expect(body.left.planted && body.right.planted).toBe(true)
  expect(actionWindows(p, 6)[0].events.every((e) => e.time <= 2 || e.time > 4)).toBe(true)
  const seated = personSchema.parse({ action: 'seated', seat: [-10, 32, 456] })
  const f = evaluate(seated, 0)
  expect(f.frames.Hips.point.distanceTo(vec(-10, 32, 541))).toBeLessThan(0.01)
  const off = evaluate({ ...seated, leftGrip: [-8000, -5000, 3500] }, 0)
  const missed = off.contacts.find((c) => c.joint === 'LeftHand')!
  expect(missed.remedy).toContain('stance')
  expect(missed.gap).toBeGreaterThan(5000)
  expect(off.frames.LeftLowerArm.point.distanceTo(off.frames.LeftHand.point)).toBeCloseTo(
    measure(seated).lower,
  )
})
