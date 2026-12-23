import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { createDocument } from '../core/document'
import { ProductionJobs, retention, type JobSeed, type JobRunner, type Job } from './jobs'
import { deliver } from './delivery'
import { makeOutput, prepareWork } from './outputs'
import type { Studio } from '../studio'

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
  it('never draws the wrong preview if physics changes while a still is queued', async () => {
    const sample = vi.fn()
    const studio = {
      doc,
      simulation: { previewId: 'take-one', previewing: true },
      view: { timeline: () => ({ time: 0 }), sample },
    } as unknown as Studio
    const q = mount((job, signal, progress) => makeOutput(studio, job, signal, progress))
    const still = q.start(prepareWork(studio, 'png', { time: 0 }))
    studio.simulation.previewId = 'take-two'
    await vi.advanceTimersByTimeAsync(5)
    expect(still).toMatchObject({ status: 'failed', error: { code: 'stale' }, previewId: 'take-one' })
    expect(sample).not.toHaveBeenCalled()
  })
  it('warns before it makes a silent movie', () => {
    const warnings = (sound: Studio['doc']['sound'], options = {}) => {
      const studio = {
        doc: { ...doc, sound },
        simulation: {},
        view: { timeline: () => ({ time: 0 }) },
      } as unknown as Studio
      return prepareWork(studio, 'video', options).estimate.warnings.filter((w) => w.includes('silent'))
    }
    const source = { targetId: 'gear' }
    // A level on the mixer does not make a sound.
    expect(warnings({ version: 1, sources: [], mix: { gain: 12 } })).toEqual([
      'This project has no sound. The movie will be silent.',
    ])
    expect(warnings(undefined, { includeSound: false })).toHaveLength(1)
    expect(warnings({ version: 1, sources: [source], mix: { mute: true } })).toHaveLength(1)
    expect(warnings({ version: 1, sources: [source] })).toEqual([])
    // A silent copy of a project with sound is a choice.
    expect(warnings({ version: 1, sources: [source] }, { includeSound: false })).toEqual([])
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
  it('only offers continuation for validation and never delivers a cancelled movie', async () => {
    const discard = vi.fn()
    const q = mount(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      return make(discard)
    })
    const film = q.start(seed())
    const file = q.start({ ...seed(), format: 'project' })
    const study = q.start({ ...seed(), format: 'validation' })
    await vi.advanceTimersByTimeAsync(1)
    expect(film.status).toBe('running')
    for (const job of [study, file, film]) q.cancel(job)
    expect(film.status).toBe('cancelling')
    await vi.advanceTimersByTimeAsync(55)
    for (const job of [film, file]) {
      expect(job.status).toBe('cancelled')
      expect(job.error?.message).toContain('start a new export')
      expect(job.error?.message).not.toMatch(/chunks?|resume/i)
      expect(job.artifact).toBeUndefined()
      expect(() => q.resume(job)).toThrow(/validation/)
    }
    expect(discard).toHaveBeenCalledOnce()
    expect(study.error?.message).toMatch(/Resume at this revision/)
    expect(q.totals()).toMatchObject({ reservedMemoryBytes: 0, reservedFileBytes: 0 })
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
  it('pins a result through Save as and expires it once the write finishes', async () => {
    const cleanup = vi.fn()
    const q = mount(async () => make(cleanup))
    const job = q.start(seed())
    await vi.advanceTimersByTimeAsync(retention.ttlMs - 20)
    const write = async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      return { attempts: 1, time: Date.now(), state: 'saved' as const, message: 'verified' }
    }
    const saving = q.deliver(job, write)
    await vi.advanceTimersByTimeAsync(35)
    expect(q.get(job.id).operation).toBe('delivery')
    await expect(q.release(job)).rejects.toThrow(/delivery/)
    await expect(q.deliver(job, write)).rejects.toThrow(/delivery/)
    expect(cleanup).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20)
    expect((await saving).state).toBe('saved')
    expect(cleanup).toHaveBeenCalledOnce()
    expect(q.list).toHaveLength(0)
    await expect(q.deliver(job, write)).rejects.toThrow(/expired/)
  })
  it('serializes checkpoint deletion against resume, handles a blocked deletion and allows retry', async () => {
    let blocked = true
    const q = mount(
      async () => ({}),
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        if (blocked) throw Error('Storage unavailable')
      },
    )
    const job = q.start({ ...seed(), format: 'validation' })
    q.cancel(job)
    const first = expect(q.release(job)).rejects.toThrow(/Storage/)
    expect(() => q.resume(job)).toThrow(/release/)
    await expect(q.release(job)).rejects.toThrow(/release/)
    await vi.advanceTimersByTimeAsync(6)
    await first
    expect(q.get(job.id).operation).toBeUndefined()
    q.resume(job)
    q.cancel(job)
    blocked = false
    const again = q.release(job)
    await vi.advanceTimersByTimeAsync(6)
    await again
    expect(q.list).toHaveLength(0)
  })
  it('retains the source name and preview token, bounds the tab across projects and allows recovery', async () => {
    const q = mount(async () => make())
    const first = q.start({ ...seed(), previewId: 'original' })
    const name = doc.name
    await vi.advanceTimersByTimeAsync(5)
    for (let i = 1; i < retention.jobs; i++) {
      q.start(seed())
      await vi.advanceTimersByTimeAsync(5)
    }
    doc = { ...createDocument(), name: 'Other' }
    q.invalidate()
    expect(q.get(first.id)).toMatchObject({ projectName: name, previewId: 'original' })
    expect(() => q.start(seed())).toThrow(/across all projects/)
    await q.release(first)
    expect(q.start(seed())).toMatchObject({ projectName: 'Other', projectId: doc.id })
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
