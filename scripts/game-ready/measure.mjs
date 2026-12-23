// Render a local GLB or bundle through the production adapter in a disposable browser.
// Only the files explicitly listed here are routed to that browser. No HTTP server.
import { readFile, mkdir, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const [target, ...inputs] = process.argv.slice(2)
if (!inputs.length) throw Error('Pass a new JSON output and one or more local Studio GLBs or game ZIPs.')
const digest = (b) => createHash('sha256').update(b).digest('hex')
const archive = '.test/adapter/kinetic-studio-three-2.5.0.tgz'
const sha = digest(await readFile(archive))
assert.equal(sha, (await readFile('.test/adapter/SHA256SUMS', 'utf8')).split(' ')[0])
const scratch = await mkdtemp(path.resolve('.test/adapter/viewer-'))
let browser
try {
  execFileSync('tar', ['-xzf', archive, '-C', scratch])
  const modules = new Map()
  for (const f of await readdir(scratch + '/package/dist'))
    if (f.endsWith('.js') && f !== 'physics.js')
      modules.set('/adapter/' + f, await readFile(scratch + '/package/dist/' + f))
  for (const file of [
    'build/three.module.js',
    'build/three.core.js',
    'examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/utils/SkeletonUtils.js',
    'examples/jsm/utils/BufferGeometryUtils.js',
  ])
    modules.set('/' + file, await readFile('node_modules/three/' + file))
  browser = await chromium.launch({
    channel: process.env.STUDIO_CHROME || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
  const faults = []
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') faults.push(m.text().slice(0, 200))
  })
  const origin = 'http://127.0.0.1:4899'
  let current
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url())
    if (u.origin !== origin) return r.abort()
    const file = u.pathname
    if (file === '/')
      return r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/build/three.module.js","three/addons/":"/examples/jsm/"}}</script>',
      })
    if (file === '/input') return r.fulfill({ body: current, contentType: 'application/octet-stream' })
    if (modules.has(file)) return r.fulfill({ body: modules.get(file), contentType: 'text/javascript' })
    return r.abort()
  })
  await page.goto(origin)
  const rows = []
  for (const file of inputs) {
    current = await readFile(file)
    const result = await page.evaluate(
      async (cycles) => {
        const T = await import('three')
        const api = await import('/adapter/game.js')
        const r = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
        r.setSize(1280, 720)
        const context = r.getContext()
        const ext = context.getExtension('WEBGL_debug_renderer_info')
        const gpu = ext ? context.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
        const scene = new T.Scene(),
          camera = new T.PerspectiveCamera(52, 16 / 9, 0.001, 5000)
        scene.add(new T.HemisphereLight(0xffffff, 0x8094aa, 2))
        const file = await (await fetch('/input')).blob()
        const start = performance.now()
        const source = await api.loadGameAsset(file)
        const loaded = performance.now()
        const inst = source.instantiate()
        scene.add(inst.root)
        inst.update(0)
        const bounds = new T.Box3().setFromObject(inst.root)
        const center = bounds.getCenter(new T.Vector3())
        const radius = Math.max(0.02, bounds.getSize(new T.Vector3()).length() / 2)
        const view = (factor, offset = 0) => {
          const at = center.clone()
          at.x += radius * offset
          camera.position.copy(at).addScaledVector(new T.Vector3(0.5, 0.4, 1).normalize(), radius * factor)
          camera.lookAt(at)
          r.render(scene, camera)
          const { calls, triangles } = r.info.render
          return { calls, triangles }
        }
        const far = view(2.6)
        context.finish()
        const readyMs = performance.now() - start
        const near = view(0.31, -0.34)
        const rows = []
        for (const level of inst.levels) {
          inst.setDetail(level)
          inst.update(0)
          const report = source.report.levels.find((l) => l.level === level)
          const { bytes, geometryBytes, draws, triangles, requiredExtensions } = report
          const saved = []
          inst.rig.asset.scene.traverse((n) => {
            if (n.isMesh) {
              saved.push([n, n.frustumCulled])
              n.frustumCulled = false
            }
          })
          const whole = view(2.6)
          for (const [m, c] of saved) m.frustumCulled = c
          const unique = new Set()
          const textures = new Set()
          const add = (a) => {
            if (a) unique.add((a.isInterleavedBufferAttribute ? a.data : a).array.buffer)
          }
          for (const [m] of saved) {
            for (const a of Object.values(m.geometry.attributes)) add(a)
            for (const a of Object.values(m.geometry.morphAttributes).flat()) add(a)
            add(m.geometry.index)
            add(m.instanceMatrix)
            add(m.instanceColor)
            for (const mat of [m.material].flat())
              for (const k in mat) if (mat[k]?.isTexture) textures.add(mat[k].source)
          }
          const arrays = [...unique].reduce((n, b) => n + b.byteLength, 0)
          const textureRgba = [...textures].reduce(
            (n, x) => n + (x.data?.width || 0) * (x.data?.height || 0) * 4,
            0,
          )
          const contacts = [...inst.parts.values()].filter((p) => p.semantic?.interactionId)
          for (const p of contacts)
            if (
              !inst.interactions
                .require(p.semantic.interactionId)
                .worldPosition()
                .toArray()
                .every(Number.isFinite)
            )
              throw Error('Invalid interaction')
          for (const socket of inst.rig.model.sockets) inst.socket(socket.id)
          rows.push({
            level,
            bytes,
            geometryBytes,
            arrays,
            textureRgba,
            draws,
            triangles,
            requiredExtensions,
            whole,
            contacts: contacts.length,
            sockets: inst.rig.model.sockets.length,
            colliders: inst.colliders().length,
          })
        }
        const actions = inst.actions.list
        for (const a of actions) {
          inst.actions.sample(a.id, 0.37, { policy: 'replace' })
          inst.update(0)
          inst.actions.stop(a.id, 'rest')
        }
        inst.dispose()
        source.dispose()
        view(2.6)
        const lifecycle = []
        for (let i = 0; i < cycles; i++) {
          const s = await api.loadGameAsset(file)
          const group = Array.from({ length: 4 }, () => s.instantiate())
          for (const [j, g] of group.entries()) {
            scene.add(g.root)
            g.root.position.x = (j - 1.5) * radius * 0.12
            for (const a of g.actions.list) g.actions.sample(a.id, 0.16 + j * 0.17, { policy: 'replace' })
            g.update(0)
          }
          s.dispose()
          view(2.6)
          const active = { ...r.info.memory }
          const unique = group[0].rig.surfaces.find((s) => s.ranges.length === 1)
          if (unique) {
            const id = unique.ranges[0][0]
            const others = group
              .slice(1)
              .map((g) => g.rig.surfaces.find((s) => s.ranges[0]?.[0] === id)?.mesh)
            const prior = others.map((m) => m.material)
            group[0].overrideMaterial(id, (m) => {
              if (m.color) m.color.setHex(0xff8800)
            })
            group[0].setVisible(id, false)
            if (
              !others.every(
                (m, j) => m.visible && m.material === prior[j] && m.material !== unique.mesh.material,
              )
            )
              throw Error('Instance isolation failed')
          }
          group[0].dispose()
          if (s.resources.instances !== 3 || !s.resources.levels) throw Error('Early release')
          view(2.6)
          for (const g of group) g.dispose()
          view(2.6)
          if (s.resources.instances || s.resources.levels) throw Error('Leaked runtime references')
          lifecycle.push({ active, after: { ...r.info.memory } })
        }
        r.dispose()
        r.forceContextLoss()
        return {
          three: T.REVISION,
          adapter: api.version,
          gpu,
          decodeMs: loaded - start,
          readyMs,
          far,
          near,
          levels: rows,
          actions: actions.length,
          lifecycle,
        }
      },
      Number(process.env.KINETIC_CYCLES || 0),
    )
    assert.deepEqual(faults, [])
    const steady = result.lifecycle.slice(1)
    for (const item of steady)
      assert.deepEqual(item, steady[0], 'Renderer did not return to a stable resource count')
    const row = { file: path.basename(file), sha256: digest(current), bytes: current.length, ...result }
    rows.push(row)
    console.log(
      row.file,
      Math.round(row.decodeMs) + 'ms',
      row.far,
      row.near,
      result.lifecycle.length + ' cycles',
    )
  }
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(
    target,
    JSON.stringify({ chrome: browser.version(), adapterSHA256: sha, rows }, null, 2) + '\n',
    { flag: 'wx' },
  )
} finally {
  await browser?.close()
  if (path.dirname(scratch) === path.resolve('.test/adapter') && path.basename(scratch).startsWith('viewer-'))
    await rm(scratch, { recursive: true })
}
