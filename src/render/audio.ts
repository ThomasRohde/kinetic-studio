export interface StereoPcm {
  left: Float32Array
  right: Float32Array
  rate: number
}

/** Interleaved signed PCM. Keep the project's master gain, even for very quiet mixes. */
function wavWriter({ left, right, rate }: StereoPcm, bits: 16 | 24) {
  if (
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    (bits !== 16 && bits !== 24) ||
    left.length !== right.length ||
    !left.length
  )
    throw Error('Expected two matching stereo channels, a valid sample rate and 16- or 24-bit PCM.')
  const stride = 2 * (bits / 8)
  const size = left.length * stride
  if (size > 0xffffffff - 36) throw Error('The rendered audio is too large for a WAV file.')

  const bytes = new ArrayBuffer(44 + size)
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

  const scale = 2 ** (bits - 1)
  let offset = 44
  const write = (value: number) => {
    if (!Number.isFinite(value)) throw Error('The mix contains an invalid audio sample.')
    const integer = Math.min(scale - 1, Math.max(-scale, Math.round(value * scale)))
    view.setInt16(offset, integer, true)
    offset += 2
    if (bits === 24) view.setInt8(offset++, integer >> 16)
  }
  return {
    add(start: number, end: number) {
      for (let i = start; i < end; i++) {
        write(left[i])
        write(right[i])
      }
    },
    finish: () => new Blob([bytes], { type: 'audio/wav' }),
  }
}

export function encodeWav(left: Float32Array, right: Float32Array, rate: number, bits: 16 | 24 = 16): Blob {
  const writer = wavWriter({ left, right, rate }, bits)
  writer.add(0, left.length)
  return writer.finish()
}

/** Yield between blocks so long exports stay cancellable even after synthesis ends. */
export async function exportWav(
  mix: StereoPcm,
  bits: 16 | 24,
  signal: AbortSignal,
  progress: (value: number) => void,
): Promise<Blob> {
  signal.throwIfAborted()
  const writer = wavWriter(mix, bits)
  const length = mix.left.length
  for (let start = 0; start < length;) {
    const end = Math.min(length, start + 384000)
    writer.add(start, end)
    progress(end / length)
    if (end < length) await new Promise((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
    start = end
  }
  return writer.finish()
}
