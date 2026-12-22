import * as T from 'three'

// Compact, view-dependent ambient occlusion for contacts occluded from the key.
// Centres follow the evaluated joints, including swing, carrier and local scale.
// No decals, world-floor assumption or baked darkness on the actual material.
export const maxContacts = 16
export class Footprints {
  readonly sites = Array.from({ length: maxContacts }, () => new T.Vector4())
  readonly vertical = new T.Vector3()
  private entries: { v: T.Vector4; rating: number }[] = []
  private size = 0
  private view = new T.Matrix4()
  private projection = new T.Matrix4()
  private pitch = 1
  private perspective = true
  private point = new T.Vector3()
  private center = new T.Vector3()
  begin(camera: T.Camera, height: number) {
    this.size = 0
    this.view.copy(camera.matrixWorldInverse)
    this.projection.copy(camera.projectionMatrix)
    this.vertical.set(0, 0, 1).transformDirection(this.view)
    this.pitch = Math.abs(2 / camera.projectionMatrix.elements[5]) / Math.max(1, height)
    this.perspective = camera instanceof T.PerspectiveCamera
  }
  private add(bone: T.Bone, y: number, z: number, radius: number) {
    const scale = bone.matrixWorld.getMaxScaleOnAxis()
    const p = this.point.set(0, y, z).applyMatrix4(bone.matrixWorld).applyMatrix4(this.view)
    const r = radius * scale
    if (p.z >= r || !Number.isFinite(r) || r <= 0) return
    const pixels = r / (this.pitch * (this.perspective ? Math.max(-p.z, r) : 1))
    if (pixels < 1.6) return
    const ndc = this.center.copy(p).applyMatrix4(this.projection)
    const outside = Math.max(0, Math.abs(ndc.x) - 1, Math.abs(ndc.y) - 1)
    const rating = Math.min(1, Math.max(0, (pixels - 1.6) / 4.5)) * pixels * Math.max(0, 1 - outside * 3)
    if (rating <= 0) return
    if (!this.entries[this.size]) this.entries.push({ v: new T.Vector4(), rating: 0 })
    const row = this.entries[this.size++]
    row.v.set(p.x, p.y, p.z, r)
    row.rating = rating
  }
  collect(o: T.Object3D) {
    if (!(o instanceof T.Bone)) return
    if (typeof o.userData.joint === 'string' && o.userData.joint.endsWith('.hoof')) this.add(o, 37, -87, 71)
    else if (typeof o.userData.socket === 'string' && o.userData.socket.endsWith('Sole')) {
      this.add(o, -14, 0, 117)
      this.add(o, 114, 0, 112)
    }
  }
  finish() {
    if (!this.size) return 0
    const candidates = this.entries.slice(0, this.size).sort((a, b) => b.rating - a.rating)
    const n = Math.min(this.size, maxContacts),
      cutoff = candidates[n]?.rating ?? 0
    for (let i = 0; i < n; i++) {
      const { v, rating } = candidates[i]
      // Fade out near the cap and while contacts leave the screen to keep
      // distant groups from flashing as the relative sort order changes.
      this.sites[i].copy(v).w *= Math.max(
        0.001,
        Math.min(1, rating / 5, (rating - cutoff) / Math.max(2, rating * 0.3)),
      )
    }
    return n
  }
}
