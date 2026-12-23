import * as T from 'three'
import { loadGameAsset, setVisible, subtree, type GameInstance, type Level } from '../../runtime/game'
import { Viewport } from '../../runtime/viewport'
import { evaluate } from '../core/motion'
import type { SceneDocument } from '../core/schema'
import type { Job } from '../production/jobs'
import type { LevelReport } from './run'
import { ownerInfo, shapeRows, surfaceRows, units, requiredReasons } from './inspection'
import { digest } from '../production/transfer'

export type Style = 'materials' | 'batches' | 'instances' | 'overlay' | 'split'
export type Display = { id: string; level: Level; style: Style; isolate: boolean; wire: boolean }
export function deviations(instance: GameInstance, doc: SceneDocument, explode?: number) {
  const probes = []
  for (const layer of instance.actions.active) {
    const a = instance.actions.list.find((v) => v.id === layer.id)!
    const t = a.rangeSeconds[0] + layer.time
    const frame = evaluate(doc, t, explode)
    for (const b of a.bindings) {
      const x = frame.transforms.get(b.partId),
        node = instance.rig.anchors.get(b.partId)
      if (!x || !node || b.property === 'deformation') continue
      const value =
        b.property === 'position'
          ? node.position.distanceTo(new T.Vector3(...x.position).add(new T.Vector3(...x.pivot)))
          : b.property === 'quaternion'
            ? T.MathUtils.radToDeg(
                new T.Quaternion()
                  .copy(node.quaternion)
                  .normalize()
                  .angleTo(
                    new T.Quaternion().setFromEuler(
                      new T.Euler(...(x.rotation.map(T.MathUtils.degToRad) as [number, number, number])),
                    ),
                  ),
              )
            : node.scale.distanceTo(new T.Vector3(...x.scale))
      probes.push({
        id: b.partId,
        action: a.id,
        t,
        property: b.property,
        value,
        unit: b.property === 'position' ? 'mm' : b.property === 'quaternion' ? '°' : 'scale',
      })
    }
  }
  return probes
}
export async function reviewResult(job: Job, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const file = job.artifact!.blob
  const sha256 = await digest(file)
  signal.throwIfAborted()
  const source = await loadGameAsset(file, { signal })
  let instance: GameInstance
  try {
    instance = source.instantiate()
  } catch (e) {
    source.dispose()
    throw e
  }
  let state: Display = { level: instance.detail, id: '', style: 'materials', wire: false, isolate: false }
  let view: Viewport
  let raf = 0,
    disposed = false
  const materials = new Map<
    T.Mesh,
    { old: T.Material | T.Material[]; local: T.Material; colors?: T.InstancedBufferAttribute | null }
  >()
  const axes = new T.AxesHelper(1),
    bounds = new T.Box3Helper(new T.Box3(), 0xffb856)
  const point = new T.Mesh(
    new T.SphereGeometry(1, 12, 8),
    new T.MeshBasicMaterial({ color: 0x61ffd7, depthTest: false }),
  )
  point.renderOrder = 10
  const manual = new T.Group()
  const available =
    !instance.levels.includes('collision') &&
    [...instance.parts.values()].some((p) => p.semantic?.collision === 'manual')
  let shapeOwner = ''
  function clearShapes() {
    for (const mesh of manual.children)
      if (mesh instanceof T.Mesh) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    manual.clear()
  }
  function manualOverlay() {
    const id = state.style === 'overlay' && available ? state.id : ''
    const probes = id ? instance.colliders(id) : []
    if (shapeOwner !== id) {
      clearShapes()
      shapeOwner = id
      for (const { shape, dimensions: d, radius, straightLength } of probes) {
        const geo =
          shape.kind === 'box'
            ? new T.BoxGeometry(d!.x, d!.y, d!.z)
            : shape.kind === 'capsule'
              ? new T.CapsuleGeometry(radius, straightLength)
              : shape.kind === 'cylinder'
                ? new T.CylinderGeometry(radius, radius, straightLength)
                : new T.SphereGeometry(radius, 16, 12)
        const mesh = new T.Mesh(
          geo,
          new T.MeshBasicMaterial({
            color: shape.moving ? 0x65ddea : 0xfda542,
            opacity: 0.27,
            transparent: true,
            depthTest: false,
            depthWrite: false,
          }),
        )
        mesh.matrixAutoUpdate = false
        mesh.renderOrder = 5
        manual.add(mesh)
      }
    }
    probes.forEach((c, i) => {
      manual.children[i].matrix.copy(c.matrix)
      manual.children[i].matrixWorldNeedsUpdate = true
    })
  }
  function clear() {
    for (const [mesh, m] of materials) {
      mesh.material = m.old
      m.local.dispose()
      if (mesh instanceof T.InstancedMesh) mesh.instanceColor = m.colors ?? null
    }
    materials.clear()
  }
  function draw() {
    if (disposed || !view) return
    const rig = instance.rig
    if (state.id) {
      const info = ownerInfo(rig, state.id)
      bounds.box.copy(instance.bounds(state.id))
      const length = Math.max(0.004, bounds.box.getSize(new T.Vector3()).length() * 0.16)
      axes.position.fromArray(info.origin)
      axes.quaternion.setFromRotationMatrix(new T.Matrix4().extractRotation(instance.matrix(state.id)))
      axes.scale.setScalar(length)
      point.position.fromArray(info.point)
      point.scale.setScalar(length * 0.11)
    }
    point.visible = axes.visible = !!state.id
    bounds.visible = !!state.id && !bounds.box.isEmpty()
    manualOverlay()
    const split = state.style === 'split' && state.level !== 'full' && instance.levels.includes('full')
    const overlay =
      state.style === 'overlay' && state.level !== 'collision' && instance.levels.includes('collision')
    view.draw(
      split ? instance.at('full') : rig,
      split ? rig : undefined,
      0.5,
      view.camera,
      undefined,
      overlay ? instance.at('collision') : undefined,
    )
  }
  function invalidate() {
    if (!raf && !disposed)
      raf = requestAnimationFrame(() => {
        raf = 0
        draw()
      })
  }
  function dispose() {
    if (disposed) return
    disposed = true
    signal.removeEventListener('abort', dispose)
    cancelAnimationFrame(raf)
    clear()
    clearShapes()
    axes.dispose()
    bounds.dispose()
    point.geometry.dispose()
    point.material.dispose()
    view?.dispose()
    instance.dispose()
    source.dispose()
  }
  try {
    signal.throwIfAborted()
    view = new Viewport(canvas, invalidate)
    view.scene.add(axes, bounds, point, manual)
    view.quality(Math.min(1.5, devicePixelRatio))
    view.frame(instance.bounds())
  } catch (e) {
    dispose()
    throw e
  }
  signal.addEventListener('abort', dispose, { once: true })
  const all = instance.levels
  function apply(next: Display) {
    const restyle =
      state.wire !== next.wire ||
      state.style !== next.style ||
      state.level !== next.level ||
      state.isolate !== next.isolate ||
      ((next.isolate || next.style === 'instances') && state.id !== next.id)
    const filter = state.isolate !== next.isolate || (next.isolate && state.id !== next.id)
    state = next
    instance.setDetail(next.level)
    if (filter) {
      const ids = next.isolate && next.id ? subtree(instance.rig, [next.id]) : undefined
      for (const level of all) setVisible(instance.at(level), (id) => !ids || ids.has(id))
    }
    if (restyle) {
      clear()
      for (const level of all) {
        for (const [i, s] of instance.at(level).surfaces.entries()) {
          const { mesh } = s
          const overlay = next.style === 'overlay' && level === 'collision' && next.level !== 'collision'
          const colors = next.style === 'batches' || next.style === 'instances'
          if (!next.wire && !colors && !overlay) continue
          const material = new T.MeshStandardMaterial({
            roughness: 0.65,
            metalness: 0.06,
            transparent: overlay,
            opacity: overlay ? 0.24 : 1,
            depthWrite: !overlay,
            depthTest: !overlay,
            wireframe: next.wire,
            color: overlay ? 0xfda542 : colors ? new T.Color().setHSL((i * 0.618) % 1, 0.64, 0.56) : 0x67e3c9,
            side: T.DoubleSide,
          })
          materials.set(mesh, {
            old: mesh.material,
            local: material,
            colors: mesh instanceof T.InstancedMesh ? mesh.instanceColor : undefined,
          })
          mesh.material = material
          if (next.style === 'instances' && mesh instanceof T.InstancedMesh && s.instances) {
            mesh.instanceColor = null
            material.color.set(0xffffff)
            for (let j = 0; j < mesh.count; j++)
              mesh.setColorAt(j, new T.Color().setHSL((j * 0.618) % 1, 0.75, 0.56))
          }
        }
      }
    }
    invalidate()
  }
  function pick(x: number, y: number) {
    const r = canvas.getBoundingClientRect()
    const left = state.style === 'split' && all.includes('full') && x < r.left + r.width / 2
    return view.pick(left ? instance.at('full') : instance.rig, x, y)?.part.id
  }
  function details(id: string) {
    const rig = instance.rig
    const collision = all.includes('collision') ? instance.at('collision') : rig
    const owner = id ? ownerInfo(rig, id) : undefined
    return {
      jobId: job.id,
      sha256,
      units,
      profile: job.options.profile,
      source: source.report.source,
      fingerprint: source.report.fingerprint,
      levels: source.report.levels,
      decisions: (job.summary?.levels as LevelReport[] | undefined)?.find((l) => l.level === instance.detail)
        ?.choices,
      active: instance.detail,
      owner,
      protection: id ? requiredReasons(rig, id, job) : [],
      colliders: id ? shapeRows(collision, id) : [],
      surfaces: id ? surfaceRows(rig, id) : [],
      warnings: (job.summary?.warnings as string[]) ?? [],
      diagnostics: job.summary?.diagnostics ?? [],
      actions: instance.actions.list,
      pose: instance.actions.active,
    }
  }
  function frame(selected: boolean) {
    const box = instance.bounds(selected && state.id ? state.id : undefined)
    if (!box.isEmpty()) view.frame(box, !selected)
  }
  function capture() {
    draw()
    return canvas.toDataURL('image/png')
  }
  return {
    instance,
    all,
    manual: available,
    capture,
    apply,
    frame,
    pick,
    dispose,
    details,
    invalidate,
    sha256,
    report: source.report,
  }
}
export type Review = Awaited<ReturnType<typeof reviewResult>>
