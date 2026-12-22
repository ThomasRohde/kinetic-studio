import * as T from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { evaluate, type Transform, type Vec3, type SceneNode } from '../core'
import { dragPose } from '../core/author'
import { GroupTransform, roots, type PivotMode } from '../core/selection'
import { assignPose } from './assembly'
import { focusDepth } from './lens'
import { PreviewBatches } from './batches'
import type { Viewport } from './viewport'

export type Tool = 'select' | 'translate' | 'rotate' | 'scale' | 'marquee' | 'pin'
export type Shading = 'studio' | 'wireframe' | 'normals'

/** One silhouette mask for the whole selection. The coverage boundary stays
 * a constant number of screen pixels regardless of lens, mesh scale or normals. */
class Halo {
  private mask = new T.WebGLRenderTarget(1, 1, { depthBuffer: true, samples: 4 })
  private white = new T.MeshBasicMaterial({ side: T.DoubleSide })
  private secondary = new T.MeshBasicMaterial({ color: 0xff0000, side: T.DoubleSide })
  private occluder = new T.MeshBasicMaterial({ color: 0x000000, side: T.DoubleSide })
  private saved = new Map<T.Mesh, T.Material | T.Material[]>()
  private camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: { mask: { value: this.mask.texture }, stepSize: { value: new T.Vector2() } },
      vertexShader: 'varying vec2 coord; void main(){coord=uv; gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `varying vec2 coord;
    uniform sampler2D mask;uniform vec2 stepSize;
    void main(){
      vec2 lo=vec2(1.),hi=vec2(0.);
      for(int i=0;i<8;i++){
        float a=float(i)*.785398;
        vec2 v=texture2D(mask,coord+stepSize*vec2(cos(a),sin(a))).rg;
        lo=min(lo,v);hi=max(hi,v);
      }
      vec2 edges=hi-lo;
      gl_FragColor=vec4(mix(vec3(.4,.69,1.),vec3(.36,1.,.844),smoothstep(.0,.45,edges.g)),max(edges.r,edges.g)*.96);
    }`,
    }),
  )
  private layer = new T.Scene()
  constructor() {
    this.layer.add(this.quad)
  }
  render(view: Viewport, ids: string[], batches?: PreviewBatches) {
    if (!ids.length) return
    const {
      model,
      renderer: r,
      rig: { camera },
    } = view
    const items = model.objects(ids)
    if (!items.length) return
    const size = r.getDrawingBufferSize(new T.Vector2())
    this.mask.setSize(size.x, size.y)
    this.quad.material.uniforms.stepSize.value.set(
      (1.04 * r.getPixelRatio()) / size.x,
      (1.04 * r.getPixelRatio()) / size.y,
    )
    const previous = r.shadowMap.autoUpdate
    try {
      model.root.traverseVisible((o) => {
        if (o instanceof T.Mesh) {
          this.saved.set(o, o.material)
          o.material = this.occluder
        }
      })
      for (const id of ids) {
        const part = model.parts.get(id)
        const selected = id === ids.at(-1) ? this.white : this.secondary
        ;(part?.solid ?? part?.anchor)?.traverseVisible((o) => {
          if (o instanceof T.Mesh && this.saved.has(o)) o.material = selected
        })
      }
      r.shadowMap.autoUpdate = false
      r.setRenderTarget(this.mask)
      if (batches)
        batches.mask(model.root, model.generation, this.occluder, (layer) => r.render(layer, camera))
      else r.render(model.root, camera)
    } finally {
      r.setRenderTarget(null)
      for (const [mesh, mat] of this.saved) mesh.material = mat
      this.saved.clear()
      r.shadowMap.autoUpdate = previous
    }
    r.autoClear = false
    r.render(this.layer, this.camera)
    r.autoClear = true
  }
  dispose() {
    this.mask.dispose()
    this.white.dispose()
    this.secondary.dispose()
    this.occluder.dispose()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
  }
}

interface Drag {
  time: number
  selectionRevision: number
  group?: GroupTransform
  node: SceneNode
  start: Transform
  revision: number
  projectId: string
}
export class Editing {
  pivot: PivotMode = 'center'
  readonly pinLabels = new Map<string, HTMLElement>()
  private groupHandle = new T.Group()
  private marquee?: HTMLDivElement
  private gizmo: TransformControls
  private halo = new Halo()
  private batches = new PreviewBatches()
  private ray = new T.Raycaster()
  private down?: [number, number]
  private drag?: Drag
  private wire = new T.MeshBasicMaterial({ color: '#beece5', wireframe: true })
  private normals = new T.MeshNormalMaterial()
  private saved = new WeakMap<T.Mesh, T.Material | T.Material[]>()
  private grid = new T.GridHelper(400, 40, 0x8097aa, 0x64768b)
  tool: Tool = 'select'
  gridVisible = false
  axes = true
  shading: Shading = 'studio'
  clean = false
  constructor(private view: Viewport) {
    const { canvas, scene, rig } = view
    this.gizmo = new TransformControls(rig.camera, canvas)
    this.gizmo.setSize(0.75)
    this.gizmo.addEventListener('change', view.invalidate)
    this.gizmo.addEventListener('mouseDown', this.begin)
    this.gizmo.addEventListener('mouseUp', this.end)
    scene.add(this.gizmo.getHelper(), this.groupHandle)
    this.grid.rotation.x = Math.PI / 2
    this.grid.material.transparent = true
    this.grid.material.opacity = 0.24
    this.grid.material.depthWrite = false
    scene.add(this.grid)
    canvas.addEventListener('pointerdown', this.pointerDown, true)
    canvas.addEventListener('pointermove', this.pointerMove)
    canvas.addEventListener('pointerup', this.pointerUp)
    canvas.addEventListener('pointercancel', this.cancel)
  }
  get manipulating() {
    return !!this.drag
  }
  get dragging() {
    return this.drag?.group ? undefined : this.drag?.node.id
  }
  private begin = () => {
    this.down = undefined
    const { rig, store } = this.view
    const doc = this.view.sample(),
      node = doc.nodes.find((n) => n.id === doc.selection.at(-1))
    if (!node) return
    this.view.control({ playing: false })
    rig.controls.enabled = false
    this.drag = {
      time: this.view.timeline().time,
      selectionRevision: store.selectionRevision,
      group:
        doc.selection.length > 1
          ? new GroupTransform(doc, this.view.timeline().time, this.view.timeline().explode, this.pivot)
          : undefined,
      node,
      projectId: doc.id,
      revision: doc.revision,
      start: evaluate(doc, this.view.timeline().time, this.view.timeline().explode).transforms.get(node.id)!,
    }
  }
  private end = () => {
    const drag = this.drag,
      object = this.gizmo.object
    this.view.rig.controls.enabled = true
    this.drag = undefined
    if (!drag || !object) return
    const { node, start, revision, projectId } = drag
    if (drag.group) {
      try {
        const cmds = drag.group.commands(
          object.position.clone().sub(drag.group.center),
          object.quaternion,
          object.scale,
        )
        if (cmds.length)
          void this.view.store
            .apply(cmds, {
              expectedProjectId: projectId,
              expectedRevision: revision,
              expectedSelectionRevision: drag.selectionRevision,
              label: 'Transform selection',
            })
            .catch(this.view.onError)
      } catch (e) {
        this.view.onError(e)
      }
      this.view.invalidate()
      return
    }
    const prop = this.tool === 'translate' ? 'position' : this.tool === 'rotate' ? 'rotation' : 'scale'
    const values: Vec3 =
      prop === 'position'
        ? object.position
            .clone()
            .sub(new T.Vector3(...node.pivot))
            .toArray()
        : prop === 'scale'
          ? object.scale.toArray()
          : ([object.rotation.x, object.rotation.y, object.rotation.z].map(T.MathUtils.radToDeg) as Vec3)
    const doc = this.view.store.getSnapshot()
    const commands = dragPose(doc, node, prop, drag.time, start[prop], values)
    if (commands.length)
      void this.view.store
        .apply(commands, {
          expectedProjectId: projectId,
          expectedRevision: revision,
          expectedSelectionRevision: drag.selectionRevision,
          label: 'Transform ' + node.name,
        })
        .catch((e) => this.view.onError(e))
    this.view.invalidate()
  }
  cancel = () => {
    this.down = undefined
    this.marquee?.remove()
    this.marquee = undefined
    if (this.drag) {
      this.drag = undefined
      this.gizmo.reset()
      this.view.rig.controls.enabled = true
      this.view.invalidate()
    }
  }
  private pointerDown = (e: PointerEvent) => {
    this.down = e.button === 0 && !this.drag ? [e.clientX, e.clientY] : undefined
    if (this.down && !this.clean && this.tool === 'marquee') {
      e.stopImmediatePropagation()
      this.view.canvas.setPointerCapture(e.pointerId)
      this.marquee = document.createElement('div')
      this.marquee.className = 'marqueeArea'
      document.body.append(this.marquee)
      this.pointerMove(e)
    }
  }
  private pointerMove = (e: PointerEvent) => {
    if (!this.down || !this.marquee) return
    const [x, y] = this.down
    Object.assign(this.marquee.style, {
      left: Math.min(x, e.clientX) + 'px',
      top: Math.min(y, e.clientY) + 'px',
      width: Math.abs(e.clientX - x) + 'px',
      height: Math.abs(e.clientY - y) + 'px',
    })
  }
  private selectBox(start: [number, number], e: PointerEvent) {
    const { rig, model, store, canvas } = this.view
    const rect = canvas.getBoundingClientRect()
    const selected = new Set(e.shiftKey || e.ctrlKey || e.metaKey ? store.getSnapshot().selection : [])
    const x0 = Math.min(start[0], e.clientX),
      x1 = Math.max(start[0], e.clientX),
      y0 = Math.min(start[1], e.clientY),
      y1 = Math.max(start[1], e.clientY)
    const p = new T.Vector3(),
      box = new T.Box3()
    for (const [id, part] of model.parts) {
      if (!part.solid) continue
      let a: T.Object3D | null = part.anchor
      while (a?.visible) a = a.parent
      if (a) continue
      box.setFromObject(part.solid).getCenter(p).project(rig.camera)
      const x = rect.x + ((p.x + 1) * rect.width) / 2,
        y = rect.y + ((1 - p.y) * rect.height) / 2
      if (Math.abs(p.z) <= 1 && x >= x0 && x <= x1 && y >= y0 && y <= y1) selected.add(id)
    }
    store.select([...selected])
  }
  private pointerUp = (e: PointerEvent) => {
    const down = this.down
    this.down = undefined
    this.marquee?.remove()
    this.marquee = undefined
    if (!down || this.clean) return
    if (Math.hypot(down[0] - e.clientX, down[1] - e.clientY) > 4) {
      if (this.tool === 'marquee') this.selectBox(down, e)
      return
    }
    const { canvas, rig, model, store } = this.view
    const rect = canvas.getBoundingClientRect()
    this.ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) * 2) / rect.width - 1,
        1 - ((e.clientY - rect.top) * 2) / rect.height,
      ),
      rig.camera,
    )
    const meshes: T.Mesh[] = []
    model.root.traverseVisible((o) => {
      if (o instanceof T.Mesh) meshes.push(o)
    })
    const hits = this.ray.intersectObjects(meshes, false)
    const marker =
      this.tool !== 'pin' ? hits.find((h) => typeof h.object.userData.bone === 'string') : undefined
    const hit = marker ?? hits[0]
    let o: T.Object3D | null = hit?.object ?? null
    while (o && !o.userData.kineticId) o = o.parent
    const id = o?.userData.kineticId as string | undefined
    if (id && marker && model.cast.has(id)) {
      store.select([id])
      this.view.onJoint?.(id, marker.object.userData.bone)
      return
    }
    if (this.tool === 'pin') {
      const origin = id && model.parts.get(id)?.origin
      if (!id || !origin || !hit?.face) {
        this.view.onError(Error('Choose a visible surface to place a pin.'))
        return
      }
      const doc = store.getSnapshot()
      const inverse = origin.matrixWorld.clone().invert()
      const normal = hit.face.normal
        .clone()
        .applyNormalMatrix(new T.Matrix3().getNormalMatrix(inverse.clone().multiply(hit.object.matrixWorld)))
      const pin = {
        id: 'pin-' + crypto.randomUUID().slice(0, 8),
        name: 'Pin ' + ((doc.pins?.length ?? 0) + 1),
        targetId: id,
        point: hit.point.clone().applyMatrix4(inverse).toArray(),
        normal: normal.toArray(),
        camera: rig.read(),
      }
      this.setTool('select')
      void store.apply([{ op: 'pin', pin }], { label: 'Place surface pin' }).catch(this.view.onError)
      return
    }
    const ids = new Set(e.shiftKey || e.ctrlKey || e.metaKey ? store.getSnapshot().selection : [])
    if (id) {
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
    }
    store.select([...ids])
  }
  setTool(tool: Tool) {
    this.cancel()
    this.tool = tool
    this.view.canvas.style.cursor = tool === 'marquee' || tool === 'pin' ? 'crosshair' : ''
    this.view.invalidate()
  }
  sync() {
    const { rig, store, model } = this.view,
      doc = store.getSnapshot()
    const active = doc.selection.at(-1),
      anchor = active ? model.parts.get(active)?.anchor : null
    if (
      this.drag &&
      (this.drag.revision !== doc.revision ||
        this.drag.node.id !== active ||
        this.drag.selectionRevision !== store.selectionRevision)
    )
      this.cancel()
    this.gizmo.camera = rig.camera
    if (!this.clean && anchor && this.tool !== 'select' && this.tool !== 'marquee' && this.tool !== 'pin') {
      if (this.gizmo.getMode() !== this.tool) this.gizmo.setMode(this.tool)
      const multiple = doc.selection.length > 1
      if (multiple && !this.drag) {
        const items = this.pivot === 'active' ? [anchor] : model.objects(roots(doc).map((n) => n.id))
        const v = new T.Vector3()
        this.groupHandle.position.set(0, 0, 0)
        for (const a of items) this.groupHandle.position.add(v.setFromMatrixPosition(a.matrixWorld))
        this.groupHandle.position.divideScalar(items.length || 1)
        this.groupHandle.scale.set(1, 1, 1)
        this.groupHandle.quaternion.identity()
      }
      if (this.drag?.group) {
        const t = this.drag.group,
          handle = this.groupHandle
        try {
          for (const { node, to } of t.apply(
            handle.position.clone().sub(t.center),
            handle.quaternion,
            handle.scale,
          )) {
            const p = model.parts.get(node.id)
            if (p) assignPose(p.anchor, p.origin, to)
          }
          model.root.updateMatrixWorld(true)
        } catch {
          /* An invalid gesture is rejected with a message on release. */
        }
      }
      const target = multiple ? this.groupHandle : anchor
      if (this.gizmo.object !== target) this.gizmo.attach(target)
    } else if (this.gizmo.object) this.gizmo.detach()
    for (const pin of doc.pins ?? []) {
      const label = this.pinLabels.get(pin.id),
        p = model.parts.get(pin.targetId)
      if (!label || !p) continue
      const pos = new T.Vector3(...pin.point).applyMatrix4(p.origin.matrixWorld).project(rig.camera)
      let a: T.Object3D | null = p.anchor
      while (a?.visible) a = a.parent
      label.hidden = this.clean || !!pin.invalidated || !!a || Math.abs(pos.z) > 1
      label.style.transform =
        'translate(' +
        ((1 + pos.x) * this.view.canvas.clientWidth) / 2 +
        'px,' +
        (((1 - pos.y) * this.view.canvas.clientHeight) / 2 - 22) +
        'px)'
    }
    this.grid.visible = !this.clean && this.gridVisible
    this.grid.scale.setScalar(
      Math.max(
        0.01,
        Math.pow(10, Math.round(Math.log10(rig.camera.position.distanceTo(rig.controls.target) / 180))),
      ),
    )
  }
  render() {
    this.sync()
    const { scene, renderer, model, rig } = this.view
    focusDepth(rig.camera, model.visibleMeshes, rig.camera.position.distanceTo(rig.controls.target))
    if (this.shading !== 'studio') {
      model.root.traverseVisible((o) => {
        if (o instanceof T.Mesh) {
          this.saved.set(o, o.material)
          o.material = this.shading === 'wireframe' ? this.wire : this.normals
        }
      })
    }
    if (this.shading === 'studio')
      this.batches.paint(
        scene,
        model.root,
        model.generation,
        () => this.view.lights.render(rig.camera),
        model.cast.values(),
      )
    else renderer.render(scene, rig.camera)
    if (this.shading !== 'studio')
      model.root.traverseVisible((o) => {
        if (o instanceof T.Mesh) o.material = this.saved.get(o)!
      })
    if (!this.clean)
      this.halo.render(
        this.view,
        this.view.store.getSnapshot().selection,
        this.shading === 'studio' ? this.batches : undefined,
      )
  }
  dispose() {
    const { canvas } = this.view
    this.marquee?.remove()
    canvas.removeEventListener('pointerdown', this.pointerDown, true)
    canvas.removeEventListener('pointermove', this.pointerMove)
    canvas.removeEventListener('pointerup', this.pointerUp)
    canvas.removeEventListener('pointercancel', this.cancel)
    this.gizmo.dispose()
    this.grid.geometry.dispose()
    this.grid.material.dispose()
    this.halo.dispose()
    this.batches.dispose()
    this.wire.dispose()
    this.normals.dispose()
  }
}
