import * as T from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { evaluate, type Transform, type Vec3, type SceneNode } from '../core'
import { dragPose } from '../core/author'
import type { Viewport } from './viewport'

export type Tool = 'select' | 'translate' | 'rotate' | 'scale'
export type Shading = 'studio' | 'wireframe' | 'normals'

/** One silhouette mask for the whole selection. The coverage boundary stays
 * a constant number of screen pixels regardless of lens, mesh scale or normals. */
class Halo {
  private mask = new T.WebGLRenderTarget(1, 1, { depthBuffer: true, samples: 4 })
  private white = new T.MeshBasicMaterial({ side: T.DoubleSide })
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
      float lo=1.,hi=0.;
      for(int i=0;i<8;i++){
        float a=float(i)*.785398;
        float v=texture2D(mask,coord+stepSize*vec2(cos(a),sin(a))).r;
        lo=min(lo,v);hi=max(hi,v);
      }
      gl_FragColor=vec4(.36,1.,.844,(hi-lo)*.96);
    }`,
    }),
  )
  private layer = new T.Scene()
  constructor() {
    this.layer.add(this.quad)
  }
  render(view: Viewport, ids: string[]) {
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
      for (const obj of items)
        obj.traverseVisible((o) => {
          if (o instanceof T.Mesh && this.saved.has(o)) o.material = this.white
        })
      r.shadowMap.autoUpdate = false
      r.setRenderTarget(this.mask)
      r.render(model.root, camera)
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
    this.occluder.dispose()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
  }
}

interface Drag {
  node: SceneNode
  start: Transform
  revision: number
  projectId: string
}
export class Editing {
  private gizmo: TransformControls
  private halo = new Halo()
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
    scene.add(this.gizmo.getHelper())
    this.grid.rotation.x = Math.PI / 2
    this.grid.material.transparent = true
    this.grid.material.opacity = 0.24
    this.grid.material.depthWrite = false
    scene.add(this.grid)
    canvas.addEventListener('pointerdown', this.pointerDown)
    canvas.addEventListener('pointerup', this.pointerUp)
    canvas.addEventListener('pointercancel', this.cancel)
  }
  get dragging() {
    return this.drag?.node.id
  }
  private begin = () => {
    this.down = undefined
    const { rig, store } = this.view
    const doc = store.getSnapshot(),
      node = doc.nodes.find((n) => n.id === doc.selection.at(-1))
    if (!node) return
    this.view.control({ playing: false })
    rig.controls.enabled = false
    this.drag = {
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
    const commands = dragPose(doc, node, prop, this.view.timeline().time, start[prop], values)
    if (commands.length)
      void this.view.store
        .apply(commands, {
          expectedProjectId: projectId,
          expectedRevision: revision,
          label: 'Transform ' + node.name,
        })
        .catch((e) => this.view.onError(e))
    this.view.invalidate()
  }
  cancel = () => {
    this.down = undefined
    if (this.drag) {
      this.drag = undefined
      this.gizmo.reset()
      this.view.rig.controls.enabled = true
      this.view.invalidate()
    }
  }
  private pointerDown = (e: PointerEvent) => {
    this.down = e.button === 0 && !this.drag ? [e.clientX, e.clientY] : undefined
  }
  private pointerUp = (e: PointerEvent) => {
    const down = this.down
    this.down = undefined
    if (!down || this.clean || Math.hypot(down[0] - e.clientX, down[1] - e.clientY) > 4) return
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
    let o: T.Object3D | null = this.ray.intersectObjects(meshes, false)[0]?.object ?? null
    while (o && !o.userData.kineticId) o = o.parent
    const id = o?.userData.kineticId as string | undefined
    const ids = new Set(e.shiftKey ? store.getSnapshot().selection : [])
    if (id) {
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
    }
    store.select([...ids])
  }
  setTool(tool: Tool) {
    this.cancel()
    this.tool = tool
    this.view.invalidate()
  }
  sync() {
    const { rig, store, model } = this.view,
      doc = store.getSnapshot()
    const active = doc.selection.at(-1),
      anchor = active ? model.parts.get(active)?.anchor : null
    if (this.drag && (this.drag.revision !== doc.revision || this.drag.node.id !== active)) this.cancel()
    this.gizmo.camera = rig.camera
    if (!this.clean && anchor && this.tool !== 'select') {
      if (this.gizmo.getMode() !== this.tool) this.gizmo.setMode(this.tool)
      if (this.gizmo.object !== anchor) this.gizmo.attach(anchor)
    } else if (this.gizmo.object) this.gizmo.detach()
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
    if (this.shading !== 'studio') {
      model.root.traverseVisible((o) => {
        if (o instanceof T.Mesh) {
          this.saved.set(o, o.material)
          o.material = this.shading === 'wireframe' ? this.wire : this.normals
        }
      })
    }
    renderer.render(scene, rig.camera)
    if (this.shading !== 'studio')
      model.root.traverseVisible((o) => {
        if (o instanceof T.Mesh) o.material = this.saved.get(o)!
      })
    if (!this.clean) this.halo.render(this.view, this.view.store.getSnapshot().selection)
  }
  dispose() {
    const { canvas } = this.view
    canvas.removeEventListener('pointerdown', this.pointerDown)
    canvas.removeEventListener('pointerup', this.pointerUp)
    canvas.removeEventListener('pointercancel', this.cancel)
    this.gizmo.dispose()
    this.grid.geometry.dispose()
    this.grid.material.dispose()
    this.halo.dispose()
    this.wire.dispose()
    this.normals.dispose()
  }
}
