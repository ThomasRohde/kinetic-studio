import * as T from 'three'
import { csv, summarize, type Reading } from './metrics'
import { ActorControls } from './actors'
import { attachPanel, crossfade, panelEvents, releaseManual, samplePanel } from './panel'
import { collect, example, levels, type Files, type Level } from './files'
import { Viewport } from './viewport'
import { bindMotion, followCamera, Player, type Playable } from './motion'
import {
  disposeGlb,
  readRig,
  partBounds,
  setVisible,
  socketWorld,
  subtree,
  trackBounds,
  type Rig,
} from './game'

const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const button = (id: string) => $<HTMLButtonElement>(id)
const choice = (id: string) => $<HTMLSelectElement>(id)
const count = (n: number) => n.toLocaleString('en-US')
const bytes = (n: number) => (n < 1048576 ? Math.round(n / 1024) + ' KiB' : (n / 1048576).toFixed(2) + ' MiB')
const label = (v: string) => v[0].toUpperCase() + v.slice(1)
const weather = $<HTMLInputElement>('weather')
const canvas = $<HTMLCanvasElement>('canvas')
const input = $<HTMLInputElement>('files'),
  seek = $<HTMLInputElement>('seek'),
  find = $<HTMLInputElement>('find')
const take = choice('take'),
  socket = choice('socket')
const levelButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-level]')]
const status = $('notice')
const frame = new T.Box3Helper(new T.Box3(), 0x75f5d2)
const arrow = new T.ArrowHelper(new T.Vector3(0, 1, 0), new T.Vector3(), 1, 0xffb862)
const perspective = new T.PerspectiveCamera(),
  ortho = new T.OrthographicCamera()
const play = button('play'),
  camera = button('camera'),
  loop = button('loop')
const measure = button('measure')
const shadows = $<HTMLInputElement>('shadows')

type Active = {
  files: Files
  level: Level
  rig: Rig
  player: Player
  live: ActorControls
  list: Playable[]
  radius: number
  loadMs: number
}
let active: Active | undefined, job: AbortController | undefined
let selected: string | undefined, region: string | undefined
let outline: ReturnType<typeof trackBounds> | undefined
let hidden = new Set<string>()
let playing = false,
  follow = false,
  repeat = true,
  time = 0
let request = 0,
  last = 0,
  frames = 0,
  previousStats = 0
let benchmark: Reading[] | undefined
const saveTiming = button('timingCsv')
let view: Viewport

function notice(text: string, error = false) {
  status.hidden = !text
  status.classList.toggle('error', error)
  status.querySelector('span')!.textContent = text
  status.querySelector('button')!.textContent = error ? 'Dismiss' : 'Cancel'
}
function presentError(e: unknown) {
  notice(e instanceof Error ? e.message : String(e), true)
}
function text(tag: string, value: string) {
  const item = document.createElement(tag)
  item.textContent = value
  return item
}
function table(rows: [string, string][]) {
  const dl = document.createElement('dl')
  for (const [key, value] of rows) {
    const row = document.createElement('div')
    row.append(text('dt', key), text('dd', value))
    dl.append(row)
  }
  return dl
}
function pressed(el: HTMLElement, value: boolean) {
  el.setAttribute('aria-pressed', String(value))
}

function controls() {
  const current = active?.player.current
  const duration = current?.timing.duration ?? 0
  play.disabled = loop.disabled = seek.disabled = !current
  take.disabled = !current || active!.list.length < 2
  play.classList.toggle('playing', playing)
  play.setAttribute('aria-label', playing ? 'Pause' : 'Play')
  pressed(loop, repeat)
  pressed(camera, follow)
  $('hint').textContent = follow
    ? 'Following camera · Click to inspect'
    : 'Drag to orbit · Scroll to zoom · Click to inspect'
  seek.max = String(duration || 1)
  $('duration').textContent = duration.toFixed(2) + ' s'
  for (const b of levelButtons) {
    b.disabled = !!job || !active?.files.variants.has(b.dataset.level as Level)
    pressed(b, b.dataset.level === active?.level)
  }
  camera.disabled = button('reset').disabled = measure.disabled = !active
  invalidate()
}

function selectedInfo() {
  const area = $('selected')
  const rig = active?.rig
  const part = selected && rig?.parts.get(selected)
  outline = rig && part ? trackBounds(rig, subtree(rig, [part.id])) : undefined
  for (const id of ['hide', 'isolate', 'frame']) button(id).disabled = !part
  button('show').disabled = !hidden.size
  if (!rig || !part) {
    area.replaceChildren(text('small', 'Choose a component in the view or search above.'))
    return
  }
  const semantic = part.semantic
  const rows: [string, string][] = [['Studio ID', part.id]]
  const parent = part.parentId && rig.parts.get(part.parentId)
  if (parent) rows.push(['Parent', parent.name])
  if (semantic?.role) rows.push(['Role', semantic.role])
  if (semantic?.interactionId) rows.push(['Interaction', semantic.interactionId])
  if (semantic?.category) rows.push(['Category', semantic.category])
  if (semantic?.point) rows.push(['Point · mm', semantic.point.join(' / ')])
  if (semantic?.jointAxis) rows.push(['Joint axis', semantic.jointAxis.join(' / ')])
  const proxy = region?.startsWith('proxy-') ? rig.model.colliders?.[Number(region.slice(6))] : undefined
  if (proxy) {
    rows.push(['Proxy', label(proxy.kind) + ' · ' + proxy.body])
    if (proxy.size) rows.push(['Size · mm', proxy.size.map((n) => +n.toFixed(2)).join(' × ')])
    if (proxy.radius) rows.push(['Radius · mm', String(+proxy.radius.toFixed(2))])
    if (proxy.height ?? proxy.length)
      rows.push(['Length · mm', String(+(proxy.height ?? proxy.length)!.toFixed(2))])
  } else if (region) rows.push(['Region', region])
  for (const item of semantic?.custom ?? []) rows.push([item.key, String(item.value)])
  area.replaceChildren(text('strong', part.name), table(rows))
}

function choose(id?: string, area?: string) {
  selected = id
  region = area
  find.value = ''
  selectedInfo()
  invalidate()
}
function visible(ids: Set<string>) {
  hidden = ids
  if (active) setVisible(active.rig, (id) => !hidden.has(id))
  selectedInfo()
  invalidate()
}
function fit(ids?: Set<string>) {
  if (!active) return
  const bounds = partBounds(active.rig, ids)
  if (bounds.isEmpty()) {
    notice('This part has no visible geometry at the current detail level.', true)
    return
  }
  follow = false
  view.frame(bounds, !ids)
  controls()
}

function socketFields() {
  const detail = active?.rig.model.sockets.find((p) => p.id === socket.value)
  const target = $('socketInfo')
  target.replaceChildren()
  if (detail) {
    const rows: [string, string][] = [['Owner', detail.targetId]]
    if (detail.role) rows.push(['Role', detail.role])
    const coordinates = text('small', '')
    coordinates.id = 'position'
    target.append(table(rows), coordinates)
  }
  invalidate()
}

function search() {
  const query = find.value.toLowerCase().trim()
  const matches: HTMLOptionElement[] = []
  for (const part of active?.rig.parts.values() ?? []) {
    if (!query || (part.name + ' ' + part.id).toLowerCase().includes(query))
      matches.push(new Option(part.name, part.id))
    if (matches.length >= 50) break
  }
  $('matches').replaceChildren(...matches)
}

let exitBench: (() => void) | undefined
function finishBench() {
  exitBench?.()
  exitBench = undefined
}
function start(value: boolean) {
  if (!value && benchmark) resetMeasurement()
  if (value) {
    finishBench()
    releaseManual()
  }
  playing = value && !!active?.player.current
  if (playing && time >= Number(seek.max)) time = 0
  last = 0
  controls()
}

function trigger(index: number, auto: boolean) {
  if (benchmark) resetMeasurement()
  if (!active) return
  const next = active.list[index]
  active.live.restore()
  if (next && crossfade()) active.player.blend(next)
  else active.player.use(next)
  time = 0
  repeat = next?.timing.loop ?? false
  start(auto)
}

function clipList(rig: Rig, player: Player, files: Files) {
  const base = player.base()
  const list = base ? [base] : []
  for (const a of rig.model.actions ?? []) {
    const clip = rig.asset.animations.find((c) => c.name === a.animation)
    if (!base || !clip) throw Error('Missing named animation for ' + a.id)
    list.push({
      clip,
      timing: {
        ...base.timing,
        duration: a.duration,
        name: a.name,
        loop: a.playback === 'loop',
        loopRange: null,
        events: undefined,
        lens: [base.timing.lens[0]],
      },
    })
  }
  for (const file of files.clips)
    if (!(rig.model.level === 'collision' && file.deformation)) list.push(bindMotion(rig, file))
  return list
}

function names(list: Playable[], index: number) {
  const names = new Set<string>()
  take.replaceChildren()
  for (const [i, v] of list.entries()) {
    const title = v.timing.name
    let n = 2,
      name = title
    while (names.has(name)) name = title + ' (' + n++ + ')'
    names.add(name)
    take.add(new Option(name, String(i)))
  }
  if (!list.length) take.add(new Option('Static pose', '0'))
  take.value = String(index)
}

function stats() {
  if (!active) return
  const { rig, files, level } = active
  let triangles = 0
  const parts = new Set<string>(),
    materials = new Set<T.Material>()
  for (const { mesh, geometry: g, ranges } of rig.surfaces) {
    triangles += (g.index?.count ?? g.attributes.position.count) / 3
    for (const range of ranges) parts.add(range[0])
    for (const m of [mesh.material].flat()) materials.add(m)
  }
  const data = rig.model
  $('title').textContent = data.source.name
  $('source').textContent =
    'Revision ' + data.source.revision + ' · ' + label(level) + ' · ' + bytes(files.variants.get(level)!.size)
  $('stats').replaceChildren(
    ...table([
      ['Source parts', count(parts.size)],
      ['Draws', count(rig.surfaces.length)],
      ['Triangles', count(triangles)],
      ['Materials', count(materials.size)],
    ]).children,
  )
  const d = files.recommendations.get(level)
  $('variantNote').textContent =
    level === 'collision'
      ? 'Amber shapes move. Teal shapes stay fixed.'
      : d
        ? 'Estimated one-pixel error at ' + Number(d.toPrecision(3)) + ' m on a 1080 px short axis.'
        : ''
}

function release(asset: Active) {
  if (hidden.size) setVisible(asset.rig, () => true)
  asset.live.dispose()
  asset.player.dispose()
  disposeGlb(asset.rig.asset)
}

async function install(files: Files, signal: AbortSignal, level?: Level) {
  signal.throwIfAborted()
  if (!files.variants.size) {
    if (!active) throw Error('Open the complete model before adding motion files.')
    if (active.files.clips.length + files.clips.length > 12)
      throw Error('Open the model again to replace the current clips.')
    const next = { ...active.files, clips: [...active.files.clips, ...files.clips] }
    if (
      next.clips.reduce(
        (n, f) =>
          n +
          f.channels.reduce((sum, c) => sum + c.values.length, 0) +
          (f.deformation?.curves.reduce((s, c) => s + (c.values.length * 3) / 16, 0) ?? 0),
        0,
      ) > 12000000
    )
      throw Error('Too many clip values in memory. Open the model again and add a smaller clip.')
    const list = clipList(active.rig, active.player, next)
    active.files = next
    active.list = list
    const index = list.length - files.clips.length
    names(list, index)
    trigger(index, true)
    return
  }
  const variant = level ?? levels.find((key) => files.variants.has(key))!
  const startTime = performance.now()
  const rig = await readRig(files.variants.get(variant)!, signal)
  const asset = rig.asset
  try {
    signal.throwIfAborted()
    if (files.fingerprint && rig.model.fingerprint !== files.fingerprint)
      throw Error('This variant belongs to a different rig. Re-export the bundle together.')
    const player = new Player(rig)
    const list = clipList(rig, player, files)
    const previous = !!active && !!level
    const index = previous ? Math.min(list.length - 1, Number(take.value)) : 0
    player.use(list[index])
    const bounds = partBounds(rig)
    if (bounds.isEmpty()) throw Error('The model has no visible surfaces.')
    const socketId = previous ? socket.value : ''
    const live = new ActorControls(rig)
    finishBench()
    if (active) release(active)
    active = {
      live,
      rig,
      files,
      level: variant,
      player,
      list,
      loadMs: performance.now() - startTime,
      radius: Math.max(bounds.getSize(new T.Vector3()).length() / 2, 1e-5),
    }
    attachPanel(live)
    names(list, index)
    socket.replaceChildren(new Option(rig.model.sockets.length ? 'Choose a socket' : 'No sockets', ''))
    for (const s of rig.model.sockets) socket.add(new Option(s.name ?? s.id, s.id))
    socket.value = socketId
    socket.disabled = !rig.model.sockets.length
    socketFields()
    if (previous) {
      visible(hidden)
      region = undefined
      selectedInfo()
      playing = playing && !!list[index]
    } else {
      hidden = new Set()
      follow = false
      view.frame(bounds)
      choose()
      trigger(0, !matchMedia('(prefers-reduced-motion: reduce)').matches)
    }
    if (!previous) shadows.checked = !!files.demo
    const light = rig.asset.scene.userData.kineticLiving
    $('weatherRow').hidden = !light?.climate
    if (!previous) weather.checked = true
    view.weather.configure(weather.checked ? light : undefined)
    view.ground(shadows.checked ? bounds : undefined)
    search()
    stats()
    resetMeasurement()
  } catch (e) {
    disposeGlb(asset)
    throw e
  }
}

async function load(make: (signal: AbortSignal) => Promise<Files>, level?: Level) {
  job?.abort()
  const controller = (job = new AbortController())
  notice('Opening ' + (level ?? 'asset') + '…')
  controls()
  try {
    await install(await make(controller.signal), controller.signal, level)
    if (job === controller) notice('')
  } catch (e) {
    if (!controller.signal.aborted) presentError(e)
  } finally {
    if (job === controller) {
      job = undefined
      controls()
    }
  }
}

function resetMeasurement() {
  saveTiming.hidden = true
  saveTiming.onclick = null
  benchmark = undefined
  measure.textContent = 'Measure playback'
  $('result').textContent = ''
}
function report(samples: Reading[]) {
  const { fps, frame, cpu, stalls, draws, triangles } = summarize(samples)
  const ms = (n: number) => n.toFixed(1) + ' ms'
  $('result').textContent = [
    canvas.width + ' × ' + canvas.height,
    fps.toFixed(1) + ' fps',
    samples.length + ' frames',
    'Median ' + ms(frame.median),
    'P95 ' + ms(frame.p95),
    'Peak ' + ms(frame.peak),
    stalls + ' over 50 ms',
    'CPU submit P95 ' + ms(cpu.p95),
    'Median ' + count(draws.median) + ' calls',
    count(triangles.median) + ' triangles',
    'Load ' + ms(active!.loadMs),
  ].join(' · ')
  saveTiming.hidden = false
  saveTiming.onclick = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv(samples)], { type: 'text/csv;charset=utf-8' }))
    link.download = 'Kinetic-playback.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  measure.textContent = 'Measure again'
}

function invalidate() {
  if (!request && !document.hidden) request = requestAnimationFrame(render)
}
function render(now: number) {
  const before = benchmark ? performance.now() : 0
  request = 0
  if (!active) return
  const { player, rig, radius } = active
  const timing = player.current?.timing
  const delta = last ? Math.max(0, now - last) : 0
  last = now
  if (playing && timing) {
    time += delta / 1000
    const [a, b] = repeat && timing.loopRange ? timing.loopRange : [0, timing.duration]
    if (time >= b) {
      if (repeat && b > a) time = a + ((time - a) % (b - a))
      else {
        time = b
        start(false)
      }
    }
  }
  active.live.restore()
  player.seek(time)
  samplePanel(active.live, time, timing)
  frame.visible = !!selected && !hidden.has(selected)
  if (frame.visible) {
    outline?.(frame.box)
    if (frame.box.isEmpty()) frame.visible = false
  }
  arrow.visible = !!socket.value
  if (arrow.visible) {
    const point = socketWorld(rig, socket.value)
    arrow.position.copy(point.position)
    arrow.setDirection(point.axis)
    arrow.setLength(radius * 0.18)
    $('position').textContent =
      'World · ' +
      point.position
        .toArray()
        .map((x) => x.toFixed(4))
        .join(' / ') +
      ' m'
  }
  const eye =
    follow && timing
      ? (followCamera(perspective, rig.camera, timing, time) ?? followCamera(ortho, rig.camera, timing, time))
      : undefined
  view.seconds = time + (timing?.sourceStart ?? 0)
  view.draw(
    rig,
    undefined,
    0,
    follow ? (eye ?? rig.camera) : view.camera,
    follow ? (timing?.aspect ?? rig.model.aspect) : undefined,
  )
  seek.value = String(time)
  $('time').textContent = time.toFixed(2)
  frames++
  if (now - previousStats > 550 || !playing) {
    const fps =
      playing && previousStats ? Math.round((frames * 1000) / (now - previousStats)) + ' fps · ' : ''
    $('hud').textContent = fps + count(view.renderer.info.render.calls) + ' render calls'
    frames = 0
    previousStats = now
  }
  if (benchmark && delta > 0) {
    const { calls, triangles } = view.renderer.info.render
    benchmark.push({ seconds: time, interval: delta, cpu: performance.now() - before, calls, triangles })
    if (benchmark.length >= 210) {
      report(benchmark.slice(30))
      benchmark = undefined
    }
  }
  if (playing || benchmark) invalidate()
}

function events() {
  panelEvents(
    () => active?.live,
    invalidate,
    (id) => {
      if (!id) {
        finishBench()
        return
      }
      if (!active) return
      start(false)
      if (!exitBench) {
        const restore = view.bookmark(),
          before = { hidden, follow, selected, region }
        exitBench = () => {
          active?.live.restore()
          follow = before.follow
          choose(before.selected, before.region)
          visible(before.hidden)
          restore()
          controls()
        }
      }
      choose(id)
      const ids = subtree(active.rig, [id])
      visible(new Set([...active.rig.parts.keys()].filter((k) => !ids.has(k))))
      fit()
    },
  )
  button('open').onclick = () => input.click()
  button('example').onclick = () => void load(example)
  input.onchange = () => {
    const files = [...(input.files ?? [])]
    input.value = ''
    if (files.length) void load((signal) => collect(files, signal))
  }
  for (const b of levelButtons)
    b.onclick = () => {
      const level = b.dataset.level as Level
      if (active && active.level !== level) void load(async () => active!.files, level)
    }
  status.querySelector('button')!.onclick = () => {
    job?.abort()
    notice('')
  }
  window.addEventListener('dragover', (e) => {
    e.preventDefault()
    document.body.classList.add('drag')
  })
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) document.body.classList.remove('drag')
  })
  window.addEventListener('drop', (e) => {
    e.preventDefault()
    document.body.classList.remove('drag')
    const files = [...(e.dataTransfer?.files ?? [])]
    if (files.length) void load((signal) => collect(files, signal))
  })
  let x = 0,
    y = 0
  canvas.addEventListener('pointerdown', (e) => {
    x = e.clientX
    y = e.clientY
  })
  canvas.addEventListener('pointerup', (e) => {
    if (!active || e.button !== 0 || Math.hypot(x - e.clientX, y - e.clientY) > 4) return
    const hit = view.pick(active.rig, e.clientX, e.clientY)
    choose(hit?.part.id, hit?.region)
  })
  play.onclick = () => start(!playing)
  loop.onclick = () => {
    repeat = !repeat
    controls()
  }
  camera.onclick = () => {
    if (benchmark) resetMeasurement()
    follow = !follow
    controls()
  }
  button('reset').onclick = () => fit()
  seek.oninput = () => {
    if (benchmark) resetMeasurement()
    finishBench()
    releaseManual()
    time = Number(seek.value)
    last = 0
    invalidate()
  }
  take.onchange = () => trigger(Number(take.value), true)
  socket.onchange = socketFields
  find.oninput = search
  find.onchange = () => {
    if (!active || !find.value) return
    const match =
      active.rig.parts.get(find.value) ?? [...active.rig.parts.values()].find((p) => p.name === find.value)
    if (match) choose(match.id)
  }
  button('frame').onclick = () => {
    if (active && selected) fit(subtree(active.rig, [selected]))
  }
  button('hide').onclick = () => {
    if (active && selected) visible(new Set([...hidden, ...subtree(active.rig, [selected])]))
  }
  button('show').onclick = () => visible(new Set())
  button('isolate').onclick = () => {
    if (!active || !selected) return
    const ids = subtree(active.rig, [selected])
    if (!active.rig.surfaces.some((s) => s.ranges.some((row) => ids.has(row[0])))) {
      notice('This part is absent at the current detail level.', true)
      return
    }
    visible(new Set([...active.rig.parts.keys()].filter((id) => !ids.has(id))))
    fit()
  }
  choice('quality').onchange = () => {
    view.quality(Number(choice('quality').value))
    resetMeasurement()
  }
  weather.onchange = () => {
    view.weather.configure(weather.checked ? active?.rig.asset.scene.userData.kineticLiving : undefined)
    resetMeasurement()
    invalidate()
  }
  shadows.onchange = () => {
    view.ground(shadows.checked && active ? partBounds(active.rig) : undefined)
    resetMeasurement()
    invalidate()
  }
  measure.onclick = () => {
    if (benchmark) resetMeasurement()
    else {
      resetMeasurement()
      benchmark = []
      $('result').textContent = 'Warming up and sampling 180 frames…'
      measure.textContent = 'Cancel measurement'
      start(true)
    }
  }
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat && (e.target === document.body || e.target === canvas)) {
      e.preventDefault()
      start(!playing)
    }
  })
  document.addEventListener('visibilitychange', () => {
    last = previousStats = 0
    if (document.hidden) {
      if (benchmark) resetMeasurement()
      cancelAnimationFrame(request)
      request = 0
    } else invalidate()
  })
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return
    job?.abort()
    cancelAnimationFrame(request)
    view.dispose()
    frame.dispose()
    arrow.dispose()
    if (active) release(active)
  })
}
try {
  view = new Viewport(canvas, invalidate)
  frame.visible = arrow.visible = false
  view.helper.add(frame, arrow)
  events()
  controls()
  selectedInfo()
  void load(example)
} catch (e) {
  presentError(e)
}
