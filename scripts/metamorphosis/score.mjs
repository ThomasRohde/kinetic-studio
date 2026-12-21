// The only excitation is rotor speed. Each motor lives on its casing
// and reads one local channel of the mechanism it powers.
export function score() {
  const commands = []
  const housing = (id, preset, roughness) =>
    commands.push({ op: 'acousticProfile', id, patch: { preset, roughness } })
  housing('drive', 'castIron', 0.96)
  housing('rail', 'steel', 0.86)
  housing('servo', 'aluminum', 0.74)

  // Hz at reference speed, mm/s or degrees/s, then dB. Uppercase
  // channels rotate. The same drive slows and reverses with the rig.
  const motor = (id, profile, driveId, ch, note, reference, gain) => {
    const axis = ch.toLowerCase()
    const property = ch === axis ? 'position' : 'rotation'
    const binding = { kind: 'motor', driveId, property, axis, note, reference, gain }
    commands.push({ op: 'sound', ids: [id], patch: { profile, bindings: [binding] } })
  }

  // Three jacks take the weight, then the axle separates and the soles extend.
  motor('hubLock', 'drive', 'stand', 'z', 95, 29, 1)
  motor('support_R', 'rail', 'pad_R', 'z', 228, 24, -4)
  motor('support_L', 'rail', 'pad_L', 'z', 364, 24, -10)
  motor('ankleCap_R', 'drive', 'foot_R', 'x', 99, 21, 0)
  motor('shoe_L', 'servo', 'shoe_L', 'z', 252, 25, -5)
  motor('yoke_R', 'drive', 'rail_R', 'x', 79, 49, 0)
  motor('yoke_L', 'rail', 'rail_L', 'x', 158, 53, -4)
  motor('hoodRail_L', 'rail', 'slide_L', 'y', 210, 26, -3)

  // The deep axle carries the long rise. The ram, knee and hip overlap it.
  motor('ankleRing_R', 'drive', 'ankle', 'X', 68, 34, 0.5)
  motor('piston0_R', 'rail', 'ram', 'y', 160, 17, -3)
  motor('kneeCore_R', 'drive', 'knee', 'X', 112, 17, -3)
  motor('pelvis', 'drive', 'hip', 'X', 139, 23, -2)
  motor('hinge_L', 'rail', 'mantle_L', 'Y', 228, 152, -6)
  motor('hinge_R', 'rail', 'mantle_R', 'Y', 234, 155, -6)
  motor('trayHinge', 'drive', 'fascia', 'X', 86, 185, 0)
  motor('bushing_L', 'rail', 'neck', 'y', 160, 28, -1)

  // The quieter scan and hand have the sound field to themselves at full height.
  motor('phone_R', 'servo', 'scan', 'Y', 226, 56, 1)
  motor('elbowCore_R', 'drive', 'arm_R', 'X', 88, 19, -1)
  motor('wristGuide_L', 'rail', 'claw_L', 'y', 346, 26, -8)
  motor('pivot_R', 'servo', 'fingers_R', 'X', 325, 90, -3)
  commands.push({ op: 'mix', patch: { room: 0.37, spatial: 0.84, seed: 2205, gain: 7.4 } })
  return commands
}
