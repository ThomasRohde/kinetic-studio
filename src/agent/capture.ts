import type { z } from 'zod'
import { cameraAt } from '../core/motion'
import { directedCamera } from '../render/preview'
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
  const plan = planShots(doc, args, live, timeline, ports.diagnostic)
  const { poses: _poses, drawing: _drawing, ...layout } = plan
  const first = layout.cells[0]
  const sampledCamera = directedCamera(doc) ? cameraAt(doc, first.time) : undefined
  const info = {
    ok: true,
    projectId: doc.id,
    revision: doc.revision,
    selectionRevision: ports.store.selectionRevision,
    viewRevision: ports.store.viewRevision,
    // Preserve the v2.1 'camera' field. 'cells' are the actual sampled views.
    camera: doc.camera,
    sampledCamera,
    cameraSource: first.cameraSource,
    actualCamera: first.camera,
    time: first.time,
    objects: doc.nodes.length,
    selection: doc.selection.slice(0, 30),
    ...layout,
    ...(layout.inspection
      ? {
          replay: {
            captions: layout.cells
              .slice(0, args.cameras?.length ?? args.views?.length ?? 1)
              .map((c) => c.view),
            cameras: layout.cells
              .slice(0, args.cameras?.length ?? args.views?.length ?? 1)
              .map((c) => c.camera),
            lighting: layout.lighting,
            explode: layout.explode,
            stage: layout.stage,
            width: layout.cellWidth,
            height: layout.cellHeight,
            columns: layout.columns,
            times: args.times ?? [first.time],
            labels: layout.labels,
          },
          replayNote: layout.fixedFrame
            ? 'Use these exact lenses and the same inspection options to compare revisions.'
            : 'First timestamp lenses only. Use fixedFrame:true for a common series.',
        }
      : {}),
  }
  if (args.estimate)
    return {
      ...info,
      preview: false,
      tip: 'Workload estimate only. Omit estimate and set inline:true to render.',
    }
  if (!ports.capture)
    return { ...info, preview: false, tip: 'Viewport capture is unavailable. Use a host screenshot.' }
  if (!args.inline)
    return {
      ...info,
      preview: false,
      tip: 'Use inline:true for PNG-capable clients. Text clients can inspect world and scene_validate.',
    }
  const image = await ports.capture(plan, signal)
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
