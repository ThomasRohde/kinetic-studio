// Decode outside Studio. Check every frame time and compare the audio to
// the independent PCM export before, across and after the cuts.
import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const dir = resolve(process.env.OUT || '.test/p23/films/normal')
const hz = 48000
const ref = await readFile(dir + '/leviathan.wav')
assert.equal(ref.length, 44 + 78 * hz * 4)
assert.equal(ref.readUInt32LE(24), hz)
const project = JSON.parse(
  await readFile(process.env.LEVIATHAN || '.test/p23/reference/kinetic/leviathan.kinetic.json'),
)
const keys = project.motions.find((m) => m.targetId === '$camera').keys
const cuts = keys.filter((k, i) => i > 0 && k.time - keys[i - 1].time < 0.1).map((k) => k.time)
const pcm = new Float32Array(78 * hz)
for (let i = 0; i < pcm.length; i++)
  pcm[i] = (ref.readInt16LE(44 + 4 * i) + ref.readInt16LE(46 + 4 * i)) / 65536
function align(decoded, t, start) {
  let best = -1,
    lag = 0
  const at = Math.round(t * hz)
  // Silence has no unique lag. Check its decoded level independently.
  if (pcm.subarray(at + start * hz, at + start * hz + 2304).every((v) => v === 0)) {
    const peak = Math.max(...decoded.subarray(at, at + 2304).map(Math.abs))
    assert.ok(peak < 0.0001)
    return { time: t, silent: true, peak }
  }
  for (let delay = -2400; delay <= 2400; delay++) {
    let x2 = 0,
      y2 = 0,
      xy = 0
    for (let j = at; j < at + 2304; j++) {
      const x = pcm[j + start * hz],
        y = decoded[j + delay] ?? 0
      x2 += x * x
      y2 += y * y
      xy += x * y
    }
    const score = xy / Math.sqrt(x2 * y2)
    if (score > best) {
      best = score
      lag = delay
    }
  }
  return { time: t, lag, correlation: +best.toFixed(6) }
}
const compareUhd = process.argv.includes('--master4k')
let hdSamples
function audit(name, w, h, duration, start) {
  const path = dir + '/' + name + '.mp4'
  const ff = (args) =>
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', path, ...args], { maxBuffer: 110 * 1024 ** 2 })
  const ffprobe = (args) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', ...args, '-of', 'json', path]))
  const { streams, format } = ffprobe([
    '-count_frames',
    '-show_entries',
    'format=duration:stream=codec_name,codec_type,width,height,time_base,r_frame_rate,nb_read_frames,sample_rate,channels,start_time,duration',
  ])
  const [video, audio] = ['video', 'audio'].map((type) => streams.find((s) => s.codec_type === type))
  const n = duration * 24
  assert.deepEqual(
    [
      video.width,
      video.height,
      +video.duration,
      +video.nb_read_frames,
      +video.start_time,
      video.r_frame_rate,
    ],
    [w, h, duration, n, 0, '24/1'],
  )
  assert.deepEqual([audio.channels, +audio.sample_rate, +audio.start_time], [2, hz, 0])
  assert.ok(Math.abs(+audio.duration - duration) < 0.024)
  const { frames } = ffprobe([
    '-select_streams',
    'v',
    '-show_frames',
    '-show_entries',
    'frame=best_effort_timestamp_time',
  ])
  assert.equal(frames.length, n)
  const maxPtsMs = Math.max(...frames.map((f, i) => Math.abs(+f.best_effort_timestamp_time - i / 24) * 1000))
  assert.ok(maxPtsMs < 0.01)
  const luma = ff([
    '-map',
    '0:v:0',
    '-vf',
    'scale=192:108:flags=area',
    '-fps_mode',
    'passthrough',
    '-pix_fmt',
    'gray',
    '-f',
    'rawvideo',
    '-',
  ])
  const stride = 192 * 108
  assert.equal(luma.length, n * stride)
  // Compare every picture on a common area-filtered grid. Resolution-dependent
  // shading and H.264 need not produce identical pixels.
  let framing
  if (compareUhd && name === 'leviathan') hdSamples = luma
  if (name === 'leviathan-4k') {
    assert.equal(hdSamples.length, luma.length)
    const errors = []
    for (let frame = 0; frame < n; frame++) {
      let total = 0
      for (let j = frame * stride; j < (frame + 1) * stride; j++) total += Math.abs(luma[j] - hdSamples[j])
      errors.push(total / stride)
    }
    const worst = Math.max(...errors)
    framing = {
      grid: [192, 108],
      frames: errors.length,
      meanAbsoluteLuma: errors.reduce((a, b) => a + b, 0) / n,
      maximumFrameMean: worst,
      worstFrame: errors.indexOf(worst),
    }
    console.log('UHD vs 1080p', framing)
    assert.ok(worst < 5, 'Check composition and timing against the HD master')
  }
  const diffs = [],
    contrast = []
  for (let i = 0; i < n; i++) {
    let sum = 0,
      sq = 0,
      delta = 0
    for (let j = i * stride; j < (i + 1) * stride; j++) {
      const a = luma[j]
      sum += a
      sq += a * a
      if (i) delta += Math.abs(a - luma[j - stride])
    }
    contrast.push(Math.sqrt(sq / stride - (sum / stride) ** 2))
    if (i) diffs.push({ at: i / 24 + start, delta: +(delta / stride).toFixed(4) })
  }
  const transitions = diffs.filter((d) => cuts.includes(d.at))
  const natural = diffs.filter((d) => !cuts.includes(d.at)).sort((a, b) => b.delta - a.delta)
  const continuity = {
    minContrast: Math.min(...contrast),
    transitions,
    largestOther: natural.slice(0, 5),
    identical: natural.filter((d) => !d.delta).length,
  }
  const bytes = ff(['-map', '0:a:0', '-ar', '48000', '-ac', '2', '-f', 'f32le', '-'])
  const stereo = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  const decoded = new Float32Array(hz * duration)
  assert.ok(stereo.length / 2 >= decoded.length)
  const sum = [0, 0],
    peaks = [0, 0]
  for (let i = 0; i < decoded.length; i++) {
    for (let c = 0; c < 2; c++) {
      const v = stereo[i * 2 + c]
      peaks[c] = Math.max(peaks[c], Math.abs(v))
      sum[c] += v * v
      decoded[i] += 0.5 * v
    }
  }
  const times = [0.04, ...transitions.flatMap((d) => [d.at - start - 0.08, d.at - start]), duration - 0.15]
  const sync = times.map((t) => align(decoded, t, start))
  const level = spawnSync(
    'ffmpeg',
    ['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { encoding: 'utf8' },
  )
    .stderr.split('Summary:')
    .at(-1)
    .trim()
  const sampleTimes = [start, ...transitions.map((t) => t.at), start + duration]
  const picks = sampleTimes.slice(1).map((t, i) => Math.floor(((t + sampleTimes[i]) / 2 - start) * 24))
  if (duration === 78) picks.push(239, 240, 1871)
  const select =
    'select=' +
    picks
      .sort((a, b) => a - b)
      .map((i) => 'eq(n\\,' + i + ')')
      .join('+')
  ff([
    '-vf',
    select + ',scale=464:261,tile=' + (duration === 78 ? '4x4' : '2x1') + ':padding=2:color=#202229',
    '-frames:v',
    '1',
    '-q:v',
    '2',
    '-y',
    dir + '/' + name + '-sequence.jpg',
  ])
  const report = {
    name,
    streams,
    format,
    maxPtsMs,
    continuity,
    framing,
    decodedPcmSha256: createHash('sha256').update(bytes).digest('hex'),
    sync,
    decodedSamples: stereo.length / 2,
    peak: peaks,
    rms: sum.map((s) => Math.sqrt(s / decoded.length)),
    level,
  }
  console.log(
    name,
    n,
    maxPtsMs,
    Math.max(...sync.filter((a) => !a.silent).map((a) => Math.abs(a.lag))),
    Math.min(...sync.filter((a) => !a.silent).map((a) => a.correlation)),
    JSON.stringify(continuity),
    level,
  )
  return report
}
const files = [audit('leviathan', 1920, 1080, 78, 0)]
if (compareUhd) files.push(audit('leviathan-4k', 3840, 2160, 78, 0))
else files.push(audit('cut', 3840, 2160, 2, 9))
await writeFile(
  dir + (compareUhd ? '/verification-4k.json' : '/verification.json'),
  JSON.stringify({ reference: createHash('sha256').update(ref).digest('hex'), files }, null, 2),
)
for (const file of files) {
  assert.equal(file.continuity.transitions.length, file.name === 'cut' ? 1 : 12)
  assert.ok(file.sync.filter((s) => !s.silent).length >= file.continuity.transitions.length * 2)
  assert.ok(file.sync.every((s) => s.silent || (Math.abs(s.lag) <= 48 && s.correlation > 0.9)))
  assert.equal(file.continuity.identical, 0)
  assert.ok(
    Math.min(...file.continuity.transitions.map((t) => t.delta)) > file.continuity.largestOther[0].delta,
  )
  assert.ok(file.continuity.minContrast > 5)
  assert.ok(file.peak.every((v) => v > 0 && v < 1))
}
