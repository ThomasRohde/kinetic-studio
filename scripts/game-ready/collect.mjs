// Trusted local runner. Only input and configuration travel into the browser.
// All job operations and returned bytes go through registered native tools.
import { chromium } from 'playwright'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, mkdir, open, link, unlink, stat, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

const dist = path.resolve('.test/collector')
const base = 'http://127.0.0.1:49153/kinetic-studio/'
const maxBytes = 128 * 1024 ** 2
const check = (condition, message) => {
  if (!condition) throw Error(message)
}
const hash = (b) => createHash('sha256').update(b).digest('hex')
const clock = () => Math.round(performance.now())
export async function session({
  input,
  format = 'game',
  recipient = 'local-collector',
  allowPinned = false,
  quota = maxBytes,
  minutes = 15,
  authorize = false,
}) {
  check(['game', 'project', 'wav'].includes(format), 'Choose one authorized format.')
  check(Number.isSafeInteger(quota) && quota >= 1 && quota <= maxBytes, 'Invalid byte allowance.')
  check(Number.isFinite(minutes) && minutes > 0 && minutes <= 60, 'Set a duration up to 60 minutes.')
  await stat(path.join(dist, 'index.html'))
  const bytes = await readFile(input)
  const sha256 = hash(bytes)
  const browser = await chromium.launch({
    channel: process.env.KINETIC_BROWSER || 'chrome',
    args: [
      '--enable-features=WebMCP',
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
    ],
  })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block', acceptDownloads: false })
    const scope = {
      recipient,
      key: randomUUID(),
      format,
      maxBytes: quota,
      expires: Date.now() + minutes * 60000,
      allowPinned,
    }
    const events = { dialogs: 0, downloads: 0, errors: [] }
    page.on('dialog', (d) => {
      events.dialogs++
      void d.dismiss()
    })
    page.on('download', () => events.downloads++)
    page.on('pageerror', (e) => events.errors.push(e.message.slice(0, 180)))
    // No HTTP listener, user profile, other origins or untrusted scripts.
    await page.context().route('**/*', async (route) => {
      const url = route.request().url().split('?')[0]
      if (!url.startsWith(base) || route.request().method() !== 'GET') return route.abort()
      const name = url.slice(base.length) || 'index.html'
      if (name === '_collector/input')
        return route.fulfill({ body: bytes, contentType: 'application/octet-stream' })
      if (name === '_collector/grant')
        return route.fulfill({ json: { scope: authorize === true ? scope : null, sha256 } })
      if (!/^[a-zA-Z0-9._/-]+$/.test(name) || name.includes('..')) return route.abort()
      const file = path.resolve(dist, name)
      if (!file.startsWith(dist + path.sep)) return route.abort()
      try {
        await route.fulfill({ path: file })
      } catch {
        await route.abort().catch(() => {})
      }
    })
    await page.goto(base + '?new=1')
    let tools = []
    for (let i = 0; i < 600; i++) {
      tools = await page.webmcp.tools()
      if (tools.some((t) => t.name === 'project_export')) break
      await wait(100)
    }
    check(tools.length, 'Missing native WebMCP support. Use interactive review.')
    const call = async (name, args = {}) => {
      const r = await page.webmcp.callTool(name, args, { timeout: 150000 })
      if (!r?.ok)
        throw Object.assign(Error((r?.message || r?.error?.message || 'Native tool failed').slice(0, 400)), {
          code: r?.code,
          details: r?.details,
        })
      return r
    }
    const doc = await call('studio_describe')
    check(doc.nodes > 0, 'No project loaded. Check input, Studio version and permissions.')
    const stamp = { projectId: doc.projectId, revision: doc.revision }
    const exp = (action, fields = {}) => call('project_export', { ...stamp, action, ...fields })
    const request = (jobId, fields = {}) => exp('read', { jobId, recipient, grantKey: scope.key, ...fields })
    const build = async (options = {}) => {
      const started = clock()
      const { estimate } = await exp('estimate', { format, options })
      if (!estimate.feasible) throw Error(JSON.stringify(estimate.blockers ?? estimate.issues).slice(0, 500))
      const { jobId } = await exp('start', { format, options })
      while (clock() - started < 300000) {
        const r = await exp('status', { jobId })
        if (r.status === 'complete') {
          const result = await exp('result', { jobId })
          check(result.artifact?.version === 1, 'Missing result identity or output too large.')
          return { estimate, result, exportMs: clock() - started }
        }
        if (['failed', 'cancelled', 'partial'].includes(r.status))
          throw Error(JSON.stringify(r.error ?? r.status).slice(0, 550))
        await wait(110)
      }
      throw Error('Timed out waiting for job.')
    }
    return {
      doc,
      stamp,
      tools,
      events,
      build,
      request,
      exp,
      call,
      browserVersion: browser.version(),
      inputHash: sha256,
      format,
      recipient,
      close: () => browser.close(),
    }
  } catch (e) {
    await browser.close()
    throw e
  }
}

export async function collect(
  s,
  result,
  destination,
  { signal, pinned = false, afterChunk, receipt = () => {} } = {},
) {
  const { jobId, source, format, artifact: a } = result
  const record = {
    jobId,
    source,
    format,
    recipient: s.recipient,
    bytes: 0,
    retries: 0,
    chunks: 0,
    maxChunkBytes: 0,
    sha256: a.sha256,
    complete: false,
  }
  const out = path.resolve(destination)
  const tmp = out + '.' + randomUUID() + '.part'
  let handle
  try {
    check(
      a.version === 1 &&
        typeof a.mediaType === 'string' &&
        a.mediaType.length > 0 &&
        /^[0-9a-f]{64}$/.test(a.sha256) &&
        Number.isSafeInteger(a.totalBytes) &&
        a.totalBytes === result.bytes &&
        a.totalBytes > 0 &&
        a.totalBytes <= maxBytes &&
        Number.isSafeInteger(a.maxByteLength) &&
        a.maxByteLength > 0 &&
        a.maxByteLength <= 49152,
      'Invalid output bounds.',
    )
    check(format === s.format && source.projectId === s.stamp.projectId, 'Different project or format.')
    handle = await open(tmp, 'wx', 0o600)
    const digest = createHash('sha256')
    while (record.bytes < a.totalBytes) {
      signal?.throwIfAborted()
      const offset = record.bytes
      const length = Math.min(a.maxByteLength, a.totalBytes - offset)
      const args = { byteOffset: offset, byteLength: length, resultId: a.resultId, pinned }
      // Only a transient transport loss can be retried. Never advance on an
      // uncertain reply, renegotiate authority or substitute a different job.
      let r
      for (let attempt = 0; ; attempt++) {
        try {
          r = await s.request(jobId, args)
          break
        } catch (e) {
          if (
            attempt === 2 ||
            record.retries === 6 ||
            !(e.name === 'TimeoutError' || ['ETIMEDOUT', 'ECONNRESET'].includes(e.code))
          )
            throw e
          record.retries++
          await wait(150 * (attempt + 1), undefined, { signal })
        }
      }
      signal?.throwIfAborted()
      check(
        r.version === a.version &&
          r.mediaType === a.mediaType &&
          r.maxByteLength === a.maxByteLength &&
          r.jobId === jobId &&
          r.projectId === source.projectId &&
          r.sourceRevision === source.revision &&
          r.resultId === a.resultId &&
          r.sha256 === a.sha256 &&
          r.totalBytes === a.totalBytes &&
          r.byteOffset === offset &&
          r.byteLength === length &&
          r.nextByteOffset === offset + length &&
          r.complete === (r.nextByteOffset === a.totalBytes) &&
          r.encoding === 'base64' &&
          r.data.length === 4 * Math.ceil(length / 3),
        'Inconsistent result chunk.',
      )
      const data = Buffer.from(r.data, 'base64')
      check(data.length === length, 'Truncated chunk.')
      await handle.writeFile(data)
      digest.update(data)
      record.bytes += length
      record.chunks++
      record.maxChunkBytes = Math.max(record.maxChunkBytes, length)
      if (afterChunk)
        await afterChunk({
          record: { ...record },
          retry: async () => {
            const repeated = await s.request(jobId, args)
            assert.equal(hash(repeated.data), hash(r.data), 'Retry returned different bytes.')
          },
        })
    }
    signal?.throwIfAborted()
    check(
      digest.digest('hex') === a.sha256 && (await handle.stat()).size === a.totalBytes,
      'Output digest mismatch.',
    )
    await handle.sync()
    await handle.close()
    // Atomic, no overwrite even if another process created the destination.
    await link(tmp, out)
    record.complete = true
    return record
  } catch (e) {
    record.reason =
      e.details?.reason ||
      e.code ||
      (e.name === 'Error' &&
      /^(Inconsistent result chunk|Output digest mismatch|Truncated chunk)/.test(e.message)
        ? 'integrity'
        : e.name)
    throw e
  } finally {
    if (handle) {
      await handle.close()
      await unlink(tmp).catch(() => {})
    }
    receipt(record)
  }
}
async function run() {
  const [flag, format, file, folder, name, settings, quota, minutes] = process.argv.slice(2)
  check(
    (flag === '--authorize' || flag === '--deny') && file && folder && name,
    'Usage: npm run collect -- --authorize|--deny game|project|wav INPUT OUTPUT_DIRECTORY FILENAME [OPTIONS.json] [MAX_BYTES] [MINUTES]',
  )
  check(
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(name) &&
      !name.endsWith('.') &&
      !/^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(name),
    'Use a plain output filename.',
  )
  const options = settings ? JSON.parse(await readFile(settings, 'utf8')) : {}
  const input = await realpath(file)
  await mkdir(folder, { recursive: true })
  const out = path.join(await realpath(folder), name)
  const s = await session({
    input,
    format,
    authorize: flag === '--authorize',
    quota: quota ? Number(quota) : undefined,
    minutes: minutes ? Number(minutes) : undefined,
  })
  try {
    const { result } = await s.build(options)
    await collect(s, result, out, {
      receipt: (r) => console.log(JSON.stringify({ ...r, inputSHA256: s.inputHash })),
    })
    assert.deepEqual(s.events, { dialogs: 0, downloads: 0, errors: [] })
  } finally {
    await s.close()
  }
}
if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  run().catch((e) => {
    console.error(e.message)
    process.exitCode = 1
  })
