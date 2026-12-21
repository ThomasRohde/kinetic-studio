import {
  AudioBufferSource,
  VideoSampleSource,
  VideoSample,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from 'mediabunny'
import type { SceneDocument } from '../core'
import { baseRate } from '../sound/schema'
import type { SoundDesk } from '../sound/desk'
import { moviePlan, movieClock, storageAdvice, type MovieRange } from '../cinema/workload'
import { movieSink, type MovieSink } from '../cinema/output'
import { captureFilm, filmFrames } from '../cinema/frames'
import type { Film } from '../cinema/stage'
import type { StereoPcm } from './audio'
import type { Viewport } from './viewport'

export type MovieContainer = 'auto' | 'mp4' | 'webm'
export type VideoOptions = Omit<MovieRange, 'includeSound'> &
  Pick<Film, 'background' | 'camera' | 'quality'> & {
    container?: MovieContainer
    /** null pins the project timeline. Omission samples the live override. */
    explode?: number | null
    audio?: Pick<SoundDesk, 'stream'>
    /** Compatibility for callers already holding a short PCM mix. */
    sound?: (signal: AbortSignal, progress: (value: number) => void) => Promise<StereoPcm>
  }

async function encoders(
  options: VideoOptions,
  video: { width: number; height: number; frameRate: number; quality: Quality },
  audio: Quality,
) {
  const withSound = !!(options.audio || options.sound)
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined')
    throw Error('This browser does not support WebCodecs video encoding. Try animated GLB and WAV.')
  if (withSound && (typeof AudioEncoder === 'undefined' || typeof AudioBuffer === 'undefined'))
    throw Error(
      'This browser cannot encode movie sound. Export WAV, or clear Include sound for a silent movie.',
    )
  for (const ext of ['mp4', 'webm'] as const) {
    if (options.container && options.container !== 'auto' && options.container !== ext) continue
    const audioCodec: 'aac' | 'opus' = ext === 'mp4' ? 'aac' : 'opus'
    if (
      withSound &&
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
  const mp4 = withSound ? 'MP4 with AAC' : 'MP4'
  const webm = withSound ? 'WebM with Opus' : 'WebM'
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
      (withSound ? ', export WAV, or clear Include sound for a silent movie.' : ' or export animated GLB.'),
  )
}

async function* soundtrack(
  doc: SceneDocument,
  options: VideoOptions,
  plan: ReturnType<typeof moviePlan>,
  signal: AbortSignal,
  progress: (value: number) => void,
): AsyncGenerator<StereoPcm, void> {
  const { start, duration } = plan
  if (options.audio) {
    yield* options.audio.stream(doc, {
      signal,
      rate: baseRate,
      start,
      duration,
      view: options.camera,
      explode: options.explode,
      progress,
    })
    return
  }
  const mix = await options.sound!(signal, progress)
  if (
    !mix ||
    mix.rate !== baseRate ||
    mix.left.length !== mix.right.length ||
    mix.left.length !== Math.round(duration * baseRate)
  )
    throw Error('The rendered stereo mix does not match the movie timeline. Render the sound again.')
  for (let i = 0; i < mix.left.length; i += baseRate / 4)
    yield {
      rate: baseRate,
      left: mix.left.subarray(i, i + baseRate / 4),
      right: mix.right.subarray(i, i + baseRate / 4),
    }
}

// Treat a stalled codec as a failed job. The deadline is per operation,
// independent of the total sequence length or hardware render speed.
function encoding<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
    const cancel = () => {
      done()
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      done()
      reject(Error('The encoder stopped responding. Retry with another format or a smaller resolution.'))
    }, 120000)
    signal.addEventListener('abort', cancel, { once: true })
    work.then(
      (value) => {
        done()
        resolve(value)
      },
      (error) => {
        done()
        reject(error)
      },
    )
    if (signal.aborted) cancel()
  })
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
  const includeSound = !!(options.audio || options.sound)
  const plan = moviePlan(doc, width, { ...options, includeSound })
  if (plan.blockers.length) throw Error(plan.blockers[0])
  const { height, duration, fps, frames, bitrate, audioRate } = plan
  progress(0, 'Checking encoders')
  const film = captureFilm(view, doc, width, height, options)
  const stop = new AbortController()
  const job = AbortSignal.any([stop.signal, signal])
  let output: Output | undefined,
    sink: MovieSink | undefined,
    stage: ReturnType<typeof filmFrames> | undefined
  let audio: ReturnType<typeof soundtrack> | undefined
  let encoded = 0,
    videoPackets = 0,
    audioPackets = 0,
    phase = 'checking encoders',
    initial = true
  function count(packet: { byteLength: number }) {
    encoded += packet.byteLength
    if (sink && encoded > sink.limit)
      throw Error(
        sink.storage === 'file'
          ? 'Movie exceeds 4 GiB. Choose Compact or a shorter range.'
          : 'Movie exceeds the 160 MiB memory limit. ' + storageAdvice,
      )
  }
  try {
    // Capture sound diagnostics before the first await. At most one quarter
    // second of PCM can be waiting while codecs and storage are provisioned.
    if (includeSound)
      audio = soundtrack(doc, { ...options, explode: film.explode ?? null }, plan, job, (f) => {
        if (initial) progress(0.02 * f, 'Rendering sound')
      })
    let pending = audio?.next()
    pending?.catch(() => {})
    const quality = new Quality({ bitrate })
    const audioQuality = new Quality({ bitrate: audioRate || 192000 })
    const { ext, codec, audioCodec } = await encoding(
      encoders(options, { width, height, frameRate: fps, quality }, audioQuality),
      job,
    )
    job.throwIfAborted()
    phase = 'opening storage'
    sink = await movieSink(plan, job)
    job.throwIfAborted()
    output = new Output({
      format: ext === 'mp4' ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(),
      target: sink.target,
    })
    const source = new VideoSampleSource({
      codec,
      quality,
      onEncodedPacket: (p) => {
        videoPackets++
        count(p)
      },
    })
    // Frame-rate snapping would extend a fractional final frame.
    output.addVideoTrack(source, Math.abs(duration * fps - frames) < 1e-8 ? { frameRate: fps } : {})
    // Warm up AAC before frame zero. MP4 carries negative priming as an edit list.
    const prefix = audioCodec === 'aac' ? 2048 : 0
    const track =
      audio &&
      new AudioBufferSource(
        {
          codec: audioCodec,
          quality: audioQuality,
          onEncodedPacket: (p) => {
            audioPackets++
            count(p)
          },
        },
        { startTimestamp: -prefix / baseRate },
      )
    if (track) output.addAudioTrack(track)
    phase = 'starting the encoder'
    await encoding(output.start(), job)
    if (track && prefix)
      await encoding(
        track.add(new AudioBuffer({ numberOfChannels: 2, length: prefix, sampleRate: baseRate })),
        job,
      )
    const format = ext.toUpperCase() + (track ? ' + ' + (audioCodec === 'aac' ? 'AAC' : 'Opus') : '')
    stage = filmFrames(film, job)
    const samples = Math.round(duration * baseRate)
    let cursor = 0

    for (let i = 0; i < frames; i++) {
      job.throwIfAborted()
      const { time, pts, end } = movieClock(plan, i)
      // Interleave on absolute sample indices. Never round each frame to
      // its own number of samples. A partial final frame ends at duration.
      if (track && audio) {
        phase = 'writing audio'
        while (cursor < samples && cursor < end * baseRate) {
          const block = await (pending ?? audio.next())
          pending = undefined
          job.throwIfAborted()
          if (block.done) throw Error('The rendered stereo mix ended before the movie.')
          const { left, right, rate } = block.value
          if (
            !left.length ||
            left.length !== right.length ||
            rate !== baseRate ||
            cursor + left.length > samples
          )
            throw Error('A stereo block does not match the movie clock. Render again.')
          const buffer = new AudioBuffer({ numberOfChannels: 2, length: left.length, sampleRate: baseRate })
          buffer.getChannelData(0).set(left)
          buffer.getChannelData(1).set(right)
          await encoding(track.add(buffer), job)
          cursor += left.length
        }
      }
      initial = false
      const position = i + 1 + ' / ' + frames
      phase = 'rendering frame ' + position
      progress(0.02 + (0.96 * i) / frames, 'Rendering ' + position)
      const frame = await stage.expose({ time, pts, end })
      try {
        job.throwIfAborted()
        const sample = new VideoSample(frame, { timestamp: pts, duration: end - pts })
        try {
          progress(0.02 + (0.96 * (i + 0.5)) / frames, 'Encoding ' + format + ' · ' + position)
          phase = 'encoding frame ' + position
          await encoding(source.add(sample), job)
        } finally {
          sample.close()
        }
      } finally {
        frame.close()
      }
      if (!stage.offscreen && !(i % 3)) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    if (audio && (cursor !== samples || !(await audio.next()).done))
      throw Error('The stereo mix and movie sample counts differ. Render again.')
    source.close()
    track?.close()
    job.throwIfAborted()
    progress(0.99, 'Finishing ' + format)
    phase = 'finalizing ' + format
    await encoding(output.finalize(), job)
    job.throwIfAborted()
    if (videoPackets !== frames)
      throw Error(
        'The video encoder returned ' +
          videoPackets +
          ' frames instead of ' +
          frames +
          '. Try another format.',
      )
    if (track && !audioPackets)
      throw Error('The sound encoder returned no packets. Try another format or export WAV.')
    phase = 'reading the completed movie'
    const result = await sink.complete('video/' + ext)
    job.throwIfAborted()
    progress(1, 'Ready')
    return {
      ext,
      ...result,
      summary: {
        storage: sink.storage,
        videoPackets,
        audioPackets,
        encodedBytes: encoded,
        audioSamples: cursor,
        codec,
        audioCodec: track ? audioCodec : undefined,
        width,
        height,
        duration,
        fps,
        offscreen: stage.offscreen,
      },
    }
  } catch (error) {
    stop.abort()
    const cleanup = async () => {
      if (output && output.state !== 'finalized') await output.cancel().catch(() => {})
      await sink?.discard()
    }
    // A broken native flush must not hold the next job hostage. Keep the
    // pending cleanup alive even if the driver exceeds the grace period.
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      cleanup(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 3000)
      }),
    ])
    clearTimeout(timer)
    signal.throwIfAborted()
    if (error instanceof DOMException)
      throw new DOMException(
        'Stopped while ' +
          phase +
          ' (' +
          (sink?.storage ?? 'initialization') +
          ', ' +
          Math.ceil(encoded / 1048576) +
          ' MiB). ' +
          error.message +
          (error.name === 'QuotaExceededError'
            ? ' Free browser storage or close other encoders. Retry with Compact or a shorter range.'
            : ' Try another movie format or a smaller resolution.' +
              (includeSound ? ' You can also export WAV.' : '')),
        error.name,
      )
    throw error
  } finally {
    stop.abort()
    stage?.dispose()
    await audio?.return().catch(() => {})
  }
}
