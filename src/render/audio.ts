export interface StereoPcm {
  left: Float32Array
  right: Float32Array
  rate: number
}

function header(size: number, rate: number, bits: 16 | 24) {
  if (size > 0xffffffff - 36) throw Error('The rendered audio is too large for a WAV file.')
  const stride = bits / 4
  const bytes = new ArrayBuffer(44)
  const view = new DataView(bytes)
  view.setUint32(0, 0x52494646) // RIFF
  view.setUint32(4, 36 + size, true)
  view.setUint32(8, 0x57415645) // WAVE
  view.setUint32(12, 0x666d7420) // fmt
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * stride, true)
  view.setUint16(32, stride, true)
  view.setUint16(34, bits, true)
  view.setUint32(36, 0x64617461) // data
  view.setUint32(40, size, true)
  return bytes
}

// Interleaved signed PCM. Keep the project's master gain, even for very
// quiet mixes. Give each completed chunk to the browser's Blob storage.
function wavWriter(rate: number, bits: 16 | 24) {
  const parts: Blob[] = []
  let size = 0
  return {
    add({ left, right, rate: sampleRate }: StereoPcm) {
      if (
        !Number.isInteger(rate) ||
        rate < 8000 ||
        rate > 192000 ||
        rate !== sampleRate ||
        (bits !== 16 && bits !== 24) ||
        left.length !== right.length ||
        !left.length
      )
        throw Error('Expected two matching stereo channels, a valid sample rate and 16- or 24-bit PCM.')
      const bytes = new ArrayBuffer((left.length * bits) / 4)
      const view = new DataView(bytes)
      const scale = 2 ** (bits - 1)
      let offset = 0
      const write = (value: number) => {
        if (!Number.isFinite(value)) throw Error('The mix contains an invalid audio sample.')
        const integer = Math.min(scale - 1, Math.max(-scale, Math.round(value * scale)))
        view.setInt16(offset, integer, true)
        offset += 2
        if (bits === 24) view.setInt8(offset++, integer >> 16)
      }
      for (let i = 0; i < left.length; i++) {
        write(left[i])
        write(right[i])
      }
      parts.push(new Blob([bytes]))
      size += bytes.byteLength
    },
    finish() {
      if (!size) throw Error('The soundtrack contains no audio samples.')
      return new Blob([header(size, rate, bits), ...parts], { type: 'audio/wav' })
    },
  }
}

export function encodeWav(left: Float32Array, right: Float32Array, rate: number, bits: 16 | 24 = 16): Blob {
  const writer = wavWriter(rate, bits)
  writer.add({ left, right, rate })
  return writer.finish()
}

/** Pull one block at a time. Never collect the long stereo pair or a
 * contiguous interleaving buffer on the main thread. */
export async function waveBlocks(
  blocks: AsyncIterable<StereoPcm>,
  rate: number,
  bits: 16 | 24,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const writer = wavWriter(rate, bits)
  for await (const block of blocks) {
    signal.throwIfAborted()
    writer.add(block)
  }
  signal.throwIfAborted()
  return writer.finish()
}

/** Compatibility with callers holding an existing short monitor take. */
export async function exportWav(
  mix: StereoPcm,
  bits: 16 | 24,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  signal.throwIfAborted()
  const writer = wavWriter(mix.rate, bits)
  if (mix.left.length !== mix.right.length || !mix.left.length)
    throw Error('Expected two matching stereo channels.')
  for (let start = 0; start < mix.left.length; start += 384000) {
    const end = Math.min(mix.left.length, start + 384000)
    writer.add({ left: mix.left.subarray(start, end), right: mix.right.subarray(start, end), rate: mix.rate })
    progress(end / mix.left.length)
    if (end < mix.left.length) await new Promise((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
  }
  return writer.finish()
}
