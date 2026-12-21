import type { z } from 'zod'
import { evaluate } from '../core/motion'
import { planShots, type captureSchema } from '../render/shots'
import type { AgentPorts } from './ports'

export async function captureScene(
  ports: AgentPorts,
  args: z.output<typeof captureSchema>,
  signal: AbortSignal,
) {
  const doc = ports.preview?.() ?? ports.store.getSnapshot()
  const live = ports.viewState?.()
  const timeline = ports.timeline?.() ?? { time: 0, explode: undefined }
  const { poses, ...layout } = planShots(doc, args, live, timeline, ports.diagnostic)
  const first = layout.cells[0]
  const sampledCamera = doc.motions.some((m) => m.enabled && m.targetId === '$camera')
    ? evaluate(doc, first.time, timeline.explode).camera
    : undefined
  const info = {
    ok: true,
    projectId: doc.id,
    revision: doc.revision,
    selectionRevision: ports.store.selectionRevision,
    // Preserve the v2.1 'camera' field. 'cells' are the actual sampled views.
    camera: doc.camera,
    sampledCamera,
    cameraSource: first.cameraSource,
    actualCamera: first.camera,
    time: first.time,
    objects: doc.nodes.length,
    selection: doc.selection.slice(0, 30),
    ...layout,
  }
  if (!ports.capture)
    return { ...info, preview: false, tip: 'Viewport capture is unavailable. Use a host screenshot.' }
  if (!args.inline)
    return {
      ...info,
      preview: false,
      tip: 'Use inline:true for PNG-capable clients. Text clients can inspect world and scene_validate.',
    }
  const image = await ports.capture({ ...layout, poses }, signal)
  signal.throwIfAborted()
  const url = typeof image === 'string' ? image : image.url
  if (!url.startsWith('data:image/png;base64,') || url.length > 3_800_000)
    return { ...info, preview: false, tip: 'Try a smaller width or fewer views, or take a host screenshot.' }
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          ...info,
          preview: true,
          renderer: typeof image === 'string' ? undefined : image.renderer,
        }),
      },
      { type: 'image', mimeType: 'image/png', data: url.slice(url.indexOf(',') + 1) },
    ],
  }
}
