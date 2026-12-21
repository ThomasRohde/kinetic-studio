// Development-only audit. The project supplies cue times, the studio WAV
// supplies the reference waveform, and ffprobe / FFmpeg decode the movie.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { runnerImport } from 'vite'

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    wav: { type: 'string' },
    movie: { type: 'string' },
    fps: { type: 'string', default: '60' },
    size: { type: 'string' },
    strikes: { type: 'string' },
    driven: { type: 'boolean' },
    json: { type: 'string' },
    help: { type: 'boolean' },
  },
})
if (values.help || !values.project || !values.wav || !values.movie) {
  console.log(
    'node scripts/verify-films.mjs --project scene.kinetic --wav mix.wav --movie movie.mp4 [--fps 60] [--size 1920x1080] [--strikes strikes.json | --driven] [--json report.json]',
  )
  process.exit(values.help ? 0 : 1)
}
const fps = Number(values.fps),
  rate = 48000
assert(Number.isInteger(fps) && fps > 0 && fps <= 240, 'Expected a film frame rate from 1 to 240.')
if (values.json)
  assert(
    values.json.endsWith('.json') &&
      ![values.movie, values.wav, values.project, values.strikes]
        .filter(Boolean)
        .some((file) => path.resolve(file) === path.resolve(values.json)),
    'Choose a separate .json report file.',
  )
const sha = (data) => createHash('sha256').update(data).digest('hex')
const round = (x, places = 6) => Number(x.toFixed(places))
const failures = []
function check(condition, message) {
  if (!condition) failures.push(message)
}
const run = (program, args) =>
  execFileSync(program, ['-v', 'error', ...args], { maxBuffer: 256 * 1024 * 1024, windowsHide: true })
const movie = path.resolve(values.movie)

// Use the same versioned 16-byte envelope and document validation as the
// importer. Verify the manifest payloads without creating a browser asset pool.
async function readProject() {
  const {
    module: { importProject },
  } = await runnerImport(path.resolve('src/assets/package.ts'))
  const binary = await readFile(values.project)
  const doc = await importProject(new Blob([binary]), {
    async hydrate(d, blobs) {
      for (const [i, asset] of d.assets.entries()) {
        assert.equal(
          sha(new Uint8Array(await blobs[i].arrayBuffer())),
          asset.hash,
          'Asset checksum for ' + asset.name,
        )
      }
    },
  })
  const bake = doc.physics?.bake
  const {
    module: { planSound },
  } = await runnerImport(path.resolve('src/sound/events.ts'))
  const {
    module: { controls },
  } = await runnerImport(path.resolve('src/sound/curves.ts'))
  const score = planSound(doc, {}, { production: true })
  assert(!score.dropped, 'The sound planner dropped events.')
  if (values.driven) {
    // At 48 kHz the trigger clock is the rounded sample index. Overlapping
    // sounds share a mix, so check correlation of the rendered stereo mix
    // around each instant, not whether a separate attack can be isolated.
    assert(!values.strikes && !doc.physics?.enabled, 'Use --driven only for unbaked mechanical films.')
    const groups = new Map()
    for (const hit of score.hits) {
      const tick = Math.round(hit.time * rate)
      if (!groups.has(tick)) groups.set(tick, { tick, sources: [] })
      for (const strike of hit.strikes) groups.get(tick).sources.push(strike.sourceId)
    }
    // A continuous take has no attacks. Sample the planner's regular
    // 120 Hz grid every 100 ms while drives move. Ignore near-zero
    // speeds to avoid correlating silence or a residual reverb tail.
    const continuous = !score.hits.length
    if (continuous) {
      for (const stream of score.streams) {
        for (const { time, speed } of controls(stream)) {
          const tick = Math.round(time * rate)
          if (tick % (rate / 10) !== 0 || speed < 0.05 || time + 0.028 > doc.timeline.duration) continue
          if (!groups.has(tick)) groups.set(tick, { tick, sources: [] })
          const { sources } = groups.get(tick)
          if (!sources.includes(stream.sourceId)) sources.push(stream.sourceId)
        }
      }
    }
    assert(groups.size >= 3, 'Expected at least three distinct triggers or active drive samples.')
    return {
      project: {
        name: doc.name,
        sha256: sha(binary),
        duration: doc.timeline.duration,
        authoredFps: doc.timeline.fps,
        triggerRate: rate,
        timing: continuous ? 'active drives at 100 ms intervals' : 'triggers',
        events: score.hits.length,
        streams: score.streams.length,
        distinctTimes: groups.size,
      },
      groups: [...groups.values()].sort((a, b) => a.tick - b.tick),
    }
  }
  assert(doc.physics?.enabled && bake?.acoustic, 'A baked physical contact recording is required.')
  assert(!bake.acoustic.overflow, 'The contact recording overflowed.')
  const impacts = score.hits.filter((hit) => hit.kind === 'impact')
  const musical = impacts.filter((hit) => hit.strikes.some((v) => v.pitched))
  const { pairs, values: rows } = bake.acoustic
  const recorded = new Set()
  for (let i = 0; i < rows.length; i += 12) {
    const pair = pairs[rows[i + 1]]
    if (rows[i + 9] > 0) recorded.add([rows[i], pair.a, pair.b].join('/'))
  }
  for (const { contact: c, time } of impacts) {
    assert(
      recorded.has([c.tick, c.a, c.b].join('/')) && time === c.tick / bake.hz,
      'Impact without source contact at ' + time,
    )
  }
  if (values.strikes) {
    const signature = (hits) =>
      hits
        .flatMap((h) =>
          h.strikes
            .filter((v) => v.pitched)
            .map((v) =>
              [h.contact.tick, h.contact.a, h.contact.b, v.sourceId, round(h.time), round(v.hz, 3)].join('/'),
            ),
        )
        .sort()
    const expected = JSON.parse(await readFile(values.strikes, 'utf8'))
    assert.deepEqual(signature(musical), signature(expected), 'Strike list differs from the project.')
  }

  // Distinct bars struck on the same tick share one observable mix onset.
  const groups = new Map()
  for (const hit of musical.length ? musical : impacts) {
    const { tick } = hit.contact
    if (!groups.has(tick)) groups.set(tick, { tick, sources: [] })
    for (const v of hit.strikes) if (v.pitched || !musical.length) groups.get(tick).sources.push(v.sourceId)
  }
  assert(groups.size >= 3, 'Expected at least three distinct contact times.')
  return {
    project: {
      name: doc.name,
      sha256: sha(binary),
      duration: doc.timeline.duration,
      authoredFps: doc.timeline.fps,
      physicsHz: bake.hz,
      steps: bake.steps,
      impacts: impacts.length,
      notes: musical.reduce((n, h) => n + h.strikes.filter((v) => v.pitched).length, 0),
      distinctTimes: groups.size,
      checkedStrikeList: !!values.strikes,
    },
    groups: [...groups.values()],
  }
}

function reference(bytes, samples) {
  assert(
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 16) === 'WAVEfmt ' &&
      bytes.readUInt32LE(4) === bytes.length - 8 &&
      bytes.readUInt32LE(16) === 16 &&
      bytes.readUInt16LE(20) === 1 &&
      bytes.readUInt16LE(22) === 2 &&
      bytes.readUInt32LE(24) === rate &&
      bytes.toString('ascii', 36, 40) === 'data',
    'Use a stereo 48 kHz PCM WAV downloaded from the studio.',
  )
  const bits = bytes.readUInt16LE(34)
  assert(
    [16, 24].includes(bits) &&
      bytes.length === 44 + (samples * bits) / 4 &&
      bytes.readUInt32LE(40) === bytes.length - 44,
    'WAV bit depth or timeline length mismatch.',
  )
  const data = new Float32Array(samples * 2)
  for (let i = 0; i < data.length; i++)
    data[i] = bytes.readIntLE(44 + (i * bits) / 8, bits / 8) / 2 ** (bits - 1)
  return { bits, data }
}

function probe(duration, samples) {
  const entries = [
    'format=format_name,duration,size',
    'stream=codec_type,codec_name,start_time,duration,width,height,avg_frame_rate,nb_read_frames,channels,sample_rate',
    'frame=media_type,best_effort_timestamp_time,nb_samples',
  ].join(':')
  const { streams, frames, format } = JSON.parse(
    run('ffprobe', [
      '-threads',
      '2',
      '-show_frames',
      '-count_frames',
      '-show_entries',
      entries,
      '-of',
      'json',
      movie,
    ]),
  )
  const v = streams.find((s) => s.codec_type === 'video'),
    a = streams.find((s) => s.codec_type === 'audio')
  assert(
    streams.length === 2 &&
      format.format_name.split(',').includes('mp4') &&
      v?.codec_name === 'h264' &&
      a?.codec_name === 'aac',
    'Expected one H.264 video track and one AAC audio track in MP4.',
  )
  assert(a.channels === 2 && Number(a.sample_rate) === rate, 'Expected 48 kHz stereo AAC.')
  const size = v.width + 'x' + v.height
  if (values.size) check(size === values.size, 'Unexpected movie size ' + size)
  const [num, den] = v.avg_frame_rate.split('/').map(Number)
  const video = frames.filter((f) => f.media_type === 'video'),
    audio = frames.filter((f) => f.media_type === 'audio')
  const expectedFrames = Math.ceil(duration * fps - 1e-8)
  check(
    video.length === expectedFrames && Number(v.nb_read_frames) === video.length,
    'Unexpected decoded frame count.',
  )
  // A partial final frame raises the measured average above the nominal rate.
  check(Math.abs(num / den - expectedFrames / duration) < 0.001, 'Unexpected movie frame rate.')
  check(
    Math.abs(Number(v.start_time)) < 0.001 && Math.abs(Number(a.start_time)) < 0.001,
    'Nonzero stream origin.',
  )
  check(Math.abs(Number(v.duration) - duration) < 0.001, 'Video duration differs from timeline.')
  check(
    [a.duration, format.duration].every((d) => Math.abs(Number(d) - duration) < 0.045),
    'Unexpected audio or container tail.',
  )
  const maxVideoError = video.reduce(
    (max, f, i) => Math.max(max, Math.abs(Number(f.best_effort_timestamp_time) - i / fps)),
    0,
  )
  let expected = 0,
    maxAudioError = 0
  for (const f of audio) {
    maxAudioError = Math.max(maxAudioError, Math.abs(Number(f.best_effort_timestamp_time) * rate - expected))
    expected += f.nb_samples
  }
  check(maxVideoError < 0.001, 'Irregular or shifted video timestamps.')
  check(maxAudioError <= 1.1, 'Irregular or shifted audio timestamps.')
  const pcm = run('ffmpeg', ['-xerror', '-i', movie, '-map', '0:a:0', '-f', 'f32le', 'pipe:1'])
  assert(pcm.length % 8 === 0 && pcm.length / 8 >= samples - 1, 'Decoded audio ends before the reference.')
  const padding = pcm.length / 8 - samples
  check(
    padding <= 2048 && Math.abs(pcm.length / 8 - expected) <= 1,
    'Unexpected AAC padding or sample count.',
  )
  return {
    decoded: new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4),
    movie: {
      size,
      fps: round(num / den),
      expectedFps: fps,
      frames: video.length,
      bytes: Number(format.size),
      videoSeconds: Number(v.duration),
      audioSeconds: Number(a.duration),
      formatSeconds: Number(format.duration),
      video: v.codec_name,
      audio: a.codec_name,
      rate,
      channels: a.channels,
      tailSamples: padding,
      maxVideoPtsErrorMs: round(maxVideoError * 1000),
      maxAudioPtsErrorSamples: round(maxAudioError),
    },
  }
}

function levels(wav, decoded, bits) {
  let wavPeak = 0,
    aacPeak = 0,
    wavClips = 0,
    aacClips = 0
  const signal = [0, 0],
    noise = [0, 0]
  for (let i = 0; i < decoded.length; i++) {
    const y = decoded[i],
      x = wav[i] ?? 0
    wavPeak = Math.max(wavPeak, Math.abs(x))
    aacPeak = Math.max(aacPeak, Math.abs(y))
    if (x <= -1 || x >= 1 - 2 ** (1 - bits)) wavClips++
    if (Math.abs(y) >= 1) aacClips++
    if (i < wav.length) {
      signal[i % 2] += x * x
      noise[i % 2] += (x - y) ** 2
    }
  }
  const snr = signal.map((s, i) => round(10 * Math.log10(s / Math.max(1e-20, noise[i])), 2))
  check(
    wavPeak > 0 && aacPeak > 0 && wavClips === 0 && aacClips === 0,
    'Silent, clipped or non-finite signal.',
  )
  check(
    snr.every((v) => v >= 12),
    'Large waveform difference. Check revisions, channel order and timing.',
  )
  return { wavPeak: round(wavPeak), aacPeak: round(aacPeak), wavClips, aacClips, snrDbLR: snr }
}

// Locate the strongest attack in ±5 ms. The second difference emphasizes
// percussive edges over sustained tuned modes already ringing in the mix.
function edge(samples, n) {
  let max = -1,
    delay
  for (let i = Math.max(2, n - 240); i < Math.min(n + 241, samples.length / 2); i++) {
    const j = i * 2
    const power =
      Math.abs(samples[j] - 2 * samples[j - 2] + samples[j - 4]) +
      Math.abs(samples[j + 1] - 2 * samples[j - 1] + samples[j - 3])
    if (power > max) {
      max = power
      delay = i - n
    }
  }
  return delay
}

// Per-channel normalized cross-correlation over 32 ms of sound, including
// 4 ms before the sampled point. Search ±50 ms at reduced resolution, then refine.
function match(wav, aac, n, ch) {
  let best = -1,
    shift = 0
  const from = Math.max(0, n - 192) * 2 + ch,
    to = Math.min(wav.length, (n + 1344) * 2)
  function score(lag, step) {
    let xx = 0,
      yy = 0,
      xy = 0
    for (let i = from; i < to; i += step * 2) {
      const x = wav[i],
        y = aac[i + 2 * lag] ?? 0
      xx += x * x
      yy += y * y
      xy += x * y
    }
    const value = xy / Math.sqrt(xx * yy)
    if (value > best) {
      best = value
      shift = lag
    }
  }
  for (let lag = -2400; lag <= 2400; lag += 4) score(lag, 3)
  const near = shift
  best = -1
  for (let lag = near - 4; lag <= near + 4; lag++) score(lag, 1)
  for (let lag = -4; lag <= 4; lag++) score(lag, 1)
  return { lag: shift, correlation: round(best) }
}

async function main() {
  const { project, groups } = await readProject()
  const samples = Math.round(project.duration * rate)
  const file = await readFile(values.wav)
  const { bits, data: wav } = reference(file, samples)
  const { movie: metadata, decoded } = probe(project.duration, samples)
  const signal = levels(wav, decoded, bits)
  const rows = groups.map(({ tick, sources }) => {
    const time = tick / (project.physicsHz ?? project.triggerRate),
      n = Math.round(time * rate)
    const left = match(wav, decoded, n, 0),
      right = match(wav, decoded, n, 1)
    const wavEdge = edge(wav, n),
      aacEdge = edge(decoded, n)
    if (project.notes) check(Math.abs(wavEdge) <= 48, 'Missing WAV attack at physical tick ' + tick)
    check(
      [left, right].every((c) => c.correlation >= 0.85 && Math.abs(c.lag) <= 48) &&
        Math.abs(left.lag - right.lag) <= 48,
      'Movie differs from reference at tick ' + tick,
    )
    return {
      tick,
      sources,
      time: round(time),
      sample: n,
      frameAtOrAfter: Math.ceil(time * fps - 1e-8) < metadata.frames ? Math.ceil(time * fps - 1e-8) : null,
      wavEdge,
      aacEdge,
      left,
      right,
    }
  })
  const maxAbs = (values) => Math.max(...values.map(Math.abs))
  const channels = rows.flatMap((r) => [r.left, r.right])
  const sync = {
    maxWavEdge: maxAbs(rows.map((r) => r.wavEdge)),
    maxAacEdge: maxAbs(rows.map((r) => r.aacEdge)),
    maxLag: maxAbs(channels.map((c) => c.lag)),
    maxChannelSkew: maxAbs(rows.map((r) => r.left.lag - r.right.lag)),
    minCorrelation: Math.min(...channels.map((c) => c.correlation)),
  }
  const middle = rows.reduce((a, b) =>
    Math.abs(a.time - project.duration / 2) < Math.abs(b.time - project.duration / 2) ? a : b,
  )
  const evidence = {
    ok: !failures.length,
    project,
    movie: metadata,
    wav: { sha256: sha(file), samples, bits },
    signal,
    sync,
    rows,
    failures,
  }
  if (values.json) {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(movie)) hash.update(chunk)
    evidence.movie.sha256 = hash.digest('hex')
    await mkdir(path.dirname(values.json), { recursive: true })
    await writeFile(values.json, JSON.stringify(evidence, null, 2) + '\n')
  }
  console.log(
    project.name,
    '·',
    metadata.size,
    metadata.video,
    metadata.fps + ' fps',
    metadata.frames + ' frames',
    metadata.videoSeconds + ' s',
    '·',
    metadata.audio,
    metadata.rate + ' Hz stereo',
    metadata.audioSeconds + ' s',
    '·',
    metadata.tailSamples + ' padding samples',
  )
  console.log(
    values.driven
      ? project.events + ' events · ' + project.streams + ' streams ·'
      : project.impacts + ' impacts · ' + project.notes + ' musical strikes ·',
    rows.length + ' checked instants',
  )
  console.log('Signal', JSON.stringify(signal))
  console.log('Timing in samples', JSON.stringify(sync))
  for (const r of [rows[0], middle, rows.at(-1)])
    console.log(
      r.time + ' s',
      r.sources.join('+'),
      'frame',
      r.frameAtOrAfter,
      'WAV edge',
      r.wavEdge,
      'AAC L/R lag',
      r.left.lag,
      r.right.lag,
    )
  if (failures.length) throw Error(failures.length + ' failed checks. ' + failures.slice(0, 4).join(' '))
  console.log('Passed timing and signal checks. Review the picture and listen to the complete film.')
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
