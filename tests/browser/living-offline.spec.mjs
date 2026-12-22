import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, choose, go } from './ui.mjs'
import { driver } from '../host/phase2.mjs'
import { PNG } from 'pngjs'

// A deliberately undeclared local asset. No Studio serializer involved.
function triangle() {
  const values = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [1, 1, 0] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  })
  const chunk = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const header = Buffer.from(
    new Uint32Array([0x46546c67, 2, 28 + chunk.length + values.length, chunk.length, 0x4e4f534a]).buffer,
  )
  return Buffer.concat([
    header,
    chunk,
    Buffer.from(new Uint32Array([values.length, 0x004e4942]).buffer),
    values,
  ]).toString('base64')
}

async function open(page, url) {
  await go(page, url)
  await expect.poll(async () => (await page.webmcp.tools()).map((t) => t.name)).toContain('asset_import')
  return driver({ page, callTool: (n, a) => page.webmcp.callTool(n, a) })
}

test('A mixed private backup retains its own rights review and animated model in an empty offline browser', async ({
  page,
  browser,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const { call, inspect, stamp } = await open(page)
  const state = await call('studio_describe')
  const registered = await call('asset_import', { ...stamp(state), action: 'catalog', candidate: 'Stag' })
  const local = await call('asset_import', {
    ...stamp(registered),
    action: 'inline',
    media: 'model',
    name: 'Card.glb',
    data: triangle(),
  })
  const assets = (await inspect('assets')).assets.items
  expect(assets).toHaveLength(2)
  const assetId = assets.find((a) => a.name.includes('Stag')).id
  const placed = await call('scene_apply', {
    ...stamp(local),
    label: 'Walk cycle',
    commands: [
      {
        op: 'create',
        node: {
          id: 'walk',
          name: 'Walking stag',
          living: { kind: 'model', options: { assetId, clip: 0, scale: 0.35 } },
        },
      },
    ],
  })
  const { jobId } = await call('project_export', { ...stamp(placed), action: 'start', format: 'project' })
  await expect
    .poll(async () => (await call('project_export', { ...stamp(placed), jobId, action: 'status' })).status)
    .toBe('complete')
  // A later original must never leak into a completed job's provenance.
  const revised = await call('asset_import', { ...stamp(placed), action: 'catalog', candidate: 'Deer' })
  const old = await call('project_export', { ...stamp(revised), jobId, action: 'review' })
  expect(old.stale).toBe(true)
  const modal = page.getByRole('dialog', { name: 'Export' })
  const panel = modal.getByRole('region', { name: 'Delivery rights' })
  await expect(panel).toContainText('Private backup only')
  await expect(panel).toContainText('2 included')
  await page.screenshot({ path: info.outputPath('private-review.png') })
  async function save(name) {
    const download = page.waitForEvent('download')
    await button(modal, name).click()
    const item = await download
    const dest = info.outputPath(item.suggestedFilename())
    await item.saveAs(dest)
    return dest
  }
  const manifest = JSON.parse(await readFile(await save('Provenance'), 'utf8'))
  expect(manifest.assets).toHaveLength(2)
  expect(manifest.issues.some((i) => i.severity === 'block')).toBe(true)
  expect(await readFile(await save('Credits'), 'utf8')).toContain('Quaternius')
  const project = await save('Download')
  const fresh = await browser.newContext({ reducedMotion: 'reduce' })
  const url = new URL('?new=1', page.url())
  const requests = []
  try {
    // Simulate an installed local distribution. Serve only static application
    // code and fonts through the harness, never catalogue originals or examples.
    await fresh.route(/^https?:/, async (route) => {
      const src = new URL(route.request().url())
      if (
        src.origin !== url.origin ||
        !src.pathname.startsWith(new URL('.', url).pathname) ||
        /\.(glb|gltf|kinetic|json)$/i.test(src.pathname) ||
        /\/(living|examples)\//.test(src.pathname)
      ) {
        requests.push(src.pathname)
        return route.abort()
      }
      return route.fulfill({ response: await fresh.request.get(src.href) })
    })
    await fresh.setOffline(true)
    const reader = await fresh.newPage()
    reader.on('pageerror', (e) => errors.push(e.message))
    const clean = await open(reader, url.href)
    expect((await clean.inspect('assets')).assets.total).toBe(0)
    const pick = reader.waitForEvent('filechooser')
    await choose(reader, 'File and projects', 'Import project file')
    await (await pick).setFiles(project)
    await expect.poll(async () => (await clean.inspect('assets')).assets.total, { timeout: 30000 }).toBe(2)
    const reopened = await clean.call('studio_describe')
    expect(reopened.projectId).not.toEqual(placed.projectId)
    expect(reopened.nodes).toBe(1)
    const first = await clean.inspect('assets', { assetId, deep: true })
    expect(first.asset.hash).toEqual(assets.find((a) => a.id === assetId).hash)
    const result = await reader.webmcp.callTool('scene_capture', {
      times: [0.12, 0.44],
      columns: 2,
      width: 320,
      height: 240,
      views: ['right'],
      labels: false,
      inline: true,
    })
    expect(result.ok, JSON.stringify(result).slice(0, 350)).not.toBe(false)
    const image = PNG.sync.read(Buffer.from(result.content.find((c) => c.type === 'image').data, 'base64'))
    expect(image.width).toBe(640)
    let changed = 0
    for (let y = 0; y < 240; y++)
      for (let x = 0; x < 320; x++) {
        const offset = (y * 640 + x) * 4
        if (Math.abs(image.data[offset] - image.data[offset + 320 * 4]) > 10) changed++
      }
    expect(changed).toBeGreaterThan(100)
    expect(requests).toEqual([])
    expect(errors).toEqual([])
  } finally {
    await fresh.close()
  }
})
