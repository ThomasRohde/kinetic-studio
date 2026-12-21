import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { createDocument } from '../core/document'
import { ProductionJobs, retention, type JobSeed, type JobRunner, type Job } from './jobs'
import { deliver } from './delivery'

const seed = (estimatedBytes = 8, storage = 'memory'): JobSeed => ({
  format: 'video',
  title: 'Film',
  options: { width: 1600 },
  time: 2,
  estimate: { feasible: true, workingBytes: 64, estimatedBytes, warnings: [], storage },
})
const make = (cleanup?: () => void) => ({
  artifact: { name: 'clip.mp4', blob: new Blob(['movie']), cleanup },
})
describe('revision-bound production queue', () => {
  let doc = createDocument()
  let jobs: ProductionJobs
  const mount = (run: JobRunner, remove?: (id: string) => Promise<void>) =>
    (jobs = new ProductionJobs(() => doc, run, vi.fn(), remove))
  beforeEach(() => {
    doc = createDocument()
    vi.useFakeTimers()
  })
  afterEach(() => {
    jobs?.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  it('serializes immutable inputs, keeps progress monotone and can release files', async () => {
    const captures: string[] = []
    const discard = vi.fn()
    const run: JobRunner = async (j, _, p) => {
      captures.push(j.id)
      p(0.72, 'A')
      p(0.43, 'B')
      expect(j.progress).toBe(0.72)
      return make(discard)
    }
    const q = mount(run)
    const req = seed()
    const a = q.start(req),
      b = q.start(req)
    req.options.width = 20
    expect(a.options.width).toBe(1600)
    expect(a.status).toBe('queued')
    await vi.advanceTimersByTimeAsync(5)
    expect(captures).toEqual([a.id, b.id])
    expect(a.status).toBe('complete')
    expect(q.totals()).toMatchObject({ items: 2, fileBytes: 10, reservedMemoryBytes: 0 })
    doc = { ...doc, revision: 1 }
    q.invalidate()
    expect(q.get(a.id).artifact?.name).toBe('clip.mp4')
    await q.release(a)
    expect(() => q.get(a.id)).toThrow(/expired/)
    await vi.advanceTimersByTimeAsync(retention.ttlMs)
    expect(q.list).toHaveLength(0)
    expect(discard).toHaveBeenCalledTimes(2)
  })
  it('reserves pending memory and private file consumption separately', () => {
    const q = mount(async () => make())
    const a = q.start(seed(retention.fileBytes - 3, 'file'))
    expect(() => q.start(seed(4, 'file'))).toThrow(/Release/)
    q.start(seed(retention.memoryBytes - 8))
    expect(() => q.start(seed(10))).toThrow(/Release/)
    q.cancel(a)
    expect(q.totals().reservedFileBytes).toBe(0)
    for (let i = 0; i < 3; i++) q.start(seed(1))
    expect(() => q.start(seed(1))).toThrow(/Four jobs/)
  })
  it('discards late results on revision change, cancels the queued sibling and permits retry', async () => {
    const cleanup = vi.fn()
    const q = mount(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      return make(cleanup)
    })
    const a = q.start(seed()),
      b = q.start(seed())
    await vi.advanceTimersByTimeAsync(1)
    await expect(q.release(a)).rejects.toThrow(/Cancel/)
    doc = { ...doc, revision: 1 }
    q.invalidate()
    expect(a.status).toBe('cancelling')
    expect(b.status).toBe('cancelled')
    const c = q.start(seed())
    await vi.advanceTimersByTimeAsync(100)
    expect(cleanup).toHaveBeenCalledOnce()
    for (const j of [a, b]) expect(j.error?.code).toBe('stale')
    expect(c.status).toBe('complete')
    expect(() => q.resume(a)).toThrow(/changed/)
  })
  it('resumes only a stopped validation job with a matching owner and revision', async () => {
    const remove = vi.fn(async () => {})
    const q = mount(async () => ({ summary: { poses: 42 } }), remove)
    const job = q.start({ ...seed(), format: 'validation' })
    q.cancel(job)
    q.resume(job)
    expect(() => q.resume(job)).toThrow(/stopped validation/)
    await vi.advanceTimersByTimeAsync(5)
    expect(job.summary?.poses).toBe(42)
    expect(q.restore(job)).toBe(false)
    await q.release(job)
    expect(remove).toHaveBeenCalledWith(job.id)
    expect(() => q.resume(job)).toThrow(/expired/)
  })
  it('reports an allocation failure and completes the next job', async () => {
    let attempts = 0
    const q = mount(async () => {
      if (!attempts++) throw new DOMException('storage', 'QuotaExceededError')
      return make()
    })
    const a = q.start(seed()),
      b = q.start(seed())
    await vi.advanceTimersByTimeAsync(5)
    expect(a.status).toBe('failed')
    expect(a.error?.code).toBe('resource_limit')
    expect(b.status).toBe('complete')
    expect(() => q.resume(a)).toThrow(/fresh export/)
    expect(() =>
      q.start({ ...seed(), estimate: { ...seed().estimate, feasible: false, blockers: ['Invalid size'] } }),
    ).toThrow(/Invalid size/)
  })
  it('rejects misreported sizes, cleans unexpected files and accounts for retry', async () => {
    const cleanup = vi.fn()
    const q = mount(async () => ({
      artifact: { ...make(cleanup).artifact, blob: { size: retention.fileBytes + 1 } as Blob },
    }))
    const j = q.start(seed())
    await vi.advanceTimersByTimeAsync(5)
    expect(j.error?.code).toBe('resource_limit')
    expect(j.artifact).toBeUndefined()
    expect(cleanup).toHaveBeenCalledOnce()
  })
  it('never promotes an unverified download, cancellation or partial write to a saved file', async () => {
    const job = {} as Job
    const picker = vi.fn()
    const anchor = { click: vi.fn(), remove: vi.fn() }
    vi.stubGlobal('document', { body: { append: vi.fn() }, createElement: () => anchor })
    vi.stubGlobal('window', { showSaveFilePicker: picker })
    const data = make().artifact
    job.delivery = await deliver(job, data)
    expect(job.delivery.state).toBe('initiated')
    expect(anchor.click).toHaveBeenCalledOnce()
    picker.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    job.delivery = await deliver(job, data, true)
    expect(job.delivery.state).toBe('cancelled')
    const write = vi.fn()
    picker.mockResolvedValue({
      createWritable: async () => ({ write, close: vi.fn() }),
      getFile: vi
        .fn()
        .mockResolvedValueOnce({ size: 1 })
        .mockResolvedValueOnce({ name: 'clip.mp4', size: 5 }),
    })
    job.delivery = await deliver(job, data, true)
    expect(job.delivery.state).toBe('failed')
    expect(await deliver(job, data, true)).toMatchObject({ state: 'saved', attempts: 4 })
    expect(write).toHaveBeenCalledWith(data.blob)
  })
})
