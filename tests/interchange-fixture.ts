import { loadSculta } from 'sculta-3d'
import { vi } from 'vitest'
import type { SceneDocument } from '../src/core/schema'
import { evaluate } from '../src/core/motion'
import { GeometryClient, type Geometry } from '../src/geometry'
import { compileGeometry } from '../src/geometry/compile'
import { Assembly } from '../src/render/assembly'

export const signal = new AbortController().signal

/** Node's Blob path lacks the browser's FileReader. Use the same binary
 * GLTFExporter and GLTFLoader paths as the real worker and player. */
export async function makeAssembly(doc: SceneDocument) {
  class BlobReader {
    result?: ArrayBuffer
    onloadend?: () => void
    async readAsArrayBuffer(blob: Blob) {
      this.result = await blob.arrayBuffer()
      this.onloadend?.()
    }
  }
  vi.stubGlobal('FileReader', BlobReader)
  const engine = await loadSculta()
  class LocalGeometry extends GeometryClient {
    override async compile(def: Geometry) {
      return compileGeometry(engine, def)
    }
  }
  const model = new Assembly(new LocalGeometry())
  try {
    const staged = await model.prepare(doc, signal)
    staged.commit()
    model.pose(evaluate(doc, 0).transforms)
    return model
  } catch (e) {
    model.dispose()
    throw e
  }
}
