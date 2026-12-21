import { test, expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { go, button, field, setNumber } from './ui.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
test.use({
  viewport: { width: 1480, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
const out = process.env.INSPECT_PROOF
const stamp = ({ projectId, revision }) => ({ projectId, revision })
const proof = async (name, data) => {
  if (!out) return
  await mkdir(out, { recursive: true })
  await writeFile(out + '/' + name, data)
}
const shoot = async (page, name, args) => {
  const reply = await page.webmcp.callTool('scene_capture', { inline: true, ...args })
  expect(reply.content, JSON.stringify(reply).slice(0, 800)).toBeDefined()
  const info = JSON.parse(reply.content.find((c) => c.type === 'text').text)
  const bytes = Buffer.from(reply.content.find((c) => c.type === 'image').data, 'base64')
  await proof(name + '.png', bytes)
  await proof(name + '.json', JSON.stringify(info, null, 2))
  const { data, width, height } = PNG.sync.read(bytes)
  expect([width, height]).toEqual([info.width, info.height])
  const pixels = new Map()
  for (let i = 0; i < data.length; i += 4) {
    const rgb = data.readUInt32BE(i) >>> 8
    pixels.set(rgb, (pixels.get(rgb) ?? 0) + 1)
  }
  expect(pixels.size).toBeGreaterThan(30)
  return { info, data, digest: createHash('sha256').update(data).digest('hex'), pixels }
}

test('isolation, sections, fixed lenses and diagnostic modes leave playback and the cached beauty render intact', async ({
  page,
}) => {
  test.setTimeout(110000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 240))
  })
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page, './?example=foundry')
  const s = stamp(await call('studio_describe'))
  const sel = await call('scene_apply', { ...s, commands: [{ op: 'select', ids: ['focus'] }] })
  expect(sel).toMatchObject({ ok: true })
  await call('timeline_control', { ...stamp(sel), time: 1, playing: true })
  const initial = await call('scene_inspect')
  const first = await call('scene_capture', { time: 0 })
  const base = {
    view: 'iso',
    time: 4.7,
    width: 846,
    height: 610,
    labels: true,
    inspection: { ids: ['optics'] },
  }
  const j = await call('scene_capture', { ...base, inline: true, estimate: true })
  expect(j).toMatchObject({ workload: { feasible: true, cells: 1, pixels: 846 * 610 }, preview: false })
  const a = await shoot(page, 'shaded', base)
  const warm = await shoot(page, 'warm', base)
  const different = new Set([a.digest])
  for (const mode of ['shadedWire', 'wireframe', 'normals', 'materials', 'clay']) {
    const b = await shoot(page, mode, { ...base, inspection: { ...base.inspection, mode } })
    expect(b.info.cells[0].camera).toEqual(a.info.cells[0].camera)
    expect(b.info.inspection.mode).toBe(mode)
    if (mode === 'materials') {
      const matched = b.info.inspection.materials.filter(
        (m) => b.pixels.get(parseInt(m.color.slice(1), 16)) > 500,
      )
      expect(matched.length).toBeGreaterThan(4)
    }
    different.add(b.digest)
  }
  const clipped = await shoot(page, 'section', {
    ...base,
    inspection: { ids: ['optics'], mode: 'clay', section: { normal: [-1, 0, 0], offsetMm: 34 } },
  })
  different.add(clipped.digest)
  expect(different.size).toBe(7)
  const after = await shoot(page, 'repeated', base)
  const linked = await shoot(page, 'linked', {
    ...base,
    view: 'front',
    inspection: { ids: ['blade3'], scope: 'linked' },
  })
  expect(linked.info.inspection.focus.count).toBe(8)
  const driven = await shoot(page, 'driven', {
    width: 400,
    height: 310,
    views: ['front', 'iso'],
    times: [4, 5.35, 6.65],
    inspection: {
      ids: 'selection',
      scope: 'driven',
      mode: 'highlight',
      context: 'ghost',
      ghostOpacity: 0.045,
    },
  })
  const { cells, inspection, replay } = driven.info
  expect(inspection.focus.ids).toEqual(expect.arrayContaining(['blade0', 'blade7', 'barrel']))
  expect(cells[4].camera).toEqual(cells[0].camera)
  expect(cells[5].camera).toEqual(cells[1].camera)
  const copy = await shoot(page, 'replay', {
    ...replay,
    inspection: { ids: ['focus'], scope: 'driven', mode: 'highlight', context: 'ghost', ghostOpacity: 0.045 },
    labels: false,
  })
  expect(copy.info.cells.map((c) => c.camera)).toEqual(cells.map((c) => c.camera))
  await shoot(page, 'peers', {
    ...base,
    view: 'front',
    inspection: {
      mode: 'clearance',
      ids: ['blade0'],
      peers: ['blade1'],
      context: 'ghost',
      ghostOpacity: 0.036,
    },
  })
  expect(await call('scene_capture', { inline: true, inspection: { ids: ['wrongID'] } })).toMatchObject({
    ok: false,
    code: 'not_found',
  })
  expect(
    await call('scene_capture', { inline: true, inspection: { ids: ['barrel'], peers: ['focus'] } }),
  ).toMatchObject({ ok: false, code: 'invalid' })
  const final = await call('scene_inspect')
  expect(final.timeline.playing).toBe(true)
  expect(final.timeline.time).not.toBe(initial.timeline.time)
  for (const key of ['projectId', 'revision', 'selection', 'selectionRevision', 'lighting'])
    expect(final[key]).toEqual(initial[key])
  expect((await call('scene_capture', { time: 0 })).camera).toEqual(first.camera)
  expect(errors).toEqual([])
  // Even back-to-back renders can round the last bit differently under
  // refractive glass. Enforce both a per-channel and a global error limit.
  for (const photo of [warm, after]) {
    expect(photo.info).toEqual(a.info)
    let max = 0,
      sum = 0
    for (let k = 0; k < a.data.length; k++) {
      const e = Math.abs(photo.data[k] - a.data[k])
      max = Math.max(max, e)
      sum += e
    }
    expect(max).toBeLessThanOrEqual(1)
    expect(sum / a.data.length).toBeLessThan(0.001)
  }
  const idCopy = await shoot(page, 'materialRepeat', {
    ...base,
    inspection: { ...base.inspection, mode: 'materials' },
  })
  expect(different.has(idCopy.digest)).toBe(true)
  expect(replay.stage).toBeDefined()
})
