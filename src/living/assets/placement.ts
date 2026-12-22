import * as T from 'three'
import { evaluate, worldMatrices, type Vec3 } from '../../core'
import { spatialPin } from '../../core/selection'
import { invalid } from '../../core/errors'
import type { Viewport } from '../../render/viewport'

export type ModelPlacement = { position: Vec3; rotation: Vec3 }
export type ModelStageView = Pick<Viewport, 'sample' | 'timeline' | 'model' | 'rig' | 'canvas'>
const up = new T.Vector3(0, 0, 1)

function pose(point: T.Vector3, orientation: T.Quaternion): ModelPlacement {
  const angles = new T.Euler().setFromQuaternion(orientation, 'XYZ')
  if (![...point.toArray(), angles.x, angles.y, angles.z].every(Number.isFinite))
    invalid('The placement has a non-finite transform. Check the target scale.')
  return {
    position: point.toArray(),
    rotation: [angles.x, angles.y, angles.z].map(T.MathUtils.radToDeg) as Vec3,
  }
}

export function alignedPose(point: T.Vector3, normal: T.Vector3): ModelPlacement {
  if (![...point.toArray(), ...normal.toArray()].every(Number.isFinite) || normal.lengthSq() < 1e-12)
    invalid('The target has no usable surface normal. Choose another pin or drop on the grid.')
  const orientation = new T.Quaternion().setFromUnitVectors(up, normal.clone().normalize())
  return pose(point, orientation)
}

export function socketPose(socket: T.Object3D) {
  // The new occurrence will apply its own glTF Y-up basis. Remove that
  // basis here so source orientations agree, without inheriting asset scale.
  const basisInverse = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -Math.PI / 2)
  const rotation = socket.getWorldQuaternion(new T.Quaternion()).normalize().multiply(basisInverse)
  return pose(socket.getWorldPosition(new T.Vector3()), rotation)
}

type PlacementTarget = { key: string; label: string; locate: () => ModelPlacement }
export function placementTargets(stage: ModelStageView) {
  const doc = stage.sample()
  const targets: PlacementTarget[] = (doc.pins ?? [])
    .filter((p) => !p.invalidated)
    .map((p) => ({
      key: 'pin:' + p.id,
      label: 'Pin · ' + p.name,
      locate: () => pinPose(stage, p.id),
    }))
  // Show sockets of the selected model only. Scene-wide socket lists on
  // linked populations can be prohibitively large and hard to disambiguate.
  const owner = doc.selection.at(-1)
  if (!owner) return targets
  const occurrence = stage.model.cast.get(owner)
  const sockets = occurrence?.source.asset?.model.sockets
  if (!occurrence || !sockets?.length) return targets
  const byIndex = new Map(sockets.map((item) => [item.node, item.name]))
  occurrence.instance.root.traverseVisible((node) => {
    const index = node.userData.sourceIndex
    const name = byIndex.get(index)
    if (name)
      targets.push({
        key: 'socket:' + index,
        label: 'Socket · ' + name + ' (#' + index + ')',
        locate: () => {
          if (stage.model.cast.get(owner) !== occurrence)
            invalid('The selected model changed. Reopen the browser to refresh sockets.')
          return socketPose(node)
        },
      })
  })
  return targets
}

export function pinPose(stage: Pick<ModelStageView, 'sample' | 'timeline'>, id: string) {
  const doc = stage.sample(),
    pin = doc.pins?.find((p) => p.id === id)
  if (!pin || pin.invalidated) invalid('The selected pin is no longer valid. Choose another placement point.')
  const { time, explode } = stage.timeline()
  const transform = worldMatrices(doc, evaluate(doc, time, explode)).get(pin.targetId)
  if (!transform) invalid('The target of that pin is missing.')
  const located = spatialPin(pin, transform)
  if (!('worldPoint' in located)) invalid('The selected pin was invalidated.')
  return alignedPose(
    new T.Vector3().fromArray(located.worldPoint),
    new T.Vector3().fromArray(located.worldNormal),
  )
}

export type DropSurface = {
  root: T.Object3D
  camera: T.Camera
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
}
export function dropPose({ root, camera, rect }: DropSurface, x: number, y: number, gridOnly = false) {
  if (
    !rect.width ||
    !rect.height ||
    x < rect.left ||
    y < rect.top ||
    x > rect.left + rect.width ||
    y > rect.top + rect.height
  )
    return undefined
  const ndc = new T.Vector2(((x - rect.left) * 2) / rect.width - 1, 1 - ((y - rect.top) * 2) / rect.height)
  camera.updateWorldMatrix(true, false)
  const ray = new T.Raycaster()
  ray.setFromCamera(ndc, camera)
  if (!gridOnly) {
    // One surface query on release. The pointer preview stays inexpensive
    // even over a populated landscape with an instanced ground layer.
    const meshes: T.Mesh[] = []
    root.updateWorldMatrix(true, true)
    root.traverseVisible((object) => {
      if (
        object instanceof T.Mesh &&
        !object.userData.bone &&
        [object.material].flat().some((m) => m.visible)
      )
        meshes.push(object)
    })
    const hit = ray.intersectObjects(meshes, false).find((h) => h.face)
    if (hit?.face) {
      const matrix = hit.object.matrixWorld.clone()
      if (hit.object instanceof T.InstancedMesh && hit.instanceId !== undefined) {
        const instance = new T.Matrix4()
        hit.object.getMatrixAt(hit.instanceId, instance)
        matrix.multiply(instance)
      }
      const normal = hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(matrix))
      if (normal.dot(ray.ray.direction) > 0) normal.negate()
      return alignedPose(hit.point, normal)
    }
  }
  const point = ray.ray.intersectPlane(new T.Plane(up, 0), new T.Vector3())
  if (!point) invalid('The ground plane is out of view. Drop onto a visible surface or change the camera.')
  return alignedPose(point, up)
}
