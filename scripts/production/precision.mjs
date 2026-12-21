/** Registered WebMCP, UI download and an independent read of GLB triangles.
 * STUDIO_URL points at vite preview. The fixtures have no external assets. */
import { chromium } from '@playwright/test'
import { PNG } from 'pngjs'
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { button, go } from '../../tests/browser/ui.mjs'

const dir = process.env.OUT ?? '.test/p23/precision'
await mkdir(dir, { recursive: true })
const url = process.env.STUDIO_URL ?? 'http://127.0.0.1:5324/kinetic-studio/'
const hash = (b) => createHash('sha256').update(b).digest('hex')
const region = (name, solid, mat) => name + ' = ' + solid + ' | mat(materialId="' + mat + '")'
const pipe = (ro, ri, height, z, n) => 'pipe(' + [ro, ri, height] + ',segs=' + n + ') | move(0,0,' + z + ')'
const forms = {
  spool: (n) => [
    region(
      'spool',
      'revolve([(10,-19),(23,-19),(24,-18),(24,-14),(23,-13),(17,-13),(16,-12),(16,12),(17,13),(23,13),(24,14),(24,18),(23,19),(10.8,19),(10,18.2),(10,-19)],segs=' +
        n +
        ')',
      'steel',
    ),
    region('seal', pipe(16.6, 16, 3, 7, n), 'signal'),
    region('lip', pipe(12.5, 10.8, 1.3, 19.65, n), 'gold'),
  ],
  cowl: (n) => [
    'profile skirt = ellipse(26,21,' + n + ')',
    'profile foot = scale(skirt,0.94,0.94)',
    'profile mid = scale(skirt,0.91,0.92)',
    'profile top = scale(skirt,0.73,0.75)',
    'profile cap = scale(skirt,0.61,0.62)',
    region(
      'shell',
      'loft([(-18,foot),(-16,skirt),(-9,skirt),(5,mid),(15,top),(17,cap)],exact=true)',
      'lacquer',
    ),
    region('ring', pipe(11, 7, 2, 18, n), 'gold'),
    region('face', pipe(6.7, 3, 2, 18, n), 'steel'),
  ],
  sleeve: (n) => [
    region('tube', pipe(20, 14, 44, 0, n), 'gold'),
    region('keeper', pipe(23, 20, 6, -13, n), 'gunmetal'),
    region('seal', pipe(20.3, 20, 2, 13, n), 'signal'),
    region('recess', pipe(14, 11, 40, -2, n), 'gunmetal'),
  ],
  flange: (n) => [
    'profile rim = roundrect(52,42,10,' + n / 4 + ')',
    'profile bores = bolt_circle(4,17,3,' + n / 2 + ',45)',
    region('foot', 'extrude2d(rim,z0=-11,z1=5,holes=bores)', 'steel'),
    region('hub', pipe(12, 7, 11, 10.5, n), 'lacquer'),
    region('liner', pipe(7, 4.5, 11, 10.5, n), 'gold'),
  ],
}
const finishes = {
  steel: ['#b8c7d4', 0.83, 0.29],
  signal: ['#e4521d', 0.25, 0.44],
  gunmetal: ['#34414b', 0.67, 0.37],
  gold: ['#d8a464', 0.82, 0.33],
  lacquer: ['#20867e', 0.36, 0.32],
}
const ids = Object.keys(forms)
const sections = [
  ['flat', 24],
  ['smooth', 24],
  ['dense', 120],
]
const report = { url, forms: {}, sections: {}, errors: [] }
const source = (id, n) => 'units("mm")\n' + forms[id](n).join('\n')
const shade = (key) => (key === 'flat' ? { mode: 'flat' } : { mode: 'smooth', crease: 32 })
const position = (i) => [(i - 1.5) * 82, 0, 24]
const commands = [
  { op: 'rename', name: 'Machining · Normal study' },
  {
    op: 'lighting',
    patch: {
      background: '#273643',
      environment: 'showroom',
      intensity: 1.04,
      azimuth: 44,
      exposure: 1,
      shadows: false,
    },
  },
  ...Object.entries(finishes).map(([id, [color, metalness, roughness]]) => ({
    op: 'material',
    id,
    material: { color, metalness, roughness },
  })),
  ...ids.flatMap((id, i) => [
    {
      op: 'create',
      node: {
        id,
        name: id,
        position: position(i),
        geometry: { kind: 'source', scene: true, source: source(id, 24) },
        shading: shade('flat'),
      },
    },
    {
      op: 'create',
      node: {
        id: id + '-mirror',
        name: id + ' mirror',
        position: [position(i)[0], 73, 24],
        sourceId: id,
        mirror: 'x',
        inheritMaterial: true,
      },
    },
  ]),
]
function readSurface(bytes) {
  assert.equal(bytes.readUInt32LE(0), 0x46546c67)
  const n = bytes.readUInt32LE(12)
  const json = JSON.parse(bytes.subarray(20, 20 + n).toString())
  const blob = bytes.subarray(28 + n)
  const accessor = (id) => {
    const a = json.accessors[id],
      v = json.bufferViews[a.bufferView]
    const dim = { VEC3: 3, SCALAR: 1 }[a.type],
      len = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType]
    assert.ok(dim && len)
    const get = (i, j = 0) => {
      const offset = (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * (v.byteStride ?? dim * len) + j * len
      return a.componentType === 5126 ? blob.readFloatLE(offset) : blob.readUIntLE(offset, len)
    }
    const vec = (i) => [get(i), get(i, 1), get(i, 2)]
    return { get, vec, count: a.count }
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const sub = (a, b) => a.map((v, i) => v - b[i])
  const p = createHash('sha256'),
    m = createHash('sha256')
  let triangles = 0,
    withSmoothing = 0,
    maxLengthError = 0,
    minDot = 1
  for (const mesh of json.meshes)
    for (const prim of mesh.primitives) {
      const points = accessor(prim.attributes.POSITION),
        normals = accessor(prim.attributes.NORMAL)
      const idx = prim.indices === undefined ? undefined : accessor(prim.indices)
      for (let i = 0; i < (idx?.count ?? points.count); i += 3) {
        const ids = [i, i + 1, i + 2].map((j) => (idx ? idx.get(j) : j))
        const [a, b, c] = ids.map(points.vec)
        const [x, y, z] = sub(b, a),
          [u, v, w] = sub(c, a)
        const cross = [y * w - z * v, z * u - x * w, x * v - y * u],
          len = Math.hypot(...cross)
        assert.ok(len > 0)
        p.update(JSON.stringify([a, b, c]))
        let smooth = false
        for (const id of ids) {
          const normal = normals.vec(id)
          m.update(JSON.stringify(normal))
          maxLengthError = Math.max(maxLengthError, Math.abs(1 - Math.hypot(...normal)))
          const cos = dot(cross, normal) / len
          if (cos < 0.99999) smooth = true
          minDot = Math.min(minDot, cos)
        }
        if (smooth) withSmoothing++
        triangles++
      }
    }
  return {
    triangles,
    withSmoothing,
    maxLengthError,
    minDot,
    positions: p.digest('hex'),
    normals: m.digest('hex'),
  }
}
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ baseURL: url, viewport: { width: 1480, height: 940 } })
page.on('pageerror', (err) => report.errors.push(err.message))
page.setDefaultTimeout(45000)
const call = async (name, args = {}) => {
  const r = await page.webmcp.callTool(name, args)
  if (r.ok === false) throw Error(JSON.stringify(r).slice(0, 2000))
  return r
}
const stamp = ({ projectId, revision }) => ({ projectId, revision })
const save = () => writeFile(join(dir, 'precision.json'), JSON.stringify(report, null, 2))
async function deliver(section, s) {
  await call('project_export', { ...s, format: 'glb' })
  const result = page.waitForEvent('download')
  await button(page.getByRole('dialog', { name: 'Export' }), 'Download').click()
  const file = await result
  const path = join(dir, section + '.glb')
  await file.saveAs(path)
  await page.getByRole('dialog', { name: 'Export' }).waitFor({ state: 'hidden' })
  const bytes = await readFile(path)
  return { ...readSurface(bytes), bytes: bytes.length, sha256: hash(bytes) }
}
const photos = {}
for (const id of ids) {
  photos[id] = {}
  report.forms[id] = {}
}
try {
  await go(page)
  report.chrome = browser.version()
  let s = stamp(await call('studio_describe'))
  for (const [key, n] of [...sections, ['plain', 24]]) {
    const changes =
      key === 'flat'
        ? commands
        : ids.map((id) => ({
            op: 'update',
            id,
            patch: {
              shading: shade(key),
              ...(key === 'plain' ? { materialId: 'steel' } : {}),
              ...(key === 'dense' || key === 'plain'
                ? { geometry: { kind: 'source', scene: true, source: source(id, n) } }
                : {}),
            },
          }))
    s = stamp(await call('scene_apply', { ...s, label: 'Measure ' + key, commands: changes }))
    const probe = await call('scene_validate', {
      time: 0,
      ground: { ids },
      interference: { mode: 'mesh', pairs: ids.map((id) => [id, id + '-mirror']) },
    })
    const check = probe.spatial.samples[0]
    const metrics = (report.sections[key] = { samples: check, pairs: probe.spatial.interference.findings })
    for (const [i, id] of ids.entries()) {
      const [x, y, z] = position(i)
      const opts = {
        inline: true,
        inspection: { ids: [id] },
        camera: {
          position: [x + 79, y - 120, z + 84],
          target: [x, y, z],
          projection: 'orthographic',
          fov: 21,
        },
        width: 486,
        height: 390,
        fit: false,
        labels: false,
        stage: { min: [x - 30, -30, z - 24], max: [x + 30, 30, z + 24] },
      }
      const r = await call('scene_capture', opts)
      const info = JSON.parse(r.content.find((c) => c.type === 'text').text)
      const png = Buffer.from(r.content.find((c) => c.type === 'image').data, 'base64')
      photos[id][key] = PNG.sync.read(png)
      await writeFile(join(dir, id + '-' + key + '.png'), png)
      assert.equal(info.inspection.assignmentCount, id === 'sleeve' ? 4 : 3)
      // The sleeve's keeper and internal recess share the same gunmetal.
      assert.equal(info.inspection.materialCount, key === 'plain' ? 1 : 3)
      assert.ok(info.cells[0].targetBounds.size[0] >= 45)
      report.forms[id][key] = {
        triangles: info.workload.triangles,
        bounds: info.cells[0].targetBounds,
        sha256: hash(png),
      }
    }
    metrics.glb = await deliver(key, s)
    console.log(key, JSON.stringify(metrics.glb))
    await save()
  }
  const { flat, smooth, dense, plain } = report.sections
  assert.equal(plain.glb.positions, smooth.glb.positions)
  assert.equal(plain.glb.normals, smooth.glb.normals)
  assert.deepEqual(flat.samples, smooth.samples)
  assert.deepEqual(flat.pairs, smooth.pairs)
  assert.equal(flat.glb.positions, smooth.glb.positions)
  assert.notEqual(flat.glb.normals, smooth.glb.normals)
  assert.equal(flat.glb.withSmoothing, 0)
  assert.ok(smooth.glb.withSmoothing > 0)
  for (const test of [flat, smooth, dense]) {
    assert.ok(test.glb.maxLengthError < 1e-5)
    assert.ok(test.glb.minDot > 0.8)
  }
  const diff = (a, b) => {
    let sum = 0
    for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) sum += Math.abs(a.data[i] - b.data[i])
    return +(sum / (a.width * a.height * 3)).toFixed(4)
  }
  for (const id of ids) {
    const f = report.forms[id],
      p = photos[id]
    assert.equal(f.flat.triangles, f.smooth.triangles)
    assert.deepEqual(f.flat.bounds, f.smooth.bounds)
    f.savingsPercent = +(100 - (100 * f.smooth.triangles) / f.dense.triangles).toFixed(2)
    f.rgb = { flat: diff(p.flat, p.dense), smooth: diff(p.smooth, p.dense) }
    console.log(id, f.smooth.triangles, f.dense.triangles, f.savingsPercent, f.rgb)
    assert.ok(f.savingsPercent > 70)
    assert.ok(f.rgb.smooth < f.rgb.flat)
  }
  assert.deepEqual(report.errors, [])
} finally {
  await save()
  await browser.close()
}
const ff = (args) =>
  execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args], { windowsHide: true, cwd: dir })
for (const id of ids)
  ff([
    ...sections.flatMap(([key]) => ['-i', id + '-' + key + '.png']),
    '-filter_complex',
    'hstack=inputs=3',
    '-frames:v',
    '1',
    id + '.png',
  ])
ff([
  ...ids.flatMap((id) => ['-i', id + '.png']),
  '-filter_complex',
  'vstack=inputs=4',
  '-frames:v',
  '1',
  'comparison.png',
])
for (const id of ids)
  ff([
    '-i',
    id + '-plain.png',
    '-i',
    id + '-smooth.png',
    '-filter_complex',
    'hstack',
    '-frames:v',
    '1',
    id + '-regions.png',
  ])
ff([
  ...ids.flatMap((id) => ['-i', id + '-regions.png']),
  '-filter_complex',
  'vstack=inputs=4',
  '-frames:v',
  '1',
  'regions.png',
])
