// The audio thread owns no score or DSP state. Transfer one pair of
// measured peaks about 25 times per second, never the underlying samples.
class StereoMeter extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frames = this.l = this.r = 0
    this.alive = true
    this.port.onmessage = () => {
      this.alive = false
    }
  }
  process(inputs, outputs) {
    if (!this.alive) return false
    const source = inputs[0],
      dest = outputs[0]
    for (let c = 0; c < dest.length; c++) {
      const channel = source[c] || source[0]
      if (!channel) continue
      dest[c].set(channel)
      let peak = 0
      for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]))
      if (c === 0) this.l = Math.max(this.l, peak)
      else this.r = Math.max(this.r, peak)
    }
    this.frames += dest[0].length
    if (this.frames >= sampleRate / 25) {
      this.port.postMessage([this.l, this.r])
      this.frames = this.l = this.r = 0
    }
    return true
  }
}
registerProcessor('kinetic-stereo', StereoMeter)
