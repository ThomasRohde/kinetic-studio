import * as T from 'three'
import { vec, type Weight, type Ring, Surface } from './mesh'
import { feet } from './paths'
import type { V3 } from './schema'

export class Rig {
  joints: { name: string; parent: number; p: T.Vector3 }[] = []
  private byName = new Map<string, number>()
  add(name: string, parent: string | null, p: V3) {
    const index = this.joints.length
    this.joints.push({ name, parent: parent === null ? -1 : this.index(parent), p: vec(...p) })
    this.byName.set(name, index)
    return index
  }
  index(name: string) {
    const i = this.byName.get(name)
    if (i === undefined) throw Error('Missing wildlife bone ' + name)
    return i
  }
  at(name: string) {
    return this.joints[this.index(name)].p
  }
  weight(name: string, other?: string, w = 0): Weight {
    return other ? [this.index(name), this.index(other), w] : [this.index(name)]
  }
}

export function ungulateRig() {
  const rig = new Rig()
  rig.add('spine', null, [0, 0, 973])
  rig.add('neck', 'spine', [0, 427, 996])
  rig.add('skull', 'neck', [0, 810, 1594])
  rig.add('jaw', 'skull', [0, 905, 1539])
  rig.add('tail', 'spine', [0, -624, 1027])
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'left' : 'right'
    rig.add('ear.' + side, 'skull', [s * 64, 824, 1662])
    rig.add('eye.' + side, 'skull', [s * 81, 938, 1611])
  }
  for (const [i, id] of feet.entries()) {
    const x = i % 2 === 0 ? -137 : 137,
      fore = i < 2
    rig.add(id + '.upper', 'spine', [x, fore ? 374 : -424, fore ? 1022 : 967])
    rig.add(id + '.lower', id + '.upper', [x, fore ? 174 : -223, fore ? 760 : 704])
    rig.add(id + '.cannon', id + '.lower', [x, fore ? 478 : -576, fore ? 375 : 357])
    rig.add(id + '.hoof', id + '.cannon', [x, fore ? 454 : -509, 87])
  }
  return rig
}
export function ravenRig() {
  const rig = new Rig()
  rig.add('breast', null, [0, 0, 223])
  rig.add('head', 'breast', [0, 98, 315])
  rig.add('beak', 'head', [0, 171, 326])
  rig.add('fan', 'breast', [0, -119, 191])
  for (const side of [-1, 1]) {
    const s = side < 0 ? 'left' : 'right'
    rig.add('wing.' + s, 'breast', [side * 68, 35, 262])
    rig.add('wrist.' + s, 'wing.' + s, [side * 334, 69, 279])
    rig.add('foot.' + s, 'breast', [side * 39, 0, 142])
  }
  return rig
}

export class Coat extends Surface {
  constructor(
    readonly rig: Rig,
    readonly detail: number,
  ) {
    super()
  }
  // Loft a series of elliptical cross-sections defined in the bind pose.
  form(
    bone: string,
    shade: T.Color,
    rows: [number, number, number, number, number?, Weight?][],
    sides: number,
    dye?: (ring: number, index: number, p: T.Vector3, c: T.Color) => void,
    axis = vec(1),
  ) {
    const path: Ring[] = rows.map(([x, y, z, r, aspect = 1, w]) => ({
      p: vec(x, y, z),
      radius: r,
      aspect,
      tint: shade,
      weight: w ?? this.rig.weight(bone),
    }))
    this.sweep(path, sides, dye, axis)
  }
  oval(bone: string, c: T.Color, center: V3, dimensions: V3, detail = 7) {
    const [x, y, z] = center,
      [dx, dy, dz] = dimensions
    this.form(
      bone,
      c,
      [
        [x, y, z - dz, 0],
        [x, y, z - dz * 0.64, dx * 0.76, dy / dx],
        [x, y, z, dx, dy / dx],
        [x, y, z + dz * 0.64, dx * 0.76, dy / dx],
        [x, y, z + dz, 0],
      ],
      detail,
    )
  }
}
export type Skin = { frame: T.Group; body: T.SkinnedMesh; bone: (id: string) => T.Bone; rig: Rig }
export function bind(
  rig: Rig,
  geometry: T.BufferGeometry,
  material: T.Material,
  id: string,
  bird: boolean,
): Skin {
  const frame = new T.Group()
  frame.name = id
  frame.userData.wildlifeId = id
  const body = new T.SkinnedMesh(geometry, material)
  body.name = id + ' • skin'
  body.castShadow = body.receiveShadow = true
  // In actor-local space these spheres cover outstretched primaries, limbs,
  // antlers and the full grazing bow. Translation stays on the actor frame.
  const extent = bird ? new T.Sphere(vec(0, 0, 260), 1030) : new T.Sphere(vec(0, 240, 1000), 1920)
  body.boundingSphere = extent
  body.boundingBox = extent.getBoundingBox(new T.Box3())
  frame.add(body)
  const bones = rig.joints.map(({ name }) => {
    const b = new T.Bone()
    b.name = id + '_' + name.replaceAll('.', '_')
    b.userData.joint = name
    return b
  })
  for (const [i, j] of rig.joints.entries()) {
    const b = bones[i]
    b.position.copy(j.p)
    if (j.parent < 0) frame.add(b)
    else {
      b.position.sub(rig.joints[j.parent].p)
      bones[j.parent].add(b)
    }
  }
  // Bind in actor rest space. The exporter can detach the leaf skin and
  // retain its moving armature below the same semantic occurrence.
  frame.updateMatrixWorld(true)
  body.bind(new T.Skeleton(bones))
  return { frame, body, bone: (name: string) => bones[rig.index(name)], rig }
}
