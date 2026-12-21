import { runExport, type Request } from './run'

// Each export owns its worker. Termination also interrupts synchronous
// WebAssembly simplification and GLTFExporter serialization.
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const value = await runExport(data, new AbortController().signal, (progress, stage) =>
      self.postMessage({ progress, stage }),
    )
    self.postMessage({ value })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) })
  }
}
