import type { Studio } from '../studio'
import {
  disposeGlb,
  indexAsset,
  partBounds,
  readGlb,
  setVisible,
  subtree,
  type Rig,
} from '../../runtime/kinetic'
import { Player } from '../../runtime/motion'
import { Viewport } from '../../runtime/viewport'
import { exportGame, type GameOptions, type LevelReport } from './index'

export type Variant = 'medium' | 'distant' | 'collision'

/** Round-trip the delivered GLBs with the independent player. A model edit
 * invalidates both sides. The live editor scene is never transformed here. */
export async function compare(
  studio: Studio,
  canvas: HTMLCanvasElement,
  options: GameOptions,
  variant: Variant,
  signal: AbortSignal,
  progress: (value: number, stage: string) => void,
) {
  const { doc, model } = studio
  const { time, explode } = studio.view.timeline()
  const rigs: Rig[] = [],
    stats: LevelReport[] = []
  let view: Viewport | undefined,
    split = 0.5,
    request = 0
  function guard() {
    signal.throwIfAborted()
    if (studio.doc !== doc) throw Error('The project changed. Run the comparison again.')
  }
  function invalidate() {
    if (request) return
    request = requestAnimationFrame(() => {
      request = 0
      view?.draw(rigs[0], rigs[1], split)
    })
  }
  function dispose() {
    cancelAnimationFrame(request)
    view?.dispose()
    for (const rig of rigs) disposeGlb(rig.asset)
    rigs.length = 0
    signal.removeEventListener('abort', dispose)
  }
  signal.addEventListener('abort', dispose, { once: true })
  const base = options.profile === 'static' ? 'static' : 'runtime'
  try {
    for (const [index, lod] of (['full', variant] as const).entries()) {
      guard()
      const profile = lod === 'collision' ? 'collision' : base
      const ratio =
        options.profile === 'bundle' && options.ratio && lod === 'medium'
          ? Math.sqrt(options.ratio)
          : options.ratio
      const maxErrorMm =
        options.profile === 'bundle' && options.maxErrorMm && lod === 'medium'
          ? Math.max(1e-5, options.maxErrorMm / 3)
          : options.maxErrorMm
      const next: GameOptions = {
        ...options,
        profile,
        lod: lod === 'collision' ? 'full' : lod,
        ratio,
        maxErrorMm,
      }
      const { blob, report } = await exportGame(doc, model, next, {
        time,
        explode,
        signal,
        progress: (p, stage) => progress((index + p) * 0.46, lod + ' · ' + stage),
      })
      guard()
      stats.push(report.levels[0])
      const asset = await readGlb(blob, signal)
      const rig = indexAsset(asset)
      rigs.push(rig)
      const player = new Player(rig)
      player.seek(time)
      // Keep the posed scene for inspection. No playback loop or timers.
      guard()
    }
    progress(0.94, 'Preparing the split view')
    view = new Viewport(canvas, invalidate)
    view.quality(Math.min(1.5, devicePixelRatio))
    function frame(selected: boolean) {
      const ids = selected ? subtree(rigs[0], doc.selection) : undefined
      for (const rig of rigs) setVisible(rig, (id) => !ids || ids.has(id))
      const bounds = partBounds(rigs[0])
      if (bounds.isEmpty()) {
        for (const rig of rigs) setVisible(rig, () => true)
        studio.message('No visible meshes in the selection. Showing the whole model.')
      }
      view!.frame(bounds.isEmpty() ? partBounds(rigs[0]) : bounds)
    }
    frame(false)
    return {
      stats,
      frame,
      split: (fraction: number) => {
        split = fraction
        invalidate()
      },
    }
  } catch (e) {
    dispose()
    throw e
  }
}
