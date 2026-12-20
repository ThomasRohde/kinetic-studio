import { simulate } from './engine'
import type { SimulationReply, SimulationRequest } from './protocol'

const send = (message: SimulationReply) => self.postMessage(message)
self.onmessage = async (e: MessageEvent<SimulationRequest>) => {
  try {
    const result = await simulate(e.data, (fraction) => send({ kind: 'progress', fraction }))
    send({ kind: 'result', result })
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : 'Rigid-body simulation failed.' })
  }
}
