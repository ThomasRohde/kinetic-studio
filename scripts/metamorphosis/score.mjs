// Motion is the score. For linear channels the binding phase is an
// excursion from the assembly drawing. Spin channels use unwrapped degrees.
export function score(batches) {
  const commands = batches.flatMap((b) => b.commands)
  const nodes = new Map(commands.filter((c) => c.node).map(({ node }) => [node.id, node]))
  const edits = []
  const profile = (id, preset, decay, hardness, brightness, roughness) =>
    edits.push({
      op: 'acousticProfile',
      id,
      patch: { preset, decay, hardness, brightness, roughness },
    })
  profile('drive', 'castIron', 0.23, 0.77, 0.46, 0.74)
  profile('rail', 'steel', 0.098, 0.78, 0.62, 0.75)
  profile('thud', 'rubber', 0.15, 0.42, 0.23, 0.64)
  profile('chassis', 'aluminum', 0.24, 0.62, 0.48, 0.54)
  profile('optics', 'glass', 0.65, 0.43, 0.48, 0.12)
  const source = (id, profile, bindings, patch = {}) =>
    edits.push({ op: 'sound', ids: [id], patch: { profile, bindings, ...patch } })
  const lane = (driveId, ch) => {
    const axis = ch.toLowerCase(),
      property = ch === axis ? 'position' : 'rotation'
    return { driveId, property, axis }
  }
  const motor = (id, ch, note, reference, gain) => ({ kind: 'motor', ...lane(id, ch), note, reference, gain })
  const friction = (id, ch, reference, gain) => ({ kind: 'travel', ...lane(id, ch), reference, gain })
  const catchAt = (id, ch, offset, note, decay, gain, reference, direction = 'both') => {
    const spec = lane(id, ch)
    const home = nodes.get(id)[spec.property]?.['xyz'.indexOf(spec.axis)] ?? 0
    return { kind: 'cross', ...spec, phase: home + offset, note, decay, gain, reference, direction }
  }
  // Let the struck part's own material colour the catch. A specified
  // pitch switches to tuned modes, reserved for the chassis and sensors.
  const metal = (id, ch, offset, decay, gain, reference, direction) =>
    catchAt(id, ch, offset, undefined, decay, gain, reference, direction)
  const rack = (id, ch, interval, reference, gain) => ({
    kind: 'tick',
    ...lane(id, ch),
    interval,
    reference,
    gain,
    phase: 0.38,
    decay: 0.056,
  })
  const ping = (phase, note, decay, gain) => ({ kind: 'pulse', interval: 23, phase, note, decay, gain })
  // Energise and shut down. The computer uses a three-note signature.
  source('pupil', 'optics', [
    ping(0.16, 'D4', 0.52, -12),
    ping(0.29, 'A4', 0.48, -17),
    ping(0.41, 'E5', 0.41, -18),
    ping(21.54, 'A4', 0.35, -14),
    ping(21.68, 'D4', 0.26, -12),
  ])
  source('hubLock', 'drive', [
    metal('keel', 'z', 0.53, 0.145, -6, 9, 'up'),
    metal('stand', 'z', -11.65, 0.18, -9, 4),
    motor('stand', 'z', 95, 28, -8),
    metal('stand', 'z', -1, 0.09, -8, 26),
    catchAt('stand', 'z', -11.95, 76, 0.26, 2, 6),
    catchAt('keel', 'z', 2.93, 121, 0.21, -3, 6),
  ])
  source('stabilizer', 'thud', [
    catchAt('stand', 'z', -11.9, 54, 0.36, 1, 6),
    catchAt('keel', 'z', 0.06, 78, 0.31, 0, 9, 'down'),
    friction('stand', 'z', 24, -1),
  ])
  source('ankleCap_R', 'rail', [
    motor('foot_R', 'x', 166, 19, -10),
    rack('foot_R', 'x', 1.33, 26, -11),
    catchAt('foot_R', 'x', 10.63, 163, 0.16, -2, 7),
  ])
  source('shoe_L', 'thud', [
    catchAt('shoe_L', 'z', -11.91, 94, 0.14, 0, 9),
    catchAt('keel', 'z', 0.05, 59, 0.33, 1, 5, 'down'),
  ])
  source('yoke_L', 'rail', [
    friction('rail_L', 'x', 42, -2),
    rack('rail_L', 'x', 3.3, 34, -9),
    metal('rail_L', 'x', -25.75, 0.16, -6, 9),
    catchAt('rail_L', 'x', -0.18, 134, 0.14, -3, 11),
  ])
  source('yoke_R', 'chassis', [
    motor('rail_R', 'x', 69, 41, -4),
    catchAt('rail_R', 'x', 25.78, 103, 0.22, 0, 8),
    catchAt('rail_R', 'x', 0.15, 136, 0.18, -1, 9),
  ])
  source('hoodRail_L', 'rail', [rack('slide_L', 'y', 4, 24, -8), metal('slide_L', 'y', 13.92, 0.103, -6, 7)])
  // Two parallel sounds travel with the axle. Short latches sit just
  // inside the stops so both strokes fire without coincident triggers.
  source('ankleRing_R', 'drive', [
    motor('ankle', 'X', 57, 31, 0),
    { kind: 'gear', driveId: 'ankle', axis: 'x', teeth: 192, reference: 46, gain: -6 },
    catchAt('ankle', 'X', 0.12, 82, 0.31, 1, 6),
    catchAt('ankle', 'X', 99.4, 71, 0.34, 1, 6),
  ])
  source('ankleRing_L', 'rail', [
    metal('ankle', 'X', 0.69, 0.105, -7, 8),
    metal('ankle', 'X', 99.15, 0.22, -7, 9, 'up'),
    friction('ankle', 'X', 39, 1),
    metal('carriage', 'x', 6.95, 0.11, -6, 9),
    catchAt('ankle', 'X', 97.04, 146, 0.29, -2, 7, 'down'),
  ])
  source('piston0_R', 'drive', [
    motor('ram', 'y', 126, 17, -8),
    rack('ram', 'y', 2, 27, -10),
    catchAt('ram', 'y', 30.82, 96, 0.23, 0, 8),
  ])
  source('guide0_L', 'rail', [
    friction('ram', 'y', 14, 1),
    metal('ram', 'y', 30.93, 0.08, -6, 8),
    metal('ram', 'y', 0.22, 0.13, -6, 12),
  ])
  source('kneeCore_R', 'chassis', [
    metal('hip', 'X', 25.57, 0.14, -7, 10),
    metal('carriage', 'x', 6.82, 0.11, -8, 6),
    catchAt('knee', 'X', -25.9, 103, 0.19, -2, 10),
    catchAt('knee', 'X', -13.08, 192, 0.097, -4, 9),
  ])
  source('pelvis', 'drive', [
    catchAt('hip', 'X', 25.88, 71, 0.39, 1, 10),
    catchAt('hip', 'X', 5.96, 155, 0.17, -4, 5, 'up'),
  ])
  source('hinge_R', 'rail', [
    catchAt('mantle_R', 'Y', 121.7, 96, 0.18, -4, 19, 'down'),
    motor('mantle_R', 'Y', 187, 183, -10),
    metal('mantle_R', 'Y', 2.2, 0.1, -8, 36),
    metal('mantle_R', 'Y', 122.8, 0.15, -6, 27, 'up'),
  ])
  source('hinge_L', 'rail', [
    catchAt('mantle_L', 'Y', -123.12, 102, 0.16, -2, 19, 'down'),
    friction('mantle_L', 'Y', 196, -1),
    metal('mantle_L', 'Y', -1, 0.14, -6, 20),
    metal('mantle_L', 'Y', -123.9, 0.16, -6, 13, 'down'),
  ])
  source('trayHinge', 'chassis', [
    motor('fascia', 'X', 66, 212, -5),
    metal('fascia', 'X', -201.9, 0.13, -6, 52, 'up'),
    metal('fascia', 'X', -199.5, 0.13, -8, 52, 'down'),
    rack('fascia', 'X', 19, 240, -8),
    catchAt('fascia', 'X', -202.3, 124, 0.19, -2, 53, 'down'),
    catchAt('fascia', 'X', -1.6, 94, 0.22, -1, 65, 'up'),
  ])
  source('bushing_L', 'drive', [
    metal('neck', 'y', 35.7, 0.089, -6, 9),
    metal('neck', 'y', 0.51, 0.15, -6, 12),
    motor('neck', 'y', 108, 34, -8),
    catchAt('neck', 'y', 35.9, 91, 0.2, -1, 6),
    metal('neck', 'y', 1.2, 0.16, -6, 16),
  ])
  source('phone_R', 'optics', [
    motor('scan', 'Y', 188, 45, -10),
    catchAt('scan', 'Y', 21.7, 'A4', 0.43, -11, 11, 'up'),
    catchAt('scan', 'Y', -15.67, 'E5', 0.41, -14, 19, 'down'),
  ])
  source('wristGuide_L', 'rail', [
    friction('claw_L', 'y', 28, 1),
    rack('claw_L', 'y', 3.3, 30, -8),
    metal('claw_L', 'y', -24.65, 0.08, -6, 19),
    catchAt('claw_L', 'y', -0.86, 109, 0.22, -3, 23),
  ])
  source('elbowCore_R', 'drive', [
    catchAt('arm_R', 'X', -23.73, 78, 0.2, -4, 9),
    motor('arm_R', 'X', 166, 23, -9),
    catchAt('elbow_R', 'X', -30.8, 151, 0.14, -4, 9),
    catchAt('arm_R', 'X', -23.9, 170, 0.24, -3, 12),
  ])
  source('pivot_R', 'rail', [
    motor('fingers_R', 'X', 146, 62, -8),
    metal('fingers_R', 'X', -32.3, 0.08, -7, 24),
    catchAt('fingers_R', 'X', -4.81, 122, 0.13, -3, 19, 'up'),
    metal('fingers_R', 'X', -4.1, 0.065, -6, 13, 'up'),
    metal('fingers_R', 'X', -0.91, 0.08, -7, 22, 'up'),
  ])
  source('hook_L', 'rail', [metal('thumb_L', 'X', 39.3, 0.095, -6, 26)])
  source('vector', 'optics', [
    catchAt('fascia', 'X', -200.03, 'D4', 0.96, -8, 6, 'up'),
    catchAt('scan', 'Y', -15.8, 'D5', 0.64, -11, 9, 'up'),
    catchAt('fingers_R', 'X', -4.03, 'A4', 0.76, -9, 12, 'up'),
    catchAt('scan', 'Y', 17.95, 'E5', 0.69, -13, 15, 'up'),
  ])
  edits.push({ op: 'mix', patch: { room: 0.44, spatial: 0.89, seed: 2205, gain: 3.7 } })
  return edits
}
