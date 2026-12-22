import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, type SceneDocument } from '../../core'
import { alignedPose, dropPose, pinPose, socketPose, type ModelPlacement } from './placement'

function setup() {
  const root = new T.Group()
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 1000)
  camera.position.set(0, 0, 100)
  camera.lookAt(0, 0, 0)
  const rect = { left: 300, top: 100, width: 400, height: 400 }
  return { root, camera, rect }
}
function facing(pose: ModelPlacement) {
  const [x, y, z] = pose.rotation.map(T.MathUtils.degToRad)
  return new T.Vector3(0, 0, 1).applyEuler(new T.Euler(x, y, z, 'XYZ'))
}

describe('model placement', () => {
  it('places the origin against the nearest visible mesh, ignores helpers and can aim through to the floor', () => {
    const stage = setup()
    const cube = new T.Mesh(new T.BoxGeometry(10, 10, 10), new T.MeshBasicMaterial())
    cube.position.z = 12
    stage.root.add(cube)
    const hidden = cube.clone(),
      marker = cube.clone()
    hidden.visible = false
    hidden.position.z = 35
    marker.userData.bone = 'knee'
    marker.position.z = 60
    stage.root.add(hidden, marker)
    const pose = dropPose(stage, 500, 300)!
    expect(pose.position).toEqual([0, 0, 17])
    expect(facing(pose).toArray()).toEqual([0, 0, 1])
    expect(dropPose(stage, 500, 300, true)?.position).toEqual([0, 0, 0])
    expect(dropPose(stage, 700, 300)?.position[0]).toBeCloseTo(100 * Math.tan(Math.PI / 6), 7)
    expect(dropPose(stage, 10, 10)).toBeUndefined()
    stage.camera.lookAt(0, 0, 300)
    expect(() => dropPose(stage, 500, 300, true)).toThrow(/out of view/)
    cube.geometry.dispose()
    cube.material.dispose()
  })
  it('uses the transformed instance face normal for local +Z, including a nonuniform scale', () => {
    const stage = setup()
    const panel = new T.InstancedMesh(new T.PlaneGeometry(10, 10), new T.MeshBasicMaterial(), 1)
    const tilt = 0.49
    panel.setMatrixAt(0, new T.Matrix4().makeRotationX(tilt).setPosition(0, 0, 10))
    panel.scale.set(1, 2, 0.75)
    stage.root.add(panel)
    const pose = dropPose(stage, 500, 300)!
    expect(pose.position[2]).toBeCloseTo(7.5)
    expect(
      facing(pose).distanceTo(new T.Vector3(0, -Math.sin(tilt) / 2, Math.cos(tilt) / 0.75).normalize()),
    ).toBeLessThan(1e-6)
    panel.geometry.dispose()
    panel.material.dispose()
    panel.dispose()
  })
  it('uses the full orientation of a named socket without inheriting source metre scaling twice', () => {
    const basis = new T.Group(),
      socket = new T.Group()
    basis.scale.setScalar(1000)
    basis.rotation.x = Math.PI / 2
    basis.position.set(1, 2, 3)
    basis.add(socket)
    socket.position.set(0.1, 0.2, 0.3)
    socket.rotation.y = Math.PI / 3
    const pose = socketPose(socket)
    expect(pose.position[0]).toBeCloseTo(101, 6)
    expect(pose.position[1]).toBeCloseTo(-298, 6)
    expect(pose.position[2]).toBeCloseTo(203, 6)
    expect(pose.rotation[2]).toBeCloseTo(60, 6)
    expect(facing(pose).z).toBeCloseTo(1, 6)
  })
  it('evaluates a saved surface pin in world space and refuses stale references', () => {
    const d = createDocument('Dock', 'dock')
    let doc: SceneDocument = applyCommands(d, [
      { op: 'create', node: { id: 'frame', name: 'Frame', position: [10, 5, 0], rotation: [0, 0, 90] } },
      {
        op: 'create',
        node: {
          id: 'motor',
          name: 'Motor',
          parentId: 'frame',
          position: [0, 10, 0],
          geometry: { kind: 'gear', teeth: 24, module: 1.75, height: 6, bore: 4 },
        },
      },
      {
        op: 'pin',
        pin: {
          id: 'connector',
          name: 'Deck',
          targetId: 'motor',
          point: [2, 0, 3],
          normal: [1, 0, 0],
          camera: d.camera,
        },
      },
    ])
    const stage = { sample: () => doc, timeline: () => ({ time: 0, speed: 1, playing: false }) }
    const pose = pinPose(stage, 'connector')
    expect(pose.position).toEqual([0, 7, 3])
    expect(facing(pose).distanceTo(new T.Vector3(0, 1, 0))).toBeLessThan(1e-6)
    doc = applyCommands(doc, [
      {
        op: 'update',
        id: 'motor',
        patch: { geometry: { kind: 'gear', teeth: 24, module: 1.75, height: 6, bore: 5 } },
      },
    ])
    expect(() => pinPose(stage, 'connector')).toThrow(/valid/)
    expect(() => pinPose(stage, 'unknown')).toThrow(/valid/)
    expect(() => alignedPose(new T.Vector3(), new T.Vector3())).toThrow(/normal/)
  })
})
