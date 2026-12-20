import type { SceneDocument } from '../core/schema'
import type { SimulationOptions, SimulationReply, SimulationResult } from './protocol'
import { prepareSimulation } from './request'
import { MAX_RUN_MS } from './schema'

export type { BodyState, Contact, SimulationOptions, SimulationResult, SolidLookup } from './protocol'

/** The same solver used in the worker. Useful in Node tests and offline builds. */
export async function runSimulation(
  doc: SceneDocument,
  options: SimulationOptions = {},
): Promise<SimulationResult> {
  const request = prepareSimulation(doc, options)
  const { simulate } = await import('./engine')
  return simulate(request, options.onProgress, options.signal)
}

/** One scene at a time. Cancelling terminates the worker immediately, even
 * during a synchronous WASM solve. A subsequent run starts from scratch. */
export class PhysicsClient {
  private worker?: Worker
  private abortRun?: () => void
  private disposed = false
  private starts = 0
  private idleTimer?: ReturnType<typeof setTimeout>
  get busy() {
    return !!this.abortRun
  }
  stats() {
    return { workers: this.worker ? 1 : 0, workersStarted: this.starts, busy: this.busy }
  }

  async run(doc: SceneDocument, options: SimulationOptions = {}): Promise<SimulationResult> {
    if (this.disposed) throw Error('Simulation client is closed.')
    if (this.busy) throw Error('A simulation is already running. Wait or reset before running another.')
    const request = prepareSimulation(doc, options)
    const { signal, onProgress } = options
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
        name: 'Kinetic physics',
      })
      this.starts++
    }
    const worker = this.worker
    clearTimeout(this.idleTimer)
    return new Promise<SimulationResult>((resolve, reject) => {
      const finish = (result?: SimulationResult, error?: unknown) => {
        if (this.abortRun !== cancel) return
        this.abortRun = undefined
        clearTimeout(timeout)
        signal?.removeEventListener('abort', cancel)
        worker.onmessage = worker.onerror = worker.onmessageerror = null
        if (!result) {
          this.terminate()
          reject(error)
        } else {
          this.idleTimer = setTimeout(() => this.terminate(), 30_000)
          resolve(result)
        }
      }
      const fail = (error: unknown) => finish(undefined, error)
      const cancel = () => fail(new DOMException('Simulation cancelled.', 'AbortError'))
      this.abortRun = cancel
      const timeout = setTimeout(
        () => fail(Error('Simulation took over 30 seconds. Reduce colliders or steps.')),
        MAX_RUN_MS,
      )
      signal?.addEventListener('abort', cancel, { once: true })
      worker.onmessage = (event: MessageEvent<SimulationReply>) => {
        const reply = event.data
        if (reply.kind === 'result') finish(reply.result)
        else if (reply.kind === 'error') fail(Error(reply.message))
        else {
          try {
            onProgress?.(reply.fraction)
          } catch (error) {
            fail(error)
          }
        }
      }
      worker.onerror = (e) => {
        e.preventDefault()
        fail(Error(e.message || 'The physics worker could not start. Reload the page and try again.'))
      }
      worker.onmessageerror = () => fail(Error('The simulation result could not be read.'))
      try {
        signal?.throwIfAborted()
        const transfer = Array.from(request.meshes.values()).flatMap((m) => [
          m.vertices.buffer,
          m.indices.buffer,
        ])
        worker.postMessage(request, transfer)
      } catch (error) {
        fail(error)
      }
    })
  }
  private terminate() {
    clearTimeout(this.idleTimer)
    this.worker?.terminate()
    this.worker = undefined
  }
  cancel() {
    this.abortRun?.()
  }
  dispose() {
    this.disposed = true
    this.cancel()
    this.terminate()
  }
}
