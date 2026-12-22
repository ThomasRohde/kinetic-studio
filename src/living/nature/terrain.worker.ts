import { generateTerrain, mapRecords, transfers } from './terrainData'
import { terrainSchema } from './schema'

self.onmessage = ({ data }) => {
  try {
    const options = terrainSchema.parse(data.options)
    const result = data.mapOnly ? mapRecords(options) : generateTerrain(options)
    self.postMessage({ ok: true, data: result }, { transfer: transfers(result) })
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : 'Unable to prepare the terrain.',
    })
  }
}
