import { loadSculta } from 'sculta-3d/edge'
import wasmUrl from 'sculta-3d/sculta.wasm?url'
import { compileGeometry } from './compile'
import type { GeometryRequest, GeometryResponse } from './protocol'

// One long-lived engine, one isolated transactional session per component.
// The client serializes requests and can terminate this thread during eval.
const engine = loadSculta(fetch(wasmUrl))
globalThis.addEventListener('message', async ({ data }: MessageEvent<GeometryRequest>) => {
  const { id, geometry } = data
  let loaded = false
  try {
    const sculta = await engine
    loaded = true
    const result = compileGeometry(sculta, geometry)
    const response: GeometryResponse = { id, ok: true, result }
    globalThis.postMessage(response, { transfer: [result.glb] })
  } catch (error) {
    const fatal = !loaded || error instanceof WebAssembly.RuntimeError
    const message = error instanceof Error ? error.message : String(error)
    const response: GeometryResponse = {
      id,
      ok: false,
      fatal,
      error: (!loaded ? 'Could not load Sculta WASM. ' : '') + message.slice(0, 1500),
    }
    globalThis.postMessage(response)
  }
})
