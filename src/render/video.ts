import * as T from 'three'
import {
  BufferTarget,
  CanvasSource,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from 'mediabunny'
import { evaluate, type SceneDocument } from '../core'
import { cloneAssembly } from './glb'
import { assignPose } from './assembly'
import { LightStage } from './lights'
import { Rig } from './rig'
import { machined } from './finish'
import type { Viewport } from './viewport'

/** Isolated render, deterministic timestamps. Concurrent edits to the live viewport
 * never change a frame in this export. The browser may take longer than real time. */
export async function video(
  view: Viewport,
  doc: SceneDocument,
  width: number,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  signal.throwIfAborted()
  const { duration, fps } = doc.timeline
  const frames = Math.ceil(duration * fps)
  if (frames > 1800) throw Error('Use a shorter timeline or lower fps to stay within 1,800 frames.')
  if (!('VideoEncoder' in window))
    throw Error('This browser does not support WebCodecs video encoding. Try animated GLB.')
  const height = Math.max(2, 2 * Math.round(width / view.rig.aspect / 2))
  if (height > 2160)
    throw Error('Widen your viewport or reduce the export width. Maximum height is 2,160 px.')
  const { basis, anchors, dispose } = cloneAssembly(view.model)
  const root = basis.children[0]
  root.traverseVisible((o) => {
    if (o instanceof T.Mesh)
      for (const m of [o.material].flat()) if (m instanceof T.MeshStandardMaterial) machined(m)
  })
  const { explode } = view.timeline()
  const quality = new Quality({
    bitrate: Math.round(Math.min(20000000, Math.max(3000000, width * height * fps * 0.23))),
  })
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], {
    width,
    height,
    frameRate: fps,
    quality,
  })
  signal.throwIfAborted()
  if (!codec)
    throw Error('No supported WebCodecs encoder at this resolution. Reduce the width or use animated GLB.')
  const mp4 = codec === 'avc'
  const output = new Output({
    format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target: new BufferTarget(),
  })
  const scene = new T.Scene()
  scene.add(root)
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  let camera: Rig | undefined, lights: LightStage | undefined
  try {
    renderer.setSize(width, height, false)
    renderer.toneMapping = view.renderer.toneMapping
    renderer.toneMappingExposure = view.renderer.toneMappingExposure
    camera = new Rig(
      renderer.domElement,
      () => {},
      () => {},
    )
    lights = new LightStage(scene, renderer)
    const source = new CanvasSource(renderer.domElement, { codec, quality })
    output.addVideoTrack(source, { frameRate: fps })
    await output.start()
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted()
      const frame = evaluate(doc, i / fps, explode)
      for (const [id, anchor] of anchors) assignPose(anchor, anchor.children[0], frame.transforms.get(id)!)
      camera.write(frame.camera, width / height)
      root.updateMatrixWorld(true)
      if (!i) lights.update(doc.lighting, new T.Box3().setFromObject(root))
      renderer.render(scene, camera.camera)
      await source.add(i / fps, Math.min(1 / fps, duration - i / fps))
      progress((i + 1) / frames)
      if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    source.close()
    signal.throwIfAborted()
    await output.finalize()
    signal.throwIfAborted()
    const type = mp4 ? 'video/mp4' : 'video/webm'
    return { ext: mp4 ? 'mp4' : 'webm', blob: new Blob([output.target.buffer!], { type }) }
  } catch (e) {
    await output.cancel().catch(() => {})
    throw e
  } finally {
    dispose()
    camera?.dispose()
    lights?.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
