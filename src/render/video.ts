import * as T from 'three'
import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from 'mediabunny'
import { evaluate, type SceneDocument } from '../core'
import { baseRate, soundDuration } from '../sound/schema'
import type { StereoPcm } from './audio'
import { cloneAssembly } from './glb'
import { assignPose } from './assembly'
import { LightStage } from './lights'
import { focusDepth } from './lens'
import { Rig } from './rig'
import { machined } from './finish'
import type { Viewport } from './viewport'

const maxMovieBytes = 160 * 1024 * 1024
const sizeLimit = 'Movie exceeds 160 MiB. Choose Compact, reduce the width or shorten the timeline.'

export type MovieContainer = 'auto' | 'mp4' | 'webm'
export type VideoOptions = {
  container?: MovieContainer
  compact?: boolean
  sound?: (signal: AbortSignal, progress: (value: number) => void) => Promise<StereoPcm>
}

async function encoders(
  options: VideoOptions,
  video: { width: number; height: number; frameRate: number; quality: Quality },
  audio: Quality,
) {
  if (typeof VideoEncoder === 'undefined')
    throw Error('This browser does not support WebCodecs video encoding. Try animated GLB and WAV.')
  if (options.sound && (typeof AudioEncoder === 'undefined' || typeof AudioBuffer === 'undefined'))
    throw Error(
      'This browser cannot encode movie sound. Export WAV, or clear Include sound for a silent movie.',
    )
  for (const ext of ['mp4', 'webm'] as const) {
    if (options.container && options.container !== 'auto' && options.container !== ext) continue
    const audioCodec: 'aac' | 'opus' = ext === 'mp4' ? 'aac' : 'opus'
    if (
      options.sound &&
      !(await canEncodeAudio(audioCodec, {
        numberOfChannels: 2,
        sampleRate: baseRate,
        quality: audio,
      }))
    )
      continue
    const codec = await getFirstEncodableVideoCodec(ext === 'mp4' ? ['avc'] : ['vp9', 'vp8'], video)
    if (codec) return { ext, codec, audioCodec } as const
  }
  const mp4 = options.sound ? 'MP4 with AAC' : 'MP4'
  const webm = options.sound ? 'WebM with Opus' : 'WebM'
  const format = options.container === 'mp4' ? mp4 : options.container === 'webm' ? webm : mp4 + ' or ' + webm
  const alternate =
    options.container === 'mp4'
      ? 'Try WebM'
      : options.container === 'webm'
        ? 'Try MP4'
        : 'Try a smaller resolution'
  throw Error(
    'No supported encoder for ' +
      format +
      ' at these settings. ' +
      alternate +
      (options.sound
        ? ', export WAV, or clear Include sound for a silent movie.'
        : ' or export animated GLB.'),
  )
}

/** Isolated render, deterministic timestamps. Concurrent edits to the live viewport
 * never change a frame in this export. The browser may take longer than real time. */
export async function video(
  view: Viewport,
  doc: SceneDocument,
  width: number,
  signal: AbortSignal,
  progress: (value: number, stage?: string) => void,
  options: VideoOptions = {},
) {
  signal.throwIfAborted()
  const { duration, fps } = doc.timeline
  // Avoid a zero-length final frame from e.g. 1.1 * 100 = 110.00000000000001.
  const frames = Math.ceil(duration * fps - 1e-8)
  if (frames > 1800) throw Error('Use a shorter timeline or lower fps to stay within 1,800 frames.')
  if (options.sound && duration > soundDuration)
    throw Error('Shorten the timeline to ' + soundDuration + ' seconds for sound, or clear Include sound.')
  const height = Math.max(2, 2 * Math.round(width / view.rig.aspect / 2))
  if (height > 2160)
    throw Error('Widen your viewport or reduce the export width. Maximum height is 2,160 px.')
  const bitrate = Math.round(
    options.compact
      ? Math.min(9e6, Math.max(1e6, width * height * fps * 0.1))
      : Math.min(21e6, Math.max(3e6, width * height * fps * 0.23)),
  )
  const audioRate = options.compact ? 128000 : 192000
  if ((duration * (bitrate + (options.sound ? audioRate : 0))) / 8 > maxMovieBytes) throw Error(sizeLimit)

  const { basis, anchors, dispose } = cloneAssembly(view.model)
  const { explode } = view.timeline()
  const stageBox = view.model.stage(doc, explode)
  let renderer: T.WebGLRenderer | undefined, camera: Rig | undefined, lights: LightStage | undefined
  let output: Output | undefined
  const cancel = () => {
    if (output?.state === 'started') void output.cancel().catch(() => {})
  }
  let encoded = 0
  function count(packet: { byteLength: number }) {
    encoded += packet.byteLength
    if (encoded > maxMovieBytes) throw Error(sizeLimit)
  }
  try {
    progress(0, 'Checking encoders')
    const quality = new Quality({ bitrate })
    const audioQuality = new Quality({ bitrate: audioRate })
    const { ext, codec, audioCodec } = await encoders(
      options,
      { width, height, frameRate: fps, quality },
      audioQuality,
    )
    signal.throwIfAborted()
    const mix = await options.sound?.(signal, (p) => progress(p * 0.15, 'Rendering sound'))
    signal.throwIfAborted()
    if (
      options.sound &&
      (!mix ||
        mix.rate !== baseRate ||
        mix.left.length !== mix.right.length ||
        Math.abs(mix.left.length - duration * baseRate) > 1)
    )
      throw Error('The rendered stereo mix does not match the movie timeline. Render the sound again.')

    const root = basis.children[0]
    root.traverseVisible((o) => {
      if (o instanceof T.Mesh)
        for (const m of [o.material].flat()) if (m instanceof T.MeshStandardMaterial) machined(m)
    })
    const scene = new T.Scene()
    scene.add(root)
    renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setSize(width, height, false)
    renderer.toneMapping = view.renderer.toneMapping
    renderer.toneMappingExposure = view.renderer.toneMappingExposure
    camera = new Rig(
      renderer.domElement,
      () => {},
      () => {},
    )
    lights = new LightStage(scene, renderer)
    const target = new BufferTarget()
    output = new Output({
      format: ext === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(),
      target,
    })
    const source = new CanvasSource(renderer.domElement, { codec, quality, onEncodedPacket: count })
    // Setting frameRate snaps *all* durations to whole frames, including a partial last frame.
    output.addVideoTrack(source, Math.abs(duration * fps - frames) < 1e-8 ? { frameRate: fps } : {})
    let packets = 0
    // Warm up AAC before frame zero. Some encoders attenuate the first ~10 ms
    // even after delay compensation. MP4 carries the negative start as an edit list.
    const prefix = audioCodec === 'aac' ? 2048 : 0
    const track =
      mix &&
      new AudioBufferSource(
        {
          codec: audioCodec,
          quality: audioQuality,
          onEncodedPacket: (packet) => {
            count(packet)
            packets++
          },
        },
        { startTimestamp: -prefix / baseRate },
      )
    if (track) output.addAudioTrack(track)
    const stage =
      'Encoding ' + ext.toUpperCase() + (track ? ' + ' + (audioCodec === 'aac' ? 'AAC' : 'Opus') : '')
    const start = mix ? 0.15 : 0
    progress(start, stage)
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel)
    await output.start()
    signal.throwIfAborted()
    if (track && prefix)
      await track.add(new AudioBuffer({ numberOfChannels: 2, length: prefix, sampleRate: baseRate }))
    let cursor = 0
    for (let i = 0; i < frames; i++) {
      signal.throwIfAborted()
      const end = Math.min(duration, (i + 1) / fps)
      // Consecutive buffers let Mediabunny compensate codec priming once. Interleave
      // by sample index, without rounding each video frame to a number of audio samples.
      if (track && mix) {
        while (cursor < mix.left.length && cursor < end * baseRate) {
          const next = Math.min(mix.left.length, cursor + baseRate / 4)
          const block = new AudioBuffer({ numberOfChannels: 2, length: next - cursor, sampleRate: baseRate })
          block.getChannelData(0).set(mix.left.subarray(cursor, next))
          block.getChannelData(1).set(mix.right.subarray(cursor, next))
          await track.add(block)
          signal.throwIfAborted()
          cursor = next
        }
      }
      const frame = evaluate(doc, i / fps, explode)
      for (const [id, anchor] of anchors) assignPose(anchor, anchor.children[0], frame.transforms.get(id)!)
      camera.write(frame.camera, width / height)
      root.updateMatrixWorld(true)
      focusDepth(camera.camera, root, camera.camera.position.distanceTo(camera.controls.target))
      if (!i) lights.update(doc.lighting, stageBox)
      lights.render(camera.camera)
      await source.add(i / fps, end - i / fps)
      progress(start + ((0.98 - start) * (i + 1)) / frames, stage)
      if (i % 5 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    source.close()
    track?.close()
    signal.throwIfAborted()
    progress(0.99, 'Finishing movie')
    await output.finalize()
    signal.throwIfAborted()
    if (track && !packets)
      throw Error('The sound encoder returned no packets. Try another format or export WAV.')
    progress(1, 'Ready')
    return { ext, blob: new Blob([target.buffer!], { type: 'video/' + ext }) }
  } catch (e) {
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {})
    signal.throwIfAborted()
    if (output && e instanceof DOMException)
      throw Error(
        e.message +
          ' Try another movie format or a smaller resolution.' +
          (options.sound ? ' You can also export WAV.' : ''),
      )
    throw e
  } finally {
    signal.removeEventListener('abort', cancel)
    dispose()
    camera?.dispose()
    lights?.dispose()
    renderer?.dispose()
    renderer?.forceContextLoss()
  }
}
