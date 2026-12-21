import * as T from 'three'
import {
  disposeGlb,
  indexAsset,
  partBounds,
  readGlb,
  setVisible,
  subtree,
  type Rig,
} from '../runtime/kinetic'
import { Viewport } from '../runtime/viewport'

// Independent of the Studio scene graph. Only the separate export test
// dynamically imports Studio and creates model / export workers.
const canvas = document.querySelector('canvas')!
const view = new Viewport(canvas, () => {})
const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
const selectedFile = () => document.querySelector('input')!.files![0]
type Loaded = {
  asset: Rig['asset']
  mixer: T.AnimationMixer
  action?: T.AnimationAction
  camera?: T.Camera
  rig?: Rig
  summary: Record<string, number>
}
let current: Loaded | undefined
let overview: T.Box3 | undefined
const studies = new Map<string, T.Box3>()
const written = new Map<string, Blob>()
function save(name: string) {
  const blob = written.get(name)
  if (!blob) throw Error('Missing worker output ' + name)
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.download = name
  a.href = url
  a.click()
  written.delete(name)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function host() {
  const gl = view.renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return {
    browser: navigator.userAgent,
    three: T.REVISION,
    width: canvas.width,
    height: canvas.height,
    adapter: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    msaa: gl.getContextAttributes()?.antialias,
  }
}

function percentile(values: number[], p: number) {
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.min(ordered.length - 1, Math.floor(ordered.length * p))]
}

async function worker(collect = false) {
  const { parseDocument, evaluate } = await import('../src/core')
  const { GeometryClient } = await import('../src/geometry')
  const { Assembly } = await import('../src/render/assembly')
  const { exportGame } = await import('../src/interchange')
  const { exportGlb } = await import('../src/render/glb')
  const client = new GeometryClient()
  const model = new Assembly(client)
  const signal = new AbortController().signal
  try {
    const t0 = performance.now()
    const doc = parseDocument(JSON.parse(await selectedFile().text()))
    const loaded = performance.now()
    const stage = await model.prepare(doc, signal)
    stage.commit()
    model.pose(evaluate(doc, 0).transforms)
    const ready = performance.now()
    const cancel = new AbortController()
    let aborted = false
    try {
      await exportGame(
        doc,
        model,
        { profile: 'runtime' },
        {
          time: 0,
          signal: cancel.signal,
          progress: (p) => {
            if (p >= 0.1) cancel.abort()
          },
        },
      )
    } catch (error) {
      if ((error as Error).name !== 'AbortError') throw error
      aborted = true
    }
    if (!aborted) throw Error('The active worker failed to cancel.')
    const log: string[] = []
    const progress = (p: number, stage: string) => {
      if (p < 0 || p > 1) throw Error('Invalid export progress.')
      if (log.length < 32) log.push(stage)
    }
    const intervals: number[] = []
    const start = performance.now()
    let last = start,
      ticket = 0
    const pulse = (now: number) => {
      intervals.push(now - last)
      last = now
      ticket = requestAnimationFrame(pulse)
    }
    ticket = requestAnimationFrame(pulse)
    const direct = await exportGlb(doc, model, {
      time: 0,
      fps: 24,
      aspect: 16 / 9,
      animated: true,
      signal,
      progress,
    })
    const encoded = performance.now()
    const optimized = await exportGame(
      doc,
      model,
      { profile: 'runtime', fps: 24, clipName: 'Awakening' },
      { time: 0, signal, progress },
    )
    cancelAnimationFrame(ticket)
    if (collect) {
      written.set('articulated.glb', direct)
      written.set('full.glb', optimized.blob)
    }
    const parsed = indexAsset(await readGlb(optimized.blob))
    const draws = parsed.surfaces.length
    const names = parsed.asset.animations[0].tracks.length
    disposeGlb(parsed.asset)
    return {
      project: doc.id,
      revision: doc.revision,
      openMs: loaded - t0,
      compileMs: ready - loaded,
      builds: model.builds,
      aborted,
      abortProbeMs: start - ready,
      directBytes: direct.size,
      directMs: encoded - start,
      optimized: optimized.report,
      draws,
      channels: names,
      heartbeat: {
        frames: intervals.length,
        p50: percentile(intervals, 0.5),
        p95: percentile(intervals, 0.95),
        max: Math.max(...intervals),
      },
      progressSamples: log.length,
    }
  } finally {
    model.dispose()
    client.dispose()
  }
}

function unload() {
  if (current) {
    current.mixer.stopAllAction()
    current.mixer.uncacheRoot(current.asset.scene)
    if (current.rig) setVisible(current.rig, () => true)
    disposeGlb(current.asset)
    current = undefined
  }
}
async function load(): Promise<Loaded> {
  const file = selectedFile()
  const start = performance.now()
  const asset = await readGlb(file)
  const rig: Rig | undefined =
    asset.scene.userData.kinetic?.format === 'kinetic-model' ? indexAsset(asset) : undefined
  const mixer = new T.AnimationMixer(asset.scene)
  const action = asset.animations[0] && mixer.clipAction(asset.animations[0]).setLoop(T.LoopOnce, 1).play()
  if (action) action.clampWhenFinished = true
  asset.scene.updateMatrixWorld(true)
  overview ??= new T.Box3().setFromObject(asset.scene)
  view.frame(overview)
  const geometry = new Set<T.BufferGeometry>(),
    materials = new Set<T.Material>(),
    buffers = new Set<ArrayBufferLike>()
  let nodes = 0
  asset.scene.traverse((o) => {
    nodes++
    if (!(o instanceof T.Mesh)) return
    const g: T.BufferGeometry = o.geometry
    geometry.add(g)
    for (const a of Object.values(g.attributes)) buffers.add(a.array.buffer)
    if (g.index) buffers.add(g.index.array.buffer)
    for (const m of [o.material].flat()) materials.add(m)
  })
  const loadMs = performance.now() - start
  const summary = {
    loadMs,
    bytes: file.size,
    nodes,
    geometries: geometry.size,
    materials: materials.size,
    geometryBytes: [...buffers].reduce((n, b) => n + b.byteLength, 0),
    channels: asset.animations[0]?.tracks.length ?? 0,
  }
  const camera = asset.cameras[0]
  return { asset, mixer, action, summary, camera, rig }
}
async function open() {
  unload()
  current = await load()
  return current.summary
}

function draw(t: number, shot = false) {
  const model = current!
  if (model.action) {
    model.action.paused = false
    model.action.time = t
    model.mixer.update(0)
  }
  model.asset.scene.updateMatrixWorld(true)
  view.draw(model, undefined, 0, shot ? model.camera : view.camera)
}

async function measure(warmup: number, duration: number) {
  const times: number[] = [],
    cpu: number[] = []
  let now = await frame(),
    last = now
  const start = now + warmup
  while (now < start + duration) {
    const began = performance.now()
    draw(Math.max(0, 50 + (now - start) / 1000))
    const elapsed = performance.now() - began
    last = now
    now = await frame()
    if (last >= start) {
      times.push(now - last)
      cpu.push(elapsed)
    }
  }
  const info = view.renderer.info
  return {
    ...current!.summary,
    draws: info.render.calls,
    triangles: info.render.triangles,
    gpuGeometries: info.memory.geometries,
    gpuTextures: info.memory.textures,
    frames: times.length,
    fps: (1000 * times.length) / times.reduce((a, b) => a + b, 0),
    p50: percentile(times, 0.5),
    p95: percentile(times, 0.95),
    submitP50: percentile(cpu, 0.5),
    submitP95: percentile(cpu, 0.95),
  }
}

async function inspect(study: string, time: number) {
  const rig = current!.rig
  const id = study === 'wheel' ? 'rotor' : study === 'crawler' ? 'trackAS12' : undefined
  if (rig) {
    const ids = id ? subtree(rig, [id]) : undefined
    setVisible(rig, (part) => !ids || ids.has(part))
    draw(time)
    if (ids && !studies.has(study)) studies.set(study, partBounds(rig, ids))
  }
  view.frame(studies.get(study) ?? overview!)
  draw(time, study === 'camera')
  await frame()
  await frame()
  const render = view.renderer.info.render
  return { draws: render.calls, triangles: render.triangles }
}

async function reviewed() {
  const { comparePoses } = await import('./production-poses')
  if (!current?.rig) throw Error('First open a Studio GLB')
  return comparePoses(await selectedFile().text(), current.rig)
}

async function monitor(time: number) {
  const { followCamera } = await import('../runtime/motion')
  const rig = current?.rig
  if (!rig) throw Error('Open a GLB before sampling film poses')
  draw(time)
  const lens = new T.PerspectiveCamera()
  if (!followCamera(lens, rig.camera, rig.model.timing, time)) throw Error('Missing perspective camera')
  view.draw(rig, undefined, 0.5, lens, lens.aspect)
  await frame()
  await frame()
}
Object.assign(window, { fieldStudy: { open, host, measure, worker, inspect, save, reviewed, monitor } })
