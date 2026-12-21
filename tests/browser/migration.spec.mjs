import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { button, choose, download, go } from './ui.mjs'

const database = 'kinetic-projects-v1'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const inspect = (page, args = {}) => page.webmcp.callTool('scene_inspect', args)
const ready = (page) => expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 45000 })

async function apply(page, label, ...commands) {
  const { projectId, revision } = await inspect(page)
  const result = await page.webmcp.callTool('scene_apply', { projectId, revision, label, commands })
  expect(result).toMatchObject({ ok: true })
  await ready(page)
  return result
}

async function checkpoint(page) {
  await button(page, 'Saved locally · Save checkpoint').click()
  await expect(page.getByText('Saved a local checkpoint')).toBeVisible()
  await ready(page)
}

async function fileImport(page, file) {
  const picker = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await picker).setFiles(file)
}

async function waitForProject(page, name) {
  await expect(page.getByTitle('Rename project')).toHaveText(name, { timeout: 100000 })
  await ready(page)
}

// Seed only the public legacy IndexedDB layout before the application
// loads. All opens, edits, saves, recovery and exports use the real app.
async function installV1(page, record) {
  await page.goto('./kinetic.svg')
  await page.evaluate(
    ({ database, record }) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open(database, 1)
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('projects', { keyPath: 'id' })
          store.createIndex('byTime', 'updated')
          store.put(record)
        }
        request.onsuccess = () => {
          request.result.close()
          resolve()
        }
        request.onerror = () => reject(request.error)
      }),
    { database, record },
  )
}

async function stored(page, id) {
  return page.evaluate(
    ({ database, id }) =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open(database)
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const db = opening.result
          const request = id
            ? db.transaction('projects').objectStore('projects').get(id)
            : db.transaction('images').objectStore('images').getAllKeys()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
          db.close()
        }
      }),
    { database, id },
  )
}

function unpack(bytes) {
  if (bytes.subarray(0, 8).toString() !== 'KINETIC\0') return JSON.parse(bytes.toString())
  expect(bytes.readUInt32LE(8)).toBe(1)
  let offset = 16 + bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.toString('utf8', 16, offset))
  for (const { hash, size } of doc.assets) {
    expect(digest(bytes.subarray(offset, offset + size))).toBe(hash)
    offset += size
  }
  expect(offset).toBe(bytes.length)
  return doc
}

// A newer reader may insert defaults. Compare every authored property and
// every array position by digest, including all source and simulation data.
function authored(live, reference) {
  if (Array.isArray(reference)) {
    if (!Array.isArray(live) || live.length !== reference.length) return undefined
    return reference.map((row, i) => authored(live[i], row))
  }
  if (reference && typeof reference === 'object')
    return Object.fromEntries(
      Object.keys(reference).map((key) => [key, authored(live?.[key], reference[key])]),
    )
  return live
}
function preserved(actual, original) {
  const { id, revision, name, version, ...fields } = original
  for (const [key, value] of Object.entries(fields)) {
    expect(digest(JSON.stringify(authored(actual[key], value)) ?? 'missing'), key).toBe(
      digest(JSON.stringify(value)),
    )
  }
}

test('Viewing and reopening historical Cobalt leaves every stored byte and token intact', async ({
  page,
}, info) => {
  const raw = await readFile(new URL('../../docs/examples/Cobalt.kinetic.json', import.meta.url), 'utf8')
  const original = JSON.parse(raw)
  expect(original.version).toBe(1)
  const row = {
    text: raw,
    id: original.id,
    name: original.name,
    updated: 123456,
    token: 'legacy',
    backup: raw,
    checkpoint: raw,
  }
  await installV1(page, row)
  await go(page, './')
  await waitForProject(page, original.name)
  const { projectId, revision } = await inspect(page)
  expect(projectId).toBe(original.id)
  await apply(page, 'Look at the carrier', { op: 'select', ids: ['carrier'] })
  await page.webmcp.callTool('camera_control', { projectId, revision, action: 'frame', ids: ['carrier'] })
  await choose(page, 'File and projects', 'Open project')
  await button(page.getByRole('dialog'), original.name).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await ready(page)
  expect(await stored(page, original.id)).toEqual(row)
  await page.reload()
  await waitForProject(page, original.name)
  expect(await stored(page, original.id)).toEqual(row)
  await apply(page, 'Bookmark the original lens', {
    op: 'bookmark',
    bookmark: { id: 'wide', name: 'Wide', camera: original.camera },
  })
  await checkpoint(page)
  await apply(page, 'Change timing', { op: 'timeline', patch: { fps: 48 } })
  await checkpoint(page)
  const changed = await stored(page, original.id)
  expect(changed.original).toEqual(raw)
  expect(JSON.parse(changed.text)).toMatchObject({ id: original.id, version: 4, timeline: { fps: 48 } })
  await choose(page, 'File and projects', 'Open project')
  await expect(button(page, 'Original')).toBeVisible()
  await page.screenshot({ path: info.outputPath('original.png') })
  await button(page, 'Original').click()
  await waitForProject(page, original.name + ' · Recovered')
  const copy = await inspect(page)
  expect(copy.projectId).not.toBe(projectId)
  const recovered = JSON.parse((await stored(page, copy.projectId)).text)
  expect(recovered.version).toBe(2)
  preserved(recovered, original)
  expect(await stored(page, original.id)).toEqual(changed)
  const recoveredIds = new Set([projectId, copy.projectId])
  for (const [kind, fps] of [
    ['Previous', original.timeline.fps],
    ['Checkpoint', 48],
  ]) {
    await choose(page, 'File and projects', 'Open project')
    const owner = page.locator('.project').filter({ has: button(page, original.name) })
    await button(owner, kind).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await ready(page)
    const { projectId: id } = await inspect(page)
    expect(recoveredIds.has(id)).toBe(false)
    recoveredIds.add(id)
    expect(JSON.parse((await stored(page, id)).text)).toMatchObject({
      version: 4,
      bookmarks: [{ id: 'wide' }],
      timeline: { fps },
    })
    expect(await stored(page, original.id)).toEqual(changed)
  }
})

async function roundTrip(page, context, info, original) {
  const first = await inspect(page)
  const id = first.projectId
  await checkpoint(page)
  const url = page.url()
  const before = await stored(page, id)
  await page.close()
  const again = await context.newPage()
  try {
    await again.goto(url)
    await waitForProject(again, original.name)
    const current = await inspect(again)
    expect(current).toMatchObject({ projectId: id, revision: first.revision })
    expect((await stored(again, id)).token).toBe(before.token)
    const output = await download(again, info, /^Project/)
    const scene = unpack(output.bytes)
    expect(scene.id).toBe(id)
    preserved(scene, original)
    const serialized =
      output.bytes.subarray(0, 8).toString() === 'KINETIC\0'
        ? output.bytes.subarray(16, 16 + output.bytes.readUInt32LE(12))
        : output.bytes
    expect(digest(serialized)).toBe(digest(before.text))
    await fileImport(again, output.dest)
    await expect.poll(async () => (await inspect(again)).projectId, { timeout: 100000 }).not.toBe(id)
    await ready(again)
    const second = await inspect(again)
    expect(second.revision).toBe(0)
    const restored = JSON.parse((await stored(again, second.projectId)).text)
    preserved(restored, scene)
    expect(restored.name).toBe(scene.name)
    expect(restored.version).toBe(scene.version)
    expect((await stored(again, id)).token).toBe(before.token)
    return { scene, hashes: await stored(again), before }
  } finally {
    await again.close()
  }
}

test('Current procedural surfaces and shots survive save, close, reopen and portable import', async ({
  page,
  context,
}, info) => {
  await go(page)
  const material = {
    color: '#326692',
    metalness: 0.1,
    roughness: 0.48,
    procedural: {
      kind: 'paintedSteel',
      resolution: 128,
      seed: 1729,
      weather: { style: 'service', dust: 0.36, age: 0.51 },
    },
  }
  const camera = { position: [110, -155, 110], target: [0, 0, 0], fov: 36, projection: 'perspective' }
  const shot = {
    id: 'inspection',
    name: 'Inspection',
    start: 0,
    end: 4,
    transition: 'smooth',
    from: camera,
    to: { ...camera, fov: 30 },
  }
  await apply(
    page,
    'Finish the inspection stand',
    { op: 'rename', name: 'Inspection stand' },
    { op: 'material', id: 'blue', material },
    {
      op: 'create',
      node: {
        id: 'base',
        name: 'Pedestal',
        materialId: 'blue',
        geometry: { kind: 'box', width: 80, depth: 50, height: 12 },
      },
    },
    {
      op: 'create',
      node: { id: 'top', name: 'Table', materialId: 'blue', sourceId: 'base', position: [0, 0, 35] },
    },
    { op: 'shot', shot },
  )
  const source = JSON.parse((await stored(page, (await inspect(page)).projectId)).text)
  expect(source.version).toBe(4)
  expect(source.assets ?? []).toEqual([])
  expect(source.shots).toEqual([shot])
  expect(source.materials).toEqual([{ shared: 'blue', ...material }])
  const { hashes } = await roundTrip(page, context, info, source)
  expect(hashes).toEqual([])
})

test('Packaged Aria preserves its original image, motion and sound while sharing one durable blob', async ({
  page,
  context,
}, info) => {
  test.setTimeout(300000)
  const bytes = await readFile(new URL('../../public/examples/aria.kinetic', import.meta.url))
  const original = unpack(bytes)
  await go(page)
  await fileImport(page, { name: 'aria.kinetic', mimeType: 'application/octet-stream', buffer: bytes })
  await waitForProject(page, original.name)
  const { scene, hashes } = await roundTrip(page, context, info, original)
  expect(scene.version).toBe(original.version)
  expect(hashes).toEqual(original.assets.map((a) => a.hash).sort())
})

// A private reference is supplied at verification time. Neither source
// projects nor generated downloads are part of the repository fixture.
if (process.env.KINETIC_22_PROJECT || process.env.KINETIC_22_SHA256) {
  test('Hash-checked 2.2 reference survives import, a v4 edit and two load paths', async ({
    page,
    context,
  }, info) => {
    test.setTimeout(600000)
    const input = process.env.KINETIC_22_PROJECT
    const expected = process.env.KINETIC_22_SHA256?.toLowerCase()
    expect(input).toBeTruthy()
    expect(expected).toMatch(/^[a-f0-9]{64}$/)
    const bytes = await readFile(input)
    expect(digest(bytes)).toBe(expected)
    const original = unpack(bytes)
    expect(original.version).toBe(3)
    await go(page)
    await fileImport(page, input)
    await waitForProject(page, original.name)
    const first = await inspect(page)
    expect(first.projectId).not.toBe(original.id)
    expect(first.revision).toBe(0)
    const imported = await stored(page, first.projectId)
    preserved(JSON.parse(imported.text), original)
    const bookmark = { id: 'reference-lens', name: 'Opening lens', camera: original.camera }
    await apply(page, 'Keep original framing', { op: 'bookmark', bookmark })
    const { scene, before } = await roundTrip(page, context, info, original)
    expect(scene.version).toBe(4)
    expect(scene.bookmarks).toEqual([bookmark])
    expect(digest(before.original)).toBe(digest(imported.text))
    expect(digest(await readFile(input))).toBe(expected)
    console.log(
      JSON.stringify({
        reference: expected,
        format: original.version,
        revision: original.revision,
        nodes: scene.nodes.length,
        motions: scene.motions.length,
        materials: scene.materials.length,
        soundSources: scene.sound?.sources.length,
        duration: scene.timeline.duration,
        migrated: scene.version,
        retainedOriginal: true,
      }),
    )
  })
}

test('Reject partial, malformed and unsupported imports before altering the live project or storage', async ({
  page,
}) => {
  test.setTimeout(180000)
  await go(page)
  await apply(page, 'Keep this part', {
    op: 'create',
    node: { id: 'part', name: 'Existing part', geometry: { kind: 'sphere', radius: 8 } },
  })
  const { projectId, revision } = await inspect(page)
  const record = await stored(page, projectId)
  const doc = JSON.parse(record.text)
  const image = await page.screenshot({ clip: { x: 4, y: 4, width: 7, height: 5 } })
  const asset = {
    id: 'film',
    name: 'Small image',
    width: 7,
    height: 5,
    size: image.length,
    mime: 'image/png',
    hash: digest(image),
  }
  const pack = (a) => {
    const json = Buffer.from(JSON.stringify({ ...doc, assets: [a] }))
    const header = Buffer.alloc(16)
    header.write('KINETIC\0')
    header.writeUInt32LE(1, 8)
    header.writeUInt32LE(json.length, 12)
    return Buffer.concat([header, json, image])
  }
  async function rejected(input, reason) {
    const binary = Buffer.isBuffer(input)
    await fileImport(page, {
      name: binary ? 'bad.kinetic' : 'bad.kinetic.json',
      mimeType: binary ? 'application/octet-stream' : 'application/json',
      buffer: binary ? input : Buffer.from(JSON.stringify(input)),
    })
    const message = page.locator('.toast.error[role=status]')
    await expect(message).toHaveText(reason, { timeout: 35000 })
    await message.click()
    expect(await inspect(page)).toMatchObject({ projectId, revision })
    expect(await stored(page, projectId)).toEqual(record)
    expect(await stored(page)).toEqual([])
  }
  await rejected({ ...doc, version: 99 }, /unsupported kinetic project version 99/i)
  await rejected({ ...doc, unknownControls: {} }, /unknownControls/)
  await rejected({ ...doc, nodes: undefined }, /nodes/i)
  await rejected({ ...doc, assets: [asset] }, /asset references without their data/i)
  await rejected(
    {
      ...doc,
      nodes: [
        {
          ...doc.nodes[0],
          material: { color: '#838381', roughness: 0.7, metalness: 0.1, maps: { baseColor: 'missing' } },
        },
      ],
    },
    /missing image/i,
  )
  await rejected(pack(asset).subarray(0, -1), /ends before/i)
  await rejected(pack({ ...asset, hash: '0'.repeat(64) }), /hash mismatch/i)
  await rejected(
    { ...doc, nodes: [{ ...doc.nodes[0], geometry: { kind: 'source', source: 'box(10,' } }] },
    /parse|box|unexpected|expected|syntax|source|expression/i,
  )
})

test('Interrupt recovery recognizes old key order and retains a draft until its bytes are available', async ({
  page,
}) => {
  await go(page)
  const { projectId } = await inspect(page)
  const row = await stored(page, projectId)
  const base = JSON.parse(row.text)
  const pending = () => page.evaluate(() => sessionStorage.getItem('kinetic.recovery'))
  const interrupt = async (draft) => {
    await page.evaluate((text) => sessionStorage.setItem('kinetic.recovery', text), JSON.stringify(draft))
    await page.reload()
  }
  await interrupt(Object.fromEntries(Object.entries(base).reverse()))
  await waitForProject(page, base.name)
  expect(await pending()).toBeNull()
  expect(await stored(page, projectId)).toEqual(row)
  const broken = {
    ...base,
    assets: [
      {
        id: 'dial',
        name: 'Missing original',
        width: 4,
        height: 3,
        size: 5,
        mime: 'image/png',
        hash: '1'.repeat(64),
      },
    ],
  }
  await interrupt(broken)
  await waitForProject(page, base.name)
  await expect(page.locator('.toast.error[role=status]')).toContainText('Missing saved bytes')
  expect(await pending()).toBe(JSON.stringify(broken))
  await checkpoint(page)
  expect(await pending()).toBe(JSON.stringify(broken))
  const checkpointed = await stored(page, projectId)
  await interrupt({ ...base, name: 'Draft', revision: base.revision + 1 })
  await waitForProject(page, 'Draft · Recovered')
  expect(await pending()).toBeNull()
  expect((await inspect(page)).projectId).not.toBe(projectId)
  expect(await stored(page, projectId)).toEqual(checkpointed)
})
