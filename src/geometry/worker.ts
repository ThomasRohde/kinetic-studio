import { loadSculta } from 'sculta-3d/edge'
import wasmUrl from 'sculta-3d/sculta.wasm?url'
import { compileGeometry } from './compile'
import { geometryIssues, type GeometryRequest, type GeometryResponse, type GeometryPhase } from './protocol'

// One long-lived engine, one isolated transactional session per component.
// The client serializes requests and can terminate this thread during eval.
let engine: ReturnType<typeof loadSculta> | undefined
globalThis.addEventListener('message', async ({ data }: MessageEvent<GeometryRequest>) => {
  const { id, geometry } = data
  const stage = (phase: GeometryPhase) => globalThis.postMessage({ id, phase } satisfies GeometryResponse)
  let loaded = false
  try {
    if (!engine) {
      stage('initializing')
      engine = loadSculta(fetch(wasmUrl))
    }
    const sculta = await engine
    loaded = true
    stage('evaluating')
    const result = compileGeometry(sculta, geometry, () => stage('serializing'))
    stage('transferring')
    const response: GeometryResponse = { id, ok: true, result }
    globalThis.postMessage(response, { transfer: [result.glb] })
  } catch (error) {
    const fatal = !loaded || error instanceof WebAssembly.RuntimeError
    const message = error instanceof Error ? error.message : String(error)
    const response: GeometryResponse = {
      id,
      ok: false,
      fatal,
      issues: geometryIssues(error),
      error: (!loaded ? 'Could not load Sculta WASM. ' : '') + message.slice(0, 1500),
    }
    globalThis.postMessage(response)
  }
})
