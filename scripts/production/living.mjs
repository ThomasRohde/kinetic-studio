// Public authoring and delivery surfaces only. Run against an isolated static build.
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { go, choose, button, setNumber } from '../../tests/browser/ui.mjs'
const root = resolve(process.env.OUT || '.test/living'),
  baseURL = process.env.STUDIO_URL || 'http://127.0.0.1:5326/kinetic-studio/'
const [title = 'operator', ...jobs] = process.argv.slice(2)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const file = (dir, name) => resolve(root, dir, title + '-' + name)
for (const dir of ['projects', 'logs', 'stills', 'models', 'films'])
  await mkdir(resolve(root, dir), { recursive: true })
const project = process.env.PROJECT || resolve(root, 'projects', title + '.kinetic.json')
const bytes = await readFile(project)
// Only read the timeline and bookmarks for arranging the renders. The
// original bytes still go through Studio's normal file picker and verifier.
const doc = JSON.parse(
  bytes.toString('ascii', 0, 8) === 'KINETIC\0'
    ? bytes.toString('utf8', 16, 16 + bytes.readUInt32LE(12))
    : bytes.toString('utf8'),
)
const context = await chromium.launchPersistentContext('', {
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
  baseURL,
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
})
const page = context.pages()[0]
const rec = {
  hash: hash(bytes),
  version: context.browser().version(),
  url: baseURL,
  files: [],
  errors: [],
  warnings: [],
  network: [],
}
const record = () => writeFile(file('logs', jobs.join('-') + '.json'), JSON.stringify(rec, null, 2))
const shot = (name) => page.screenshot({ path: file('stills', name + '.png') })
page.setDefaultTimeout(75000)
page.on('pageerror', (e) => rec.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') rec.errors.push(e.text().slice(0, 600))
  if (e.type() === 'warning' && rec.warnings.length < 15) rec.warnings.push(e.text().slice(0, 500))
})
await context.route(/^https?:/, (route) => {
  const url = route.request().url()
  if (!url.startsWith(baseURL)) {
    rec.network.push(url.split('?')[0])
    return route.abort()
  }
  if (process.env.STATIC) {
    const path = decodeURIComponent(url.slice(baseURL.length).split('?')[0]) || 'index.html'
    if (path.split(/[\\/]/).includes('..') || path.includes(':')) return route.abort()
    return route.fulfill({ path: resolve(process.env.STATIC, path) })
  }
  return route.continue()
})
const api = async (n, p = {}) => {
  const a = await page.webmcp.callTool(n, p)
  if (a.ok === false) throw Error(n + ' ' + JSON.stringify(a).slice(0, 1800))
  return a
}
let stamp
const get = async () => {
  const { projectId, revision, nodes, version, name } = await api('studio_describe')
  stamp = { projectId, revision }
  console.log(name, version, nodes, stamp)
  return { nodes, name, version, ...stamp }
}
const edit = async (label, commands) => {
  let a = await api('scene_apply', { ...stamp, label, commands })
  stamp.revision = a.revision
}
const capture = async (name, options) => {
  const res = await api('scene_capture', { inline: true, width: 960, height: 540, labels: false, ...options })
  const image = res.content?.find((b) => b.type === 'image')
  if (!image && res.preview === false && res.tip?.includes('smaller') && options.width > 330) {
    console.log('Preview exceeded the inline limit; repeating at a smaller size', name)
    return capture(name, {
      ...options,
      width: Math.floor(options.width * 0.73),
      height: Math.floor(options.height * 0.73),
    })
  }
  if (!image) throw Error(JSON.stringify(res).slice(-600))
  await writeFile(file('stills', name + '.png'), Buffer.from(image.data, 'base64'))
}
const seek = (time) => api('timeline_control', { ...stamp, playing: false, time })
const ask = (action, args) => api('project_export', { action, ...stamp, ...args })
const dialog = page.getByRole('dialog', { name: 'Export' })
const render = async (id, format, options, dir, name) => {
  const begin = performance.now()
  const row = { id, format, options, name }
  rec.files.push(row)
  const check = await ask('estimate', { format, options })
  row.estimate = check.estimate
  if (check.estimate?.feasible === false) throw Error(JSON.stringify(check.estimate).slice(0, 2000))
  const { jobId } = await ask('start', { format, options })
  if (!jobId) throw Error('Missing job ID')
  let poll = 0
  while (true) {
    const job = await ask('status', { jobId })
    const elapsed = Math.round(performance.now() - begin)
    if (job.status === 'complete') break
    if (job.status === 'failed' || job.status === 'cancelled') throw Error(JSON.stringify(job).slice(0, 2400))
    if (poll++ % 10 === 0) console.log(id, elapsed, job.stage, Math.round(job.progress * 100) + '%')
    if (elapsed > 3_600_000) throw Error('One hour job timeout')
    await delay(1100)
  }
  row.job = await ask('result', { jobId })
  expect(row.job.stale).toBe(false)
  await ask('review', { jobId })
  await dialog.waitFor()
  const pending = page.waitForEvent('download')
  await button(dialog, 'Download').click()
  const download = await pending
  const path = resolve(root, dir, name)
  await download.saveAs(path)
  row.suggested = download.suggestedFilename()
  row.wallMs = Math.round(performance.now() - begin)
  row.bytes = (await stat(path)).size
  row.sha256 = hash(await readFile(path))
  console.log(id, row.wallMs, row.bytes, row.suggested, row.sha256)
  await record()
  if (await dialog.isVisible()) await button(dialog, 'Done').click()
  await ask('release', { jobId })
}
try {
  await go(page)
  await page.webmcp.tools()
  const picking = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await picking).setFiles(project)
  await page
    .locator('.toast.error')
    .or(button(page, doc.name.replace(/\s+/g, ' ')))
    .first()
    .waitFor()
  if (await page.locator('.toast.error').isVisible())
    throw Error('Rejected ' + (await page.locator('.toast.error').innerText()))
  await page.locator('.saveState.saved').waitFor()
  rec.open = await get()
  expect(rec.open.nodes).toBe(doc.nodes.length)
  if (process.env.STATIC) await context.setOffline(true)
  const at = Number(process.env.AT ?? Math.min(14, doc.timeline.duration))
  await seek(at)
  for (const id of jobs) {
    if (id === 'fitting') {
      await button(page, 'Retarget motion').click()
      const pin = page.getByRole('checkbox', { name: 'Match palms and soles' })
      await pin.check()
      await setNumber(page, 'Right palm X', -70)
      await setNumber(page, 'Right palm Z', -147)
      await shot('fitting')
      await button(page, 'Apply retargeted motion').click()
      const equipment = page.getByRole('combobox', { name: 'Equipment' })
      await equipment.selectOption('valve')
      await expect(equipment).toHaveValue('valve')
      await button(page, 'Contact check').click()
      await button(page, 'Measure contacts').click()
      await expect(page.getByText('721 readings', { exact: false })).toBeVisible()
      await page.getByText('721 readings', { exact: false }).scrollIntoViewIfNeeded()
      await shot('distances')
      rec.tuned = (await api('scene_inspect', { detail: 'nodes' })).nodes.find((n) => n.id === 'testRig')
      expect(rec.tuned.living.mechanismId).toBe('valve')
      expect(rec.tuned.living.options.retarget.sockets.palm).toEqual([-70, 0, -147])
      await button(page, 'Restore source playback and release equipment').click()
      await expect(equipment).toHaveCount(0)
      await expect(button(page, 'Contact check')).toHaveCount(0)
      rec.released = (await api('scene_inspect', { detail: 'nodes' })).nodes.find((n) => n.id === 'testRig')
      expect(rec.released.living.mechanismId).toBeUndefined()
      await button(page, 'Undo (Ctrl Z)').click()
      await expect(equipment).toHaveValue('valve')
    } else if (id === 'calibrate' || id === 'markers') {
      const rig = doc.nodes.find((n) => n.id === 'testRig')
      const target = doc.nodes.find((n) => n.id === 'valve')
      const camera = {
        position: [2940, -410, 1800],
        target: [0, 218, 1560],
        projection: 'perspective',
        fov: 40,
      }
      const close = {
        position: [1020, -510, 2240],
        target: [153, 460, 1815],
        projection: 'perspective',
        fov: 27,
      }
      const pair = { times: [14, 21], columns: 2, width: 720, height: 405 }
      const measure = async (time, end) =>
        (
          await api('scene_inspect', {
            detail: 'living',
            ids: [rig.id],
            time,
            end,
            hz: 60,
          })
        ).items[0]
      if (id === 'calibrate') {
        rec.normalized = await measure(14)
        await capture('free', { ...pair, camera })
        const align = async (palm) => {
          const options = {
            ...rig.living.options,
            retarget: { ...rig.living.options.retarget, sockets: { palm } },
          }
          const living = { ...rig.living, mechanismId: target.id, options }
          await edit('Place calibrated palm marker', [{ op: 'update', id: rig.id, patch: { living } }])
        }
        await align([-38, 0, -95])
        await capture('center', { ...pair, camera: close })
        rec.center = await measure(14)
        await align([-70, 0, -147])
        await edit('Check when the machine moves outside reach', [
          { op: 'update', id: target.id, patch: { position: [0, 545, 0] } },
        ])
        rec.far = await measure(14, 15)
        expect(rec.far.range.worstMm).toBeGreaterThan(300)
        await edit('Bring the machine back into reach', [
          { op: 'update', id: target.id, patch: { position: [0, 0, 0] } },
        ])
      }
      rec.calibrated = await measure(0, 32)
      rec.endpoints = [await measure(14), await measure(21)]
      expect(rec.calibrated.range.samples).toBe(1921)
      expect(rec.calibrated.range.active).toBe(5306)
      expect(rec.calibrated.range.worstMm).toBeLessThan(5)
      expect(rec.calibrated.range.worstAngle).toBeLessThan(5)
      await capture('pinned', { ...pair, camera })
      await capture('tangent', { ...pair, camera: close })
      console.log(rec.calibrated.range)
      if (id === 'calibrate')
        await render('save', 'project', undefined, 'projects', title + '-contacts.kinetic')
    } else if (id === 'rig') {
      const ids = [process.env.ID || 'lin']
      const camera = process.env.MARK
        ? doc.bookmarks.find((b) => b.id === process.env.MARK).camera
        : undefined
      for (const mode of ['skeleton', 'weights', 'clay', 'highlight', 'shadedWire', 'normals']) {
        console.log('Inspecting', mode)
        await capture(mode, {
          time: at,
          camera,
          inspection: {
            ids,
            mode,
            context: 'ghost',
            ...(mode === 'weights' ? { bone: process.env.BONE || 'RightHand' } : {}),
          },
        })
      }
      await capture('slice', {
        time: at,
        camera,
        inspection: {
          ids,
          mode: 'clay',
          section: { normal: [1, 0, 0], offsetMm: Number(process.env.PLANE || 0) },
        },
      })
    } else if (id === 'surfaces') {
      const plans =
        title === 'operator'
          ? [
              { times: [4, 14, 24], ids: ['lin'], ground: {} },
              {
                times: [14, 21],
                surfaces: { lin: 'leather', wheel: 'wheel' },
                interference: { pairs: [['lin', 'wheel']], mode: 'mesh' },
              },
              {
                times: [14, 21],
                pose: 'setup',
                surfaces: { lin: 'leather', wheel: 'wheel' },
                interference: { pairs: [['lin', 'wheel']], mode: 'mesh' },
              },
              {
                times: [14, 21],
                surfaces: { lin: '@bones:hand', wheel: 'wheel' },
                interference: { pairs: [['lin', 'wheel']], mode: 'mesh' },
              },
            ]
          : title === 'field'
            ? [
                {
                  times: [10, 11, 11.1],
                  surfaces: { omar: 'leather', lift: 'load' },
                  interference: { pairs: [['omar', 'lift']], mode: 'mesh' },
                },
                {
                  times: [31, 33],
                  surfaces: { ivar: '@bones:hand', lift: 'load' },
                  interference: { pairs: [['ivar', 'lift']], mode: 'mesh' },
                },
              ]
            : [
                {
                  times: [7, 22],
                  surfaces: { herd: 'member-15', land: '@land' },
                  interference: { pairs: [['herd', 'land']], mode: 'mesh' },
                },
              ]
      rec.surfaces = []
      for (const query of plans) {
        const result = await api('scene_validate', query)
        console.log(
          'Spatial',
          result.spatial.living?.samples?.[0],
          JSON.stringify(
            result.spatial.interference?.findings?.slice(0, 1) ??
              result.spatial.samples.map((s) => s.ground?.[0]?.gap),
          ).slice(0, 390),
        )
        rec.surfaces.push({ query, result })
        const row = result.spatial.interference?.findings?.[0]
        if (row?.witness && !query.pose) {
          const { a, b } = row.witness
          await capture('witness-' + rec.surfaces.length, {
            time: row.time,
            width: 800,
            height: 450,
            inspection: {
              ids: [row.a],
              peers: [row.b],
              mode: 'clearance',
              context: 'ghost',
              witness: [a.point, b.point],
            },
          })
        }
        await record()
      }
    } else if (id === 'light') {
      const width = Number(process.env.WIDTH ?? 880)
      const times = (process.env.TIMES ?? String(at)).split(',').map(Number)
      let { lighting, climate } = doc
      for (const [name, patch, mist] of [
        ['standard', {}, climate.mist],
        [
          'without',
          { shadows: false, rendering: { ...lighting.rendering, occlusion: 0, contactShadows: 0 } },
          climate.mist,
        ],
        [
          'clear',
          {
            envIntensity: 0.34,
            intensity: 1.55,
            azimuth: 119,
            elevation: 44,
            rendering: { quality: 'high', occlusion: 0.86, contactShadows: 0.78 },
          },
          0.134,
        ],
        [
          'angle',
          {
            envIntensity: 0.25,
            intensity: 1.45,
            azimuth: 22,
            elevation: 29,
            rendering: { quality: 'high', occlusion: 0.86, contactShadows: 0.78 },
          },
          0.134,
        ],
      ]) {
        if (name !== 'standard')
          await edit('Lighting test ' + name, [
            { op: 'lighting', patch: { ...lighting, ...patch } },
            { op: 'climate', climate: { ...climate, mist } },
          ])
        for (const t of times)
          await capture('lighting-' + name + '-' + t, {
            width,
            height: Math.round((width * 9) / 16),
            time: t,
          })
        console.log('Lighting', name)
      }
    } else if (id === 'frames' || id === 'panels' || id === 'cuts') {
      const samples =
        id === 'panels'
          ? (doc.shots ?? []).map((s) => (s.start + s.end) / 2)
          : id === 'cuts'
            ? (doc.shots ?? []).flatMap((s) => [s.start, s.end - 1 / 24])
            : (process.env.TIMES ?? String(at)).split(',').map(Number)
      const batch = Number(process.env.SHEET ?? 3)
      const camera = process.env.MARK
        ? doc.bookmarks.find((b) => b.id === process.env.MARK).camera
        : undefined
      const cameras = process.env.CAMERAS ? JSON.parse(process.env.CAMERAS) : undefined
      for (let i = 0; i < samples.length; i += batch) {
        const width = Number(process.env.WIDTH ?? 512)
        const times = samples.slice(i, i + batch)
        let name = (process.env.LABEL ?? id) + (i ? '-' + (i / batch + 1) : '')
        await capture(name, {
          camera,
          cameras,
          width,
          height: Math.round((width * 9) / 16),
          columns: Math.min(Number(process.env.COLS ?? 3), times.length * (cameras?.length ?? 1)),
          times,
          labels: process.env.LABELS !== '0',
        })
        console.log('Frame strip:', name, times.join(' '))
      }
    } else if (id === 'crew') {
      const lift = doc.nodes.find((o) => o.id === 'lift')
      const replace = (hoistTime) =>
        edit('Retime hoist to ' + hoistTime + 's', [
          {
            op: 'update',
            id: lift.id,
            patch: { living: { ...lift.living, options: { ...lift.living.options, hoistTime } } },
          },
        ])
      rec.retime = []
      for (const hoistTime of [14, 12, 14]) {
        if (rec.retime.length) await replace(hoistTime)
        const transfer = []
        for (const t of [11, 14, 17 + hoistTime, 22.3 + hoistTime]) {
          const state = await api('scene_inspect', {
            detail: 'living',
            ids: ['omar', 'ivar', 'maya', 'lift'],
            time: t,
          })
          transfer.push({
            t,
            items: state.items.map((i) => ({
              id: i.id,
              contacts: i.pose?.contacts,
              pose: i.id === 'lift' ? i.pose : undefined,
            })),
          })
        }
        const study = { hoistTime, transfer }
        rec.retime.push(study)
        if (rec.retime.length < 3)
          for (const id of ['omar', 'maya', 'ivar']) {
            const range = (
              await api('scene_inspect', { detail: 'living', ids: [id], time: 0, end: 42, hz: 60 })
            ).items[0].range
            console.log(id, range.worstMm, range.worstAngle)
            study[id] = range
          }
      }
      expect(rec.retime[2].transfer).toEqual(rec.retime[0].transfer)
      await capture('change-hands', {
        camera: doc.bookmarks.find((b) => b.id === 'handoff').camera,
        times: [11 - 1 / 24, 11, 11 + 1 / 24, 14 - 1 / 24, 14, 14 + 1 / 24],
        columns: 3,
        width: 512,
        height: 288,
        labels: true,
        fixedFrame: true,
      })
    } else if (id === 'editor') {
      await delay(600)
      await shot('editor-' + at)
    } else if (id === 'still') {
      await shot('reopened')
      await render(
        'still',
        'png',
        { width: 1920, height: 1080, time: at, quality: 'high' },
        'stills',
        title + '-at-' + at + '.png',
      )
      const samples = (doc.shots ?? []).map((s) => (s.start + s.end) / 2)
      const batch = Number(process.env.SHEET ?? (title === 'herd' ? 6 : 12))
      for (let i = 0; i < samples.length; i += batch)
        await capture('sheet' + (i ? '-' + (i / batch + 1) : ''), {
          width: 480,
          height: 270,
          columns: Math.min(3, samples.length - i, batch),
          times: samples.slice(i, i + batch),
          labels: true,
        })
    } else if (id === 'fabric') {
      const events = (rec.fabric = [])
      const control = async (action, options = {}) => {
        const reply = await api('simulation_control', { action, ...stamp, ...options })
        const r = reply.fabric
        if (action !== 'inspect' || r?.state !== 'running')
          events.push({ action, revision: reply.revision, ...r })
        if (reply.revision !== undefined) stamp.revision = reply.revision
        return r
      }
      const simulate = async () => {
        const { previewId } = await control('fabric', { ids: ['lin'] })
        for (let i = 0; i < 620; i++) {
          const r = await control('inspect', { previewId })
          if (r.state === 'failed') throw Error(r.error)
          if (r.state === 'review') {
            console.log(r.review)
            return previewId
          }
          await delay(165)
        }
        throw Error('Timed out waiting for review.')
      }
      const first = await control('fabric', { ids: ['lin'] })
      expect((await control('cancel', { previewId: first.previewId })).state).toBe('cancelled')
      const stale = await simulate()
      const a = doc.nodes.find((o) => o.id === 'lin')
      await edit('Change name', [{ op: 'update', id: 'lin', patch: { name: a.name + ' · stale' } }])
      expect((await control('inspect', { previewId: stale })).state).toBe('stale')
      const refused = await page.webmcp.callTool('simulation_control', {
        ...stamp,
        action: 'bake',
        previewId: stale,
      })
      expect(refused.ok).toBe(false)
      rec.refused = refused
      await control('discard', { previewId: stale })
      await edit('Restore name', [{ op: 'update', id: 'lin', patch: { name: a.name } }])
      const fresh = await simulate()
      expect((await control('bake', { previewId: fresh })).state).toBe('baked')
      expect(events.filter((e) => e.review).at(-1).review.checksum).toBe(
        events.find((e) => e.review).review.checksum,
      )
      await page.locator('.saveState.saved').waitFor()
      rec.baked = await api('scene_inspect', { detail: 'living', ids: ['lin'], time: at })
      await shot('baked')
    } else if (id === 'study') {
      const a = doc.nodes.find((o) => o.id === 'lin').living,
        m = doc.nodes.find((o) => o.id === 'wheel').living
      const update = (id, v, patch) => ({
        op: 'update',
        id,
        patch: { living: { ...v, options: { ...v.options, ...patch } } },
      })
      rec.study = []
      for (const [suffix, height, offset, stance] of [
        ['normal', 1780, 0, 0],
        ['failure', 1660, 80, 0],
        ['correction', 1660, 80, 115],
        ['tall', 1930, 0, 0],
      ]) {
        await edit(suffix, [
          update('lin', a, { height, stance }),
          update('wheel', m, { valveOffset: offset }),
        ])
        const result = await api('scene_inspect', {
          detail: 'living',
          ids: ['lin'],
          time: 0,
          end: 32,
          hz: 60,
        })
        rec.study.push({ height, offset, stance, range: result.items[0].range })
        console.log(suffix, result.items[0].range)
        await capture(suffix, {
          camera: doc.bookmarks.find((b) => b.id === 'contact').camera,
          times: [20 + 5 / 60, 23 + 31 / 60],
          columns: 2,
          width: 720,
          height: 405,
          labels: true,
          fixedFrame: true,
        })
      }
      await edit('Restore study', [update('lin', a, {}), update('wheel', m, {})])
    } else if (id === 'report') {
      rec.rights = (await api('scene_inspect', { detail: 'rights', delivery: 'game' })).review
      rec.events = await api('sound_inspect', { detail: 'events', limit: 40 })
      while (rec.events.nextOffset != null && rec.events.items.length < 8192) {
        const more = await api('sound_inspect', {
          detail: 'events',
          offset: rec.events.nextOffset,
          limit: 40,
        })
        if (!more.items.length || more.nextOffset === rec.events.nextOffset) break
        rec.events.items.push(...more.items)
        rec.events.nextOffset = more.nextOffset
      }
      rec.streams = await api('sound_inspect', { detail: 'streams', limit: 40 })
      rec.workload = await api('sound_inspect', { detail: 'workload' })
      console.log(JSON.stringify(rec.workload).slice(0, 512))
    } else if (id === 'masterwav' || id === 'uhdwav') {
      await render(
        id,
        'wav',
        {
          rate: 48000,
          bits: 24,
          ...(id === 'masterwav'
            ? { camera: doc.bookmarks.find((b) => b.id === 'master').camera }
            : { start: at, duration: Number(process.env.LENGTH || 5) }),
        },
        'films',
        title + (id === 'masterwav' ? '-master' : '-uhd') + '.wav',
      )
    } else if (id === 'wav') await render(id, 'wav', { rate: 48000, bits: 24 }, 'films', title + '.wav')
    else if (['film', 'master', 'uhd', 'clip', 'draft'].includes(id)) {
      const wide = id === 'uhd',
        draft = id === 'draft',
        portion = wide || id === 'clip'
      const options = {
        width: wide ? 3840 : draft ? 960 : 1920,
        height: wide ? 2160 : draft ? 540 : 1080,
        fps: Number(process.env.VIDEO_FPS || 24),
        quality: draft ? 'draft' : process.env.QUALITY || 'high',
        container: 'mp4',
        includeSound: true,
      }
      if (portion) Object.assign(options, { start: at, duration: Number(process.env.LENGTH || 5) })
      if (id === 'master') options.camera = doc.bookmarks.find((b) => b.id === 'master').camera
      await render(id, 'video', options, 'films', title + (id === 'film' ? '' : '-' + id) + '.mp4')
    } else if (['animated', 'glb', 'bundle', 'runtime', 'collision', 'motion'].includes(id)) {
      const game = !['animated', 'glb'].includes(id)
      const options = {
        aspect: 16 / 9,
        fps: Number(process.env.FPS || 30),
        ...(game
          ? {
              profile: id === 'motion' ? 'clip' : id,
              lod: process.env.LOD || 'full',
              ...(process.env.IN ? { start: Number(process.env.IN) } : {}),
              ...(process.env.END ? { end: Number(process.env.END) } : {}),
              ...(process.env.TAKE ? { clipName: process.env.TAKE } : {}),
            }
          : {}),
      }
      await render(
        id,
        game ? 'game' : id,
        options,
        'models',
        title +
          '-' +
          (process.env.TAG ?? id) +
          (id === 'bundle' ? '.zip' : id === 'motion' ? '.kinetic.clip.json' : '.glb'),
      )
    } else throw Error('Unsupported request ' + id)
    await record()
  }
  expect(rec.errors).toEqual([])
  expect(rec.network).toEqual([])
} catch (e) {
  console.error(rec.errors, rec.warnings.slice(-2))
  await shot('failed').catch(() => {})
  throw e
} finally {
  await record()
  await context.close()
}
