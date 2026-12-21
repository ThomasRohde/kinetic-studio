// Run from the checkout against separate 2.1 and 2.2 production servers.
// All authoring and inspection goes through native browser tools.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { go, button } from '../tests/browser/ui.mjs'
import { driver } from '../tests/host/phase2.mjs'

const modern = !process.argv.includes('--legacy')
const base = process.env.STUDIO_URL ?? 'http://127.0.0.1:4173/kinetic-studio/'
const out = process.env.STUDIO_OUT ?? '.test/articulation'
const label = modern ? 'candidate' : 'baseline'
const size = (obj) => Buffer.byteLength(JSON.stringify(obj))
async function comparePictures() {
  const load = async (path) => PNG.sync.read(await readFile(out + '/' + path + '.png'))
  const sheet = await load('candidate-0')
  const rmse = []
  for (let i = 0; i < 4; i++) {
    const { data, width, height } = await load('baseline-' + i)
    assert.equal(sheet.width, width * 2)
    assert.equal(sheet.height, height * 2)
    let sum = 0
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) {
          const offset = (y + Math.floor(i / 2) * height) * sheet.width + x + (i % 2) * width
          sum += (data[(y * width + x) * 4 + c] - sheet.data[offset * 4 + c]) ** 2
        }
    rmse.push(Math.sqrt(sum / (3 * width * height)))
  }
  assert(Math.max(...rmse) < 3, 'Check view directions, lighting, framing or finishes')
  return rmse
}
const paint = {
  nickel: { color: '#cfd5dc', metalness: 0.91, roughness: 0.31, clearcoat: 0.2 },
  tires: { color: '#1c2028', metalness: 0.04, roughness: 0.73 },
  cobalt: { color: '#305898', metalness: 0.61, roughness: 0.28, clearcoat: 0.7 },
  lamp: { color: '#aff1ff', metalness: 0.23, roughness: 0.24, emissive: '#47e1ff', emissiveIntensity: 2 },
}
const parts = [
  ['cobalt', { kind: 'box', width: 10, depth: 18, height: 2 }, [0, 0, 0]],
  ['tires', { kind: 'pipe', outerRadius: 5, innerRadius: 3.5, height: 3, segments: 32 }, [0, 3, 2.5]],
  ['nickel', { kind: 'cylinder', radius: 3.2, height: 2.6, segments: 48 }, [0, 3, 2.3]],
  ['lamp', { kind: 'box', width: 6, depth: 1, height: 1 }, [0, -6, 1.5]],
  ['nickel', { kind: 'cylinder', radius: 1.2, height: 2, segments: 48 }, [0, 3, 4.6]],
  ['nickel', { kind: 'pipe', outerRadius: 2, innerRadius: 1.6, height: 1, segments: 32 }, [0, -3, 1.5]],
]
const id = (i) => 'ram-' + String(i).padStart(2, '0')
const forward = [0, 1.1, 2.4, 3.8, 4.6]
const phase = [0, 0.07, 0.53, 0.89, 1]
const xyz = ['x', 'y', 'z']

function fixture(mode) {
  const commands = [{ op: 'timeline', patch: { duration: 12, loop: true, fps: 60 } }]
  const add = (node) => commands.push({ op: 'create', node: { name: node.id, ...node } })
  if (mode === 'new')
    for (const [id, material] of Object.entries(paint)) commands.push({ op: 'material', id, material })
  const groups = new Map()
  for (let i = 0; i < 8; i++) add({ id: 'deck-' + i, parentId: i ? 'deck-0' : null })
  const channels = []
  for (let i = 0; i < 12; i++) {
    const targetId = id(i),
      row = Math.floor(i / 4),
      side = i % 2 ? 1 : -1
    add({ id: targetId, parentId: 'deck-' + (1 + (i % 7)) })
    channels.push([
      targetId,
      'position',
      phase.map((p) => [
        ((i % 4) - 1.5) * 22 + side * p * 3,
        (row - 1) * 32 + p * (row - 1) * 4,
        4 + p * (10 + i),
      ]),
    ])
    if (i < 5) channels.push([targetId, 'rotation', phase.map((p) => p * side * 35), 'x'])
  }
  for (let i = 0; i < 82; i++) {
    const k = i % 6,
      [name, geometry, position] = parts[k],
      pid = 'unit-' + i
    const node = {
      id: pid,
      parentId: i < 72 ? id(Math.floor(i / 6)) : 'deck-0',
      position: i < 72 ? position : [(i - 76.5) * 11, 60, 2],
      ...(i < 6 ? { geometry } : { sourceId: 'unit-' + k }),
    }
    if (mode === 'new' && i < 6) node.materialId = name
    if (mode === 'inline') node.material = paint[name]
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(pid)
    add(node)
  }
  if (mode === 'group')
    for (const [name, ids] of groups) commands.push({ op: 'finish', ids, material: paint[name] })
  for (const [targetId, property, values, axis] of channels) {
    for (const a of axis ? [axis] : mode === 'new' ? [undefined] : xyz) {
      const keys = forward.map((time, j) => ({
        time,
        value: axis || !a ? values[j] : values[j][xyz.indexOf(a)],
        interpolation: 'smooth',
      }))
      const motion = {
        kind: 'keys',
        id: targetId + '-' + property + (a ?? ''),
        targetId,
        property,
        axis: a,
        keys,
      }
      if (mode === 'new') motion.pingPong = { hold: [4.6, 7.4], returnEnd: 12 }
      else
        keys.push(
          ...keys
            .slice()
            .reverse()
            .map((k) => ({ ...k, time: +(12 - k.time).toFixed(2) })),
        )
      commands.push({ op: 'motion', motion })
    }
  }
  for (let i = 0; i < 12; i++) {
    const driveId = id(i)
    commands.push({
      op: 'sound',
      ids: ['unit-' + (6 * i + 2)],
      patch: {
        preset: 'steel',
        gain: -12,
        decay: 0.14,
        note: 310 + i * 30,
        bindings: [
          { kind: 'travel', axis: 'z', property: 'position', driveId, reference: 10, gain: -8 },
          ...Array.from({ length: i < 9 ? 4 : 3 }, (_, j) => ({
            kind: 'cross',
            property: 'position',
            axis: 'z',
            driveId,
            phase: 5 + j * 2,
          })),
        ],
      },
    })
  }
  commands.push({ op: 'camera', patch: { position: [148.8, -190.4, 10], target: [0, 8, 10], fov: 36 } })
  return commands
}
function cost(commands) {
  const motions = commands.filter((c) => c.motion)
  const finishes = commands.flatMap((c) => c.material ?? c.node?.material ?? [])
  return {
    commands: commands.length,
    bytes: size(commands),
    scalar: motions.filter((c) => c.motion.axis).length,
    vector: motions.filter((c) => !c.motion.axis).length,
    keys: motions.reduce((n, c) => n + c.motion.keys.length, 0),
    materialBytes: finishes.reduce((n, m) => n + size(m), 0),
    repeatedMaterialBytes: finishes.reduce((n, m, i) => n + (finishes.indexOf(m) < i ? size(m) : 0), 0),
  }
}
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1540, height: 940 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await go(page, base + '?new=1')
  const tools = () => page.webmcp.tools(),
    callTool = (n, a) => page.webmcp.callTool(n, a)
  const { stamp, call } = driver({ page, callTool })
  const inventory = await tools()
  assert.equal(inventory.length, 18)
  assert(inventory.find((t) => t.name === 'camera_control'))
  const commands = fixture(modern ? 'new' : 'inline')
  let current = await call('scene_inspect')
  const edit = async (name, args) => (current = await call(name, { ...stamp(current), ...args }))
  const report = {
    label,
    chrome: browser.version(),
    tools: inventory.length,
    discoveryBytes: size(inventory),
    author: cost(commands),
    authorCalls: 1,
  }
  if (!modern) {
    // Also measure the economical v2.1 alternative of grouping finish commands.
    const efficient = fixture('group')
    report.grouped = cost(efficient)
    await edit('scene_apply', { commands: efficient })
    const check = await call('scene_validate')
    assert(check.valid && check.solids === 82)
    await edit('scene_history', { action: 'undo' })
  }
  await edit('scene_apply', { commands })
  const v = await call('scene_validate')
  assert(v.valid && v.solids === 82)
  report.geometry = { solids: v.solids, triangles: v.triangles }
  const measure = async (tool, detail, key, limit) => {
    let offset = 0,
      bytes = 0,
      calls = 0,
      count
    do {
      const r = await call(tool, { detail, offset, limit })
      bytes += size(r)
      calls++
      count = (r[key] ?? r).total
      offset = (r[key] ?? r).nextOffset
    } while (offset != null)
    return { count, bytes, calls }
  }
  report.hierarchy = await measure('scene_inspect', modern ? 'tree' : 'summary')
  if (!modern) report.largePage = await measure('scene_inspect', 'summary', null, 100)
  report.motion = await measure('scene_inspect', modern ? 'motionSummary' : 'motion', 'motions', 100)
  report.sound = await measure('sound_inspect', modern ? 'compact' : 'sources', null, 40)
  report.events = (await call('sound_inspect')).events
  const onsets = []
  for (let offset = 0; offset < report.events; offset += 40) {
    const events = await call('sound_inspect', { detail: 'events', offset, limit: 40 })
    for (const hit of events.items) onsets.push([hit.strikes[0].sourceId, hit.time])
  }
  onsets.sort(([a, x], [b, y]) => a.localeCompare(b) || x - y)
  await writeFile(out + '/' + label + '-events.json', JSON.stringify(onsets))
  const poses = []
  for (const time of [0, 0.77, 2.4, 4.6, 6, 7.4, 8.05, 9.6, 11.23, 12]) {
    for (const offset of [0, 100]) {
      const p = await call('scene_inspect', { detail: 'world', time, offset, limit: 100 })
      for (const node of p.nodes) poses.push(node.worldMatrix)
    }
  }
  assert.equal(poses.length, 1020)
  const exportFile = async () => {
    await edit('project_export', { format: 'project' })
    const file = page.waitForEvent('download')
    await button(page, 'Download').click()
    const dest = out + '/' + label + '.kinetic.json'
    await (await file).saveAs(dest)
    return readFile(dest)
  }
  report.projectBytes = (await exportFile()).length
  const views = ['front', 'right', 'rear', 'left']
  const positions = [
    [0, -240, 10],
    [248, 8, 10],
    [0, 256, 10],
    [-248, 8, 10],
  ]
  const request = { inline: true, width: 384, time: 6 }
  const capture = async (args) => {
    const r = await callTool('scene_capture', { ...request, ...args })
    const img = r.content?.find((b) => b.type === 'image')
    if (!img) throw Error('Missing capture ' + JSON.stringify(r).slice(0, 200))
    return Buffer.from(img.data, 'base64')
  }
  const cold = performance.now()
  await capture({})
  report.firstPictureMs = Math.round(performance.now() - cold)
  const times = [],
    raw = [],
    single = []
  for (let rep = 0; rep < 5; rep++) {
    let start = performance.now()
    await capture({})
    single.push(Math.round(performance.now() - start))
    start = performance.now()
    let encoding = 0
    const frames = []
    if (modern) frames.push(await capture({ views, fit: false, columns: 2, labels: false }))
    else {
      for (const position of positions) {
        await edit('camera_control', { action: 'set', patch: { position } })
        const t = performance.now()
        frames.push(await capture({}))
        encoding += performance.now() - t
      }
    }
    const ms = Math.round(performance.now() - start)
    times.push(ms)
    raw.push(modern ? ms : Math.round(encoding))
    if (rep === 0)
      for (const [i, b] of frames.entries()) await writeFile(out + '/' + label + '-' + i + '.png', b)
  }
  report.capture = {
    views: 4,
    width: 384,
    calls: modern ? 1 : 8,
    changes: modern ? 0 : 4,
    ms: times,
    imageCallsMs: raw,
    singleMs: single,
  }
  if (modern) {
    const old = JSON.parse(await readFile(out + '/baseline-poses.json', 'utf8'))
    const maxDelta = poses.reduce(
      (delta, m, i) => Math.max(delta, ...m.map((x, j) => Math.abs(x - old[i][j]))),
      0,
    )
    report.maxMatrixDelta = maxDelta
    assert(maxDelta < 1e-6)
    const baseline = JSON.parse(await readFile(out + '/baseline.json', 'utf8'))
    assert.deepEqual(report.geometry, baseline.geometry)
    assert.equal(report.events, baseline.events)
    report.rmse = await comparePictures()
    const before = JSON.parse(await readFile(out + '/baseline-events.json', 'utf8'))
    assert.deepEqual(
      onsets.map(([id]) => id),
      before.map(([id]) => id),
    )
    report.maxOnsetDelta = Math.max(...onsets.map(([, t], i) => Math.abs(t - before[i][1])))
    assert(report.maxOnsetDelta < 0.0001)
  }
  assert.deepEqual(errors, [])
  await writeFile(out + '/' + label + '-poses.json', JSON.stringify(poses))
  await writeFile(out + '/' + label + '.json', JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
