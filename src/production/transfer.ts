import { SceneError } from '../core/errors'
import type { SceneDocument } from '../core/schema'
import type { ProductionRequest } from './contract'
import { bound, type Job } from './jobs'

export const maxChunk = 48 * 1024
export const maxArtifact = 128 * 1024 * 1024
export const transferFormats = ['game', 'project', 'wav'] as const
export type Scope = {
  recipient: string
  key: string
  format: (typeof transferFormats)[number]
  maxBytes: number
  expires: number
  allowPinned: boolean
}
type Grant = Scope & { projectId: string; revision: number; job?: Job; blob?: Blob; cursor: number }
const hashes = new WeakMap<Blob, Promise<string>>()
export function digest(blob: Blob) {
  let promise = hashes.get(blob)
  if (!promise) {
    promise = blob
      .arrayBuffer()
      .then((b) => crypto.subtle.digest('SHA-256', b))
      .then((result) => Array.from(new Uint8Array(result), (x) => x.toString(16).padStart(2, '0')).join(''))
    hashes.set(blob, promise)
    promise.catch(() => hashes.delete(blob))
  }
  return promise
}
export async function identity(job: Job) {
  const blob = job.artifact?.blob
  if (
    !blob ||
    job.status !== 'complete' ||
    blob.size > maxArtifact ||
    !transferFormats.some((f) => f === job.format)
  )
    return
  const sha256 = await digest(blob)
  if (job.artifact?.blob !== blob) throw new SceneError('stale', 'Result released during hashing.')
  return {
    version: 1,
    sha256,
    totalBytes: blob.size,
    mediaType: blob.type || 'application/octet-stream',
    maxByteLength: maxChunk,
    resultId: job.id + '.' + sha256,
  }
}

function deny(reason: string, message: string): never {
  throw new SceneError('invalid', 'Delivery ' + reason + '. ' + message, { reason })
}
function usable(job: Job, scope: Scope) {
  if (job.format !== scope.format) deny('scope', 'Authorize this specific format separately.')
  if (!job.estimate.feasible || job.rights?.issues.some((i) => i.severity === 'block'))
    deny('rights', 'Resolve rights for the included assets before authorizing a transfer.')
  if (job.status !== 'complete' || job.operation === 'release' || !job.artifact)
    deny('unavailable', 'Use status to find a retained complete artifact.')
  if (job.artifact.blob.size > scope.maxBytes || job.artifact.blob.size > maxArtifact)
    deny('quota', 'Reduce output size or request a new byte allowance.')
  return job.artifact.blob
}

// One in-memory recipient and one immutable result at a time. Never persist
// the key in document state, tool descriptions, job metadata or receipts.
export class Transfer {
  private grant?: Grant
  private busy = false
  constructor(private current: () => SceneDocument) {}
  revoke() {
    this.grant = undefined
  }
  get active() {
    const g = this.grant
    if (!g || Date.now() >= g.expires || g.projectId !== this.current().id) return
    return {
      recipient: g.recipient,
      format: g.format,
      expires: g.expires,
      jobId: g.job?.id,
      maxBytes: g.maxBytes,
    }
  }
  authorize(scope: Scope, job?: Job) {
    const doc = this.current()
    if (
      !transferFormats.includes(scope.format) ||
      !/^[a-f0-9-]{36,96}$/.test(scope.key) ||
      !/^[\w .-]{1,64}$/.test(scope.recipient) ||
      typeof scope.allowPinned !== 'boolean' ||
      !Number.isSafeInteger(scope.maxBytes) ||
      scope.maxBytes < 1 ||
      scope.maxBytes > maxArtifact ||
      !Number.isSafeInteger(scope.expires) ||
      scope.expires <= Date.now() ||
      scope.expires > Date.now() + 3600_000
    )
      deny('scope', 'Check recipient, format, byte limit and expiration within one hour.')
    if (job && (job.projectId !== doc.id || (!bound(job, doc) && !scope.allowPinned)))
      deny('stale', 'Select this project and explicitly approve the pinned result.')
    const blob = job ? usable(job, scope) : undefined
    this.grant = {
      ...scope,
      job,
      blob,
      projectId: doc.id,
      revision: job?.revision ?? doc.revision,
      cursor: 0,
    }
  }
  invalidate() {
    if (this.grant?.projectId !== this.current().id) this.revoke()
  }
  // The trusted runner's prospective grant is consumed by its first matching job,
  // including failed jobs. It cannot move to another build of the same revision.
  claim(job: Job) {
    const g = this.grant
    if (g && !g.job && g.format === job.format && g.projectId === job.projectId && g.revision === job.revision)
      g.job = job
  }
  forgetId(id: string) {
    if (this.grant?.job?.id === id) this.revoke()
  }
  private check(job: Job, args: ProductionRequest) {
    const g = this.grant
    if (!g || g.key !== args.grantKey || g.recipient !== args.recipient)
      deny('denied', 'Ask the owner to authorize this result and recipient, or use interactive review.')
    if (Date.now() >= g.expires) deny('expired', 'Ask the owner to renew authorization.')
    if (
      job.projectId !== g.projectId ||
      job.revision !== g.revision ||
      this.current().id !== g.projectId ||
      g.job !== job
    )
      deny('scope', 'Use the exact authorized job and project revision.')
    if (!bound(job, this.current()) && !(g.allowPinned && args.pinned === true))
      deny('stale', 'Rebuild, or obtain approval for a pinned result and explicitly request pinned.')
    const blob = usable(job, g)
    if (g.blob && g.blob !== blob) deny('changed', 'Result changed. Start over with a new authorization.')
    return { g, blob }
  }
  async read(job: Job, args: ProductionRequest, signal: AbortSignal) {
    if (this.busy) deny('busy', 'Wait for the previous chunk.')
    signal.throwIfAborted()
    const { g, blob } = this.check(job, args)
    const start = args.byteOffset ?? -1,
      length = args.byteLength ?? -1
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      start >= blob.size ||
      start > g.cursor ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > maxChunk
    )
      deny(
        'range',
        'Use the last nextByteOffset or retry an earlier range and request 1 to ' + maxChunk + ' bytes.',
      )
    const end = Math.min(start + length, blob.size)
    this.busy = true
    try {
      const result = await identity(job)
      if (!result || args.resultId !== result.resultId)
        deny('changed', 'Read the result identity first. Restart from zero after a change.')
      signal.throwIfAborted()
      const data = new Uint8Array(await blob.slice(start, end).arrayBuffer())
      signal.throwIfAborted()
      if (this.check(job, args).g !== g || job.artifact?.blob !== blob)
        deny('changed', 'Authorization or result changed.')
      g.job = job
      g.blob = blob
      g.cursor = Math.max(g.cursor, end)
      let raw = ''
      for (let i = 0; i < data.length; i += 8192) raw += String.fromCharCode(...data.subarray(i, i + 8192))
      return {
        ...result,
        jobId: job.id,
        projectId: job.projectId,
        sourceRevision: job.revision,
        byteOffset: start,
        byteLength: data.length,
        nextByteOffset: end,
        complete: end === blob.size,
        encoding: 'base64',
        data: btoa(raw),
      }
    } finally {
      this.busy = false
    }
  }
}
