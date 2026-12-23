import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, choose, go } from './ui.mjs'

// The folder picker belongs to the browser and cannot be automated. Hand the
// page a real directory handle from its private file system instead.
const pickFolder = () => {
  window.showDirectoryPicker = async () => {
    const root = await navigator.storage.getDirectory()
    return root.getDirectoryHandle('output', { create: true })
  }
}
const files = (page) =>
  page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const rows = {}
    for await (const [name, handle] of (await root.getDirectoryHandle('output')).entries()) {
      const file = await handle.getFile()
      const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
      rows[name] = {
        size: file.size,
        magic: String.fromCharCode(...head),
        text: /json$/.test(name) ? await file.text() : '',
      }
    }
    return rows
  })

test('An agent saves, imports and starts the next asset with no dialog until the owner stops it', async ({
  page,
}) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(pickFolder)
  const wolf = await readFile('public/living/Wolf.glb')
  const walnut = await readFile('public/textures/walnut.png')
  const cors = { 'access-control-allow-origin': '*' }
  const requested = []
  let crate
  await page.route(/https:\/\/[a-z]+\.example\//, (route) => {
    const url = new URL(route.request().url())
    requested.push(url.href)
    if (url.pathname === '/moved.glb')
      return route.fulfill({ status: 302, headers: { ...cors, location: 'https://other.example/x.glb' } })
    if (url.pathname === '/page.glb')
      return route.fulfill({ body: '<html></html>', contentType: 'text/html', headers: cors })
    if (url.pathname === '/closed.png')
      return route.fulfill({
        body: walnut,
        contentType: 'image/png',
        headers: { 'access-control-allow-origin': 'https://nobody.example' },
      })
    if (url.pathname === '/walnut.png')
      return route.fulfill({ body: walnut, contentType: 'image/png', headers: cors })
    if (url.pathname === '/crate.glb')
      return route.fulfill({ body: crate, contentType: 'model/gltf-binary', headers: cors })
    return route.fulfill({ body: wolf, contentType: 'model/gltf-binary', headers: cors })
  })
  await go(page)
  let stamp
  const call = async (name, args = {}) => {
    const r = await page.webmcp.callTool(name, args)
    if (r.projectId) stamp = { projectId: r.projectId, revision: r.revision }
    return r
  }
  const write = (name, args) => call(name, { ...stamp, ...args })
  await call('scene_inspect', { detail: 'summary' })
  const box = {
    op: 'create',
    node: { id: 'crate', name: 'Crate', geometry: { kind: 'box', width: 9, depth: 9, height: 9 } },
  }
  expect((await write('scene_apply', { commands: [box] })).ok).toBe(true)
  const finish = async (format) => {
    const job = await write('project_export', { action: 'start', format })
    expect(job.ok, JSON.stringify(job)).toBe(true)
    await expect
      .poll(async () => (await write('project_export', { action: 'status', jobId: job.jobId })).status)
      .toBe('complete')
    return job.jobId
  }
  const early = await finish('glb')

  // Nothing is permitted before the owner starts a session.
  for (const [name, args] of [
    ['project_export', { action: 'save', jobId: early }],
    ['asset_import', { action: 'url', media: 'model', url: 'https://assets.example/wolf.glb' }],
    ['project_session', { action: 'next', name: 'Barrel' }],
  ])
    expect(await write(name, args)).toMatchObject({ ok: false, code: 'permission' })
  expect(requested).toEqual([])

  await choose(page, 'File and projects', 'Unattended session')
  const dialog = page.getByRole('dialog')
  await expect(button(dialog, 'Start session')).toBeDisabled()
  await button(dialog, 'Choose folder…').click()
  await expect(dialog.getByText('output')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Permitted import sites' }).fill('assets.example')
  await button(dialog, 'Start session').click()
  await expect(dialog).toHaveCount(0)
  expect((await call('project_session')).session).toMatchObject({ active: true, sites: ['assets.example'] })
  expect((await call('studio_describe')).unattendedSession.active).toBe(true)

  // A dialog with nobody present must not stop the run.
  for (const [name, args] of [
    ['project_export', { format: 'glb' }],
    ['asset_import', { action: 'choose' }],
  ])
    expect(await write(name, args)).toMatchObject({ ok: false, code: 'conflict' })

  const model = await finish('glb')
  expect(await write('project_session', { action: 'next', name: 'Barrel' })).toMatchObject({
    ok: false,
    code: 'conflict',
    details: { jobIds: [model] },
  })
  const saved = await write('project_export', { action: 'save', jobId: model, name: 'crate' })
  expect(saved).toMatchObject({ ok: true, saved: 'crate.glb' })
  expect(await write('project_export', { action: 'save', jobId: model, name: 'crate' })).toMatchObject({
    repeated: true,
    saved: 'crate.glb',
  })
  const second = await write('project_export', { action: 'save', jobId: await finish('glb'), name: 'crate' })
  expect(second.saved).toBe('crate 2.glb')
  const first = stamp
  const project = await write('project_export', { action: 'save', format: 'project', name: 'crate' })
  expect(project).toMatchObject({ ok: true, saved: 'crate.kinetic.json' })
  const next = await write('project_session', { action: 'next', name: 'Barrel' })
  expect(next).toMatchObject({ ok: true, opened: 'Barrel', previous: { projectId: first.projectId } })
  expect(next.projectId).not.toBe(first.projectId)
  expect((await call('scene_inspect', { detail: 'summary' })).name).toBe('Barrel')

  const load = (file, extra) =>
    write('asset_import', { action: 'url', url: 'https://assets.example/' + file, ...extra })
  expect(
    await write('asset_import', { action: 'url', media: 'model', url: 'https://other.example/wolf.glb' }),
  ).toMatchObject({ ok: false, code: 'permission' })
  expect(await load('moved.glb', { media: 'model' })).toMatchObject({ ok: false })
  expect(requested.some((u) => u.includes('other.example'))).toBe(false)
  expect((await load('page.glb', { media: 'model' })).message).toMatch(/web page/)
  expect((await load('closed.png')).message).toMatch(/CORS/)
  const source = { license: 'CC0-1.0', evidence: 'https://assets.example/licence', creator: 'A. Maker' }
  expect((await load('walnut.png', { source: { license: 'CC0-1.0' } })).message).toMatch(/evidence/)
  const image = await load('walnut.png?token=secret', { source, name: 'Walnut' })
  expect(image).toMatchObject({ ok: true, url: 'https://assets.example/walnut.png', license: 'CC0-1.0' })
  // The same bytes with another declaration keep both credits.
  const credit = {
    license: 'CC-BY-4.0',
    evidence: 'https://assets.example/by',
    creator: 'B. Maker',
    attribution: 'Walnut by B. Maker',
  }
  expect(await load('walnut.png', { source: credit })).toMatchObject({ ok: true, reused: 1 })
  const rights = await call('scene_inspect', { detail: 'rights', delivery: 'project' })
  expect(JSON.stringify(rights)).toContain('A. Maker')
  expect(JSON.stringify(rights)).toContain('B. Maker')
  const wolfImport = await load('wolf.glb', { media: 'model', source })
  expect(wolfImport.ok, JSON.stringify(wolfImport)).toBe(true)

  // The declared licence decides whether an outside model can leave in a game file.
  crate = Buffer.from(
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const folder = await root.getDirectoryHandle('output')
      const file = await (await folder.getFileHandle('crate.glb')).getFile()
      return Array.from(new Uint8Array(await file.arrayBuffer()))
    }),
  )
  const plain = await load('crate.glb', { media: 'model' })
  expect(plain.ok, JSON.stringify(plain)).toBe(true)
  const place = {
    op: 'create',
    node: { id: 'found', name: 'Found', living: { kind: 'model', options: { assetId: plain.assets[0].id } } },
  }
  expect((await write('scene_apply', { commands: [place] })).ok).toBe(true)
  const blocked = await write('project_export', { action: 'estimate', format: 'glb' })
  expect(blocked.estimate.feasible).toBe(false)
  expect(blocked.estimate.blockers.join()).toMatch(/permission for model delivery/)
  // A later label does not clear the earlier unknown declaration.
  expect((await load('crate.glb', { media: 'model', source })).reused).toBe(1)
  expect((await write('project_export', { action: 'estimate', format: 'glb' })).estimate.feasible).toBe(false)

  expect(await write('project_session', { action: 'next', name: 'Declared' })).toMatchObject({ ok: true })
  const declared = await load('crate.glb', { media: 'model', source })
  place.node.living.options.assetId = declared.assets[0].id
  expect((await write('scene_apply', { commands: [place] })).ok).toBe(true)
  expect((await write('project_export', { action: 'estimate', format: 'glb' })).estimate.feasible).toBe(true)

  await button(page, 'Stop session').click()
  await expect(button(page, 'Stop session')).toHaveCount(0)
  expect(await load('wolf.glb', { media: 'model' })).toMatchObject({ ok: false, code: 'permission' })
  await expect
    .poll(async () => {
      const [, log] = Object.entries(await files(page)).find(([name]) => /^kinetic-session/.test(name))
      return JSON.parse(log.text).ended?.reason
    })
    .toBe('Stopped by the owner.')
  const output = await files(page)
  expect(output['crate.glb']).toMatchObject({ magic: 'glTF', size: saved.bytes })
  expect(
    Object.keys(output)
      .filter((n) => !/^kinetic-session/.test(n))
      .sort(),
  ).toEqual(['crate 2.glb', 'crate.glb', 'crate.kinetic.json'])
  const log = JSON.parse(Object.values(output).find((f) => f.text.includes('"entries"')).text)
  expect(log.entries.map((e) => e.kind).join(' ')).toBe(
    'save save save project import import import import import project import',
  )
  expect(JSON.stringify(log)).not.toContain('secret')
  expect(errors).toEqual([])
})

test('Missing named actions and the walnut licence are visible before delivery', async ({ page }) => {
  await go(page)
  await button(page.locator('footer'), 'Examples').click()
  await button(page, 'Game Ready · Gantry').click()
  await expect(page.getByRole('dialog', { name: 'Examples' })).toHaveCount(0)
  const { projectId, revision } = await page.webmcp.callTool('studio_describe')
  const warnings = async (options) => {
    const args = { projectId, revision, action: 'estimate', format: 'game' }
    const { estimate } = await page.webmcp.callTool('project_export', {
      ...args,
      options: { profile: 'bundle', ...options },
    })
    return estimate.warnings.join(' ')
  }
  expect(await warnings()).toMatch(/leaves out .*crane\.travel.*actionIds/)
  expect(await warnings({ actionIds: ['crane.travel'] })).not.toMatch(/leaves out/)
  const guide = JSON.stringify(await page.webmcp.callTool('studio_describe', { topic: 'materials' }))
  expect(guide).toMatch(/"walnut":"GPL-3\.0-or-later"/)
  await button(page, 'Materials & images (M)').click()
  const library = page.getByRole('dialog', { name: 'Materials & images' })
  await library.getByRole('button', { name: /walnut/i }).click()
  await expect(library.getByText('Black walnut adds an image under GPL-3.0-or-later')).toBeVisible()
  if (process.env.UNATTENDED_IMAGES) await page.screenshot({ path: '.test/library.png' })
})
