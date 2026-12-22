import * as T from 'three'
import { attachLivingWind } from './livingWind'
import type { Timing } from './format'
import type { Rig } from './kinetic'

type Socket = { id: string; joint: string; node: T.Object3D }
type Machine = { id: string; kind: 'valve' | 'hoist'; nodes: Map<string, T.Object3D> }
const rad = Math.PI / 180
const clamp = T.MathUtils.clamp
function torch() {
  const root = new T.Group()
  const pieces: T.Mesh<T.CylinderGeometry, T.MeshStandardMaterial>[] = []
  for (const [r, len, y, color, light] of [
    [15, 116, 0, 0x243442, 0],
    [22, 40, 78, 0xfab843, 0],
    [20, 5, 100, 0xfffaeb, 0xffce61],
    [17, 11, -52, 0xc18932, 0],
    [16, 8, 43, 0xf9bd50, 0],
  ]) {
    const part = new T.Mesh(
      new T.CylinderGeometry(r, r, len, 16),
      new T.MeshStandardMaterial({ color, emissive: light, roughness: 0.45, metalness: 0.2 }),
    )
    part.position.y = y
    root.add(part)
    pieces.push(part)
  }
  root.rotation.x = Math.PI * 0.5
  return {
    root,
    dispose() {
      root.removeFromParent()
      for (const m of pieces) {
        m.geometry.dispose()
        m.material.dispose()
      }
    },
  }
}

/** An independent game loop. The timeline belongs to a Player. Overrides last
 * only until the next sample. Restore first, then sample, then apply input. */
export class ActorControls {
  readonly hands: Socket[] = []
  readonly actors: string[] = []
  readonly drives: Machine[] = []
  readonly wind: ReturnType<typeof attachLivingWind>
  private torch?: ReturnType<typeof torch>
  private original = new Map<T.Object3D, [T.Vector3, T.Quaternion, T.Vector3]>()
  constructor(readonly rig: Rig) {
    const root = rig.asset.scene
    this.wind = attachLivingWind(root)
    root.traverse((o) => {
      const owned = o.userData.living
      if (!owned || typeof owned.id !== 'string' || !rig.parts.has(owned.id)) return
      if (['person', 'animal', 'herd', 'model'].includes(owned.kind)) this.actors.push(owned.id)
      const model = o.userData.driveModel
      const nodes = new Map<string, T.Object3D>()
      o.traverse((child) => {
        const socket = child.userData.socket
        if (typeof socket === 'string' && /(Left|Right)Grip$/.test(socket))
          this.hands.push({ id: owned.id, joint: socket, node: child })
        if (typeof child.userData.drive === 'string') nodes.set(child.userData.drive, child)
      })
      if (owned.kind === 'mechanism' && nodes.size && (model?.kind === 'valve' || model?.kind === 'hoist'))
        this.drives.push({ id: owned.id, kind: model.kind, nodes })
    })
  }
  private remember(o: T.Object3D) {
    if (!this.original.has(o))
      this.original.set(o, [o.position.clone(), o.quaternion.clone(), o.scale.clone()])
    return o
  }
  restore() {
    for (const [o, [p, q, s]] of this.original) {
      o.position.copy(p)
      o.quaternion.copy(q)
      o.scale.copy(s)
    }
    this.original.clear()
  }
  equip(index: number) {
    this.torch?.root.removeFromParent()
    const hand = this.hands[index]
    if (!hand) return
    this.torch ??= torch()
    hand.node.add(this.torch.root)
    this.torch.root.userData.owner = hand.id
  }
  move(id: string, mm: number) {
    const anchor = this.rig.anchors.get(id)
    if (anchor && this.actors.includes(id) && Number.isFinite(mm))
      this.remember(anchor).position.x += clamp(mm, -20000, 20000)
  }
  /** Control a wheel and downstream stem/needle, or move a captured pump
   * on its pin. The latter is kinematic with clearance enforced at the dock.
   * Neither operation writes a key or moves the animation playhead. */
  drive(index: number, effort: number, travel: number) {
    const device = this.drives[index]
    if (!device || !Number.isFinite(effort) || !Number.isFinite(travel)) return ''
    const item = (role: string) => this.remember(device.nodes.get(role)!)
    const u = clamp(effort, 0, 1)
    if (device.kind === 'valve') {
      if (!['wheel', 'needle', 'stem'].every((k) => device.nodes.has(k))) return 'Valve drive tags missing'
      item('wheel').rotation.y = (-25 + 85 * u) * rad
      item('stem').position.z = 1954 + 105 * u
      item('needle').rotation.y = (-92 + 192 * u) * rad
      return 'Stem ' + (105 * u).toFixed(1) + ' mm · Gauge ' + Math.round(100 * u) + '%'
    }
    if (!['car', 'cable', 'hub', 'command', 'load', 'hook', 'pin'].every((k) => device.nodes.has(k)))
      return 'Hoist drive tags missing'
    const y = -1050 * clamp(travel, 0, 1)
    const z = Math.max(y > -1025 ? 1060 : 820, 820 + 440 * u)
    const pin = z + 212
    const length = 2490 - pin
    item('load').position.set(0, y, z)
    item('hook').position.set(0, y, pin)
    item('pin').position.set(0, y, pin - 19)
    item('car').position.set(0, y, 2524)
    const cable = item('cable')
    cable.position.set(0, y, 2490)
    cable.scale.z = length
    const drum = item('hub')
    drum.position.set(94, y, 2490)
    drum.rotation.y = (length - 478) / 94
    item('command').rotation.x = (0.5 - u) * 44 * rad
    return (
      'Cable ' +
      Math.round(length) +
      ' mm · Drum ' +
      Math.round(drum.rotation.y / rad) +
      '°' +
      (z > 820 + 440 * u ? ' · Travel stop' : '')
    )
  }
  update(time: number, timing?: Timing, wind?: number) {
    this.wind.seek(time + (timing?.sourceStart ?? 0), wind)
    if (this.torch) {
      const owner = this.torch.root.userData.owner
      this.torch.root.visible = this.rig.surfaces.some(
        (s) => s.mesh.visible && s.ranges.some((row) => row[0] === owner),
      )
    }
    if (this.original.size) this.rig.asset.scene.updateMatrixWorld(true)
  }
  dispose() {
    this.restore()
    this.torch?.dispose()
    this.wind.dispose()
  }
}
