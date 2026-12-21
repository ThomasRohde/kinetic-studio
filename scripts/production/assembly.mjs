/** A small, original roller bank. Drives the registered tools and visible UI. */
import { chromium, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { go, button, choose, download, setNumber } from '../../tests/browser/ui.mjs'
import assert from 'node:assert/strict'
const dir = process.env.OUT || '.test/p23/assembly'
const baseURL = process.env.STUDIO_URL || 'http://127.0.0.1:5324/kinetic-studio/'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  baseURL,
  viewport: { width: 1540, height: 910 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(20000)
const shot = (name) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 94 })
const issues = []
page.on('pageerror', (e) => issues.push(e.message))
const call = async (name, args = {}) => {
  const r = await page.webmcp.callTool(name, args)
  assert.ok(r.ok !== false, JSON.stringify(r).slice(0, 600))
  return r
}
try {
  await go(page)
  const { projectId, revision } = await call('studio_describe')
  const stamp = { projectId, revision }
  const batch = [
    { op: 'rename', name: 'Series 04 · Capstan bank' },
    { op: 'camera', patch: { target: [0, 0, 17], position: [76, -146, 87], fov: 29 } },
    { op: 'timeline', patch: { duration: 6, fps: 24, loop: true } },
    {
      op: 'lighting',
      patch: {
        background: '#273642',
        environment: 'showroom',
        intensity: 1.04,
        exposure: 1.03,
        shadows: true,
      },
    },
  ]
  const finish = (id, color, metalness, roughness, clearcoat = 0) =>
    batch.push({ op: 'material', id, material: { color, metalness, roughness, clearcoat } })
  finish('Saffron', '#ee711b', 0.4, 0.32, 0.6)
  finish('Graphite', '#25313c', 0.66, 0.35)
  finish('Steel', '#bfced6', 0.81, 0.26)
  finish('Enamel', '#c5d6d3', 0.28, 0.28, 0.7)
  finish('Brass', '#d49952', 0.8, 0.26)
  finish('Seal', '#171e23', 0.1, 0.71)
  const box = (width, depth, height, r = 0.3) => ({
    kind: 'box',
    width,
    depth,
    height,
    operations: [{ kind: 'bevel', edges: 'all', width: r, segments: 3 }],
  })
  const cyl = (radius, height, segments = 40) => ({ kind: 'cylinder', radius, height, segments })
  const pipe = (outerRadius, innerRadius, height) => ({
    kind: 'pipe',
    outerRadius,
    innerRadius,
    height,
    segments: 56,
  })
  const add = (id, name, parentId, position, geometry, materialId, rotation) =>
    batch.push({ op: 'create', node: { id, name, parentId, position, geometry, materialId, rotation } })
  add('base', 'Ground rail', null, [0, 0, 2.4], box(127, 30, 4.8, 1.3), 'Graphite')
  add('inlay', 'Datum stripe', null, [0, -14.92, 2.5], box(120, 0.6, 0.7, 0.13), 'Saffron')
  for (const s of [-1, 1])
    add('track' + (s + 1), 'Datum beam', null, [0, s * 9, 5], box(124, 4, 1.4), 'Steel')
  add('mount', 'Capstan 01', null, [-45, 0, 5])
  add('foot', 'Bed', 'mount', [0, 0, 2.3], box(27, 25, 4, 1), 'Enamel')
  for (const s of [-1, 1]) {
    const f = s === -1 ? 'fore' : 'aft'
    add(f + 'Bridge', 'Bearing bridge', 'mount', [0, s * 7, 8], box(16, 3.8, 12, 0.9), 'Graphite')
    add(f + 'Axle', 'Bearing case', 'mount', [0, s * 7, 14], cyl(8, 3.8), 'Graphite', [90, 0, 0])
    for (const j of [-1, 1])
      add(f + 'Fix' + (j + 1), 'Anchor screw', 'mount', [j * 10.4, s * 8, 4.8], cyl(1.5, 1.4, 6), 'Steel')
  }
  add('drum', 'Drive hub', 'mount', [0, 0, 14], undefined, undefined, [90, 0, 0])
  add('roller', 'Core', 'drum', [0, 0, 0], cyl(9, 10), 'Steel')
  for (let i = 0; i < 5; i++)
    add('band' + i, 'Drum rib', 'drum', [0, 0, -4 + i * 2], pipe(9.4, 9, 0.65), 'Seal')
  add(
    'rim',
    'Outer ring',
    'drum',
    [0, 0, 10.6],
    { kind: 'gear', teeth: 24, module: 0.86, height: 2.5, bore: 6.8 },
    'Brass',
  )
  add('face', 'Hub face', 'drum', [0, 0, 11.1], cyl(7.5, 3.1), 'Saffron')
  add('seal', 'Dust seal', 'drum', [0, 0, 12.7], pipe(5.2, 4.3, 0.5), 'Seal')
  add('spigot', 'Spindle', 'drum', [0, 0, 13], cyl(3.9, 1.4), 'Steel')
  add('lock', 'Hex lock', 'drum', [0, 0, 14], cyl(2.4, 1.3, 6), 'Graphite')
  add('dot', 'Indicator', 'drum', [0, 6, 12.7], box(1.2, 2, 0.4, 0.1), 'Enamel')
  for (let i = 0; i < 6; i++)
    add(
      'nut' + i,
      'Retainer',
      'drum',
      [6.1 * Math.cos((i * Math.PI) / 3), 6.1 * Math.sin((i * Math.PI) / 3), 12.8],
      cyl(0.61, 0.59, 6),
      'Steel',
    )
  batch.push(
    { op: 'motion', motion: { kind: 'spin', id: 'drive', targetId: 'drum', axis: 'z', speed: 60 } },
    { op: 'defineAssembly', id: 'capstan', rootId: 'mount' },
  )
  for (let i = 1; i < 4; i++)
    batch.push({
      op: 'instantiate',
      id: 'mount' + (i + 1),
      definitionId: 'capstan',
      position: [-45 + 30 * i, 0, 5],
      name: 'Capstan 0' + (i + 1),
      phase: i * 30,
      ...(i % 2 ? { mirror: 'x', materials: { face: 'Enamel', foot: 'Saffron' } } : {}),
    })
  batch.push({ op: 'select', ids: ['mount2'] })
  const test = await call('scene_apply', { ...stamp, commands: batch, dryRun: true })
  assert.equal(test.applied, 0)
  assert.equal((await call('studio_describe')).nodes, 0)
  const r = await call('scene_apply', { ...stamp, label: 'Link the four drives', commands: batch })
  const overview = await call('scene_inspect', { detail: 'assemblies' })
  assert.equal(overview.occurrences.total, 3)
  const before = await call('scene_inspect', { detail: 'dependencies', ids: ['roller'] })
  assert.ok(before.affected >= 3)
  const valid = await call('scene_validate')
  await page.locator('.saveState.saved').waitFor()
  await page.getByLabel('Mirror occurrence').waitFor()
  await setNumber(page, 'Occurrence drive phase', 48)
  await page.locator('.saveState.saved').waitFor()
  if (await button(page, 'Collapse all').isVisible()) await button(page, 'Collapse all').click()
  await shot('linked')
  if (await button(page, 'Expand Capstan 02').isVisible()) await button(page, 'Expand Capstan 02').click()
  const b = page.getByRole('treeitem').filter({ hasText: 'Drive hub' })
  if (await b.getByRole('button', { name: 'Expand Drive hub' }).isVisible())
    await b.getByRole('button', { name: 'Expand Drive hub' }).click()
  await page.locator('.nodeName').getByText('Hub face', { exact: true }).click()
  await expect(page.getByLabel('Occurrence finish')).toHaveValue('Enamel')
  await page.getByLabel('Occurrence finish').selectOption({ label: 'Steel' })
  await page.locator('.saveState.saved').waitFor()
  await shot('override')
  const after = await call('scene_inspect', { detail: 'assemblies', ids: ['mount2'] })
  assert.equal(after.occurrences.items[0].materials.face, 'Steel')
  assert.equal(after.occurrences.items[0].phase, 48)
  const result = { r, overview, before, after, valid, issues }
  if (process.argv.includes('--array')) {
    const ms = {}
    const timed = async (key, task) => {
      const start = performance.now()
      const result = await task()
      ms[key] = Math.round(performance.now() - start)
      return result
    }
    const rack = [
      { op: 'create', node: { id: 'bank', name: 'Winding bank' } },
      ...['base', 'inlay', 'track0', 'track2', 'mount', 'mount2', 'mount3', 'mount4'].map((id) => ({
        op: 'reparent',
        id,
        parentId: 'bank',
      })),
      { op: 'defineAssembly', id: 'line', rootId: 'bank' },
      ...Array.from({ length: 35 }, (_, i) => {
        const n = i + 1,
          row = Math.floor(n / 4)
        return {
          op: 'instantiate',
          id: 'bank' + n,
          name: 'Winding bank ' + (n + 1),
          definitionId: 'line',
          phase: n * 5,
          position: [(n % 4) * 130, row * 36, row * 12],
          ...(row % 3 === 2 && { materials: { face: 'Brass', foot: 'Saffron' } }),
        }
      }),
      { op: 'camera', patch: { target: [195, 144, 61], position: [481, -616, 587], fov: 28 } },
      { op: 'select', ids: [] },
    ]
    const planned = await timed('estimate', () =>
      call('scene_apply', { projectId, revision: after.revision, estimate: true, commands: rack }),
    )
    const built = await timed('expand', () =>
      call('scene_apply', {
        projectId,
        revision: after.revision,
        commands: rack,
        label: 'Build 36 banks from the master',
      }),
    )
    assert.equal(built.nodes, 4356)
    assert.equal(built.motions, 144)
    const last = 'bank35:mount2:dot'
    const sample = async () =>
      call('scene_inspect', { detail: 'world', ids: [last, 'bank35:mount2:drum'], time: 2 })
    const get = (sample, id) => sample.nodes.find((n) => n.id === id)
    const start = await sample()
    assert.equal(get(start, last).local.position[1], 6)
    assert.equal(get(start, 'bank35:mount2:drum').local.rotation[2], 7)
    const edit = await timed('masterEdit', () =>
      call('scene_apply', {
        projectId,
        revision: built.revision,
        commands: [{ op: 'update', id: 'dot', patch: { position: [0, 5.75, 12.7] } }],
      }),
    )
    const users = await timed('impact', () =>
      call('scene_inspect', { detail: 'dependencies', ids: ['dot'], limit: 5 }),
    )
    assert.equal(users.affected, 143)
    const end = await sample()
    assert.equal(get(end, last).local.position[1], 5.75)
    const full = await timed('validate', () => call('scene_validate'))
    assert.equal(full.triangles, valid.triangles * 36)
    assert.equal(full.solids, valid.solids * 36)
    await page.locator('.saveState.saved').waitFor()
    if (await button(page, 'Collapse all').isVisible()) await button(page, 'Collapse all').click()
    await shot('array')
    const { dest, bytes } = await timed('deliver', () =>
      download(page, { outputPath: (name) => dir + '/' + name }, /^Project/),
    )
    const document = JSON.parse(bytes.toString())
    const changed = document.nodes.filter((n) => n.id === 'dot' || n.id.endsWith(':dot'))
    assert.equal(changed.length, 144)
    assert(changed.every((n) => n.position[1] === 5.75))
    await timed('reopen', async () => {
      const pick = page.waitForEvent('filechooser')
      await choose(page, 'File and projects', 'Import project file')
      await (await pick).setFiles(dest)
      await expect
        .poll(async () => (await page.webmcp.callTool('studio_describe', {})).projectId, { timeout: 30000 })
        .not.toBe(projectId)
      await page.locator('.saveState.saved').waitFor()
    })
    const restored = await sample()
    assert.notEqual(restored.projectId, projectId)
    assert.deepEqual(restored.nodes, end.nodes)
    const stats = {
      nodes: built.nodes,
      tracks: built.motions,
      solids: full.solids,
      triangles: full.triangles,
      changed: changed.length,
      bytes: bytes.length,
      ms,
    }
    result.array = { planned, edit, users, stats, start, end, restored }
    console.log(JSON.stringify(stats))
  }
  await writeFile(dir + '/results.json', JSON.stringify(result, null, 2))
  assert.deepEqual(issues, [])
  console.log({ nodes: r.nodes, tracks: r.motions, uses: overview.occurrences.total, links: before.affected })
} catch (err) {
  await shot('failed')
  console.error(issues)
  throw err
} finally {
  await browser.close()
}
