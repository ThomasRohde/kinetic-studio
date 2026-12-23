import { invalid } from '../core/errors'
import type { AudioAsset } from '../core/schema'
import {
  assertAudioFormat,
  assertAudioSize,
  AUDIO_RATE,
  MAX_AUDIO_SECONDS,
  MAX_ASSETS,
  MAX_TOTAL_AUDIO_SECONDS,
} from './limits'

type Header = Pick<AudioAsset, 'mime' | 'channels' | 'sampleRate' | 'duration'>
export type AudioDataRecord = Header & { hash: string; blob: Blob }

function malformed(): never {
  return invalid('Damaged or unsupported recording. Choose a PCM WAV or MPEG Layer III file.')
}

function tag(view: DataView, at: number, text: string) {
  if (at + text.length > view.byteLength) return false
  for (let i = 0; i < text.length; i++) if (view.getUint8(at + i) !== text.charCodeAt(i)) return false
  return true
}

// Restrict the decoder to uncompressed PCM and IEEE float. The RIFF payload
// size, block alignment and source rate then give an exact duration bound.
function wav(view: DataView): Header {
  const u32 = (at: number) => view.getUint32(at, true)
  const u16 = (at: number) => view.getUint16(at, true)
  if (!tag(view, 8, 'WAVE') || u32(4) !== view.byteLength - 8) malformed()
  let channels = 0,
    sampleRate = 0,
    stride = 0,
    frames = 0
  for (let pos = 12; pos < view.byteLength;) {
    if (pos + 8 > view.byteLength) malformed()
    const size = u32(pos + 4)
    const p = pos + 8
    const next = p + size + (size & 1)
    if (next > view.byteLength) malformed()
    if (tag(view, pos, 'fmt ')) {
      if (stride || size < 16) malformed()
      let format = u16(p)
      channels = u16(p + 2)
      sampleRate = u32(p + 4)
      stride = u16(p + 12)
      const bits = u16(p + 14)
      if (format === 0xfffe) {
        // WAVE_FORMAT_EXTENSIBLE carries the actual format in a subtype GUID.
        if (
          size < 40 ||
          u16(p + 16) < 22 ||
          u32(p + 28) !== 0x00100000 ||
          u32(p + 32) !== 0xaa000080 ||
          u32(p + 36) !== 0x719b3800
        )
          malformed()
        format = u32(p + 24)
      }
      if (!(format === 1 && [8, 16, 24, 32].includes(bits)) && !(format === 3 && bits === 32))
        invalid('Use 8, 16, 24 or 32-bit PCM WAV, 32-bit float WAV or MP3.')
      if (!stride || stride !== (channels * bits) / 8 || u32(p + 8) !== sampleRate * stride) malformed()
    } else if (tag(view, pos, 'data')) {
      if (frames || !stride || !size || size % stride) malformed()
      frames = size / stride
    }
    pos = next
  }
  if (!frames) malformed()
  return { mime: 'audio/wav', channels, sampleRate, duration: frames / sampleRate }
}

const mpeg1Rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const lowRates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

// Count physical frames, including VBR frames. Never use a tag's declared
// length or frame count for an allocation. Exclude Xing and gapless padding
// from the clip length so the manifest is independent of browser resampling.
function mp3(view: DataView): Header {
  let pos = 0,
    end = view.byteLength
  if (tag(view, 0, 'ID3')) {
    if (end < 10 || ![2, 3, 4].includes(view.getUint8(3))) malformed()
    for (let i = 6; i < 10; i++) {
      const byte = view.getUint8(i)
      if (byte > 127) malformed()
      pos = pos * 128 + byte
    }
    pos += 10
    if (view.getUint8(3) === 4 && view.getUint8(5) & 16) pos += 10
  }
  if (end >= 128 && tag(view, end - 128, 'TAG')) end -= 128
  let channels = 0,
    sampleRate = 0,
    samples = 0,
    trim = 0
  while (pos < end) {
    if (pos + 4 > end) malformed()
    const bits = view.getUint32(pos)
    const version = (bits >>> 19) & 3
    if (bits >>> 21 !== 0x7ff || version === 1 || ((bits >>> 17) & 3) !== 1) malformed()
    const high = version === 3
    const rate = [44100, 48000, 32000][(bits >>> 10) & 3] / (high ? 1 : version === 2 ? 2 : 4)
    const kbps = (high ? mpeg1Rates : lowRates)[(bits >>> 12) & 15]
    const count = ((bits >>> 6) & 3) === 3 ? 1 : 2
    if (!rate || !kbps || (samples && (count !== channels || rate !== sampleRate))) malformed()
    const next = pos + Math.floor(((high ? 144000 : 72000) * kbps) / rate) + ((bits >>> 9) & 1)
    if (next > end) malformed()
    const frame = high ? 1152 : 576
    if (!samples) {
      const h = pos + 4 + (high ? (count === 1 ? 17 : 32) : count === 1 ? 9 : 17)
      if (h + 8 <= next && (tag(view, h, 'Xing') || tag(view, h, 'Info'))) {
        trim = frame
        const flags = view.getUint32(h + 4)
        const enc =
          h + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0)
        if (enc + 24 <= next && ['LAME', 'Lavc', 'Lavf'].some((id) => tag(view, enc, id))) {
          trim += (view.getUint16(enc + 21) >>> 4) + (view.getUint16(enc + 22) & 4095)
        }
      }
    }
    channels = count
    sampleRate = rate
    samples += frame
    pos = next
  }
  if (!samples || trim >= samples) malformed()
  return { mime: 'audio/mpeg', channels, sampleRate, duration: (samples - trim) / sampleRate }
}

export async function inspectAudio(input: Blob, signal?: AbortSignal): Promise<AudioDataRecord> {
  signal?.throwIfAborted()
  assertAudioSize(input.size)
  const bytes = await input.arrayBuffer()
  signal?.throwIfAborted()
  const view = new DataView(bytes)
  const header = tag(view, 0, 'RIFF') ? wav(view) : mp3(view)
  assertAudioFormat(header.channels, header.sampleRate, header.duration)
  const declared = input.type
    .toLowerCase()
    .split(';')[0]
    .replace(/^audio\/(x-wav|wave|vnd\.wave)$/, 'audio/wav')
    .replace(/^audio\/(mp3|x-mp3)$/, 'audio/mpeg')
  if (declared && declared !== 'application/octet-stream' && declared !== header.mime)
    invalid('The declared recording format does not match the file contents.')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  signal?.throwIfAborted()
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  return { ...header, blob: new Blob([bytes], { type: header.mime }), hash }
}

/** The offline context never connects to a device. Decode only complete,
 * preflighted files. Stereo sources are centred before spatial placement. */
async function decodeStereo(context: OfflineAudioContext, record: AudioDataRecord, signal?: AbortSignal) {
  const bytes = await record.blob.arrayBuffer()
  signal?.throwIfAborted()
  const buffer = await context
    .decodeAudioData(bytes)
    .catch(() => invalid('Could not decode this recording. Try an uncompressed PCM WAV file.'))
  signal?.throwIfAborted()
  const frames = Math.round(record.duration * AUDIO_RATE)
  // Browsers differ on rounding, MP3 encoder delay and final frame padding.
  const tolerance = record.mime === 'audio/wav' ? 1 : Math.ceil((3 * 1152 * AUDIO_RATE) / record.sampleRate)
  if (
    buffer.numberOfChannels !== record.channels ||
    buffer.sampleRate !== AUDIO_RATE ||
    !buffer.length ||
    Math.abs(buffer.length - frames) > tolerance ||
    frames > MAX_AUDIO_SECONDS * AUDIO_RATE
  )
    malformed()
  const channel = (index: number) => {
    const samples = new Float32Array(frames)
    samples.set(buffer.getChannelData(index).subarray(0, frames))
    if (!samples.every(Number.isFinite)) malformed()
    return samples
  }
  const left = channel(0)
  return { left, right: record.channels === 2 ? channel(1) : left }
}
async function decodeAudio(context: OfflineAudioContext, record: AudioDataRecord, signal?: AbortSignal) {
  const { left, right } = await decodeStereo(context, record, signal)
  return left.map((v, i) => Math.min(1, Math.max(-1, (v + right[i]) * 0.5)))
}

/** Undo and recovery retain encoded blobs only. Keep at most one project's
 * worth of mono samples in LRU order, including across project switches. */
export class AudioSamples {
  private context?: OfflineAudioContext
  private cache = new Map<string, Float32Array>()
  private frames = 0

  get byteLength() {
    return this.frames * Float32Array.BYTES_PER_ELEMENT
  }

  forget(hash: string) {
    this.frames -= this.cache.get(hash)?.length ?? 0
    this.cache.delete(hash)
  }

  get(hash: string) {
    const data = this.cache.get(hash)
    if (data) {
      this.cache.delete(hash)
      this.cache.set(hash, data)
    }
    return data
  }

  private decoder() {
    if (typeof OfflineAudioContext === 'undefined')
      invalid('Audio decoding is unavailable. Try a browser with Web Audio support.')
    return (this.context ??= new OfflineAudioContext(1, 1, AUDIO_RATE))
  }

  /** Both original channels, not cached. The caller owns the samples. */
  stereo(record: AudioDataRecord, signal?: AbortSignal) {
    signal?.throwIfAborted()
    return decodeStereo(this.decoder(), record, signal)
  }

  // Called on the pool's serial queue. Recheck after waiting for any earlier job.
  async load(record: AudioDataRecord, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const existing = this.get(record.hash)
    if (existing) return existing
    const data = await decodeAudio(this.decoder(), record, signal)
    while (this.cache.size >= MAX_ASSETS || this.frames + data.length > MAX_TOTAL_AUDIO_SECONDS * AUDIO_RATE)
      this.forget(this.cache.keys().next().value!)
    this.cache.set(record.hash, data)
    this.frames += data.length
    return data
  }
}
