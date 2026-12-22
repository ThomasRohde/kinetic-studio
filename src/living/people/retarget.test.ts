import * as T from 'three'
import { expect, it } from 'vitest'
import { vec } from './math'
import { makeImportedRig, suggestMapping } from './retarget'
import { retargetSchema } from './schema'

function model() {
  const root = new T.Group(),
    basis = new T.Group()
  root.add(basis)
  const bones: T.Bone[] = []
  function bone(parent: T.Object3D, name: string, x: number, y: number, z: number) {
    const b = new T.Bone()
    b.position.set(x, y, z)
    b.name = name
    b.userData.sourceName = name
    b.userData.sourceIndex = bones.length
    parent.add(b)
    bones.push(b)
    return b
  }
  basis.rotation.z = 0.33
  const hips = bone(basis, 'Rig:Hips', 0, 0, 950)
  const spine = bone(hips, 'Spine', 0, 0, 255)
  const chest = bone(spine, 'Chest', 0, 0, 205)
  bone(chest, 'Head', 0, 0, 186)
  for (const [side, n] of [
    [-1, 'Left'],
    [1, 'Right'],
  ] as const) {
    const hip = bone(hips, n + 'UpLeg', side * 98, 0, 0)
    const knee = bone(hip, n + 'Leg', side * 15, 12, -447)
    bone(knee, n + 'Foot', 0, -12, -418)
    const shoulder = bone(chest, n + 'Arm', side * 198, 0, 24)
    shoulder.rotation.x = 0.37 * side
    const twist = bone(shoulder, n + 'Roll', side * 140, 0, 0)
    const elbow = bone(twist, n + 'ForeArm', side * 166, 0, 0)
    bone(elbow, n + 'Hand', side * 264, 0, 0)
  }
  return { root, bones }
}

it('suggests numbered chains by ancestry and reserves explicit overrides and disabled slots', () => {
  const roster = [
    { name: 'body', node: 0 },
    { name: 'pelvis', node: 1, parent: 0 },
    { name: 'arm_joint_L_3', node: 2, parent: 1 },
    { name: 'arm_joint_L_1', node: 4, parent: 3 },
    { name: 'arm_joint_L_2', node: 3, parent: 2 },
    { name: 'clavicle_r', node: 5, parent: 1 },
    { name: 'mixamorig:RightForeArm', node: 6, parent: 5 },
  ]
  const automatic = suggestMapping(roster)
  expect(automatic.filter((v) => v.semantic.startsWith('Left')).map((v) => v.node)).toEqual([2, 3, 4])
  expect(automatic.find((v) => v.semantic === 'RightLowerArm')?.node).toBe(6)
  expect(automatic.find((v) => v.semantic === 'Hips')?.node).toBe(1)
  const corrected = suggestMapping(roster, [
    { semantic: 'Hips', node: 0 },
    { semantic: 'LeftHand', node: -1 },
  ])
  expect(corrected.find((v) => v.semantic === 'Hips')).toMatchObject({ node: 0, confidence: 1 })
  expect(corrected.some((v) => v.semantic === 'LeftHand')).toBe(false)
  expect(
    retargetSchema.safeParse({
      map: [
        { semantic: 'LeftHand', node: 1 },
        { semantic: 'RightHand', node: 1 },
      ],
    }).success,
  ).toBe(false)
})

it('solves an imported T-pose with roll joints, different limb proportions and missing optional joints', () => {
  for (const action of ['walk', 'reach', 'operator']) {
    const { root, bones } = model()
    const rig = makeImportedRig(root, retargetSchema.parse({ action, inPlace: false }))
    const report = rig.inspect(0)
    expect(report.missing).toContain('LeftShoulder')
    expect(report.missing).toContain('RightToe')
    expect(report.skipped).toEqual([])
    let max = 0,
      actual = 0
    for (let i = 0; i < 128; i++) {
      const t = ((i * 17) % 128) * 0.25
      rig.seek(t)
      root.updateMatrixWorld(true)
      for (const row of rig.inspect(t).measurements!) {
        const bone = bones.find((b) => b.userData.semantic === row.joint)!
        max = Math.max(max, row.gap)
        actual = Math.max(actual, bone.getWorldPosition(vec()).distanceTo(vec(...row.achieved)))
      }
    }
    expect(max).toBeLessThan(0.001)
    expect(actual).toBeLessThan(0.001)
  }
})

it('fails early when the explicit source mapping cannot be resolved', () => {
  const { root } = model()
  expect(() =>
    makeImportedRig(root, retargetSchema.parse({ map: [{ semantic: 'Hips', node: 3071 }] })),
  ).toThrow('Missing retarget node')
})
