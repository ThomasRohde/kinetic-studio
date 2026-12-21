import * as T from 'three'
import {
  applyCommands,
  createDocument,
  evaluate,
  parseDocument,
  type Command,
  type Lighting,
  type Material,
  type NodeInput,
  type SceneDocument,
  type Vec3,
} from '../src/core'
import { dimensions } from '../src/core/bounds'
import { GeometryClient } from '../src/geometry'
import { Assembly } from '../src/render/assembly'
import { PreviewBatches } from '../src/render/batches'
import { focusDepth, writeLens } from '../src/render/lens'
import { LightStage } from '../src/render/lights'
import { Photographer } from '../src/render/capture'
import { snapshot } from '../src/render/snapshot'
import { planShots } from '../src/render/shots'
import { filmFrames } from '../src/cinema/frames'
import { benchPress } from './runtime-machine'

type Fixture = 'step' | 'small' | 'field'

function step() {
  const commands: Command[] = []
  function part(id: string, position: Vec3, geometry: NodeInput['geometry'], material?: Material) {
    commands.push({
      op: 'create',
      node: {
        id,
        name: id,
        position,
        geometry,
        material: material ?? {
          color: '#b3bdc2',
          roughness: 0.48,
          metalness: 0.35,
        },
      },
    })
  }
  const box = (width: number, depth: number, height: number) => ({
    kind: 'box' as const,
    width,
    depth,
    height,
  })
  part('platform', [0, 0, 6], box(232, 142, 12))
  part('step', [0, 18, 28], box(116, 34, 32))
  part('rail', [0, -46, 13.2], box(110, 0.7, 2.4))
  part('jaw', [0, 18, 46], box(130, 40, 4), { color: '#245d65', metalness: 0.28, roughness: 0.43 })
  for (const sign of [-1, 1]) {
    const id = sign < 0 ? 'left' : 'right'
    part(
      id,
      [sign * 82, 18, 33],
      { kind: 'cylinder', radius: 15, height: 42, segments: 64 },
      { color: '#d3c4ad', metalness: 0.8, roughness: 0.21 },
    )
    part(
      id + '-cap',
      [sign * 82, 18, 58],
      { kind: 'cylinder', radius: 9, height: 8, segments: 6 },
      { color: '#815923', metalness: 0.55, roughness: 0.29 },
    )
  }
  part('tint', [81, -25, 40], box(41, 2, 55), {
    color: '#5fe3cf',
    opacity: 0.36,
    metalness: 0.03,
    roughness: 0.26,
  })
  part('pane', [91, -41, 36], box(25, 2, 47), {
    color: '#e69264',
    opacity: 0.4,
    metalness: 0.12,
    roughness: 0.31,
  })
  part('glass', [-82, -31, 39], box(41, 4, 54), {
    color: '#e0f6ff',
    transmission: 0.94,
    ior: 1.55,
    metalness: 0.01,
    roughness: 0.15,
  })
  part('over-sky', [0, 27, 73], box(82, 3, 50), {
    color: '#478fca',
    opacity: 0.68,
    metalness: 0.28,
    roughness: 0.24,
  })
  commands.push({
    op: 'camera',
    patch: { position: [0, -275, 210], target: [0, 0, 22], fov: 30, projection: 'orthographic' },
  })
  commands.push({
    op: 'lighting',
    patch: { intensity: 0.82, azimuth: -90, elevation: 52, shadows: true, background: '#43484d' },
  })
  return applyCommands(createDocument('Lighting test piece', 'lighting-test'), commands)
}

const canvas = document.querySelector('canvas')!
const r = new T.WebGLRenderer({
  canvas,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance',
})
r.shadowMap.autoUpdate = false
r.info.autoReset = false
const gl = r.getContext()
const signal = new AbortController().signal
const client = new GeometryClient()
const scene = new T.Scene()
const lights = new LightStage(scene, r)
const perspective = new T.PerspectiveCamera()
const ortho = new T.OrthographicCamera()
const batches = new PreviewBatches()
let original: SceneDocument, doc: SceneDocument
let model: Assembly
let stage: T.Box3
let photographer: Photographer
let selected: Fixture
let generation = 0

function host() {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return {
    browser: navigator.userAgent,
    three: T.REVISION,
    msaa: gl.getContextAttributes()?.antialias,
    adapter: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    maxTextureSize: r.capabilities.maxTextureSize,
    maxTextures: r.capabilities.maxTextures,
    hdr: lights.supportsBloom,
  }
}

function release() {
  if (!model) return
  batches.dispose()
  photographer.dispose()
  model.root.removeFromParent()
  model.dispose()
}
async function load(fixture: Fixture, width: number, height: number) {
  release()
  const t0 = performance.now()
  r.setSize(width, height, false)
  selected = fixture
  const master = document.querySelector('input')!.files?.[0]
  original =
    fixture === 'field'
      ? parseDocument(JSON.parse(await master!.text()))
      : fixture === 'step'
        ? step()
        : benchPress()
  doc = original
  model = new Assembly(client)
  const prepared = await model.prepare(original, signal)
  prepared.commit()
  generation++
  photographer = new Photographer(model, () => false)
  model.pose(evaluate(doc, 0).transforms)
  stage = model.stage(doc)
  scene.add(model.root)
  const snap = snapshot(model)
  return {
    nodes: doc.nodes.length,
    triangles: snap.triangles,
    meshes: snap.meshes.length,
    builds: model.builds,
    openMs: performance.now() - t0,
    size: dimensions(stage)?.size,
  }
}
function set(patch: Partial<Lighting>, level = 0, cut = false) {
  doc = { ...original, lighting: { ...original.lighting, ...patch } }
  r.clippingPlanes = cut ? [new T.Plane(new T.Vector3(1, 0, 0), 0)] : []
  lights.preview(level)
  lights.update(doc.lighting, stage)
}
function draw(time: number, detail = false) {
  const frame = evaluate(doc, time)
  model.pose(frame.transforms)
  const view = !detail
    ? frame.camera
    : selected === 'step'
      ? { ...frame.camera, position: [56, -98, 50] as Vec3, target: [8, -46, 13] as Vec3, fov: 26 }
      : { ...frame.camera, position: [247, -396, 208] as Vec3, target: [18, 12, 100] as Vec3, fov: 24 }
  const cam = view.projection === 'perspective' ? perspective : ortho
  writeLens(cam, view, canvas.width / canvas.height)
  focusDepth(cam, model.root, cam.position.distanceTo(new T.Vector3(...view.target)))
  r.shadowMap.needsUpdate = true
  r.info.reset()
  batches.paint(scene, model.root, generation, () => lights.render(cam))
  return cam
}
function capture(time: number, detail = false) {
  const passes: { target: string; camera: string; calls: number; triangles: number; ms: number }[] = []
  const render = r.render
  let camera: T.Camera
  try {
    r.render = (objects, view) => {
      const { calls, triangles } = r.info.render
      const target = r.getRenderTarget()
      const start = performance.now()
      render.call(r, objects, view)
      passes.push({
        target: target ? target.width + 'x' + target.height : 'Canvas',
        camera: view.type,
        calls: r.info.render.calls - calls,
        triangles: r.info.render.triangles - triangles,
        ms: performance.now() - start,
      })
    }
    camera = draw(time, detail)
  } finally {
    r.render = render
  }
  const points = [0, -1, -3, -6, -12, -23, -39, -46.5, -47, -47.5, -48, -48.5, -49].map((y) => {
    const v = new T.Vector3(0, y, 12).project(camera)
    return { y, row: Math.round(((1 - v.y) * canvas.height) / 2) }
  })
  return {
    png: canvas.toDataURL(),
    points,
    passes,
    report: lights.quality,
    error: gl.getError(),
    calls: r.info.render.calls,
    textures: r.info.memory.textures,
    programs: r.info.programs?.length,
  }
}
function largeGate() {
  const { width, height } = canvas
  try {
    r.setSize(3840, 2160, false)
    set({ rendering: { quality: 'high' } })
    draw(1.75)
    return {
      width: gl.drawingBufferWidth,
      height: gl.drawingBufferHeight,
      quality: lights.quality,
      error: gl.getError(),
    }
  } finally {
    r.setSize(width, height, false)
  }
}
async function parity(time: number, quality: 'high' | 'standard' | 'draft' = 'high') {
  const { width, height } = canvas
  const plan = planShots(
    doc,
    { width, height, time, inline: true },
    {
      camera: doc.camera,
      following: true,
      aspect: width / height,
    },
    { time },
    model.diagnostics,
    true,
  )
  const photo = await photographer.take(plan, doc, signal, false)
  const image = new FileReader()
  const still = new Promise<string>((resolve, reject) => {
    image.onload = () => resolve(image.result as string)
    image.onerror = () => reject(image.error)
    image.readAsDataURL(photo.image)
  })
  const film = filmFrames(
    {
      doc,
      model: snapshot(model),
      stage: dimensions(stage),
      width,
      height,
      quality,
      toneMapping: r.toneMapping,
    },
    signal,
  )
  try {
    const frame = await film.expose({ time, pts: 0, end: 1 / 24 })
    const dest = document.createElement('canvas')
    dest.width = width
    dest.height = height
    try {
      dest.getContext('2d')!.drawImage(frame, 0, 0)
      return {
        still: await still,
        frame: dest.toDataURL(),
        photo: photo.renderer,
        film: film.offscreen,
        frameFormat: frame.format,
      }
    } finally {
      frame.close()
    }
  } finally {
    film.dispose()
  }
}

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
async function measure(warmupMs: number, durationMs: number) {
  const intervals = [],
    costs = []
  const t0 = performance.now()
  const span = selected === 'field' ? 77 : 7
  let t = t0
  let start = 0
  do {
    const next = await frame()
    if (t - t0 >= warmupMs) {
      if (!start) start = t
      intervals.push(next - t)
    }
    t = next
    const before = performance.now()
    draw(((selected === 'field' ? 8.37 : 0) + (t - t0) / 1000) % span)
    if (start) costs.push(performance.now() - before)
  } while (!start || t - start < durationMs)
  const percentile = (values: number[], p: number) =>
    values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))]
  return {
    frames: intervals.length,
    duration: t - start,
    fps: (1000 * intervals.length) / (t - start),
    p50: percentile(intervals, 0.5),
    p95: percentile(intervals, 0.95),
    cpu50: percentile(costs, 0.5),
    cpu95: percentile(costs, 0.95),
    textures: r.info.memory.textures,
    calls: r.info.render.calls,
    triangles: r.info.render.triangles,
    gate: [canvas.width, canvas.height],
    quality: lights.quality,
    error: gl.getError(),
  }
}
function dispose() {
  release()
  lights.dispose()
  r.dispose()
  r.forceContextLoss()
  client.dispose()
}

Object.assign(window, { lightingStudy: { host, load, set, capture, measure, parity, largeGate, dispose } })
