// Independent, offline QA. No Studio modules, editor renderer or media repair.
// node scripts/production/inspect-living.mjs <review-root> operator field herd highline
import { execFileSync } from 'node:child_process'
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
const hz = 48000
const [dir, ...titles] = process.argv.slice(2)
const root = resolve(dir)
const med = (v, p = 0.5) => v.slice().sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))]
const db = (n) => (n <= 1e-10 ? -200 : Math.round(2000 * Math.log10(n)) / 100)
const run = (bin, args) => execFileSync(bin, args, { maxBuffer: 132 * 1024 ** 2 })
const hash = async (p) =>
  createHash('sha256')
    .update(await readFile(p))
    .digest('hex')
const dec = (file, args) => run('ffmpeg', ['-v', 'error', '-xerror', '-threads', '3', '-i', file, ...args])
function pcm(path) {
  const b = dec(path, ['-map', '0:a:0', '-c:a', 'pcm_f32le', '-f', 'f32le', '-'])
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
}
function level(samples) {
  let peak = 0,
    clipped = 0,
    silent = 0,
    longest = 0,
    l = 0,
    r = 0,
    d = 0,
    maxStep = 0,
    at = 0
  for (let i = 0; i < samples.length; i += 2) {
    const x = samples[i],
      y = samples[i + 1],
      a = Math.max(Math.abs(x), Math.abs(y))
    if (!Number.isFinite(a)) throw Error('Nonfinite sample')
    peak = Math.max(a, peak)
    if (a >= 1) clipped++
    l += x * x
    r += y * y
    d += (x - y) ** 2
    silent = a < 0.00003 ? silent + 1 : 0
    longest = Math.max(longest, silent)
    const step = i ? Math.max(Math.abs(x - samples[i - 2]), Math.abs(y - samples[i - 1])) : 0
    if (step > maxStep) {
      maxStep = step
      at = i / 2 / hz
    }
  }
  const n = samples.length / 2
  return {
    samples: n,
    clipped,
    peakDb: db(peak),
    leftRms: db(Math.sqrt(l / n)),
    rightRms: db(Math.sqrt(r / n)),
    sideRms: db(Math.sqrt(d / n)),
    longestBelow90dB: longest / hz,
    maxStep,
    maxStepTime: at,
  }
}
function alignment(samples, ref, at) {
  // Correlate a stereo window independently, before and after the closest
  // block edge, using the uncompressed native render as time reference.
  const length = 5760
  const p = Math.min(ref.length / 2 - length, Math.max(0, Math.round(at * hz) - length / 3))
  let best = -Infinity,
    lag = 0
  function match(delta, stride) {
    const first = Math.max(0, -p - delta)
    const end = Math.min(length, samples.length / 2 - p - delta)
    let xy = 0,
      xx = 0,
      yy = 0
    for (let i = first; i < end; i += stride) {
      const a = 2 * (i + p),
        b = a + 2 * delta
      const x = ref[a],
        y = samples[b],
        u = ref[a + 1],
        v = samples[b + 1]
      xx += x * x + u * u
      yy += y * y + v * v
      xy += x * y + u * v
    }
    const q = xy / Math.sqrt(Math.max(1e-30, xx * yy))
    if (q > best) {
      best = q
      lag = delta
    }
    return q
  }
  // A deliberately quiet lead or tail has no measurable delay. Check both
  // channels of the decoded window instead of giving silence a correlation.
  const range = (data) => data.subarray(2 * p, 2 * (p + length))
  const referencePeak = range(ref).reduce((max, x) => Math.max(max, Math.abs(x)), 0)
  if (referencePeak < 0.00003) {
    const peak = range(samples).reduce((max, x) => Math.max(max, Math.abs(x)), 0)
    assert.ok(peak < 0.00003, 'Unexpected sound during silent window ' + at + 's')
    return {
      at,
      quiet: true,
      referenceDb: db(referencePeak),
      peakDb: db(peak),
      lag: null,
      ms: null,
      zero: null,
      corr: null,
    }
  }
  const zero = match(0, 1)
  if (zero < 0.9) {
    for (let i = -2400; i <= 2400; i += 4) match(i, 37)
  } else for (let i = -12; i <= 12; i++) match(i, 5)
  const rough = lag
  best = -Infinity
  for (let i = rough - 8; i <= rough + 8; i++) match(i, 1)
  return { at, lag, ms: lag / 48, zero, corr: best }
}
async function inspect(title) {
  const base = title.split('-')[0],
    sub = title.slice(base.length)
  const fps = base === 'cue' ? 60 : 24
  const project = resolve(root, 'projects', base + (base === 'cue' ? '.kinetic' : '.kinetic.json'))
  const file = await readFile(project)
  const doc = JSON.parse(
    file.toString('ascii', 0, 8) === 'KINETIC\0'
      ? file.toString('utf8', 16, 16 + file.readUInt32LE(12))
      : file.toString('utf8'),
  )
  const projectHash = await hash(project)
  const dir = resolve(root, 'logs')
  const film = resolve(root, 'films', title + '.mp4'),
    wav = resolve(root, 'films', title + '.wav')
  const seconds = sub === '-uhd' ? 5 : doc.timeline.duration,
    n = fps * seconds
  const expected = sub === '-uhd' ? [3840, 2160] : [1920, 1080]
  const start = sub === '-uhd' ? 14 : 0
  const cuts =
    sub === '-master'
      ? []
      : (doc.shots ?? [])
          .slice(1)
          .map((s) => Math.ceil((s.start - start) * fps - 1e-8))
          .filter((i) => i > 0 && i < n)
  const probe = (...args) => JSON.parse(run('ffprobe', ['-v', 'error', ...args, '-of', 'json', film]))
  const streams = probe(
    '-show_entries',
    'stream=codec_name,codec_type,width,height,time_base,r_frame_rate,nb_frames,sample_rate,channels,start_time,duration',
  ).streams
  const v = streams.find((s) => s.codec_type === 'video'),
    a = streams.find((s) => s.codec_type === 'audio')
  assert.deepEqual(
    [v.width, v.height, +v.duration, +v.nb_frames, +v.start_time, v.r_frame_rate],
    [...expected, seconds, n, 0, fps + '/1'],
  )
  assert.deepEqual([a.channels, +a.sample_rate, +a.start_time], [2, hz, 0])
  const stamps = probe(
    '-select_streams',
    'v',
    '-show_frames',
    '-show_entries',
    'frame=best_effort_timestamp_time',
  ).frames
  assert.equal(stamps.length, n)
  const maxVideoPtsMs = Math.max(
    ...stamps.map((s, i) => 1000 * Math.abs(+s.best_effort_timestamp_time - i / fps)),
  )
  const packets = probe(
    '-select_streams',
    'a',
    '-show_packets',
    '-show_entries',
    'packet=pts_time,duration_time',
  ).packets
  const maxAudioDiscontinuityMs = Math.max(
    ...packets
      .slice(1)
      .map((s, i) => Math.abs(+s.pts_time - packets[i].pts_time - packets[i].duration_time) * 1000),
  )
  const hashes = dec(film, ['-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'framemd5', '-'])
    .toString()
    .trim()
    .split(/\r?\n/)
    .filter((s) => !s.startsWith('#'))
    .map((s) => s.split(',').at(-1).trim())
  assert.equal(hashes.length, n)
  const repeated = [],
    seen = new Map()
  for (let i = 0; i < hashes.length; i++) {
    if (seen.has(hashes[i])) repeated.push([seen.get(hashes[i]), i])
    seen.set(hashes[i], i)
  }
  const grid = dec(film, [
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
  assert.equal(grid.length, stride * n)
  const change = [],
    mean = []
  for (let i = 0; i < n; i++) {
    let light = 0,
      mad = 0
    for (let j = i * stride; j < (i + 1) * stride; j++) {
      light += grid[j]
      if (i) mad += Math.abs(grid[j] - grid[j - stride])
    }
    mean.push(light / stride)
    if (i) change.push({ frame: i, pts: i / fps, delta: mad / stride, cut: cuts.includes(i) })
  }
  const noncuts = change.filter((s) => !s.cut)
  const decoded = pcm(film),
    ref = pcm(wav)
  assert.equal(ref.length, 2 * seconds * hz)
  const audio = level(decoded)
  const tune = [
    ...new Set([
      0,
      seconds / 2,
      seconds,
      ...cuts.map((i) => i / fps),
      ...Array.from({ length: Math.floor((seconds * hz) / 12000) }, (_, i) => i / 4),
    ]),
  ].sort((a, b) => a - b)
  const windows = tune.map((t) => alignment(decoded, ref, t))
  const filmHash = await hash(film),
    pcmHash = await hash(wav)
  let events = [],
    report
  const reports = (await readdir(dir)).filter(
    (p) => p.startsWith(base + '-') && p.slice(0, -5).split('-').includes('report') && p.endsWith('.json'),
  )
  for (const p of reports) {
    const r = JSON.parse(await readFile(resolve(dir, p)))
    // The same document can be rendered by different engine revisions with
    // different event tracks. Bind all three hashes to one export receipt.
    if (
      r.hash !== projectHash ||
      !r.files?.some((f) => f.sha256 === filmHash) ||
      !r.files.some((f) => f.sha256 === pcmHash) ||
      !r.events?.items
    )
      continue
    assert.ok(r.events.nextOffset == null, 'Incomplete marker pagination')
    if (report) assert.deepEqual(events, r.events.items, 'Conflicting timelines for identical exports')
    events = r.events.items
    report = p
  }
  if (!events.length)
    throw Error(
      'Use living.mjs to render video, reference WAV and report in the same pass before media inspection.',
    )
  const markers = events
    .filter((e) => e.time >= start && e.time < seconds + start)
    .map((e) => ({
      ...alignment(decoded, ref, e.time - start),
      event: e.kind,
      marker: e.marker,
      actor: e.strikes?.[0]?.sourceId,
    }))
  const voiced = windows.filter((w) => !w.quiet)
  assert.ok(voiced.length, 'No audible reference windows')
  const result = {
    title,
    projectHash,
    report,
    sha256: filmHash,
    reference: pcmHash,
    streams,
    expectedFrames: n,
    decoded: hashes.length,
    audioEndDeltaMs: 1000 * (+a.duration - seconds),
    maxVideoPtsMs,
    maxAudioDiscontinuityMs,
    duplicateFrames: repeated,
    meanLuma: [Math.min(...mean), med(mean), Math.max(...mean)],
    first: hashes[0],
    last: hashes.at(-1),
    cuts: change.filter((s) => s.cut),
    nonCutMedianDelta: med(noncuts.map((s) => s.delta)),
    largestChanges: noncuts.sort((a, b) => b.delta - a.delta).slice(0, 10),
    nativePCM: level(ref),
    decodedAAC: audio,
    comparison: {
      windows: windows.length,
      quietWindows: windows.length - voiced.length,
      worstLagMs: Math.max(...voiced.map((m) => Math.abs(m.ms))),
      minCorrelation: Math.min(...voiced.map((m) => m.corr)),
      medianCorrelation: med(voiced.map((m) => m.corr)),
      events: markers.length,
      eventMaxLagMs: markers.length ? Math.max(...markers.map((m) => Math.abs(m.ms))) : null,
    },
    windows,
    markers,
  }
  await mkdir(dir, { recursive: true })
  await writeFile(resolve(dir, title + '-media.json'), JSON.stringify(result, null, 2))
  console.log(
    title,
    hashes.length,
    'duplicates',
    repeated.length,
    'PTS max ms',
    maxVideoPtsMs.toFixed(5),
    'A/V end',
    result.audioEndDeltaMs.toFixed(3),
    'clipping',
    audio.clipped,
    'peak',
    audio.peakDb,
    'longest quiet',
    audio.longestBelow90dB,
    'largest noncut',
    result.largestChanges[0],
    result.comparison,
  )
  const out = resolve(root, 'stills')
  const samples = [
    ...new Set([
      0,
      n - 1,
      ...cuts.flatMap((i) => [i - 1, i]),
      ...result.largestChanges.slice(0, 2).flatMap((d) => [d.frame - 1, d.frame]),
    ]),
  ].sort((a, b) => a - b)
  const pick =
    'select=' +
    samples.map((i) => 'eq(n\\,' + i + ')').join('+') +
    ',scale=336:-2,tile=4x' +
    Math.ceil(samples.length / 4) +
    ':padding=2:margin=2:color=#131a1c'
  dec(film, ['-vf', pick, '-frames:v', '1', '-y', resolve(out, title + '-decoded-cuts.png')])
  if (
    audio.clipped ||
    maxVideoPtsMs > 0.025 ||
    maxAudioDiscontinuityMs > 0.025 ||
    Math.abs(result.audioEndDeltaMs) > 24 ||
    result.comparison.worstLagMs > 1000 / fps ||
    result.comparison.eventMaxLagMs > 1000 / fps ||
    result.comparison.minCorrelation < 0.8 ||
    repeated.length
  )
    process.exitCode = 1
}
for (const title of titles) await inspect(title)
