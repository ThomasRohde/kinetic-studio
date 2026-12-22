import { Matrix4 } from 'three'
import { windAt } from './schema'
import { bakeFabric, fabric } from './people/fabric'
import type { FabricInput, FabricReply } from './fabricJob'

const send = (d: FabricReply) => self.postMessage(d)
self.onmessage = async ({ data }: MessageEvent<FabricInput>) => {
  try {
    const { options, climate, duration } = data
    const link = data.link
      ? { mechanism: data.link.mechanism, matrix: new Matrix4().fromArray(data.link.matrix) }
      : undefined
    const weather = {
      direction: climate.direction,
      key: JSON.stringify(climate),
      sample: (t: number) => windAt(climate, t),
    }
    const bake = await bakeFabric(options, link, weather, duration, undefined, (progress) =>
      send({ progress: progress * 0.85 }),
    )
    const check = fabric({
      ...options,
      bake,
      simulation: options.simulation && { ...options.simulation, pause: undefined },
    })
    let stretch = 0,
      penetration = 0,
      affectedArea = 0
    for (let i = 0; i < bake.frames; i++) {
      check.sample((options.simulation?.start ?? 0) + i / bake.fps, weather, link)
      const result = check.status()
      if (result.state !== 'baked') throw Error('Fabric key or data mismatch. Check cloth settings.')
      for (const layer of result.layers) {
        stretch = Math.max(stretch, layer.stretch)
        penetration = Math.max(penetration, layer.depth)
        affectedArea = Math.max(affectedArea, layer.overlap)
      }
      if (i % 240 === 0) send({ progress: 0.85 + (0.15 * i) / bake.frames })
    }
    send({ bake, stretch, penetration, affectedArea })
  } catch (e) {
    send({ error: e instanceof Error ? e.message : 'Could not prepare cloth.' })
  }
}
