// Deterministic native protocol checks. This is not a test of unaided model reasoning.
import assert from 'node:assert/strict'
import { readFile, mkdir, mkdtemp, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { session, collect } from './collect.mjs'
const folder = '.test/adapter'
const out = await mkdtemp(folder + '/native-')
const gantry = folder + '/gantry.kinetic.json'
const field = 'public/examples/field-unit.kinetic'
const bundle = JSON.parse(await readFile(folder + '/gantry-options.json', 'utf8'))
const summary = []
const fingerprint = (b) => createHash('sha256').update(b).digest('hex')
const chunk = (result) => ({ resultId: result.artifact.resultId, byteOffset: 0, byteLength: 32 })
async function run(label, config, fn) {
  const s = await session({ input: gantry, ...config })
  const events = []
  try {
    assert.equal(s.tools.length, 18)
    assert(s.doc.gameReady && s.doc.discovery)
    const record = {
      label,
      host: s.browserVersion,
      version: s.doc.version,
      toolCount: s.tools.length,
      revision: s.doc.revision,
      inputSHA256: s.inputHash,
      events,
      permit: config.authorize === true,
    }
    for (const name of ['studio_describe', 'project_export']) {
      const tool = s.tools.find((t) => t.name === name)
      assert(tool.description.length > 0)
      record[name] = tool.description
    }
    const guide = await s.call('studio_describe', { topic: 'runtime' })
    assert(guide.inspect.includes('colliders'))
    await fn(s, events)
    assert.deepEqual(s.events, { dialogs: 0, downloads: 0, errors: [] })
    summary.push({ ...record, ...s.events })
    console.log(label, s.doc.version, events.length, 'checks passed')
  } finally {
    await s.close()
  }
}
async function receive(s, result, name, events) {
  let interrupted = false
  const destination = path.join(out, name)
  const receipt = await collect(s, result, destination, {
    afterChunk: async ({ record, retry }) => {
      if (record.bytes >= 49152 && !interrupted) {
        interrupted = true
        await new Promise((resolve) => setTimeout(resolve, 200))
        await retry()
      }
    },
  })
  const file = await readFile(destination)
  assert.equal(file.byteLength, result.bytes)
  assert.equal(fingerprint(file), result.artifact.sha256)
  events.push({
    format: receipt.format,
    bytes: receipt.bytes,
    sha256: receipt.sha256,
    interrupted,
    complete: receipt.complete,
  })
  return file
}
await run('No grant or refusal', {}, async (s, events) => {
  const { result: r } = await s.build(bundle)
  assert(!('data' in r) && r.artifact.resultId)
  await assert.rejects(s.request(r.jobId, chunk(r)), /denied/i)
  const page = await s.exp('inspect', { jobId: r.jobId, section: 'owners', limit: 2 })
  assert.equal(page.inspection.items.length, 2)
  const next = await s.exp('inspect', { jobId: r.jobId, offset: page.inspection.nextOffset, limit: 2 })
  assert(!page.inspection.items.some((p) => next.inspection.items.some((n) => p.id === n.id)))
  events.push('metadata only', 'read denied', 'stable pages')
})
await run('Scoped rebuild and cabinet dimensions', { authorize: true }, async (s, events) => {
  const { result: r } = await s.build(bundle)
  const before = await s.exp('inspect', {
    jobId: r.jobId,
    section: 'owners',
    owner: 'load',
    poses: [
      { id: 'crane.travel', phase: 0.6 },
      { id: 'crane.lift', phase: 0.25 },
    ],
  })
  const m = before.inspection.items[0].matrix
  assert(Math.abs(m[12] - 0.632) < 1e-5 && Math.abs(m[13] - 1.7625) < 1e-5)
  const proxies = await s.exp('inspect', {
    jobId: r.jobId,
    section: 'colliders',
    owner: 'power_box',
    level: 'collision',
  })
  assert.equal(proxies.inspection.sha256, r.artifact.sha256)
  assert.deepEqual(proxies.inspection.items[0].halfExtents, [0.79, 0.925, 0.22])
  events.push('concurrent trolley and lift', 'independent cabinet dimensions')
  for (const [key, value] of [
    ['byteOffset', -1],
    ['byteLength', 49153],
    ['resultId', 'wrong'],
    ['recipient', 'wrong'],
  ]) {
    await assert.rejects(s.request(r.jobId, { ...chunk(r), [key]: value }))
    events.push('refused ' + key)
  }
  const other = await s.build({ profile: 'runtime' })
  await assert.rejects(s.request(other.result.jobId, chunk(other.result)), /scope/i)
  events.push('job substitution refused')
  const bytes = await receive(s, r, 'crane.zip', events)
  assert.equal(bytes.readUInt32LE(0), 0x04034b50)
  let lostAt, resumedAt
  const unreliable = {
    ...s,
    request: async (job, args) => {
      const reply = await s.request(job, args)
      if (args.byteOffset && lostAt === undefined) {
        lostAt = args.byteOffset
        throw Object.assign(Error('Lost reply'), { code: 'ECONNRESET' })
      }
      if (lostAt && resumedAt === undefined) resumedAt = args.byteOffset
      return reply
    },
  }
  const copy = path.join(out, 'retried.zip')
  const replay = await collect(unreliable, r, copy)
  assert.equal(replay.retries, 1)
  assert.equal(resumedAt, lostAt)
  assert(bytes.equals(await readFile(copy)))
  events.push({ lostAt, resumedAt, retries: replay.retries, identical: true })
  const previous = await readFile(path.join(out, 'crane.zip'))
  await assert.rejects(collect(s, r, path.join(out, 'crane.zip')), /exist/i)
  assert.equal(fingerprint(previous), fingerprint(await readFile(path.join(out, 'crane.zip'))))
  const abort = new AbortController()
  await assert.rejects(
    collect(s, r, path.join(out, 'abort.zip'), { signal: abort.signal, afterChunk: () => abort.abort() }),
  )
  await assert.rejects(stat(path.join(out, 'abort.zip')))
  const damaged = {
    ...s,
    request: async (...a) => {
      const row = await s.request(...a)
      row.data = (row.data[0] === 'Q' ? 'Z' : 'Q') + row.data.slice(1)
      return row
    },
  }
  await assert.rejects(collect(damaged, r, path.join(out, 'broken.zip')), /digest/i)
  await assert.rejects(stat(path.join(out, 'broken.zip')))
  await assert.rejects(
    collect(
      { ...s, request: async (...args) => ({ ...(await s.request(...args)), mediaType: 'text/plain' }) },
      r,
      path.join(out, 'wrong-type.zip'),
    ),
    /inconsistent/i,
  )
  await assert.rejects(stat(path.join(out, 'wrong-type.zip')))
  events.push('cancellation, damaged output and existing destination preserved')
  const edited = await s.call('scene_apply', {
    ...s.stamp,
    commands: [{ op: 'rename', name: 'Revised gantry' }],
  })
  s.stamp.revision = edited.revision
  await assert.rejects(s.request(r.jobId, { ...chunk(r), pinned: true }), /stale/i)
  const stale = await s.exp('result', { jobId: r.jobId })
  assert(stale.stale)
  events.push('stale denied')
  await s.exp('release', { jobId: r.jobId })
  await assert.rejects(s.request(r.jobId, chunk(r)))
  events.push('released denied')
})
await run(
  'Pinned and separately authorized clip',
  { authorize: true, allowPinned: true },
  async (s, events) => {
    const { result: r } = await s.build({ profile: 'clip', actionIds: ['crane.lift'] })
    const { timeline } = await s.call('timeline_control', s.stamp)
    const edited = await s.call('scene_apply', {
      ...s.stamp,
      commands: [
        {
          op: 'timeline',
          patch: { actions: timeline.actions.map((a, i) => (i ? a : { ...a, name: 'Travel revised' })) },
        },
      ],
    })
    s.stamp.revision = edited.revision
    await assert.rejects(s.request(r.jobId, chunk(r)), /stale/i)
    const rec = await collect(s, r, path.join(out, 'lift.json'), { pinned: true })
    const approved = JSON.parse(await readFile(gantry, 'utf8'))
    assert.equal(rec.source.projectId, approved.id)
    assert.equal(rec.source.revision, approved.revision)
    const file = JSON.parse(await readFile(path.join(out, 'lift.json'), 'utf8'))
    assert.equal(file.actions[0].id, 'crane.lift')
    events.push('public timeline edit', 'stale denied', 'explicitly pinned', rec)
  },
)
await run('Quota', { authorize: true, quota: 32 }, async (s, events) => {
  const { result: r } = await s.build({ profile: 'runtime' })
  await assert.rejects(s.request(r.jobId, chunk(r)), /quota/i)
  events.push('read refused above grant')
})
await run('Editable project', { authorize: true, format: 'project' }, async (s, events) => {
  const { result: r } = await s.build()
  const bytes = await receive(s, r, 'editable.kinetic.json', events)
  assert.equal(JSON.parse(bytes).timeline.actions.length, 3)
})
await run('WAV', { authorize: true, format: 'wav', input: field }, async (s, events) => {
  const { result: r } = await s.build({ start: 0, duration: 0.5, rate: 48000, bits: 16 })
  const file = await receive(s, r, 'sound.wav', events)
  assert.equal(file.toString('ascii', 0, 4), 'RIFF')
  assert.equal(file.toString('ascii', 8, 12), 'WAVE')
})
await run('Loss of tab', { authorize: true }, async (s, events) => {
  const { result } = await s.build(bundle)
  const file = path.join(out, 'lost.zip')
  let audit
  await assert.rejects(
    collect(s, result, file, {
      afterChunk: () => s.close(),
      receipt: (r) => {
        audit = r
      },
    }),
  )
  assert(!audit.complete && audit.bytes === 49152 && audit.retries === 0)
  await assert.rejects(stat(file))
  events.push('lost tab aborted', audit)
})
await writeFile(path.join(out, 'receipts.json'), JSON.stringify(summary, null, 2))
console.log('Native delivery receipts', out)
